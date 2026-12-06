// Channel-Demand Pass & Post-Route Micro-Jog Eliminator.
// Estimates inter-rank / inter-lane traffic & label widths BEFORE freezing coordinates
// so large 50–150 node diagrams always have enough corridor tracks to route cleanly!
// Pure JS (Node + Browser).
import { dist, segHitsRect, inflate, simplifyPolyline } from '../lib/util.mjs';

export function estimateChannelDemand(layers, edges, edgeLabels, theme, { flow = 'right' } = {}) {
  const m = theme.m;
  const rankOf = new Map();
  layers.forEach((l, r) => l.forEach((id) => rankOf.set(id, r)));
  const nGaps = Math.max(0, layers.length - 1);
  const crossCount = Array(nGaps).fill(0);
  const maxLabelMain = Array(nGaps).fill(0);
  const horiz = flow === 'right';
  const pad = m.labelPad * 2 + m.arrow.len * 2.8;

  for (const e of edges) {
    const r0 = rankOf.get(e.from), r1 = rankOf.get(e.to);
    if (r0 === undefined || r1 === undefined || r0 === r1) continue;
    const lo = Math.min(r0, r1), hi = Math.max(r0, r1);
    for (let g = lo; g < hi; g++) crossCount[g]++;
    if (hi - lo === 1 && edgeLabels?.has(e.id)) {
      const lb = edgeLabels.get(e.id);
      const dim = horiz ? lb.width : lb.height;
      maxLabelMain[lo] = Math.max(maxLabelMain[lo], dim + pad);
    }
  }

  return Array.from({ length: nGaps }, (_, g) => {
    // Reserve room for parallel vertical/horizontal tracks when many edges cross this channel
    const trackDemand = Math.max(0, crossCount[g] - 2) * (m.lineGap * 0.85) + m.gap;
    return Math.max(m.gap, maxLabelMain[g], Math.min(trackDemand, m.gap * 3.4));
  });
}

// Eliminate tiny orthogonal interior jogs (< minJog) when sliding one segment straightens the kink cleanly.
export function eliminateMicroJogs(points, obstacles, minJog = 8, clearance = 4) {
  if (!points || points.length < 4) return points;
  let pts = points.map((p) => [p[0], p[1]]);
  for (let pass = 0; pass < 2; pass++) {
    let changed = false;
    for (let i = 1; i + 2 < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2];
      const segLen = dist(p1, p2);
      if (segLen >= minJog || segLen < 1e-4) continue;
      // Only slide interior segments (keep port endpoints pts[0] and pts[last] pinned unless i > 1 and i+2 < pts.length-1)
      if (i === 1 || i + 2 === pts.length - 1) continue;
      const horiz = Math.abs(p1[1] - p2[1]) < 0.05;
      // Try snapping p1..p2 by collapsing p0-p1 into p2-p3's line
      const cand = pts.map((q) => [q[0], q[1]]);
      if (horiz) {
        cand[i - 1][0] = p2[0];
        cand[i][0] = p2[0];
      } else {
        cand[i - 1][1] = p2[1];
        cand[i][1] = p2[1];
      }
      const simplified = simplifyPolyline(cand);
      const hit = obstacles.some((obs) => {
        const z = inflate(obs, clearance * 0.6);
        for (let k = 0; k + 1 < simplified.length; k++) {
          if (segHitsRect(simplified[k], simplified[k + 1], z)) return true;
        }
        return false;
      });
      if (!hit) {
        pts = simplified;
        changed = true;
        break;
      }
    }
    if (!changed) break;
  }
  return pts;
}
