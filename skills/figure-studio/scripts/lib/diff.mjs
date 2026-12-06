// `fig diff`: compare two structure files of the same figure.
//
// Elements are matched by their stable `id`, edges by `id` when the author gave
// one and otherwise by `from>to` (plus an occurrence number for parallel edges).
// Nothing is matched by position or label, so a renamed box is "changed", not
// "removed + added". Works on the source files, so every diagram kind is covered
// without family-specific code. Pure JS (Node + Browser).

const ELEMENT_KEYS = ['nodes', 'components', 'states', 'tables', 'entities', 'types', 'classes', 'participants', 'events', 'spans', 'items', 'persons', 'containers', 'systems'];
const EDGE_KEYS = ['edges', 'connections', 'transitions', 'relations', 'relationships', 'flows', 'messages'];
const GROUP_KEYS = ['boundaries', 'groups', 'lanes', 'stages', 'phases'];
// Fields that only say where an element sits. Changing just these is a move.
const PLACEMENT = new Set(['parent', 'boundary', 'lane', 'stage', 'col', 'row', 'domain', 'package', 'group']);

const codepoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort(codepoint).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
const same = (a, b) => canonical(a) === canonical(b);

const kindOf = (raw) => String(raw?.kind ?? raw?.pattern ?? raw?.diagram_type ?? '').trim() || null;

// ---------- identity ----------
const edgeEnds = (e) => (Array.isArray(e) ? { from: e[0], to: e[1], label: e[2] ?? null } : { from: e?.from, to: e?.to, label: e?.label ?? null });
const asObject = (e) => (Array.isArray(e) ? { from: e[0], to: e[1], ...(e[2] != null ? { label: e[2] } : {}) } : e);

function keyedEdges(list) {
  const seen = new Map();
  return (Array.isArray(list) ? list : []).map((e, i) => {
    if (e && !Array.isArray(e) && typeof e === 'object' && !('from' in e) && !('to' in e)) {
      // Sequence notes and fragments have no ends; their content is their identity.
      return { key: `~${canonical(e)}`, item: e, index: i, ends: null };
    }
    const { from, to } = edgeEnds(e);
    let key;
    if (!Array.isArray(e) && typeof e?.id === 'string') key = `#${e.id}`;
    else {
      const base = `${from}>${to}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      key = n === 1 ? base : `${base}#${n}`;
    }
    return { key, item: e, index: i, ends: { from: String(from), to: String(to) } };
  });
}

const keyedElements = (list) => (Array.isArray(list) ? list : [])
  .map((x, i) => ({ key: typeof x === 'string' ? x : x?.id ?? x?.name, item: x, index: i }))
  .filter((x) => typeof x.key === 'string');

// Membership as declared by group lists (members / wraps), per element.
function groupOf(raw) {
  const out = new Map();
  for (const gk of GROUP_KEYS) {
    for (const [i, g] of (Array.isArray(raw?.[gk]) ? raw[gk] : []).entries()) {
      const gid = g?.id ?? g?.label ?? `${gk}#${i}`;
      for (const m of g?.members ?? g?.wraps ?? []) if (!out.has(m)) out.set(m, gid);
    }
  }
  return out;
}

function fieldDiff(a, b) {
  const A = asObject(a) ?? {}, B = asObject(b) ?? {};
  if (typeof A !== 'object' || typeof B !== 'object') return same(a, b) ? [] : ['value'];
  return [...new Set([...Object.keys(A), ...Object.keys(B)])].filter((k) => k !== 'id' && !same(A[k], B[k])).sort(codepoint);
}

const labelOf = (x) => (typeof x === 'string' ? x : x?.label ?? x?.name ?? x?.title ?? null);

// ---------- mindmap trees ----------
// A tree node's identity is its `id` when the author gave one, otherwise the
// path of labels from the root ("/Launch/Product/Docs").
const treeKids = (n) => (n && typeof n === 'object' ? n.children ?? n.branches ?? [] : []);
const treeLabel = (n) => (typeof n === 'string' ? n : n?.label ?? n?.title ?? n?.id ?? '');
function treeKey(n, parentPath) {
  return n && typeof n === 'object' && typeof n.id === 'string' ? n.id : `${parentPath}/${treeLabel(n)}`;
}
function flattenTree(root) {
  const out = new Map();
  const walk = (n, parentKey, parentPath) => {
    if (n == null) return;
    const key = treeKey(n, parentPath);
    const path = `${parentPath}/${treeLabel(n)}`;
    const { children, branches, ...rest } = typeof n === 'string' ? { label: n } : n;
    out.set(key, { item: { ...rest, label: treeLabel(n) }, parent: parentKey });
    for (const k of treeKids(n)) walk(k, key, path);
  };
  walk(root, null, '');
  return out;
}
function mergeTree(b, h, parentPath = '') {
  if (h == null) return b;
  if (b == null || typeof h === 'string') return h;
  const path = `${parentPath}/${treeLabel(h)}`;
  const key = (n) => treeKey(n, path);
  const bk = treeKids(b), hk = treeKids(h);
  const merged = stableMerge(bk, hk, key).map((kid) => {
    const twin = bk.find((x) => key(x) === key(kid));
    return hk.includes(kid) && twin ? mergeTree(twin, kid, path) : kid;
  });
  const { branches, ...rest } = h;
  return merged.length ? { ...rest, children: merged } : rest;
}

// ---------- compare ----------
// ---------- multipanel ----------
// Panels match by `id`, else by label, else by position. In the merged (Delta)
// figure each panel gets an explicit id: its own, or the letter the compiler would
// give it at that position. Element ids inside a panel carry that id as a prefix
// (`b_model`), exactly as the multipanel compiler names them.
const panelKey = (p, i) => (typeof p?.id === 'string' ? `#${p.id}` : typeof p?.label === 'string' ? `@${p.label}` : `[${i}]`);
const letter = (i) => String.fromCharCode(97 + i);
function panelPlan(base, head) {
  const kb = (base?.panels ?? []).map((p, i) => ({ p, key: panelKey(p, i) }));
  const kh = (head?.panels ?? []).map((p, i) => ({ p, key: panelKey(p, i) }));
  const merged = stableMerge(kb, kh, (x) => x.key);
  return merged.map((x, i) => {
    const b = kb.find((y) => y.key === x.key)?.p ?? null, h = kh.find((y) => y.key === x.key)?.p ?? null;
    return { key: x.key, base: b, head: h, pid: (h ?? b)?.id ?? letter(i), label: (h ?? b)?.label ?? null };
  });
}

function comparePanels(base, head) {
  const changes = { elements: [], edges: [], groups: [] };
  const empty = (fig) => ({ schema: fig?.schema, kind: fig?.kind, pattern: fig?.pattern });
  for (const pl of panelPlan(base, head)) {
    const pre = (id) => `${pl.pid}_${id}`;
    const where = { panel: pl.pid, panelLabel: pl.label };
    if (!pl.base || !pl.head) changes.groups.push({ id: pl.pid, status: pl.head ? 'added' : 'removed', label: pl.label ?? pl.pid, fields: [], ...where });
    else {
      const fields = fieldDiff({ ...pl.base, figure: undefined }, { ...pl.head, figure: undefined }).filter((f) => f !== 'figure');
      if (fields.length) changes.groups.push({ id: pl.pid, status: 'changed', label: pl.label ?? pl.pid, fields, ...where });
    }
    const bf = pl.base?.figure ?? empty(pl.head?.figure), hf = pl.head?.figure ?? empty(pl.base?.figure);
    const r = compareFigures(bf, hf);
    for (const c of r.changes.elements) changes.elements.push({ ...c, id: pre(c.id), ...where, ...(c.group ? { group: { before: c.group.before && pre(c.group.before), after: c.group.after && pre(c.group.after) } } : {}) });
    for (const c of r.changes.edges) {
      const key = c.key.startsWith('#') ? `#${pre(c.key.slice(1))}` : c.key.startsWith('~') ? `~${pl.pid}${c.key.slice(1)}` : c.key.split('>').map((x, i) => (i === 0 ? pre(x) : pre(x))).join('>');
      changes.edges.push({ ...c, key, from: c.from && pre(c.from), to: c.to && pre(c.to), ...where });
    }
    for (const c of r.changes.groups) changes.groups.push({ ...c, id: pre(c.id), ...where });
    for (const f of r.summary.meta) if (pl.base && pl.head) changes.groups.push({ id: pl.pid, status: 'changed', label: pl.label ?? pl.pid, fields: [`figure.${f}`], ...where });
  }
  return changes;
}

export function compareFigures(base, head) {
  const kb = kindOf(base), kh = kindOf(head);
  if (kb === 'multipanel' && kh === 'multipanel') {
    const changes = comparePanels(base, head);
    const count = (list) => list.reduce((o, c) => ({ ...o, [c.status]: (o[c.status] ?? 0) + 1 }), {});
    const rest = (raw) => Object.fromEntries(Object.entries(raw ?? {}).filter(([k]) => !['panels', 'kind', 'schema'].includes(k)));
    const meta = fieldDiff(rest(base), rest(head));
    const shared = (base.panels ?? []).map(panelKey).filter((k) => (head.panels ?? []).map(panelKey).includes(k));
    const inHead = (head.panels ?? []).map(panelKey).filter((k) => shared.includes(k));
    if (shared.join('\u0000') !== inHead.join('\u0000')) meta.push('order');
    const summary = { elements: count(changes.elements), edges: count(changes.edges), groups: count(changes.groups), meta };
    const total = changes.elements.length + changes.edges.length + changes.groups.length + meta.length;
    return { kind: 'multipanel', comparable: true, identical: total === 0, summary, changes };
  }
  const changes = { elements: [], edges: [], groups: [] };
  const gBase = groupOf(base), gHead = groupOf(head);

  const elementSides = (raw) => {
    const m = new Map(ELEMENT_KEYS.flatMap((k) => keyedElements(raw?.[k]).map((x) => [x.key, { ...x, list: k }])));
    if (raw?.root) for (const [key, t] of flattenTree(raw.root)) m.set(key, { key, item: { ...t.item, ...(t.parent ? { parent: t.parent } : {}) }, list: 'root' });
    return m;
  };
  const eb = elementSides(base), eh = elementSides(head);
  for (const id of [...new Set([...eb.keys(), ...eh.keys()])]) {
    const b = eb.get(id), h = eh.get(id);
    if (!b) { changes.elements.push({ id, status: 'added', label: labelOf(h.item), fields: [] }); continue; }
    if (!h) { changes.elements.push({ id, status: 'removed', label: labelOf(b.item), fields: [] }); continue; }
    const fields = fieldDiff(b.item, h.item);
    const regrouped = (gBase.get(id) ?? null) !== (gHead.get(id) ?? null);
    if (regrouped) fields.push('group');
    if (!fields.length) continue;
    const status = fields.every((f) => PLACEMENT.has(f)) ? 'moved' : 'changed';
    const row = { id, status, label: labelOf(h.item), fields };
    if (labelOf(b.item) !== labelOf(h.item)) row.before = labelOf(b.item);
    if (regrouped) row.group = { before: gBase.get(id) ?? null, after: gHead.get(id) ?? null };
    changes.elements.push(row);
  }

  const edgeSides = (raw) => new Map(EDGE_KEYS.flatMap((k) => keyedEdges(raw?.[k]).map((x) => [x.key, { ...x, list: k }])));
  const xb = edgeSides(base), xh = edgeSides(head);
  for (const key of [...new Set([...xb.keys(), ...xh.keys()])]) {
    const b = xb.get(key), h = xh.get(key);
    const ends = (h ?? b).ends;
    const row = { key, from: ends?.from ?? null, to: ends?.to ?? null, label: edgeEnds((h ?? b).item).label };
    if (!b) changes.edges.push({ ...row, status: 'added', fields: [] });
    else if (!h) changes.edges.push({ ...row, status: 'removed', fields: [] });
    else {
      const fields = fieldDiff(b.item, h.item);
      if (fields.length) changes.edges.push({ ...row, status: fields.every((f) => f === 'from' || f === 'to') ? 'rerouted' : 'changed', fields, ...(edgeEnds(b.item).label !== row.label ? { before: edgeEnds(b.item).label } : {}) });
    }
  }

  const groupSides = (raw) => new Map(GROUP_KEYS.flatMap((k) => (Array.isArray(raw?.[k]) ? raw[k] : []).map((g, i) => [g?.id ?? g?.label ?? `${k}#${i}`, g])));
  const gb = groupSides(base), gh = groupSides(head);
  for (const id of [...new Set([...gb.keys(), ...gh.keys()])]) {
    const b = gb.get(id), h = gh.get(id);
    if (!b) changes.groups.push({ id, status: 'added', label: labelOf(h), fields: [] });
    else if (!h) changes.groups.push({ id, status: 'removed', label: labelOf(b), fields: [] });
    else {
      let fields = fieldDiff(b, h);
      // Membership that changed only because members were added, removed or moved is already reported on them.
      const mk = (g) => (Array.isArray(g?.members) ? 'members' : Array.isArray(g?.wraps) ? 'wraps' : null);
      const key = mk(h) ?? mk(b);
      if (key && fields.includes(key)) {
        const before = new Set(b[key] ?? []), after = new Set(h[key] ?? []);
        const differing = [...before, ...after].filter((m) => before.has(m) !== after.has(m));
        const explained = new Set(changes.elements.filter((c) => ['added', 'removed', 'moved'].includes(c.status) || c.group).map((c) => c.id));
        if (differing.every((m) => explained.has(m))) fields = fields.filter((f) => f !== key);
      }
      if (fields.length) changes.groups.push({ id, status: 'changed', label: labelOf(h), fields });
    }
  }

  const count = (list) => list.reduce((o, c) => ({ ...o, [c.status]: (o[c.status] ?? 0) + 1 }), {});
  // Everything else at the top level (panels, axes, quadrants, layout hints …) is compared whole,
  // so two different files are never reported as identical.
  const covered = new Set([...ELEMENT_KEYS, ...EDGE_KEYS, ...GROUP_KEYS, 'root', 'kind', 'pattern', 'diagram_type', 'schema', 'schema_version']);
  const rest = (raw) => Object.fromEntries(Object.entries(raw ?? {}).filter(([k]) => !covered.has(k)));
  const meta = fieldDiff({ ...rest(base), kind: kb }, { ...rest(head), kind: kh });
  // Declaration order drives layout, so a pure reorder is a change too.
  const shared = [...eb.keys()].filter((id) => eh.has(id));
  const inHeadOrder = [...eh.keys()].filter((id) => eb.has(id));
  if (shared.join('\u0000') !== inHeadOrder.join('\u0000')) meta.push('order');
  const summary = { elements: count(changes.elements), edges: count(changes.edges), groups: count(changes.groups), meta };
  const total = changes.elements.length + changes.edges.length + changes.groups.length + meta.length;
  return { kind: kh ?? kb, comparable: !kb || !kh || kb === kh, identical: total === 0, summary, changes };
}

// ---------- union (the Delta view's structure) ----------
// Head order wins; a base-only item is slotted in right after the last item
// before it that both sides share, so removed boxes stay where they were.
function stableMerge(baseList, headList, keyOf) {
  const out = [...headList];
  const headKeys = new Set(headList.map(keyOf));
  let anchor = -1;
  for (const item of baseList) {
    const k = keyOf(item);
    if (headKeys.has(k)) { anchor = out.findIndex((x) => keyOf(x) === k); continue; }
    out.splice(anchor + 1, 0, item);
    anchor += 1;
  }
  return out;
}

export function unionFigure(base, head) {
  if (kindOf(base) === 'multipanel' && kindOf(head) === 'multipanel') {
    const u = structuredClone(head);
    u.panels = panelPlan(base, head).map((pl) => {
      const src = structuredClone(pl.head ?? pl.base);
      const figure = pl.base && pl.head ? unionFigure(pl.base.figure, pl.head.figure) : src.figure;
      return { ...src, id: pl.pid, figure };
    });
    return u;
  }
  const u = structuredClone(head);
  const elKey = (x) => (typeof x === 'string' ? x : x?.id ?? x?.name);
  const headEls = new Set(ELEMENT_KEYS.flatMap((k) => keyedElements(head?.[k]).map((x) => x.key)));
  const removedEl = new Set(ELEMENT_KEYS.flatMap((k) => keyedElements(base?.[k]).map((x) => x.key)).filter((id) => !headEls.has(id)));
  for (const k of ELEMENT_KEYS) {
    if (!Array.isArray(base?.[k])) continue;
    // Base items that still exist anywhere in head only serve as anchors for the merge.
    const headList = Array.isArray(head?.[k]) ? head[k] : [];
    const inThisList = new Set(headList.map(elKey));
    u[k] = stableMerge(base[k].filter((x) => removedEl.has(elKey(x)) || inThisList.has(elKey(x))), headList, elKey);
  }
  for (const k of EDGE_KEYS) {
    if (!Array.isArray(base?.[k])) continue;
    const kb = keyedEdges(base[k]), kh = keyedEdges(head?.[k]);
    const keyAt = new Map([...kb, ...kh].map((x) => [x.item, x.key]));
    u[k] = stableMerge(base[k], Array.isArray(head?.[k]) ? head[k] : [], (x) => keyAt.get(x));
  }
  // Groups: head membership; a removed element stays in the group it had before.
  for (const k of GROUP_KEYS) {
    if (!Array.isArray(base?.[k])) continue;
    const id = (g, i) => g?.id ?? g?.label ?? `${k}#${i}`;
    const headGroups = Array.isArray(head?.[k]) ? head[k] : [];
    const headIds = new Set(headGroups.map(id));
    const merged = stableMerge(base[k].map((g, i) => ({ g, key: id(g, i) })), headGroups.map((g, i) => ({ g, key: id(g, i) })), (x) => x.key).map((x) => x.g);
    u[k] = merged.map((g, i) => {
      const gid = id(g, i);
      const b = base[k].find((x, j) => id(x, j) === gid);
      if (!headIds.has(gid)) {
        // A removed group keeps only members that are themselves removed, or it would steal live ones.
        const key = g.wraps ? 'wraps' : 'members';
        return Array.isArray(g[key]) ? { ...g, [key]: g[key].filter((m) => removedEl.has(m) || !headGroupsHave(headGroups, m)) } : g;
      }
      const key = g.wraps ? 'wraps' : 'members';
      if (!b || !Array.isArray(b[key]) || !Array.isArray(g[key])) return g;
      const extra = b[key].filter((m) => removedEl.has(m) && !g[key].includes(m));
      return extra.length ? { ...g, [key]: stableMerge(b[key].filter((m) => g[key].includes(m) || extra.includes(m)), g[key], (m) => m) } : g;
    }).filter((g) => {
      const key = g.wraps ? 'wraps' : 'members';
      return !Array.isArray(g[key]) || g[key].length || !(g.wraps || g.members);
    });
  }
  if (base?.root && head?.root) u.root = mergeTree(base.root, head.root);
  if (Array.isArray(u.mainPath)) {
    const live = new Set(ELEMENT_KEYS.flatMap((k) => keyedElements(u[k]).map((x) => x.key)));
    u.mainPath = u.mainPath.filter((id) => live.has(id));
  }
  return u;
}

// The Delta view is about change: the style's own accent (focal boxes, the
// highlighted main path, emphasis edges) would compete with the change colours,
// so it is switched off. Layout order is kept: mainPath still orders the ranks
// through `order`, it is only no longer drawn as emphasis.
export function quietFigure(u) {
  if (Array.isArray(u?.panels)) return { ...structuredClone(u), panels: u.panels.map((p) => (p?.figure ? { ...structuredClone(p), figure: quietFigure(p.figure) } : structuredClone(p))) };
  const q = structuredClone(u);
  for (const k of ELEMENT_KEYS) for (const x of Array.isArray(q[k]) ? q[k] : []) if (x && typeof x === 'object') delete x.focal;
  for (const k of EDGE_KEYS) {
    for (const e of Array.isArray(q[k]) ? q[k] : []) {
      if (e && !Array.isArray(e) && typeof e === 'object') {
        if (e.variant === 'emphasis') delete e.variant;
        if (e.kind === 'emphasis') delete e.kind;
      }
    }
  }
  return q;
}

function headGroupsHave(groups, m) {
  return groups.some((g) => (g?.members ?? g?.wraps ?? []).includes(m));
}

// ---------- marking the Delta view ----------
// Okabe–Ito colours plus a distinct glyph per status, so the view also reads
// in greyscale and for colour-blind readers.
export const DELTA_MARKS = {
  added: { color: '#009E73', glyph: '+', word: 'added' },
  removed: { color: '#D55E00', glyph: '−', word: 'removed' },
  changed: { color: '#0072B2', glyph: '~', word: 'changed' },
  moved: { color: '#CC79A7', glyph: '→', word: 'moved' },
  rerouted: { color: '#CC79A7', glyph: '→', word: 'rerouted' },
};

const idSafe = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, '_');
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Finds `<g id="ID" ...>…</g>` with nesting, returns [start, end) or null.
function groupRange(svg, domId) {
  const open = new RegExp(`<g id="${escRe(domId)}"[^>]*>`).exec(svg);
  if (!open) return null;
  let depth = 1, i = open.index + open[0].length;
  const re = /<g\b[^>]*?(\/?)>|<\/g>/g;
  re.lastIndex = i;
  for (let m; (m = re.exec(svg));) {
    if (m[0] === '</g>') depth--; else if (!m[1]) depth++;
    if (!depth) return [open.index, re.lastIndex];
  }
  return null;
}

function restyle(markup, status, mark) {
  const head = markup.replace(/^<g /, `<g data-delta="${status}" `);
  if (status === 'removed') {
    // Ghost: faded and dashed, still in place.
    return head.replace(/^(<g [^>]*)>/, '$1 opacity="0.38">').replace(/stroke="(?!none)[^"]*"/g, `stroke="${mark.color}"`).replace(/(<path [^>]*stroke="[^"]*")(?![^>]*stroke-dasharray)/g, '$1 stroke-dasharray="5 4"');
  }
  if (status === 'added' || status === 'rerouted') return head.replace(/stroke="(?!none)[^"]*"/g, `stroke="${mark.color}"`).replace(/(<path [^>]*marker[^>]*fill=")[^"]*"/g, `$1${mark.color}"`);
  return head;
}

function badge(x, y, mark, k) {
  const r = 7.5 * k;
  return `<g class="fig-delta-badge"><circle cx="${x}" cy="${y}" r="${r}" fill="${mark.color}"/><text x="${x}" y="${y + r * 0.42}" font-family="Arial, Helvetica, sans-serif" font-size="${(r * 1.35).toFixed(2)}" font-weight="700" fill="#ffffff" text-anchor="middle">${escXml(mark.glyph)}</text></g>`;
}

const r2 = (v) => Math.round(v * 100) / 100;

// Left, right, above, below the label: the first centre whose disc is clear.
function clearSpot(rect, r, blockers) {
  const gap = 2;
  const cy = rect.y + rect.h / 2, cx = rect.x + rect.w / 2;
  const tries = [[rect.x - r - gap, cy], [rect.x + rect.w + r + gap, cy], [cx, rect.y - r - gap], [cx, rect.y + rect.h + r + gap]];
  const hits = ([x, y]) => blockers.some((b) => b !== rect && x + r > b.x && x - r < b.x + b.w && y + r > b.y && y - r < b.y + b.h);
  return tries.find((t) => !hits(t)) ?? null;
}

// Marks every element, edge and group of the union rendering that changed.
// `fig` and `scene` are the union run's normalized figure and scene.
export function markDeltaSvg(svg, { fig, scene, report }) {
  let out = svg;
  const marked = { elements: 0, edges: 0, groups: 0 };
  const targets = {}; // change row id -> DOM id in the Delta SVG
  const badges = [];
  const k = Math.max(0.8, Math.min(1.6, (scene.width ?? 800) / 900));
  const nodeGeom = new Map([...(scene.nodes ?? []), ...(scene.lifelines ?? []).map((l) => ({ id: l.id, ...l.header })), ...(scene.spanBars ?? [])].map((n) => [n.id, n]));
  const outline = [];

  // Tree nodes without an author id are keyed by label path; map them to the run's generated ids.
  const domIdOf = new Map();
  if ((fig.edges ?? []).some((e) => e.kind === 'contains')) {
    const parent = new Map(fig.edges.filter((e) => e.kind === 'contains').map((e) => [e.to, e.from]));
    const byId = new Map((fig.nodes ?? []).map((n) => [n.id, n]));
    const pathOf = (id) => { const pts = []; for (let x = id; x != null; x = parent.get(x)) pts.unshift(byId.get(x)?.rawLabel ?? byId.get(x)?.label ?? x); return `/${pts.join('/')}`; };
    for (const n of fig.nodes ?? []) domIdOf.set(pathOf(n.id), n.id);
  }
  for (const c of report.changes.elements) {
    const mark = DELTA_MARKS[c.status];
    const nodeId = domIdOf.get(c.id) ?? c.id;
    const range = groupRange(out, idSafe(`node-${nodeId}`));
    if (!range) continue;
    out = out.slice(0, range[0]) + restyle(out.slice(range[0], range[1]), c.status, mark) + out.slice(range[1]);
    marked.elements++;
    targets[`element:${c.id}`] = idSafe(`node-${nodeId}`);
    const g = nodeGeom.get(nodeId);
    if (g) {
      const pad = 4 * k;
      if (c.status !== 'removed') outline.push(`<rect x="${r2(g.x - pad)}" y="${r2(g.y - pad)}" width="${r2(g.w + 2 * pad)}" height="${r2(g.h + 2 * pad)}" rx="${r2(6 * k)}" fill="none" stroke="${mark.color}" stroke-width="${r2(2 * k)}"${c.status === 'changed' || c.status === 'moved' ? ` stroke-dasharray="${r2(6 * k)} ${r2(3 * k)}"` : ''}/>`);
      badges.push(badge(r2(g.x + g.w), r2(g.y), mark, k));
    }
  }

  // Edges in the union run, matched back by ends and occurrence order.
  const occurrences = new Map();
  const edgeIdByKey = new Map();
  for (const e of fig.edges ?? []) {
    const base = `${e.from}>${e.to}`;
    const n = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, n);
    edgeIdByKey.set(n === 1 ? base : `${base}#${n}`, e.id);
    if (e.id) edgeIdByKey.set(`#${e.id}`, e.id);
  }
  const edgeGeom = new Map((scene.edges ?? []).map((e) => [e.id, e]));
  const blockers = [...(scene.nodes ?? []), ...(scene.edges ?? []).map((e) => e.labelBox?.rect).filter(Boolean)];
  for (const c of report.changes.edges) {
    const mark = DELTA_MARKS[c.status];
    const eid = edgeIdByKey.get(c.key);
    const range = eid && groupRange(out, idSafe(`edge-${eid}`));
    if (!range) continue;
    out = out.slice(0, range[0]) + restyle(out.slice(range[0], range[1]), c.status, mark) + out.slice(range[1]);
    marked.edges++;
    targets[`edge:${c.key}`] = idSafe(`edge-${eid}`);
    const geo = edgeGeom.get(eid);
    const poly = geo?.poly;
    const lb = geo?.labelBox?.rect;
    const spot = lb && clearSpot(lb, 7.5 * k * 0.85, blockers);
    if (spot) {
      // Labelled: beside the label, on the first side that is clear of boxes and other labels.
      badges.push(badge(r2(spot[0]), r2(spot[1]), mark, k * 0.85));
    } else if (poly?.length >= 2) {
      // Badge at the middle of the route.
      let total = 0;
      const seg = [];
      for (let i = 1; i < poly.length; i++) { const d = Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]); seg.push(d); total += d; }
      let at = total * 0.5, i = 0;
      while (i < seg.length - 1 && at > seg[i]) at -= seg[i++];
      const t = seg[i] ? at / seg[i] : 0;
      const p = poly[i], q = poly[i + 1];
      badges.push(badge(r2(p[0] + (q[0] - p[0]) * t), r2(p[1] + (q[1] - p[1]) * t), mark, k * 0.85));
    }
  }

  const groupGeom = new Map((scene.groups ?? []).map((g) => [g.id, g]));
  for (const c of report.changes.groups) {
    const mark = DELTA_MARKS[c.status];
    const gid = c.panel && c.id === c.panel && groupGeom.has(`panel_${c.panel}`)
      ? `panel_${c.panel}` // a whole panel: its frame
      : (fig.groups ?? []).find((g) => g.id === c.id || g.label === c.id || g.label === c.label)?.id;
    const range = gid && groupRange(out, idSafe(`group-${gid}`));
    if (!range) continue;
    out = out.slice(0, range[0]) + restyle(out.slice(range[0], range[1]), c.status, mark) + out.slice(range[1]);
    marked.groups++;
    targets[`group:${c.id}`] = idSafe(`group-${gid}`);
    const g = groupGeom.get(gid);
    if (g) badges.push(badge(r2(g.x + 10 * k), r2(g.y), mark, k));
  }

  const layer = `<g id="fig-delta" class="fig-delta">${outline.join('')}${badges.join('')}</g>`;
  out = out.replace(/<\/svg>\s*$/, `${layer}</svg>`);
  return { svg: out, marked, targets };
}

// Plain-language list for the receipt and the page.
export function describeChanges(report) {
  const rows = [];
  const word = (s) => DELTA_MARKS[s]?.word ?? s;
  for (const c of report.changes.elements) {
    const detail = c.group ? `group ${c.group.before ?? 'none'} → ${c.group.after ?? 'none'}` : c.fields.filter((f) => f !== 'label' && f !== 'group').join(', ');
    let text = `${c.label ?? c.id} ${word(c.status)}`;
    if (c.before && c.status === 'changed') text = `${c.before} renamed to ${c.label}`;
    const where = c.panelLabel ? `[${c.panelLabel}] ` : c.panel ? `[${c.panel}] ` : '';
    rows.push({ type: 'element', id: c.id, status: c.status, text: `${where}${text}${detail ? ` (${detail})` : ''}` });
  }
  for (const c of report.changes.edges) {
    const lab = c.label ? ` “${c.label}”` : '';
    const detail = c.status === 'changed' ? c.fields.join(', ') : '';
    const where = c.panelLabel ? `[${c.panelLabel}] ` : c.panel ? `[${c.panel}] ` : '';
    const strip = (id) => (c.panel && String(id).startsWith(`${c.panel}_`) ? String(id).slice(c.panel.length + 1) : id);
    rows.push({ type: 'edge', id: c.key, status: c.status, text: c.from ? `${where}${strip(c.from)} → ${strip(c.to)}${lab} ${word(c.status)}${detail ? ` (${detail})` : ''}` : `${where}sequence item ${word(c.status)}` });
  }
  for (const c of report.changes.groups) {
    const isPanel = c.panel && c.id === c.panel;
    const where = !isPanel && (c.panelLabel || c.panel) ? `[${c.panelLabel ?? c.panel}] ` : '';
    rows.push({ type: 'group', id: c.id, status: c.status, text: `${where}${isPanel ? 'panel' : 'group'} ${c.label ?? c.id} ${word(c.status)}${c.fields.length ? ` (${c.fields.join(', ')})` : ''}` });
  }
  for (const f of report.summary.meta) rows.push({ type: 'meta', id: f, status: 'changed', text: `${f} changed` });
  return rows;
}
