// What a viewer page needs to re-solve its figure in the browser: the engine's
// browser-safe modules, the style packs, the medium table and a font atlas cut
// to the characters this figure uses. Used by the viewer (html-reader.mjs).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STYLES_DIR, loadMediums, loadFontEnv, loadStyle, listStyles } from '../lib/store.mjs';
import { atlasOf } from '../lib/font.mjs';

const SCRIPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const keyOf = (absFile) => path.relative(SCRIPTS_DIR, absFile).split(path.sep).join('/').replace(/\.mjs$/, '');

// Every module reachable from `entry` (e.g. 'lib/viewer-worker'), with relative
// imports rewritten to `fs:<key>`. Returned in dependency order: each module
// comes after everything it imports, so the page can turn them into blob URLs
// one by one. Fails on Node-only imports and on import cycles.
export function collectEngineModules(entry = 'lib/viewer-worker') {
  const done = new Map();
  const visiting = new Set();
  const visit = (absFile) => {
    const key = keyOf(absFile);
    if (done.has(key)) return;
    if (visiting.has(key)) throw new Error(`${key}.mjs is part of an import cycle; the in-page engine loads modules in dependency order`);
    visiting.add(key);
    const src = readFileSync(absFile, 'utf8');
    if (/from\s+['"]node:/.test(src) || /import\(\s*['"]node:/.test(src)) throw new Error(`${key}.mjs imports a Node-only module and cannot run in the browser`);
    const dir = path.dirname(absFile);
    const rewritten = src.replace(/from\s+['"](\.[^'"]+?)\.mjs['"]/g, (_m, spec) => {
      const target = path.resolve(dir, `${spec}.mjs`);
      visit(target);
      return `from 'fs:${keyOf(target)}'`;
    });
    const compact = rewritten
      .split('\n')
      .filter((l) => !/^\s*\/\//.test(l))
      .map((l) => l.replace(/^\s+/, ''))
      .join('\n');
    visiting.delete(key);
    done.set(key, compact);
  };
  visit(path.join(SCRIPTS_DIR, `${entry}.mjs`));
  return [...done];
}

// Characters the engine writes itself (separators, ellipses, ranges, arrows),
// not only what the author typed. A glyph missing from the atlas is dropped
// from outlined text, so the page would draw a different label than the CLI.
const ENGINE_CHARS = ' 0123456789.,:;-+×→←↔⇒()%/[]{}<>«»★·•…⋯–—≤≥±°\'"';

// Every character the figure can show in any style: the authored text in every
// case, plus what the recommended run actually laid out.
function collectAllTextChars(raw, scene = null) {
  let str = JSON.stringify(raw ?? {}) + ENGINE_CHARS;
  if (scene) for (const n of [...(scene.nodes || []), ...(scene.texts || []), ...(scene.notes || [])]) for (const b of [n.label, n.note, n.text]) for (const l of b?.lines ?? []) str += l.text ?? '';
  return [...new Set([...str, ...str.toUpperCase(), ...str.toLowerCase()])];
}

// The data createStudio() runs on.
// kept: the kept layouts by style@medium, as `fig export` uses them.
export function engineData(p, rawInput = null, { dirs = [], kept = null } = {}) {
  const styles = {};
  const ids = [...readdirSync(STYLES_DIR).filter((d) => existsSync(path.join(STYLES_DIR, d, 'style.json')))];
  for (const id of ids) {
    const dir = path.join(STYLES_DIR, id);
    const metrics = existsSync(path.join(dir, 'metrics.json')) ? JSON.parse(readFileSync(path.join(dir, 'metrics.json'), 'utf8')) : null;
    styles[id] = { style: JSON.parse(readFileSync(path.join(dir, 'style.json'), 'utf8')), metrics: metrics ? { faces: metrics.faces } : null };
  }
  const faces = {};
  for (const s of Object.values(styles)) { Object.assign(faces, s.metrics?.faces ?? {}); s.metrics = null; }
  for (const f of Object.values(faces)) delete f.source;
  for (const [id, s] of Object.entries(styles)) if (!s.style.extends) styles[id].metrics = { faces };

  const authoredRaw = rawInput ?? fallbackRawFromFig(p.fig);
  const chars = collectAllTextChars(authoredRaw, p.result?.scene);
  const atlases = {}, fontEnv = {};
  for (const s of listStyles({ dirs })) {
    const { style } = loadStyle(s.id, { dirs });
    const { env } = loadFontEnv(style);
    for (const [key, e] of Object.entries(env)) {
      if (fontEnv[key]) continue;
      const latinName = e.unified ? 'cjk' : 'latin';
      if (e.latin && !atlases.latin && !e.unified) atlases.latin = atlasOf(e.latin, chars);
      if (e.cjk && !atlases.cjk) atlases.cjk = atlasOf(e.cjk, chars);
      fontEnv[key] = { latin: latinName, cjk: e.cjk ? 'cjk' : null, unified: e.unified, latinName: e.latinName, cjkName: e.cjkName };
    }
  }
  return { fig: authoredRaw, styles, mediums: loadMediums(), atlases, fontEnv, prefer: kept ?? {}, initial: { style: p.styleId, medium: p.medium.id }, title: p.fig?.title ?? '' };
}

export const safeScript = (s) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
// JSON inside <script>: "</script" and "<!--" starting with \u003c are valid JSON and never close the tag.
export const safeJson = (s) => s.replace(/<(?=\/script|!--)/gi, '\\u003c');

// One inert script tag the browser neither parses nor runs: the modules (in
// dependency order) and the engine data as JSON, raw-deflated and base64'd.
// About a third of the plain size; the worker inflates it with
// DecompressionStream the first time the viewer needs to re-solve.
export const ENGINE_ENTRY = 'lib/viewer-worker';
export function engineTags(p, rawInput = null, { dirs = [], kept = null } = {}) {
  const modules = collectEngineModules(ENGINE_ENTRY);
  const bundle = JSON.stringify({ entry: ENGINE_ENTRY, modules, data: engineData(p, rawInput, { dirs, kept }) });
  const packed = deflateRawSync(Buffer.from(bundle, 'utf8'), { level: 9 }).toString('base64');
  return `<script type="text/plain" id="fs-engine" data-encoding="deflate-raw+base64" data-modules="${modules.length}">${packed}</script>`;
}

// The engine bundle back out of a viewer page (tests and tools).
export function readEngine(html) {
  const m = html.match(/<script type="text\/plain" id="fs-engine"[^>]*>([^<]*)<\/script>/);
  return m ? JSON.parse(inflateRawSync(Buffer.from(m[1], 'base64')).toString('utf8')) : null;
}

export function fallbackRawFromFig(fig) {
  return {
    schema: fig.schema ?? 1,
    ...(fig.kind ? { kind: fig.kind } : { pattern: fig.pattern }),
    title: fig.title || undefined,
    subtitle: fig.subtitle || undefined,
    flow: fig.flowGiven ? fig.flow : undefined,
    lang: fig.lang ?? undefined,
    nodes: (fig.nodes || []).map((n) => ({ id: n.id, kind: n.kind, role: n.role ?? undefined, label: n.rawLabel ?? n.label, note: n.rawNote ?? n.note ?? undefined, glyph: n.glyph ?? undefined, state: n.state ?? undefined, focal: n.focal || undefined })),
    edges: (fig.edges || []).map((e) => ({ from: e.from, to: e.to, label: e.rawLabel ?? e.label ?? undefined, kind: e.kind })),
    groups: (fig.groups || []).map((g) => ({ id: g.id, label: g.label, members: g.members })),
    mainPath: fig.mainPath?.length ? fig.mainPath : undefined,
  };
}
