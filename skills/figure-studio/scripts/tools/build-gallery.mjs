// Maintainer tool: README gallery images for the schema 2 kinds and the HTML deliverables.
//   node scripts/tools/build-gallery.mjs [outDir]   (default: <repo>/dist/imgs/figure-studio)
// Needs a local Chrome/Edge/Chromium. Writes PNGs only; nothing here ships in the skill's output.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { produce } from '../lib/engine.mjs';
import { sheetSvg } from '../lib/compose.mjs';
import { findBrowser, svgToPng } from '../lib/browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const skill = path.resolve(here, '..', '..');
const out = path.resolve(process.argv[2] ?? path.join(skill, '..', '..', 'dist', 'imgs', 'figure-studio'));
const fig = (rel) => JSON.parse(readFileSync(path.join(skill, 'assets', 'examples', rel), 'utf8'));
const browser = findBrowser();
if (!browser) { console.error('needs a local Chrome, Edge or Chromium'); process.exit(1); }
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(path.join(os.tmpdir(), 'fs-gallery-'));

// 1. Six schema 2 kinds in one style, each solved on its own.
const timeline = fig('v2/timeline.fig.json');
timeline.links = [['deploy', 'alert', 'causes'], ['rollback', 'ok']].filter(([a, b]) => timeline.events.some((e) => e.id === a) && timeline.events.some((e) => e.id === b));
const kinds = [['architecture', fig('v2/architecture.fig.json')], ['sequence', fig('v2/sequence.fig.json')], ['erd', fig('v2/erd.fig.json')], ['lifecycle', fig('v2/lifecycle.fig.json')], ['timeline', timeline], ['waterfall', fig('v2/waterfall.fig.json')]];
const tiles = kinds.map(([k, raw]) => {
  const p = produce(raw, { style: 'editorial-hairline', medium: 'doc.wide', cjk: false });
  if (!p.ok) throw new Error(`${k}: ${p.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)}`);
  const s = p.result.scene;
  return { svg: p.rendered.svg, width: s.width, height: s.height, label: `kind: ${k}`, sub: 'editorial-hairline', status: p.status };
});
const sheet = sheetSvg(tiles, { columns: 2, title: 'One engine, fourteen diagram kinds — six of them', maxTileWidth: 720 });
svgToPng(sheet.svg, path.join(out, 'kinds-sheet.png'), { width: sheet.width, height: sheet.height, unit: 'px', scale: 2 });

// 2. Screenshots of the HTML deliverables, produced by the real CLI.
const cli = path.join(skill, 'scripts', 'fig.mjs');
const node = (args) => { const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' }); if (r.status > 1) throw new Error(r.stderr); return r; };
const shot = (html, png, w = 1440, h = 900) => {
  const profile = mkdtempSync(path.join(os.tmpdir(), 'fs-chrome-'));
  spawnSync(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${profile}`, `--window-size=${w},${h}`, '--force-device-scale-factor=2', '--virtual-time-budget=4000', `--screenshot=${png}`, html.startsWith('/') ? `file://${html}` : html], { timeout: 60000 });
  rmSync(profile, { recursive: true, force: true });
};

const arch = path.join(tmp, 'checkout.fig.json');
writeFileSync(arch, JSON.stringify(fig('v2/architecture.fig.json')));
node(['finalize', arch, '--style', 'console-dark', '--out', tmp, '--json']);
shot(`${path.join(tmp, 'checkout.html')}?theme=dark&style=console-dark&route=user~pg`, path.join(out, 'reader.png'));

const head = structuredClone(fig('v2/architecture.fig.json'));
const els = head.components ?? head.nodes, links = head.connections ?? head.edges;
els.find((n) => n.id === 'cart').label = 'Cart v2';
els.push({ id: 'edgecache', role: 'cache', label: 'Edge cache' });
links.push({ from: 'cdn', to: 'edgecache', label: 'GET' });
const bus = links.findIndex((e) => e.to === 'bus');
if (bus >= 0) links.splice(bus, 1);
const headFile = path.join(tmp, 'checkout-next.fig.json');
writeFileSync(headFile, JSON.stringify(head));
node(['diff', arch, headFile, '--out', tmp, '--json']);
shot(path.join(tmp, 'checkout-next.diff.html'), path.join(out, 'diff.png'));

rmSync(tmp, { recursive: true, force: true });
console.log(`wrote kinds-sheet.png, reader.png, diff.png to ${out}`);
