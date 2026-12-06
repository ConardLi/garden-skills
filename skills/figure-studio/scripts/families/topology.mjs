// Diagram Family Plugins: `architecture`, `pipeline`, `layers`, `cycle`, `compare`, and `c4`.
// Pure JS (Node + Browser).
import {
  ID_RE, structDiag, mapRoleToKind, scanForbiddenCoordinates,
  normalizeSourcesList, normalizeRepositoryField, normalizeViews,
} from '../core/schema.mjs';
import { KINDS, STATES } from '../lib/style.mjs';
import { GLYPHS, leavesOf } from '../lib/ir.mjs';
import { layoutCompoundTopology } from '../layout/compound-grid.mjs';
import { layoutFig } from '../lib/layout.mjs';

const BOUNDARY_TYPES = new Set([
  'region', 'vpc', 'private-subnet', 'public-subnet', 'subnet',
  'security-group', 'cluster', 'namespace', 'trust-zone', 'account', 'zone', 'group',
]);

const EDGE_KINDS_V2 = new Set(['flow', 'emphasis', 'async', 'security', 'skip', 'feedback', 'return', 'contains']);

function parseEdgeSpec(e, i, validIds, out, { allowSelfLoop = false } = {}) {
  let spec;
  if (Array.isArray(e)) spec = { from: e[0], to: e[1], label: e[2] };
  else if (e && typeof e === 'object') spec = e;
  else {
    out.push(structDiag('struct/edge-shape', 'error', `edge:#${i}`, 'An edge must be [from, to, label?] or an object { from, to, label?, kind? }.'));
    return null;
  }
  const from = String(spec.from ?? ''), to = String(spec.to ?? '');
  const subject = `edge:${from}->${to}`;
  const missing = [from, to].filter((id) => !id || !validIds.has(id));
  if (missing.length) {
    out.push(structDiag('struct/dangling-edge', 'error', subject, `Edge references unknown id(s): ${missing.join(', ')}.`, {
      evidence: { missing, index: i },
      fixes: [{ op: 'remove-edge', target: subject }, { op: 'add-node', id: missing[0] }],
    }));
    return null;
  }
  if (!allowSelfLoop && from === to) {
    out.push(structDiag('struct/self-loop', 'error', subject, 'Self-loop is not supported on this topology; use kind "sequence" or "lifecycle" for self-transitions.', {
      fixes: [{ op: 'remove-edge', target: subject }],
    }));
    return null;
  }
  const rawKind = spec.kind ?? spec.variant ?? 'flow';
  const mappedKind = rawKind === 'default' ? 'flow' : rawKind === 'dashed' ? 'async' : rawKind;
  const kind = EDGE_KINDS_V2.has(mappedKind) ? mappedKind : 'flow';
  if (!EDGE_KINDS_V2.has(mappedKind)) {
    out.push(structDiag('struct/edge-kind', 'warn', subject, `Unknown edge kind "${rawKind}", defaulting to "flow".`));
  }
  const label = typeof spec.label === 'string' && spec.label.trim() ? spec.label.trim() : null;
  return {
    id: typeof spec.id === 'string' && ID_RE.test(spec.id) ? spec.id : `${from}--${to}-${i}`,
    index: i,
    from,
    to,
    kind,
    label,
    rawLabel: label,
    classification: typeof spec.classification === 'string' ? spec.classification.trim() : null,
  };
}

export function normalizeTopologyFamily(raw, kind) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);
  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : Array.isArray(raw.components) ? raw.components : [];
  if (!rawNodes.length) {
    out.push(structDiag('struct/no-nodes', 'error', 'fig.nodes', `A "${kind}" diagram requires at least one node.`));
  }

  const nodes = [];
  const nodeById = new Map();
  for (const [i, n] of rawNodes.entries()) {
    const subject = `node:${n?.id ?? `#${i}`}`;
    if (!n || typeof n !== 'object') { out.push(structDiag('struct/node-shape', 'error', subject, 'Each node must be an object.')); continue; }
    if (typeof n.id !== 'string' || !ID_RE.test(n.id)) { out.push(structDiag('struct/node-id', 'error', subject, 'Invalid node id.')); continue; }
    if (nodeById.has(n.id)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate node id "${n.id}".`)); continue; }
    const role = n.role ?? n.type ?? n.kind ?? 'module';
    const themeKind = KINDS.includes(n.kind) ? n.kind : mapRoleToKind(role, 'module', { legacy: raw.semantics === 1 });
    const label = typeof n.label === 'string' ? n.label.trim() : '';
    const note = typeof (n.note ?? n.sublabel) === 'string' && (n.note ?? n.sublabel).trim() ? (n.note ?? n.sublabel).trim() : null;
    if (!label && themeKind !== 'operator') out.push(structDiag('struct/empty-label', 'error', subject, 'Every node needs a non-empty "label".'));
    const sources = normalizeSourcesList(n.sources, subject, out);
    const cell = Array.isArray(n.cell) && n.cell.length === 2 ? [Number(n.cell[0]), Number(n.cell[1])]
      : (Number.isInteger(n.row) && Number.isInteger(n.col) ? [n.row + 1, n.col + 1] : null);

    const node = {
      id: n.id,
      index: nodes.length,
      schema: 2,
      kind: themeKind,
      role: String(role),
      label: label || n.id,
      rawLabel: label || n.id,
      note,
      rawNote: note,
      tag: typeof n.tag === 'string' && n.tag.trim() ? n.tag.trim() : null,
      brand: typeof n.brand === 'string' && n.brand.trim() ? n.brand.trim() : null,
      glyph: GLYPHS.includes(n.glyph) ? n.glyph : null,
      state: STATES.includes(n.state) ? n.state : null,
      focal: n.focal === true,
      cell,
      stage: Number.isInteger(n.stage) ? n.stage : undefined,
      sources,
      metrics: n.metrics && typeof n.metrics === 'object' ? n.metrics : null,
      assumed: n.assumed === true,
      ...(typeof n.near === 'string' && n.near.trim() ? { near: n.near.trim() } : {}),
      ...(typeof n.side === 'string' && n.side.trim() ? { side: n.side.trim().toLowerCase() } : {}),
      iconable: kind === 'architecture' || kind === 'pipeline',
      parent: null,
    };
    nodes.push(node);
    nodeById.set(node.id, node);
  }

  // Boundaries & Groups
  // A boundary without an explicit member list collects the elements (and
  // boundaries) that name it as their `parent` / `boundary`.
  const rawElements = [...(Array.isArray(raw.nodes) ? raw.nodes : []), ...(Array.isArray(raw.components) ? raw.components : [])];
  const claimedBy = (gid, list) => list.filter((x) => x && typeof x === 'object' && x.id && (x.parent === gid || x.boundary === gid)).map((x) => x.id);
  const rawBoundaries = Array.isArray(raw.boundaries) ? raw.boundaries : [];
  const rawGroups = [
    ...rawBoundaries.map((b, idx) => {
      const id = b.id ?? `boundary_${idx + 1}`;
      return { ...b, id, members: b.members ?? b.wraps ?? [...claimedBy(id, rawElements), ...claimedBy(id, rawBoundaries)], _isBoundary: true };
    }),
    ...(Array.isArray(raw.groups) ? raw.groups : []),
  ];
  const groups = [];
  const groupById = new Map();
  for (const [i, g] of rawGroups.entries()) {
    const gid = typeof g?.id === 'string' && ID_RE.test(g.id) ? g.id : `group_${i + 1}`;
    const subject = `boundary:${gid}`;
    if (!g || typeof g !== 'object') continue;
    if (nodeById.has(gid) || groupById.has(gid)) {
      out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate id "${gid}".`));
      continue;
    }
    const bType = g.type ?? (g._isBoundary ? (g.kind ?? 'group') : null);
    if (bType && !BOUNDARY_TYPES.has(bType)) {
      out.push(structDiag('struct/boundary-type', 'warn', subject, `Unrecognized boundary type "${bType}"; treating as generic boundary.`));
    }
    const members = Array.isArray(g.members) ? [...g.members] : [];
    if (!members.length) {
      out.push(structDiag('struct/empty-group', 'error', subject, `Boundary/group "${gid}" must list at least one member.`));
    }
    const group = {
      id: gid,
      index: groups.length,
      label: typeof g.label === 'string' ? g.label.trim() : '',
      boundaryType: bType || null,
      collapsible: g.collapsible === true,
      variant: g.variant || null,
      ...(g.assumed === true ? { assumed: true } : {}),
      ...(typeof g.near === 'string' && g.near.trim() ? { near: g.near.trim() } : {}),
      ...(typeof g.side === 'string' && g.side.trim() ? { side: g.side.trim().toLowerCase() } : {}),
      members,
      arrange: ['row', 'column', 'grid'].includes(g.arrange) ? g.arrange : null,
      cols: Number.isInteger(g.cols) && g.cols > 0 ? g.cols : null,
      flow: ['right', 'down'].includes(g.flow) ? g.flow : null,
      parent: null,
    };
    groups.push(group);
    groupById.set(gid, group);
  }

  // Resolve containment tree (top-down `members` nesting, or flat overlapping `wraps` lists as imported files often have)
  // If boundary A wraps [x, y, z] and boundary B wraps [x, y], automatically infer B.parent = A and A.members = [B, z]!
  const validMember = (m) => nodeById.has(m) || groupById.has(m);
  for (const g of groups) {
    g.members = g.members.filter((m) => {
      if (!validMember(m)) {
        out.push(structDiag('struct/unknown-member', 'error', `boundary:${g.id}`, `Unknown member "${m}" in "${g.id}".`));
        return false;
      }
      return m !== g.id;
    });
  }
  // Auto-nest subset boundaries when authored as flat leaf lists
  const leafSetOf = (g) => {
    const s = new Set();
    const visit = (id, seen = new Set()) => {
      if (seen.has(id)) return;
      seen.add(id);
      if (nodeById.has(id)) s.add(id);
      else if (groupById.has(id)) for (const ch of groupById.get(id).members) visit(ch, seen);
    };
    for (const m of g.members) visit(m);
    return s;
  };
  const leafSets = new Map(groups.map((g) => [g.id, leafSetOf(g)]));
  for (const inner of groups) {
    const sIn = leafSets.get(inner.id);
    if (!sIn.size) continue;
    let bestOuter = null;
    for (const outer of groups) {
      if (outer.id === inner.id) continue;
      const sOut = leafSets.get(outer.id);
      // An identical member list nests the later boundary inside the earlier one
      // (a security group listed inside its region is often written this way).
      const order = (g) => groups.indexOf(g);
      const encloses = sOut.size > sIn.size || (sOut.size === sIn.size && order(outer) < order(inner));
      if (encloses && [...sIn].every((x) => sOut.has(x))) {
        const bs = bestOuter && leafSets.get(bestOuter.id).size;
        if (!bestOuter || bs > sOut.size || (bs === sOut.size && order(outer) > order(bestOuter))) bestOuter = outer;
      }
    }
    if (bestOuter) {
      inner.parent = bestOuter.id;
      bestOuter.members = [
        ...bestOuter.members.filter((m) => !sIn.has(m) && m !== inner.id),
        inner.id,
      ];
    }
  }

  const parentOf = new Map();
  for (const g of groups) {
    g.members = g.members.filter((m) => {
      if (parentOf.has(m) && parentOf.get(m) !== g.id) {
        out.push(structDiag('struct/multi-group', 'error', `element:${m}`, `"${m}" belongs to two overlapping non-nested boundaries ("${parentOf.get(m)}" and "${g.id}").`, {
          fixes: [{ op: 'remove-member', target: g.id, member: m }],
        }));
        return false;
      }
      parentOf.set(m, g.id);
      return true;
    });
  }
  for (const g of groups) g.parent = parentOf.get(g.id) ?? null;
  for (const n of nodes) n.parent = parentOf.get(n.id) ?? null;

  // Deployment ownership compliance gate (optional profile)
  if (raw.profile === 'deployment-ownership' && kind === 'architecture') {
    for (const n of nodes) {
      if (['store', 'database', 'backend', 'service', 'worker'].includes(n.role.toLowerCase()) && !n.parent) {
        out.push(structDiag('arch/deployment-ownership', 'error', `node:${n.id}`, `Stateful/compute component "${n.id}" has no enclosing deployment boundary under profile "deployment-ownership".`, {
          fixes: [{ op: 'add-boundary', member: n.id }],
        }));
      }
    }
  }

  const validIds = new Set([...nodeById.keys(), ...groupById.keys()]);
  const rawEdges = Array.isArray(raw.edges) ? raw.edges : Array.isArray(raw.connections) ? raw.connections : [];
  const edges = [];
  for (const [i, e] of rawEdges.entries()) {
    const parsed = parseEdgeSpec(e, i, validIds, out);
    if (parsed) { parsed.index = edges.length; edges.push(parsed); }
  }

  const mainPath = Array.isArray(raw.mainPath) ? raw.mainPath.filter((id) => nodeById.has(id)) : [];
  const tiers = kind === 'architecture' ? normalizeTiers(raw.tiers, { nodes, groups, edges, nodeById, groupById, out }) : null;
  const notes = [];
  for (const [i, nt] of (Array.isArray(raw.notes) ? raw.notes : []).entries()) {
    if (nt && typeof nt.text === 'string' && validIds.has(nt.at)) {
      notes.push({ id: `note-${i}`, at: nt.at, text: nt.text.trim(), kind: nt.kind === 'tag' ? 'tag' : 'callout' });
    }
  }

  const defaultFlow = kind === 'layers' ? 'down' : 'right';
  const flow = ['right', 'down'].includes(raw.flow) ? raw.flow : defaultFlow;
  const views = normalizeViews(raw.views ?? raw.meta?.views, validIds, out);
  const cards = Array.isArray(raw.cards) ? raw.cards : [];
  const rows = Array.isArray(raw.rows) ? raw.rows.map((r) => String(r)) : null;

  const patternMap = { architecture: 'pipeline', pipeline: 'pipeline', layers: 'layers', cycle: 'cycle', compare: 'compare' };
  const fig = {
    schema: 2,
    kind,
    pattern: patternMap[kind] ?? 'pipeline',
    flow,
    flowGiven: raw.flow !== undefined,
    title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
    subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
    caption: typeof raw.caption === 'string' ? raw.caption.trim() : '',
    lang: raw.lang ?? raw.meta?.locale ?? null,
    profile: raw.profile ?? null,
    repository,
    views,
    cards,
    nodes,
    edges,
    groups,
    mainPath,
    notes,
    hints: { break: [], side: {}, align: [] },
    rows,
    tiers,
    legend: raw.legend === true,
    nodeById,
    groupById,
  };
  // Parse declarative hints (`break`, `side`) if present
  if (raw.break) {
    const bs = Array.isArray(raw.break) ? raw.break : [raw.break];
    for (const b of bs) { const m = /^after:(.+)$/.exec(String(b)); if (m && validIds.has(m[1])) fig.hints.break.push(m[1]); }
  }
  if (raw.side && typeof raw.side === 'object') {
    for (const [id, v] of Object.entries(raw.side)) {
      const m = /^(above|below|left|right):(.+)$/.exec(String(v));
      if (validIds.has(id) && m && validIds.has(m[2])) fig.hints.side[id] = { where: m[1], of: m[2] };
    }
  }
  return { fig, diagnostics: out };
}

// `tiers`: the layers a layered architecture is described in ("线上服务层、
// 管控层、计算层"), top to bottom, each a list of top-level boundaries or
// components read left to right. Only top-level elements can form a tier; a
// top-level element left out joins the tier it has most connections to.
function normalizeTiers(rawTiers, { nodes, groups, edges, nodeById, groupById, out }) {
  if (!Array.isArray(rawTiers) || !rawTiers.length) return null;
  const top = new Set([...nodes.filter((n) => !n.parent).map((n) => n.id), ...groups.filter((g) => !g.parent).map((g) => g.id)]);
  const seen = new Set();
  const tiers = [];
  for (const [i, t] of rawTiers.entries()) {
    const list = Array.isArray(t) ? t : Array.isArray(t?.members) ? t.members : [];
    const members = [];
    for (const id of list) {
      const subject = `tier:${i + 1}`;
      if (!nodeById.has(id) && !groupById.has(id)) { out.push(structDiag('struct/unknown-member', 'error', subject, `Unknown member "${id}" in tier ${i + 1}.`)); continue; }
      if (!top.has(id)) {
        const p = (nodeById.get(id) ?? groupById.get(id)).parent;
        out.push(structDiag('arch/tier-member', 'error', subject, `"${id}" sits inside "${p}"; only top-level boundaries and components form tiers.`, { fixes: [{ op: 'replace-member', target: subject, member: id, with: p }] }));
        continue;
      }
      if (seen.has(id)) { out.push(structDiag('struct/multi-group', 'error', subject, `"${id}" is listed in two tiers.`, { fixes: [{ op: 'remove-member', target: subject, member: id }] })); continue; }
      seen.add(id);
      members.push(id);
    }
    if (members.length) tiers.push({ index: tiers.length, label: typeof t?.label === 'string' ? t.label : null, members });
  }
  if (!tiers.length) return null;
  // Everything top-level that the author left out goes where its edges go.
  const topOf = (id) => { let cur = id; for (let p = (nodeById.get(cur) ?? groupById.get(cur))?.parent; p; p = groupById.get(p)?.parent) cur = p; return cur; };
  const tierOf = new Map(tiers.flatMap((t) => t.members.map((m) => [m, t.index])));
  for (const id of top) {
    if (seen.has(id)) continue;
    const votes = new Array(tiers.length).fill(0);
    for (const e of edges) {
      const a = topOf(e.from), b = topOf(e.to);
      if (a === id && tierOf.has(b)) votes[tierOf.get(b)]++;
      if (b === id && tierOf.has(a)) votes[tierOf.get(a)]++;
    }
    const best = votes.indexOf(Math.max(...votes));
    tiers[Math.max(0, best)].members.push(id);
  }
  return tiers;
}

export function layoutTopologyFamily(fig, theme, variant) {
  if (fig.kind === 'architecture' || (fig.kind === 'pipeline' && (fig.nodes.length > 10 || fig.groups.some((g) => g.parent)))) {
    return layoutCompoundTopology(fig, theme, { flow: variant.flow ?? fig.flow, gridAll: variant.gridAll === true, weighted: variant.weighted === true, tie: variant.tie ?? 'authored', tierOrder: variant.tierOrder ?? 'authored', screen: !!variant.screen, wrap: variant.wrap ?? 1, wrapMode: variant.wrapMode ?? 's' });
  }
  return layoutFig(fig, theme, variant);
}

// ---------- C4 Architecture Family (`context` -> `container` -> `component` with drilldown) ----------
export function normalizeC4Family(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository, out);
  const nodes = [];
  const groups = [];
  const subfigures = {};
  const nodeById = new Map();
  const groupById = new Map();

  const addNode = (item, role, stereoTag) => {
    if (!item || !item.id || nodeById.has(item.id)) return;
    const tech = item.technology ? ` (${item.technology})` : '';
    const tag = `[${stereoTag}${tech}]`;
    const note = item.description ?? item.note ?? null;
    const nd = {
      id: item.id,
      index: nodes.length,
      schema: 2,
      kind: mapRoleToKind(role, 'module'),
      role,
      label: item.label || item.name || item.id,
      rawLabel: item.label || item.name || item.id,
      // The stereotype travels as `tag` (drawn after the note, a chip in the reader); keep it out of `note` so it shows once.
      note,
      rawNote: note,
      tag,
      brand: item.brand ?? null,
      focal: item.focal === true,
      sources: normalizeSourcesList(item.sources, `c4:${item.id}`, out),
      drilldown: null,
      assumed: item.assumed === true,
      iconable: true,
      parent: null,
    };
    if (Array.isArray(item.components) && item.components.length) {
      nd.drilldown = item.id;
      subfigures[item.id] = {
        schema: 2,
        kind: 'architecture',
        title: `${nd.label} — Component View`,
        subtitle: item.description || `Internal components of ${nd.label}`,
        repository: raw.repository,
        nodes: item.components.map((cp) => ({
          id: cp.id,
          role: cp.role || 'backend',
          label: cp.label || cp.name || cp.id,
          note: cp.technology ? `[Component: ${cp.technology}]${cp.description ? ' · ' + cp.description : ''}` : (cp.description || '[Component]'),
          brand: cp.brand,
          sources: cp.sources,
        })),
        edges: Array.isArray(item.edges) ? item.edges : [],
      };
    }
    nodes.push(nd);
    nodeById.set(nd.id, nd);
    return nd;
  };

  for (const p of raw.persons || []) addNode(p, 'actor', 'Person');
  for (const s of raw.systems || []) {
    if (Array.isArray(s.containers) && s.containers.length) {
      const mIds = [];
      for (const ct of s.containers) {
        const cn = addNode(ct, ct.role || (ct.database ? 'store' : 'container'), 'Container');
        if (cn) { cn.parent = s.id; mIds.push(cn.id); }
      }
      const grp = {
        id: s.id, index: groups.length, label: `${s.label || s.id} [System Boundary]`,
        boundaryType: 'system', collapsible: true, members: mIds, parent: null,
      };
      groups.push(grp);
      groupById.set(grp.id, grp);
    } else {
      addNode(s, s.external ? 'external' : 'system', s.external ? 'External System' : 'Software System');
    }
  }
  for (const ct of raw.containers || []) addNode(ct, ct.role || 'container', 'Container');
  for (const n of raw.nodes || []) addNode(n, n.role || 'component', n.c4Type || 'Container');

  if (!nodes.length) out.push(structDiag('struct/no-nodes', 'error', 'fig', 'A C4 diagram needs persons, systems, or containers.'));

  const validIds = new Set([...nodeById.keys(), ...groupById.keys()]);
  const edges = [];
  for (const [i, e] of (raw.edges ?? raw.relationships ?? []).entries()) {
    const parsed = parseEdgeSpec(e, i, validIds, out);
    if (parsed) { parsed.index = edges.length; edges.push(parsed); }
  }
  const views = normalizeViews(raw.views, validIds, out);

  return {
    fig: {
      schema: 2,
      kind: 'c4',
      pattern: 'pipeline',
      flow: raw.flow === 'down' ? 'down' : 'right',
      flowGiven: raw.flow !== undefined,
      title: raw.title ?? '',
      subtitle: raw.subtitle ?? '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views,
      cards: raw.cards ?? [],
      subfigures,
      nodes,
      edges,
      groups,
      mainPath: Array.isArray(raw.mainPath) ? raw.mainPath.filter((id) => nodeById.has(id)) : [],
      notes: [],
      hints: { break: [], side: {}, align: [] },
      nodeById,
      groupById,
    },
    diagnostics: out,
  };
}
