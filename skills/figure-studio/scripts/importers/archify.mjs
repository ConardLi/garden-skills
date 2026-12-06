// Archify JSON -> Figure Studio schema 2. Archify files already use most of
// the same semantic fields (components/boundaries/connections, participants/
// messages, entities/relationships …). What differs is that Archify keeps
// model-written geometry in the file; that is removed here, and the few
// facts that geometry carried (sequence activations) are turned into
// semantic flags first. Pure JS (Node + Browser).
import { FORBIDDEN_COORDINATE_KEYS } from '../core/schema.mjs';

const KINDS = new Set(['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'class', 'tree', 'timeline', 'waterfall', 'c4', 'mindmap', 'quadrant']);
// Archify-only hints that steer its own renderer; they mean nothing here.
const RENDER_HINTS = new Set(['fromSide', 'toSide', 'labelDx', 'labelDy', 'pad', 'output', 'quality_profile', 'viewBox']);

function strip(obj, removed, inItems = false) {
  if (Array.isArray(obj)) return obj.map((v) => strip(v, removed, inItems));
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'sources' || k === 'metrics') { out[k] = v; continue; }
    if (k === 'size' && inItems && typeof v === 'string' && ['sm', 'md', 'lg'].includes(v)) { out[k] = v; continue; }
    if (k === 'size' || k === 'width' || k === 'height' || FORBIDDEN_COORDINATE_KEYS.has(k) || RENDER_HINTS.has(k)) {
      removed.set(k, (removed.get(k) ?? 0) + 1);
      continue;
    }
    out[k] = v && typeof v === 'object' ? strip(v, removed, inItems || k === 'items') : v;
  }
  return out;
}

// Activations are pixel ranges on a lifeline. The first message touching the
// participant inside the range opens it and the last one closes it.
function activationsToFlags(doc, notes) {
  const msgs = Array.isArray(doc.messages) ? doc.messages : [];
  const acts = Array.isArray(doc.activations) ? doc.activations : [];
  if (!acts.length) return;
  if (!msgs.every((m) => typeof m?.y === 'number')) {
    notes.push(`${acts.length} activation bar${acts.length > 1 ? 's' : ''} could not be placed (messages have no "y"); add "activate"/"deactivate" on messages by hand.`);
    return;
  }
  let placed = 0;
  for (const a of acts) {
    const touching = msgs.filter((m) => (m.to === a.participant || m.from === a.participant) && m.y >= a.from - 12 && m.y <= a.to + 12);
    const open = touching.find((m) => m.to === a.participant) ?? touching[0];
    const close = [...touching].reverse().find((m) => m.from === a.participant && m !== open);
    if (!open) continue;
    open.activate = true;
    if (close) close.deactivate = true;
    placed++;
  }
  if (placed < acts.length) notes.push(`${acts.length - placed} activation bar${acts.length - placed > 1 ? 's' : ''} had no message inside ${acts.length - placed > 1 ? 'them' : 'it'} and ${acts.length - placed > 1 ? 'were' : 'was'} dropped.`);
}

const CARD_SIDE = { one: '1', 'exactly-one': '1', 'zero-or-one': '0..1', many: '*', 'one-or-many': '*', 'zero-or-many': '0..*' };
function erdCardinality(r) {
  if (typeof r.cardinality === 'string') return r.cardinality;
  const a = CARD_SIDE[r.fromCardinality] ?? null, b = CARD_SIDE[r.toCardinality] ?? null;
  if (!a && !b) return undefined;
  const manyA = a === '*' || a === '0..*', manyB = b === '*' || b === '0..*';
  if (manyA && manyB) return '*..*';
  if (manyA) return '*..1';
  if (manyB) return b === '0..*' ? '0..*' : '1..*';
  return b === '0..1' ? '0..1' : '1..1';
}

export function importArchify(src) {
  let doc;
  try { doc = typeof src === 'string' ? JSON.parse(src) : structuredClone(src); } catch { throw new Error('This is not an Archify file: it is not valid JSON.'); }
  if (!doc || typeof doc !== 'object' || (!doc.diagram_type && !doc.schema_version)) {
    throw new Error('This is not an Archify file: it has no "diagram_type".');
  }
  const kind = String(doc.diagram_type ?? 'architecture').toLowerCase();
  if (kind === 'explainer') throw new Error('Archify explainer pages are not supported: import each panel\'s figure on its own.');
  if (!KINDS.has(kind)) throw new Error(`Archify diagram type "${kind}" has no counterpart here.`);
  const notes = [];

  if (kind === 'sequence') {
    activationsToFlags(doc, notes);
    if (Array.isArray(doc.segments) && doc.segments.length) {
      notes.push(`${doc.segments.length} phase band${doc.segments.length > 1 ? 's' : ''} (${doc.segments.map((s) => `"${s.label}"`).join(', ')}) dropped: they were pixel ranges. Wrap those messages in a "seq" fragment if the phases matter.`);
    }
    delete doc.segments;
    delete doc.activations;
  }
  if (kind === 'erd' && Array.isArray(doc.relationships)) {
    for (const r of doc.relationships) {
      const card = erdCardinality(r);
      if (card) r.cardinality = card;
      delete r.fromCardinality;
      delete r.toCardinality;
    }
  }

  const removed = new Map();
  const { schema_version: _v, diagram_type: _t, ...body } = doc;
  const fig = { schema: 2, kind, ...strip(body, removed) };
  if (fig.meta && typeof fig.meta === 'object') {
    if (fig.meta.title && !fig.title) fig.title = fig.meta.title;
    if (fig.meta.subtitle && !fig.subtitle) fig.subtitle = fig.meta.subtitle;
    delete fig.meta;
  }
  if (fig.layout && typeof fig.layout === 'object' && !Object.keys(fig.layout).length) delete fig.layout;

  // Overlapping `wraps` lists are kept as they are: the topology family nests subset boundaries itself.

  if (removed.size) {
    const list = [...removed].map(([k, n]) => `${k}×${n}`).join(', ');
    notes.push(`Layout fields removed (${list}): the layout engine places everything from the structure.`);
  }
  notes.push('Run finalize and compare with the Archify page: ordering comes from declaration order, mainPath, lanes and columns.');
  return { fig, notes };
}
