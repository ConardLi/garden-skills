// Brand marks: the small logo plate beside a box's label ("brand": "postgresql").
//
// Marks travel with the figure. The command line keeps a project brand file
// (fig-brands.json, filled from Simple Icons by `fig brands add` or on the
// first finalize) and hands the engine the marks a figure uses as
// `raw.brandMarks`; the HTML viewer carries the same marks, so the page can
// re-solve offline. The few marks below are simplified drawings of this
// project, for names Simple Icons does not carry or for when nothing could be
// fetched; a mark in the brand file always wins over them.
// Pure JS (Node + browser).
import { esc, fmt } from '../lib/util.mjs';

// One mark: a single path on a square viewBox (24 by default), drawn in one colour.
export const BRAND_MARK_FORMAT = 'one SVG path (path data only) on a square viewBox, default 24, plus a six-digit hex colour';

// Simplified marks drawn for this project; not official brand assets.
export const BUILTIN_MARKS = [
  {"id":"apache-spark","title":"Apache Spark","aliases":["spark","flink","apache-flink","ray"],"hex":"E25A1C","path":"M13.5 2 6 13.2h5.2L9.8 22 18 10.4h-5.3L13.5 2z"},
  {"id":"aws","title":"AWS","aliases":["amazon-web-services","s3","sqs","sns","lambda","dynamodb","cloudfront","eks","ecs","rds"],"hex":"FF9900","path":"M12 2.2 21.2 7.5v9L12 21.8 2.8 16.5v-9L12 2.2zm0 2.3L5.2 8.4 12 12.3l6.8-3.9L12 4.5zm-7.1 5.7v5.2l6.1 3.5v-5.2l-6.1-3.5zm14.2 0-6.1 3.5v5.2l6.1-3.5v-5.2z"},
  {"id":"azure","title":"Microsoft Azure","aliases":["microsoft-azure","aks"],"hex":"0078D4","path":"M13.05 2.4 5.2 18.9h4.65l2.25-4.9 3.6 4.4-5.15 1.2 11.45 1.8-6.4-19h-2.55zM9.8 4.6 2 19.4h4.2L11.7 7.8 9.8 4.6z"},
  {"id":"envoy","title":"Envoy","aliases":["envoy-proxy","envoyproxy"],"hex":"AC6199","path":"M12 1.5 21 6.7v10.6L12 22.5 3 17.3V6.7L12 1.5zm0 2.4L5.1 7.9v8.2L12 20.1l6.9-4V7.9L12 3.9zm0 3.2 4.8 2.8v4.2L12 16.9l-4.8-2.8V9.9L12 7.1z"},
  {"id":"etcd","title":"etcd","aliases":["consul","zookeeper"],"hex":"419EDA","path":"M12 2a3 3 0 0 1 1.1 5.79v2.42l3.15 1.82a3 3 0 1 1-1.1 1.9l-3.15-1.82-3.15 1.82a3 3 0 1 1-1.1-1.9l3.15-1.82V7.79A3 3 0 0 1 12 2z"},
  {"id":"graphql","title":"GraphQL","aliases":["gql"],"hex":"E10098","path":"M12 1.8 20.83 6.9v10.2L12 22.2 3.17 17.1V6.9L12 1.8zm0 2.3L5.2 8.05v7.9L12 19.9l6.8-3.95v-7.9L12 4.1zm0 1.4 6.6 11.4H5.4L12 5.5zm0 3.3-4.1 7.1h8.2L12 8.8z"},
  {"id":"grpc","title":"gRPC","aliases":["protobuf"],"hex":"244C5A","path":"M4 6.5h9.5v2.2H6.2v6.6h7.3v2.2H4V6.5zm11.2 0L20.5 12l-5.3 5.5-1.55-1.55L17.4 12l-3.75-3.95L15.2 6.5z"},
  {"id":"java","title":"Java","aliases":["jvm","kotlin","scala"],"hex":"ED8B00","path":"M7 17h10v2H7v-2zm1.2-3.5h7.6a3.2 3.2 0 0 0 3.2-3.2V9h-1.8V7H6.8v3.3a3.2 3.2 0 0 0 1.4 3.2zM11 2h2v3.5h-2V2zm3.5 1h1.8v2.5h-1.8V3z"},
  {"id":"kong","title":"Kong","aliases":["kong-gateway"],"hex":"003459","path":"M8.4 3.2h5.2l6.8 9.2-3.4 8.4h-4.6l1.9-5.2-4.3-5.8-4.1 5.6 1.8 5.4H3.1L1.6 13 8.4 3.2z"},
  {"id":"langchain","title":"LangChain","aliases":["langgraph","llamaindex","vllm"],"hex":"1C3C3C","path":"M8.5 6A4.5 4.5 0 0 0 4 10.5v3A4.5 4.5 0 0 0 8.5 18h2v-2.2h-2a2.3 2.3 0 0 1-2.3-2.3v-3a2.3 2.3 0 0 1 2.3-2.3h3v-2.2h-3zm7 0h-3v2.2h3a2.3 2.3 0 0 1 2.3 2.3v3a2.3 2.3 0 0 1-2.3 2.3h-2V18h2a4.5 4.5 0 0 0 4.5-4.5v-3A4.5 4.5 0 0 0 15.5 6zm-6 4.9h5v2.2h-5v-2.2z"},
  {"id":"milvus","title":"Milvus","aliases":["qdrant","weaviate","pinecone","pgvector","chromadb"],"hex":"00A1EA","path":"M3 5h5v5H3V5zm6.5 0h5v5h-5V5zM16 5h5v5h-5V5zM3 11.5h5v5H3v-5zm6.5 0h5v5h-5v-5zm6.5 0h5v5h-5v-5zM9.5 18h5v3h-5v-3z"},
  {"id":"nginx","title":"NGINX","aliases":["openresty"],"hex":"009639","path":"M12 0 1.605 6v12L12 24l10.395-6V6L12 0zm4.9 16.6c-.45.42-1.15.46-1.66-.04L9.28 10.6v5.42c0 .68-.54 1.22-1.22 1.22-.68 0-1.22-.54-1.22-1.22V7.98c0-.66.52-1.2 1.18-1.22.42-.02.83.16 1.12.46l5.96 5.96V7.98c0-.68.54-1.22 1.22-1.22s1.22.54 1.22 1.22v8.02c0 .24-.09.45-.24.6z"},
  {"id":"openai","title":"OpenAI","aliases":["chatgpt","gpt","codex"],"hex":"000000","path":"M14.27 15.10a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0zM8.90 18.20a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0zM3.53 15.10a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0zM3.53 8.90a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0zM8.90 5.80a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0zM14.27 8.90a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0z"},
  {"id":"opentelemetry","title":"OpenTelemetry","aliases":["otel","jaeger","tempo"],"hex":"F5A800","path":"M16.8 3.2a4 4 0 1 1-2.6 7.04l-3.36 3.36a4 4 0 1 1-1.6-1.6l3.36-3.36A4 4 0 0 1 16.8 3.2zm0 2.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM7.6 14.6a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z"},
  {"id":"tidb","title":"TiDB","aliases":["pingcap","tikv","cockroachdb"],"hex":"E31B23","path":"M12 1.6 21 6.8v10.4l-9 5.2-9-5.2V6.8l9-5.2zm-4.5 6.8v2.2h3.3v7.2h2.4v-7.2h3.3V8.4h-9z"},
];

// The forms a name is looked up by: case, spaces, dots, hyphens and
// underscores do not matter ("Node.js" = "node-js" = "nodejs").
export function brandForms(s) {
  const r = String(s ?? '').trim().toLowerCase();
  if (!r) return [];
  return [...new Set([r, r.replace(/[\s_.]+/g, '-'), r.replace(/[\s_.-]+/g, '')])];
}

const PATH_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]+$/;
const HEX_RE = /^[0-9a-f]{6}$/i;

// A mark from a brand file or raw.brandMarks, checked: path data only (no
// markup can ride along into the page), a hex colour, a sane viewBox.
export function checkBrandMark(id, m) {
  if (!m || typeof m !== 'object') return { problem: 'is not an object' };
  const path = typeof m.path === 'string' ? m.path.trim() : '';
  if (!path || path.length > 40000 || !PATH_RE.test(path)) return { problem: 'needs "path": SVG path data only (letters MLHVCSQTAZ, numbers, spaces, commas)' };
  const hex = String(m.hex ?? '').replace(/^#/, '');
  if (!HEX_RE.test(hex)) return { problem: 'needs "hex": a six-digit colour such as "4169E1"' };
  const viewBox = m.viewBox === undefined ? 24 : Number(m.viewBox);
  if (!(viewBox > 0 && viewBox <= 4096)) return { problem: 'has a "viewBox" that is not a positive number' };
  const title = typeof m.title === 'string' && m.title.trim() ? m.title.trim().slice(0, 80) : String(id);
  const aliases = Array.isArray(m.aliases) ? m.aliases.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim()) : [];
  return { mark: { id: String(id), title, hex: hex.toUpperCase(), path, ...(viewBox !== 24 ? { viewBox } : {}), ...(aliases.length ? { aliases } : {}) } };
}

// Name -> mark: the figure's own marks first, then the built-in drawings.
export function brandIndex(marks = null) {
  const index = new Map();
  const add = (m) => { for (const k of [m.id, m.title, ...(m.aliases || [])]) for (const f of brandForms(k)) if (!index.has(f)) index.set(f, m); };
  for (const [id, m] of Object.entries(marks ?? {})) if (m && typeof m === 'object') add({ ...m, id: m.id ?? id });
  for (const m of BUILTIN_MARKS) add(m);
  return index;
}
const BUILTIN_INDEX = brandIndex(null);

export function resolveBrandMark(query, index = BUILTIN_INDEX) {
  if (!query || typeof query !== 'string') return null;
  for (const f of brandForms(query)) {
    const found = index.get(f);
    if (found) return found;
  }
  return null;
}

// Every "brand" a structure file asks for, with the elements that ask
// (nested panels, sub-figures and views included).
export function brandNamesOf(raw) {
  const out = new Map();
  const walk = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 12) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (typeof v.brand === 'string' && v.brand.trim()) {
      const name = v.brand.trim();
      if (!out.has(name)) out.set(name, []);
      out.get(name).push(typeof v.id === 'string' ? v.id : '?');
    }
    for (const [k, x] of Object.entries(v)) if (k !== 'brandMarks' && x && typeof x === 'object') walk(x, depth + 1);
  };
  walk(raw, 0);
  return out;
}

// The figure with the marks it names taken from a project brand file's
// "marks" (only those, so pages carry no unused marks). Marks the figure
// already carries win.
export function pickBrandMarks(raw, marks) {
  const names = [...brandNamesOf(raw).keys()];
  if (!names.length || !marks || typeof marks !== 'object') return raw;
  const checked = {};
  for (const [id, m] of Object.entries(marks)) { const r = checkBrandMark(id, m); if (r.mark) checked[id] = r.mark; }
  const index = brandIndex(checked);
  const used = {};
  for (const name of names) {
    const m = resolveBrandMark(name, index);
    if (!m || !checked[m.id]) continue;
    const { id, ...rest } = m;
    used[id] = rest;
  }
  if (!Object.keys(used).length) return raw;
  const own = raw.brandMarks && typeof raw.brandMarks === 'object' && !Array.isArray(raw.brandMarks) ? raw.brandMarks : {};
  return { ...raw, brandMarks: { ...used, ...own } };
}

// Renders a brand mark inside a neutral plate so brand ink never collides with
// semantic role fills or fails WCAG contrast.
export function renderBrandBadgeSvg(mark, x, y, size, { dark = false, plateBg, plateStroke, monoInk } = {}) {
  if (!mark) return '';
  const vb = mark.viewBox || 24;
  const pad = size * 0.18;
  const inner = size - 2 * pad;
  const scale = inner / vb;
  const bg = plateBg ?? (dark ? '#182232' : '#f8fafc');
  const border = plateStroke ?? (dark ? '#334155' : '#cbd5e1');
  // Dark brand hexes become crisp light ink on dark plates; overly pale hexes darken on light plates.
  let fill = monoInk || ('#' + mark.hex);
  if (!monoInk) {
    const r = parseInt(mark.hex.slice(0, 2), 16) || 0;
    const g = parseInt(mark.hex.slice(2, 4), 16) || 0;
    const b = parseInt(mark.hex.slice(4, 6), 16) || 0;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (dark && lum < 0.25) fill = '#e2e8f0';
    else if (!dark && lum > 0.85) fill = '#334155';
  }
  const rx = fmt(size * 0.24);
  return `<g class="fig-brand" data-brand="${esc(mark.id)}">`
    + `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(size)}" height="${fmt(size)}" rx="${rx}" fill="${bg}" stroke="${border}" stroke-width="${fmt(Math.max(0.6, size * 0.05))}"/>`
    + `<g transform="translate(${fmt(x + pad)} ${fmt(y + pad)}) scale(${fmt(scale, 4)})"><path d="${mark.path}" fill="${fill}"/></g>`
    + `</g>`;
}
