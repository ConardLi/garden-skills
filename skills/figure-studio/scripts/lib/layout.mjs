// Container layout. The model gives order, membership and intent; this module
// turns that into positions for one style at one size. No coordinates ever
// come from the structure file, so the same figure can be re-solved for any
// style or medium.
//
// A figure is a tree of boxes. Leaves are nodes, containers are groups, and
// each container places its children on a small grid of ranks (along the flow)
// and lanes (across it). `pattern` picks how the root container is arranged.
import { maxOf, sum, range, snap, unionRect } from './util.mjs';
import { measureNode, uniformize, finishNode, edgeLabelBlock, groupTitleBlock, block } from './measure.mjs';
import { baselineOf } from './text.mjs';
import { leavesOf } from './ir.mjs';

const RANKING = new Set(['flow', 'async', 'contains']);

// ---------- context ----------

function buildContext(fig, theme, opts) {
  const flow = opts.flow ?? fig.flow;
  const nodes = new Map(fig.nodes.map((n) => [n.id, measureNode(n, theme, flow)]));
  const firstLeaf = new Map();
  for (const g of fig.groups) firstLeaf.set(g.id, Math.min(...leavesOf(fig, g.id).map((id) => fig.nodeById.get(id).index)));
  const orderOf = (id) => (fig.nodeById.has(id) ? fig.nodeById.get(id).index : firstLeaf.get(id) ?? 0);
  const parentOf = (id) => (fig.nodeById.get(id) ?? fig.groupById.get(id))?.parent ?? null;
  const containers = new Map();
  const make = (id, group) => ({ id, group, children: [], isRoot: !group });
  const root = make('#root', null);
  containers.set(root.id, root);
  for (const g of fig.groups) containers.set(g.id, make(g.id, g));
  for (const g of fig.groups) containers.get(g.parent ?? '#root').children.push(g.id);
  for (const n of fig.nodes) containers.get(n.parent ?? '#root').children.push(n.id);
  for (const c of containers.values()) c.children.sort((a, b) => orderOf(a) - orderOf(b));
  const edgeLabels = new Map(fig.edges.filter((e) => e.label).map((e) => [e.id, edgeLabelBlock(theme, e.label)]));
  // The direct child of container `c` that holds `id`, or null when `id` lives elsewhere.
  const childIn = (c, id) => {
    for (let cur = id; cur; cur = parentOf(cur)) if ((parentOf(cur) ?? '#root') === c.id) return cur;
    return null;
  };
  return { fig, theme, m: theme.m, opts, flow, nodes, containers, root, orderOf, parentOf, childIn, edgeLabels, boxes: new Map() };
}

// Edges of the figure seen from inside container `c`: endpoints lifted to c's direct children.
function liftedEdges(c, ctx) {
  const out = [];
  for (const e of ctx.fig.edges) {
    const a = ctx.childIn(c, e.from), b = ctx.childIn(c, e.to);
    if (a && b && a !== b) out.push({ a, b, e });
  }
  return out;
}

// ---------- grid placement ----------
// Screen-space grid: columns along x, rows along y. Items align on their anchor
// lines, so a main path stays straight through boxes of different heights.

function placeGrid(items, cells, { gapX, gapY, needX = [], needY = [], bandRows = null, bandGap = 0, minW = 0, stretch = false }) {
  const ncols = maxOf(items, (it) => cells.get(it.id).col, -1) + 1;
  const nrows = maxOf(items, (it) => cells.get(it.id).row, -1) + 1;
  const ax = (it) => it.anchorX ?? it.w / 2, ay = (it) => it.anchorY ?? it.h / 2;
  const colL = Array(ncols).fill(0), colR = Array(ncols).fill(0), rowA = Array(nrows).fill(0), rowB = Array(nrows).fill(0);
  for (const it of items) {
    const { col, row } = cells.get(it.id);
    colL[col] = Math.max(colL[col], ax(it)); colR[col] = Math.max(colR[col], it.w - ax(it));
    rowA[row] = Math.max(rowA[row], ay(it)); rowB[row] = Math.max(rowB[row], it.h - ay(it));
  }
  const gx = range(Math.max(0, ncols - 1)).map((i) => Math.max(gapX, needX[i] ?? 0));
  const gy = range(Math.max(0, nrows - 1)).map((i) => Math.max(gapY, needY[i] ?? 0) + (bandRows?.has(i) ? bandGap : 0));
  let width = sum(colL) + sum(colR) + sum(gx);
  if (minW > width && ncols > 0) {
    const extra = (minW - width) / ncols;
    for (let c = 0; c < ncols; c++) { colL[c] += extra / 2; colR[c] += extra / 2; }
    width = minW;
    if (stretch) {
      for (const it of items) {
        if (!it.resizable) continue;
        const { col } = cells.get(it.id);
        it.w = colL[col] + colR[col]; it.anchorX = undefined;
      }
    }
  }
  const colX = [], rowY = [];
  for (let c = 0, x = 0; c < ncols; c++) { colX.push(x); x += colL[c] + colR[c] + (gx[c] ?? 0); }
  for (let r = 0, y = 0; r < nrows; r++) { rowY.push(y); y += rowA[r] + rowB[r] + (gy[r] ?? 0); }
  const pos = new Map();
  for (const it of items) {
    const { col, row } = cells.get(it.id);
    pos.set(it.id, { x: colX[col] + colL[col] - ax(it), y: rowY[row] + rowA[row] - ay(it) });
  }
  const height = sum(rowA) + sum(rowB) + sum(gy);
  return { pos, width, height, colLine: (c) => colX[c] + colL[c], rowLine: (r) => rowY[r] + rowA[r], colSpan: (c) => [colX[c], colX[c] + colL[c] + colR[c]], rowSpan: (r) => [rowY[r], rowY[r] + rowA[r] + rowB[r]], ncols, nrows };
}

// ---------- flow arrangement: ranks and lanes ----------

function mainChain(ids, ranking, pos, ctx) {
  const hint = [];
  for (const id of ctx.fig.mainPath) {
    const item = ids.find((it) => it === id || leavesOf(ctx.fig, it).includes(id));
    if (item && hint[hint.length - 1] !== item && !hint.includes(item)) hint.push(item);
  }
  if (hint.length >= 2) return hint;
  if (!ranking.length) return [...ids];
  // Longest path in reading order; among equally long alternatives take the
  // middle one, so a symmetric fan stays symmetric around the main line.
  const preds = new Map(ids.map((id) => [id, []]));
  for (const { lo, hi } of ranking) preds.get(hi).push(lo);
  const len = new Map(), via = new Map();
  for (const id of ids) {
    const ps = preds.get(id);
    const best = maxOf(ps, (p) => len.get(p), 0);
    len.set(id, best + 1);
    const tied = ps.filter((p) => len.get(p) === best).sort((a, b) => pos.get(a) - pos.get(b));
    via.set(id, tied.length ? tied[Math.floor((tied.length - 1) / 2)] : null);
  }
  const longest = maxOf(ids, (id) => len.get(id));
  const ends = ids.filter((id) => len.get(id) === longest);
  const chain = [];
  for (let cur = ends[Math.floor((ends.length - 1) / 2)]; cur; cur = via.get(cur)) chain.unshift(cur);
  if (hint.length === 1 && !chain.includes(hint[0])) return hint;
  return chain;
}

function flowCells(c, ctx, dir) {
  const fig = ctx.fig;
  const ids = [...c.children];
  const lifted = liftedEdges(c, ctx);
  // Reading order, with main-path items taking their slots in main-path order.
  let order = [...ids];
  const hinted = fig.mainPath.map((id) => ctx.childIn(c, id)).filter((v, i, arr) => v && arr.indexOf(v) === i);
  if (hinted.length >= 2) {
    const slots = order.map((id, i) => (hinted.includes(id) ? i : -1)).filter((i) => i >= 0);
    slots.forEach((slot, i) => { order[slot] = hinted[i]; });
  }
  const pos = new Map(order.map((id, i) => [id, i]));
  const orient = ({ a, b, e }) => (pos.get(a) < pos.get(b) ? { lo: a, hi: b, e } : { lo: b, hi: a, e });
  const ranking = lifted.filter(({ e }) => RANKING.has(e.kind)).map(orient);
  const loose = lifted.filter(({ e }) => !RANKING.has(e.kind)).map(orient);
  const chain = mainChain(order, ranking, pos, ctx);
  const onChain = new Set(chain);
  const sides = order.filter((id) => !onChain.has(id));
  const predsOf = (id, set = ranking) => set.filter((r) => r.hi === id).map((r) => r.lo);
  const succsOf = (id, set = ranking) => set.filter((r) => r.lo === id).map((r) => r.hi);

  // Ranks. Chain items sit one rank apart. A side item shares the rank of the
  // chain item it hangs off (a store sits directly under its owner), moves one
  // rank per step along its own branch, and pushes the chain apart only when a
  // branch is too long to fit underneath.
  const chainRank = chain.map((_, i) => i);
  let rank;
  for (let attempt = 0; attempt <= ids.length + 2; attempt++) {
    rank = new Map(chain.map((id, i) => [id, chainRank[i]]));
    let shift = null;
    for (let pass = 0; pass <= sides.length && !shift; pass++) {
      let changed = false;
      for (const x of sides) {
        if (rank.has(x)) continue;
        const P = predsOf(x).filter((p) => rank.has(p)), S = succsOf(x).filter((s) => rank.has(s));
        if (!P.length && !S.length) continue;
        const lo = P.length ? maxOf(P, (p) => rank.get(p) + (onChain.has(p) ? 0 : 1)) : -Infinity;
        const hi = S.length ? Math.min(...S.map((s) => rank.get(s) - (onChain.has(s) ? 0 : 1))) : Infinity;
        let r;
        if (!P.length) r = hi;
        else if (S.length && hi - lo >= 2 && chain.some((ch) => rank.get(ch) > lo && rank.get(ch) < hi)) r = lo + 1;
        else r = lo;
        if (r > hi) {
          const blocker = S.filter((s) => onChain.has(s)).sort((a, b) => rank.get(a) - rank.get(b))[0];
          if (blocker) { shift = { from: chain.indexOf(blocker), by: r - rank.get(blocker) }; break; }
        }
        rank.set(x, r);
        changed = true;
      }
      if (!changed) break;
    }
    if (!shift) break;
    for (let i = shift.from; i < chainRank.length; i++) chainRank[i] += shift.by;
  }
  // Items only reachable through skip or feedback edges hang off their neighbour;
  // items with no edges at all extend the line in reading order.
  for (const x of sides) {
    if (rank.has(x)) continue;
    const near = [...predsOf(x, loose), ...succsOf(x, loose)].find((o) => rank.has(o));
    rank.set(x, near !== undefined ? rank.get(near) : maxOf([...rank.values()], (v) => v, -1) + 1);
    if (near === undefined) onChain.add(x);
  }
  const minRank = Math.min(...rank.values());
  for (const [id, r] of rank) rank.set(id, r - minRank);

  // Lanes. Lane 0 is the main line. Side items go below it when they come after
  // the chain item of their rank in reading order, above when before.
  const lane = new Map();
  const taken = new Set();
  const key = (r, l) => `${r},${l}`;
  for (const id of order) if (onChain.has(id)) { lane.set(id, 0); taken.add(key(rank.get(id), 0)); }
  const chainRanks = [...onChain].map((id) => rank.get(id)).sort((a, b) => a - b);
  for (let i = 0; i + 1 < chainRanks.length; i++) for (let r = chainRanks[i] + 1; r < chainRanks[i + 1]; r++) taken.add(key(r, 0));
  const mirror = ctx.opts.mirror ? -1 : 1;
  const sideHint = (x) => {
    for (const leaf of [x, ...leavesOf(fig, x)]) {
      const h = fig.hints.side[leaf];
      if (!h) continue;
      const of = ctx.childIn(c, h.of);
      if (of && of !== x && lane.has(of)) return { of, where: h.where };
    }
    return null;
  };
  const pending = [...sides.filter((x) => !lane.has(x))];
  for (let guard = 0; pending.length && guard < 4 * ids.length + 4; guard++) {
    const x = pending.shift();
    const r = rank.get(x);
    const hint = sideHint(x);
    let want = null, sign = 0;
    if (hint) {
      const across = dir === 'right' ? { above: -1, below: 1 } : { left: -1, right: 1 };
      const along = dir === 'right' ? { left: -1, right: 1 } : { above: -1, below: 1 };
      if (hint.where in across) { rank.set(x, rank.get(hint.of)); sign = across[hint.where]; want = lane.get(hint.of) + sign; }
      else { rank.set(x, Math.max(0, rank.get(hint.of) + along[hint.where])); want = lane.get(hint.of); sign = want >= 0 ? 1 : -1; }
    } else {
      const branchMate = [...predsOf(x), ...succsOf(x)].find((o) => !onChain.has(o) && lane.has(o) && Math.abs(rank.get(o) - r) === 1);
      const unplacedMate = [...predsOf(x)].some((o) => !onChain.has(o) && !lane.has(o));
      if (branchMate === undefined && unplacedMate && guard < 2 * ids.length) { pending.push(x); continue; }
      if (branchMate !== undefined) { want = lane.get(branchMate); sign = Math.sign(want) || 1; }
      else {
        const here = order.find((id) => onChain.has(id) && rank.get(id) === r);
        sign = (here !== undefined && pos.get(x) < pos.get(here) ? -1 : 1) * mirror;
        want = sign;
      }
    }
    // First choice is the cell next to the anchor. If it is taken: the other
    // side (still a straight line), then one rank on (an elbow), and only then
    // further out, where the line would have to go around a neighbour.
    const rr = rank.get(x);
    const sg = sign || 1;
    const options = hint || Math.abs(want) > 1
      ? [[rr, want]]
      : [[rr, want], [rr, -want], [rr + 1, want], [rr + 1, -want], ...(rr > 0 ? [[rr - 1, want], [rr - 1, -want]] : [])];
    let cell = options.find(([r2, l2]) => l2 !== 0 && !taken.has(key(r2, l2)));
    if (!cell) { let l = want; while (taken.has(key(rr, l))) l += sg; cell = [rr, l]; }
    rank.set(x, cell[0]);
    lane.set(x, cell[1]);
    taken.add(key(cell[0], cell[1]));
  }
  return { ids, order, rank, lane, chain: order.filter((id) => onChain.has(id)), lifted };
}

// Split ranks into `count` bands of similar length. `forced` lists ranks after which a band must end.
function splitBands(rankSize, gap, count, forced) {
  const n = rankSize.length;
  const cuts = new Set(forced.filter((r) => r >= 0 && r < n - 1));
  const want = Math.max(count, cuts.size + 1);
  if (want <= 1 || n <= 1) return [0];
  const span = (i, j) => sum(rankSize.slice(i, j)) + gap * (j - i - 1);
  const best = Array.from({ length: n + 1 }, () => Array(want + 1).fill(null));
  best[0][0] = { max: 0, prev: -1 };
  for (let k = 1; k <= want; k++) {
    for (let j = k; j <= n; j++) {
      for (let i = k - 1; i < j; i++) {
        if (!best[i][k - 1]) continue;
        // a forced cut inside (i, j) is not allowed; a forced cut must coincide with a boundary
        let ok = true;
        for (const cut of cuts) if (cut >= i && cut < j - 1) ok = false;
        if (!ok) continue;
        const cand = { max: Math.max(best[i][k - 1].max, span(i, j)), prev: i };
        // prefer earlier bands at least as long as later ones (a serpentine turns under the last column)
        if (!best[j][k] || cand.max < best[j][k].max - 1e-6) best[j][k] = cand;
      }
    }
  }
  let k = want;
  while (k > 1 && !best[n][k]) k--;
  const starts = [];
  for (let j = n, kk = k; kk > 0; kk--) { starts.unshift(best[j][kk].prev); j = best[j][kk].prev; }
  return starts;
}

function arrangeFlow(c, ctx, dir, { wrap = 1, wrapMode = 's', availMain = Infinity } = {}) {
  const { m, fig } = ctx;
  const items = c.children.map((id) => ctx.boxes.get(id));
  const byId = new Map(items.map((it) => [it.id, it]));
  const { rank, lane, chain, lifted } = flowCells(c, ctx, dir);
  const mainSize = (it) => (dir === 'right' ? it.w : it.h);
  const nRanks = maxOf(items, (it) => rank.get(it.id), 0) + 1;
  const rankSize = range(nRanks).map((r) => maxOf(items.filter((it) => rank.get(it.id) === r), mainSize, 0));
  const forced = fig.hints.break.map((id) => ctx.childIn(c, id)).filter((x) => x && rank.has(x)).map((x) => rank.get(x));
  const fits = (starts) => starts.every((s, i) => sum(rankSize.slice(s, starts[i + 1] ?? nRanks)) + m.gap * ((starts[i + 1] ?? nRanks) - s - 1) <= availMain);
  let starts = splitBands(rankSize, m.gap, wrap, forced);
  if (!c.isRoot) for (let k = starts.length + 1; k <= Math.min(4, nRanks) && !fits(starts); k++) starts = splitBands(rankSize, m.gap, k, forced);
  const bandOf = (r) => { let b = 0; while (b + 1 < starts.length && r >= starts[b + 1]) b++; return b; };
  const bandLen = starts.map((s, i) => (starts[i + 1] ?? nRanks) - s);
  const widest = Math.max(...bandLen);
  const laneRange = starts.map((_, b) => {
    const ls = items.filter((it) => bandOf(rank.get(it.id)) === b).map((it) => lane.get(it.id));
    return [Math.min(0, ...ls), Math.max(0, ...ls)];
  });
  const bandOffset = [];
  laneRange.reduce((acc, [lo, hi], b) => { bandOffset[b] = acc - lo; return acc + (hi - lo + 1); }, 0);
  // Serpentine: a band starts in the column where the previous one ended and
  // runs the other way, so the turn is a short drop instead of a long return.
  const bandStartCol = [0], bandStep = [1];
  for (let b = 1; b < starts.length; b++) {
    if (wrapMode === 's') { bandStep[b] = -bandStep[b - 1]; bandStartCol[b] = bandStartCol[b - 1] + bandStep[b - 1] * (bandLen[b - 1] - 1); }
    else { bandStep[b] = 1; bandStartCol[b] = 0; }
  }
  const minCol = Math.min(...starts.map((_, b) => Math.min(bandStartCol[b], bandStartCol[b] + bandStep[b] * (bandLen[b] - 1))));
  const cells = new Map();
  for (const it of items) {
    const r = rank.get(it.id), b = bandOf(r);
    const along = bandStartCol[b] + bandStep[b] * (r - starts[b]) - minCol;
    const across = bandOffset[b] + lane.get(it.id);
    cells.set(it.id, dir === 'right' ? { col: along, row: across, band: b } : { col: across, row: along, band: b });
  }
  // Room for edge labels that sit between neighbouring cells.
  const needX = [], needY = [];
  const pad = m.labelPad + 1.5 * ctx.theme.k;
  for (const { a, b, e } of lifted) {
    const label = ctx.edgeLabels.get(e.id);
    const ca = cells.get(a), cb = cells.get(b);
    if (ca.row === cb.row && Math.abs(ca.col - cb.col) === 1) {
      const i = Math.min(ca.col, cb.col);
      needX[i] = Math.max(needX[i] ?? 0, label ? label.width + 2 * pad + m.arrow.len * 2.8 : 0);
    } else if (ca.col === cb.col && Math.abs(ca.row - cb.row) === 1) {
      const i = Math.min(ca.row, cb.row);
      needY[i] = Math.max(needY[i] ?? 0, label ? label.height + 2 * pad + m.arrow.len * 2.8 : m.arrow.len * 3.2);
    }
  }
  const bandBoundary = new Set();
  if (starts.length > 1) {
    let acc = 0;
    laneRange.forEach(([lo, hi], b) => { acc += hi - lo + 1; if (b + 1 < starts.length) bandBoundary.add(acc - 1); });
  }
  const bandGap = m.gap * 0.5 + m.lineGap;
  const grid = placeGrid(items, cells, dir === 'right'
    ? { gapX: m.gap, gapY: m.rowGap, needX, needY, bandRows: bandBoundary, bandGap }
    : { gapX: m.rowGap, gapY: m.gap, needX, needY });
  alignStacked(ctx, items, cells, grid, lifted, dir, new Set(chain));
  const chainCell = chain.length ? cells.get(chain[0]) : null;
  return {
    pos: grid.pos, w: grid.width, h: grid.height, byId,
    anchorX: dir === 'down' && chainCell ? grid.colLine(chainCell.col) : grid.width / 2,
    anchorY: dir === 'right' && chainCell ? grid.rowLine(chainCell.row) : grid.height / 2,
    bands: starts.length, cells,
  };
}

// Centre of a leaf node inside a laid-out box, relative to the box's origin.
function leafCentre(ctx, itemId, leafId) {
  const box = ctx.boxes.get(itemId);
  if (!box?.isContainer) return { x: box.w / 2, y: box.anchorY ?? box.h / 2 };
  if (itemId === leafId) return { x: box.w / 2, y: box.h / 2 };
  const child = [...box.pos.keys()].find((id) => id === leafId || leavesOf(ctx.fig, id).includes(leafId) || id === leafId);
  if (!child) return { x: box.w / 2, y: box.h / 2 };
  const p = box.pos.get(child), inner = leafCentre(ctx, child, leafId);
  return { x: p.x + inner.x, y: p.y + inner.y };
}

// Two items stacked in one column (or side by side in one row of a downward
// flow) are centred on each other by default. When one of them is a group, the
// line between them joins specific nodes, so slide the smaller item until
// those nodes line up and the connector is straight.
function alignStacked(ctx, items, cells, grid, lifted, dir, onChain) {
  const byId = new Map(items.map((it) => [it.id, it]));
  const moved = new Set();
  for (const { a, b, e } of lifted) {
    const ca = cells.get(a), cb = cells.get(b);
    const stacked = dir === 'right' ? ca.col === cb.col && ca.row !== cb.row : ca.row === cb.row && ca.col !== cb.col;
    if (!stacked) continue;
    const A = byId.get(a), B = byId.get(b);
    if (!A.isContainer && !B.isContainer) continue;
    // move the item that is off the main line, or else the smaller one
    const size = (it) => (dir === 'right' ? it.w : it.h);
    const mover = onChain.has(a) && !onChain.has(b) ? b : onChain.has(b) && !onChain.has(a) ? a : size(A) <= size(B) ? a : b;
    if (moved.has(mover)) continue;
    const fixed = mover === a ? b : a;
    const leafOf = (item) => (item === a ? e.from : e.to);
    const pm = grid.pos.get(mover), pf = grid.pos.get(fixed);
    const cm = leafCentre(ctx, mover, leafOf(mover)), cf = leafCentre(ctx, fixed, leafOf(fixed));
    if (dir === 'right') {
      const [lo, hi] = grid.colSpan(cells.get(mover).col);
      pm.x = Math.min(Math.max(pf.x + cf.x - cm.x, lo), hi - byId.get(mover).w);
    } else {
      const [lo, hi] = grid.rowSpan(cells.get(mover).row);
      pm.y = Math.min(Math.max(pf.y + cf.y - cm.y, lo), hi - byId.get(mover).h);
    }
    moved.add(mover);
  }
}

// Explicit arrangements: a row, a column, or a grid filled row by row. `cell`
// on a node pins it to [row, column].
function arrangeGrid(c, ctx, { arrange, cols, minW = 0, stretch = false, gapX, gapY }) {
  const { m } = ctx;
  const items = c.children.map((id) => ctx.boxes.get(id));
  const n = items.length;
  const ncols = arrange === 'row' ? n : arrange === 'column' ? 1 : Math.max(1, Math.min(n, cols ?? Math.ceil(Math.sqrt(n))));
  const cells = new Map();
  const used = new Set();
  for (const it of items) {
    const pin = ctx.fig.nodeById.get(it.id)?.cell;
    if (pin && !used.has(`${pin[0]},${pin[1]}`)) { cells.set(it.id, { row: pin[0] - 1, col: pin[1] - 1 }); used.add(`${pin[0]},${pin[1]}`); }
  }
  let next = 0;
  for (const it of items) {
    if (cells.has(it.id)) continue;
    while (used.has(`${Math.floor(next / ncols) + 1},${(next % ncols) + 1}`)) next++;
    cells.set(it.id, { row: Math.floor(next / ncols), col: next % ncols });
    used.add(`${Math.floor(next / ncols) + 1},${(next % ncols) + 1}`);
    next++;
  }
  const needX = [], needY = [];
  const pad = m.labelPad + 1.5 * ctx.theme.k;
  for (const { a, b, e } of liftedEdges(c, ctx)) {
    const label = ctx.edgeLabels.get(e.id);
    const ca = cells.get(a), cb = cells.get(b);
    if (ca.row === cb.row && Math.abs(ca.col - cb.col) === 1) needX[Math.min(ca.col, cb.col)] = Math.max(needX[Math.min(ca.col, cb.col)] ?? 0, label ? label.width + 2 * pad + m.arrow.len * 2.8 : m.arrow.len * 3.2);
    else if (ca.col === cb.col && Math.abs(ca.row - cb.row) === 1) needY[Math.min(ca.row, cb.row)] = Math.max(needY[Math.min(ca.row, cb.row)] ?? 0, label ? label.height + 2 * pad + m.arrow.len * 2.8 : m.arrow.len * 3.2);
  }
  const hasEdges = needX.length || needY.length;
  const grid = placeGrid(items, cells, { gapX: gapX ?? (hasEdges ? m.gap : m.rowGap * 0.6), gapY: gapY ?? (hasEdges ? m.rowGap : m.rowGap * 0.6), needX, needY, minW, stretch });
  return { pos: grid.pos, w: grid.width, h: grid.height, anchorX: grid.width / 2, anchorY: grid.height / 2, bands: 1, cells };
}

// ---------- containers ----------

function layoutContainer(c, ctx, dir, opt = {}) {
  const { m, theme, fig } = ctx;
  const g = c.group;
  const childDir = g?.flow ?? dir;
  const pad = g ? m.group.pad : 0;
  const titleSide = opt.titleSide ?? 'top';
  const availInner = (opt.availMain ?? Infinity) - 2 * pad;
  for (const id of c.children) {
    const sub = ctx.containers.get(id);
    if (sub) layoutContainer(sub, ctx, childDir, { ...(opt.child ?? {}), availMain: availInner });
    else ctx.boxes.set(id, ctx.nodes.get(id));
  }
  uniformize(c.children.map((id) => ctx.boxes.get(id)).filter((b) => !b.isContainer));
  const explicit = g?.arrange ?? opt.arrange ?? (c.children.some((id) => fig.nodeById.get(id)?.cell) ? 'grid' : null);
  const inner = explicit
    ? arrangeGrid(c, ctx, { arrange: explicit, cols: g?.cols ?? opt.cols, minW: opt.minInner ?? 0, stretch: opt.stretch, gapX: opt.gapX, gapY: opt.gapY })
    : arrangeFlow(c, ctx, childDir, { wrap: c.isRoot ? ctx.opts.wrap ?? 1 : 1, wrapMode: ctx.opts.wrapMode ?? 's', availMain: availInner });
  if (c.isRoot) {
    Object.assign(c, { w: inner.w, h: inner.h, pos: inner.pos, bands: inner.bands, inner });
    return c;
  }
  const title = g.label ? groupTitleBlock(theme, g.label, titleSide === 'left' ? m.node.maxTextW * 0.62 : Math.max(inner.w, m.node.maxTextW)) : null;
  let left = pad, top = pad, w, h;
  if (title && titleSide === 'left') {
    const colW = Math.max(title.width, opt.titleColW ?? 0);
    left = pad + colW + m.group.titleGap * 2;
    h = Math.max(inner.h, title.height) + 2 * pad;
    w = left + inner.w + pad;
    top = (h - inner.h) / 2;
    title.x = pad; title.top = (h - title.height) / 2; title.colW = colW;
  } else if (title) {
    top = pad * 0.72 + title.height + m.group.titleGap;
    w = Math.max(inner.w, title.width) + 2 * pad;
    h = top + inner.h + pad;
    left = (w - inner.w) / 2;
    // In a downward flow the main line enters through the top edge. Keep the
    // title clear of it by giving the frame a little more room on the left.
    if (childDir === 'down' && titleSide === 'top') {
      const need = pad + title.width + m.clearance * 1.1 - (left + inner.anchorX);
      if (need > 0) { left += need; w += need; }
    }
    title.x = titleSide === 'center' ? (w - title.width) / 2 : pad; title.top = pad * 0.72;
  } else { w = inner.w + 2 * pad; h = inner.h + 2 * pad; }
  const pos = new Map([...inner.pos].map(([id, p]) => [id, { x: p.x + left, y: p.y + top }]));
  const box = { id: c.id, isContainer: true, w, h, anchorX: left + inner.anchorX, anchorY: top + inner.anchorY, pos, title, titleSide, bands: inner.bands, resizable: false, innerW: inner.w, left, top };
  ctx.boxes.set(c.id, box);
  return box;
}

function absolutize(c, ctx, ox, oy, depth, out) {
  const box = c.isRoot ? c : ctx.boxes.get(c.id);
  const g = ctx.m.grid;
  if (!c.isRoot) {
    const frame = { id: c.id, x: ox, y: oy, w: box.w, h: box.h, depth, index: c.group.index, label: c.group.label, title: null, titleSide: box.titleSide, ...(c.group.assumed ? { assumed: true } : {}) };
    if (box.title) {
      const t = box.title, face = ctx.theme.type.group.face;
      t.x += ox; t.top += oy;
      t.lines.forEach((l, i) => { l.x = box.titleSide === 'center' ? ox + (box.w - l.width) / 2 : box.titleSide === 'left' ? t.x + ((t.colW ?? t.width) - l.width) / 2 : t.x; l.y = t.top + baselineOf(t, face, i); });
      t.align = box.titleSide === 'top' ? 'left' : 'center';
      frame.title = t;
      frame.titleRect = { x: Math.min(...t.lines.map((l) => l.x)), y: t.top, w: t.width, h: t.height };
    }
    out.groups.push(frame);
  }
  for (const id of c.children) {
    const p = box.pos.get(id);
    const sub = ctx.containers.get(id);
    if (sub) absolutize(sub, ctx, ox + p.x, oy + p.y, depth + 1, out);
    else {
      // Snap centre lines, not corners: boxes of different widths in one column
      // then share exactly the same axis.
      const n = ctx.nodes.get(id);
      const ay = n.anchorY ?? n.h / 2;
      n.x = snap(ox + p.x + n.w / 2, g) - n.w / 2; n.y = snap(oy + p.y + ay, g) - ay;
      out.nodes.set(id, finishNode(n, ctx.theme));
    }
  }
}

// ---------- patterns ----------

// Boxes along one pipeline read as a set when they share a height, even across groups.
function evenHeights(ctx) {
  const set = [...ctx.nodes.values()].filter((n) => n.resizable);
  if (set.length < 2) return;
  const hi = Math.max(...set.map((n) => n.h)), lo = Math.min(...set.map((n) => n.h));
  if (hi / lo <= 1.75) for (const n of set) n.h = hi;
}

function layoutPipeline(ctx) {
  const dir = ctx.flow;
  if (dir === 'right') evenHeights(ctx);
  layoutContainer(ctx.root, ctx, dir, { availMain: ctx.opts.availMain ?? Infinity });
  const out = { nodes: new Map(), groups: [] };
  absolutize(ctx.root, ctx, 0, 0, 0, out);
  return { ...out, bands: ctx.root.bands, texts: [] };
}

// Layers: bands stacked across the flow, every band the same width, titles in
// one column at the side so the eye can run down them.
function layoutLayers(ctx) {
  const { root, m, theme, fig } = ctx;
  const down = ctx.flow === 'down';
  const subs = root.children.map((id) => ctx.containers.get(id)).filter(Boolean);
  const titleColW = down ? maxOf(subs, (c) => (c.group.label ? groupTitleBlock(theme, c.group.label, m.node.maxTextW * 0.62).width : 0), 0) : 0;
  const avail = ctx.opts.availMain ?? Infinity;
  const innerAvail = avail - 2 * m.group.pad - (titleColW ? titleColW + 2 * m.group.titleGap : 0);
  const colsFor = (c) => {
    if (!down) return 1;
    if (c.group.cols) return c.group.cols;
    const n = c.children.length;
    let cols = n;
    const widths = c.children.map((id) => ctx.nodes.get(id)?.w ?? m.node.minW * 2);
    while (cols > 1 && cols * Math.max(...widths) + (cols - 1) * m.rowGap * 0.6 > innerAvail) cols = Math.min(cols - 1, Math.ceil(n / (Math.ceil(n / cols) + 1)));
    return cols;
  };
  const pass = (minInner) => {
    for (const c of subs) {
      layoutContainer(c, ctx, down ? 'right' : 'down', {
        arrange: c.group.arrange ?? (down ? 'grid' : 'column'), cols: colsFor(c), titleSide: down ? 'left' : 'center', titleColW,
        minInner: minInner?.get(c.id) ?? 0, stretch: true, availMain: avail,
      });
    }
  };
  pass(null);
  // Second pass: stretch every band to the widest one.
  const widest = maxOf(subs, (c) => ctx.boxes.get(c.id).w, 0);
  const minInner = new Map(subs.map((c) => { const b = ctx.boxes.get(c.id); return [c.id, b.innerW + (widest - b.w)]; }));
  if (subs.length > 1) pass(minInner);
  for (const id of root.children) if (!ctx.containers.has(id)) ctx.boxes.set(id, ctx.nodes.get(id));
  const items = root.children.map((id) => ctx.boxes.get(id));
  const cells = new Map(items.map((it, i) => [it.id, down ? { col: 0, row: i } : { col: i, row: 0 }]));
  const needY = [], needX = [];
  const lifted = liftedEdges(root, ctx);
  items.forEach((it, i) => {
    if (i + 1 >= items.length) return;
    const between = lifted.filter(({ a, b }) => (a === it.id && b === items[i + 1].id) || (b === it.id && a === items[i + 1].id));
    if (!between.length) return;
    const labelled = between.map(({ e }) => ctx.edgeLabels.get(e.id)).filter(Boolean);
    const need = maxOf(labelled, (l) => (down ? l.height : l.width), 0) + 2 * m.labelPad + m.arrow.len * 3;
    (down ? needY : needX)[i] = need;
  });
  const gapMain = lifted.length ? m.rowGap : m.rowGap * 0.42;
  const grid = placeGrid(items, cells, { gapX: down ? 0 : gapMain, gapY: down ? gapMain : 0, needX, needY });
  Object.assign(root, { w: grid.width, h: grid.height, pos: grid.pos, bands: 1 });
  const out = { nodes: new Map(), groups: [] };
  absolutize(root, ctx, 0, 0, 0, out);
  return { ...out, bands: 1, texts: [] };
}

// Tree: parents centred over their children, levels aligned.
function layoutTree(ctx) {
  const { fig, m } = ctx;
  const down = ctx.flow === 'down';
  const ids = fig.nodes.map((n) => n.id);
  const boxes = new Map(ids.map((id) => [id, ctx.nodes.get(id)]));
  uniformize([...boxes.values()]);
  const kids = new Map(ids.map((id) => [id, []]));
  const seen = new Set();
  const treeEdges = new Set();
  const endpoints = (e) => [fig.nodeById.has(e.from) ? e.from : leavesOf(fig, e.from)[0], fig.nodeById.has(e.to) ? e.to : leavesOf(fig, e.to)[0]];
  const hasParent = new Set(fig.edges.filter((e) => RANKING.has(e.kind)).map((e) => endpoints(e)[1]));
  const roots = [];
  const visit = (id) => {
    seen.add(id);
    for (const e of fig.edges) {
      if (!RANKING.has(e.kind)) continue;
      const [a, b] = endpoints(e);
      if (a !== id || seen.has(b)) continue;
      kids.get(id).push(b); treeEdges.add(e.id); visit(b);
    }
  };
  for (const id of [...ids.filter((x) => !hasParent.has(x)), ...ids]) if (!seen.has(id)) { roots.push(id); visit(id); }
  const depth = new Map();
  const setDepth = (id, d) => { depth.set(id, d); for (const k of kids.get(id)) setDepth(k, d + 1); };
  roots.forEach((r) => setDepth(r, 0));
  const across = (b) => (down ? b.w : b.h), along = (b) => (down ? b.h : b.w);
  const levels = maxOf(ids, (id) => depth.get(id), 0) + 1;
  const levelSize = range(levels).map((d) => maxOf(ids.filter((id) => depth.get(id) === d), (id) => along(boxes.get(id)), 0));
  const levelGap = range(levels).map((d) => {
    const labels = fig.edges.filter((e) => treeEdges.has(e.id) && depth.get(endpoints(e)[0]) === d).map((e) => ctx.edgeLabels.get(e.id)).filter(Boolean);
    return Math.max(m.gap * (down ? 0.9 : 1), maxOf(labels, (l) => (down ? l.height : l.width), 0) + 2 * m.labelPad + m.arrow.len * 2.6);
  });
  const levelPos = [];
  levelSize.reduce((acc, s, d) => { levelPos[d] = acc; return acc + s + levelGap[d]; }, 0);
  const sib = m.rowGap * (down ? 0.62 : 0.5);
  const span = new Map();
  const measure = (id) => {
    const ks = kids.get(id);
    ks.forEach(measure);
    const own = across(boxes.get(id));
    span.set(id, Math.max(own, sum(ks, (k) => span.get(k)) + sib * Math.max(0, ks.length - 1)));
  };
  const place = (id, start) => {
    const b = boxes.get(id), ks = kids.get(id), own = across(b), total = span.get(id);
    const kidsTotal = sum(ks, (k) => span.get(k)) + sib * Math.max(0, ks.length - 1);
    let cursor = start + (total - kidsTotal) / 2;
    const centres = [];
    for (const k of ks) { centres.push(place(k, cursor)); cursor += span.get(k) + sib; }
    const centre = ks.length ? (centres[0] + centres[centres.length - 1]) / 2 : start + total / 2;
    const a = Math.min(Math.max(centre - own / 2, start), start + total - own);
    const l = levelPos[depth.get(id)] + (levelSize[depth.get(id)] - along(b)) / 2;
    b.x = snap(down ? a : l, m.grid); b.y = snap(down ? l : a, m.grid);
    return a + own / 2;
  };
  let cursor = 0;
  for (const r of roots) { measure(r); place(r, cursor); cursor += span.get(r) + sib * 2.2; }
  const nodes = new Map(ids.map((id) => [id, finishNode(boxes.get(id), ctx.theme)]));
  const groups = frameAround(ctx, nodes);
  return { nodes, groups, bands: 1, texts: [], bus: new Map(fig.edges.filter((e) => treeEdges.has(e.id)).map((e) => [e.id, endpoints(e)[0]])) };
}

// Frames for patterns that place nodes first and wrap groups around them.
function frameAround(ctx, nodes, { pad = ctx.m.group.pad, header = false, equalTo = null } = {}) {
  const { fig, theme, m } = ctx;
  const frames = [];
  const byDepth = [...fig.groups].sort((a, b) => depthOf(fig, b) - depthOf(fig, a));
  const rects = new Map();
  for (const g of byDepth) {
    const inner = unionRect(g.members.map((id) => rects.get(id) ?? nodes.get(id)));
    if (!inner) continue;
    const title = g.label ? groupTitleBlock(theme, g.label, Math.max(inner.w, m.node.maxTextW)) : null;
    const top = title ? pad * 0.72 + title.height + m.group.titleGap : pad;
    const w = Math.max(inner.w, title?.width ?? 0, equalTo ?? 0) + 2 * pad;
    const frame = { id: g.id, x: inner.x + inner.w / 2 - w / 2, y: inner.y - top, w, h: inner.h + top + pad, depth: depthOf(fig, g) + 1, index: g.index, label: g.label, title, titleSide: header ? 'center' : 'top' };
    if (title) {
      const face = theme.type.group.face;
      title.top = frame.y + pad * 0.72;
      title.align = header ? 'center' : 'left';
      title.lines.forEach((l, i) => { l.x = header ? frame.x + (frame.w - l.width) / 2 : frame.x + pad; l.y = title.top + baselineOf(title, face, i); });
      frame.titleRect = { x: Math.min(...title.lines.map((l) => l.x)), y: title.top, w: title.width, h: title.height };
    }
    rects.set(g.id, frame);
    frames.push(frame);
  }
  return frames.sort((a, b) => a.depth - b.depth || a.index - b.index);
}
const depthOf = (fig, g) => { let d = 0; for (let p = g.parent; p; p = fig.groupById.get(p)?.parent) d++; return d; };

// Cycle: nodes on an ellipse, clockwise from the top. A node left off the main
// path sits in the middle as the hub.
function layoutCycle(ctx) {
  const { fig, m } = ctx;
  const ring = fig.mainPath.length >= 2 ? [...fig.mainPath] : fig.nodes.map((n) => n.id);
  const hubs = fig.nodes.map((n) => n.id).filter((id) => !ring.includes(id));
  const boxes = new Map(fig.nodes.map((n) => [n.id, ctx.nodes.get(n.id)]));
  uniformize(ring.map((id) => boxes.get(id)));
  const n = ring.length;
  const aspect = ctx.opts.aspect ?? 1.35;
  const angle = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const labelNeed = maxOf([...ctx.edgeLabels.values()], (l) => Math.max(l.width, l.height * 2), 0);
  const gapRing = Math.max(m.gap * 0.95, labelNeed + m.arrow.len * 2.2);
  const hubW = maxOf(hubs, (id) => boxes.get(id).w, 0), hubH = sum(hubs, (id) => boxes.get(id).h) + m.rowGap * 0.5 * Math.max(0, hubs.length - 1);
  const rectAt = (id, i, s) => { const b = boxes.get(id); return { x: s * aspect * Math.cos(angle(i)) - b.w / 2, y: s * Math.sin(angle(i)) - b.h / 2, w: b.w, h: b.h }; };
  const clear = (a, b, gap) => Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)) >= gap || Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h)) >= gap * 0.62;
  // A labelled spoke needs room for its label between the hub and the ring.
  const hubGap = (id) => {
    const labelled = fig.edges.filter((e) => (e.from === id && hubs.includes(e.to)) || (e.to === id && hubs.includes(e.from))).map((e) => ctx.edgeLabels.get(e.id)).filter(Boolean);
    return Math.max(m.rowGap * 0.9, ...labelled.map((l) => Math.max(l.width, l.height * 1.6) + m.arrow.len * 2.6));
  };
  let s = Math.max(m.node.minH, hubH / 2 + m.rowGap * 0.6);
  for (let guard = 0; guard < 400; guard++, s *= 1.04) {
    const rects = ring.map((id, i) => rectAt(id, i, s));
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      for (let j = i + 1; j < n && ok; j++) ok = clear(rects[i], rects[j], j === i + 1 || (i === 0 && j === n - 1) ? gapRing : m.rowGap * 0.7);
      if (ok && hubs.length) ok = clear(rects[i], { x: -hubW / 2, y: -hubH / 2, w: hubW, h: hubH }, hubGap(ring[i]));
    }
    if (ok) break;
  }
  ring.forEach((id, i) => { const r = rectAt(id, i, s), b = boxes.get(id); b.x = snap(r.x, m.grid); b.y = snap(r.y, m.grid); });
  let y = -hubH / 2;
  for (const id of hubs) { const b = boxes.get(id); b.x = snap(-b.w / 2, m.grid); b.y = snap(y, m.grid); y += b.h + m.rowGap * 0.5; }
  const nodes = new Map(fig.nodes.map((nd) => [nd.id, finishNode(boxes.get(nd.id), ctx.theme)]));
  const arcs = new Map();
  for (const e of fig.edges) {
    const i = ring.indexOf(e.from), j = ring.indexOf(e.to);
    if (i < 0 || j < 0) continue;
    if ((i + 1) % n === j) arcs.set(e.id, { from: angle(i), to: angle(i) + (2 * Math.PI) / n, rx: s * aspect, ry: s });
    else if ((j + 1) % n === i && n > 2) arcs.set(e.id, { from: angle(i), to: angle(i) - (2 * Math.PI) / n, rx: s * aspect, ry: s });
  }
  return { nodes, groups: [], bands: 1, texts: [], arcs, ring: { rx: s * aspect, ry: s, cx: 0, cy: 0 } };
}

// Compare: one column per group, rows aligned across columns, equal cell sizes.
function layoutCompare(ctx) {
  const { fig, m, theme } = ctx;
  const columns = ctx.root.children.filter((id) => ctx.containers.has(id));
  const loose = ctx.root.children.filter((id) => !ctx.containers.has(id));
  const memberNodes = (gid) => leavesOf(fig, gid);
  const all = columns.flatMap(memberNodes).map((id) => ctx.nodes.get(id));
  uniformize(all);
  const titles = new Map(columns.map((gid) => [gid, fig.groupById.get(gid).label ? groupTitleBlock(theme, fig.groupById.get(gid).label, m.node.maxTextW * 1.2) : null]));
  const cellW = Math.max(maxOf(all, (b) => (b.resizable ? b.w : 0), 0), maxOf([...titles.values()], (t) => t?.width ?? 0, 0));
  for (const b of all) if (b.resizable) b.w = Math.max(b.w, cellW);
  const colW = Math.max(cellW, maxOf(all, (b) => b.w, 0));
  const nrows = maxOf(columns, (gid) => memberNodes(gid).length, 0);
  const rowH = range(nrows).map((r) => maxOf(columns, (gid) => ctx.nodes.get(memberNodes(gid)[r])?.h ?? 0, 0));
  const rowTitles = (fig.rows ?? []).slice(0, nrows).map((t) => (t ? block(theme, 'group', t, { maxWidth: m.node.maxTextW * 0.7, maxLines: 2 }) : null));
  const rowTitleW = maxOf(rowTitles, (t) => t?.width ?? 0, 0);
  const pad = m.group.pad, colGap = Math.max(m.rowGap * 0.75, pad), rowGap = m.rowGap * 0.5;
  const crossLabels = fig.edges.filter((e) => ctx.edgeLabels.has(e.id)).map((e) => ctx.edgeLabels.get(e.id));
  const between = Math.max(colGap, fig.edges.length ? m.gap * 0.9 : 0, maxOf(crossLabels, (l) => l.width, 0) + 2 * m.labelPad + m.arrow.len * 2.4 - 2 * pad);
  const x0 = rowTitleW ? rowTitleW + m.group.titleGap * 2 : 0;
  const rowY = [];
  rowH.reduce((acc, h, r) => { rowY[r] = acc; return acc + h + rowGap; }, 0);
  columns.forEach((gid, ci) => {
    const cx0 = x0 + pad + ci * (colW + 2 * pad + between);
    memberNodes(gid).forEach((id, r) => {
      const b = ctx.nodes.get(id);
      b.x = snap(cx0 + (colW - b.w) / 2, m.grid); b.y = snap(rowY[r] + (rowH[r] - b.h) / 2, m.grid);
    });
  });
  const nodes = new Map();
  for (const gid of columns) for (const id of memberNodes(gid)) nodes.set(id, finishNode(ctx.nodes.get(id), theme));
  const groups = frameAround(ctx, nodes, { header: true, equalTo: colW });
  const texts = [];
  rowTitles.forEach((t, r) => {
    if (!t) return;
    const face = theme.type.group.face;
    t.top = rowY[r] + (rowH[r] - t.height) / 2;
    t.align = 'right';
    t.lines.forEach((l, i) => { l.x = rowTitleW - l.width; l.y = t.top + baselineOf(t, face, i); });
    texts.push({ id: `row-${r}`, role: 'group', block: t, rect: { x: rowTitleW - t.width, y: t.top, w: t.width, h: t.height }, color: 'muted' });
  });
  // Nodes outside every column: a row above (if listed first) or below the table.
  const box = unionRect(groups) ?? { x: 0, y: 0, w: 0, h: 0 };
  const firstGrouped = Math.min(...columns.flatMap(memberNodes).map((id) => fig.nodeById.get(id).index), Infinity);
  const above = loose.filter((id) => fig.nodeById.get(id).index < firstGrouped), below = loose.filter((id) => !above.includes(id));
  const strip = (idsRow, yOf) => {
    if (!idsRow.length) return;
    const bs = idsRow.map((id) => ctx.nodes.get(id));
    const total = sum(bs, (b) => b.w) + m.rowGap * (bs.length - 1);
    let x = box.x + (box.w - total) / 2;
    for (const b of bs) { b.x = snap(x, m.grid); b.y = snap(yOf(b), m.grid); x += b.w + m.rowGap; nodes.set(b.id, finishNode(b, theme)); }
  };
  strip(above, (b) => box.y - m.gap * 0.9 - b.h);
  strip(below, () => box.y + box.h + m.gap * 0.9);
  return { nodes, groups, bands: 1, texts };
}

const PATTERN = { pipeline: layoutPipeline, layers: layoutLayers, tree: layoutTree, cycle: layoutCycle, compare: layoutCompare };

// opts: { flow, wrap, wrapMode, mirror, availMain, aspect }
export function layoutFig(fig, theme, opts = {}) {
  const ctx = buildContext(fig, theme, opts);
  const res = PATTERN[fig.pattern](ctx);
  const box = unionRect([...res.nodes.values(), ...res.groups]) ?? { x: 0, y: 0, w: 0, h: 0 };
  return { ...res, flow: ctx.flow, box, edgeLabels: ctx.edgeLabels };
}
