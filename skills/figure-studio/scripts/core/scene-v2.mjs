// Unified Scene v2 Graph Protocol.
// Bridges all 18+ diagram families onto 8 canonical geometric & interactive
// primitive collections while keeping 100% backward compatibility with Scene v1
// (`nodes`, `groups`, `edges`, `notes`, `texts`) so every style pack, pen,
// accessibility gate and Office exporter works across every diagram family!
// Pure JS (Node + Browser).
import { round } from '../lib/util.mjs';

export const SCENE_V2_VERSION = 2;

// Build zero-hallucination directed topology graph from authored elements & edges.
export function buildSceneGraph(scene, fig) {
  const nodeMeta = new Map();
  const register = (id, label, role, kind, extra = {}) => {
    if (!id || nodeMeta.has(id)) return;
    nodeMeta.set(id, {
      id,
      label: label || id,
      role: role || kind || 'module',
      kind: kind || role || 'module',
      note: extra.note || null,
      tag: extra.tag || null,
      brand: extra.brand || null,
      state: extra.state || null,
      focal: !!extra.focal,
      parent: extra.parent || null,
      sources: extra.sources || [],
      metrics: extra.metrics || null,
      columns: extra.columns || null,
      members: extra.members || null,
      drilldown: extra.drilldown || null,
      spanInfo: extra.spanInfo || null,
    });
  };

  for (const n of scene.nodes || []) {
    const srcNode = fig?.nodeById?.get(n.id) || {};
    register(n.id, srcNode.rawLabel ?? srcNode.label ?? n.rawLabel ?? n.id, srcNode.role ?? n.role ?? n.kind, n.kind, {
      note: srcNode.rawNote ?? srcNode.note ?? n.rawNote ?? null,
      tag: srcNode.tag ?? n.tag ?? null,
      brand: srcNode.brand ?? n.brand ?? null,
      state: n.state,
      focal: n.focal,
      parent: srcNode.parent ?? n.parent ?? null,
      sources: srcNode.sources ?? n.sources ?? [],
      metrics: srcNode.metrics ?? n.metrics ?? null,
      columns: n.compartment?.rows ?? srcNode.columns ?? null,
      members: n.compartment?.sections ?? null,
      drilldown: srcNode.drilldown ?? n.drilldown ?? null,
      spanInfo: n.spanInfo ?? null,
    });
  }
  for (const l of scene.lifelines || []) {
    register(l.id, l.rawLabel || l.id, l.role || 'backend', l.kind || 'module', {
      note: l.rawNote || null,
      brand: l.brand || null,
      sources: l.sources || [],
    });
  }
  for (const s of scene.spanBars || []) {
    register(s.id, s.name || s.id, s.service || 'span', 'module', {
      note: s.detail || `${s.duration}${s.unit || 'ms'}`,
      state: s.error ? 'error' : s.critical ? 'active' : null,
      focal: !!s.critical,
      sources: s.sources || [],
      spanInfo: { start: s.start, duration: s.duration, end: s.end, unit: s.unit || 'ms', critical: !!s.critical, service: s.service || null },
    });
  }

  const adj = {};
  const rev = {};
  for (const id of nodeMeta.keys()) { adj[id] = []; rev[id] = []; }

  const edges = [];
  for (const e of scene.edges || []) {
    edges.push({
      id: e.id,
      from: e.from,
      to: e.to,
      kind: e.kind || 'flow',
      label: e.rawLabel ?? e.label ?? null,
      classification: e.classification || null,
    });
    if (adj[e.from] && nodeMeta.has(e.to)) {
      adj[e.from].push({ to: e.to, edgeId: e.id, kind: e.kind || 'flow', label: e.rawLabel ?? e.label ?? null });
    }
    if (rev[e.to] && nodeMeta.has(e.from)) {
      rev[e.to].push({ from: e.from, edgeId: e.id, kind: e.kind || 'flow', label: e.rawLabel ?? e.label ?? null });
    }
  }
  // For waterfall parent -> child causal tree, expose parent-child links if no explicit edges exist
  if ((scene.spanBars || []).length && !edges.length) {
    for (const s of scene.spanBars) {
      if (s.parent && adj[s.parent] && rev[s.id]) {
        const eid = `${s.parent}--${s.id}`;
        edges.push({ id: eid, from: s.parent, to: s.id, kind: 'flow', label: `${s.duration}${s.unit || 'ms'}` });
        adj[s.parent].push({ to: s.id, edgeId: eid, kind: 'flow', label: `${s.duration}${s.unit || 'ms'}` });
        rev[s.id].push({ from: s.parent, edgeId: eid, kind: 'flow', label: `${s.duration}${s.unit || 'ms'}` });
      }
    }
  }

  const collapsibleGroups = (scene.groups || [])
    .filter((g) => g.collapsible)
    .map((g) => ({ id: g.id, label: g.label || g.id, members: g.memberIds || [] }));

  return {
    nodes: [...nodeMeta.values()],
    edges,
    adj,
    rev,
    views: fig?.views || scene.views || [],
    cards: fig?.cards || scene.cards || [],
    collapsibleGroups,
    repository: fig?.repository || scene.repository || null,
  };
}

// Compute exact directed reachability (upstream or downstream) without hallucination.
export function computeReachability(graph, startId, direction = 'downstream') {
  const table = direction === 'upstream' ? graph.rev : graph.adj;
  if (!table || !table[startId]) return { root: startId, direction, nodes: [], edges: [], maxHops: 0, hopsById: {} };
  const visited = new Map([[startId, 0]]);
  const touchedEdges = new Set();
  const queue = [startId];
  let maxHops = 0;
  while (queue.length) {
    const cur = queue.shift();
    const d = visited.get(cur);
    for (const step of table[cur] || []) {
      const next = direction === 'upstream' ? step.from : step.to;
      touchedEdges.add(step.edgeId);
      if (!visited.has(next)) {
        visited.set(next, d + 1);
        if (d + 1 > maxHops) maxHops = d + 1;
        queue.push(next);
      }
    }
  }
  return {
    root: startId,
    direction,
    nodes: [...visited.keys()],
    edges: [...touchedEdges],
    maxHops,
    hopsById: Object.fromEntries(visited),
  };
}

// Shortest directed path between `fromId` and `toId` on declared edges.
export function findDirectedRoute(graph, fromId, toId) {
  if (!graph?.adj?.[fromId] || !graph?.adj?.[toId]) return null;
  if (fromId === toId) return { nodes: [fromId], edges: [] };
  const prev = new Map([[fromId, null]]);
  const queue = [fromId];
  while (queue.length) {
    const u = queue.shift();
    if (u === toId) break;
    for (const step of graph.adj[u] || []) {
      if (!prev.has(step.to)) {
        prev.set(step.to, { from: u, edgeId: step.edgeId });
        queue.push(step.to);
      }
    }
  }
  if (!prev.has(toId)) return null;
  const nodes = [];
  const edges = [];
  for (let cur = toId; cur !== null;) {
    nodes.unshift(cur);
    const p = prev.get(cur);
    if (!p) break;
    edges.unshift(p.edgeId);
    cur = p.from;
  }
  return { nodes, edges };
}

export function serializeSceneV2(scene, extra = {}) {
  const r = (v) => round(v, 2);
  const pts = (list) => (list || []).map((p) => [r(p[0]), r(p[1])]);
  const text = (b) => (b ? { role: b.role, size: r(b.size), lines: b.lines.map((l) => ({ text: l.text, x: r(l.x ?? 0), y: r(l.y ?? 0), width: r(l.width) })) } : null);
  const rect = (o) => ({ x: r(o.x), y: r(o.y), w: r(o.w), h: r(o.h) });
  const schemaVersion = scene.schemaVersion ?? 1;
  const base = {
    schema: schemaVersion,
    ...extra,
    kind: scene.kind ?? scene.pattern,
    unit: scene.unit,
    width: scene.width,
    height: scene.height,
    pattern: scene.pattern,
    flow: scene.flow,
    nodes: (scene.nodes || []).map((n) => ({
      id: n.id, kind: n.kind, role: n.role ?? undefined, shape: n.shape,
      brand: n.brand ?? undefined, glyph: n.glyph ?? undefined, state: n.state ?? undefined, focal: n.focal || undefined,
      ...rect(n),
      label: text(n.label),
      note: text(n.note) ?? undefined,
      compartment: n.compartment ? { stereotype: n.compartment.stereotype ?? undefined, headerH: r(n.compartment.headerH), sections: n.compartment.sections } : undefined,
    })),
    groups: (scene.groups || []).map((g) => ({
      id: g.id, boundaryType: g.boundaryType ?? undefined, collapsible: g.collapsible || undefined,
      ...rect(g), depth: g.depth, members: g.memberIds, title: text(g.title) ?? undefined,
    })),
    edges: (scene.edges || []).map((e) => ({
      id: e.id, from: e.from, to: e.to, kind: e.kind, geometry: e.geometry,
      startMarker: e.startMarker ?? undefined, endMarker: e.endMarker ?? undefined,
      fromSide: e.fromSide ?? undefined, toSide: e.toSide ?? undefined,
      points: pts(e.points), bends: e.bends,
      label: e.labelBox ? { ...rect(e.labelBox.rect), ...text(e.labelBox.block) } : undefined,
    })),
    notes: (scene.notes || []).map((n) => ({ id: n.id, at: n.at, kind: n.kind, ...rect(n.rect), ...text(n.block), leader: n.leader ? pts(n.leader) : undefined })),
    texts: (scene.texts || []).map((t) => ({ id: t.id, ...rect(t.rect), ...text(t.block) })),
  };
  if (scene.lifelines?.length) base.lifelines = scene.lifelines.map((l) => ({ id: l.id, x: r(l.x), y0: r(l.y0), y1: r(l.y1), header: rect(l.header), activations: (l.activations || []).map(rect) }));
  if (scene.timeAxis) base.timeAxis = { ...rect(scene.timeAxis), mode: scene.timeAxis.mode, unit: scene.timeAxis.unit, ticks: scene.timeAxis.ticks };
  if (scene.spanBars?.length) base.spanBars = scene.spanBars.map((s) => ({ id: s.id, name: s.name, service: s.service, start: s.start, duration: s.duration, critical: !!s.critical, ...rect(s) }));
  if (scene.graph) base.graph = { nodes: scene.graph.nodes.length, edges: scene.graph.edges.length, views: scene.graph.views?.map((v) => v.id) ?? [] };
  return base;
}
