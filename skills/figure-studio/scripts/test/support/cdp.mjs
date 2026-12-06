// A minimal Chrome DevTools Protocol client for browser tests: Node's global
// WebSocket (22+) and the headless Chrome already on the machine.
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findBrowser } from '../../lib/browser.mjs';

export const canBrowse = () => !!findBrowser() && typeof WebSocket === 'function';

export async function withChrome(fn, { width = 1400, height = 900 } = {}) {
  const exe = findBrowser();
  const profile = mkdtempSync(path.join(tmpdir(), 'fs-chrome-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  try {
    let port;
    for (let k = 0; k < 100 && !port; k++) {
      const f = path.join(profile, 'DevToolsActivePort');
      if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0].trim();
      else await new Promise((r) => setTimeout(r, 100));
    }
    if (!port) throw new Error('Chrome did not open a debugging port');
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let seq = 0;
    const pending = new Map(), errors = [], waiters = [];
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') errors.push(msg.params.entry.text);
      for (const w of waiters.splice(0)) w(msg);
    };
    const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
      return r.result.result.value;
    };
    await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    // Runs before any page script on every navigation (e.g. a long-task observer).
    const beforeLoad = (source) => send('Page.addScriptToEvaluateOnNewDocument', { source });
    const navigate = async (url) => {
      const loaded = new Promise((res) => { const check = (msg) => (msg.method === 'Page.loadEventFired' ? res() : waiters.push(check)); waiters.push(check); });
      await send('Page.navigate', { url });
      await loaded;
    };
    return await fn({ send, evaluate, navigate, beforeLoad, errors });
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 200));
    rmSync(profile, { recursive: true, force: true });
  }
}
