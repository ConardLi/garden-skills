// Where brand marks come from on the command line. Figures name a brand
// ("brand": "postgresql"); the marks live in a project brand file beside them
// (fig-brands.json), which `fig brands add` and the first finalize fill from
// Simple Icons, pinned to one version so every machine draws the same mark.
// Only the marks a figure uses go into it (as raw.brandMarks), and from there
// into the HTML, so pages stay offline and small.
//
// Simple Icons is read, in order, from: a local package (--from), this
// machine's cache, jsDelivr or unpkg, and finally `npm pack` through the
// user's own npm registry. Once fetched, a mark is in the project file and
// nothing is fetched again.
// Node only.
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { BUILTIN_MARKS, brandForms, brandIndex, resolveBrandMark, brandNamesOf, checkBrandMark, pickBrandMarks } from '../core/brand-marks.mjs';

export const SIMPLE_ICONS_VERSION = '16.28.0';
export const BRAND_FILE = 'fig-brands.json';
const SOURCE = `simple-icons@${SIMPLE_ICONS_VERSION}`;
const CDNS = [`https://cdn.jsdelivr.net/npm/${SOURCE}`, `https://unpkg.com/${SOURCE}`];
const TIMEOUT = 8000;

// Names people write that Simple Icons spells another way (name -> slug).
const NICKNAMES = {
  postgres: 'postgresql', pg: 'postgresql', k8s: 'kubernetes', kafka: 'apachekafka', airflow: 'apacheairflow', spark: 'apachespark',
  flink: 'apacheflink', node: 'nodedotjs', nextjs: 'nextdotjs', vue: 'vuedotjs', vuejs: 'vuedotjs', reactjs: 'react', golang: 'go',
  js: 'javascript', ts: 'typescript', gcp: 'googlecloud', aliyun: 'alibabacloud', gemini: 'googlegemini', mistral: 'mistralai',
  llama: 'meta', mongo: 'mongodb', elastic: 'elasticsearch', twitter: 'x', weixin: 'wechat', '微信': 'wechat', douyin: 'tiktok',
  '抖音': 'tiktok', argocd: 'argo', 'claude-ai': 'claude', 'spring-boot': 'springboot', springboot: 'springboot', envoyproxy: 'envoyproxy', envoy: 'envoyproxy',
  jdk: 'openjdk', openjdk: 'openjdk', otel: 'opentelemetry', rabbit: 'rabbitmq', mssql: 'microsoftsqlserver', es: 'elasticsearch',
};
// Names Simple Icons does not carry, drawn for this project instead.
const DRAWN_ONLY = new Set(['aws', 'azure', 'openai', 'grpc']);

export function cacheDir() {
  const base = process.env.FIG_CACHE_DIR || path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), '.cache'), 'figure-studio');
  return path.join(base, `simple-icons-${SIMPLE_ICONS_VERSION}`);
}

// ---------- the project brand file ----------

export function brandFileOf(dir) { return path.join(dir, BRAND_FILE); }

export function readBrandFile(dir) {
  const file = brandFileOf(dir);
  if (!existsSync(file)) return { file, marks: {} };
  let data;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch (err) { throw new Error(`${file} is not valid JSON: ${err.message}`); }
  const marks = data && typeof data.marks === 'object' && !Array.isArray(data.marks) ? data.marks : {};
  return { file, marks };
}

function writeBrandFile(dir, marks) {
  const file = brandFileOf(dir);
  const sorted = Object.fromEntries(Object.entries(marks).sort(([a], [b]) => a.localeCompare(b)));
  const data = {
    $comment: 'Brand marks for the figures in this folder. Written by `fig brands add` and finalize; add your own as { "title", "hex", "path" } (one SVG path on a 24-unit square).',
    schema: 1, marks: sorted,
  };
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  return file;
}

// ---------- Simple Icons ----------

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

// Unpacks a simple-icons package (.tgz) into the cache.
function unpackInto(tgz, dest) {
  mkdirSync(dest, { recursive: true });
  const r = spawnSync('tar', ['-xzf', tgz, '-C', dest, '--strip-components=1', 'package/package.json', 'package/data/simple-icons.json', 'package/icons'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`could not unpack ${tgz}: ${(r.stderr || '').trim().slice(0, 200)}`);
}

function checkPackage(dir) {
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (pkg.name !== 'simple-icons') throw new Error(`${dir} is not the simple-icons package`);
  if (pkg.version !== SIMPLE_ICONS_VERSION) throw new Error(`${dir} is simple-icons ${pkg.version}; figure-studio pins ${SIMPLE_ICONS_VERSION} so every machine draws the same marks`);
}

// Copies a local package (unpacked folder or .tgz) into the cache.
function seedFrom(from) {
  const dest = cacheDir();
  if (/\.t?gz$/i.test(from)) { unpackInto(from, dest); checkPackage(dest); return dest; }
  const root = existsSync(path.join(from, 'package', 'package.json')) ? path.join(from, 'package') : from;
  checkPackage(root);
  mkdirSync(path.join(dest, 'data'), { recursive: true });
  mkdirSync(path.join(dest, 'icons'), { recursive: true });
  writeFileSync(path.join(dest, 'package.json'), readFileSync(path.join(root, 'package.json')));
  writeFileSync(path.join(dest, 'data', 'simple-icons.json'), readFileSync(path.join(root, 'data', 'simple-icons.json')));
  for (const f of readdirSync(path.join(root, 'icons'))) if (f.endsWith('.svg')) writeFileSync(path.join(dest, 'icons', f), readFileSync(path.join(root, 'icons', f)));
  return dest;
}

// The whole package through the user's npm registry: works behind a company
// mirror where the public CDNs are blocked.
function npmPack() {
  const tmp = mkdtempSync(path.join(tmpdir(), 'fig-si-'));
  try {
    const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['pack', SOURCE, '--silent'], { cwd: tmp, encoding: 'utf8', timeout: 120000 });
    const tgz = readdirSync(tmp).find((f) => f.endsWith('.tgz'));
    if (r.status !== 0 || !tgz) throw new Error(`npm pack ${SOURCE} failed: ${(r.stderr || r.error?.message || '').trim().slice(0, 200)}`);
    unpackInto(path.join(tmp, tgz), cacheDir());
    checkPackage(cacheDir());
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// Reads one file of the package: cache first, then the CDNs, then npm pack.
async function packageFile(rel, { offline }) {
  const local = path.join(cacheDir(), rel);
  if (existsSync(local)) return readFileSync(local, 'utf8');
  if (offline) throw new Error(`not in the cache (${cacheDir()}) and offline`);
  const errors = [];
  const cdns = process.env.FIG_BRANDS_CDN ? [process.env.FIG_BRANDS_CDN.replace(/\/$/, '')] : CDNS;
  for (const base of cdns) {
    try {
      const text = await fetchText(`${base}/${rel}`);
      mkdirSync(path.dirname(local), { recursive: true });
      writeFileSync(local, text);
      return text;
    } catch (err) { errors.push(err.message); }
  }
  if (!existsSync(path.join(cacheDir(), 'data', 'simple-icons.json')) || rel.startsWith('icons/')) {
    try { npmPack(); } catch (err) { errors.push(err.message); }
    if (existsSync(local)) return readFileSync(local, 'utf8');
  }
  throw new Error(errors.join('; '));
}

let catalog = null;
async function simpleIcons(opts) {
  if (catalog) return catalog;
  if (opts.from) seedFrom(path.resolve(opts.from));
  const list = JSON.parse(await packageFile('data/simple-icons.json', opts));
  const bySlug = new Map(list.map((i) => [i.slug, i]));
  const byForm = new Map();
  const put = (k, slug) => { for (const f of brandForms(k)) if (!byForm.has(f)) byForm.set(f, slug); };
  // Our short names first ("elastic" means Elasticsearch here, not the company).
  for (const [k, slug] of Object.entries(NICKNAMES)) if (bySlug.has(slug)) put(k, slug);
  for (const i of list) put(i.slug, i.slug);
  for (const i of list) put(i.title, i.slug);
  for (const i of list) for (const a of i.aliases?.aka ?? []) put(a, i.slug);
  catalog = { list, bySlug, byForm };
  return catalog;
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

// Names close to one that matched nothing ("postgress" -> postgresql).
function suggest(name, cat) {
  const q = brandForms(name).at(-1);
  if (!q) return [];
  const scored = [];
  for (const i of cat.list) {
    const f = brandForms(i.title).at(-1);
    const d = Math.min(editDistance(q, f), editDistance(q, i.slug));
    const hit = d <= Math.max(1, Math.floor(q.length / 4)) ? d : (q.length >= 3 && (f.startsWith(q) || i.slug.startsWith(q))) ? 2.5 : null;
    if (hit !== null) scored.push([hit, i.slug.length, i.slug]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 5).map((s) => s[2]);
}

// The project-file entry for one icon.
async function entryFor(slug, cat, opts, asked) {
  const icon = cat.bySlug.get(slug);
  const svg = await packageFile(`icons/${slug}.svg`, opts);
  const d = svg.match(/ d="([^"]+)"/)?.[1];
  if (!d) throw new Error(`icons/${slug}.svg has no path`);
  const aliases = [...new Set([asked, ...Object.entries(NICKNAMES).filter(([, s]) => s === slug).map(([k]) => k)]
    .filter((a) => a && !brandForms(a).some((f) => brandForms(slug).includes(f) || brandForms(icon.title).includes(f))))];
  return {
    title: icon.title, hex: icon.hex, path: d, ...(aliases.length ? { aliases } : {}),
    source: SOURCE, ...(icon.license ? { license: icon.license.type } : { license: 'CC0-1.0 (collection)' }),
    ...(icon.guidelines ? { guidelines: icon.guidelines } : {}),
  };
}

// fig brands add: resolves each name, fetches what the project file lacks.
// -> { file, added: [{ name, id, title }], present: [...], drawn: [...], missing: [{ name, suggestions }], error? }
export async function addBrands(names, { dir = process.cwd(), from = null, offline = false, write = true } = {}) {
  const { marks } = readBrandFile(dir);
  const have = brandIndex(Object.fromEntries(Object.entries(marks).filter(([, m]) => checkBrandMark('x', m).mark)));
  const out = { file: brandFileOf(dir), added: [], present: [], drawn: [], missing: [] };
  const todo = [];
  for (const name of names) {
    const hit = resolveBrandMark(name, have);
    if (hit && !BUILTIN_MARKS.includes(hit)) out.present.push({ name, id: hit.id });
    else todo.push(name);
  }
  if (!todo.length) return out;
  let cat;
  try { cat = await simpleIcons({ from, offline }); } catch (err) {
    out.error = `Simple Icons ${SIMPLE_ICONS_VERSION} is not reachable (${err.message.slice(0, 160)}). Pass --from <simple-icons-${SIMPLE_ICONS_VERSION}.tgz or folder>, or check the network.`;
    for (const name of todo) (resolveBrandMark(name) ? out.drawn : out.missing).push(resolveBrandMark(name) ? { name, id: resolveBrandMark(name).id } : { name, suggestions: [] });
    return out;
  }
  let changed = false;
  for (const name of todo) {
    const form = brandForms(name).find((f) => cat.byForm.has(f));
    const slug = form && !DRAWN_ONLY.has(brandForms(name).at(-1)) ? cat.byForm.get(form) : null;
    if (!slug) {
      const drawn = resolveBrandMark(name);
      if (drawn) out.drawn.push({ name, id: drawn.id });
      else out.missing.push({ name, suggestions: suggest(name, cat) });
      continue;
    }
    if (marks[slug]) {
      // Known under another name: remember this one too.
      const m = marks[slug];
      if (!resolveBrandMark(name, brandIndex({ [slug]: checkBrandMark(slug, m).mark }))) { m.aliases = [...new Set([...(m.aliases ?? []), name])]; changed = true; }
      out.present.push({ name, id: slug });
      continue;
    }
    try {
      marks[slug] = await entryFor(slug, cat, { from, offline }, name);
      out.added.push({ name, id: slug, title: marks[slug].title });
      changed = true;
    } catch (err) {
      out.error = `could not fetch ${slug}: ${err.message}`;
      const drawn = resolveBrandMark(name);
      if (drawn) out.drawn.push({ name, id: drawn.id });
      else out.missing.push({ name, suggestions: [] });
    }
  }
  if (changed && write) writeBrandFile(dir, marks);
  return out;
}

// fig brands search
export async function searchBrands(query, opts = {}) {
  const cat = await simpleIcons(opts);
  const q = brandForms(query).at(-1) ?? '';
  const exact = cat.byForm.get(q);
  const hits = cat.list.filter((i) => i.slug.includes(q) || brandForms(i.title).at(-1).includes(q)).map((i) => i.slug);
  const slugs = [...new Set([...(exact ? [exact] : []), ...hits, ...suggest(query, cat)])].slice(0, 20);
  return slugs.map((s) => ({ id: s, title: cat.bySlug.get(s).title, hex: cat.bySlug.get(s).hex }));
}

// Before a figure is drawn: makes sure the project file has a mark for every
// brand it names (fetching the ones it lacks, unless offline), then puts the
// marks it uses on the figure. -> { raw, report }
export async function attachBrands(raw, dir, { offline = false, from = null } = {}) {
  const names = [...brandNamesOf(raw).keys()];
  if (!names.length) return { raw, report: null };
  let report = null;
  try {
    const r = await addBrands(names, { dir, from, offline });
    report = { file: r.file, ...(r.added.length ? { fetched: r.added.map((a) => a.id) } : {}), ...(r.drawn.length ? { drawn: r.drawn.map((a) => a.name) } : {}), ...(r.missing.length ? { missing: r.missing } : {}), ...(r.error ? { note: r.error } : {}) };
  } catch (err) { report = { note: err.message }; }
  let marks = {};
  try { marks = readBrandFile(dir).marks; } catch (err) { report = { ...(report ?? {}), note: err.message }; }
  return { raw: pickBrandMarks(raw, marks), report };
}

export const brandSourceInfo = () => ({ version: SIMPLE_ICONS_VERSION, cache: cacheDir(), cdns: CDNS });
