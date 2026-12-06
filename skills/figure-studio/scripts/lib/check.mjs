// Quality gates. Everything here is measured on the skeleton (scene), so a
// hand-drawn pen can never hide or cause a defect, and every finding comes
// with a rule code, the measured evidence and repairs the model can actually
// make: shorten, move to the caption, split, reorder, change medium or style.
// Never "move this box 12 px".
import { rectsOverlap, rectGap, segHitsRect, inflate, dist, round, rectContains, maxOf, pointSegDist, pointPolylineDist } from './util.mjs';
import { contrast, worstCaseDeltaE, deltaE, lstar, mix, hexToOklch } from './color.mjs';
import { nodeColors, noteColor, calloutColor, toMm, groupColors } from './style.mjs';
import { countCrossings } from './route.mjs';
import { textUnits } from './text.mjs';
import { SpatialIndex, autoCellSize } from '../core/spatial-index.mjs';

export const GATES = ['struct', 'geom', 'type', 'color', 'medium', 'style'];

// The reader's first screen: a 1600 × 1000 window less its bars and margins.
// A screen medium opens the whole figure fitted into it; labels under 11 px
// at that zoom are hard to read without zooming in.
export const SCREEN = { w: 1500, h: 800, minText: 11 };
export const onScreen = (medium) => !!medium?.unbounded && medium.group === 'web';

const D = (gate, code, severity, subject, message, evidence = {}, fixes = []) => ({ code, gate, severity, subject, message, evidence, fixes });

// Shortest distance from a rectangle to a polyline (0 when they touch).
function rectPolyDist(r, pts) {
  const toRect = (p) => Math.hypot(Math.max(r.x - p[0], 0, p[0] - r.x - r.w), Math.max(r.y - p[1], 0, p[1] - r.y - r.h));
  const corners = [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]];
  let best = Infinity;
  for (let k = 0; k + 1 < (pts?.length ?? 0); k++) {
    const a = pts[k], b = pts[k + 1];
    if (segHitsRect(a, b, r)) return 0;
    for (const c of corners) best = Math.min(best, pointSegDist(c, a, b));
    best = Math.min(best, toRect(a), toRect(b));
  }
  return best;
}
const r1 = (v) => round(v, 1), r2 = (v) => round(v, 2);

// ---------- geometry measurements (also used for candidate scoring) ----------

export function measureGeometry(scene, theme) {
  const m = theme.m;
  const nodes = scene.nodes;
  const overlaps = [], crowding = [], through = [], unrouted = [], parallel = [], corridors = [], jogs = [], microJogs = [], bendy = [], intrusions = [], labelRouteClearance = [];
  const minClear = m.clearance * 0.5;
  const useIndex = nodes.length > 18;
  let spatial = null;
  if (useIndex) {
    spatial = new SpatialIndex(autoCellSize(nodes, 80));
    for (const n of nodes) spatial.insertRect(n.id, n, n);
    const found = spatial.findRectOverlapsAndCrowding(minClear);
    for (const p of found.overlaps) overlaps.push(p);
    for (const c of found.crowding) crowding.push({ pair: c.pair, gap: r1(c.gap) });
  } else {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        if (rectsOverlap(a, b, 0)) overlaps.push([a.id, b.id]);
        else if (rectGap(a, b) < minClear) crowding.push({ pair: [a.id, b.id], gap: r1(rectGap(a, b)) });
      }
    }
  }

  const groupById = new Map(scene.groups.map((g) => [g.id, g]));
  const microThreshold = theme.unit === 'px' ? 8 : 4.5;
  for (const e of scene.edges) {
    if (e.unrouted) unrouted.push(e.id);
    if (!e.sequenceMessage) {
      const fromGroup = groupById.get(e.from), toGroup = groupById.get(e.to);
      if (useIndex) {
        const hitNodes = new Set();
        for (let k = 0; k + 1 < e.poly.length; k++) {
          for (const cand of spatial.querySegmentRectHits(e.poly[k], e.poly[k + 1], 0)) {
            const n = cand.payload;
            if (n.id === e.from || n.id === e.to || hitNodes.has(n.id)) continue;
            if ((fromGroup && rectContains(fromGroup, n, 0.5)) || (toGroup && rectContains(toGroup, n, 0.5))) continue;
            const core = inflate(n, -Math.min(1, n.w / 4, n.h / 4));
            if (segHitsRect(e.poly[k], e.poly[k + 1], core)) { hitNodes.add(n.id); through.push({ edge: e.id, node: n.id }); }
          }
        }
      } else {
        for (const n of nodes) {
          if (n.id === e.from || n.id === e.to) continue;
          if ((fromGroup && rectContains(fromGroup, n, 0.5)) || (toGroup && rectContains(toGroup, n, 0.5))) continue;
          const core = inflate(n, -Math.min(1, n.w / 4, n.h / 4));
          for (let k = 0; k + 1 < e.poly.length; k++) if (segHitsRect(e.poly[k], e.poly[k + 1], core)) { through.push({ edge: e.id, node: n.id }); break; }
        }
      }
    }
    if (e.bends > 4) bendy.push({ edge: e.id, bends: e.bends });
    if (e.geometry === 'orthogonal') {
      for (let k = 1; k + 2 < e.points.length; k++) {
        const len = dist(e.points[k], e.points[k + 1]);
        if (len < m.lineGap * 0.6) jogs.push({ edge: e.id, length: r1(len) });
        else if ((scene.schemaVersion ?? 1) >= 2 && len < microThreshold) microJogs.push({ edge: e.id, length: r1(len), threshold: microThreshold });
      }
    }
  }
  // Collinear overlap & ambiguous corridor between non-sibling orthogonal edges.
  const segs = scene.edges.filter((e) => !e.sequenceMessage).flatMap((e) => e.points.slice(1).map((p, i) => ({ e, a: e.points[i], b: p })).filter((s) => s.e.geometry === 'orthogonal' || s.e.points.length === 2));
  const segIndex = segs.length > 40 ? new SpatialIndex(96) : null;
  if (segIndex) segs.forEach((s, idx) => segIndex.insertSegment(String(idx), s.a, s.b, s));

  const checkSegPair = (s, t) => {
    if (s.e.id === t.e.id || (s.e.bus && s.e.bus === t.e.bus)) return;
    const sharedEnd = s.e.from === t.e.from || s.e.to === t.e.to || s.e.from === t.e.to || s.e.to === t.e.from;
    const sh = Math.abs(s.a[1] - s.b[1]) < 0.01, th = Math.abs(t.a[1] - t.b[1]) < 0.01, sv = Math.abs(s.a[0] - s.b[0]) < 0.01, tv = Math.abs(t.a[0] - t.b[0]) < 0.01;
    let sep = Infinity, ov = 0;
    if (sh && th) {
      sep = Math.abs(s.a[1] - t.a[1]);
      ov = Math.min(Math.max(s.a[0], s.b[0]), Math.max(t.a[0], t.b[0])) - Math.max(Math.min(s.a[0], s.b[0]), Math.min(t.a[0], t.b[0]));
    } else if (sv && tv) {
      sep = Math.abs(s.a[0] - t.a[0]);
      ov = Math.min(Math.max(s.a[1], s.b[1]), Math.max(t.a[1], t.b[1])) - Math.max(Math.min(s.a[1], s.b[1]), Math.min(t.a[1], t.b[1]));
    }
    if (sep < m.lineGap * 0.35 && ov > m.lineGap * 0.8) {
      parallel.push({ edges: [s.e.id, t.e.id], separation: r1(sep), length: r1(ov) });
    } else if ((scene.schemaVersion ?? 1) >= 2 && !sharedEnd && sep < m.lineGap * 0.65 && ov > m.lineGap * 2.2) {
      corridors.push({ edges: [s.e.id, t.e.id], separation: r1(sep), length: r1(ov) });
    }
  };

  if (segIndex) {
    const seen = new Set();
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const rx = Math.min(s.a[0], s.b[0]), ry = Math.min(s.a[1], s.b[1]);
      const nearSegs = segIndex.querySegmentsNearRect({ x: rx, y: ry, w: Math.abs(s.b[0] - s.a[0]), h: Math.abs(s.b[1] - s.a[1]) }, m.lineGap);
      for (const item of nearSegs) {
        const j = Number(item.id);
        if (j <= i) continue;
        const pk = `${i}:${j}`;
        if (seen.has(pk)) continue;
        seen.add(pk);
        checkSegPair(s, item.payload);
      }
    }
  } else {
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) checkSegPair(segs[i], segs[j]);
  }

  // Label-route clearance gate (4px screen / 1.5pt print from non-own edges)
  if ((scene.schemaVersion ?? 1) >= 2) {
    const minLabelClear = theme.unit === 'px' ? 4 : 1.5;
    for (const e of scene.edges) {
      if (!e.labelBox || e.sequenceMessage) continue;
      const halo = inflate(e.labelBox.rect, minLabelClear - 0.5);
      for (const other of scene.edges) {
        if (other.id === e.id || (other.bus && other.bus === e.bus)) continue;
        for (let k = 0; k + 1 < other.poly.length; k++) {
          if (segHitsRect(other.poly[k], other.poly[k + 1], halo)) {
            labelRouteClearance.push({ edge: e.id, foreignEdge: other.id, required: minLabelClear });
            break;
          }
        }
      }
    }
  }

  // Label ownership: a label reads as saying something about the line nearest
  // it. When another line is about as near as its own (a label beside a shared
  // trunk, or in a bend another line also takes), the reader cannot tell whose
  // words they are. Lines on one trunk that say the same words share them.
  const labelOwnership = [];
  if ((scene.schemaVersion ?? 1) >= 2) {
    const slack = Math.max(m.lineGap * 0.6, theme.unit === 'px' ? 4 : 1.5);
    const flagged = new Set(labelRouteClearance.map((lc) => `${lc.edge}|${lc.foreignEdge}`));
    const words = (e) => e.rawLabel ?? e.label ?? '';
    for (const e of scene.edges) {
      if (!e.labelBox || e.sequenceMessage) continue;
      const r = e.labelBox.rect;
      const own = rectPolyDist(r, e.poly);
      let worst = null;
      for (const other of scene.edges) {
        if (other.id === e.id || other.pseudo || flagged.has(`${e.id}|${other.id}`)) continue;
        if (other.bus && other.bus === e.bus && words(other) === words(e)) continue;
        const d = rectPolyDist(r, other.poly);
        if (d <= own + slack && (!worst || d < worst.d)) worst = { other: other.id, d };
      }
      if (worst) labelOwnership.push({ edge: e.id, foreignEdge: worst.other, own: round(own, 1), foreign: round(worst.d, 1) });
    }
  }

  for (const g of scene.groups) {
    if (g.boundaryType === 'lane' || g.boundaryType === 'fragment' || g.boundaryType === 'quadrant' || g.boundaryType === 'panel') continue;
    for (const n of nodes) if (!g.memberIds?.includes(n.id) && rectsOverlap(g, n, 0) && !rectContains(g, n, 0.5)) intrusions.push({ group: g.id, node: n.id });
    if (g.memberIds) for (const n of nodes) if (!g.memberIds.includes(n.id) && rectContains(g, n, 0.5)) intrusions.push({ group: g.id, node: n.id });
  }
  const crossings = countCrossings(scene.edges.filter((e) => !e.sequenceMessage));
  const labelClashes = scene.edges.filter((e) => e.labelBox && !e.labelBox.clear).map((e) => ({ edge: e.id, touching: e.labelBox.touching }));
  const noteClashes = scene.notes.filter((n) => !n.clear).map((n) => n.id);
  // Near misses: centres that almost line up.
  const near = [];
  const tol = Math.max(0.6, m.grid);
  if (nodes.length <= 40) {
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      for (const [da, axis] of [[Math.abs(a.x + a.w / 2 - b.x - b.w / 2), 'x'], [Math.abs((a.anchor?.y ?? a.y + a.h / 2) - (b.anchor?.y ?? b.y + b.h / 2)), 'y']]) {
        if (da > tol && da < m.lineGap * 0.45) near.push({ pair: [a.id, b.id], axis, off: r2(da) });
      }
    }
  }
  return {
    overlaps, crowding, through, unrouted, parallel, corridors, jogs, microJogs, labelRouteClearance, labelOwnership, bendy, intrusions, crossings, labelClashes, noteClashes, near,
    bends: scene.edges.reduce((s, e) => s + e.bends, 0), length: scene.edges.reduce((s, e) => s + e.length, 0),
    hard: overlaps.length + through.length + unrouted.length + intrusions.length,
  };
}

function geomGate(scene, theme, geo, out, medium = null) {
  const split = [{ op: 'split-figure' }, { op: 'remove-node' }];
  for (const pair of geo.overlaps) out.push(D('geom', 'geom/node-overlap', 'error', `node:${pair[0]}`, `"${pair[0]}" and "${pair[1]}" overlap.`, { pair }, split));
  for (const t of geo.through) out.push(D('geom', 'geom/edge-through-node', 'error', `edge:${t.edge}`, `Edge ${t.edge} runs through "${t.node}".`, t, [
    { op: 'reorder', hint: `list "${t.node}" so it does not sit between the edge's two ends` }, { op: 'set-side', target: t.node }, { op: 'layout-intent', target: t.node, hint: '"near": "<id>" puts it beside the box it belongs with' }, { op: 'remove-edge', target: t.edge }, { op: 'split-figure' }]));
  for (const id of geo.unrouted) out.push(D('geom', 'geom/edge-unrouted', 'error', `edge:${id}`, `No clean route was found for ${id}; it is drawn as a straight line.`, {}, [{ op: 'remove-edge', target: id }, { op: 'reorder' }, { op: 'split-figure' }]));
  for (const it of geo.intrusions) out.push(D('geom', 'geom/group-intrusion', 'error', `group:${it.group}`, `"${it.node}" sits inside the frame of "${it.group}" without being a member.`, it, [
    { op: 'add-member', target: it.group, member: it.node }, { op: 'reorder', hint: `keep the members of "${it.group}" next to each other` }]));
  for (const p of geo.parallel) out.push(D('geom', 'geom/parallel-overlap', p.separation < 0.6 ? 'error' : 'warn', `edge:${p.edges[0]}`, `Edges ${p.edges.join(' and ')} run on top of each other for ${p.length} ${theme.unit}.`, p, [{ op: 'remove-edge', target: p.edges[1] }, { op: 'merge-edges', targets: p.edges }, { op: 'split-figure' }]));
  for (const ac of geo.corridors ?? []) out.push(D('geom', 'geom/ambiguous-corridor', 'warn', `edge:${ac.edges[0]}`, `Edges ${ac.edges.join(' and ')} run parallel within ${ac.separation} ${theme.unit} for ${ac.length} ${theme.unit} without a shared bus.`, ac, [{ op: 'reorder' }, { op: 'set', target: 'mainPath' }]));
  const edgeCount = scene.edges.length;
  // On screen the solver has room to choose among arrangements, so fewer
  // crossings are let through than on a fixed page (one per six edges, not four).
  const budget = edgeCount <= 8 ? 0 : Math.floor(edgeCount / (onScreen(medium) ? 6 : 4));
  if (geo.crossings.count > budget) out.push(D('geom', 'geom/crossings', 'warn', 'fig.edges', `${geo.crossings.count} edge crossing${geo.crossings.count > 1 ? 's' : ''} (budget ${budget}).`, { count: geo.crossings.count, budget, pairs: geo.crossings.pairs.slice(0, 6) }, [
    { op: 'reorder', hint: 'list nodes in the order the main path visits them' }, { op: 'set', target: 'mainPath' }, { op: 'layout-intent', hint: '"near": "<id>" for a box drawn far from its partners; "layout": { "wrap": 2 } for a long chain' }, { op: 'remove-edge' }, { op: 'split-figure' }]));
  for (const b of geo.bendy) out.push(D('geom', 'geom/too-many-bends', 'warn', `edge:${b.edge}`, `Edge ${b.edge} turns ${b.bends} times.`, b, [{ op: 'reorder' }, { op: 'set-side' }, { op: 'layout-intent', hint: '"near" on one end puts the two boxes side by side' }, { op: 'remove-edge', target: b.edge }]));
  for (const j of geo.jogs) out.push(D('geom', 'geom/short-segment', 'warn', `edge:${j.edge}`, `Edge ${j.edge} has a ${j.length} ${theme.unit} jog.`, j, [{ op: 'reorder' }]));
  for (const mj of geo.microJogs ?? []) out.push(D('geom', 'geom/micro-jog', 'warn', `edge:${mj.edge}`, `Edge ${mj.edge} has a ${mj.length} ${theme.unit} micro-jog below ${mj.threshold} ${theme.unit}.`, mj, [{ op: 'reorder' }]));
  for (const c of geo.labelClashes) out.push(D('geom', 'geom/label-clearance', 'error', `edge:${c.edge}`, `The label of edge ${c.edge} touches ${c.touching.join(', ')}.`, c, [
    { op: 'shorten', target: `${c.edge}.label`, maxUnits: 4 }, { op: 'remove-label', target: c.edge }, { op: 'move-to-caption', target: `${c.edge}.label` }]));
  for (const lc of geo.labelRouteClearance ?? []) out.push(D('geom', 'geom/label-route-clearance', 'warn', `edge:${lc.edge}`, `The label of edge ${lc.edge} is closer than ${lc.required} ${theme.unit} to edge ${lc.foreignEdge}.`, lc, [{ op: 'shorten', target: `${lc.edge}.label`, maxUnits: 4 }]));
  for (const lo of geo.labelOwnership ?? []) out.push(D('geom', 'geom/label-ownership', 'warn', `edge:${lo.edge}`, `The label of edge ${lo.edge} is about as near to edge ${lo.foreignEdge} (${lo.foreign} ${theme.unit}) as to its own line (${lo.own} ${theme.unit}), so it is unclear which line it names.`, lo, [
    { op: 'shorten', target: `${lo.edge}.label`, maxUnits: 4 }, { op: 'layout-intent', hint: '"near" or "side" to move one of the two lines away' }, { op: 'move-to-caption', target: `${lo.edge}.label` }]));
  for (const id of geo.noteClashes) out.push(D('geom', 'geom/note-clearance', 'warn', `note:${id}`, `Note ${id} could not be placed clear of everything else.`, {}, [{ op: 'shorten', target: id, maxUnits: 6 }, { op: 'move-to-caption', target: id }]));
  for (const c of geo.crowding) out.push(D('geom', 'geom/node-crowding', 'warn', `node:${c.pair[0]}`, `"${c.pair[0]}" and "${c.pair[1]}" are ${c.gap} ${theme.unit} apart.`, c, split));
  if (geo.near.length) out.push(D('geom', 'geom/near-miss', 'warn', 'fig.nodes', `${geo.near.length} pair${geo.near.length > 1 ? 's' : ''} of boxes almost line up.`, { pairs: geo.near.slice(0, 6) }, [{ op: 'shorten', hint: 'make the labels of aligned boxes similar in length' }]));
  // Text must not sit on a drawn rule: quadrant axes, phase dividers, timeline connectors.
  for (const c of textOverDecor(scene)) out.push(D('geom', 'geom/text-over-line', 'error', c.subject, `${c.what} is crossed by a ${c.decor} line.`, { rect: c.rect }, [
    { op: 'shorten', target: c.subject, maxUnits: 4 }, { op: 'move-to-caption', target: c.subject }]));
  // Arrow tips must land on their target.
  for (const e of scene.edges) {
    if (e.sequenceMessage) continue;
    const target = scene.nodes.find((n) => n.id === e.to) ?? scene.groups.find((g) => g.id === e.to);
    if (!target) continue;
    const tip = e.poly[e.poly.length - 1];
    const gap = tipGap(tip, target);
    if (gap > theme.limits.tipTolerance + 0.05) out.push(D('style', 'style/tip-gap', 'error', `edge:${e.id}`, `The arrow of ${e.id} stops ${r2(gap)} ${theme.unit} short of "${e.to}".`, { gap: r2(gap), tolerance: r2(theme.limits.tipTolerance) }, [{ op: 'style' }]));
  }
}

// Does segment a-b pass through the inside of rect r (shrunk by `inset`)? Liang–Barsky clip.
function segCrossesRect(a, b, r, inset) {
  const x0 = r.x + inset, y0 = r.y + inset, x1 = r.x + r.w - inset, y1 = r.y + r.h - inset;
  if (x1 <= x0 || y1 <= y0) return false;
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [pp, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
    if (Math.abs(pp) < 1e-9) { if (q < 0) return false; continue; }
    const t = q / pp;
    if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}

export function textOverDecor(scene) {
  const lines = (scene.decors ?? []).filter((d) => d.kind === 'line' && d.a && d.b);
  if (!lines.length) return [];
  const texts = [
    ...(scene.texts ?? []).filter((t) => t.rect).map((t) => ({ subject: `text:${t.id}`, what: `Text "${t.id}"`, rect: t.rect })),
    ...(scene.groups ?? []).filter((g) => g.titleRect).map((g) => ({ subject: `group:${g.id}`, what: `The title of "${g.id}"`, rect: g.titleRect })),
    ...(scene.edges ?? []).filter((e) => e.labelBox?.rect).map((e) => ({ subject: `edge:${e.id}`, what: `The label of edge ${e.id}`, rect: e.labelBox.rect })),
    ...(scene.notes ?? []).filter((n) => n.rect).map((n) => ({ subject: `note:${n.id}`, what: `Note ${n.id}`, rect: n.rect })),
  ];
  const out = [];
  for (const t of texts) {
    const inset = Math.min(t.rect.w, t.rect.h) * 0.12;
    const hit = lines.find((d) => segCrossesRect(d.a, d.b, t.rect, inset));
    if (hit) out.push({ ...t, decor: hit.dash ? 'dashed' : 'solid' });
  }
  return out;
}

function tipGap(tip, target) {
  if (!target.outline) {
    const dx = Math.max(target.x - tip[0], 0, tip[0] - target.x - target.w), dy = Math.max(target.y - tip[1], 0, tip[1] - target.y - target.h);
    const inside = tip[0] > target.x && tip[0] < target.x + target.w && tip[1] > target.y && tip[1] < target.y + target.h;
    return inside ? Math.min(tip[0] - target.x, target.x + target.w - tip[0], tip[1] - target.y, target.y + target.h - tip[1]) : Math.hypot(dx, dy);
  }
  let best = Infinity;
  for (const poly of target._polys ?? []) for (let i = 0; i + 1 < poly.length; i++) best = Math.min(best, pointSegDist(tip, poly[i], poly[i + 1]));
  return best === Infinity ? 0 : best;
}

// ---------- type ----------

function typeGate(fig, scene, theme, medium, env, out) {
  const floor = medium.type.min;
  const sizes = Object.entries(theme.type).map(([role, t]) => ({ role, size: t.size }));
  for (const s of sizes) if (s.size < floor - 1e-6) out.push(D('type', 'type/below-floor', 'error', `type:${s.role}`, `${s.role} text is ${r2(s.size)} ${medium.unit}; the floor for ${medium.id} is ${floor}.`, { finalSize: r2(s.size), floor }, [{ op: 'medium' }]));
  if (theme.type.label.size > medium.type.max + 1e-6) out.push(D('type', 'type/above-max', 'error', 'type:label', `Labels are ${r2(theme.type.label.size)} ${medium.unit}; ${medium.id} allows at most ${medium.type.max}.`, { finalSize: r2(theme.type.label.size), max: medium.type.max }));
  const allow = medium.fonts?.allow ?? null;
  const used = new Set(Object.values(theme.type).map((t) => t.cls));
  if (allow) for (const cls of used) if (!allow.includes(cls)) {
    out.push(D('type', 'type/font-not-allowed', 'error', `style:${theme.id}`, `${medium.name} does not accept ${cls === 'hand' ? 'handwriting' : cls} fonts${medium.fonts.names ? ` (it asks for ${medium.fonts.names.join(' or ')})` : ''}.`, { fontClass: cls, allowed: allow },
      (medium.styles ?? []).slice(0, 3).map((s) => ({ op: 'style', value: s }))));
  }
  if (medium.fonts?.text === 'live' && Object.values(theme.type).some((t) => t.mode === 'outline') && !(allow && [...used].some((c) => !allow.includes(c)))) {
    out.push(D('type', 'type/outlined-text', 'error', `style:${theme.id}`, `${medium.name} requires editable text, and this style turns text into outlines.`, {}, (medium.styles ?? []).slice(0, 3).map((s) => ({ op: 'style', value: s }))));
  }
  for (const note of env?.fontNotes ?? []) {
    out.push(D('type', 'type/font-fallback', 'warn', `font:${note.missing}`, `The Chinese handwriting font is not installed; Chinese text falls back to ${note.fallback.join(' / ')} and is kept as live text.`, note, [{ op: 'install-font', value: note.missing, command: `node scripts/fig.mjs fonts install ${note.missing} --yes` }]));
  }
  if (theme.type.note.clamped && theme.type.note.size >= theme.type.label.size - 1e-6 && fig.nodes.some((n) => n.note)) {
    out.push(D('type', 'type/hierarchy-flat', 'warn', 'type:note', `Notes were raised to the ${floor} ${medium.unit} floor and are now the same size as labels.`, { size: r2(theme.type.note.size) }, [{ op: 'move-to-caption', hint: 'notes' }]));
  }
  for (const n of scene.nodes) {
    const src = fig.nodeById.get(n.id);
    if (!src || !n.label) continue;
    const lines = n.label.lines;
    const inner = n.shape === 'icon' ? Infinity : n.w - 1;
    if (n.label.width > inner + 0.5) out.push(D('type', 'type/overflow', 'error', `node:${n.id}`, `The label of "${n.id}" is wider than its box.`, { textWidth: r1(n.label.width), boxWidth: r1(n.w) }, [{ op: 'shorten', target: `${n.id}.label`, maxUnits: Math.max(2, Math.floor(textUnits(src.label) * 0.7)) }]));
    if (lines.length >= 2) {
      const widest = maxOf(lines, (l) => l.width), last = lines[lines.length - 1].width;
      if (last < widest * 0.38) out.push(D('type', 'type/ragged-wrap', 'warn', `node:${n.id}`, `The label of "${n.id}" wraps unevenly (last line ${Math.round((last / widest) * 100)}% of the widest).`, { lines: lines.map((l) => l.text) }, [{ op: 'shorten', target: `${n.id}.label`, maxUnits: Math.ceil(textUnits(src.label) * 0.75) }, { op: 'move-to-note', target: `${n.id}.label` }]));
    }
    if (lines.length >= 3) out.push(D('type', 'type/long-label', 'warn', `node:${n.id}`, `The label of "${n.id}" takes ${lines.length} lines. Labels work best as a name, with detail in "note" or the caption.`, { units: textUnits(src.label) }, [{ op: 'shorten', target: `${n.id}.label`, maxUnits: 8 }, { op: 'move-to-note', target: `${n.id}.label` }, { op: 'move-to-caption', target: `${n.id}.label` }]));
  }
  for (const g of scene.groups) if (g.title && g.title.width > g.w - 1) out.push(D('type', 'type/overflow', 'error', `group:${g.id}`, `The title of group "${g.id}" is wider than its frame.`, { textWidth: r1(g.title.width), boxWidth: r1(g.w) }, [{ op: 'shorten', target: `${g.id}.label`, maxUnits: 6 }]));
}

// ---------- colour ----------

const isLarge = (t, unit) => { const pt = unit === 'px' ? t.size * 0.75 : t.size; return pt >= 18 || (pt >= 14 && t.weight >= 600); };

export function paletteInUse(scene, theme) {
  const col = theme.colors;
  const cats = new Map();
  for (const n of scene.nodes) {
    const c = nodeColors(theme, n);
    const key = `${n.kind}|${col.stateRecolor ? n.state ?? '' : ''}|${n.focal ? 'focal' : ''}`;
    if (!cats.has(key)) cats.set(key, { key, kind: n.kind, state: n.state, focal: n.focal, shape: n.shape, pattern: c.pattern ?? null, fill: c.fill, stroke: c.stroke, text: c.text, nodes: [] });
    cats.get(key).nodes.push(n.id);
  }
  return [...cats.values()];
}

function colorGate(scene, theme, medium, out) {
  const col = theme.colors;
  const fillMode = theme.fill.mode;
  // What the eye sees behind text inside a filled shape.
  const surface = (fill, behind) => {
    if (!fill || fillMode === 'none') return behind;
    if (fillMode === 'hachure' || fillMode === 'cross-hatch') return mix(behind, fill, 0.5);
    if (fillMode === 'highlight' || fillMode === 'wash') return mix(behind, fill, 0.75);
    if (fillMode === 'pattern') return behind;
    return fill;
  };
  const frameOf = (n) => scene.groups.filter((g) => rectContains(g, n, 0.5)).sort((a, b) => a.w * a.h - b.w * b.h)[0];
  const groupFill = (g) => (g && theme.group.fill === 'tint' ? groupColors(theme, g).fill : col.paper);
  const seen = new Set();
  const textCheck = (subject, fg, bg, t, what) => {
    const ratio = contrast(fg, bg), need = isLarge(t, theme.unit) ? 3 : 4.5;
    const k = `${what}|${fg}|${bg}`;
    if (ratio < need && !seen.has(k)) { seen.add(k); out.push(D('color', 'color/text-contrast', 'error', subject, `${what} has ${r2(ratio)}:1 contrast; ${need}:1 is required.`, { text: fg, background: bg, ratio: r2(ratio), required: need }, [{ op: 'style' }])); }
  };
  const graphicCheck = (subject, fg, bg, what, severity = 'error') => {
    const ratio = contrast(fg, bg);
    const k = `${what}|${fg}|${bg}`;
    if (ratio < 3 && !seen.has(k)) { seen.add(k); out.push(D('color', 'color/graphic-contrast', severity, subject, `${what} has ${r2(ratio)}:1 contrast against its background; 3:1 is required.`, { colour: fg, background: bg, ratio: r2(ratio), required: 3 }, [{ op: 'style' }])); }
  };
  for (const n of scene.nodes) {
    const c = nodeColors(theme, n);
    const behind = groupFill(frameOf(n));
    const bg = n.shape === 'icon' ? behind : surface(c.fill, behind);
    if (n.label) textCheck(`node:${n.id}`, c.text, bg, theme.type.label, `Label text of ${n.kind} boxes`);
    if (n.note) textCheck(`node:${n.id}`, noteColor(theme, c), bg, theme.type.note, `Note text of ${n.kind} boxes`);
    graphicCheck(`node:${n.id}`, c.stroke, behind, `The outline of ${n.kind} boxes`);
  }
  for (const g of scene.groups) {
    const gc = groupColors(theme, g);
    if (g.title) textCheck(`group:${g.id}`, gc.text, groupFill(g), theme.type.group, 'Group titles');
    if (theme.group.stroke !== 'none') graphicCheck(`group:${g.id}`, gc.stroke, col.paper, 'Group frames', 'warn');
  }
  if (scene.edges.length) graphicCheck('fig.edges', col.line, col.paper, 'Edge lines');
  if (scene.edges.some((e) => e.labelBox)) textCheck('fig.edges', col.ink, col.paper, theme.type.edge, 'Edge labels');
  if (scene.notes.length) textCheck('fig.notes', calloutColor(theme), col.paper, theme.type.callout, 'Callout text');

  // Categories that look different to normal vision must stay different for
  // colour-blind readers and, where the medium asks for it, in greyscale.
  const cats = paletteInUse(scene, theme).filter((c) => c.fill || c.stroke);
  const swatch = (c) => (c.fill && fillMode !== 'none' ? c.fill : c.stroke);
  const nameOf = (c) => `${c.kind}${c.state ? `(${c.state})` : ''}${c.focal ? ' focal' : ''}`;
  const cvd = [], gray = [];
  for (let i = 0; i < cats.length; i++) {
    for (let j = i + 1; j < cats.length; j++) {
      const a = cats[i], b = cats[j], ca = swatch(a), cb = swatch(b);
      const normal = deltaE(ca, cb);
      if (normal < 8) continue; // same colour by design; nothing to lose
      const redundant = a.shape !== b.shape || a.pattern !== b.pattern || (a.state !== b.state && [a.state, b.state].some((st) => st === 'trainable' || st === 'frozen'));
      const worst = worstCaseDeltaE(ca, cb);
      if (medium.color?.cvd !== 'off' && worst.dE < 5) cvd.push({ pair: [nameOf(a), nameOf(b)], colours: [ca, cb], vision: worst.type, deltaE: worst.dE, normalDeltaE: r1(normal), otherCue: redundant, nodes: [a.nodes[0], b.nodes[0]] });
      const dl = Math.abs(lstar(ca) - lstar(cb));
      if (medium.color?.gray && medium.color.gray !== 'off' && dl < 6) gray.push({ pair: [nameOf(a), nameOf(b)], colours: [ca, cb], deltaLstar: r1(dl), otherCue: redundant, nodes: [a.nodes[0], b.nodes[0]] });
    }
  }
  // One finding per rule. It is an error only where the medium requires the
  // distinction and colour is the only thing carrying it.
  const report = (code, pairs, required, what, fixes) => {
    if (!pairs.length) return;
    const bare = pairs.filter((p) => !p.otherCue);
    const severity = required && bare.length ? 'error' : 'warn';
    const shown = (bare.length ? bare : pairs).slice(0, 3).map((p) => p.pair.join(' / ')).join('; ');
    out.push(D('color', code, severity, `kind:${(bare[0] ?? pairs[0]).pair[0].split('(')[0].split(' ')[0]}`,
      `${pairs.length} pair${pairs.length > 1 ? 's' : ''} of categories ${what}: ${shown}${pairs.length > 3 ? '; …' : ''}.${bare.length ? '' : ' Shapes or badges still tell them apart.'}`,
      { pairs: pairs.slice(0, 8), colourOnly: bare.length }, fixes));
  };
  report('color/cvd-collision', cvd, medium.color?.cvd === 'require', 'merge for colour-blind readers',
    [{ op: 'set-kind', hint: 'give one of the two a kind with a different shape' }, { op: 'style', value: 'journal-plain' }, { op: 'style', value: 'print-grayscale' }]);
  report('color/gray-collision', gray, medium.color?.gray === 'require', 'print as the same grey',
    [{ op: 'style', value: 'print-grayscale' }, { op: 'set-kind', hint: 'give one of the two a kind with a different shape' }]);
  const hues = new Set();
  for (const c of cats) { const s = swatch(c); const o = hexToOklch(s); if (o.c > 0.035) hues.add(Math.round(o.h / 36)); }
  const maxHues = theme.maxHues ?? 4;
  if (hues.size > maxHues + 1) out.push(D('color', 'color/too-many-hues', 'warn', 'fig.nodes', `${hues.size} colour families are in use; this style reads best with ${maxHues} or fewer.`, { hues: hues.size, max: maxHues }, [{ op: 'set-kind', hint: 'merge kinds that do not need to be told apart' }, { op: 'split-figure' }]));
}

// ---------- medium ----------

function mediumGate(scene, theme, medium, fit, out) {
  const fixes = [];
  if (scene.pattern === 'pipeline') fixes.push({ op: 'flow', value: scene.flow === 'right' ? 'down' : 'right' });
  // Keep the content: a layout intent first, cutting words or boxes last.
  if (scene.timeAxis) fixes.push({ op: 'layout-intent', hint: '"axis": { "breaks": "auto" } cuts long quiet stretches out of the time axis' });
  else fixes.push({ op: 'layout-intent', hint: '"layout": { "wrap": 2 } for a long chain; "near" for a box drawn far from its partners' });
  fixes.push({ op: 'shorten', hint: 'the longest labels', maxUnits: 6 }, { op: 'move-to-caption', hint: 'notes and edge labels' }, { op: 'split-figure' });
  const wider = widerMedium(medium);
  if (wider) fixes.push({ op: 'medium', value: wider });
  fixes.push({ op: 'medium', value: 'web.interactive' });
  const maxW = medium.unbounded ? Infinity : (medium.canvas?.w ?? medium.width);
  const maxH = medium.unbounded ? Infinity : (medium.canvas?.h ?? medium.maxHeight ?? Infinity);
  if (!medium.unbounded && fit && !fit.fits) {
    const [lo] = medium.type.label;
    out.push(D('medium', 'medium/physical-capacity', 'error', 'fig',
      `Natural layout needs ${r1(fit.naturalWidth)} × ${r1(fit.naturalHeight)} ${medium.unit} at ${lo} ${medium.unit} minimum font floor, exceeding ${medium.name}'s physical width (${r1(medium.width)} ${medium.unit}).`,
      { naturalWidth: r1(fit.naturalWidth), allowedWidth: r1(medium.width), gapWidth: r1(Math.max(0, fit.naturalWidth - medium.width)), naturalHeight: r1(fit.naturalHeight), allowedHeight: medium.maxHeight ? r1(medium.maxHeight) : null, unit: medium.unit }, fixes));
    out.push(D('type', 'type/below-floor', 'error', 'fig', `To fit ${medium.name} the figure would have to shrink until labels are ${r2(fit.neededSize)} ${medium.unit}; the smallest allowed is ${lo}.`,
      { finalSize: r2(fit.neededSize), floor: lo, unit: medium.unit, tried: fit.tried, naturalWidth: r1(fit.naturalWidth), allowedWidth: r1(medium.width), naturalHeight: r1(fit.naturalHeight), allowedHeight: medium.maxHeight ? r1(medium.maxHeight) : null }, fixes));
  }
  if (!medium.unbounded && (scene.width > maxW + 0.5 || scene.height > maxH + 0.5)) {
    out.push(D('medium', 'medium/overflow', 'error', 'fig', `The figure is ${r1(scene.width)} × ${r1(scene.height)} ${medium.unit}; ${medium.name} allows ${r1(maxW)} × ${maxH === Infinity ? '∞' : r1(maxH)}.`,
      { width: r1(scene.width), height: r1(scene.height), maxWidth: r1(maxW), maxHeight: maxH === Infinity ? null : r1(maxH), widthMm: r1(toMm(scene.width, medium.unit)) }, fixes));
  }
  if (medium.group === 'paper' && theme.colors.dark) {
    out.push(D('medium', 'medium/dark-paper', 'error', `style:${theme.id}`, `${theme.id} draws on a dark background, which ${medium.name} will not print.`, { paper: theme.colors.paper }, (medium.styles ?? []).slice(0, 3).map((v) => ({ op: 'style', value: v }))));
  }
  const strokes = { pen: theme.pen.width, edge: theme.edge.width, group: theme.group.width };
  for (const [name, w] of Object.entries(strokes)) if (w < (medium.stroke?.min ?? 0) - 1e-6) out.push(D('medium', 'medium/hairline', 'error', `stroke:${name}`, `${name} lines are ${r2(w)} ${medium.unit} wide; ${medium.name} needs at least ${medium.stroke.min}.`, { width: r2(w), min: medium.stroke.min }, [{ op: 'style' }]));
  if (medium.canvas) {
    const used = (scene.content.w * scene.content.h) / (medium.canvas.w * medium.canvas.h);
    if (used < 0.3) out.push(D('medium', 'medium/underfill', 'warn', 'fig', `The figure fills ${Math.round(used * 100)}% of the ${medium.canvas.w} × ${medium.canvas.h} canvas.`, { fill: r2(used) }, [{ op: 'flow', value: medium.canvas.h > medium.canvas.w ? 'down' : 'right' }, { op: 'medium' }]));
  }
}

function widerMedium(medium) {
  const m = /^(.*)\.(single|1col)$/.exec(medium.id);
  if (m) return `${m[1]}.${m[2] === 'single' ? 'double' : '2col'}`;
  if (medium.id === 'paper.science.2col') return 'paper.science.3col';
  if (medium.id === 'doc.inline') return 'doc.canvas';
  if (medium.id === 'doc.wide') return 'doc.canvas';
  return null;
}

// ---------- structure density ----------
// Global maxNodes hard cap is abolished in v2: screen/interactive mediums scale
// freely to 100+ nodes, while print narrow columns are governed objectively by
// `medium/physical-capacity` above.

function densityGate(fig, theme, medium, out) {
  const nodeCount = fig.nodes?.length ?? 0;
  const edgeCount = fig.edges?.length ?? 0;
  if (nodeCount > 0 && edgeCount > nodeCount * 3.0 + 6) {
    out.push(D('struct', 'struct/too-many-edges', 'warn', 'fig.edges', `${edgeCount} edges for ${nodeCount} nodes. Consider defining "views" to highlight key paths.`, { edges: edgeCount, nodes: nodeCount }, [{ op: 'add-views' }, { op: 'remove-edge' }]));
  }
  void theme; void medium;
}

// ---------- first screen ----------
// Warn only: the viewer copes (it opens fitted to the width and starts at the
// main line), but a figure that reads only after zooming wants a wrap, a
// split or an overview.
function screenGate(scene, theme, medium, out) {
  if (!onScreen(medium)) return;
  const fit = Math.min(1, SCREEN.w / Math.max(1, scene.width), SCREEN.h / Math.max(1, scene.height));
  const eff = theme.labelSize * fit;
  if (eff >= SCREEN.minText) return;
  const widthFit = Math.min(1, SCREEN.w / Math.max(1, scene.width));
  out.push(D('medium', 'screen/first-screen-legibility', 'warn', 'fig',
    `Opened whole in a ${SCREEN.w} × ${SCREEN.h} window, labels read at ${round(eff, 1)} px (under ${SCREEN.minText}). The viewer opens it fitted to the width (${round(theme.labelSize * widthFit, 1)} px) at the start of the main line instead.`,
    { width: round(scene.width), height: round(scene.height), fit: round(fit, 3), effectiveLabel: round(eff, 1), min: SCREEN.minText },
    [{ op: 'layout-intent', hint: 'wrap a long chain ("layout": { "wrap": 2 })' }, { op: 'add-views', hint: 'an overview plus one view per area' }, { op: 'split-figure' }]));
}

// The same, measured in a real browser window (`fig finalize` on a screen
// medium, when Chrome, Edge or Chromium is installed). Warn only, like the
// estimate above, until enough figures have been measured to set the bar.
export function measuredScreenDiagnostics(m) {
  if (!m || typeof m.labelPx !== 'number') return [];
  const out = [];
  const where = `Opened in a ${m.window[0]} × ${m.window[1]} browser window`;
  const fixes = [{ op: 'layout-intent', hint: 'wrap a long chain ("layout": { "wrap": 2 }), "near"/"side" for far boxes' }, { op: 'add-views', hint: 'an overview plus one view per area' }, { op: 'split-figure' }];
  if (m.labelPx < SCREEN.minText) out.push(D('medium', 'screen/first-screen-measured', 'warn', 'fig', `${where}, labels read at ${m.labelPx} px (under ${SCREEN.minText}).`, m, fixes));
  else if (m.visible < 0.5) out.push(D('medium', 'screen/first-screen-measured', 'warn', 'fig', `${where}, the viewer opens at a readable size but shows ${Math.round(m.visible * 100)}% of the figure; the rest needs panning.`, m, fixes));
  return out;
}

// ---------- entry points ----------

export function runGates({ fig, scene, theme, medium, fit, structDiagnostics = [], env = {}, extra = [] }) {
  const out = [...structDiagnostics];
  densityGate(fig, theme, medium, out);
  const geo = measureGeometry(scene, theme);
  geomGate(scene, theme, geo, out, medium);
  typeGate(fig, scene, theme, medium, env, out);
  colorGate(scene, theme, medium, out);
  mediumGate(scene, theme, medium, fit, out);
  screenGate(scene, theme, medium, out);
  out.push(...extra);
  return { diagnostics: sortDiagnostics(out), geometry: geo };
}

const SEVERITY = { error: 0, warn: 1, info: 2 };
export const sortDiagnostics = (list) => [...list].sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || GATES.indexOf(a.gate) - GATES.indexOf(b.gate));

export function gateStatus(diagnostics) {
  const gates = Object.fromEntries(GATES.map((g) => [g, 'pass']));
  for (const d of diagnostics) {
    if (d.severity === 'error') gates[d.gate] = 'fail';
    else if (d.severity === 'warn' && gates[d.gate] === 'pass') gates[d.gate] = 'warn';
  }
  return { status: Object.values(gates).includes('fail') ? 'fail' : 'pass', gates };
}
