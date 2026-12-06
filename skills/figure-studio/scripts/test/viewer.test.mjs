// The unified viewer: one HTML page that opens on the pre-rendered recommended
// figure and re-solves other style × medium combinations in a Web Worker.
//   node --test scripts/test/viewer.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { produce } from '../lib/engine.mjs';
import { createStudio } from '../lib/studio.mjs';
import { listStyles } from '../lib/store.mjs';
import { buildReaderHtml } from '../exporters/html-reader.mjs';
import { collectEngineModules, engineData, readEngine } from '../exporters/engine-bundle.mjs';
import { importDrawio, importExcalidraw } from '../lib/importers.mjs';
import { syntheticArchitecture } from '../tools/gen-synthetic.mjs';
import { withChrome, canBrowse } from './support/cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..');
const EX = path.join(SKILL, 'assets', 'examples');
const example = (rel) => JSON.parse(readFileSync(path.join(EX, rel), 'utf8'));
const MEDIUMS = JSON.parse(readFileSync(path.join(SKILL, 'assets', 'mediums.json'), 'utf8')).mediums;
const MEDIUM_COUNT = Object.keys(MEDIUMS).length;
// The proof book shows every style the screen medium lists.
const SCREEN_STYLE_COUNT = MEDIUMS['web.interactive'].styles.length;

const payloadOf = (html) => JSON.parse(html.match(/<script id="fs-reader-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const markup = (html) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');

function build(raw, style, medium, opts = {}) {
  const p = produce(raw, { style, medium });
  assert.equal(p.stage, 'done', JSON.stringify(p.diagnostics?.slice(0, 3)));
  return { p, html: buildReaderHtml(p, raw, opts) };
}

// Two SVGs that differ only in number rounding: same text between the numbers
// and every number within `tol`.
function sameSvg(a, b, tol) {
  if (a === b) return { ok: true, maxDiff: 0 };
  const num = /-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi;
  const skel = (s) => s.replace(num, '#');
  if (skel(a) !== skel(b)) {
    const sa = skel(a), sb = skel(b);
    let i = 0; while (i < sa.length && sa[i] === sb[i]) i++;
    return { ok: false, why: `structure differs near ${JSON.stringify(sa.slice(Math.max(0, i - 40), i + 40))}` };
  }
  const na = a.match(num).map(Number), nb = b.match(num).map(Number);
  let maxDiff = 0;
  for (let i = 0; i < na.length; i++) maxDiff = Math.max(maxDiff, Math.abs(na[i] - nb[i]));
  return { ok: maxDiff <= tol + 1e-9, maxDiff, why: `numbers differ by up to ${maxDiff}` };
}

// ---------- the build ----------

test('viewer: engine modules come in dependency order and run in a browser', () => {
  const mods = collectEngineModules('lib/viewer-worker');
  const keys = mods.map(([k]) => k);
  assert.equal(keys.at(-1), 'lib/viewer-worker', 'the entry comes last');
  assert.ok(keys.includes('lib/studio') && keys.includes('lib/solve') && keys.includes('lib/geometry'));
  const pos = new Map(keys.map((k, i) => [k, i]));
  for (const [key, src] of mods) {
    assert.doesNotMatch(src, /from\s+['"]node:/, `${key} imports a Node module`);
    assert.doesNotMatch(src, /from\s+['"]\./, `${key} keeps a relative import`);
    for (const m of src.matchAll(/from\s+'fs:([^']+)'/g)) assert.ok(pos.get(m[1]) < pos.get(key), `${key} comes after ${m[1]}`);
  }
});

test('viewer: one self-contained page with the recommended figure, the engine and every choice', () => {
  const { p, html } = build(example('pipeline.fig.json'), 'console-dark', 'web.interactive', { source: 'pipeline.fig.json' });
  assert.equal((html.match(/<html\b/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<script\b[^>]*\ssrc=/i, 'no external scripts');
  assert.doesNotMatch(markup(html), /<link\b[^>]*href=["']?https?:/i, 'no external styles');
  assert.doesNotMatch(markup(html), /\b(src|href)=["']https?:\/\//i, 'no external resources in the markup');
  assert.match(html, /window\.FigureRuntime|global\.FigureRuntime/, 'the runtime is inlined');
  assert.match(html, /@font-face\{font-family:"IBM Plex Mono"/, 'the source-code font is embedded');
  for (const slot of ['<!--__RUNTIME__-->', '<!--__ENGINE__-->', '/*__CSS__*/', '/*__JS__*/', '/*__FONT_FACES__*/', '__READER_DATA__', '__TITLE__']) assert.ok(!html.includes(slot), `${slot} is filled`);
  const engine = readEngine(html);
  assert.ok(engine, 'the engine is embedded as one inert block');
  assert.deepEqual(engine.modules.map(([k]) => k), collectEngineModules().map(([k]) => k), 'every engine module, in dependency order');
  assert.equal(engine.entry, 'lib/viewer-worker');
  assert.ok(engine.data.styles && engine.data.mediums && engine.data.atlases, 'style packs, mediums and font atlas');

  const d = payloadOf(html);
  assert.equal(d.schema, 4);
  assert.equal(d.lang, 'zh', 'the interface follows the figure\'s language');
  assert.deepEqual([d.recommended.style, d.recommended.medium, d.recommended.key], ['console-dark', 'web.interactive', 'console-dark@web.interactive']);
  assert.deepEqual(Object.keys(d.combos), [d.recommended.key], 'no extra styles are pre-rendered');
  const c = d.combos[d.recommended.key];
  assert.equal(c.svg, p.rendered.svg);
  assert.equal(c.scene.nodes.length, p.result.scene.nodes.length);
  assert.equal(c.paper, p.result.theme.colors.paper, 'the paper colour, for the re-proof animation');
  assert.ok(c.diagnostics.every((x) => 'evidence' in x && 'fixes' in x), 'checks carry their evidence for author-facing wording');
  assert.ok(d.graph.nodes.length === p.fig.nodes.length && d.graph.edges.length > 0);
  assert.equal(d.engine, true);
  assert.equal(d.source, 'pipeline.fig.json');
  assert.equal(d.base, 'pipeline', 'downloads are named after the structure file');
  assert.equal(d.exports.key, d.recommended.key, 'Office files are tagged with their combination');
  assert.ok(d.exports.pptxBase64 && d.exports.drawioXml && d.exports.excalidrawJson);
  assert.equal(Object.keys(d.styles).length, listStyles().length);
  assert.equal(Object.keys(d.mediums).length, MEDIUM_COUNT);
  for (const [id, st] of Object.entries(d.styles)) assert.ok(st.name && st.nameEn && st.paper && st.ink, `${id} has both names and its colours`);
  for (const [id, m] of Object.entries(d.mediums)) assert.ok(m.name && m.nameEn && m.group, `${id} has both names and a group`);
  assert.equal(d.mediums['web.interactive'].styles.length, 10, 'web.interactive lists its 10 screen styles first');
  assert.match(html, /data-theme="dark"/, 'the tabletop starts with the recommended style\'s darkness');
  assert.match(html, /<html lang="zh-CN"/);
  assert.ok(Buffer.byteLength(html) < 1.2 * 1024 * 1024, `full page under 1.2 MB (${Buffer.byteLength(html)} bytes)`);
});

test('viewer: an English figure gets the English interface', () => {
  const raw = { ...example('pipeline.fig.json'), lang: 'en' };
  const { html } = build(raw, 'editorial-hairline', 'web.interactive');
  assert.equal(payloadOf(html).lang, 'en');
  assert.match(html, /<html lang="en"/);
  const ja = { ...example('pipeline.fig.json'), lang: 'ja' };
  assert.equal(payloadOf(build(ja, 'editorial-hairline', 'web.interactive').html).lang, 'en', 'other languages fall back to English');
});

test('viewer: size budget: the engine adds well under 1.2 MB even for a 40-node CJK figure', () => {
  const raw = syntheticArchitecture(40);
  const full = build(raw, 'console-dark', 'web.interactive').html;
  const lite = build(raw, 'console-dark', 'web.interactive', { engine: false }).html;
  assert.ok(Buffer.byteLength(full) < 1.2 * 1024 * 1024, `full page ${Buffer.byteLength(full)} bytes`);
  assert.ok(Buffer.byteLength(full) - Buffer.byteLength(lite) < 450 * 1024, `engine ${Buffer.byteLength(full) - Buffer.byteLength(lite)} bytes`);
});

test('viewer: --no-engine pages browse only and stay small', () => {
  const raw = example('pipeline.fig.json');
  const full = build(raw, 'editorial-hairline', 'web.interactive').html;
  const lite = build(raw, 'editorial-hairline', 'web.interactive', { engine: false }).html;
  assert.equal(readEngine(lite), null);
  assert.equal(payloadOf(lite).engine, false);
  assert.match(lite, /FigureRuntime/, 'the runtime is still there to explain why styles cannot change');
  assert.ok(Buffer.byteLength(full) - Buffer.byteLength(lite) > 200 * 1024, 'the engine is the bulk of the full page');
  // The interface (markup, styles, script, runtime, source font) is shared by
  // every page; the rest is the figure.
  const iface = Buffer.byteLength(lite.replace(/<script id="fs-reader-data" type="application\/json">[\s\S]*?<\/script>/, ''));
  assert.ok(iface < 230 * 1024, `interface ${iface} bytes`);
  assert.ok(Buffer.byteLength(lite) < 320 * 1024, `browse-only page ${Buffer.byteLength(lite)} bytes`);
});

test('viewer: a fixed-size medium opens on its own size, with light tabletop for a light style', () => {
  const { html } = build(example('pipeline.fig.json'), 'journal-plain', 'paper.nature.single');
  const d = payloadOf(html);
  assert.equal(d.recommended.key, 'journal-plain@paper.nature.single');
  assert.equal(d.combos[d.recommended.key].scene.unit, 'pt');
  assert.match(html, /data-theme="light"/);
});

test('viewer: C4 sub-figures travel with each combination', () => {
  const { html } = build(example('v2/c4.fig.json'), 'console-dark', 'web.interactive');
  const d = payloadOf(html);
  const ids = Object.keys(d.subscenes ?? {});
  assert.ok(ids.length > 0, 'the C4 example has drilldowns');
  for (const id of ids) {
    assert.ok(d.subscenes[id].graph.nodes.length && d.subscenes[id].title, `${id} has its graph and title`);
    const sub = d.combos[d.recommended.key].subscenes[id];
    assert.ok(sub.svg && sub.scene.nodes.length, `${id} is drawn in the recommended combination`);
  }
});

// ---------- the in-page engine, in Node ----------

test('viewer: the in-page engine gives the command line\'s figure, checks and drilldowns', () => {
  const cases = [
    ['pipeline.fig.json', 'journal-plain', 'paper.nature.single'],
    ['v2/sequence.fig.json', 'console-dark', 'web.interactive'],
    ['v2/c4.fig.json', 'editorial-hairline', 'doc.canvas'],
    ['v2/erd.fig.json', 'sketch-marker', 'doc.inline'],
    // The engine writes "·" between technology and role: the font atlas must carry it.
    ['v2/architecture.fig.json', 'sketch-marker', 'doc.inline'],
  ];
  for (const [file, style, medium] of cases) {
    const raw = example(file);
    const p = produce(raw, { style: 'console-dark', medium: 'web.interactive' });
    const studio = createStudio(engineData(p, raw));
    const inPage = studio.produce(style, medium);
    const cli = produce(raw, { style, medium });
    assert.equal(inPage.status, cli.status, `${file}: same gate status`);
    assert.deepEqual(inPage.diagnostics.map((d) => d.code).sort(), cli.diagnostics.filter((d) => d.code !== 'font/fallback').map((d) => d.code).sort(), `${file}: same checks`);
    const same = sameSvg(inPage.rendered.svg, cli.rendered.svg, 0.01);
    assert.ok(same.ok, `${file} ${style}@${medium}: ${same.why}`);
    assert.deepEqual(Object.keys(inPage.subruns ?? {}), Object.keys(cli.subruns ?? {}), `${file}: same drilldowns`);
    const view = studio.view(inPage);
    assert.equal(view.key, `${style}@${medium}`);
    assert.equal(view.scene.nodes.length, cli.result.scene.nodes.length);
    if (cli.subruns) assert.ok(view.subscenes && Object.values(view.subscenes).every((s) => s.svg && s.scene.nodes.length && s.graph.nodes.length));
    // A view crosses postMessage: plain data only.
    assert.deepEqual(JSON.parse(JSON.stringify(view)), view);
  }
});

test('viewer: kept layouts reach the in-page engine', () => {
  const raw = example('pipeline.fig.json');
  const kept = JSON.parse(readFileSync(path.join(EX, 'pipeline.layout.json'), 'utf8'));
  const [key] = Object.keys(kept);
  const [style, medium] = key.split('@');
  const p = produce(raw, { style, medium, prefer: kept[key] });
  const studio = createStudio(engineData(p, raw, { kept }));
  assert.equal(studio.produce(style, medium).rendered.svg, p.rendered.svg);
});

// ---------- in a real browser ----------

// ---- command line: html is the one viewer -------------------------------

const FIG = path.join(SKILL, 'scripts', 'fig.mjs');
function cli(args) {
  const dir = mkdtempSync(path.join(tmpdir(), 'fs-cli-'));
  writeFileSync(path.join(dir, 'pipeline.fig.json'), readFileSync(path.join(EX, 'pipeline.fig.json')));
  const r = spawnSync(process.execPath, [FIG, ...args, '--json'], { encoding: 'utf8', cwd: dir });
  return { dir, status: r.status, stderr: r.stderr, out: r.stdout ? JSON.parse(r.stdout) : null, files: () => readdirSync(path.join(dir, 'out')) };
}

test('cli: a fixed format finalizes to the viewer plus SVG in the first suitable style that passes', () => {
  const r = cli(['finalize', 'pipeline.fig.json', '--medium', 'paper.nature.single']);
  try {
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.out.status, 'pass');
    assert.ok(r.out.outputs.html && r.out.outputs.svg && !r.out.sheet);
    assert.equal(r.out.styleChoice.picked, r.out.style);
    assert.equal(r.out.styleChoice.tried.at(-1).status, 'pass');
    assert.match(r.out.next, /Adjust .*"Copy command"/, "the hint names the buttons the page actually has");
    const html = readFileSync(r.out.outputs.html, 'utf8');
    assert.ok(html.includes('id="fs-engine"'), 'the viewer carries the engine');
  } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test('cli: --to studio and --to reader write <name>.html, studio with a deprecation note', () => {
  const r = cli(['finalize', 'pipeline.fig.json', '--medium', 'paper.nature.single', '--style', 'journal-plain', '--to', 'studio,reader,html']);
  try {
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.files().filter((f) => f.endsWith('.html')), ['pipeline.html']);
    assert.match(r.stderr, /--to studio is now --to html/);
    const receipt = JSON.parse(readFileSync(path.join(r.dir, 'out', 'pipeline.receipt.json'), 'utf8'));
    assert.ok(receipt.exports.some((e) => e.format === 'studio' && /merged into html/.test(e.note)));
    assert.equal(receipt.exports.filter((e) => e.format === 'html').length, 1, 'one viewer, written once');
  } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test('cli: --styles auto3 still makes the comparison sheet, as SVGs', () => {
  const r = cli(['finalize', 'pipeline.fig.json', '--medium', 'paper.nature.single', '--styles', 'auto3']);
  try {
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.out.styles.length, 3);
    assert.ok(r.out.sheet);
    assert.ok(r.out.styles.every((s) => s.outputs.svg && !s.outputs.html));
  } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

const browserTest = (name, fn, timeout = 180000) => test(name, { skip: !canBrowse() && 'needs Chrome and Node 22+ (global WebSocket)', timeout }, fn);

async function withPage(html, fn, { beforeLoadScript = null, query = '' } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'fs-viewer-'));
  try {
    const file = path.join(dir, 'viewer.html');
    writeFileSync(file, html);
    await withChrome(async (cdp) => {
      if (beforeLoadScript) await cdp.beforeLoad(beforeLoadScript);
      await cdp.navigate(pathToFileURL(file).href + query);
      await fn(cdp);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Long tasks on the page's main thread, recorded from before the first script runs.
const LONG_TASKS = `window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push({ start: Math.round(e.startTime), ms: Math.round(e.duration) }); }).observe({ type: 'longtask', buffered: true }); } catch (_) {}`;
const until = (cond, ms = 60000) => `new Promise((res, rej) => { const t0 = Date.now(); (function poll() { let v; try { v = (${cond}); } catch (_) {} if (v) res(v); else if (Date.now() - t0 > ${ms}) rej(new Error('timed out: ' + ${JSON.stringify(cond)})); else setTimeout(poll, 25); })(); })`;
const pick = (selectId, value) => `(() => { const s = document.getElementById(${JSON.stringify(selectId)}); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change')); return s.value; })()`;

browserTest('viewer: in Chrome, the worker reproduces the command line across kinds and style families', async () => {
  // Paper style × paper medium must be byte-identical; hand-drawn pens may round
  // the second decimal differently; engineering styles on the screen medium.
  const combos = [['journal-plain', 'paper.nature.single', 0], ['sketch-marker', 'doc.inline', 0.01], ['console-dark', 'web.interactive', 0.01]];
  const kinds = ['pipeline.fig.json', 'v2/architecture.fig.json', 'v2/sequence.fig.json', 'v2/erd.fig.json', 'v2/multipanel.fig.json'];
  for (const file of kinds) {
    const raw = example(file);
    const { html } = build(raw, 'editorial-hairline', 'web.interactive');
    await withPage(html, async ({ evaluate, errors }) => {
      for (const [style, medium, tol] of combos) {
        const got = await evaluate(`window.__figureReader.runtime.produce(${JSON.stringify(style)}, ${JSON.stringify(medium)}).then((v) => v.svg)`);
        const want = produce(raw, { style, medium }).rendered.svg;
        const same = sameSvg(got, want, tol);
        assert.ok(same.ok, `${file} ${style}@${medium}: ${same.why}`);
      }
      assert.deepEqual(errors, [], `${file}: no console errors`);
    });
  }
});

const R = 'window.__figureReader';
const settled = (key) => until(`${R}.variant === ${JSON.stringify(key)} && !${R}.S.anim && !${R}.S.resolving`);

browserTest('viewer: in Chrome, opening and re-solving never block the main thread; browsing keeps working', async () => {
  const raw = syntheticArchitecture(40);
  raw.views = [{ id: 'all', label: 'All', focus: [] }, { id: 'core', label: 'Core', focus: ['c0', 'c1', 'c2'] }];
  const { html } = build(raw, 'console-dark', 'web.interactive');
  await withPage(html, async ({ evaluate, errors }) => {
    const open = await evaluate(`({ drawn: !!document.querySelector('#world .sheet svg'), nodes: document.querySelectorAll('#world .sheet .fig-node').length, lanes: ${R}.runtime.lanes(), long: window.__lt.filter((t) => t.ms > 200), title: document.getElementById('tb-name').textContent, tabletop: document.documentElement.dataset.tabletop })`);
    assert.equal(open.drawn, true, 'the figure is on screen at load');
    assert.equal(open.nodes, 40);
    assert.deepEqual(open.lanes, { main: false, background: false }, 'no engine is started on open');
    assert.deepEqual(open.long, [], 'no main-thread task over 200 ms before the figure shows');
    assert.equal(open.title, raw.title);
    assert.equal(open.tabletop, 'dark', 'a dark style sits on the dark tabletop');

    const t0 = await evaluate('performance.now()');
    await evaluate(`${R}.commit('console-dark', 'doc.canvas'), new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    const busy = await evaluate(`({ resolving: document.querySelector('#world .sheet').classList.contains('resolving'), hint: document.getElementById('hint').textContent, progress: !!document.querySelector('#overlay .progress') })`);
    assert.equal(busy.resolving, true, 'the old figure stays, dimmed');
    assert.ok(busy.progress, 'a progress line runs between the crop marks');
    assert.match(busy.hint, /重排/, 'and says what it is doing');
    await evaluate(settled('console-dark@doc.canvas'));
    const t1 = await evaluate('performance.now()');
    const during = await evaluate(`window.__lt.filter((t) => t.start >= ${t0} && t.start <= ${t1} && t.ms > 100)`);
    assert.deepEqual(during, [], 'no main-thread task over 100 ms while re-solving');

    // Search, details, probe and views on the new geometry.
    const browse = await evaluate(`(async () => {
      const F = ${R};
      F.openPalette(true);
      const inp = document.getElementById('pal-input'); inp.value = '支付存储1'; inp.dispatchEvent(new Event('input'));
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
      const card = document.getElementById('card');
      const sc = F.S.combo.scene;
      return { selected: F.S.sel, card: card.classList.contains('open') && card.textContent.includes('支付存储1'), sceneNodes: sc.nodes.length, sceneMatchesSvg: sc.nodes.every((n) => document.querySelector('#world .sheet [id="node-' + n.id + '"]')) };
    })()`);
    assert.equal(browse.selected, 'c1');
    assert.ok(browse.card, 'the detail card shows the node');
    assert.equal(browse.sceneNodes, 40);
    assert.ok(browse.sceneMatchesSvg, 'geometry and drawing agree');
    const probe = await evaluate(`(() => { const F = ${R}; F.clearSelection(); F.setTool('probe'); F.probePick('c0'); F.probePick('c9'); return F.S.probe.path ? F.S.probe.path.nodes.length : 0; })()`);
    assert.ok(probe >= 2, 'the probe finds a path on the new figure');
    const viewOn = await evaluate(`(() => { const F = ${R}; F.setTool(null); const b = [...document.querySelectorAll('#view-tabs [data-view]')].find((x) => x.textContent === 'Core'); if (!b) return 'no tab'; b.click(); return document.querySelectorAll('#world .sheet .fig-node.is-lit').length; })()`);
    assert.equal(viewOn, 3, 'a view lights its focus and dims the rest');
    assert.deepEqual(errors, []);
  }, { beforeLoadScript: LONG_TASKS });
});

browserTest('viewer: in Chrome, exports follow the combination on screen and parse back', async () => {
  const raw = example('v2/architecture.fig.json');
  const { p, html } = build(raw, 'console-dark', 'web.interactive', { source: 'arch.fig.json' });
  await withPage(html, async ({ evaluate, errors }) => {
    await evaluate(`${R}.commit('editorial-hairline', 'web.interactive'), true`);
    await evaluate(settled('editorial-hairline@web.interactive'));
    await evaluate(`${R}.openExport(true), true`);
    const rows = await evaluate(`[...document.querySelectorAll('#export-rows [data-fmt]')].map((b) => [b.dataset.fmt, b.disabled])`);
    assert.deepEqual(rows.map((r) => r[0]), ['svg', 'png', 'pptx', 'drawio', 'excalidraw', 'params']);
    assert.ok(rows.every((r) => !r[1]), 'every format can be exported for a solved combination');
    assert.match(await evaluate(`document.getElementById('export-head').textContent`), /^Editorial hairline, Interactive, \d+ × \d+ px$/, 'the panel says what it exports, in the figure\'s language');
    const files = await evaluate(`(async () => {
      const rt = ${R}.runtime, out = {};
      for (const f of ['pptx', 'drawio', 'excalidraw']) {
        const r = await rt.exportFile('editorial-hairline', 'web.interactive', f);
        out[f] = f === 'pptx' ? Array.from(new Uint8Array(await r.blob.arrayBuffer())) : await r.blob.text();
        out[f + 'Prebuilt'] = !!r.prebuilt;
      }
      const pre = await rt.exportFile('console-dark', 'web.interactive', 'drawio');
      out.recommendedPrebuilt = !!pre.prebuilt;
      return out;
    })()`);
    assert.equal(files.pptxPrebuilt, false, 'built in the worker for the new combination');
    assert.equal(files.recommendedPrebuilt, true, 'the recommended combination uses the files in the page');
    const pptx = Buffer.from(files.pptx);
    assert.equal(pptx.readUInt32LE(0), 0x04034b50, 'a zip file');
    assert.ok(pptx.includes(Buffer.from('ppt/slides/slide1.xml')));
    const labels = (fig) => fig.nodes.map((n) => n.label).sort();
    const want = labels(p.fig);
    assert.deepEqual(labels(importDrawio(files.drawio).fig), want, 'draw.io reads back');
    assert.deepEqual(labels(importExcalidraw(files.excalidraw).fig), want, 'Excalidraw reads back');
    // The panel's button: the toast names the file as the button names the action.
    const toast = await evaluate(`${R}.exportFile('drawio').then(() => document.getElementById('toasts').textContent)`);
    assert.match(toast, /Exported arch\.drawio/);
    const params = await evaluate(`${R}.paramsText()`);
    assert.match(params, /fig export arch\.fig\.json --style editorial-hairline --medium web\.interactive/);
    assert.deepEqual(errors, []);
  });
});

browserTest('viewer: in Chrome, a newer choice cancels the run in flight; links open on their combination', async () => {
  const raw = syntheticArchitecture(40);
  const { html } = build(raw, 'console-dark', 'web.interactive');
  await withPage(html, async ({ evaluate, errors }) => {
    await evaluate(`${R}.commit('console-dark', 'doc.canvas'), true`);
    await evaluate(`${R}.commit('blueprint', 'doc.canvas'), true`);
    await evaluate(settled('blueprint@doc.canvas'));
    const r = await evaluate(`({ console: !!${R}.runtime.cached('console-dark', 'doc.canvas'), url: location.search })`);
    assert.equal(r.console, false, 'the superseded run was dropped');
    assert.equal(r.url, '?style=blueprint&medium=doc.canvas');
    // Cancel leaves the sheet as it was.
    await evaluate(`${R}.commit('swiss-grid', 'doc.canvas'), true`);
    const c = await evaluate(`(() => { ${R}.cancel(); return { variant: ${R}.variant, busy: ${R}.runtime.busy, resolving: !!${R}.S.resolving }; })()`);
    assert.deepEqual(c, { variant: 'blueprint@doc.canvas', busy: null, resolving: false });
    assert.deepEqual(errors, []);
  });
  await withPage(html, async ({ evaluate, errors }) => {
    const first = await evaluate(`${R}.variant`);
    assert.equal(first, 'console-dark@web.interactive', 'a link shows the recommended figure first');
    await evaluate(settled('swiss-grid@doc.canvas'));
    assert.deepEqual(errors, []);
  }, { query: '?style=swiss-grid&medium=doc.canvas' });
});

browserTest('viewer: in Chrome, a large figure opens on its grouped overview; a box opens the full figure there', async () => {
  const raw = syntheticArchitecture(40);
  const { html } = build(raw, 'product-light', 'web.interactive');
  await withPage(html, async ({ evaluate, errors }) => {
    const open = await evaluate(`({ fig: ${R}.S.fig.id, boxes: ${R}.S.sheetEl.querySelectorAll('.fig-node').length, up: document.getElementById('tb-up-t').textContent })`);
    assert.equal(open.fig, '__overview');
    assert.equal(open.boxes, 4, 'one box per boundary');
    assert.equal(open.up, raw.title, 'up leads to the full figure');
    await evaluate(`${R}.selectNode('ov_b1'), new Promise((r) => setTimeout(r, 300))`);
    assert.ok(await evaluate(`!!document.querySelector('[data-act="drill"]')`), 'the card offers to open the box');
    await evaluate(`${R}.expandGroup('ov_b1'), ${until(`${R}.S.fig.id === 'root' && !${R}.S.anim`)}`);
    const full = await evaluate(`({ nodes: ${R}.S.sheetEl.querySelectorAll('.fig-node').length, up: document.getElementById('tb-up-t').textContent })`);
    assert.equal(full.nodes, 40);
    assert.match(full.up, /分组概览/);
    await evaluate(`document.getElementById('tb-up').click(), ${until(`${R}.S.fig.id === '__overview' && !${R}.S.anim`)}`);
    // A page layout has no overview: the full figure takes the new combination.
    await evaluate(`${R}.commit('product-light', 'doc.canvas'), true`);
    await evaluate(settled('product-light@doc.canvas'));
    const page = await evaluate(`({ fig: ${R}.S.fig.id, up: !document.getElementById('tb-up').hidden })`);
    assert.deepEqual(page, { fig: 'root', up: false });
    assert.deepEqual(errors, []);
  });
  await withPage(html, async ({ evaluate }) => {
    assert.equal(await evaluate(`${R}.S.fig.id`), 'root', '?overview=0 opens the full figure');
  }, { query: '?overview=0' });
});

browserTest('viewer: in Chrome, a page that cannot re-solve says how to get the combination', async () => {
  const raw = example('pipeline.fig.json');
  const lite = build(raw, 'console-dark', 'web.interactive', { engine: false, source: 'pipeline.fig.json' }).html;
  const full = build(raw, 'console-dark', 'web.interactive', { source: 'pipeline.fig.json' }).html;
  for (const [html, query, reason, why] of [[lite, '', 'no-engine', /浏览版/], [full, '?engine=off', 'disabled', /不能在后台重排/]]) {
    await withPage(html, async ({ evaluate, errors }) => {
      assert.equal(await evaluate(`${R}.runtime.reason`), reason);
      await evaluate(`${R}.commit('editorial-hairline', 'web.interactive').then(() => new Promise((r) => setTimeout(r, 100)))`);
      const r = await evaluate(`({ variant: ${R}.variant, toast: document.getElementById('toasts').textContent, params: ${R}.paramsText('editorial-hairline', 'web.interactive') })`);
      assert.equal(r.variant, 'console-dark@web.interactive', 'the figure stays');
      assert.match(r.toast, why, 'the reader is told why');
      assert.match(r.toast, /命令行/, 'and where to go instead');
      assert.match(r.params, /fig export pipeline\.fig\.json --style editorial-hairline --medium web\.interactive/);
      await evaluate(`${R}.openPanel(true), true`);
      const panel = await evaluate(`({ notice: document.querySelector('#panel .notice')?.textContent ?? '', solved: document.querySelectorAll('#panel .book .thumb:not(.na)').length })`);
      assert.match(panel.notice, /命令行/);
      assert.equal(panel.solved, 1, 'only the combination in the page is offered');
      assert.deepEqual(errors, []);
    }, { query });
  }
});

browserTest('viewer: in Chrome, C4 drilldowns open in place and follow the new combination', async () => {
  const raw = example('v2/c4.fig.json');
  const { html } = build(raw, 'console-dark', 'web.interactive');
  await withPage(html, async ({ evaluate, errors }) => {
    await evaluate(`${R}.commit('editorial-hairline', 'web.interactive'), true`);
    await evaluate(settled('editorial-hairline@web.interactive'));
    const into = await evaluate(`(async () => {
      const F = ${R};
      const n = F.ROOT.graph.nodes.find((x) => x.drilldown && F.SUBS[x.drilldown]);
      F.selectNode(n.id);
      const btn = document.querySelector('#card [data-act="drill"]');
      btn.click();
      await new Promise((r) => setTimeout(r, 400));
      return { id: n.drilldown, frame: F.S.fig.id, style: (F.S.combo.svg.match(/data-style="([^"]+)"/) || [])[1], up: !document.getElementById('tb-up').hidden, title: document.getElementById('tb-name').textContent, want: F.SUBS[n.drilldown].title, parent: n.id };
    })()`);
    assert.equal(into.frame, into.id, 'the sub-figure is on the table');
    assert.equal(into.style, 'editorial-hairline', 'in the combination the reader chose');
    assert.ok(into.up, 'the title block leads back up');
    assert.equal(into.title, into.want);
    const out = await evaluate(`(async () => { document.getElementById('tb-up').click(); await new Promise((r) => setTimeout(r, 400)); return { frame: ${R}.S.fig.id, sel: ${R}.S.sel }; })()`);
    assert.deepEqual(out, { frame: 'root', sel: into.parent }, 'back on the parent, on the node it came from');
    assert.deepEqual(errors, []);
  });
});

browserTest('viewer: in Chrome, a figure switched to a print medium (pt) still fits the window', async () => {
  const raw = example('v2/architecture.fig.json');
  const { html } = build(raw, 'console-dark', 'web.interactive');
  await withPage(html, async ({ evaluate, errors }) => {
    await evaluate(`${R}.commit('console-dark', 'paper.nature.double'), true`);
    await evaluate(settled('console-dark@paper.nature.double'));
    const fit = await evaluate(`new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const s = document.querySelector('#world .sheet').getBoundingClientRect();
      res({ inside: s.left >= 0 && s.right <= innerWidth && s.top >= 0 && s.bottom <= innerHeight, fills: Math.max(s.width / innerWidth, s.height / innerHeight), readout: document.getElementById('readout-main').textContent, mark: document.getElementById('quality-mark').classList.contains('on') });
    })))`);
    assert.ok(fit.inside, 'the whole figure is in view');
    assert.ok(fit.fills > 0.5, `and uses the window (${fit.fills})`);
    assert.match(fit.readout, /mm$/, 'the scale bar reads millimetres on a print format');
    assert.equal(fit.mark, true, 'a dark style on a paper format fails its checks: the proof mark shows');
    assert.deepEqual(errors, []);
  });
});

// The design's layout rules, checked at the four review widths: no float
// covers another, none covers the fitted sheet, no text is cut off, nothing
// leaves the viewport. (docs: 设计验收 / 评审矩阵)
const LAYOUT_CHECKS = `(() => {
  const S = ${R}.S; const problems = [];
  const vis = (el) => el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && +getComputedStyle(el).opacity > 0.05 && el.getBoundingClientRect().width > 0;
  const ids = ['titleblock', 'cmdbar', 'actions', 'scalebar', 'viewbar', 'minimap', 'cards-toggle', 'panel', 'export', 'card', 'hint'];
  const rects = ids.map((id) => [id, document.getElementById(id)]).filter(([, el]) => vis(el)).map(([id, el]) => [id, el.getBoundingClientRect()]);
  const ov = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const allowed = new Set(['card|panel', 'panel|card', 'card|export', 'export|card', 'hint|card', 'card|hint']);
  const drawer = innerWidth < 1024 ? ['panel', 'export', 'card'] : [];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const [a, ra] = rects[i]; const [b, rb] = rects[j];
    if (ov(ra, rb) && !allowed.has(a + '|' + b) && !drawer.includes(a) && !drawer.includes(b)) problems.push('overlap ' + a + '/' + b);
  }
  for (const [id, r] of rects) if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) problems.push('offscreen ' + id);
  if (S.fit && !S.pageView && !S.presenting) {
    const sh = S.sheetEl.getBoundingClientRect();
    for (const [id, r] of rects) if (!['card', 'hint', 'panel', 'export'].includes(id) && ov(r, sh)) problems.push('covers-sheet ' + id);
  }
  for (const el of document.querySelectorAll('.float *')) {
    if (!vis(el) || el.children.length || el.closest('pre')) continue;
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'visible' && getComputedStyle(el).textOverflow !== 'ellipsis' && el.clientWidth > 0) {
      const t = (el.textContent || '').trim(); if (t) problems.push('clipped "' + t.slice(0, 18) + '"');
    }
  }
  return [...new Set(problems)];
})()`;
// Interface text visible to the reader (labels, aria, titles, placeholders),
// the figure itself excluded.
const UI_TEXT = `(() => {
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('#world, #a11y-nodes, svg, script, style, pre, .tb-name, #tb-up-t, #pal-list .pt, .card-scroll h2, #mm-body')) continue;
    for (const a of ['aria-label', 'title', 'placeholder']) if (el.getAttribute(a)) out.push(el.getAttribute(a));
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) out.push(n.textContent.trim());
  }
  return out;
})()`;

browserTest('viewer: in Chrome, the layout holds at 1440, 1024, 768 and 390 px with panels open', async () => {
  const raw = example('v2/architecture.fig.json');
  raw.views = [{ id: 'all', label: 'Overview', focus: [] }, { id: 'svc', label: 'Services', focus: ['api', 'auth', 'cart', 'pay'] }];
  raw.cards = [{ title: 'Payments is the hot path', body: 'Every checkout calls it twice.' }];
  const { html } = build(raw, 'editorial-hairline', 'web.interactive');
  const dir = mkdtempSync(path.join(tmpdir(), 'fs-viewer-'));
  try {
    const file = path.join(dir, 'viewer.html');
    writeFileSync(file, html);
    await withChrome(async ({ send, evaluate, navigate, errors }) => {
      for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
        await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
        await navigate(pathToFileURL(file).href);
        await evaluate('new Promise((r) => setTimeout(r, 300))');
        for (const [state, js] of [['open', ''], ['adjust', `${R}.openPanel(true)`], ['export', `${R}.openPanel(false); ${R}.openExport(true)`], ['card', `${R}.openExport(false); ${R}.selectNode('pay')`]]) {
          if (js) await evaluate(`(() => { ${js}; return new Promise((r) => setTimeout(r, 450)); })()`);
          assert.deepEqual(await evaluate(LAYOUT_CHECKS), [], `${w} px, ${state}`);
          const han = (await evaluate(UI_TEXT)).filter((t) => /[一-鿿]/.test(t));
          assert.deepEqual(han, [], `${w} px, ${state}: an English figure gets no Chinese interface text`);
        }
      }
      assert.deepEqual(errors, []);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Real key presses only: search a node, read its source, change the style, export.
browserTest('viewer: in Chrome, the whole reader flow works from the keyboard', async () => {
  const raw = example('v2/architecture.fig.json');
  const snippet = 'func Charge(ctx context.Context, o Order) error {\n\treturn gateway.Capture(ctx, o.ID)\n}';
  raw.components = raw.components.map((c) => (c.id === 'pay' ? { ...c, metrics: { p99: '180 ms' }, sources: [{ path: 'svc/pay/charge.go', lines: [12, 14], symbol: 'Charge', verified: true, snippet }] } : c));
  const { html } = build(raw, 'editorial-hairline', 'web.interactive');
  await withPage(html, async ({ send, evaluate, errors }) => {
    const key = async (k, mods = 0) => {
      const named = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38 };
      const text = k.length === 1 && !mods ? k : k === 'Enter' ? '\r' : undefined;
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, windowsVirtualKeyCode: named[k] ?? k.toUpperCase().charCodeAt(0), modifiers: mods, text, code: k.length === 1 ? `Key${k.toUpperCase()}` : k });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, windowsVirtualKeyCode: named[k] ?? k.toUpperCase().charCodeAt(0), modifiers: mods });
      await evaluate('new Promise((r) => setTimeout(r, 120))');
    };
    const type = async (t) => { await send('Input.insertText', { text: t }); await evaluate('new Promise((r) => setTimeout(r, 80))'); };
    await key('/');
    assert.equal(await evaluate(`document.activeElement.id`), 'pal-input', '/ opens the command palette');
    await type('charge.go');
    await key('Enter');
    assert.equal(await evaluate(`${R}.S.sel`), 'pay', 'a source file finds the node it is bound to');
    assert.equal(await evaluate(`${R}.S.cardExpanded`), true, 'and opens its full source');
    const card = await evaluate(`({ text: document.getElementById('card').textContent, lines: [...document.querySelectorAll('#card pre.code .ln')].map((l) => l.dataset.n) })`);
    assert.match(card.text, /p99/, 'key metrics');
    assert.match(card.text, /svc\/pay\/charge\.go/);
    assert.deepEqual(card.lines, ['12', '13', '14'], 'numbered from the bound line');
    await key('Escape'); await key('Escape');
    assert.equal(await evaluate(`${R}.S.sel`), null, 'Escape steps back out');
    await key('k', 4); // ⌘K
    await type('console-dark');
    await key('Enter');
    await evaluate(settled('console-dark@web.interactive'));
    await key('k', 4);
    await type('Export SVG');
    await key('Enter');
    await evaluate('new Promise((r) => setTimeout(r, 200))');
    assert.match(await evaluate(`document.getElementById('toasts').textContent`), /Exported figure\.svg/);
    await key('a');
    assert.equal(await evaluate(`${R}.S.panelOpen`), true, 'A opens Adjust');
    assert.equal(await evaluate(`document.getElementById('panel').contains(document.activeElement)`), true, 'and focus goes into it');
    await key('Escape');
    assert.equal(await evaluate(`${R}.S.panelOpen`), false);
    assert.deepEqual(errors, []);
  });
});

browserTest('viewer: in Chrome, the proof book fills with this figure in each style, and hovering previews without committing', async () => {
  const raw = example('pipeline.fig.json');
  const { html } = build(raw, 'editorial-hairline', 'web.interactive');
  await withPage(html, async ({ evaluate, errors }) => {
    await evaluate(`${R}.openPanel(true), true`);
    const n = await evaluate(until(`document.querySelectorAll('#panel .book .thumb .pic:not(.placeholder) img[src^="blob:"]').length >= ${SCREEN_STYLE_COUNT} && document.querySelectorAll('#panel .book .thumb .pic:not(.placeholder) img[src^="blob:"]').length`, 90000));
    assert.equal(n, SCREEN_STYLE_COUNT, 'every style suited to the format, drawn from this figure');
    const order = await evaluate(`[...document.querySelectorAll('#panel .book')[0].querySelectorAll('.thumb')].map((t) => t.dataset.style)`);
    assert.equal(order[0], 'editorial-hairline', 'the recommended style leads');
    // Hover previews on the sheet; clicking the previewed one keeps it without a second re-proof.
    const r = await evaluate(`(async () => {
      const F = ${R};
      const th = document.querySelector('#panel .thumb[data-style="console-dark"]');
      th.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
      await new Promise((res) => setTimeout(res, 700));
      const during = { previewing: F.S.previewing, committed: F.variant, shown: F.S.combo.style };
      th.click();
      await new Promise((res) => setTimeout(res, 50));
      return { during, after: F.variant, anim: !!F.S.anim, previewing: F.S.previewing };
    })()`);
    assert.deepEqual(r.during, { previewing: 'console-dark@web.interactive', committed: 'editorial-hairline@web.interactive', shown: 'console-dark' });
    assert.deepEqual([r.after, r.anim, r.previewing], ['console-dark@web.interactive', false, null]);
    assert.deepEqual(errors, []);
  });
});
