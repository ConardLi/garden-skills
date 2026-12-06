// Compound Sugiyama Layered Graph Layout Engine.
// 1. Greedy Feedback Arc Set cycle removal (reverses back-edges into feedback edges)
// 2. Compound Rank Assignment (longest-path + rank pull-tight + mainPath & stage pins)
// 3. Multi-Sweep Barycenter Crossing Minimization (respecting group/boundary contiguity)
// 4. Brandes-Kopf inspired median/spine coordinate alignment
// Pure JS (Node + Browser).
import { maxOf, minOf, sum, snap } from '../lib/util.mjs';

export function removeCyclesGreedy(nodeIds, edges, mainPath = []) {
  const index = new Map(nodeIds.map((id, i) => [id, i]));
  const mainPos = new Map(mainPath.map((id, i) => [id, i]));
  const adj = new Map(nodeIds.map((id) => [id, []]));
  const inDeg = new Map(nodeIds.map((id) => [id, 0]));
  const outDeg = new Map(nodeIds.map((id) => [id, 0]));

  // `weight`: how many real edges a lifted edge stands for. Breaking a cycle
  // between two zones should reverse the thinner direction, not whichever
  // pair was declared first.
  for (const e of edges) {
    if (!index.has(e.from) || !index.has(e.to) || e.from === e.to) continue;
    const w = Math.max(1, Math.round(e.weight ?? 1));
    for (let k = 0; k < w; k++) adj.get(e.from).push(e.to);
    outDeg.set(e.from, outDeg.get(e.from) + w);
    inDeg.set(e.to, inDeg.get(e.to) + w);
  }

  // Eades-Lin-Smyth greedy FAS heuristic preserving mainPath & authored tie-breaks
  const remaining = new Set(nodeIds);
  const left = [];
  const right = [];
  while (remaining.size) {
    let progressed = false;
    for (const id of [...remaining]) {
      if (outDeg.get(id) === 0) {
        right.unshift(id);
        remaining.delete(id);
        for (const u of remaining) {
          const count = adj.get(u).filter((v) => v === id).length;
          if (count) outDeg.set(u, outDeg.get(u) - count);
        }
        progressed = true;
      }
    }
    for (const id of [...remaining]) {
      if (inDeg.get(id) === 0) {
        left.push(id);
        remaining.delete(id);
        for (const v of adj.get(id)) {
          if (remaining.has(v)) inDeg.set(v, inDeg.get(v) - 1);
        }
        progressed = true;
      }
    }
    if (!progressed && remaining.size) {
      let best = null;
      let bestScore = -Infinity;
      for (const id of remaining) {
        const mpBonus = mainPos.has(id) ? (mainPath.length - mainPos.get(id)) * 5 : 0;
        const score = (outDeg.get(id) - inDeg.get(id)) * 10 + mpBonus - index.get(id) * 0.01;
        if (score > bestScore) { bestScore = score; best = id; }
      }
      left.push(best);
      remaining.delete(best);
      for (const v of adj.get(best)) if (remaining.has(v)) inDeg.set(v, inDeg.get(v) - 1);
      for (const u of remaining) {
        const count = adj.get(u).filter((v) => v === best).length;
        if (count) outDeg.set(u, outDeg.get(u) - count);
      }
    }
  }

  const order = [...left, ...right];
  // Enforce mainPath relative order if mainPath has >= 2 nodes
  const mpInOrder = mainPath.filter((id) => index.has(id));
  if (mpInOrder.length >= 2) {
    const slots = order.map((id, i) => (mpInOrder.includes(id) ? i : -1)).filter((i) => i >= 0);
    slots.forEach((slot, k) => { order[slot] = mpInOrder[k]; });
  }
  const pos = new Map(order.map((id, i) => [id, i]));
  const dagEdges = [];
  const reversedIds = new Set();
  for (const e of edges) {
    if (!pos.has(e.from) || !pos.has(e.to) || e.from === e.to) continue;
    if (e.kind === 'feedback') {
      reversedIds.add(e.id);
      if (pos.get(e.from) > pos.get(e.to)) dagEdges.push({ ...e, u: e.to, v: e.from, reversed: true });
      else dagEdges.push({ ...e, u: e.from, v: e.to, reversed: false });
    } else if (pos.get(e.from) < pos.get(e.to)) {
      dagEdges.push({ ...e, u: e.from, v: e.to, reversed: false });
    } else {
      reversedIds.add(e.id);
      dagEdges.push({ ...e, u: e.to, v: e.from, reversed: true });
    }
  }
  return { order, dagEdges, reversedIds };
}

export function assignRanks(nodeIds, dagEdges, { mainPath = [], pinRank = null, groupOf = null } = {}) {
  const preds = new Map(nodeIds.map((id) => [id, []]));
  const succs = new Map(nodeIds.map((id) => [id, []]));
  for (const e of dagEdges) {
    if (e.kind === 'skip') continue; // skip edges don't force artificial intermediate empty ranks unless needed
    preds.get(e.v).push(e.u);
    succs.get(e.u).push(e.v);
  }
  // Ensure mainPath consecutive pairs advance rank
  for (let i = 0; i + 1 < mainPath.length; i++) {
    const a = mainPath[i], b = mainPath[i + 1];
    if (preds.has(a) && preds.has(b) && !preds.get(b).includes(a) && !preds.get(a).includes(b)) {
      preds.get(b).push(a);
      succs.get(a).push(b);
    }
  }

  // Topological sort on strict DAG
  const inDeg = new Map(nodeIds.map((id) => [id, preds.get(id).length]));
  const queue = nodeIds.filter((id) => inDeg.get(id) === 0);
  const topo = [];
  while (queue.length) {
    const u = queue.shift();
    topo.push(u);
    for (const v of succs.get(u)) {
      inDeg.set(v, inDeg.get(v) - 1);
      if (inDeg.get(v) === 0) queue.push(v);
    }
  }
  for (const id of nodeIds) if (!topo.includes(id)) topo.push(id);

  const rank = new Map();
  for (const id of topo) {
    const pinned = pinRank?.get(id);
    const ps = preds.get(id).filter((p) => rank.has(p));
    const base = ps.length ? maxOf(ps, (p) => rank.get(p) + 1) : 0;
    rank.set(id, pinned !== undefined ? Math.max(base, pinned) : base);
  }

  // Pull-tight pass (Network-Simplex style slack reduction): pull floating source/side nodes closer to their consumers
  const onMain = new Set(mainPath);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = topo.length - 1; i >= 0; i--) {
      const id = topo[i];
      if (onMain.has(id) || pinRank?.has(id)) continue;
      const ps = preds.get(id);
      const ss = succs.get(id);
      if (!ps.length && ss.length) {
        const minSucc = minOf(ss, (s) => rank.get(s));
        if (Number.isFinite(minSucc) && minSucc - 1 > rank.get(id)) {
          rank.set(id, minSucc - 1);
        }
      }
    }
  }

  // Compact empty ranks so there are no dead gaps
  const usedRanks = [...new Set(rank.values())].sort((a, b) => a - b);
  const remap = new Map(usedRanks.map((r, i) => [r, i]));
  for (const [id, r] of rank) rank.set(id, remap.get(r));

  void groupOf;
  return rank;
}

function layerCrossings(layerA, layerB, edgesBetween) {
  if (layerA.length <= 1 || layerB.length <= 1 || edgesBetween.length <= 1) return 0;
  const posA = new Map(layerA.map((id, i) => [id, i]));
  const posB = new Map(layerB.map((id, i) => [id, i]));
  const pairs = edgesBetween
    .filter((e) => posA.has(e.u) && posB.has(e.v))
    .map((e) => [posA.get(e.u), posB.get(e.v)])
    .sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  let crossings = 0;
  for (let i = 0; i < pairs.length; i++) {
    for (let j = i + 1; j < pairs.length; j++) {
      if (pairs[i][0] < pairs[j][0] && pairs[i][1] > pairs[j][1]) crossings++;
    }
  }
  return crossings;
}

// Keep nodes sharing the same innermost group contiguous within each rank so
// group/boundary frames never wrap around non-member intruders!
function clusterOrder(layer, weightOf, groupOf, mainSet) {
  if (!groupOf) {
    return [...layer].sort((a, b) => weightOf(a) - weightOf(b));
  }
  const clusters = new Map();
  for (const id of layer) {
    const g = groupOf(id) ?? `__solo_${id}`;
    if (!clusters.has(g)) clusters.set(g, []);
    clusters.get(g).push(id);
  }
  const clusterList = [];
  for (const [g, members] of clusters) {
    members.sort((a, b) => {
      const ma = mainSet.has(a) ? 0 : 1, mb = mainSet.has(b) ? 0 : 1;
      return weightOf(a) - weightOf(b) || ma - mb;
    });
    const avg = sum(members, (m) => weightOf(m)) / members.length;
    const hasMain = members.some((m) => mainSet.has(m));
    clusterList.push({ g, members, avg, hasMain });
  }
  clusterList.sort((a, b) => a.avg - b.avg);
  return clusterList.flatMap((c) => c.members);
}

// keepDummies: return the layers WITH the virtual nodes of long edges (ids
// `__dummy_*`) and attach `.unitEdges` (one edge per rank step), so coordinate
// assignment can reserve a corridor for every edge that spans several ranks.
// tieOrder: Map id -> declaration index; nodes with equal barycenters (e.g.
// siblings) then keep the order the author wrote them in.
export function minimizeCrossingsBarycenter(layers, dagEdges, { mainPath = [], groupOf = null, sweeps = 10, keepDummies = false, tieOrder = null } = {}) {
  const nLayers = layers.length;
  const bestLayers = layers.map((l) => [...l]);
  const cur = layers.map((l) => [...l]);
  const mainSet = new Set(mainPath);
  const origIdx = new Map();
  cur.forEach((l) => l.forEach((id, i) => origIdx.set(id, i)));

  // Insert virtual dummy nodes for long edges spanning > 1 rank so multi-rank crossings are minimized too!
  const rankOf = new Map();
  cur.forEach((l, r) => l.forEach((id) => rankOf.set(id, r)));
  const unitEdges = [];
  let dummyCount = 0;
  for (const e of dagEdges) {
    const r0 = rankOf.get(e.u), r1 = rankOf.get(e.v);
    if (r0 === undefined || r1 === undefined || r0 === r1) continue;
    const lo = Math.min(r0, r1), hi = Math.max(r0, r1);
    let prev = r0 < r1 ? e.u : e.v;
    const end = r0 < r1 ? e.v : e.u;
    const gCommon = groupOf ? (groupOf(e.u) === groupOf(e.v) ? groupOf(e.u) : null) : null;
    for (let r = lo + 1; r < hi; r++) {
      const dId = `__dummy_${dummyCount++}`;
      cur[r].push(dId);
      origIdx.set(dId, cur[r].length - 1);
      unitEdges.push({ u: prev, v: dId, rankLo: r - 1 });
      prev = dId;
    }
    unitEdges.push({ u: prev, v: end, rankLo: hi - 1 });
  }

  const byRankLo = Array.from({ length: Math.max(0, nLayers - 1) }, () => []);
  for (const e of unitEdges) if (byRankLo[e.rankLo]) byRankLo[e.rankLo].push(e);

  const totalCrossings = (state) => {
    let total = 0;
    for (let r = 0; r + 1 < state.length; r++) total += layerCrossings(state[r], state[r + 1], byRankLo[r]);
    return total;
  };

  let bestScore = totalCrossings(cur);
  const saveBest = () => {
    for (let r = 0; r < nLayers; r++) {
      bestLayers[r] = keepDummies ? [...cur[r]] : cur[r].filter((id) => !String(id).startsWith('__dummy_'));
    }
  };
  saveBest();

  const groupLookup = groupOf ? (id) => (String(id).startsWith('__dummy_') ? null : groupOf(id)) : null;

  for (let s = 0; s < sweeps; s++) {
    if (s % 2 === 0) {
      // Forward sweep (left -> right / top -> bottom)
      for (let r = 1; r < nLayers; r++) {
        const prevPos = new Map(cur[r - 1].map((id, i) => [id, i]));
        const curPos = new Map(cur[r].map((id, i) => [id, i]));
        const weight = (id) => {
          const nbrs = byRankLo[r - 1].filter((e) => e.v === id).map((e) => prevPos.get(e.u)).filter((v) => v !== undefined);
          if (!nbrs.length) return curPos.get(id) + origIdx.get(id) * 1e-4;
          return sum(nbrs) / nbrs.length + (tieOrder?.get(id) ?? origIdx.get(id)) * 1e-4;
        };
        cur[r] = clusterOrder(cur[r], weight, groupLookup, mainSet);
      }
    } else {
      // Backward sweep
      for (let r = nLayers - 2; r >= 0; r--) {
        const nextPos = new Map(cur[r + 1].map((id, i) => [id, i]));
        const curPos = new Map(cur[r].map((id, i) => [id, i]));
        const weight = (id) => {
          const nbrs = byRankLo[r].filter((e) => e.u === id).map((e) => nextPos.get(e.v)).filter((v) => v !== undefined);
          if (!nbrs.length) return curPos.get(id) + origIdx.get(id) * 1e-4;
          return sum(nbrs) / nbrs.length + (tieOrder?.get(id) ?? origIdx.get(id)) * 1e-4;
        };
        cur[r] = clusterOrder(cur[r], weight, groupLookup, mainSet);
      }
    }
    const sc = totalCrossings(cur);
    if (sc < bestScore) {
      bestScore = sc;
      saveBest();
      if (bestScore === 0) break;
    }
  }

  if (keepDummies) {
    // Transpose refinement (Gansner et al. 1993): swap neighbours within a rank
    // while that strictly lowers crossings with both adjacent ranks. Barycenter
    // ordering alone leaves many local crossings on dense graphs.
    const up = new Map(), down = new Map();
    for (const e of unitEdges) {
      if (!down.has(e.u)) down.set(e.u, []);
      if (!up.has(e.v)) up.set(e.v, []);
      down.get(e.u).push(e.v);
      up.get(e.v).push(e.u);
    }
    const pos = new Map();
    const index = (r) => bestLayers[r].forEach((id, i) => pos.set(id, i));
    bestLayers.forEach((_, r) => index(r));
    // crossings between the edges of a (left) and b (right) towards one side
    const pairCross = (a, b, nb) => {
      const na = nb.get(a), nbb = nb.get(b);
      if (!na || !nbb) return 0;
      let n = 0;
      for (const x of na) { const px = pos.get(x); for (const y of nbb) if (px > pos.get(y)) n++; }
      return n;
    };
    const cost = (a, b) => pairCross(a, b, up) + pairCross(a, b, down);
    let improved = true;
    for (let pass = 0; pass < 12 && improved; pass++) {
      improved = false;
      for (let r = 0; r < nLayers; r++) {
        const L = bestLayers[r];
        for (let i = 0; i + 1 < L.length; i++) {
          const a = L[i], b = L[i + 1];
          if (groupLookup && groupLookup(a) !== groupLookup(b)) continue;
          if (cost(b, a) < cost(a, b)) {
            L[i] = b; L[i + 1] = a;
            pos.set(a, i + 1); pos.set(b, i);
            improved = true;
          }
        }
      }
    }
    bestLayers.unitEdges = unitEdges;
    bestLayers.crossings = totalCrossings(bestLayers);
  }
  return bestLayers;
}

// Brandes-Kopf style cross-axis coordinate alignment:
// Keeps mainPath straight at y=0 (or x=0), centers parents/children symmetrically,
// and enforces minimum sibling separation + group padding!
export function alignLayerCoordinates(layers, boxes, dagEdges, {
  flow = 'right',
  mainPath = [],
  gapMain = 42,
  gapCross = 28,
  grid = 0.5,
  extraMainGap = [],
  groupOf = null,
  groupPad = 16,
  isDummy = null,      // id => true for a long-edge corridor slot
  dummyGap = 8,        // spacing between two corridors running side by side
} = {}) {
  const horiz = flow === 'right';
  // A corridor beside a box needs less than a full sibling gap; two corridors
  // need only enough room for two separate lines.
  const sepGap = (a, b) => {
    if (!isDummy) return gapCross;
    const da = isDummy(a), db = isDummy(b);
    return da && db ? dummyGap : da || db ? Math.max(dummyGap, gapCross * 0.5) : gapCross;
  };
  const mainDim = (b) => (horiz ? b.w : b.h);
  const crossDim = (b) => (horiz ? b.h : b.w);

  // Main-axis rank coordinates
  const rankSize = layers.map((layer) => maxOf(layer, (id) => mainDim(boxes.get(id)), 0));
  const rankStart = [];
  let cursorMain = 0;
  for (let r = 0; r < layers.length; r++) {
    rankStart.push(cursorMain);
    cursorMain += rankSize[r] + Math.max(gapMain, extraMainGap[r] ?? 0);
  }

  // Cross-axis initial centered placement with extra gap when group changes
  const crossCenter = new Map();
  const mainSet = new Set(mainPath);

  for (let r = 0; r < layers.length; r++) {
    const layer = layers[r];
    if (!layer.length) continue;
    let offset = 0;
    const rel = [];
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i];
      const b = boxes.get(id);
      const half = crossDim(b) / 2;
      if (i > 0) {
        const prevId = layer[i - 1];
        const gChanged = groupOf && groupOf(prevId) !== groupOf(id) && (groupOf(prevId) || groupOf(id));
        offset += sepGap(prevId, id) + (gChanged ? groupPad * 1.35 : 0);
      }
      offset += half;
      rel.push(offset);
      offset += half;
    }
    // Anchor mainPath node at cross=0 if present; otherwise center layer around 0
    const mainIdx = layer.findIndex((id) => mainSet.has(id));
    const shift = mainIdx >= 0 ? -rel[mainIdx] : -offset / 2;
    layer.forEach((id, i) => crossCenter.set(id, rel[i] + shift));
  }

  // Iterative median/barycenter relaxation while strictly preserving non-overlap & mainPath=0
  const rankOf = new Map();
  layers.forEach((l, r) => l.forEach((id) => rankOf.set(id, r)));
  const nbrsOf = new Map(layers.flat().map((id) => [id, []]));
  for (const e of dagEdges) {
    if (!rankOf.has(e.u) || !rankOf.has(e.v)) continue;
    if (Math.abs(rankOf.get(e.u) - rankOf.get(e.v)) <= 2) {
      nbrsOf.get(e.u).push(e.v);
      nbrsOf.get(e.v).push(e.u);
    }
  }

  for (let iter = 0; iter < 16; iter++) {
    const forward = iter % 2 === 0;
    const indices = forward ? layers.map((_, i) => i) : layers.map((_, i) => layers.length - 1 - i);
    for (const r of indices) {
      const layer = layers[r];
      if (!layer.length) continue;
      for (const id of layer) {
        if (mainSet.has(id)) { crossCenter.set(id, 0); continue; }
        const ns = nbrsOf.get(id);
        if (!ns.length) continue;
        const target = sum(ns, (n) => crossCenter.get(n)) / ns.length;
        crossCenter.set(id, crossCenter.get(id) * 0.35 + target * 0.65);
      }
      // Project the layer onto its spacing constraints with the least total
      // movement (weighted isotonic regression, pool-adjacent-violators). A
      // one-sided push lets whole ranks drift; this keeps every node as close
      // as possible to where its neighbours pull it. MainPath nodes stay at 0.
      const minSep = (i) => {
        const a = layer[i], b = layer[i + 1];
        const gChanged = groupOf && groupOf(a) !== groupOf(b) && (groupOf(a) || groupOf(b));
        return crossDim(boxes.get(a)) / 2 + crossDim(boxes.get(b)) / 2 + sepGap(a, b) + (gChanged ? groupPad * 1.35 : 0);
      };
      const offs = [0];
      for (let i = 1; i < layer.length; i++) offs.push(offs[i - 1] + minSep(i - 1));
      const blocks = [];
      for (let i = 0; i < layer.length; i++) {
        const id = layer[i];
        const w = mainSet.has(id) ? 1e6 : nbrsOf.get(id).length ? 1 : 0.25;
        const t = (mainSet.has(id) ? 0 : crossCenter.get(id)) - offs[i];
        blocks.push({ w, wt: w * t, from: i, to: i });
        while (blocks.length > 1 && blocks[blocks.length - 2].wt / blocks[blocks.length - 2].w > blocks[blocks.length - 1].wt / blocks[blocks.length - 1].w) {
          const b = blocks.pop(), a = blocks[blocks.length - 1];
          a.w += b.w; a.wt += b.wt; a.to = b.to;
        }
      }
      for (const b of blocks) for (let i = b.from; i <= b.to; i++) crossCenter.set(layer[i], b.wt / b.w + offs[i]);
    }
  }

  // Assign final snapped (x, y) normalized to start at >= 0
  const coords = new Map();
  let minX = Infinity, minY = Infinity;
  for (let r = 0; r < layers.length; r++) {
    for (const id of layers[r]) {
      const b = boxes.get(id);
      const mCoord = rankStart[r] + (rankSize[r] - mainDim(b)) / 2;
      const cCoord = crossCenter.get(id) - crossDim(b) / 2;
      const x = snap(horiz ? mCoord : cCoord, grid);
      const y = snap(horiz ? cCoord : mCoord, grid);
      coords.set(id, { x, y });
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
    }
  }
  let maxX = 0, maxY = 0;
  for (const [id, p] of coords) {
    p.x = snap(p.x - minX, grid);
    p.y = snap(p.y - minY, grid);
    const b = boxes.get(id);
    b.x = p.x;
    b.y = p.y;
    maxX = Math.max(maxX, p.x + b.w);
    maxY = Math.max(maxY, p.y + b.h);
  }
  return { coords, width: maxX, height: maxY, layers };
}
