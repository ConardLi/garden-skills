// PDF and PNG come from the Chrome or Edge already on the machine, run headless.
// Nothing is downloaded. When no browser is found the caller is told what to install.
import { existsSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const CANDIDATES = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  ],
  linux: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable'],
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ],
};

let cached;
export function findBrowser() {
  if (cached !== undefined) return cached;
  const env = process.env.FIG_BROWSER || process.env.CHROME_PATH;
  if (env && existsSync(env)) return (cached = env);
  for (const c of CANDIDATES[process.platform] ?? CANDIDATES.linux) {
    if (path.isAbsolute(c)) { if (existsSync(c)) return (cached = c); continue; }
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [c], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return (cached = r.stdout.trim().split(/\r?\n/)[0]);
  }
  return (cached = null);
}

export const browserHint = () => 'No Chrome, Edge or Chromium was found. Install one, or point FIG_BROWSER at its executable. SVG, HTML, PPTX, draw.io and Excalidraw do not need a browser.';

function run(args, timeout = 60000, maxBuffer = 16 * 1024 * 1024) {
  const bin = findBrowser();
  if (!bin) throw new Error(browserHint());
  const profile = mkdtempSync(path.join(os.tmpdir(), 'figure-studio-chrome-'));
  try {
    const r = spawnSync(bin, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', `--user-data-dir=${profile}`, ...args], { encoding: 'utf8', timeout, maxBuffer });
    if (r.error) throw r.error;
    return r;
  } finally { rmSync(profile, { recursive: true, force: true }); }
}

const wrap = (svg, wCss, hCss, page) => `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: ${page ?? `${wCss} ${hCss}`}; margin: 0 }
html, body { margin: 0; padding: 0; background: transparent }
svg { display: block; width: ${wCss}; height: ${hCss} }
</style></head><body>${svg}</body></html>`;

function withTempHtml(html, fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'figure-studio-'));
  const file = path.join(dir, 'figure.html');
  writeFileSync(file, html);
  try { return fn(`file://${file.split(path.sep).join('/')}`); } finally { rmSync(dir, { recursive: true, force: true }); }
}

// width/height are in `unit` (pt or px). The PDF page is exactly the figure.
export function svgToPdf(svg, outFile, { width, height, unit }) {
  const css = (v) => (unit === 'pt' ? `${v}pt` : `${v}px`);
  return withTempHtml(wrap(svg, css(width), css(height)), (url) => {
    const r = run([`--print-to-pdf=${outFile}`, '--no-pdf-header-footer', '--print-to-pdf-no-header', url]);
    if (!existsSync(outFile)) throw new Error(`PDF export failed: ${(r.stderr || '').split('\n').slice(-3).join(' ')}`);
    return outFile;
  });
}

// PNG at the medium's resolution: `dpi` for print units, device scale for px.
export function svgToPng(svg, outFile, { width, height, unit, dpi = 192, scale = null, background = true }) {
  const cssW = unit === 'pt' ? (width * 96) / 72 : width, cssH = unit === 'pt' ? (height * 96) / 72 : height;
  const k = scale ?? dpi / 96;
  const w = Math.ceil(cssW), h = Math.ceil(cssH);
  return withTempHtml(wrap(svg, `${cssW}px`, `${cssH}px`), (url) => {
    const r = run([`--screenshot=${outFile}`, `--window-size=${w},${h}`, `--force-device-scale-factor=${k}`, background ? '--default-background-color=ffffffff' : '--default-background-color=00000000', url]);
    if (!existsSync(outFile)) throw new Error(`PNG export failed: ${(r.stderr || '').split('\n').slice(-3).join(' ')}`);
    return { file: outFile, pixels: [Math.round(w * k), Math.round(h * k)], dpi: unit === 'pt' ? Math.round(k * 96) : null };
  });
}

export const pngSize = (file) => { const b = readFileSync(file); return b.length > 24 && b.toString('ascii', 1, 4) === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };

// The first screen, measured: the viewer page opened in a real browser window
// (1600 × 1000 by default), read once its opening camera has settled. Label
// size comes from the text itself (its drawn width over its own width), so it
// counts the toolbars, the readable-zoom start and the browser's own layout.
const MEASURE = (labelSize) => `<script>(function(){
function go(){try{
var o={vw:innerWidth,vh:innerHeight};var w=document.getElementById('world');var svg=w&&w.querySelector('svg');
if(!svg){say({error:'no figure'});return;}
var ts=svg.querySelectorAll('.fig-node text');var ks=[],sizes=[];
for(var i=0;i<ts.length&&ks.length<400;i++){var t=ts[i];if(!(t.textContent||'').trim())continue;var b=t.getBBox();if(!b.width)continue;var r=t.getBoundingClientRect();ks.push(r.width/b.width);sizes.push(+t.getAttribute('font-size')||0);}
ks.sort(function(a,b){return a-b});var k=ks.length?ks[Math.floor(ks.length/2)]:0;
var fr=svg.getBoundingClientRect();var ix=Math.max(0,Math.min(fr.right,innerWidth)-Math.max(fr.left,0));var iy=Math.max(0,Math.min(fr.bottom,innerHeight)-Math.max(fr.top,0));
o.scale=k;o.labelPx=${Number(labelSize) || 0}*k;o.smallestPx=sizes.length?Math.min.apply(null,sizes.filter(function(s){return s>0}))*k:null;
o.figure=[Math.round(fr.width),Math.round(fr.height)];o.coverage=(ix*iy)/(innerWidth*innerHeight);o.visible=fr.width*fr.height?(ix*iy)/(fr.width*fr.height):0;o.texts=ks.length;
say(o);}catch(e){say({error:String(e&&e.message||e)});}}
// The page is replaced by the answer alone, so the dumped DOM stays small.
function say(v){document.documentElement.innerHTML='<head><title>FSM:'+JSON.stringify(v).replace(/</g,'\\u003c')+'</title></head><body></body>';}
setTimeout(go,1800);})();</script>`;

export function measureFirstScreen(html, { width = 1600, height = 1000, labelSize = 15 } = {}) {
  const script = MEASURE(labelSize);
  const page = /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${script}</body>`) : html + script;
  return withTempHtml(page, (url) => {
    const r = run([`--window-size=${width},${height}`, '--virtual-time-budget=6000', '--dump-dom', url], 90000);
    const m = /<title>FSM:([\s\S]*?)<\/title>/.exec(r.stdout || '');
    if (!m) throw new Error('the page did not report its first screen');
    const raw = JSON.parse(m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
    if (raw.error) throw new Error(raw.error);
    const r2 = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
    return { window: [width, height], labelPx: r2(raw.labelPx), smallestPx: r2(raw.smallestPx), coverage: r2(raw.coverage), visible: r2(raw.visible), figure: raw.figure, texts: raw.texts };
  });
}
