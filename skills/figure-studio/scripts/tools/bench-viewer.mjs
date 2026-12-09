// Benchmarks the unified viewer on synthetic architecture figures.
//   node scripts/tools/bench-viewer.mjs              # 40 and 100 components, print
//   node scripts/tools/bench-viewer.mjs 40 --write   # also record scripts/tools/viewer-bench.json
//   node scripts/tools/bench-viewer.mjs --compare    # flag numbers 25% worse than the record
//
// Per size: Node layout time for the recommended run, page build time, page size
// (full and --no-engine), time until the figure is on screen, main-thread long
// tasks while opening and while re-solving another combination in the worker,
// how long that re-solve takes, and pan/zoom frame rate.
import { writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, cpus } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { produce } from '../lib/engine.mjs';
import { buildReaderHtml } from '../exporters/html-reader.mjs';
import { syntheticArchitecture } from './gen-synthetic.mjs';
import { withChrome, canBrowse } from '../test/support/cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RECORD = path.join(HERE, 'viewer-bench.json');
const args = process.argv.slice(2);
const sizes = args.filter((a) => /^\d+$/.test(a)).map(Number);
const write = args.includes('--write'), compare = args.includes('--compare');
const STYLE = 'console-dark', MEDIUM = 'web.interactive', SWITCH = ['editorial-hairline', 'web.interactive'];

const LONG_TASKS = `window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push({ start: e.startTime, ms: e.duration }); }).observe({ type: 'longtask', buffered: true }); } catch (_) {}`;

async function benchOne(n) {
  const raw = syntheticArchitecture(n);
  let t = performance.now();
  const p = produce(raw, { style: STYLE, medium: MEDIUM });
  const produceMs = performance.now() - t;
  t = performance.now();
  const html = buildReaderHtml(p, raw);
  const buildMs = performance.now() - t;
  const lite = buildReaderHtml(p, raw, { engine: false });
  const row = { nodes: n, edges: raw.connections.length, produceMs: Math.round(produceMs), buildMs: Math.round(buildMs), htmlKB: Math.round(Buffer.byteLength(html) / 1024), browseOnlyKB: Math.round(Buffer.byteLength(lite) / 1024) };
  if (!canBrowse()) return { ...row, browser: 'skipped: needs Chrome and Node 22+' };

  const dir = mkdtempSync(path.join(tmpdir(), 'fs-bench-'));
  try {
    const file = path.join(dir, 'viewer.html');
    writeFileSync(file, html);
    await withChrome(async ({ evaluate, navigate, beforeLoad }) => {
      await beforeLoad(LONG_TASKS);
      await navigate(pathToFileURL(file).href);
      Object.assign(row, await evaluate(`(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        const lt = window.__lt.filter((x) => x.start <= nav.loadEventEnd);
        return { openMs: Math.round(nav.loadEventEnd), drawn: !!document.querySelector('#world .sheet svg'), openLongestTaskMs: Math.round(Math.max(0, ...lt.map((x) => x.ms))) };
      })()`));

      // Re-solve another combination in the worker and watch the main thread.
      Object.assign(row, await evaluate(`new Promise((res) => {
        const R = window.__figureReader, t0 = performance.now();
        // fromLink skips the "large figure, re-solve?" question, as a shared link does.
        R.commit(${JSON.stringify(SWITCH[0])}, ${JSON.stringify(SWITCH[1])}, { fromLink: true });
        let frames = 0, worstGap = 0, last = performance.now();
        (function tick() {
          const now = performance.now(); worstGap = Math.max(worstGap, now - last); last = now; frames++;
          if (R.variant === ${JSON.stringify(SWITCH.join('@'))} && !R.S.resolving) {
            const t1 = performance.now();
            const lt = window.__lt.filter((x) => x.start >= t0 && x.start <= t1);
            const view = R.runtime.cached(${JSON.stringify(SWITCH[0])}, ${JSON.stringify(SWITCH[1])});
            res({ switchMs: Math.round(t1 - t0), workerSolveMs: view && view.ms, switchLongestTaskMs: Math.round(Math.max(0, ...lt.map((x) => x.ms))), switchWorstFrameGapMs: Math.round(worstGap) });
          } else requestAnimationFrame(tick);
        })();
      })`));

      // Pan and zoom for two seconds, one wheel or drag step per frame.
      Object.assign(row, await evaluate(`new Promise((res) => {
        const stage = document.getElementById('table'), r = stage.getBoundingClientRect();
        const t0 = performance.now(), gaps = [];
        let last = t0, i = 0;
        (function step() {
          const now = performance.now(); gaps.push(now - last); last = now; i++;
          stage.dispatchEvent(new WheelEvent('wheel', { deltaY: i % 40 < 20 ? -12 : 12, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
          if (now - t0 < 2000) requestAnimationFrame(step);
          else { gaps.shift(); gaps.sort((a, b) => a - b); res({ panZoomFps: Math.round(gaps.length / ((now - t0) / 1000)), panZoomP95FrameMs: Math.round(gaps[Math.floor(gaps.length * 0.95)]) }); }
        })();
      })`));
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return row;
}

const rows = [];
for (const n of sizes.length ? sizes : [40, 100]) {
  process.stderr.write(`bench: ${n} components…\n`);
  rows.push(await benchOne(n));
}
const result = { date: new Date().toISOString().slice(0, 10), node: process.version, cpu: cpus()[0]?.model ?? 'unknown', style: STYLE, medium: MEDIUM, switchTo: SWITCH.join('@'), rows };
console.log(JSON.stringify(result, null, 1));

if (compare && existsSync(RECORD)) {
  const before = JSON.parse(readFileSync(RECORD, 'utf8'));
  const worse = [];
  for (const r of rows) {
    const b = before.rows.find((x) => x.nodes === r.nodes);
    if (!b) continue;
    for (const k of ['produceMs', 'buildMs', 'htmlKB', 'browseOnlyKB', 'openMs', 'switchMs', 'openLongestTaskMs', 'switchLongestTaskMs', 'panZoomP95FrameMs']) {
      if (typeof b[k] === 'number' && typeof r[k] === 'number' && r[k] > b[k] * 1.25 && r[k] - b[k] > 5) worse.push(`${r.nodes} nodes ${k}: ${b[k]} -> ${r[k]}`);
    }
  }
  console.error(worse.length ? `bench: worse than the record:\n  ${worse.join('\n  ')}` : 'bench: no regressions against the record');
  if (worse.length) process.exitCode = 1;
}
if (write) { writeFileSync(RECORD, JSON.stringify(result, null, 1) + '\n'); console.error(`bench: recorded ${path.relative(process.cwd(), RECORD)}`); }
