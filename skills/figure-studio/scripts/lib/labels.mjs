// Where edge labels and notes go. Both are placed after routing, on the
// skeleton, by trying a short list of positions and keeping the one that
// touches nothing else.
import { rectsOverlap, segHitsRect, inflate, dist, pointAlong, polylineLength, unionRect, rectContains, maxOf } from './util.mjs';
import { baselineOf } from './text.mjs';
import { block } from './measure.mjs';
import { portPoint, sideExtent, sideCenter } from './shapes.mjs';
import { clamp } from './util.mjs';

function setLines(b, face, x, y, align = 'center') {
  b.x = x; b.top = y;
  b.lines.forEach((l, i) => { l.x = align === 'center' ? x + (b.width - l.width) / 2 : align === 'right' ? x + b.width - l.width : x; l.y = y + baselineOf(b, face, i); });
  b.cx = x + b.width / 2;
  b.align = align;
}

const STOPS_SHORT = [[0.5, 0], [0.36, 0.4], [0.64, 0.4]];
const STOPS_MID = [...STOPS_SHORT, [0.24, 0.9], [0.76, 0.9]];
// Curves have no long straight run to slide along, so they get a fine comb of
// stops; the preference grows with the distance from the middle.
const CURVE_STOPS = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.24, 0.76, 0.18, 0.82].map((t) => [t, Math.abs(t - 0.5) * 4.2]);
const STOPS_LONG = [...STOPS_MID, [0.14, 1.4], [0.86, 1.4], [0.3, 0.7], [0.7, 0.7]];

function segmentsOf(edge) {
  const pts = edge.geometry === 'orthogonal' ? edge.points : edge.poly;
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], len = dist(a, b);
    // only nearly level or nearly upright segments take the simple above / beside placements
    if (len > 0.5) out.push({ a, b, len, horizontal: Math.abs(a[1] - b[1]) < Math.abs(a[0] - b[0]) * 0.05, vertical: Math.abs(a[0] - b[0]) < Math.abs(a[1] - b[1]) * 0.05 });
  }
  return out;
}

export function placeEdgeLabels(scene, theme, edgeLabels) {
  const m = theme.m;
  const mode = theme.edge.label; // 'on' the line (masked) or 'above' it
  const pad = m.labelPad;
  const face = theme.type.edge.face;
  const nodeRects = scene.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h }));
  const titleRects = scene.groups.filter((g) => g.titleRect).map((g) => g.titleRect);
  const placed = [];
  const frameSides = (scene.schema ?? 1) >= 2
    ? scene.groups.filter((g) => g.w > 0 && g.h > 0 && g.boundaryType !== 'lane').flatMap((g) => [[[g.x, g.y], [g.x + g.w, g.y]], [[g.x, g.y + g.h], [g.x + g.w, g.y + g.h]], [[g.x, g.y], [g.x, g.y + g.h]], [[g.x + g.w, g.y], [g.x + g.w, g.y + g.h]]])
    : [];
  const order = [...scene.edges].filter((e) => edgeLabels.has(e.id)).sort((a, b) => (b.main - a.main) || a.length - b.length);
  const candidates = new Map(), chosen = new Map();
  // Parameters (0..1 along the segment) at the centres of the stretches
  // between crossings by other edges that can hold `need` plus padding.
  function freeStretches(seg, edge, need, padAlong) {
    const horiz = seg.horizontal;
    const lo = horiz ? Math.min(seg.a[0], seg.b[0]) : Math.min(seg.a[1], seg.b[1]);
    const hi = horiz ? Math.max(seg.a[0], seg.b[0]) : Math.max(seg.a[1], seg.b[1]);
    const at = horiz ? seg.a[1] : seg.a[0];
    const cuts = [lo, hi];
    for (const other of scene.edges) {
      if (other.id === edge.id) continue;
      const pts = other.poly;
      for (let i = 0; i + 1 < pts.length; i++) {
        const p = pts[i], q = pts[i + 1];
        const [u0, u1] = horiz ? [p[1], q[1]] : [p[0], q[0]];
        if ((u0 - at) * (u1 - at) > 0 || u0 === u1) continue;
        const k = (at - u0) / (u1 - u0);
        const c = horiz ? p[0] + (q[0] - p[0]) * k : p[1] + (q[1] - p[1]) * k;
        if (c > lo && c < hi) cuts.push(c);
      }
    }
    cuts.sort((x, y) => x - y);
    const out = [];
    const len = hi - lo;
    for (let i = 0; i + 1 < cuts.length; i++) {
      if (cuts[i + 1] - cuts[i] < need + 2 * padAlong) continue;
      const mid = (cuts[i] + cuts[i + 1]) / 2;
      const along = horiz ? (seg.a[0] <= seg.b[0] ? mid - lo : hi - mid) : (seg.a[1] <= seg.b[1] ? mid - lo : hi - mid);
      if (len > 0) out.push(along / len);
    }
    return out.length > 1 || cuts.length > 2 ? out : [];
  }

  function buildCands(edge, w, h) {
    const cands = [];
    const add = (cx0, cy0, pref, kind) => cands.push({ rect: { x: cx0 - w / 2, y: cy0 - h / 2, w, h }, pref, kind });
    const segs = segmentsOf(edge);
    const total = polylineLength(edge.poly);
    if (edge.geometry === 'orthogonal' || edge.geometry === 'straight') {
      const ranked = [...segs].sort((p, q) => q.len - p.len);
      ranked.forEach((s, rankIdx) => {
        const fitsAlong = s.horizontal ? s.len >= w + 2 * pad + m.arrow.len : s.vertical ? s.len >= h + 2 * pad + m.arrow.len : s.len >= Math.max(w, h) + 2 * pad;
        const base = rankIdx * 1.5 + (fitsAlong ? 0 : 4);
        const isLast = s === segs[segs.length - 1];
        // Long runs get more stops, so a label can slide past a crossing edge
        // instead of sitting on it.
        const stops = s.len > Math.max(w, h) * 4 ? STOPS_LONG : s.len > Math.max(w, h) * 2 ? STOPS_MID : STOPS_SHORT;
        // Plus the middle of every stretch of this segment that no other edge
        // crosses and that is long enough for the label: fixed stops can all
        // land on a crossing even when there is room beside it.
        const gaps = (s.horizontal || s.vertical) ? freeStretches(s, edge, s.horizontal ? w : h, pad + m.arrow.len * 0.5) : [];
        for (const [t, tp] of [...stops, ...gaps.map((t) => [t, 0.6])]) {
          // keep clear of the arrowhead on the final segment
          const shift = isLast && s.len > 0 ? Math.min(0.12, (m.arrow.len * 0.6) / s.len) : 0;
          const tt = t - shift;
          const px = s.a[0] + (s.b[0] - s.a[0]) * tt, py = s.a[1] + (s.b[1] - s.a[1]) * tt;
          if (mode === 'on') add(px, py, base + tp, 'on');
          if (s.horizontal) {
            add(px, py - h / 2 - pad * 0.7, base + tp + (mode === 'on' ? 2.2 : 0), 'above');
            add(px, py + h / 2 + pad * 0.7, base + tp + (mode === 'on' ? 2.6 : 0.8), 'below');
            // one step further out: clears a neighbour running alongside
            add(px, py - h / 2 - pad * 2.4, base + tp + 3.4, 'above');
            add(px, py + h / 2 + pad * 2.4, base + tp + 3.8, 'below');
          } else if (s.vertical) {
            add(px + w / 2 + pad, py, base + tp + (mode === 'on' ? 2.2 : 0), 'side');
            add(px - w / 2 - pad, py, base + tp + (mode === 'on' ? 2.6 : 0.8), 'side');
            add(px + w / 2 + pad * 2.6, py, base + tp + 3.4, 'side');
            add(px - w / 2 - pad * 2.6, py, base + tp + 3.8, 'side');
          } else {
            const len = s.len, nxv = -(s.b[1] - s.a[1]) / len, nyv = (s.b[0] - s.a[0]) / len;
            const up = nyv < 0 ? 1 : -1;
            const off = Math.abs(nxv) * w / 2 + Math.abs(nyv) * h / 2 + pad * 0.8;
            add(px + nxv * off * up, py + nyv * off * up, base + tp + (mode === 'on' ? 1.2 : 0), 'beside');
            add(px - nxv * off * up, py - nyv * off * up, base + tp + (mode === 'on' ? 1.6 : 0.8), 'beside');
          }
        }
      });
    } else {
      for (const [t, tp] of CURVE_STOPS) {
        const { p, seg } = pointAlong(edge.poly, t);
        const a = edge.poly[seg], c = edge.poly[Math.min(edge.poly.length - 1, seg + 1)];
        const len = dist(a, c) || 1, nxv = -(c[1] - a[1]) / len, nyv = (c[0] - a[0]) / len;
        const up = nyv < 0 ? 1 : nyv > 0 ? -1 : 1;
        const off = Math.abs(nxv) * w / 2 + Math.abs(nyv) * h / 2 + pad * 0.9;
        if (mode === 'on') add(p[0], p[1], tp, 'on');
        add(p[0] + nxv * off * up, p[1] + nyv * off * up, tp + (mode === 'on' ? 1.5 : 0), 'beside');
        add(p[0] - nxv * off * up, p[1] - nyv * off * up, tp + (mode === 'on' ? 1.9 : 0.9), 'beside');
      }
    }
    if (!cands.length && total > 0) { const { p } = pointAlong(edge.poly, 0.5); add(p[0], p[1], 0, 'on'); }
    return cands;
  }

  for (const edge of order) {
    const b = edgeLabels.get(edge.id);
    const cands = buildCands(edge, b.width, b.height);
    candidates.set(edge.id, cands);
    const best = pick(edge, cands);
    placed.push({ edge: edge.id, rect: best.rect });
    chosen.set(edge.id, best);
  }

  // Greedy placement can box a label in with neighbours placed before it.
  // Revisit the labels that still touch something: take each out, place it
  // against everything else, and if it clashes with another label, give that
  // one a second chance too. Two sweeps settle all but genuinely crowded spots.
  for (let sweep = 0; sweep < 3; sweep++) {
    const dirty = order.filter((e) => chosen.get(e.id)?.hits > 0);
    if (!dirty.length) break;
    let improved = false;
    for (const edge of dirty) {
      const ids = [edge.id, ...chosen.get(edge.id).touching.filter((t) => t.startsWith('label:')).map((t) => t.slice(6))];
      for (const id of ids) {
        const e = scene.edges.find((x) => x.id === id);
        const before = chosen.get(id);
        if (!e || !before) continue;
        const idx = placed.findIndex((q) => q.edge === id);
        if (idx >= 0) placed.splice(idx, 1);
        const after = pick(e, candidates.get(id));
        const keep = after.score < before.score - 1e-6 ? after : before;
        if (keep !== before) improved = true;
        placed.push({ edge: id, rect: keep.rect });
        chosen.set(id, keep);
      }
      // scores of the others may have changed; refresh them cheaply
      for (const [id, c] of chosen) {
        const e = scene.edges.find((x) => x.id === id);
        const idx = placed.findIndex((q) => q.edge === id);
        const mine = placed.splice(idx, 1)[0];
        chosen.set(id, { ...c, ...score(e, c) });
        placed.push(mine);
      }
    }
    if (!improved) break;
  }

  // Last resort before reporting a clash: a one-line label that found no clear
  // spot tries itself on two lines, which often fits between parallel runs.
  for (const edge of order) {
    const cur = chosen.get(edge.id), b = edgeLabels.get(edge.id);
    if (!cur.hits || b.lines.length !== 1 || [...b.lines[0].text].length < 4) continue;
    const alt = block(theme, 'edge', b.lines[0].text, { maxWidth: b.width * 0.62, maxLines: 2 });
    if (alt.lines.length !== 2) continue;
    const idx = placed.findIndex((q) => q.edge === edge.id);
    const mine = placed.splice(idx, 1)[0];
    const altBest = pick(edge, buildCands(edge, alt.width, alt.height).map((c) => ({ ...c, pref: c.pref + 1.5 })));
    if (altBest.hits < cur.hits) {
      edgeLabels.set(edge.id, alt);
      chosen.set(edge.id, altBest);
      placed.push({ edge: edge.id, rect: altBest.rect });
    } else placed.push(mine);
  }

  for (const edge of order) {
    const best = chosen.get(edge.id);
    const b = edgeLabels.get(edge.id);
    setLines(b, face, best.rect.x, best.rect.y, 'center');
    edge.labelBox = { rect: best.rect, block: b, kind: best.kind, clear: best.hits === 0, touching: best.touching };
  }

  function score(edge, cnd) {
    const r = cnd.rect, halo = inflate(r, pad * 0.5);
    let hits = 0;
    const touching = [];
    // Schema 2: a label sitting on a frame's border reads as part of the frame.
    let soft = 0;
    for (const [a, c] of frameSides) if (segHitsRect(a, c, inflate(r, -0.6))) { soft = 2; break; }
    for (const n of nodeRects) if (rectsOverlap(halo, n)) { hits += 6; touching.push(`node:${n.id}`); }
    for (const t of titleRects) if (rectsOverlap(halo, t)) { hits += 6; touching.push('group-title'); }
    for (const p of placed) if (p.edge !== edge.id && rectsOverlap(halo, p.rect)) { hits += 6; touching.push(`label:${p.edge}`); }
    for (const other of scene.edges) {
      if (other.id === edge.id && cnd.kind === 'on') continue;
      const tight = other.id === edge.id ? inflate(r, -0.6) : halo;
      if (tight.w <= 0 || tight.h <= 0) continue;
      let crossed = false;
      for (let i = 0; i + 1 < other.poly.length && !crossed; i++) crossed = segHitsRect(other.poly[i], other.poly[i + 1], tight);
      if (crossed) { hits += other.id === edge.id ? 3 : 4; touching.push(`edge:${other.id}`); }
    }
    // Frame borders only steer the choice; they never make a label "not clear".
    return { score: (hits + soft) * 10 + cnd.pref, hits, touching };
  }

  function pick(edge, cands) {
    let best = null;
    for (const cnd of cands) {
      const sc = score(edge, cnd);
      if (!best || sc.score < best.score) best = { ...cnd, ...sc };
    }
    return best;
  }
}

// Notes: a short text beside its target with a leader line, or a tag pinned to
// the target's top edge.
export function placeNotes(fig, scene, theme, room = null) {
  const m = theme.m;
  const face = theme.type.callout.face;
  const down = scene.flow === 'down';
  const rectOf = (id) => scene.nodes.find((n) => n.id === id) ?? scene.groups.find((g) => g.id === id);
  const nodeRects = scene.nodes.map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h, id: n.id }));
  const labelRects = scene.edges.filter((e) => e.labelBox).map((e) => e.labelBox.rect);
  const titleRects = scene.groups.filter((g) => g.titleRect).map((g) => g.titleRect);
  const placed = [];
  const out = [];
  const bounds = unionRect([...scene.nodes, ...scene.groups]) ?? { x: 0, y: 0, w: 1, h: 1 };
  for (const note of fig.notes) {
    const target = rectOf(note.at);
    if (!target) continue;
    const b = block(theme, 'callout', note.text, { maxWidth: m.node.maxTextW * (note.kind === 'tag' ? 0.8 : 1), maxLines: note.kind === 'tag' ? 1 : 3 });
    if (note.kind === 'tag') {
      const padX = m.node.padX * 0.42, padY = m.node.padY * 0.22;
      const w = b.width + 2 * padX, h = b.height + 2 * padY;
      const taken = scene.edges.flatMap((e) => [e.poly[0], e.poly[e.poly.length - 1]]).filter((p) => Math.abs(p[1] - target.y) < 1.5 && p[0] > target.x && p[0] < target.x + target.w).map((p) => p[0]);
      const spots = [target.x + m.node.padX * 0.5, target.x + target.w - w - m.badge * 1.1, target.x + (target.w - w) / 2];
      const x = spots.find((sx) => taken.every((tx) => tx < sx - 2 || tx > sx + w + 2)) ?? spots[0];
      const rect = { x, y: target.y - h * 0.6, w, h };
      setLines(b, face, rect.x + padX, rect.y + padY, 'center');
      out.push({ id: note.id, at: note.at, kind: 'tag', rect, block: b, leader: null, clear: true });
      placed.push(rect);
      continue;
    }
    const w = b.width, h = b.height;
    const gap = m.rowGap * 0.62;
    // Frames around the target: a note either stays inside the innermost one or clears them all.
    const frames = scene.groups.filter((g) => g.id !== note.at && rectContains(g, target, 0.5)).sort((p, q) => p.w * p.h - q.w * q.h);
    const outer = unionRect([target, ...frames]);
    const tcx = target.x + target.w / 2, tcy = target.y + target.h / 2;
    const cands = [];
    const push = (x, y, side, pref) => cands.push({ rect: { x, y, w, h }, side, pref });
    // Inside a frame there is rarely room for a note: prefer the open space outside it.
    const levels = frames.length ? [{ box: outer, pen: 0 }, { box: target, pen: 2.4 }] : [{ box: target, pen: 0 }];
    for (const { box, pen } of levels) {
      const sides = down ? ['E', 'W', 'N', 'S'] : ['N', 'S', 'E', 'W'];
      sides.forEach((side, si) => {
        for (const [shift, sp] of [[0, 0], [0.5, 0.5], [-0.5, 0.5], [1, 1.1], [-1, 1.1]]) {
          const alongX = tcx - w / 2 + shift * (target.w / 2 + w / 2) * 0.9, alongY = tcy - h / 2 + shift * (target.h / 2 + h / 2) * 0.9;
          if (side === 'N') push(alongX, box.y - gap - h, side, pen + si * 0.7 + sp);
          if (side === 'S') push(alongX, box.y + box.h + gap, side, pen + si * 0.7 + sp);
          if (side === 'E') push(box.x + box.w + gap, alongY, side, pen + si * 0.7 + sp);
          if (side === 'W') push(box.x - gap - w, alongY, side, pen + si * 0.7 + sp);
        }
      });
    }
    let best = null;
    for (const cnd of cands) {
      const r = cnd.rect, halo = inflate(r, m.labelPad);
      let hits = 0;
      for (const n of nodeRects) if (rectsOverlap(halo, n)) hits += 6;
      for (const l of [...labelRects, ...titleRects, ...placed]) if (rectsOverlap(halo, l)) hits += 6;
      for (const e of scene.edges) for (let i = 0; i + 1 < e.poly.length; i++) if (segHitsRect(e.poly[i], e.poly[i + 1], halo)) { hits += 3; break; }
      // straddling a frame's border reads as belonging to neither side
      const wide = inflate(r, m.clearance * 0.7);
      for (const g of scene.groups) if (rectsOverlap(wide, g) && !rectContains(g, wide, 0)) hits += 4;
      const leader = leaderFor(r, target, cnd.side);
      for (const n of nodeRects) if (n.id !== note.at && segHitsRect(leader[0], leader[1], n)) hits += 5;
      for (const l of [...labelRects, ...titleRects]) if (segHitsRect(leader[0], leader[1], l)) hits += 3;
      // a note that pushes the canvas outwards costs room for everything else
      const grown = unionRect([bounds, r]);
      const growth = (grown.w - bounds.w) / Math.max(1, bounds.w) + (grown.h - bounds.h) / Math.max(1, bounds.h);
      // ...and one that pushes it past the medium's limits costs the whole figure
      if (room && (grown.w > room.w + 0.5 || grown.h > room.h + 0.5) && !(bounds.w > room.w || bounds.h > room.h)) hits += 5;
      const score = hits * 10 + cnd.pref + dist(leader[0], leader[1]) / (m.gap * 4) + growth * 2;
      if (!best || score < best.score) best = { ...cnd, score, hits, leader };
    }
    setLines(b, face, best.rect.x, best.rect.y, best.side === 'E' ? 'left' : best.side === 'W' ? 'right' : 'center');
    out.push({ id: note.id, at: note.at, kind: 'callout', rect: best.rect, block: b, leader: best.leader, side: best.side, clear: best.hits === 0 });
    placed.push(best.rect);
  }
  return out;
}

// Leader from the note's nearest edge to the target's outline.
function leaderFor(r, target, side) {
  const opposite = { N: 'S', S: 'N', E: 'W', W: 'E' }[side];
  const horizontal = side === 'E' || side === 'W';
  const [lo, hi] = target.outline ? sideExtent(target, side) : horizontal ? [target.y, target.y + target.h] : [target.x, target.x + target.w];
  const want = horizontal ? r.y + r.h / 2 : r.x + r.w / 2;
  const coord = clamp(want, lo, hi);
  const end = target.outline ? portPoint(target, side, coord) : side === 'N' ? [coord, target.y] : side === 'S' ? [coord, target.y + target.h] : side === 'W' ? [target.x, coord] : [target.x + target.w, coord];
  const start = opposite === 'S' ? [clamp(coord, r.x + r.w * 0.2, r.x + r.w * 0.8), r.y + r.h] : opposite === 'N' ? [clamp(coord, r.x + r.w * 0.2, r.x + r.w * 0.8), r.y]
    : opposite === 'W' ? [r.x, clamp(coord, r.y + r.h * 0.2, r.y + r.h * 0.8)] : [r.x + r.w, clamp(coord, r.y + r.h * 0.2, r.y + r.h * 0.8)];
  return [start, end];
}

export { setLines, sideCenter, maxOf };
