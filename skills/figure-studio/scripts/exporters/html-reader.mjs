// Builds the unified viewer: one self-contained HTML file that opens on the
// recommended style × medium (pre-rendered, zero layout work on open) and can
// re-solve any other combination in a background Web Worker.
//
//   payload   recommended SVG, graph, element boxes, drilldown sub-figures,
//             verified sources, Office files for the recommended combination
//   engine    (unless engine: false) the engine's modules, style packs, medium
//             table and a font atlas, as inert <script type="text/plain"> tags
//   runtime   assets/viewer-runtime.js, inlined: starts the worker on demand,
//             caches by style@medium, cancels superseded runs
//
// No external links; works from file://.
import { readFileSync, existsSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import path from 'node:path';
import { ASSETS_DIR, listStyles, loadMediums, loadStyle } from '../lib/store.mjs';
import { resolveMedium } from '../lib/style.mjs';
import { produce } from '../lib/engine.mjs';
import { exportPptx } from '../lib/export-pptx.mjs';
import { exportDrawio } from '../lib/export-drawio.mjs';
import { exportExcalidraw } from '../lib/export-excalidraw.mjs';
import { compactSceneGeometry, sceneGraph, comboKey, diagnosticView } from '../lib/geometry.mjs';
import { engineTags, safeScript, safeJson } from './engine-bundle.mjs';

export { compactSceneGeometry };

// The interface speaks Simplified Chinese or English, following the figure:
// its `lang`, else Han characters in its text (kana or Hangul mean Japanese or
// Korean, which fall back to English).
export function viewerLang(langHint, rawText) {
  const code = String(langHint || '').trim().toLowerCase();
  if (code === 'zh' || code.startsWith('zh-')) return 'zh';
  if (code) return 'en';
  return !/[぀-ヿ가-힯]/.test(rawText) && /[一-鿿]/.test(rawText) ? 'zh' : 'en';
}

const RUNTIME_SLOT = '<!--__RUNTIME__-->';
const ENGINE_SLOT = '<!--__ENGINE__-->';

// IBM Plex Mono, ASCII subset (OFL, see assets/fonts/IBMPlexMono-OFL.txt): the
// one embedded interface font, used for source code only.
function fontFaces() {
  const f = path.join(ASSETS_DIR, 'fonts', 'IBMPlexMono-Regular.subset.woff');
  if (!existsSync(f)) return '';
  return `@font-face{font-family:"IBM Plex Mono";font-weight:400;font-style:normal;font-display:swap;src:url(data:font/woff;base64,${readFileSync(f).toString('base64')}) format("woff")}`;
}

// Shipped without comment lines and indentation (the sources stay readable in
// assets/). Only whole-line // comments go, so strings and URLs are untouched.
const compactJs = (src) => src.split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/^\s+/, '')).filter(Boolean).join('\n');
const compactCss = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

// The page shell with its styles, script and runtime inlined; the payload and
// engine slots are still open.
let shellCache = null;
function shell() {
  const read = (f) => readFileSync(path.join(ASSETS_DIR, f), 'utf8');
  const stamp = ['reader.html', 'reader.css', 'reader.js', 'viewer-runtime.js'].map((f) => read(f).length).join(':');
  if (shellCache?.stamp === stamp) return shellCache.html;
  const html = read('reader.html')
    .replace('/*__FONT_FACES__*/', () => fontFaces())
    .replace('/*__CSS__*/', () => compactCss(read('reader.css')))
    .replace(RUNTIME_SLOT, () => `<script>\n${safeScript(compactJs(read('viewer-runtime.js')))}\n</script>`)
    .replace('/*__JS__*/', () => safeScript(compactJs(read('reader.js'))));
  shellCache = { stamp, html };
  return html;
}

// Styles and formats the viewer can offer, with the names it shows for them.
function stylesTable(dirs) {
  const out = {};
  for (const s of listStyles({ dirs })) {
    let color = {};
    let nameEn = null, pair = null;
    try { const { style } = loadStyle(s.id, { dirs }); color = style.color ?? {}; nameEn = style.nameEn ?? null; pair = style.pair ?? null; } catch { /* listed but unreadable */ }
    out[s.id] = { name: s.name ?? s.id, nameEn: nameEn ?? s.id, family: s.family ?? null, dark: !!s.dark, pair: pair ?? null, paper: color.paper ?? '#ffffff', ink: color.ink ?? '#1f2933', line: color.line ?? color.ink ?? '#46505b' };
  }
  return out;
}
function mediumsTable() {
  const table = loadMediums();
  const out = {};
  for (const id of Object.keys(table.mediums)) {
    const m = resolveMedium(id, table);
    out[id] = {
      name: m.name ?? id, nameEn: m.nameEn ?? id, group: m.group, unit: m.unit, width: m.width, maxHeight: m.maxHeight ?? null,
      unbounded: !!m.unbounded, page: m.page ?? null, canvas: m.canvas ?? null,
      minType: m.type?.min ?? null, fontNames: m.fonts?.names ?? [], dpi: m.raster?.dpi ?? null,
      styles: m.styles ?? [], status: m.status ?? null,
    };
  }
  return out;
}

// One solved combination as the payload carries it (the same shape the
// background engine returns, minus the graph, which is shared).
function comboOfRun(run) {
  const scene = run.result.scene;
  const subs = run.subruns && Object.keys(run.subruns).length
    ? Object.fromEntries(Object.entries(run.subruns).filter(([, sr]) => sr?.svg).map(([id, sr]) => [id, { svg: sr.svg, scene: compactSceneGeometry(sr.scene) }]))
    : null;
  return {
    key: comboKey(run.styleId, run.medium.id), style: run.styleId, medium: run.medium.id,
    label: run.result.theme.name || run.styleId, dark: !!run.result.theme.colors.dark, paper: run.result.theme.colors.paper ?? null,
    svg: run.rendered.svg, scene: compactSceneGeometry(scene),
    status: run.status, gates: run.gates, labelSize: Math.round(run.result.theme.labelSize * 100) / 100,
    diagnostics: (run.diagnostics || []).map(diagnosticView),
    subscenes: subs,
  };
}

const stem = (file) => String(file || 'figure').replace(/^.*[\\/]/, '').replace(/\.fig\.json$|\.json$/i, '') || 'figure';

// opts:
//   engine               embed the in-page engine (default true); false = browse-only page
//   includeOfficeExports pre-build PPTX, draw.io and Excalidraw for the recommended combination
//   source               the structure file name shown in "copy parameters" commands
//   kept                 kept layouts (<name>.layout.json), so re-solved combinations match `fig export`
//   dirs                 extra style pack directories

export function buildReaderHtml(p, rawInput = null, { includeOfficeExports = true, engine = true, source = null, kept = null, dirs = [] } = {}) {
  const fig = p.fig;
  const scene = p.result.scene;
  const graph = sceneGraph(scene, fig);
  const sampleText = JSON.stringify({ t: fig.title, s: fig.subtitle, n: graph.nodes.slice(0, 8).map((x) => x.label) });
  const lang = viewerLang(fig.lang, sampleText);

  const primaryKey = comboKey(p.styleId, p.medium.id);
  const combos = { [primaryKey]: comboOfRun(p) };

  // A style that comes in a light and a dark pair (product-light / product-dark)
  // travels with its twin, so the page can follow the reader's system setting
  // without solving anything.
  const pairId = p.resolved?.style?.pair ?? null;
  const small = (fig.nodes?.length ?? 0) <= 65;
  if (rawInput && small && pairId) {
    const avail = listStyles({ dirs });
    const ids = avail.some((s) => s.id === pairId) ? [pairId] : [];
    for (const altId of ids) {
      try {
        // Same medium as the primary run, so switching keeps the size and the arrangement.
        const altRun = produce(rawInput, { style: altId, medium: p.medium.id, dirs });
        if (altRun.rendered) combos[comboKey(altId, p.medium.id)] = comboOfRun(altRun);
      } catch { /* optional variant */ }
    }
  }

  // C4 drilldown sub-figures: their graphs; their drawings travel with each combination.
  const subscenes = p.subruns && Object.keys(p.subruns).length
    ? Object.fromEntries(Object.entries(p.subruns).map(([id, sr]) => [id, { title: sr.title, subtitle: sr.subtitle || '', graph: sceneGraph(sr.scene, {}), ...(sr.expand ? { expand: sr.expand, overview: true } : {}) }]))
    : null;

  // Office files for the recommended combination: no layout needed to export them.
  let exportsPayload = null;
  if (includeOfficeExports) {
    try {
      exportsPayload = {
        key: primaryKey,
        pptxBase64: Buffer.from(exportPptx(p, { deflate: (b) => deflateRawSync(b) }).bytes).toString('base64'),
        drawioXml: exportDrawio(p).xml,
        excalidrawJson: JSON.stringify(exportExcalidraw(p).json),
      };
    } catch { /* not every kind exports to Office */ }
  }

  const src = source || 'figure.fig.json';
  const payload = {
    schema: 4,
    lang,
    kind: fig.kind ?? fig.pattern,
    title: fig.title || 'Figure',
    subtitle: fig.subtitle || '',
    caption: fig.caption || rawInput?.caption || '',
    source: src,
    base: stem(src),
    mainPath: Array.isArray(fig.mainPath) ? fig.mainPath : [],
    recommended: { style: p.styleId, medium: p.medium.id, key: primaryKey },
    combos,
    graph,
    subscenes,
    exports: exportsPayload,
    engine: !!engine,
    styles: stylesTable(dirs),
    mediums: mediumsTable(),
  };

  const initialTheme = p.result.theme.colors.dark ? 'dark' : 'light';
  const safeTitle = (fig.title || 'Figure Studio').replace(/[<&"]/g, '');
  return shell()
    .replace('lang="en" data-theme="dark"', `lang="${lang === 'zh' ? 'zh-CN' : 'en'}" data-theme="${initialTheme}"`)
    .replace('__TITLE__', () => (lang === 'zh' ? `${safeTitle}，Figure Studio` : `${safeTitle}, Figure Studio`))
    .replace(ENGINE_SLOT, () => (engine ? engineTags(p, rawInput, { dirs, kept }) : ''))
    .replace('__READER_DATA__', () => safeJson(JSON.stringify(payload)));
}
