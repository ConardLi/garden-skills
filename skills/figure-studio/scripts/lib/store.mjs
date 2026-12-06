// Node-only loading: style folders, mediums, font files, the font cache.
import { readFileSync, existsSync, readdirSync, mkdirSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolveStyle, resolveMedium } from './style.mjs';
import { parseFont } from './font.mjs';

export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const STYLES_DIR = path.join(SKILL_DIR, 'styles');
export const ASSETS_DIR = path.join(SKILL_DIR, 'assets');
export const fontCacheDir = () => process.env.FIG_FONT_CACHE || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'figure-studio', 'fonts');

// Fonts that are too large to ship. Fetched only on request, verified by hash.
export const FONT_DOWNLOADS = {
  xiaolai: {
    name: 'Xiaolai', label: '小赖字体', file: 'Xiaolai-Regular.ttf', version: '3.126', license: 'OFL-1.1', size: 22220806,
    url: 'https://github.com/lxgw/kose-font/releases/download/v3.126/Xiaolai-Regular.ttf',
    sha256: 'e2f68daf0e72777a8cf58bc83de1b98634b251e537ddbfca24b0ae50d1802da2',
    homepage: 'https://github.com/lxgw/kose-font',
  },
};

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

export function styleDirs(extra = []) {
  return [...extra.filter(Boolean).map((d) => path.resolve(d)), STYLES_DIR];
}

function findStyleDir(id, dirs) {
  for (const dir of dirs) {
    const p = path.join(dir, id);
    if (existsSync(path.join(p, 'style.json'))) return p;
  }
  return null;
}

export function loadStyle(id, { dirs = [] } = {}) {
  const search = styleDirs(dirs);
  const read = (sid) => {
    const dir = findStyleDir(sid, search);
    if (!dir) return null;
    const metricsFile = path.join(dir, 'metrics.json');
    return { style: readJson(path.join(dir, 'style.json')), metrics: existsSync(metricsFile) ? readJson(metricsFile) : null, dir };
  };
  const resolved = resolveStyle(id, read);
  if (resolved.style.abstract) throw new Error(`"${id}" is a base style and cannot be used directly`);
  resolved.dir = findStyleDir(id, search);
  return resolved;
}

export function listStyles({ dirs = [] } = {}) {
  const seen = new Map();
  for (const dir of styleDirs(dirs)) {
    if (!existsSync(dir)) continue;
    for (const id of readdirSync(dir).sort()) {
      if (id.startsWith('_') || id.startsWith('.') || seen.has(id)) continue;
      const file = path.join(dir, id, 'style.json');
      if (!existsSync(file)) continue;
      try {
        const { style } = loadStyle(id, { dirs });
        seen.set(id, { id, name: style.name ?? id, family: style.family, dir: path.join(dir, id), builtin: dir === STYLES_DIR, dark: parseInt(style.color.paper.slice(1, 3), 16) < 96, pen: style.pen.tool, fonts: [...new Set(Object.values(style.type).map((t) => style.fonts[t.font].class))] });
      } catch { /* an unreadable pack is reported by `doctor`, not here */ }
    }
  }
  return [...seen.values()];
}

let mediumTable = null;
export function loadMediums(extraFile) {
  if (!mediumTable) mediumTable = readJson(path.join(ASSETS_DIR, 'mediums.json'));
  if (!extraFile) return mediumTable;
  const extra = readJson(extraFile);
  return { aliases: { ...mediumTable.aliases, ...(extra.aliases || {}) }, mediums: { ...mediumTable.mediums, ...(extra.mediums || extra) } };
}

export function loadMedium(id, { extraFile, width, maxHeight } = {}) {
  const table = loadMediums(extraFile);
  const medium = resolveMedium(id, table);
  if (!medium) {
    const known = Object.keys(table.mediums).join(', ');
    throw new Error(`Unknown medium "${id}". Known: ${known}`);
  }
  if (width) { medium.width = width; medium.custom = true; }
  if (maxHeight) medium.maxHeight = maxHeight;
  return medium;
}

// ---- fonts ----
const fontCache = new Map();
function loadFontFile(file) {
  if (!fontCache.has(file)) fontCache.set(file, parseFont(readFileSync(file)));
  return fontCache.get(file);
}

export function downloadedFontPath(id) {
  const spec = FONT_DOWNLOADS[id];
  if (!spec) return null;
  const p = path.join(fontCacheDir(), spec.file);
  return existsSync(p) && statSync(p).size === spec.size ? p : null;
}

// Outline fonts available for a style, keyed by its font names.
// `unified` means the CJK font also draws Latin text, so one hand writes both.
export function loadFontEnv(style, { cjk = true } = {}) {
  const env = {};
  const notes = [];
  for (const [key, font] of Object.entries(style.fonts)) {
    if (font.mode !== 'outline') continue;
    const entry = { latin: null, cjk: null, unified: false, latinName: font.stack[0], cjkName: null };
    const bundled = font.file && path.join(ASSETS_DIR, 'fonts', font.file);
    if (bundled && existsSync(bundled)) entry.latin = loadFontFile(bundled);
    const cjkPath = cjk && font.cjkFont ? downloadedFontPath(font.cjkFont) : null;
    if (cjkPath) {
      entry.cjk = loadFontFile(cjkPath);
      entry.cjkName = FONT_DOWNLOADS[font.cjkFont].name;
      entry.cjkVersion = FONT_DOWNLOADS[font.cjkFont].version;
      entry.unified = true;
      entry.latin = entry.latin ?? entry.cjk;
    } else if (font.cjkFont) {
      notes.push({ font: key, missing: font.cjkFont, fallback: font.cjk?.slice(0, 3) ?? [] });
    }
    env[key] = entry;
  }
  return { env, notes };
}

export async function installFont(id, { from, fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  const spec = FONT_DOWNLOADS[id];
  if (!spec) throw new Error(`Unknown font "${id}". Known: ${Object.keys(FONT_DOWNLOADS).join(', ')}`);
  const dir = fontCacheDir();
  mkdirSync(dir, { recursive: true });
  const target = path.join(dir, spec.file);
  let bytes;
  if (from) bytes = readFileSync(from);
  else {
    const url = process.env.FIG_FONT_MIRROR ? process.env.FIG_FONT_MIRROR.replace(/\/$/, '') + '/' + spec.file : spec.url;
    log(`downloading ${url}`);
    const res = await fetchImpl(url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status} for ${url}`);
    bytes = Buffer.from(await res.arrayBuffer());
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== spec.sha256) throw new Error(`Hash mismatch for ${spec.file}: expected ${spec.sha256}, got ${digest}. Nothing was installed.`);
  const tmp = target + '.part';
  writeFileSync(tmp, bytes);
  renameSync(tmp, target);
  fontCache.delete(target);
  return { id, path: target, version: spec.version, sha256: digest };
}
