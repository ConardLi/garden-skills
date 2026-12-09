// Excalidraw (.excalidraw JSON) -> structure file draft. Shapes with text become
// nodes, arrows bound to shapes at both ends become edges, frames become groups.
// Positions, colours and fonts are dropped. Pure JS (Node + Browser).
import { cleanText } from './mermaid-families.mjs';

const KIND_BY_TYPE = { ellipse: 'event', diamond: 'decision' };

export function importExcalidraw(src) {
  let doc;
  try { doc = typeof src === 'string' ? JSON.parse(src) : src; } catch { throw new Error('This is not an Excalidraw file: it is not valid JSON.'); }
  const all = Array.isArray(doc?.elements) ? doc.elements : null;
  if (!all) throw new Error('This is not an Excalidraw file: there is no "elements" list.');
  const notes = [];
  const els = all.filter((e) => e && !e.isDeleted);
  const byId = new Map(els.map((e) => [e.id, e]));
  const shapes = els.filter((e) => ['rectangle', 'ellipse', 'diamond'].includes(e.type));
  const frames = els.filter((e) => e.type === 'frame' || e.type === 'magicframe');
  const texts = els.filter((e) => e.type === 'text');
  const arrows = els.filter((e) => e.type === 'arrow' || e.type === 'line');

  // Text bound to a shape (containerId) is its label; for arrows it is the edge label.
  // `originalText` keeps only the line breaks the author typed (not soft wraps):
  // the first line is the label, the rest is the note.
  const labelOf = new Map(), noteOf = new Map();
  const take = (id, t) => {
    const [head, ...rest] = String(t.originalText ?? t.text ?? '').split('\n').map(cleanText).filter(Boolean);
    labelOf.set(id, head ?? '');
    if (rest.length) noteOf.set(id, rest.join(' '));
  };
  for (const t of texts) if (t.containerId) take(t.containerId, t);
  // Free text sitting inside a shape with no bound label counts as that shape's label.
  const inside = (t, s) => t.x >= s.x && t.y >= s.y && t.x + (t.width ?? 0) <= s.x + s.width && t.y + (t.height ?? 0) <= s.y + s.height;
  const orphans = [];
  for (const t of texts.filter((x) => !x.containerId)) {
    const host = shapes.filter((s) => !labelOf.has(s.id) && inside(t, s)).sort((a, b) => a.width * a.height - b.width * b.height)[0];
    if (host) take(host.id, t); else orphans.push(t);
  }
  // Icon-style nodes: an empty shape with its caption grouped with it or sitting just below it.
  const captionHost = (t) => {
    const cx = t.x + (t.width ?? 0) / 2;
    const free = shapes.filter((s) => !labelOf.get(s.id));
    const grouped = free.filter((s) => (s.groupIds ?? []).some((g) => (t.groupIds ?? []).includes(g)));
    if (grouped.length === 1) return grouped[0];
    return free.filter((s) => cx >= s.x - 4 && cx <= s.x + s.width + 4 && t.y >= s.y + s.height - 4 && t.y <= s.y + s.height + Math.max(24, s.height * 0.6))
      .sort((a, b) => (t.y - a.y - a.height) - (t.y - b.y - b.height))[0];
  };
  let loneText = 0;
  for (const t of orphans) {
    const host = captionHost(t);
    if (host) take(host.id, t); else loneText++;
  }

  // A shape that encloses other labelled shapes is a container, not a node.
  const encloses = (big, small) => big !== small && small.x >= big.x && small.y >= big.y
    && small.x + small.width <= big.x + big.width && small.y + small.height <= big.y + big.height;
  const labelled = shapes.filter((s) => labelOf.get(s.id));
  const containerShapes = shapes.filter((s) => labelled.some((o) => encloses(s, o)));
  const containerSet = new Set(containerShapes.map((s) => s.id));
  const leaves = labelled.filter((s) => !containerSet.has(s.id));
  const unlabelled = shapes.filter((s) => !labelOf.get(s.id) && !containerSet.has(s.id)).length;

  const spanX = Math.max(...leaves.map((s) => s.x + s.width), 0) - Math.min(...leaves.map((s) => s.x), 0);
  const spanY = Math.max(...leaves.map((s) => s.y + s.height), 0) - Math.min(...leaves.map((s) => s.y), 0);
  const flow = spanX >= spanY ? 'right' : 'down';
  leaves.sort((p, q) => (flow === 'right' ? p.x - q.x || p.y - q.y : p.y - q.y || p.x - q.x));

  const used = new Set(), idMap = new Map();
  const mkId = (label, fallback) => {
    let id = (label || fallback).slice(0, 18).replace(/[^\w.-]/g, '_').replace(/^(?![A-Za-z_])/, 'n').replace(/_+$/, '') || 'n';
    while (used.has(id)) id += '_';
    used.add(id);
    return id;
  };
  for (const s of leaves) idMap.set(s.id, mkId(labelOf.get(s.id), s.type));
  const nodes = leaves.map((s) => {
    const n = { id: idMap.get(s.id), kind: KIND_BY_TYPE[s.type] ?? 'module', label: labelOf.get(s.id) };
    if (noteOf.has(s.id)) n.note = noteOf.get(s.id);
    if (s.strokeStyle === 'dashed' || s.strokeStyle === 'dotted') n.kind = 'external';
    return n;
  });

  // Arrows: bindings first, otherwise the shape under each end point.
  const at = (x, y) => leaves.filter((s) => x >= s.x - 6 && x <= s.x + s.width + 6 && y >= s.y - 6 && y <= s.y + s.height + 6)
    .sort((a, b) => a.width * a.height - b.width * b.height)[0];
  const edges = [];
  let loose = 0, guessed = 0, plainLines = 0;
  for (const a of arrows) {
    const pts = Array.isArray(a.points) && a.points.length >= 2 ? a.points : null;
    let from = a.startBinding?.elementId, to = a.endBinding?.elementId;
    if ((!from || !to) && pts) {
      const p0 = pts[0], p1 = pts[pts.length - 1];
      if (!from) { const s = at(a.x + p0[0], a.y + p0[1]); if (s) { from = s.id; guessed++; } }
      if (!to) { const s = at(a.x + p1[0], a.y + p1[1]); if (s) { to = s.id; guessed++; } }
    }
    const f = idMap.get(from), t = idMap.get(to);
    if (!f || !t || f === t) { loose++; continue; }
    // An arrowhead only at the start means the arrow points backwards.
    const reversed = !a.endArrowhead && a.startArrowhead;
    if (a.type === 'line' || (!a.endArrowhead && !a.startArrowhead)) plainLines++;
    const label = labelOf.get(a.id) ?? '';
    const dashed = a.strokeStyle === 'dashed' || a.strokeStyle === 'dotted';
    const [x, y] = reversed ? [t, f] : [f, t];
    edges.push(dashed ? { from: x, to: y, ...(label ? { label } : {}), kind: 'async' } : label ? [x, y, label] : [x, y]);
  }

  // Groups: frames and enclosing shapes form one nesting tree. Every node and
  // every container belongs to the smallest container around it.
  const containers = [...frames, ...containerShapes].sort((a, b) => a.width * a.height - b.width * b.height);
  const contains = (c, s) => (c.type === 'frame' || c.type === 'magicframe') && s.frameId === c.id ? true : encloses(c, s);
  const parentOf = (s) => containers.find((c) => c !== s && contains(c, s) && c.width * c.height > s.width * s.height);
  const groupId = new Map(containers.map((c) => [c.id, mkId(cleanText(c.name ?? '') || labelOf.get(c.id) || 'group', 'group')]));
  const membersOf = new Map(containers.map((c) => [c.id, []]));
  for (const s of leaves) { const p = parentOf(s); if (p) membersOf.get(p.id).push(idMap.get(s.id)); }
  for (const c of containers) { const p = parentOf(c); if (p) membersOf.get(p.id).push(groupId.get(c.id)); }
  // Outermost first so a group is declared before the groups nested in it; drop empty ones.
  const allGroupIds = new Set(groupId.values());
  const live = new Set(containers.filter((c) => membersOf.get(c.id).length).map((c) => groupId.get(c.id)));
  const groups = [...containers].reverse()
    .filter((c) => live.has(groupId.get(c.id)))
    .map((c) => ({ id: groupId.get(c.id), label: cleanText(c.name ?? '') || labelOf.get(c.id) || '', members: membersOf.get(c.id).filter((m) => !allGroupIds.has(m) || live.has(m)) }))
    .filter((g) => g.members.length);

  if (loose) notes.push(`${loose} arrow${loose > 1 ? 's were' : ' was'} not attached to labelled shapes at both ends and could not be imported.`);
  if (guessed) notes.push(`${guessed} arrow end${guessed > 1 ? 's were' : ' was'} not bound in Excalidraw and ${guessed > 1 ? 'were' : 'was'} matched to the shape under it; check those edges.`);
  if (plainLines) notes.push(`${plainLines} connector${plainLines > 1 ? 's have' : ' has'} no arrowhead; drawn as flows.`);
  if (unlabelled) notes.push(`${unlabelled} shape${unlabelled > 1 ? 's have' : ' has'} no text and ${unlabelled > 1 ? 'were' : 'was'} skipped.`);
  if (loneText) notes.push(`${loneText} free-standing text element${loneText > 1 ? 's were' : ' was'} dropped; move any that matter into a node "note" or the caption.`);
  if (els.some((e) => ['freedraw', 'image'].includes(e.type))) notes.push('Freehand strokes and images were dropped.');
  notes.push('Positions, colours and fonts were dropped: the layout engine and the style pack decide them.', 'Node order follows position on the canvas. Set "title", check each "kind", and add "mainPath" if one route matters most.');
  const fig = { schema: 1, title: '', pattern: 'pipeline', flow, nodes, edges };
  if (groups.length) fig.groups = groups;
  return { fig, notes };
}
