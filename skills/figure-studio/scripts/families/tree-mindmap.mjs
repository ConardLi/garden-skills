// Diagram Family Plugins: `tree` (Top-down, Left-to-right, and Indented folder
// tree) AND `mindmap` (Balanced left-right, Radial, or Right-branching mindmap
// with smooth organic curves).
// Pure JS (Node + Browser).
import {
  ID_RE, structDiag, mapRoleToKind, scanForbiddenCoordinates,
  normalizeSourcesList, normalizeRepositoryField, normalizeViews,
} from '../core/schema.mjs';
import { maxOf, sum, snap } from '../lib/util.mjs';
import { measureNode, finishNode, edgeLabelBlock } from '../lib/measure.mjs';
import { layoutFig } from '../lib/layout.mjs';

// ==================== TREE ====================

export function normalizeTreeFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);

  const nodes = [];
  const nodeById = new Map();
  const parentEdges = [];

  for (const [i, n] of (Array.isArray(raw.nodes) ? raw.nodes : []).entries()) {
    const subject = `node:${n?.id ?? `#${i}`}`;
    if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !ID_RE.test(n.id)) {
      out.push(structDiag('struct/node-id', 'error', subject, 'Each tree node needs a valid "id".'));
      continue;
    }
    if (nodeById.has(n.id)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate node "${n.id}".`)); continue; }
    const role = n.role ?? n.kind ?? 'module';
    const label = typeof n.label === 'string' && n.label.trim() ? n.label.trim() : n.id;
    const note = typeof (n.note ?? n.sublabel) === 'string' ? (n.note ?? n.sublabel).trim() : null;
    if (n.parent) parentEdges.push({ from: String(n.parent), to: n.id });
    const nd = {
      id: n.id,
      index: nodes.length,
      schema: 2,
      kind: mapRoleToKind(role, 'module'),
      role: String(role),
      label,
      rawLabel: label,
      note,
      rawNote: note,
      brand: typeof n.brand === 'string' ? n.brand.trim() : null,
      glyph: n.glyph ?? null,
      focal: n.focal === true,
      sources: normalizeSourcesList(n.sources, subject, out),
      parent: null,
    };
    nodes.push(nd);
    nodeById.set(nd.id, nd);
  }
  if (!nodes.length) out.push(structDiag('struct/no-nodes', 'error', 'fig.nodes', 'A tree diagram needs at least one node.'));

  const edges = [];
  const rawEdges = Array.isArray(raw.edges) && raw.edges.length ? raw.edges : parentEdges;
  for (const [i, e] of rawEdges.entries()) {
    const spec = Array.isArray(e) ? { from: e[0], to: e[1], label: e[2] } : e;
    if (!spec || !nodeById.has(spec.from) || !nodeById.has(spec.to)) {
      out.push(structDiag('struct/dangling-edge', 'error', `edge:#${i}`, 'Tree edge references unknown node.'));
      continue;
    }
    const label = typeof spec.label === 'string' && spec.label.trim() ? spec.label.trim() : null;
    edges.push({ id: spec.id ?? `${spec.from}--${spec.to}`, index: edges.length, from: spec.from, to: spec.to, kind: 'flow', label, rawLabel: label });
  }

  const mode = ['down', 'right', 'indent'].includes(raw.mode ?? raw.layout ?? raw.flow) ? (raw.mode ?? raw.layout ?? raw.flow) : 'down';
  const validIds = new Set(nodeById.keys());
  return {
    fig: {
      schema: 2,
      kind: 'tree',
      pattern: 'tree',
      treeMode: mode,
      flow: mode === 'right' || mode === 'indent' ? 'right' : 'down',
      flowGiven: raw.mode !== undefined || raw.flow !== undefined,
      title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
      subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views ?? raw.meta?.views, validIds, out),
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      nodes,
      edges,
      groups: [],
      mainPath: [],
      notes: [],
      hints: { break: [], side: {}, align: [] },
      nodeById,
      groupById: new Map(),
    },
    diagnostics: out,
  };
}

export function layoutTreeFamily(fig, theme, variant) {
  if (fig.treeMode !== 'indent') {
    return layoutFig(fig, theme, { ...variant, flow: fig.treeMode === 'right' ? 'right' : (variant.flow ?? fig.flow) });
  }
  // Compact indented folder/repository tree!
  const m = theme.m;
  const measured = new Map(fig.nodes.map((n) => [n.id, measureNode(n, theme, 'right')]));
  const edgeLabels = new Map(fig.edges.filter((e) => e.label).map((e) => [e.id, edgeLabelBlock(theme, e.label)]));

  const childrenOf = new Map(fig.nodes.map((n) => [n.id, []]));
  const hasParent = new Set();
  const edgeByChild = new Map();
  for (const e of fig.edges) {
    childrenOf.get(e.from)?.push(e.to);
    hasParent.add(e.to);
    edgeByChild.set(e.to, e);
  }
  const roots = fig.nodes.map((n) => n.id).filter((id) => !hasParent.has(id));
  if (!roots.length && fig.nodes.length) roots.push(fig.nodes[0].id);

  const indentStep = Math.max(28 * theme.k, m.gap * 0.72);
  const rowGap = Math.max(10 * theme.k, m.rowGap * 0.42);
  const outNodes = new Map();
  const preRouted = new Map();
  const visited = new Set();
  let yCursor = 0;
  let maxRight = 0;

  function placeDfs(id, depth) {
    if (visited.has(id)) return;
    visited.add(id);
    const mn = measured.get(id);
    mn.x = snap(depth * indentStep, m.grid);
    mn.y = snap(yCursor, m.grid);
    outNodes.set(id, finishNode(mn, theme));
    maxRight = Math.max(maxRight, mn.x + mn.w);
    yCursor += mn.h + rowGap;

    const spineX = mn.x + Math.min(14 * theme.k, mn.w * 0.22);
    const spineStartY = mn.y + mn.h;
    for (const ch of childrenOf.get(id) || []) {
      placeDfs(ch, depth + 1);
      const cn = outNodes.get(ch);
      const e = edgeByChild.get(ch);
      if (cn && e) {
        const cy = cn.y + cn.h / 2;
        preRouted.set(e.id, {
          points: [[spineX, spineStartY], [spineX, cy], [cn.x, cy]],
          fromSide: 'S',
          toSide: 'W',
          geometry: 'orthogonal',
        });
      }
    }
  }

  for (const r of roots) placeDfs(r, 0);
  for (const n of fig.nodes) if (!visited.has(n.id)) placeDfs(n.id, 0);

  return {
    flow: 'right',
    bands: 1,
    nodes: outNodes,
    groups: [],
    texts: [],
    edgeLabels,
    preRouted,
    bus: new Map(fig.edges.map((e) => [e.id, `indent:${e.from}`])),
    box: { x: 0, y: 0, w: maxRight, h: Math.max(0, yCursor - rowGap) },
  };
}

// ==================== MINDMAP ====================

function flattenMindmapTree(node, parentId, nodes, edges, depth = 0, branchIdx = 0) {
  if (!node) return;
  const obj = typeof node === 'string' ? { id: `mm_${nodes.length + 1}`, label: node } : node;
  const id = obj.id ?? `mm_${nodes.length + 1}`;
  const branchRoles = ['module', 'store', 'data', 'actor', 'artifact', 'decision'];
  const themeKind = depth === 0 ? 'module' : branchRoles[branchIdx % branchRoles.length];
  nodes.push({
    id,
    index: nodes.length,
    schema: 2,
    depth,
    branchIdx,
    kind: themeKind,
    role: depth === 0 ? 'root' : `branch-${branchIdx + 1}`,
    shapeOverride: depth === 0 ? 'pill' : 'rect',
    label: (obj.label ?? obj.title ?? id).trim(),
    rawLabel: (obj.label ?? obj.title ?? id).trim(),
    note: typeof obj.note === 'string' ? obj.note.trim() : null,
    rawNote: typeof obj.note === 'string' ? obj.note.trim() : null,
    focal: depth === 0 || obj.focal === true,
    sources: [],
    parent: null,
  });
  if (parentId) {
    edges.push({ id: `${parentId}--${id}`, index: edges.length, from: parentId, to: id, kind: 'contains', label: null, rawLabel: null });
  }
  const kids = obj.children ?? obj.branches ?? [];
  kids.forEach((ch, idx) => flattenMindmapTree(ch, id, nodes, edges, depth + 1, depth === 0 ? idx : branchIdx));
}

export function normalizeMindmapFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository, out);
  const nodes = [];
  const edges = [];

  if (raw.root) {
    flattenMindmapTree(raw.root, null, nodes, edges, 0, 0);
  } else if (Array.isArray(raw.nodes) && raw.nodes.length) {
    const byId = new Map();
    for (const n of raw.nodes) {
      if (!n?.id) continue;
      byId.set(n.id, { ...n, children: [] });
    }
    let root = null;
    for (const n of byId.values()) {
      if (n.parent && byId.has(n.parent)) byId.get(n.parent).children.push(n);
      else if (!root) root = n;
    }
    for (const e of raw.edges || []) {
      const f = Array.isArray(e) ? e[0] : e.from, t = Array.isArray(e) ? e[1] : e.to;
      if (byId.has(f) && byId.has(t) && !byId.get(f).children.includes(byId.get(t))) byId.get(f).children.push(byId.get(t));
    }
    if (root) flattenMindmapTree(root, null, nodes, edges, 0, 0);
  }

  if (!nodes.length) out.push(structDiag('struct/no-nodes', 'error', 'fig.root', 'A mindmap needs a "root" object with "children" or a "nodes" list.'));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const layoutMode = ['balanced', 'right', 'radial'].includes(raw.layout ?? raw.mode) ? (raw.layout ?? raw.mode) : 'balanced';

  return {
    fig: {
      schema: 2,
      kind: 'mindmap',
      pattern: 'mindmap',
      mindmapMode: layoutMode,
      flow: 'right',
      flowGiven: true,
      title: raw.title ?? '',
      subtitle: raw.subtitle ?? '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views, new Set(nodeById.keys()), out),
      cards: raw.cards ?? [],
      nodes,
      edges,
      groups: [],
      mainPath: [],
      notes: [],
      hints: { break: [], side: {}, align: [] },
      nodeById,
      groupById: new Map(),
    },
    diagnostics: out,
  };
}

export function layoutMindmapFamily(fig, theme, variant = {}) {
  const m = theme.m;
  const mode = variant.mindmapMode ?? fig.mindmapMode;
  const measured = new Map(fig.nodes.map((n) => [n.id, measureNode(n, theme, 'right')]));
  const kids = new Map(fig.nodes.map((n) => [n.id, []]));
  for (const e of fig.edges) kids.get(e.from)?.push(e.to);
  const rootId = fig.nodes[0].id;
  const topKids = kids.get(rootId) || [];

  // The solver's tighter passes shrink these too (normal density keeps them as they were).
  const squeeze = { tight: 0.85, compact: 0.72 }[theme.density] ?? 1;
  const sibGap = Math.max(14 * theme.k, m.rowGap * 0.62) * squeeze;
  const levelGap = Math.max(48 * theme.k, m.gap * 1.25) * squeeze;

  const subtreeH = new Map();
  const calcH = (id) => {
    const ch = kids.get(id) || [];
    ch.forEach(calcH);
    const ownH = measured.get(id).h;
    const childrenH = ch.length ? sum(ch, (c) => subtreeH.get(c)) + (ch.length - 1) * sibGap : 0;
    subtreeH.set(id, Math.max(ownH, childrenH));
  };
  calcH(rootId);

  // Split top-level branches right vs left in `balanced` / `radial` mode
  const rightKids = [];
  const leftKids = [];
  if (mode === 'right' || topKids.length <= 1) {
    rightKids.push(...topKids);
  } else {
    let rSum = 0, lSum = 0;
    for (const cid of topKids) {
      if (rSum <= lSum) { rightKids.push(cid); rSum += subtreeH.get(cid); }
      else { leftKids.push(cid); lSum += subtreeH.get(cid); }
    }
  }

  const relCoords = new Map(); // relative to root center (0, 0)
  const rootBox = measured.get(rootId);
  relCoords.set(rootId, { x: -rootBox.w / 2, y: -rootBox.h / 2 });

  const placeSubtree = (id, dirSign, anchorEdgeX, centerY) => {
    const box = measured.get(id);
    const x = dirSign > 0 ? anchorEdgeX : anchorEdgeX - box.w;
    const y = centerY - box.h / 2;
    relCoords.set(id, { x, y });
    const ch = kids.get(id) || [];
    if (!ch.length) return;
    const totalCH = sum(ch, (c) => subtreeH.get(c)) + (ch.length - 1) * sibGap;
    let cy = centerY - totalCH / 2;
    const nextEdgeX = dirSign > 0 ? x + box.w + levelGap : x - levelGap;
    for (const c of ch) {
      const sh = subtreeH.get(c);
      placeSubtree(c, dirSign, nextEdgeX, cy + sh / 2);
      cy += sh + sibGap;
    }
  };

  if (rightKids.length) {
    const totalRH = sum(rightKids, (c) => subtreeH.get(c)) + (rightKids.length - 1) * (sibGap * 1.35);
    let cy = -totalRH / 2;
    for (const c of rightKids) {
      const sh = subtreeH.get(c);
      placeSubtree(c, 1, rootBox.w / 2 + levelGap * 1.1, cy + sh / 2);
      cy += sh + sibGap * 1.35;
    }
  }
  if (leftKids.length) {
    const totalLH = sum(leftKids, (c) => subtreeH.get(c)) + (leftKids.length - 1) * (sibGap * 1.35);
    let cy = -totalLH / 2;
    for (const c of leftKids) {
      const sh = subtreeH.get(c);
      placeSubtree(c, -1, -rootBox.w / 2 - levelGap * 1.1, cy + sh / 2);
      cy += sh + sibGap * 1.35;
    }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [id, p] of relCoords) {
    const b = measured.get(id);
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + b.w); maxY = Math.max(maxY, p.y + b.h);
  }

  const outNodes = new Map();
  for (const [id, p] of relCoords) {
    const mn = measured.get(id);
    mn.x = snap(p.x - minX, m.grid);
    mn.y = snap(p.y - minY, m.grid);
    outNodes.set(id, finishNode(mn, theme));
  }

  // Smooth organic cubic Bézier branch connectors
  const preRouted = new Map();
  for (const e of fig.edges) {
    const a = outNodes.get(e.from), b = outNodes.get(e.to);
    if (!a || !b) continue;
    const goRight = b.x + b.w / 2 >= a.x + a.w / 2;
    const sx = goRight ? a.x + a.w : a.x;
    const sy = a.y + a.h / 2;
    const tx = goRight ? b.x : b.x + b.w;
    const ty = b.y + b.h / 2;
    const midX = (sx + tx) / 2;
    preRouted.set(e.id, {
      points: [[sx, sy], [midX, sy], [midX, ty], [tx, ty]],
      fromSide: goRight ? 'E' : 'W',
      toSide: goRight ? 'W' : 'E',
      geometry: 'curved',
    });
  }

  return {
    flow: 'right',
    bands: 1,
    nodes: outNodes,
    groups: [],
    texts: [],
    edgeLabels: new Map(),
    preRouted,
    // Children on one side of their parent share its trunk by design: one bus per parent and side.
    bus: new Map(fig.edges.map((e) => {
      const a = outNodes.get(e.from), b = outNodes.get(e.to);
      const side = a && b && b.x + b.w / 2 < a.x + a.w / 2 ? 'L' : 'R';
      return [e.id, `mm:${e.from}:${side}`];
    })),
    box: { x: 0, y: 0, w: maxX - minX, h: maxY - minY },
  };
}
