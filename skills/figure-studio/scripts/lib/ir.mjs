// fig.json -> normalized structure + structural diagnostics.
// The structure file carries content and intent only: no coordinates, colours
// or font sizes. Anything presentational is rejected here, with the reason.
import { KINDS, STATES } from './style.mjs';
import { textUnits } from './text.mjs';

export const SCHEMA = 1;
export const PATTERNS = ['pipeline', 'layers', 'tree', 'cycle', 'compare'];
export const PLANNED_PATTERNS = ['swimlane', 'sequence', 'timeline', 'matrix', 'hub', 'free'];
export const FLOWS = ['right', 'down'];
export const EDGE_KINDS = ['flow', 'skip', 'feedback', 'async', 'contains'];
export const ARRANGES = ['row', 'column', 'grid'];
export const NOTE_KINDS = ['callout', 'tag'];
// Glyphs that replace the node's shape and put the label underneath, and glyphs
// that reshape the box but keep the label inside.
export const ICON_GLYPHS = ['tensor', 'featuremap', 'matrix', 'tokens', 'vector', 'image', 'doc', 'chat', 'agent', 'user', 'db', 'gear', 'cloud', 'mha', 'conv3d', 'lora', 'stopgrad', 'router', 'loss'];
export const BOX_GLYPHS = ['stack', 'encoder', 'decoder'];
export const GLYPHS = [...ICON_GLYPHS, ...BOX_GLYPHS];
const DEFAULT_FLOW = { pipeline: 'right', layers: 'down', tree: 'down', cycle: 'right', compare: 'right' };

const PRESENTATIONAL = ['x', 'y', 'w', 'h', 'width', 'height', 'pos', 'position', 'size', 'color', 'colour', 'fill', 'stroke', 'font', 'fontSize', 'fontFamily', 'style', 'class', 'points', 'via'];
const NODE_KEYS = ['id', 'kind', 'label', 'note', 'glyph', 'state', 'focal', 'cell'];
const EDGE_KEYS = ['from', 'to', 'label', 'kind', 'id'];
const GROUP_KEYS = ['id', 'label', 'members', 'arrange', 'cols', 'flow'];
const TOP_KEYS = ['schema', 'title', 'subtitle', 'caption', 'pattern', 'flow', 'nodes', 'edges', 'groups', 'mainPath', 'notes', 'break', 'side', 'align', 'prefer', 'rows', 'legend', 'panels', 'lang', 'brandMarks'];
const ID_RE = /^[A-Za-z_][\w.-]*$/;

const diag = (code, severity, subject, message, extra = {}) => ({ code, severity, gate: 'struct', subject, message, ...extra });

function checkKeys(obj, allowed, subject, out) {
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key)) continue;
    if (PRESENTATIONAL.includes(key)) {
      out.push(diag('struct/presentational-field', 'error', subject, `"${key}" is decided by the style and the medium, not by the structure file.`, {
        evidence: { field: key }, fixes: [{ op: 'remove-field', target: subject, field: key }],
      }));
    } else {
      out.push(diag('struct/unknown-field', 'warn', subject, `Unknown field "${key}" is ignored.`, { evidence: { field: key, allowed } }));
    }
  }
}

export function normalizeFig(raw) {
  const out = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { fig: null, diagnostics: [diag('struct/not-an-object', 'error', 'fig', 'The structure file must be a JSON object.')] };
  }
  checkKeys(raw, TOP_KEYS, 'fig', out);
  if (raw.schema !== SCHEMA) {
    out.push(diag('struct/schema', 'error', 'fig.schema', `"schema" must be ${SCHEMA}.`, { evidence: { got: raw.schema ?? null }, fixes: [{ op: 'set', target: 'schema', value: SCHEMA }] }));
  }
  let pattern = raw.pattern ?? 'pipeline';
  if (!PATTERNS.includes(pattern)) {
    // These used to be planned patterns; they are schema 2 diagram kinds now.
    const KIND_FOR = { swimlane: 'workflow', sequence: 'sequence', timeline: 'timeline', matrix: 'quadrant', hub: 'architecture', free: 'architecture', workflow: 'workflow', architecture: 'architecture', erd: 'erd', class: 'class', lifecycle: 'lifecycle', dataflow: 'dataflow', waterfall: 'waterfall', mindmap: 'mindmap', quadrant: 'quadrant', c4: 'c4', multipanel: 'multipanel' };
    const kind = KIND_FOR[pattern];
    out.push(diag('struct/pattern', 'error', 'fig.pattern', kind ? `"${pattern}" is a schema 2 diagram kind: write "schema": 2, "kind": "${kind}" (see references/families/${kind}.md).` : `Unknown pattern "${pattern}".`, {
      evidence: { got: pattern, available: PATTERNS }, fixes: kind ? [{ op: 'set', target: 'schema', value: 2 }, { op: 'set', target: 'kind', value: kind }] : PATTERNS.map((p) => ({ op: 'set', target: 'pattern', value: p })),
    }));
    pattern = 'pipeline';
  }
  let flow = raw.flow ?? raw.prefer?.flow ?? DEFAULT_FLOW[pattern];
  if (!FLOWS.includes(flow)) {
    out.push(diag('struct/flow', 'error', 'fig.flow', `"flow" must be one of ${FLOWS.join(', ')}.`, { evidence: { got: flow } }));
    flow = DEFAULT_FLOW[pattern];
  }

  // ---- nodes ----
  const nodes = [];
  const nodeById = new Map();
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    out.push(diag('struct/no-nodes', 'error', 'fig.nodes', 'A figure needs at least one node.'));
  }
  for (const [i, n] of (Array.isArray(raw.nodes) ? raw.nodes : []).entries()) {
    const subject = `node:${n?.id ?? `#${i}`}`;
    if (!n || typeof n !== 'object') { out.push(diag('struct/node-shape', 'error', subject, 'Each node must be an object.')); continue; }
    checkKeys(n, NODE_KEYS, subject, out);
    if (typeof n.id !== 'string' || !ID_RE.test(n.id)) { out.push(diag('struct/node-id', 'error', subject, 'Node ids must start with a letter and contain only letters, digits, ".", "_" or "-".')); continue; }
    if (nodeById.has(n.id)) { out.push(diag('struct/duplicate-id', 'error', subject, `Node id "${n.id}" is used twice.`)); continue; }
    const kind = n.kind ?? 'module';
    if (!KINDS.includes(kind)) out.push(diag('struct/node-kind', 'error', subject, `Unknown kind "${kind}".`, { evidence: { got: kind, allowed: KINDS } }));
    if (n.state !== undefined && !STATES.includes(n.state)) out.push(diag('struct/node-state', 'error', subject, `Unknown state "${n.state}".`, { evidence: { got: n.state, allowed: STATES } }));
    if (n.glyph !== undefined && !GLYPHS.includes(n.glyph)) out.push(diag('struct/node-glyph', 'error', subject, `Unknown glyph "${n.glyph}".`, { evidence: { got: n.glyph, allowed: GLYPHS } }));
    const label = typeof n.label === 'string' ? n.label.trim() : '';
    if (!label && kind !== 'operator') out.push(diag('struct/empty-label', 'error', subject, 'Every node needs a label.'));
    const node = {
      id: n.id, index: nodes.length, kind: KINDS.includes(kind) ? kind : 'module', label,
      note: typeof n.note === 'string' && n.note.trim() ? n.note.trim() : null,
      glyph: GLYPHS.includes(n.glyph) ? n.glyph : null, state: STATES.includes(n.state) ? n.state : null,
      focal: n.focal === true, cell: Array.isArray(n.cell) && n.cell.length === 2 ? [Number(n.cell[0]), Number(n.cell[1])] : null,
    };
    if (n.cell !== undefined && (!node.cell || node.cell.some((v) => !Number.isInteger(v) || v < 1))) {
      out.push(diag('struct/cell', 'error', subject, '"cell" must be [row, column], both starting at 1.'));
      node.cell = null;
    }
    nodes.push(node);
    nodeById.set(node.id, node);
  }

  // ---- groups ----
  const groups = [];
  const groupById = new Map();
  for (const [i, g] of (Array.isArray(raw.groups) ? raw.groups : []).entries()) {
    const subject = `group:${g?.id ?? `#${i}`}`;
    if (!g || typeof g !== 'object') { out.push(diag('struct/group-shape', 'error', subject, 'Each group must be an object.')); continue; }
    checkKeys(g, GROUP_KEYS, subject, out);
    if (typeof g.id !== 'string' || !ID_RE.test(g.id)) { out.push(diag('struct/group-id', 'error', subject, 'Group ids follow the same rule as node ids.')); continue; }
    if (nodeById.has(g.id) || groupById.has(g.id)) { out.push(diag('struct/duplicate-id', 'error', subject, `Id "${g.id}" is already taken.`)); continue; }
    if (g.arrange !== undefined && !ARRANGES.includes(g.arrange)) out.push(diag('struct/arrange', 'error', subject, `"arrange" must be one of ${ARRANGES.join(', ')}.`, { evidence: { got: g.arrange } }));
    const group = {
      id: g.id, index: groups.length, label: typeof g.label === 'string' ? g.label.trim() : '',
      members: Array.isArray(g.members) ? [...g.members] : [], arrange: ARRANGES.includes(g.arrange) ? g.arrange : null,
      cols: Number.isInteger(g.cols) && g.cols > 0 ? g.cols : null, flow: FLOWS.includes(g.flow) ? g.flow : null, parent: null,
    };
    if (!group.members.length) out.push(diag('struct/empty-group', 'error', subject, 'A group needs at least one member.'));
    groups.push(group);
    groupById.set(group.id, group);
  }
  const parentOf = new Map(); // node or group id -> group id
  for (const g of groups) {
    g.members = g.members.filter((m) => {
      const subject = `group:${g.id}`;
      if (!nodeById.has(m) && !groupById.has(m)) { out.push(diag('struct/unknown-member', 'error', subject, `Member "${m}" is not a node or group.`, { evidence: { member: m } })); return false; }
      if (m === g.id) { out.push(diag('struct/group-cycle', 'error', subject, 'A group cannot contain itself.')); return false; }
      if (parentOf.has(m)) {
        out.push(diag('struct/multi-group', 'error', `${nodeById.has(m) ? 'node' : 'group'}:${m}`, `"${m}" is in both "${parentOf.get(m)}" and "${g.id}". A box has one parent.`, {
          evidence: { groups: [parentOf.get(m), g.id] }, fixes: [{ op: 'remove-member', target: g.id, member: m }, { op: 'remove-member', target: parentOf.get(m), member: m }],
        }));
        return false;
      }
      parentOf.set(m, g.id);
      return true;
    });
  }
  for (const g of groups) {
    g.parent = parentOf.get(g.id) ?? null;
    for (let p = g.parent, hops = 0; p; p = parentOf.get(p) ?? null) {
      if (p === g.id || ++hops > groups.length) { out.push(diag('struct/group-cycle', 'error', `group:${g.id}`, 'Groups contain each other in a loop.')); g.parent = null; parentOf.delete(g.id); break; }
    }
  }
  for (const n of nodes) n.parent = parentOf.get(n.id) ?? null;

  // ---- edges ----
  const edges = [];
  const exists = (id) => nodeById.has(id) || groupById.has(id);
  const seenPairs = new Map();
  for (const [i, e] of (Array.isArray(raw.edges) ? raw.edges : []).entries()) {
    let spec;
    if (Array.isArray(e)) spec = { from: e[0], to: e[1], label: e[2] };
    else if (e && typeof e === 'object') { checkKeys(e, EDGE_KEYS, `edge:#${i}`, out); spec = e; }
    else { out.push(diag('struct/edge-shape', 'error', `edge:#${i}`, 'An edge is [from, to], [from, to, "label"] or an object.')); continue; }
    const subject = `edge:${spec.from}->${spec.to}`;
    const missing = [spec.from, spec.to].filter((id) => typeof id !== 'string' || !exists(id));
    if (missing.length) {
      out.push(diag('struct/dangling-edge', 'error', subject, `Edge points at ${missing.map((m) => `"${m}"`).join(' and ')}, which ${missing.length > 1 ? 'do' : 'does'} not exist.`, {
        evidence: { missing, index: i }, fixes: [{ op: 'remove-edge', target: subject }, { op: 'add-node', id: String(missing[0]) }],
      }));
      continue;
    }
    if (spec.from === spec.to) { out.push(diag('struct/self-loop', 'error', subject, 'An edge cannot start and end on the same box.', { fixes: [{ op: 'remove-edge', target: subject }] })); continue; }
    const kind = spec.kind ?? 'flow';
    if (!EDGE_KINDS.includes(kind)) out.push(diag('struct/edge-kind', 'error', subject, `Unknown edge kind "${kind}".`, { evidence: { got: kind, allowed: EDGE_KINDS } }));
    const pairKey = `${spec.from}\u0000${spec.to}`;
    if (seenPairs.has(pairKey)) { out.push(diag('struct/duplicate-edge', 'warn', subject, 'The same edge is listed twice; the second one is ignored.')); continue; }
    seenPairs.set(pairKey, true);
    edges.push({
      id: typeof spec.id === 'string' && ID_RE.test(spec.id) ? spec.id : `${spec.from}--${spec.to}`,
      index: edges.length, from: spec.from, to: spec.to, kind: EDGE_KINDS.includes(kind) ? kind : 'flow',
      label: typeof spec.label === 'string' && spec.label.trim() ? spec.label.trim() : null,
    });
  }

  // ---- main path, notes, hints ----
  let mainPath = [];
  if (raw.mainPath !== undefined) {
    if (!Array.isArray(raw.mainPath)) out.push(diag('struct/main-path', 'error', 'fig.mainPath', '"mainPath" must be an array of node ids.'));
    else {
      for (const id of raw.mainPath) {
        if (!nodeById.has(id)) out.push(diag('struct/main-path', 'error', 'fig.mainPath', `"${id}" in mainPath is not a node.`, { evidence: { id } }));
        else if (mainPath.includes(id)) out.push(diag('struct/main-path', 'error', 'fig.mainPath', `"${id}" appears twice in mainPath.`));
        else mainPath.push(id);
      }
      for (let i = 0; i + 1 < mainPath.length; i++) {
        const a = mainPath[i], b = mainPath[i + 1];
        if (!edges.some((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a))) {
          out.push(diag('struct/main-path-gap', 'warn', 'fig.mainPath', `mainPath goes from "${a}" to "${b}" but no edge connects them.`, { evidence: { from: a, to: b }, fixes: [{ op: 'add-edge', from: a, to: b }] }));
        }
      }
    }
  }
  const notes = [];
  for (const [i, n] of (Array.isArray(raw.notes) ? raw.notes : []).entries()) {
    const subject = `note:#${i}`;
    if (!n || typeof n !== 'object' || typeof n.text !== 'string' || !n.text.trim()) { out.push(diag('struct/note', 'error', subject, 'A note needs "at" and "text".')); continue; }
    if (!exists(n.at)) { out.push(diag('struct/note', 'error', subject, `Note points at "${n.at}", which does not exist.`, { evidence: { at: n.at ?? null } })); continue; }
    const kind = n.kind ?? 'callout';
    if (!NOTE_KINDS.includes(kind)) out.push(diag('struct/note', 'error', subject, `Unknown note kind "${kind}".`, { evidence: { allowed: NOTE_KINDS } }));
    notes.push({ id: `note-${i}`, at: n.at, text: n.text.trim(), kind: NOTE_KINDS.includes(kind) ? kind : 'callout' });
  }

  const hints = { break: [], side: {}, align: [] };
  const breaks = raw.break === undefined ? [] : Array.isArray(raw.break) ? raw.break : [raw.break];
  for (const b of breaks) {
    const m = /^after:(.+)$/.exec(String(b));
    if (!m || !exists(m[1])) out.push(diag('struct/hint', 'error', 'fig.break', `"break" takes "after:<id>"; got "${b}".`));
    else hints.break.push(m[1]);
  }
  for (const [id, v] of Object.entries(raw.side && typeof raw.side === 'object' ? raw.side : {})) {
    const m = /^(above|below|left|right):(.+)$/.exec(String(v));
    if (!exists(id) || !m || !exists(m[2])) out.push(diag('struct/hint', 'error', 'fig.side', `"side" maps an id to "above|below|left|right:<id>"; got ${id}: "${v}".`));
    else hints.side[id] = { where: m[1], of: m[2] };
  }
  if (raw.align !== undefined) {
    const sets = Array.isArray(raw.align) && raw.align.every(Array.isArray) ? raw.align : [raw.align];
    for (const set of sets) {
      if (!Array.isArray(set) || set.length < 2 || !set.every((id) => nodeById.has(id))) out.push(diag('struct/hint', 'error', 'fig.align', '"align" takes a list of at least two node ids.'));
      else hints.align.push([...set]);
    }
  }
  let rows = null;
  if (raw.rows !== undefined) {
    if (!Array.isArray(raw.rows) || !raw.rows.every((r) => typeof r === 'string')) out.push(diag('struct/rows', 'error', 'fig.rows', '"rows" is a list of row titles for the compare pattern.'));
    else rows = raw.rows.map((r) => r.trim());
  }
  if (raw.panels !== undefined) out.push(diag('struct/panels', 'warn', 'fig.panels', 'Multi-panel figures are planned; "panels" is ignored for now. Draw each panel as its own figure.'));

  // ---- cross checks ----
  const focal = nodes.filter((n) => n.focal);
  if (focal.length > 2) {
    out.push(diag('struct/too-many-focal', 'error', 'fig.nodes', `${focal.length} nodes are marked focal. Emphasis stops working past two.`, {
      evidence: { focal: focal.map((n) => n.id), max: 2 }, fixes: focal.slice(2).map((n) => ({ op: 'unset', target: `${n.id}.focal` })),
    }));
  }
  if (pattern !== 'layers' && pattern !== 'compare' && nodes.length > 1) {
    const touched = new Set();
    const membersOf = (id) => (nodeById.has(id) ? [id] : (groupById.get(id)?.members ?? []).flatMap(membersOf));
    for (const e of edges) for (const id of [...membersOf(e.from), ...membersOf(e.to)]) touched.add(id);
    for (const n of nodes) {
      if (!touched.has(n.id)) {
        out.push(diag('struct/isolated-node', 'warn', `node:${n.id}`, `"${n.id}" has no edges. In a ${pattern} figure that usually means a missing relation.`, {
          fixes: [{ op: 'add-edge', from: n.id }, { op: 'remove-node', target: n.id }, { op: 'move-to-caption', target: n.id }],
        }));
      }
    }
  }

  const fig = {
    schema: SCHEMA, title: typeof raw.title === 'string' ? raw.title.trim() : '', subtitle: typeof raw.subtitle === 'string' ? raw.subtitle.trim() : '',
    caption: typeof raw.caption === 'string' ? raw.caption.trim() : '', lang: raw.lang ?? null,
    pattern, flow, flowGiven: raw.flow !== undefined || raw.prefer?.flow !== undefined,
    nodes, edges, groups, mainPath, notes, hints, rows, legend: raw.legend === true,
    nodeById, groupById,
  };
  return { fig, diagnostics: out };
}

// Every node id under a node-or-group id.
export function leavesOf(fig, id) {
  if (fig.nodeById.has(id)) return [id];
  const g = fig.groupById.get(id);
  return g ? g.members.flatMap((m) => leavesOf(fig, m)) : [];
}

export const hasErrors = (diagnostics) => diagnostics.some((d) => d.severity === 'error');

// A compact count used by `guide`, the density gate and receipts.
export function figStats(fig) {
  return {
    nodes: fig.nodes.length, edges: fig.edges.length, groups: fig.groups.length, notes: fig.notes.length,
    labelUnits: fig.nodes.reduce((s, n) => s + textUnits(n.label), 0),
    longestLabel: fig.nodes.reduce((m, n) => Math.max(m, textUnits(n.label)), 0),
  };
}
