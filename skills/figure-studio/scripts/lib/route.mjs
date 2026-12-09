// Edge routing on the skeleton.
//
// Orthogonal routes are found with A* on a sparse grid: clearance lines around
// every box, a few parallel tracks in each channel between boxes, and one line
// per port. Cost is length plus penalties for bends, crossings and running on
// top of another edge, so parallel edges fall onto neighbouring tracks instead
// of being pulled apart afterwards. (Same family as Wybrow, Marriott & Stuckey
// 2009 and libavoid, simplified for figures of a few dozen boxes.)
//
// Curved and straight styles are derived from the same routes and sampled
// against the boxes here, on the skeleton, long before any pen draws them.
import {
  maxOf, dist, clamp, simplifyPolyline, roundedPolyline, flattenPath, segHitsRect, inflate, polylineLength,
  pointInRect, segsCross, cubicAt, EPS,
} from './util.mjs';
import { portPoint, sideCenter, sideExtent, NORMAL, isHorizontalSide, SIDES } from './shapes.mjs';
import { eliminateMicroJogs } from '../layout/orthogonal-router.mjs';
import { SpatialIndex, autoCellSize } from '../core/spatial-index.mjs';

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // E S W N
const SIDE_DIR = { E: 0, S: 1, W: 2, N: 3 };
const ORDER = { emphasis: -1, flow: 0, security: 0, async: 1, return: 1, contains: 1, feedback: 2, skip: 3 };

// Binary min-heap over (priority, state, g) in flat typed arrays: the A*
// inner loop pushes millions of entries on a large figure, and boxing each
// one in an array was most of the routing time. Ties resolve exactly as the
// array-of-tuples heap did, so routes are unchanged.
class Heap {
  constructor() { this.n = 0; this.cap = 1024; this.f = new Float64Array(this.cap); this.k = new Int32Array(this.cap); this.g = new Float64Array(this.cap); }
  get size() { return this.n; }
  grow() {
    this.cap *= 2;
    const f = new Float64Array(this.cap), k = new Int32Array(this.cap), g = new Float64Array(this.cap);
    f.set(this.f); k.set(this.k); g.set(this.g);
    this.f = f; this.k = k; this.g = g;
  }
  swap(a, b) {
    const { f, k, g } = this;
    let t = f[a]; f[a] = f[b]; f[b] = t;
    t = g[a]; g[a] = g[b]; g[b] = t;
    const s = k[a]; k[a] = k[b]; k[b] = s;
  }
  push(pri, state, gCost) {
    if (this.n === this.cap) this.grow();
    let i = this.n++;
    this.f[i] = pri; this.k[i] = state; this.g[i] = gCost;
    while (i > 0) { const p = (i - 1) >> 1; if (this.f[p] <= this.f[i]) break; this.swap(p, i); i = p; }
  }
  // Removes the top; read it first with topK / topG.
  pop() {
    const last = --this.n;
    if (last > 0) {
      this.f[0] = this.f[last]; this.k[0] = this.k[last]; this.g[0] = this.g[last];
      const f = this.f;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1; let s = i;
        if (l < last && f[l] < f[s]) s = l;
        if (r < last && f[r] < f[s]) s = r;
        if (s === i) break;
        this.swap(s, i); i = s;
      }
    }
  }
}

// Per-grid scratch for A*: best cost and back-pointer per (cell, heading),
// valid only where the stamp matches the current search, so nothing is
// cleared or reallocated between searches.
function scratchOf(grid) {
  const size = grid.nx * grid.ny * 4;
  if (!grid.scratch || grid.scratch.size !== size) {
    grid.scratch = { size, gen: 0, stamp: new Int32Array(size), best: new Float64Array(size), from: new Int32Array(size) };
  }
  const sc = grid.scratch;
  if (++sc.gen > 2e9) { sc.stamp.fill(0); sc.gen = 1; }
  return sc;
}

const frameGeom = (g) => ({ id: g.id, x: g.x, y: g.y, w: g.w, h: g.h, isGroup: true, outline: { main: [['M', g.x, g.y], ['L', g.x + g.w, g.y], ['L', g.x + g.w, g.y + g.h], ['L', g.x, g.y + g.h], ['Z']] } });

function uniqueSorted(values, fixed, minGap) {
  const all = [...fixed].sort((a, b) => a - b).filter((v, i, arr) => i === 0 || v - arr[i - 1] > 0.01);
  const extra = [...values].sort((a, b) => a - b);
  const out = [...all];
  for (const v of extra) if (out.every((u) => Math.abs(u - v) >= minGap)) out.push(v);
  return out.sort((a, b) => a - b);
}

function buildGrid(obstacles, frames, ports, c, g, margin, endFrames = [], titles = [], maxTracksPerSide = 2, nearTol = 0) {
  const fx = new Set(), fy = new Set(), tx = new Set(), ty = new Set();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const o of [...obstacles, ...frames]) { x0 = Math.min(x0, o.x); y0 = Math.min(y0, o.y); x1 = Math.max(x1, o.x + o.w); y1 = Math.max(y1, o.y + o.h); }
  for (const o of obstacles) { fx.add(o.x - c); fx.add(o.x + o.w + c); fy.add(o.y - c); fy.add(o.y + o.h + c); }
  for (const p of ports) { if (p.x != null) fx.add(p.x); if (p.y != null) fy.add(p.y); }
  // frames that are edge endpoints need exact clearance lines for their stubs
  for (const o of endFrames) { fx.add(o.x - c); fx.add(o.x + o.w + c); fy.add(o.y - c); fy.add(o.y + o.h + c); }
  for (const f of frames) { tx.add(f.x - c); tx.add(f.x + f.w + c); ty.add(f.y - c); ty.add(f.y + f.h + c); }
  // Channel tracks between facing boxes (scales dynamically up to `maxTracksPerSide` for dense v2 graphs).
  const channel = (lo, hi, into) => {
    if (hi - lo < 2 * c - EPS) return;
    const mid = (lo + hi) / 2;
    into.add(mid);
    const kMax = Math.min(maxTracksPerSide, Math.floor((hi - lo - 2 * c + EPS) / (2 * Math.max(g, 1))) + 2);
    for (let i = 1; i <= kMax; i++) { if (mid - i * g >= lo + c - EPS) into.add(mid - i * g); if (mid + i * g <= hi - c + EPS) into.add(mid + i * g); }
  };
  const xs = [...obstacles].sort((a, b) => a.x - b.x), ys = [...obstacles].sort((a, b) => a.y - b.y);
  for (let i = 0; i < xs.length; i++) {
    let nearest = Infinity;
    for (let j = 0; j < xs.length; j++) if (xs[j].x >= xs[i].x + xs[i].w - EPS && j !== i) nearest = Math.min(nearest, xs[j].x);
    if (nearest < Infinity) channel(xs[i].x + xs[i].w, nearest, tx);
  }
  for (let i = 0; i < ys.length; i++) {
    let nearest = Infinity;
    for (let j = 0; j < ys.length; j++) if (ys[j].y >= ys[i].y + ys[i].h - EPS && j !== i) nearest = Math.min(nearest, ys[j].y);
    if (nearest < Infinity) channel(ys[i].y + ys[i].h, nearest, ty);
  }
  const outerTracks = maxTracksPerSide > 2 ? 8 : 4;
  for (let i = 0; i < outerTracks; i++) { tx.add(x0 - margin - i * g); tx.add(x1 + margin + i * g); ty.add(y0 - margin - i * g); ty.add(y1 + margin + i * g); }
  for (const t of titles) { tx.add(t.x - g * 0.5); tx.add(t.x + t.w + g * 0.5); ty.add(t.y - g * 0.5); ty.add(t.y + t.h + g * 0.5); }
  const X = uniqueSorted(tx, fx, g * 0.45), Y = uniqueSorted(ty, fy, g * 0.45);
  const nx = X.length, ny = Y.length;
  const hBlocked = new Uint8Array(nx * ny), vBlocked = new Uint8Array(nx * ny);
  const zones = [...obstacles.map((o) => inflate(o, c - 0.05)), ...titles];
  for (const z of zones) {
    for (let j = 0; j < ny; j++) {
      if (Y[j] <= z.y || Y[j] >= z.y + z.h) continue;
      for (let i = 0; i + 1 < nx; i++) if (X[i] < z.x + z.w && X[i + 1] > z.x) hBlocked[j * nx + i] = 1;
    }
    for (let i = 0; i < nx; i++) {
      if (X[i] <= z.x || X[i] >= z.x + z.w) continue;
      for (let j = 0; j + 1 < ny; j++) if (Y[j] < z.y + z.h && Y[j + 1] > z.y) vBlocked[j * nx + i] = 1;
    }
  }
  // Distinct grid lines can sit a hair apart (a port coordinate next to a
  // clearance line). To the eye two edges on such lines are one line, so the
  // overlap cost must see them as the same track.
  const near = (arr) => arr.map((v, a) => {
    const out = [];
    for (let b = a - 1; b >= 0 && v - arr[b] < nearTol; b--) out.push({ k: b, w: v - arr[b] < nearTol * 0.54 ? 1 : 0.4 });
    for (let b = a + 1; b < arr.length && arr[b] - v < nearTol; b++) out.push({ k: b, w: arr[b] - v < nearTol * 0.54 ? 1 : 0.4 });
    return out;
  });
  return { X, Y, nx, ny, hBlocked, vBlocked, hUse: new Map(), vUse: new Map(), term: new Map(), nearX: near(X), nearY: near(Y) };
}

const indexOfLine = (arr, v) => {
  let lo = 0, hi = arr.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < v - 0.005) lo = mid + 1; else hi = mid; }
  return Math.abs(arr[lo] - v) < 0.02 ? lo : -1;
};

// One A* search. sources/targets: [{ i, j, dir, cost }]; target.dir is the
// heading the route must have when it arrives.
function search(grid, sources, targets, cost, edge) {
  const { X, Y, nx, ny } = grid;
  const sc = scratchOf(grid);
  const gen = sc.gen, stamp = sc.stamp, bestArr = sc.best, fromArr = sc.from;
  const getBest = (k) => (stamp[k] === gen ? bestArr[k] : undefined);
  const setBest = (k, v, fromK) => { stamp[k] = gen; bestArr[k] = v; fromArr[k] = fromK; };
  const heap = new Heap();
  const key = (i, j, d) => (j * nx + i) * 4 + d;
  const h = (i, j) => { let m = Infinity; for (const t of targets) m = Math.min(m, Math.abs(X[i] - X[t.i]) + Math.abs(Y[j] - Y[t.j]) + t.cost); return m; };
  for (const s of sources) { const k = key(s.i, s.j, s.dir); if (!(getBest(k) <= s.cost)) { setBest(k, s.cost, -1); heap.push(s.cost + h(s.i, s.j), k, s.cost); } }
  const goal = new Map(targets.map((t) => [t.j * nx + t.i, t]));
  let found = null;
  let pops = 0;
  while (heap.size) {
    const k = heap.k[0], gCost = heap.g[0];
    heap.pop();
    const d = k & 3, cell = k >> 2, i = cell % nx, j = (cell - i) / nx;
    if (gCost > getBest(k) + EPS) continue;
    if (++pops > 400000) break;
    const t = goal.get(j * nx + i);
    if (t) {
      const total = gCost + t.cost + (d === t.dir ? 0 : cost.bend);
      if (!found || total < found.total) found = { total, k, t };
      if (d === t.dir) break;
    }
    if (found && gCost >= found.total) break;
    for (let nd = 0; nd < 4; nd++) {
      if ((nd + 2) % 4 === d) continue; // no U-turns
      const ni = i + DIRS[nd][0], nj = j + DIRS[nd][1];
      if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
      const horizontal = nd % 2 === 0;
      const segIdx = horizontal ? j * nx + Math.min(i, ni) : Math.min(j, nj) * nx + i;
      if (horizontal ? grid.hBlocked[segIdx] : grid.vBlocked[segIdx]) continue;
      const len = horizontal ? Math.abs(X[ni] - X[i]) : Math.abs(Y[nj] - Y[j]);
      const mx = (X[i] + X[ni]) / 2, my = (Y[j] + Y[nj]) / 2;
      let step = len * cost.zone(mx, my, horizontal, segIdx);
      if (step === Infinity) continue;
      if (nd !== d) step += cost.bend;
      const useMap = horizontal ? grid.hUse : grid.vUse;
      const users = useMap.get(segIdx);
      if (users) { let foreign = 0; for (const u of users) if (!cost.sameBus(u, edge)) foreign++; if (foreign) step += cost.overlap + len * cost.overlapLen * foreign; }
      // edges on a grid line that is visually the same track
      for (const nb of horizontal ? grid.nearY[j] : grid.nearX[i]) {
        const nUsers = useMap.get(horizontal ? nb.k * nx + Math.min(i, ni) : Math.min(j, nj) * nx + nb.k);
        if (!nUsers) continue;
        let foreign = 0;
        for (const u of nUsers) if (u !== edge.e.id && !cost.sameBus(u, edge)) foreign++;
        if (foreign) step += nb.w * (cost.overlap + len * cost.overlapLen * foreign);
      }
      if (nd === d) {
        // going straight through (i, j): count edges crossing it the other way
        const here = j * nx + i;
        const a = horizontal ? grid.vUse.get((j - 1) * nx + i) : grid.hUse.get(j * nx + i - 1);
        if (a) {
          const b = horizontal ? grid.vUse.get(here) : grid.hUse.get(here);
          if (b) { let n = 0; for (const u of a) if (b.includes(u) && !cost.sameBus(u, edge)) n++; step += cost.cross * n; }
        }
        const tm = grid.term.get(here);
        if (tm) { let n = 0; for (const x of tm) if (x.horizontal !== horizontal && !cost.sameBus(x.edge, edge)) n++; step += cost.cross * n; }
      }
      const ng = gCost + step;
      const nk = key(ni, nj, nd);
      if (!(getBest(nk) <= ng + EPS)) { setBest(nk, ng, k); heap.push(ng + h(ni, nj), nk, ng); }
    }
  }
  if (!found) return null;
  const path = [];
  for (let k = found.k; k !== -1; k = fromArr[k]) { const cell = Math.floor(k / 4); path.unshift([cell % nx, Math.floor(cell / nx)]); }
  return { cells: path, target: found.t, total: found.total };
}

function markUse(grid, cells, edge) {
  const { nx } = grid;
  for (let n = 0; n + 1 < cells.length; n++) {
    const [i, j] = cells[n], [ni, nj] = cells[n + 1];
    const horizontal = j === nj;
    const map = horizontal ? grid.hUse : grid.vUse;
    const idx = horizontal ? j * nx + Math.min(i, ni) : Math.min(j, nj) * nx + i;
    if (!map.has(idx)) map.set(idx, []);
    map.get(idx).push(edge.id);
  }
}

// ---------- side preferences ----------

function sidePenalty(side, role, rel, flow, kind, bend, v2 = false) {
  // rel: vector from this box's centre to the other's, in units of box extents.
  const n = NORMAL[side];
  const facing = n[0] * Math.sign(rel.dx) * (Math.abs(rel.dx) > 0.5 ? 1 : 0) + n[1] * Math.sign(rel.dy) * (Math.abs(rel.dy) > 0.5 ? 1 : 0);
  const along = flow === 'right' ? (role === 'source' ? 'E' : 'W') : role === 'source' ? 'S' : 'N';
  let p = 0;
  if (facing < 0) p += bend * 1.6; // leaving on the side that faces away
  if (kind === 'flow' || kind === 'async') { if (side !== along) p += bend * 0.45; }
  else if (kind === 'skip' || kind === 'feedback') { if (side === along) p += bend * 0.3; }
  // Schema 2: a loop-back goes around its boxes rather than straight back through the gap the forward edge uses.
  if (v2 && kind === 'feedback' && facing > 0) p += bend * 1.2;
  return p;
}

// ---------- the router ----------

export function routeEdges(fig, layout, theme) {
  const m = theme.m;
  const nodes = layout.nodes;
  const frames = new Map(layout.groups.map((g) => [g.id, g]));
  const geomOf = (id) => nodes.get(id) ?? (frames.has(id) ? frameGeom(frames.get(id)) : null);
  const flow = layout.flow;
  const minGap = Math.min(m.gap, m.rowGap);
  const c = Math.min(m.clearance, minGap * 0.42);
  const g = Math.min(m.lineGap, c);
  const bend = Math.max(m.gap, 4 * g) * 0.9;
  const obstacles = [...nodes.values()].map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h }));
  const titles = layout.groups.filter((f) => f.titleRect).map((f) => ({ id: `title:${f.id}`, ...inflate(f.titleRect, m.labelPad * 0.6), isTitle: true, group: f.id }));
  const style = theme.edge.geometry;
  const bus = layout.bus ?? new Map();
  const groupList = layout.groups;
  const ancestors = (id) => { const out = new Set(); for (let p = (fig.nodeById.get(id) ?? fig.groupById.get(id))?.parent; p; p = fig.groupById.get(p)?.parent) out.add(p); return out; };

  const edges = fig.edges.map((e) => ({ e, a: geomOf(e.from), b: geomOf(e.to), own: new Set([e.from, e.to, ...ancestors(e.from), ...ancestors(e.to)]) })).filter((r) => r.a && r.b);
  const mainPairs = new Set();
  for (let i = 0; i + 1 < fig.mainPath.length; i++) { mainPairs.add(`${fig.mainPath[i]}>${fig.mainPath[i + 1]}`); mainPairs.add(`${fig.mainPath[i + 1]}>${fig.mainPath[i]}`); }
  const isMain = (e) => mainPairs.has(`${e.from}>${e.to}`);
  const centre = (r) => [r.x + r.w / 2, r.y + r.h / 2];
  edges.sort((p, q) => (isMain(q.e) - isMain(p.e)) || (ORDER[p.e.kind] - ORDER[q.e.kind]) || (dist(centre(p.a), centre(p.b)) - dist(centre(q.a), centre(q.b))) || (p.e.index - q.e.index));

  const results = new Map();
  const arcs = layout.arcs ?? new Map();
  const preRouted = layout.preRouted ?? new Map();
  const pending = [];
  for (const r of edges) {
    if (preRouted.has(r.e.id)) { results.set(r.e.id, preRouted.get(r.e.id)); continue; }
    if (r.e.from === r.e.to) {
      results.set(r.e.id, selfLoopRoute(r.a, c, g));
      continue;
    }
    if (arcs.has(r.e.id)) { results.set(r.e.id, arcRoute(r, arcs.get(r.e.id), layout.ring, m)); continue; }
    if (style === 'straight' || fig.pattern === 'cycle') {
      const direct = directRoute(r, obstacles, titles, c, edges, g);
      if (direct) { results.set(r.e.id, direct); continue; }
    }
    pending.push(r);
  }

  const dynamicScale = (fig.schema ?? 1) >= 2 || obstacles.length > 16 || pending.length > 20;
  const maxTracksPerSide = dynamicScale ? 10 : 2;

  if (pending.length) {
    // What a grid segment costs depends on the edge only through which frames
    // it owns, so the geometry is worked out once per segment and shared by
    // every edge and every pass (the A* inner loop calls this millions of
    // times on a large figure).
    const near = c * 0.45;
    const segInfo = new Map();
    const infoAt = (x, y, horizontal, key) => {
      let info = key !== undefined ? segInfo.get(key) : undefined;
      if (info) return info;
      let blocked = false;
      for (const t of titles) if (x > t.x && x < t.x + t.w && y > t.y && y < t.y + t.h) { blocked = true; break; }
      // A frame that holds neither end is to be walked around, not through.
      const inside = [];
      for (const f of groupList) if (x > f.x - c * 0.5 && x < f.x + f.w + c * 0.5 && y > f.y - c * 0.5 && y < f.y + f.h + c * 0.5) inside.push(f.id);
      // Running along any frame's border hides one line under the other.
      let border = 0;
      for (const f of groupList) {
        if (horizontal) { if ((Math.abs(y - f.y) < near || Math.abs(y - f.y - f.h) < near) && x > f.x - near && x < f.x + f.w + near) border += 4; }
        else if ((Math.abs(x - f.x) < near || Math.abs(x - f.x - f.w) < near) && y > f.y - near && y < f.y + f.h + near) border += 4;
      }
      info = { blocked, inside, border };
      if (key !== undefined) segInfo.set(key, info);
      return info;
    };
    let segGrid = null;
    // Swimlanes on screen: a return line runs along the gaps between lanes,
    // not along a lane (its own included) or round the outside of the figure.
    const laneGaps = [];
    if (layout.laneChannels) {
      const across = flow === 'right' ? ['y', 'h', 'x', 'w'] : ['x', 'w', 'y', 'h'];
      const [p, s, q, t] = across;
      const lanes = groupList.filter((f) => f.boundaryType === 'lane').sort((a, b) => a[p] - b[p]);
      for (let i = 0; i + 1 < lanes.length; i++) {
        const a = lanes[i], b = lanes[i + 1], lo = a[p] + a[s], hi = b[p];
        if (hi - lo <= 0 || hi - lo > 4 * m.rowGap) continue;
        const r = { [p]: lo, [s]: hi - lo, [q]: Math.min(a[q], b[q]), [t]: Math.max(a[q] + a[t], b[q] + b[t]) - Math.min(a[q], b[q]) };
        laneGaps.push(r);
      }
    }
    const inGap = (x, y) => laneGaps.some((r) => x >= r.x && x <= r.x + r.w && y > r.y && y < r.y + r.h);
    const zoneCost = (edge) => (x, y, horizontal, segIdx) => {
      const info = infoAt(x, y, horizontal, segIdx === undefined || !segGrid ? undefined : segIdx * 2 + (horizontal ? 1 : 0));
      if (info.blocked) return Infinity;
      let k = 1;
      for (const id of info.inside) if (!edge.own.has(id)) k += 5;
      if (laneGaps.length && edge.e.kind === 'feedback' && horizontal === (flow === 'right') && !inGap(x, y)) k += 0.6;
      return k + info.border;
    };
    const sameBus = (otherId, edge) => bus.has(otherId) && bus.get(otherId) === bus.get(edge.e.id);
    // v2: an overlap fails the geometry gate outright, so it must cost more than
    // any reasonable detour (a few extra bends), not about the same as two.
    const overlapCost = dynamicScale ? bend * 6 : bend * 1.5;
    const costFor = (edge) => ({ bend, cross: bend * 2.6, overlap: overlapCost, overlapLen: 2.5, zone: zoneCost(edge), sameBus: (u) => sameBus(u, edge) });
    const extraObstacles = (r) => [r.a, r.b].filter((x) => x.isGroup);

    // base: { grid, out, lift } re-routes only the lifted edges on a copy of an
    // earlier pass's grid, with every other edge's usage left in place.
    const run = (portOf, order = pending, base = null) => {
      let grid, out;
      if (base) {
        const keep = (list) => list.filter((id) => !base.lift.has(id));
        const strip = (map) => new Map([...map].map(([k, v]) => [k, keep(v)]));
        grid = { ...base.grid, hUse: strip(base.grid.hUse), vUse: strip(base.grid.vUse), term: new Map([...base.grid.term].map(([k, v]) => [k, v.filter((t) => !base.lift.has(t.edge))])) };
        out = new Map([...base.out].filter(([id]) => !base.lift.has(id)));
      } else {
        const ports = [];
        for (const r of pending) for (const [role, geom] of [['source', r.a], ['target', r.b]]) {
          for (const side of portOf(r, role).sides) ports.push(isHorizontalSide(side.side) ? { y: side.coord } : { x: side.coord });
        }
        const obs = [...obstacles, ...pending.flatMap(extraObstacles).map((f) => ({ id: f.id, x: f.x, y: f.y, w: f.w, h: f.h, frame: true }))];
        grid = buildGrid(obs.filter((o) => !o.frame), groupList, ports, c, g, c, obs.filter((o) => o.frame), titles, maxTracksPerSide, dynamicScale ? m.lineGap * 0.65 : m.lineGap * 0.35);
        out = new Map();
        segInfo.clear(); segGrid = grid;
      }
      out.grid = grid;
      out.order = base ? [...base.out.order.filter((id) => !base.lift.has(id)), ...order.map((r) => r.e.id)] : order.map((r) => r.e.id);
      for (const r of order) {
        const stub = (geom, s) => {
          const p = portPoint(geom, s.side, s.coord);
          const n = NORMAL[s.side];
          const edgeCoord = s.side === 'E' ? geom.x + geom.w + c : s.side === 'W' ? geom.x - c : s.side === 'S' ? geom.y + geom.h + c : geom.y - c;
          const q = isHorizontalSide(s.side) ? [edgeCoord, s.coord] : [s.coord, edgeCoord];
          const i = indexOfLine(grid.X, q[0]), j = indexOfLine(grid.Y, q[1]);
          if (i < 0 || j < 0) return null;
          // put the stub exactly on the grid line so it joins the route without a kink
          if (isHorizontalSide(s.side)) { p[1] = grid.Y[j]; q[1] = grid.Y[j]; q[0] = grid.X[i]; } else { p[0] = grid.X[i]; q[0] = grid.X[i]; q[1] = grid.Y[j]; }
          return { p, q, i, j, n, side: s.side, cost: s.cost };
        };
        const src = portOf(r, 'source').sides.map((s) => stub(r.a, s)).filter(Boolean);
        const dst = portOf(r, 'target').sides.map((s) => stub(r.b, s)).filter(Boolean);
        const blocked = (st) => {
          // a stub is unusable when another box sits right in front of the port
          for (const o of obstacles) if (o.id !== r.e.from && o.id !== r.e.to && segHitsRect(st.p, st.q, inflate(o, c * 0.5))) return true;
          return false;
        };
        // Swimlanes on screen: a diamond's corner holds one line; a second
        // there would leave along the arrow that arrives.
        const taken = (geom, side) => {
          if (!layout.laneChannels || !geom.outline) return 0;
          const [lo, hi] = sideExtent(geom, side);
          return hi - lo < 2 * g && (out.sidesUsed?.get(`${geom.id}|${side}`) ?? 0) > 0 ? bend * 3 : 0;
        };
        const sources = src.filter((s) => !blocked(s)).map((s) => ({ i: s.i, j: s.j, dir: SIDE_DIR[s.side], cost: s.cost + taken(r.a, s.side), stub: s }));
        const targets = dst.filter((s) => !blocked(s)).map((s) => ({ i: s.i, j: s.j, dir: (SIDE_DIR[s.side] + 2) % 4, cost: s.cost + taken(r.b, s.side), stub: s }));
        const cost = costFor(r);
        const frameBlock = extraObstacles(r);
        if (frameBlock.length) {
          const base = cost.zone;
          cost.zone = (x, y, horizontal) => (frameBlock.some((f) => x > f.x && x < f.x + f.w && y > f.y && y < f.y + f.h) ? Infinity : base(x, y, horizontal));
        }
        const found = sources.length && targets.length ? search(grid, sources, targets, cost, r) : null;
        if (!found) { out.set(r.e.id, null); continue; }
        const start = sources.find((s) => s.i === found.cells[0][0] && s.j === found.cells[0][1] && true) ?? sources[0];
        const s0 = sources.filter((s) => s.i === found.cells[0][0] && s.j === found.cells[0][1]);
        const startStub = (s0.length > 1 && found.cells.length > 1
          ? s0.find((s) => { const [i2, j2] = found.cells[1]; return DIRS[s.dir][0] === Math.sign(i2 - s.i) && DIRS[s.dir][1] === Math.sign(j2 - s.j); }) ?? s0[0]
          : s0[0] ?? start).stub;
        const endStub = found.target.stub;
        markUse(grid, found.cells, r.e);
        const termKey = (st) => st.j * grid.nx + st.i;
        for (const st of [startStub, endStub]) { const k = termKey(st); if (!grid.term.has(k)) grid.term.set(k, []); grid.term.get(k).push({ horizontal: isHorizontalSide(st.side), edge: r.e.id }); }
        const pts = simplifyPolyline([startStub.p, ...found.cells.map(([i, j]) => [grid.X[i], grid.Y[j]]), endStub.p]);
        out.set(r.e.id, { points: pts, fromSide: startStub.side, toSide: endStub.side, cost: found.total });
        if (layout.laneChannels) {
          out.sidesUsed ??= new Map();
          for (const [geom, side] of [[r.a, startStub.side], [r.b, endStub.side]]) out.sidesUsed.set(`${geom.id}|${side}`, (out.sidesUsed.get(`${geom.id}|${side}`) ?? 0) + 1);
        }
      }
      return out;
    };

    // Pass 1: every sensible side is open, ports at side centres.
    const rel = (from, to) => ({ dx: (to.x + to.w / 2 - (from.x + from.w / 2)) / Math.max(1, (from.w + to.w) / 2), dy: (to.y + to.h / 2 - (from.y + from.h / 2)) / Math.max(1, (from.h + to.h) / 2) });
    const along = (role) => (flow === 'right' ? (role === 'source' ? 'E' : 'W') : role === 'source' ? 'S' : 'N');
    // A relation between two tables joins two rows: it leaves and enters on
    // the left or right side, level with the key column it names.
    const rowPortY = (r, role) => {
      if (!layout.rowPorts) return null;
      const geom = role === 'source' ? r.a : r.b;
      const col = role === 'source' ? r.e.fromRow : r.e.toRow;
      const yRel = col ? geom.compartment?.rowY?.[col] : undefined;
      return yRel === undefined ? null : geom.y + yRel;
    };
    const openSides = (r, role) => {
      const geom = role === 'source' ? r.a : r.b, other = role === 'source' ? r.b : r.a;
      // tree branches leave on the flow side and arrive on the opposite one
      if (bus.has(r.e.id)) {
        // A trunk into one parent (key "in:…") leaves each child on the side
        // facing the parent and enters the parent on the facing side.
        if (String(bus.get(r.e.id)).startsWith('in:')) {
          const up = flow === 'right' ? other.x + other.w / 2 < geom.x + geom.w / 2 : other.y + other.h / 2 < geom.y + geom.h / 2;
          const side = flow === 'right' ? (up ? 'W' : 'E') : (up ? 'N' : 'S');
          return { sides: [{ side, coord: sideCenter(geom, side), cost: 0 }] };
        }
        // Loops back into one step (key "loop:…") pick their sides as any line
        // would; the ones that arrive on the same side then share one port
        // and join there. Forcing a common side would send some round the box.
        if (String(bus.get(r.e.id)).startsWith('loop:')) return { sides: SIDES.map((side) => ({ side, coord: sideCenter(geom, side), cost: sidePenalty(side, role, rel(geom, other), flow, r.e.kind, bend, true) })) };
        return { sides: [{ side: along(role), coord: sideCenter(geom, along(role)), cost: 0 }] };
      }
      const rl = rel(geom, other);
      const ry = rowPortY(r, role);
      if (ry !== null) return { sides: ['E', 'W'].map((side) => ({ side, coord: ry, cost: sidePenalty(side, role, rl, flow, r.e.kind, bend, true) })) };
      return { sides: SIDES.map((side) => ({ side, coord: sideCenter(geom, side), cost: sidePenalty(side, role, rl, flow, r.e.kind, bend, (fig.schema ?? 1) >= 2) })) };
    };
    const first = run(openSides);

    // Ports: one slot per edge on each side, ordered so neighbours do not cross.
    const bySide = new Map();
    for (const r of pending) {
      const res = first.get(r.e.id);
      if (!res) continue;
      for (const [role, geom, side] of [['source', r.a, res.fromSide], ['target', r.b, res.toSide]]) {
        const k = `${geom.id}|${side}`;
        if (!bySide.has(k)) bySide.set(k, { geom, side, list: [] });
        const pts = role === 'source' ? res.points : [...res.points].reverse();
        const straight = pts.length === 2;
        const horizontal = isHorizontalSide(side);
        let turn = 0;
        if (!straight) {
          const firstLen = dist(pts[0], pts[1]);
          const d = horizontal ? pts[2][1] - pts[1][1] : pts[2][0] - pts[1][0];
          turn = Math.sign(d) / Math.max(1, firstLen);
        }
        bySide.get(k).list.push({ r, role, straight, turn, main: isMain(r.e), busKey: bus.get(r.e.id) ?? null });
      }
    }
    const slot = new Map(); // `${edgeId}|${role}` -> { side, coord }
    for (const { geom, side, list } of bySide.values()) {
      // Tree siblings leave their parent as one trunk: they share a slot.
      const seenBus = new Map();
      const entries = [];
      for (const it of list) {
        if (it.busKey && it.role === (/^(in|loop):/.test(String(it.busKey)) ? 'target' : 'source')) { if (seenBus.has(it.busKey)) { seenBus.get(it.busKey).mates.push(it); continue; } const e = { ...it, turn: 0, mates: [it] }; seenBus.set(it.busKey, e); entries.push(e); }
        else entries.push({ ...it, mates: [it] });
      }
      entries.sort((p, q) => p.turn - q.turn || p.r.e.index - q.r.e.index);
      const c0 = sideCenter(geom, side);
      const [lo, hi] = sideExtent(geom, side);
      const anchors = entries.map((en, i) => (en.straight || en.busKey ? i : -1)).filter((i) => i >= 0);
      const mains = entries.map((en, i) => (en.straight && en.main ? i : -1)).filter((i) => i >= 0);
      const pick = mains.length ? mains : anchors;
      const pivot = pick.length ? (pick[0] + pick[pick.length - 1]) / 2 : (entries.length - 1) / 2;
      // A tree's arrowhead needs room: a line leaving right beside it reads as part of the tree.
      const tree = dynamicScale && entries.length > 1 && entries.some((en) => String(en.busKey ?? '').startsWith('in:') && en.mates.length > 1);
      let s = tree ? g * 2.5 : g;
      if (pivot > 0) s = Math.min(s, (c0 - lo) / pivot);
      if (entries.length - 1 - pivot > 0) s = Math.min(s, (hi - c0) / (entries.length - 1 - pivot));
      entries.forEach((en, i) => { for (const it of en.mates) slot.set(`${it.r.e.id}|${it.role}`, { side, coord: c0 + (i - pivot) * Math.max(s, 0), geom, k: entries.length }); });
    }
    // A straight edge must use the same coordinate at both ends. So must an edge
    // between facing sides whose ports are almost level: a jog of a fraction of
    // a line gap reads as a mistake.
    const facing = (p, q) => (p === 'E' && q === 'W') || (p === 'W' && q === 'E') || (p === 'N' && q === 'S') || (p === 'S' && q === 'N');
    for (const r of pending) {
      const res = first.get(r.e.id);
      if (!res) continue;
      const a = slot.get(`${r.e.id}|source`), b = slot.get(`${r.e.id}|target`);
      if (!a || !b || Math.abs(a.coord - b.coord) < 0.001) continue;
      if (!facing(a.side, b.side) && res.points.length !== 2) continue;
      const lenOf = (sl) => { const [lo, hi] = sideExtent(sl.geom, sl.side); return hi - lo; };
      if (res.points.length !== 2 && Math.abs(a.coord - b.coord) >= g * 0.75) {
        // A lone port on the wider side slides to meet the narrower box, making the line straight.
        const [wide, narrow] = lenOf(a) >= lenOf(b) ? [a, b] : [b, a];
        const [lo, hi] = sideExtent(wide.geom, wide.side);
        if (wide.k === 1 && narrow.coord >= lo && narrow.coord <= hi) wide.coord = narrow.coord;
        continue;
      }
      const [alo, ahi] = sideExtent(a.geom, a.side), [blo, bhi] = sideExtent(b.geom, b.side);
      const lead = a.k > b.k ? a.coord : b.k > a.k ? b.coord : (a.coord + b.coord) / 2;
      const shared = clamp(lead, Math.max(alo, blo), Math.min(ahi, bhi));
      // Never slide a port onto another edge's port on the same side: the two
      // lines would leave the box as one.
      const taken = (sl) => [...slot.entries()].some(([key, o]) => o !== sl && o.geom === sl.geom && o.side === sl.side && Math.abs(o.coord - shared) < g * 0.5 && !(bus.has(r.e.id) && bus.get(r.e.id) === bus.get(key.slice(0, key.lastIndexOf('|')))));
      if (Math.max(alo, blo) <= Math.min(ahi, bhi) && !(dynamicScale && (taken(a) || taken(b)))) { a.coord = shared; b.coord = shared; }
    }

    // Pass 2: sides and ports are fixed.
    const fixedPorts = (r, role) => {
      const sl = slot.get(`${r.e.id}|${role}`);
      const ry = rowPortY(r, role);
      if (sl && ry !== null && (sl.side === 'E' || sl.side === 'W')) return { sides: [{ side: sl.side, coord: ry, cost: 0 }] };
      if (sl) return { sides: [{ side: sl.side, coord: sl.coord, cost: 0 }] };
      return openSides(r, role);
    };
    let second = run(fixedPorts);

    // Rip-up and reroute (v2 only, so v1 renderings stay byte-identical). A*
    // is greedy: an edge routed early can park a turn exactly where a later
    // edge must enter its box. When collinear overlaps remain, lift just the
    // edges involved and route the one that gave way first; keep the result
    // only if overlaps drop. Every other edge stays where it is.
    if (dynamicScale) {
      const overlapsOf = (res) => overlappingPairs(pending, res, bus, m.lineGap);
      const byId = new Map(pending.map((r) => [r.e.id, r]));
      let bad = overlapsOf(second);
      for (let iter = 0; iter < 6 && bad.length; iter++) {
        const pos = new Map(second.order.map((id, i) => [id, i]));
        // the later-routed edge of each pair yielded; on odd passes try the other one
        const yielded = new Set(bad.map(([a, b]) => ((pos.get(a) > pos.get(b)) === (iter % 2 === 0) ? a : b)));
        // A bus moves as one: lifting a single member would just follow its
        // mates' trunk back onto the same spot.
        const lift = new Set(bad.flat());
        for (const id of [...lift]) if (bus.has(id)) for (const r of pending) if (bus.get(r.e.id) === bus.get(id)) lift.add(r.e.id);
        for (const id of [...lift]) if (bus.has(id) && !yielded.has(id) && [...yielded].some((y) => bus.get(y) === bus.get(id))) yielded.add(id);
        const liftOrder = [...lift].sort((a, b) => (yielded.has(b) - yielded.has(a)) || (pos.get(a) - pos.get(b))).map((id) => byId.get(id));
        const trial = run(fixedPorts, liftOrder, { grid: second.grid, out: second, lift });
        if (liftOrder.some((r) => !trial.get(r.e.id))) continue;
        const tb = overlapsOf(trial);
        if (tb.length < bad.length) { second = trial; bad = tb; }
      }
      // Small graphs can afford a full re-route with the yielding edges first.
      for (let iter = 0; iter < 4 && bad.length && pending.length <= 70; iter++) {
        const pos = new Map(second.order.map((id, i) => [id, i]));
        const yielded = new Set(bad.map(([a, b]) => ((pos.get(a) > pos.get(b)) === (iter % 2 === 0) ? a : b)));
        const order = second.order.map((id) => byId.get(id));
        const trialOrder = [...order.filter((r) => yielded.has(r.e.id)), ...order.filter((r) => !yielded.has(r.e.id))];
        const trial = run(fixedPorts, trialOrder);
        if (trialOrder.some((r) => !trial.get(r.e.id))) continue;
        const tb = overlapsOf(trial);
        if (tb.length < bad.length) { second = trial; bad = tb; }
      }
    }
    for (const r of pending) {
      const res = second.get(r.e.id) ?? first.get(r.e.id);
      if (!res) { results.set(r.e.id, fallbackRoute(r)); continue; }
      const cleanedPts = dynamicScale
        ? eliminateMicroJogs(res.points, obstacles.filter((o) => o.id !== r.e.from && o.id !== r.e.to), Math.max(8, g * 0.8), c)
        : res.points;
      results.set(r.e.id, { ...res, points: cleanedPts, geometry: 'orthogonal' });
    }
  }

  if (dynamicScale) centreTreeTrunks(edges, results, bus, obstacles, c, m.lineGap);

  // Final geometry per style, checked against the boxes on the skeleton.
  const out = [];
  for (const { e, a, b } of edges.sort((p, q) => p.e.index - q.e.index)) {
    const res = results.get(e.id);
    const others = obstacles.filter((o) => o.id !== e.from && o.id !== e.to && !(a.isGroup && insideRect(o, a)) && !(b.isGroup && insideRect(o, b)));
    const shaped = shapeRoute(res, style, theme, [...others, ...titles], c);
    out.push({
      id: e.id, from: e.from, to: e.to, kind: e.kind, label: e.label, rawLabel: e.rawLabel ?? e.label ?? null,
      classification: e.classification ?? null, startMarker: e.startMarker ?? null, endMarker: e.endMarker ?? null,
      main: isMain(e), bus: bus.get(e.id) ?? null, ...(e.pseudo ? { pseudo: true } : {}),
      points: res.points, fromSide: res.fromSide ?? null, toSide: res.toSide ?? null, unrouted: !!res.unrouted,
      geometry: shaped.geometry, path: shaped.path, poly: shaped.poly, bends: shaped.geometry === 'arc' ? 0 : Math.max(0, res.points.length - 2), length: polylineLength(shaped.poly),
    });
  }
  return out;
}

// A tree trunk into one parent (bus key "in:…") forms on the first grid line
// past the parent's edge, hugging the box. When every branch is a plain
// Z (leave the child, turn onto the trunk, turn into the parent), move the
// trunk to the middle of the gap between the parent and its nearest child,
// unless a box or another line is in the way there.
function centreTreeTrunks(edges, results, bus, obstacles, c, lineGap) {
  const groups = new Map();
  for (const r of edges) {
    const key = bus.get(r.e.id);
    const res = results.get(r.e.id);
    if (!key || !String(key).startsWith('in:') || !res || res.unrouted) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ r, res });
  }
  for (const list of groups.values()) {
    const side = list[0].res.toSide;
    if (!side || list.some((x) => x.res.toSide !== side)) continue;
    const vert = side === 'N' || side === 'S';
    const ax = vert ? 1 : 0; // the coordinate the trunk sits at
    const sign = side === 'S' || side === 'E' ? 1 : -1;
    const parent = list[0].r.b;
    const edgeOf = (g) => (vert ? (sign > 0 ? g.y + g.h : g.y) : (sign > 0 ? g.x + g.w : g.x));
    const nearOf = (g) => (vert ? (sign > 0 ? g.y : g.y + g.h) : (sign > 0 ? g.x : g.x + g.w));
    const zs = list.filter((x) => x.res.points.length === 4);
    if (zs.length < 2 || list.some((x) => x.res.points.length !== 4 && x.res.points.length !== 2)) continue;
    const t0 = zs[0].res.points[1][ax];
    if (zs.some((x) => Math.abs(x.res.points[1][ax] - t0) > 0.5 || Math.abs(x.res.points[2][ax] - t0) > 0.5)) continue;
    const from = edgeOf(parent);
    const gap = Math.min(...list.map((x) => sign * (nearOf(x.r.a) - from)));
    if (!(gap > 4 * c)) continue;
    const t = from + (sign * gap) / 2;
    if (sign * (t - t0) <= lineGap) continue;
    const moved = zs.map((x) => x.res.points.map((p, i) => (i === 1 || i === 2 ? (ax ? [p[0], t] : [t, p[1]]) : p)));
    const own = new Set(list.map((x) => x.r.e.id));
    const ends = new Set([parent.id, ...list.map((x) => x.r.a.id)]);
    const blocked = moved.some((pts) => pts.slice(1).some((q, i) => obstacles.some((o) => !ends.has(o.id) && segHitsRect(pts[i], q, inflate(o, c * 0.5)))));
    if (blocked) continue;
    // Another line running along the new trunk would overlap it.
    const lo = Math.min(...moved.flatMap((pts) => [pts[1][1 - ax], pts[2][1 - ax]])), hi = Math.max(...moved.flatMap((pts) => [pts[1][1 - ax], pts[2][1 - ax]]));
    const clash = [...results].some(([id, res]) => !own.has(id) && res?.points?.slice(1).some((q, i) => {
      const p = res.points[i];
      if (Math.abs(p[ax] - q[ax]) > 0.5 || Math.abs(p[ax] - t) >= lineGap) return false;
      return Math.max(p[1 - ax], q[1 - ax]) > lo && Math.min(p[1 - ax], q[1 - ax]) < hi;
    }));
    if (clash) continue;
    zs.forEach((x, i) => results.set(x.r.e.id, { ...x.res, points: moved[i] }));
  }
}

function selfLoopRoute(geom, c, g) {
  const loopW = Math.max(c * 2.2, g * 2.4, 18);
  const loopH = Math.max(c * 2.0, g * 2.0, 16);
  const pStart = portPoint(geom, 'E', geom.y + geom.h * 0.35);
  const pEnd = portPoint(geom, 'N', geom.x + geom.w * 0.72);
  const rx = geom.x + geom.w + loopW;
  const ty = geom.y - loopH;
  return {
    points: [pStart, [rx, pStart[1]], [rx, ty], [pEnd[0], ty], pEnd],
    fromSide: 'E',
    toSide: 'N',
    geometry: 'orthogonal',
  };
}

const insideRect = (o, f) => o.x >= f.x && o.y >= f.y && o.x + o.w <= f.x + f.w && o.y + o.h <= f.y + f.h;

// Nearest facing sides, joined by one line. Used when routing fails; the
// geometry gate reports whatever it runs through.
function fallbackRoute(r) {
  const [p, q] = facingPorts(r.a, r.b);
  return { points: [p.pt, q.pt], fromSide: p.side, toSide: q.side, unrouted: true, geometry: 'orthogonal' };
}

function facingPorts(a, b) {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2), dy = b.y + b.h / 2 - (a.y + a.h / 2);
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  let sa, sb;
  if (overlapY > 0 && overlapX <= 0) { sa = dx > 0 ? 'E' : 'W'; sb = dx > 0 ? 'W' : 'E'; }
  else if (overlapX > 0 && overlapY <= 0) { sa = dy > 0 ? 'S' : 'N'; sb = dy > 0 ? 'N' : 'S'; }
  else if (Math.abs(dx) >= Math.abs(dy)) { sa = dx > 0 ? 'E' : 'W'; sb = dx > 0 ? 'W' : 'E'; }
  else { sa = dy > 0 ? 'S' : 'N'; sb = dy > 0 ? 'N' : 'S'; }
  return [{ side: sa, pt: portPoint(a, sa, sideCenter(a, sa)) }, { side: sb, pt: portPoint(b, sb, sideCenter(b, sb)) }];
}

// Where the ray from a box's centre towards `target` leaves its outline.
function exitPoint(geom, target) {
  const cx0 = geom.x + geom.w / 2, cy0 = geom.anchor?.y ?? geom.y + geom.h / 2;
  const dx = target[0] - cx0, dy = target[1] - cy0;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const far = Math.hypot(geom.w, geom.h);
  const polys = [];
  if (geom.outline) for (const path of [...(geom.outline.back || []), geom.outline.main]) polys.push(...flattenPath(path, 3));
  for (const rct of geom.extraRects || []) polys.push([[rct.x, rct.y], [rct.x + rct.w, rct.y], [rct.x + rct.w, rct.y + rct.h], [rct.x, rct.y + rct.h], [rct.x, rct.y]]);
  let best = 0;
  for (const poly of polys) for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i], b = poly[i + 1], ex = b[0] - a[0], ey = b[1] - a[1];
    const den = ux * ey - uy * ex;
    if (Math.abs(den) < EPS) continue;
    const t = ((a[0] - cx0) * ey - (a[1] - cy0) * ex) / den, u = ((a[0] - cx0) * uy - (a[1] - cy0) * ux) / den;
    if (t > best && t <= far && u >= -EPS && u <= 1 + EPS) best = t;
  }
  return [cx0 + ux * best, cy0 + uy * best];
}

// A single straight line between two boxes, if nothing is in the way.
function directRoute(r, obstacles, titles, c, all, g) {
  const { a, b, e } = r;
  const ca = [a.x + a.w / 2, a.anchor?.y ?? a.y + a.h / 2], cb = [b.x + b.w / 2, b.anchor?.y ?? b.y + b.h / 2];
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y), overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  let p, q;
  if (overlapY > Math.min(a.h, b.h) * 0.5 && overlapX <= 0) {
    const y = Math.abs(ca[1] - cb[1]) < 0.5 ? ca[1] : (Math.max(a.y, b.y) + Math.min(a.y + a.h, b.y + b.h)) / 2;
    const east = cb[0] > ca[0];
    p = portPoint(a, east ? 'E' : 'W', y); q = portPoint(b, east ? 'W' : 'E', y);
  } else if (overlapX > Math.min(a.w, b.w) * 0.5 && overlapY <= 0) {
    const x = Math.abs(ca[0] - cb[0]) < 0.5 ? ca[0] : (Math.max(a.x, b.x) + Math.min(a.x + a.w, b.x + b.w)) / 2;
    const south = cb[1] > ca[1];
    p = portPoint(a, south ? 'S' : 'N', x); q = portPoint(b, south ? 'N' : 'S', x);
  } else { p = exitPoint(a, cb); q = exitPoint(b, ca); }
  // A pair of opposite edges runs as two parallel lines.
  const twin = all.find((o) => o.e.from === e.to && o.e.to === e.from);
  if (twin) {
    const len = dist(p, q) || 1, nxv = -(q[1] - p[1]) / len, nyv = (q[0] - p[0]) / len;
    const s = (e.index < twin.e.index ? 1 : -1) * g * 0.55;
    const sign = p[0] + p[1] <= q[0] + q[1] ? 1 : -1;
    p = [p[0] + nxv * s * sign, p[1] + nyv * s * sign]; q = [q[0] + nxv * s * sign, q[1] + nyv * s * sign];
  }
  if (dist(p, q) < c) return null;
  for (const o of obstacles) if (o.id !== e.from && o.id !== e.to && segHitsRect(p, q, inflate(o, c * 0.7))) return null;
  for (const t of titles) if (segHitsRect(p, q, t)) return null;
  return { points: [p, q], geometry: 'straight', fromSide: null, toSide: null };
}

// An arc of the ring between two neighbouring nodes, trimmed where it meets them.
function arcRoute(r, arc, ring, m) {
  const pts = [];
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const t = arc.from + ((arc.to - arc.from) * i) / steps;
    pts.push([ring.cx + arc.rx * Math.cos(t), ring.cy + arc.ry * Math.sin(t)]);
  }
  const outside = (p, geom) => !pointInRect(p, geom, 0);
  let i0 = 0, i1 = pts.length - 1;
  while (i0 < i1 && !outside(pts[i0], r.a)) i0++;
  while (i1 > i0 && !outside(pts[i1], r.b)) i1--;
  const trimmed = pts.slice(Math.max(0, i0 - 1), Math.min(pts.length, i1 + 2));
  // snap the ends onto the outlines
  trimmed[0] = exitPoint(r.a, trimmed[Math.min(1, trimmed.length - 1)]);
  trimmed[trimmed.length - 1] = exitPoint(r.b, trimmed[Math.max(0, trimmed.length - 2)]);
  return { points: trimmed, geometry: 'arc', fromSide: null, toSide: null };
}

// Catmull-Rom through sample points, as cubic segments.
function smoothThrough(pts) {
  const out = [['M', pts[0][0], pts[0][1]]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    out.push(['C', p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]]);
  }
  return out;
}

function curveFromRoute(pts) {
  const n = pts.length;
  if (n === 3) {
    const [p0, c0, p2] = pts;
    const k = 0.78;
    return [['M', p0[0], p0[1]], ['C', p0[0] + (c0[0] - p0[0]) * k, p0[1] + (c0[1] - p0[1]) * k, p2[0] + (c0[0] - p2[0]) * k, p2[1] + (c0[1] - p2[1]) * k, p2[0], p2[1]]];
  }
  if (n === 4) {
    const [p0, a, b, p3] = pts;
    const d0 = [a[0] - p0[0], a[1] - p0[1]], d1 = [b[0] - p3[0], b[1] - p3[1]];
    const sameWay = d0[0] * d1[0] + d0[1] * d1[1] < 0; // Z: leaves and arrives heading the same way
    if (sameWay) {
      const horizontal = Math.abs(d0[0]) > Math.abs(d0[1]);
      const span = horizontal ? p3[0] - p0[0] : p3[1] - p0[1];
      const k = 0.5 * span;
      return [['M', p0[0], p0[1]], ['C', p0[0] + (horizontal ? k : 0), p0[1] + (horizontal ? 0 : k), p3[0] - (horizontal ? k : 0), p3[1] - (horizontal ? 0 : k), p3[0], p3[1]]];
    }
    // U: out and back on the same side; an arch over whatever sits between
    const k = 1.25;
    return [['M', p0[0], p0[1]], ['C', p0[0] + d0[0] * k, p0[1] + d0[1] * k, p3[0] + d1[0] * k, p3[1] + d1[1] * k, p3[0], p3[1]]];
  }
  return null;
}

const tooClose = (poly, others, gap) => {
  for (const o of others) {
    const z = inflate(o, gap);
    for (let i = 0; i + 1 < poly.length; i++) if (segHitsRect(poly[i], poly[i + 1], z)) return true;
  }
  return false;
};

function shapeRoute(res, style, theme, others, c) {
  const pts = res.points;
  if (res.geometry === 'arc') { const path = smoothThrough(pts.filter((_, i) => i % 4 === 0 || i === pts.length - 1)); return { geometry: 'arc', path, poly: flattenPath(path, 4)[0] }; }
  if (res.geometry === 'straight' || pts.length === 2) { const path = [['M', pts[0][0], pts[0][1]], ['L', pts[1][0], pts[1][1]]]; return { geometry: 'straight', path, poly: [pts[0], pts[1]] }; }
  if (style === 'curved' || style === 'straight') {
    const curve = curveFromRoute(pts);
    if (curve) {
      const poly = flattenPath(curve, 4)[0];
      if (!tooClose(poly, others, c * 0.45)) return { geometry: 'curved', path: curve, poly };
    }
    // Soft elbows: the route itself, corners opened up as far as the boxes allow.
    for (const k of [0.5, 0.3, 0.16]) {
      const shortest = Math.min(...pts.slice(1).map((p, i) => dist(p, pts[i])));
      const path = roundedPolyline(pts, Math.max(shortest * k, theme.m.lineGap * 0.6));
      const poly = flattenPath(path, 4)[0];
      if (!tooClose(poly, others, c * 0.45)) return { geometry: 'curved', path, poly };
    }
  }
  const path = roundedPolyline(pts, theme.edge.radius);
  return { geometry: 'orthogonal', path, poly: flattenPath(path, 3)[0] };
}

// Pairs of routed edges that run on top of each other (same rule as the
// geometry gate's geom/parallel-overlap): collinear within 0.35 line gaps for
// more than 0.8 line gaps. Edges on one shared bus are exempt.
function overlappingPairs(pending, results, bus, lineGap) {
  const segs = [];
  for (const r of pending) {
    const res = results.get(r.e.id);
    if (!res) continue;
    for (let i = 0; i + 1 < res.points.length; i++) {
      const [a, b] = [res.points[i], res.points[i + 1]];
      const h = Math.abs(a[1] - b[1]) < 0.01, v = Math.abs(a[0] - b[0]) < 0.01;
      if (!h && !v) continue;
      segs.push({ id: r.e.id, h, c: h ? a[1] : a[0], lo: h ? Math.min(a[0], b[0]) : Math.min(a[1], b[1]), hi: h ? Math.max(a[0], b[0]) : Math.max(a[1], b[1]) });
    }
  }
  const seen = new Set(), out = [];
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i], t = segs[j];
      if (s.id === t.id || s.h !== t.h || Math.abs(s.c - t.c) >= lineGap * 0.35) continue;
      if (bus.has(s.id) && bus.get(s.id) === bus.get(t.id)) continue;
      if (Math.min(s.hi, t.hi) - Math.max(s.lo, t.lo) <= lineGap * 0.8) continue;
      const k = s.id < t.id ? `${s.id}|${t.id}` : `${t.id}|${s.id}`;
      if (!seen.has(k)) { seen.add(k); out.push([s.id, t.id]); }
    }
  }
  return out;
}

// ---------- measurements shared by scoring and the geometry gate ----------

export function countCrossings(edges) {
  if (edges.length > 24) {
    const idx = new SpatialIndex(96);
    for (const e of edges) {
      for (let s = 0; s + 1 < e.poly.length; s++) idx.insertSegment(e.id, e.poly[s], e.poly[s + 1], e);
    }
    return idx.findEdgeCrossings((a, b) => a.bus && a.bus === b.bus);
  }
  let n = 0;
  const pairs = [];
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i], b = edges[j];
      if (a.bus && a.bus === b.bus) continue;
      let hit = false;
      for (let s = 0; s + 1 < a.poly.length && !hit; s++) for (let t = 0; t + 1 < b.poly.length && !hit; t++) hit = segsCross(a.poly[s], a.poly[s + 1], b.poly[t], b.poly[t + 1]);
      if (hit) { n++; pairs.push([a.id, b.id]); }
    }
  }
  return { count: n, pairs };
}

export { cubicAt, maxOf };
