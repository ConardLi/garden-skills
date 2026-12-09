// Maintainer tool: the README images for figure-studio.
//   node scripts/tools/build-gallery.mjs [outDir]   (default: <repo>/dist/imgs/figure-studio)
// Needs a local Chrome/Edge/Chromium; nothing else. Writes WebP only; nothing here ships in the skill's output.
//   gallery/<name>.webp   one 4:3 card per showcase figure (assets/examples/showcase), on the figure's own paper
//   reader.webp           the interactive reader with a node's detail card open
//   diff.webp             the Before / Changes / After page for a revised version of the same figure
//   styles.webp           one structure file in twelve styles
// The cover lives with the other skill covers (temp/posters/cover.html, dist/imgs/covers/figure-studio.webp).
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { produce } from '../lib/engine.mjs';
import { sheetSvg } from '../lib/compose.mjs';
import { findBrowser, svgToPng } from '../lib/browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skill = path.resolve(here, '..', '..');
const out = path.resolve(process.argv[2] ?? path.join(skill, '..', '..', 'dist', 'imgs', 'figure-studio'));
const examples = path.join(skill, 'assets', 'examples');
const showcaseDir = path.join(examples, 'showcase');
const browser = findBrowser();
if (!browser) { console.error('needs a local Chrome, Edge or Chromium'); process.exit(1); }
mkdirSync(path.join(out, 'gallery'), { recursive: true });
const tmp = mkdtempSync(path.join(os.tmpdir(), 'fs-gallery-'));

// Showcase: one figure per kind or pattern, each in the style and medium that suits it best.
// Order is the README order (four per row).
const SHOWCASE = [
  ['ai-support', 'product-light', 'doc.canvas'],
  ['rag-method', 'ml-paper-pastel', 'paper.nature.double'],
  ['oauth-pkce', 'product-dark', 'doc.wide'],
  ['order-lifecycle', 'swiss-grid', 'doc.wide'],
  ['commerce-erd', 'blueprint', 'doc.canvas'],
  ['release-workflow', 'console-dark', 'doc.canvas'],
  ['payment-incident', 'editorial-hairline', 'doc.wide'],
  ['checkout-trace', 'product-light', 'doc.wide'],
  ['system-design', 'sticky-notes', 'doc.wide'],
  ['nsfc-roadmap', 'cn-thesis', 'grant.nsfc'],
  ['paper-panels', 'journal-plain', 'paper.nature.double'],
  ['data-flywheel', 'chalkboard', 'doc.wide'],
];

const cli = path.join(skill, 'scripts', 'fig.mjs');
const fig = (args, cwd = tmp) => {
  const r = spawnSync(process.execPath, [cli, ...args, '--offline'], { encoding: 'utf8', cwd });
  if (r.status !== 0) throw new Error(`fig ${args.join(' ')}\n${r.stdout}\n${r.stderr}`);
  return r;
};
const chrome = (args) => {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'fs-chrome-'));
  const r = spawnSync(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${profile}`, ...args], { timeout: 90000, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  rmSync(profile, { recursive: true, force: true });
  return r;
};
const shot = (url, png, w = 1440, h = 900) => chrome([`--window-size=${w},${h}`, '--force-device-scale-factor=2', '--virtual-time-budget=6000', `--screenshot=${png}`, url]);

// PNG -> WebP through a canvas in the same browser: the image is fitted into a w x h frame on `bg`,
// `margin` (a fraction of the frame) on every side. Chrome encodes the WebP; no image library needed.
let n = 0;
const toWebp = (png, file, { w, h, bg = '#ffffff', margin = 0, quality = 0.88 }) => {
  const page = path.join(tmp, `webp-${n++}.html`);
  writeFileSync(page, `<!doctype html><body><script>
const img = new Image();
img.onload = () => {
  const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h};
  const g = c.getContext('2d'); g.fillStyle = ${JSON.stringify(bg)}; g.fillRect(0, 0, ${w}, ${h});
  const k = Math.min(${w} * (1 - 2 * ${margin}) / img.width, ${h} * (1 - 2 * ${margin}) / img.height);
  const dw = Math.round(img.width * k), dh = Math.round(img.height * k);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, Math.round((${w} - dw) / 2), Math.round((${h} - dh) / 2), dw, dh);
  document.body.textContent = c.toDataURL('image/webp', ${quality});
};
img.src = 'data:image/png;base64,${readFileSync(png).toString('base64')}';
</script></body>`);
  const r = chrome(['--virtual-time-budget=20000', '--dump-dom', pathToFileURL(page).href]);
  const m = /data:image\/webp;base64,([A-Za-z0-9+/=]+)/.exec(r.stdout ?? '');
  if (!m) throw new Error(`WebP encoding failed for ${png}: ${(r.stderr || '').split('\n').slice(-3).join(' ')}`);
  writeFileSync(file, Buffer.from(m[1], 'base64'));
};
const paperOf = (svgFile) => /<rect id="fig-paper"[^>]*fill="([^"]+)"/.exec(readFileSync(svgFile, 'utf8'))?.[1] ?? '#ffffff';

// Work on copies so the brand marks file sits next to every figure and nothing is written into the skill.
for (const f of [...SHOWCASE.map(([name]) => `${name}.fig.json`), 'fig-brands.json']) copyFileSync(path.join(showcaseDir, f), path.join(tmp, f));

// 1. Showcase cards.
for (const [name, style, medium] of SHOWCASE) {
  fig(['export', `${name}.fig.json`, '--style', style, '--medium', medium, '--to', 'svg,png', '--out', 'out', '--json']);
  const base = path.join(tmp, 'out', name);
  toWebp(`${base}.png`, path.join(out, 'gallery', `${name}.webp`), { w: 1440, h: 1080, bg: paperOf(`${base}.svg`), margin: 0.07 });
  console.log('gallery', name, style, medium);
}

// 2. The interactive reader, opened on one node so its detail card shows.
fig(['finalize', 'ai-support.fig.json', '--out', 'html', '--no-browser-check', '--json']);
const readerPng = path.join(tmp, 'reader.png');
shot(`${pathToFileURL(path.join(tmp, 'html', 'ai-support.html')).href}?focus=agent&theme=light`, readerPng);
toWebp(readerPng, path.join(out, 'reader.webp'), { w: 2000, h: 1250 });

// 3. A revision of the same figure: a guardrail before the model, the retriever renamed, the CRM gone.
const head = JSON.parse(readFileSync(path.join(tmp, 'ai-support.fig.json'), 'utf8'));
head.components = head.components.filter((c) => c.id !== 'crm');
head.connections = head.connections.filter((e) => e.from !== 'crm' && e.to !== 'crm');
Object.assign(head.components.find((c) => c.id === 'rag'), { label: 'Hybrid retriever', note: 'BM25 + vectors' });
head.components.splice(head.components.findIndex((c) => c.id === 'agent') + 1, 0, { id: 'guard', label: 'Guardrails', role: 'policy', note: 'PII filter', parent: 'svc' });
head.connections.find((e) => e.from === 'agent' && e.to === 'llm').from = 'guard';
head.connections.push({ from: 'agent', to: 'guard', kind: 'emphasis' });
head.mainPath = ['user', 'web', 'gw', 'conv', 'agent', 'guard', 'llm'];
head.tiers = [['user', 'edge'], ['prod'], ['llm']];
writeFileSync(path.join(tmp, 'ai-support-next.fig.json'), JSON.stringify(head));
fig(['diff', 'ai-support.fig.json', 'ai-support-next.fig.json', '--style', 'product-light', '--out', 'html', '--json']);
const diffPng = path.join(tmp, 'diff.png');
shot(pathToFileURL(path.join(tmp, 'html', 'ai-support-next.diff.html')).href, diffPng);
toWebp(diffPng, path.join(out, 'diff.webp'), { w: 2000, h: 1250 });

// 4. One structure file in twelve styles, four from each family.
const FAMILY = {
  'ml-paper-pastel': 'science', 'journal-plain': 'science', 'textbook-line': 'science',
  'sketch-marker': 'hand-drawn', 'whiteboard': 'hand-drawn', 'chalkboard': 'hand-drawn', 'sticky-notes': 'hand-drawn', 'pencil-draft': 'hand-drawn', 'notebook': 'hand-drawn',
  'product-light': 'engineering', 'blueprint': 'engineering', 'console-dark': 'engineering',
};
const agent = JSON.parse(readFileSync(path.join(examples, 'agent.fig.json'), 'utf8'));
const tiles = Object.entries(FAMILY).map(([style, family]) => {
  const p = produce(structuredClone(agent), { style, medium: 'doc.wide', cjk: false });
  if (!p.ok) throw new Error(`${style}: ${p.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)}`);
  return { svg: p.rendered.svg, width: p.result.scene.width, height: p.result.scene.height, label: style, sub: family, status: p.status };
});
const sheet = sheetSvg(tiles, { columns: 3, title: 'One structure file, twelve of the seventeen styles', maxTileWidth: 620 });
const stylesPng = path.join(tmp, 'styles.png');
svgToPng(sheet.svg, stylesPng, { width: sheet.width, height: sheet.height, unit: 'px', scale: 2 });
toWebp(stylesPng, path.join(out, 'styles.webp'), { w: 2000, h: 1250, bg: '#f3f1ec' });

rmSync(tmp, { recursive: true, force: true });
console.log(`wrote gallery/*.webp, reader.webp, diff.webp and styles.webp to ${out}`);
