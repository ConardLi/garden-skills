// Drafts a structure file from an existing diagram. The result is a starting
// point: positions, colours and fonts are dropped on purpose, and the notes
// say what was guessed.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { mermaidKindOf, MERMAID_FAMILY_IMPORTERS } from '../importers/mermaid-families.mjs';
import { importExcalidraw } from '../importers/excalidraw.mjs';
import { importArchify } from '../importers/archify.mjs';

export { importExcalidraw, importArchify };

const decodeXml = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#xa;|&#10;/gi, '\n').replace(/&amp;/g, '&');
const clean = (s) => decodeXml(s).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#xa;|\\n/g, ' ').replace(/^["'`]|["'`]$/g, '').replace(/\s+/g, ' ').trim();
const safeId = (s, used) => {
  let id = String(s).replace(/[^A-Za-z0-9_]/g, '_').replace(/^(?![A-Za-z_])/, 'n');
  while (used.has(id)) id += '_';
  used.add(id);
  return id;
};

// ---------- Mermaid flowcharts ----------
const SHAPES = [
  [/^\[\((.*)\)\]$/s, 'store'], [/^\(\[(.*)\]\)$/s, 'event'], [/^\(\((.*)\)\)$/s, 'event'], [/^\{\{(.*)\}\}$/s, 'event'], [/^\{(.*)\}$/s, 'decision'],
  [/^\[\/(.*)[/\\]\]$/s, 'data'], [/^\[\\(.*)[/\\]\]$/s, 'data'], [/^>(.*)\]$/s, 'artifact'], [/^\[\[(.*)\]\]$/s, 'module'], [/^\[(.*)\]$/s, 'module'], [/^\((.*)\)$/s, 'module'],
];

export function importMermaid(src) {
  const notes = [];
  const lines = src.replace(/\r/g, '').split('\n').map((l) => l.replace(/%%.*$/, '').trim()).filter(Boolean);
  const head = lines.findIndex((l) => /^(graph|flowchart)\b/i.test(l));
  if (head < 0) {
    const kind = mermaidKindOf(src);
    if (MERMAID_FAMILY_IMPORTERS[kind]) return MERMAID_FAMILY_IMPORTERS[kind](src);
    throw new Error(`Mermaid "${kind}" is not imported. Known: flowchart/graph, sequenceDiagram, erDiagram, classDiagram, stateDiagram, gantt. Read it and write the structure by hand.`);
  }
  const dir = (/^(?:graph|flowchart)\s+(\w+)/i.exec(lines[head])?.[1] ?? 'TD').toUpperCase();
  if (dir === 'RL' || dir === 'BT') notes.push(`Direction ${dir} was read as ${dir === 'RL' ? 'right' : 'down'}: figures flow left to right or top to bottom.`);
  const nodes = new Map(), edges = [], groups = [], stack = [], ids = new Map(), used = new Set();
  const idFor = (raw) => { if (!ids.has(raw)) ids.set(raw, safeId(raw, used)); return ids.get(raw); };
  const touch = (token) => {
    const m = /^([A-Za-z0-9_.\-\u4e00-\u9fff]+)\s*(.*)$/s.exec(token.trim());
    if (!m) return null;
    const id = idFor(m[1]);
    let label = null, kind = null;
    for (const [re, k] of SHAPES) { const mm = re.exec(m[2].trim()); if (mm) { label = clean(mm[1]); kind = k; break; } }
    const node = nodes.get(id) ?? { id, kind: 'module', label: m[1] };
    if (label) { node.label = label; node.kind = kind; }
    if (!nodes.has(id) && stack.length) stack[stack.length - 1].members.push(id);
    nodes.set(id, node);
    return id;
  };
  let dropped = 0;
  for (const line of lines.slice(head + 1)) {
    if (/^(style|classDef|class|linkStyle|click|direction)\b/.test(line)) { dropped++; continue; }
    const sub = /^subgraph\s+([^\s[]+)?\s*(?:\[(.*)\])?$/.exec(line);
    if (sub) { const g = { id: safeId(sub[1] ?? `group${groups.length + 1}`, used), label: clean(sub[2] ?? sub[1] ?? ''), members: [] }; if (stack.length) stack[stack.length - 1].members.push(g.id); groups.push(g); stack.push(g); continue; }
    if (line === 'end') { stack.pop(); continue; }
    // split a chain "A --> B -->|x| C" into nodes and links
    const parts = line.split(/\s*(--\s+[^-|>]+?\s+-->|-\.\s+[^.|>]+?\s+\.->|==\s+[^=|>]+?\s+==>|<?(?:-{2,}|={2,}|-\.+-)(?:>|x|o)?(?:\|[^|]*\|)?)\s*/);
    if (parts.length < 3) { touch(line); continue; }
    for (let i = 0; i + 2 < parts.length; i += 2) {
      const link = parts[i + 1];
      const label = clean(/\|([^|]*)\|/.exec(link)?.[1] ?? /^(?:--|-\.|==)\s+(.+?)\s+(?:-->|\.->|==>)$/.exec(link)?.[1] ?? '');
      const dotted = /\./.test(link), arrow = />|x$|o$/.test(link);
      for (const a of parts[i].split(/\s+&\s+/)) for (const b of parts[i + 2].split(/\s+&\s+/)) {
        const from = touch(a), to = touch(b);
        if (!from || !to || from === to) continue;
        const e = { from, to };
        if (label) e.label = label;
        if (dotted) e.kind = 'async';
        if (!arrow) notes.push(`${from} --- ${to} has no arrowhead in the source; it is drawn as a flow.`);
        edges.push(e);
      }
    }
  }
  if (dropped) notes.push(`${dropped} styling line${dropped > 1 ? 's' : ''} (style, classDef, linkStyle …) dropped: the style pack decides appearance.`);
  // Edges that point back up the listed order are feedback, not flow.
  const order = [...nodes.keys()];
  for (const e of edges) if (!e.kind && order.indexOf(e.to) < order.indexOf(e.from)) { e.kind = 'feedback'; notes.push(`${e.from} → ${e.to} points backwards; marked as feedback.`); }
  const fig = {
    schema: 1, title: '', pattern: 'pipeline', flow: dir === 'LR' || dir === 'RL' ? 'right' : 'down',
    nodes: order.map((id) => nodes.get(id)),
    edges: edges.map((e) => (e.kind ? e : e.label ? [e.from, e.to, e.label] : [e.from, e.to])),
  };
  const live = groups.filter((g) => g.members.length);
  if (live.length) fig.groups = live;
  notes.push('Set "title", add "mainPath" if one route matters most, and check each "kind".');
  return { fig, notes };
}

// ---------- draw.io ----------
const attrsOf = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const KIND_BY_STYLE = [[/cylinder|datastore|database/, 'store'], [/rhombus/, 'decision'], [/ellipse|terminator|start/, 'event'], [/parallelogram|shape=data/, 'data'], [/shape=note|shape=document/, 'artifact'], [/actor|umlActor|shape=mxgraph\.basic\.person/, 'actor'], [/cloud|dashed=1/, 'external']];

export function importDrawio(xml) {
  const notes = [];
  let body = xml;
  const packed = /<diagram[^>]*>([^<]+)<\/diagram>/.exec(xml);
  if (packed && !/<mxGraphModel/.test(xml)) {
    try { body = decodeURIComponent(inflateRawSync(Buffer.from(packed[1].trim(), 'base64')).toString('utf8')); } catch { throw new Error('This .drawio file is compressed in a way that could not be read. In draw.io use File > Properties > uncheck Compressed, then save again.'); }
  }
  if ((xml.match(/<diagram\b/g) ?? []).length > 1) notes.push('The file has several pages; only the first was read.');
  const cells = [];
  for (const m of body.matchAll(/<mxCell\b([^>]*?)(\/>|>([\s\S]*?)<\/mxCell>)/g)) {
    const a = attrsOf(m[1]);
    const geo = /<mxGeometry\b([^>]*)/.exec(m[3] ?? '');
    const g = geo ? attrsOf(geo[1]) : {};
    cells.push({ ...a, x: Number(g.x ?? 0), y: Number(g.y ?? 0), w: Number(g.width ?? 0), h: Number(g.height ?? 0) });
  }
  // <object label=...><mxCell .../></object> wrappers carry the label and id
  for (const m of body.matchAll(/<(?:object|UserObject)\b([^>]*)>\s*<mxCell\b([^>]*)/g)) {
    const o = attrsOf(m[1]), a = attrsOf(m[2]);
    const cell = cells.find((c) => c.style === a.style && c.parent === a.parent && !c.id);
    if (cell) { cell.id = o.id; cell.value = o.label; }
  }
  const used = new Set(), idMap = new Map();
  const vertices = cells.filter((c) => c.vertex === '1' && c.id);
  const isText = (c) => /(^|;)text(;|$)/.test(c.style ?? '') || /edgeLabel/.test(c.style ?? '');
  const childrenOf = (id) => vertices.filter((c) => c.parent === id && !isText(c));
  const containers = vertices.filter((c) => childrenOf(c.id).length && !isText(c));
  const containerIds = new Set(containers.map((c) => c.id));
  const leaves = vertices.filter((c) => !containerIds.has(c.id) && !isText(c) && clean(c.value));
  const abs = (c) => { let x = c.x, y = c.y; for (let p = vertices.find((v) => v.id === c.parent); p; p = vertices.find((v) => v.id === p.parent)) { x += p.x; y += p.y; } return { x, y }; };
  const spanX = Math.max(...leaves.map((c) => abs(c).x + c.w), 0) - Math.min(...leaves.map((c) => abs(c).x), 0);
  const spanY = Math.max(...leaves.map((c) => abs(c).y + c.h), 0) - Math.min(...leaves.map((c) => abs(c).y), 0);
  const flow = spanX >= spanY ? 'right' : 'down';
  leaves.sort((p, q) => { const a = abs(p), b = abs(q); return flow === 'right' ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x; });
  for (const c of [...leaves, ...containers]) idMap.set(c.id, safeId(clean(c.value).slice(0, 18) || c.id, used));
  const nodes = leaves.map((c) => {
    const n = { id: idMap.get(c.id), kind: KIND_BY_STYLE.find(([re]) => re.test(c.style ?? ''))?.[1] ?? 'module', label: clean(c.value) };
    // A hard line break in an HTML label separates the label from its note.
    const [head, ...rest] = decodeXml(c.value).split(/<br\s*\/?>|\n/i).map(clean).filter(Boolean);
    if (rest.length && /html=1/.test(c.style ?? '')) { n.label = head; n.note = rest.join(' '); }
    return n;
  });
  const edgeLabels = new Map(cells.filter((c) => /edgeLabel/.test(c.style ?? '') && c.parent).map((c) => [c.parent, clean(c.value)]));
  const edges = [];
  let loose = 0;
  for (const c of cells.filter((x) => x.edge === '1')) {
    const from = idMap.get(c.source), to = idMap.get(c.target);
    if (!from || !to) { loose++; continue; }
    const label = clean(c.value) || edgeLabels.get(c.id) || '';
    const dashed = /dashed=1/.test(c.style ?? '');
    edges.push(dashed ? { from, to, ...(label ? { label } : {}), kind: 'async' } : label ? [from, to, label] : [from, to]);
  }
  if (loose) notes.push(`${loose} connector${loose > 1 ? 's were' : ' was'} not attached to shapes at both ends and could not be imported. Re-attach them in draw.io or add the edges by hand.`);
  const groups = containers.map((c) => ({ id: idMap.get(c.id), label: clean(c.value), members: childrenOf(c.id).map((k) => idMap.get(k.id)).filter(Boolean) })).filter((g) => g.members.length);
  const fig = { schema: 1, title: '', pattern: 'pipeline', flow, nodes, edges };
  if (groups.length) fig.groups = groups;
  notes.push('Positions, colours and fonts were dropped: the layout engine and the style pack decide them.', 'Node order follows position on the page. Set "title", check each "kind", and add "mainPath" if one route matters most.');
  return { fig, notes };
}

export async function importCommand(pos) {
  const [type, file] = pos;
  if (!type || !file) throw new Error('usage: fig.mjs import mermaid|drawio|excalidraw|archify <file> [--out fig.json]');
  const src = readFileSync(file, 'utf8');
  if (type === 'mermaid') return importMermaid(src.replace(/^```\w*\n|\n```\s*$/g, ''));
  if (type === 'drawio') return importDrawio(src);
  if (type === 'excalidraw') return importExcalidraw(src);
  if (type === 'archify') return importArchify(src);
  throw new Error(`Cannot import "${type}". Known: mermaid, drawio, excalidraw, archify.`);
}
