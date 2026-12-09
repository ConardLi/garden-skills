// Live preview for `fig.mjs preview`: a loopback-only HTTP server that rebuilds
// the reader whenever the structure file's content changes (SHA-256, so editor
// touch-saves do nothing). A candidate replaces the page only when it passes
// every gate; otherwise the last good figure stays and an overlay shows the
// exact diagnostics and repairs. Node only; never bundled into the browser.
import http from 'node:http';
import { readFileSync, watchFile, unwatchFile } from 'node:fs';
import { sha256Hex } from './core/atomic-io.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const CLIENT = `<script>(()=>{
const box=document.createElement('div');box.id='fs-preview-overlay';
box.style.cssText='position:fixed;right:12px;bottom:12px;max-width:min(560px,90vw);max-height:60vh;overflow:auto;z-index:2147483647;background:#2a1215;color:#ffd7d7;border:1px solid #ff6b6b;border-radius:8px;padding:12px 14px;font:12px/1.5 ui-monospace,Menlo,monospace;box-shadow:0 8px 30px rgba(0,0,0,.4);display:none;white-space:pre-wrap';
document.addEventListener('DOMContentLoaded',()=>document.body.appendChild(box));
const show=(s)=>{if(!s||s.ok){box.style.display='none';return;}box.textContent=s.text;box.style.display='block';};
let version=null;
const es=new EventSource('/__events');
es.onmessage=(m)=>{const s=JSON.parse(m.data);if(version!==null&&s.version!==version){location.reload();return;}version=s.version;show(s.error);};
})();</script>`;

function describe(result) {
  if (result.ok) return null;
  const lines = [`Figure Studio: the latest save did not pass (${result.stage ?? 'error'}); showing the last good figure.`, ''];
  for (const d of (result.diagnostics ?? []).filter((x) => x.severity === 'error').slice(0, 12)) {
    lines.push(`error  ${d.code}  ${d.subject ?? ''}`, `       ${d.message}`);
    if (d.fixes?.length) lines.push(`       repairs: ${d.fixes.map((f) => f.op + (f.value ? `=${f.value}` : f.target ? `(${f.target})` : '')).join(', ')}`);
  }
  if (result.message) lines.push(result.message);
  return { ok: false, text: lines.join('\n') };
}

export async function startPreview({ file, out = null, port = 0, compile, interval = 250, log = (m) => process.stderr.write(m + '\n') }) {
  const state = { version: 0, html: null, error: null, sha: null };
  const clients = new Set();
  const snapshot = () => JSON.stringify({ version: state.version, error: state.error });
  const broadcast = () => { for (const res of clients) res.write(`data: ${snapshot()}\n\n`); };

  let busy = false, again = false;
  async function rebuild() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      let text;
      try { text = readFileSync(file, 'utf8'); } catch (err) { state.error = describe({ ok: false, stage: 'read', message: err.message }); broadcast(); return; }
      const sha = sha256Hex(text);
      if (sha === state.sha) return;
      state.sha = sha;
      let result;
      try { result = await compile(); } catch (err) { result = { ok: false, stage: 'struct', message: err.message }; }
      if (result.ok) {
        state.html = result.html;
        state.error = null;
        state.version++;
        if (out) { try { result.write(out, result.html); } catch (err) { log(`preview: could not write ${out}: ${err.message}`); } }
        log(`preview: rebuilt (v${state.version}, ${Math.round(Buffer.byteLength(result.html) / 1024)} KB)`);
      } else {
        state.error = describe(result);
        log(`preview: kept last good figure — ${(result.diagnostics ?? []).filter((d) => d.severity === 'error').map((d) => d.code).join(', ') || result.message}`);
      }
      broadcast();
    } finally {
      busy = false;
      if (again) { again = false; rebuild(); }
    }
  }

  const server = http.createServer((req, res) => {
    // DNS-rebinding guard: only answer requests addressed to the loopback host.
    const host = String(req.headers.host ?? '');
    const addr = server.address();
    if (!new Set([`127.0.0.1:${addr.port}`, `localhost:${addr.port}`]).has(host)) { res.writeHead(403).end('forbidden'); return; }
    const url = new URL(req.url, `http://${host}`);
    if (url.pathname === '/__events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`data: ${snapshot()}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (url.pathname === '/__state') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(snapshot()); return; }
    if (url.pathname !== '/' && url.pathname !== '/index.html') { res.writeHead(404).end('not found'); return; }
    const body = state.html
      ? state.html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${CLIENT}</body>`)
      : `<!doctype html><meta charset="utf-8"><title>Figure Studio preview</title><body style="font:14px system-ui;padding:24px"><p>No figure has passed yet.</p><pre>${esc(state.error?.text ?? 'building…')}</pre>${CLIENT}</body>`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(body);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  await rebuild();
  watchFile(file, { interval }, () => rebuild());
  const keepAlive = setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 15000);
  const url = `http://127.0.0.1:${server.address().port}/`;
  return {
    url, state, rebuild,
    close: () => { clearInterval(keepAlive); unwatchFile(file); for (const r of clients) r.end(); server.close(); },
  };
}
