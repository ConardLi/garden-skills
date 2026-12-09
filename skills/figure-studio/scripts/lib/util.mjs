// Shared primitives: deterministic randomness, geometry, small helpers.
// Everything here is pure and runs unchanged in Node and in the browser viewer.

export const EPS = 1e-6;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const round = (v, d = 2) => {
  const k = 10 ** d;
  const r = Math.round(v * k) / k;
  return Object.is(r, -0) ? 0 : r;
};
export const snap = (v, grid) => (grid > 0 ? Math.round(v / grid) * grid : v);
export const sum = (arr, f = (x) => x) => arr.reduce((s, x) => s + f(x), 0);
export const maxOf = (arr, f = (x) => x, init = -Infinity) => arr.reduce((m, x) => Math.max(m, f(x)), init);
export const minOf = (arr, f = (x) => x, init = Infinity) => arr.reduce((m, x) => Math.min(m, f(x)), init);
export const uniq = (arr) => [...new Set(arr)];
export const range = (n) => Array.from({ length: n }, (_, i) => i);

// 32-bit FNV-1a. Seeds derive from element ids, so editing one node never
// reshuffles the strokes of the others.
export function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// mulberry32: tiny, fast, good enough for jitter. The only source of randomness
// in the whole pipeline.
export function rng(seed) {
  let a = (typeof seed === 'string' ? hash32(seed) : seed >>> 0) || 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.sym = (amp = 1) => (next() * 2 - 1) * amp; // uniform in [-amp, amp]
  next.between = (lo, hi) => lo + next() * (hi - lo);
  return next;
}

export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Deep merge for style inheritance: objects merge, everything else replaces.
export function merge(base, over) {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = merge(base[k], over[k]);
  return out;
}

export const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export function scaleNumbers(v, k, skip = new Set()) {
  if (typeof v === 'number') return v * k;
  if (Array.isArray(v)) return v.map((x) => scaleNumbers(x, k, skip));
  if (isObject(v)) {
    const out = {};
    for (const [key, val] of Object.entries(v)) out[key] = skip.has(key) ? val : scaleNumbers(val, k, skip);
    return out;
  }
  return v;
}

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const fmt = (v, d = 2) => String(round(v, d));

// ---------- rectangles ----------

export const rect = (x, y, w, h) => ({ x, y, w, h });
export const cx = (r) => r.x + r.w / 2;
export const cy = (r) => r.y + r.h / 2;
export const right = (r) => r.x + r.w;
export const bottom = (r) => r.y + r.h;
export const inflate = (r, d, dy = d) => ({ x: r.x - d, y: r.y - dy, w: r.w + 2 * d, h: r.h + 2 * dy });
export const rectsOverlap = (a, b, gap = 0) =>
  a.x < b.x + b.w + gap - EPS && b.x < a.x + a.w + gap - EPS && a.y < b.y + b.h + gap - EPS && b.y < a.y + a.h + gap - EPS;
export const rectContains = (outer, inner, tol = EPS) =>
  inner.x >= outer.x - tol && inner.y >= outer.y - tol && right(inner) <= right(outer) + tol && bottom(inner) <= bottom(outer) + tol;
export const pointInRect = (p, r, tol = 0) => p[0] > r.x + tol && p[0] < r.x + r.w - tol && p[1] > r.y + tol && p[1] < r.y + r.h - tol;
export function unionRect(rects) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    if (!r) continue;
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export const rectGap = (a, b) => {
  const dx = Math.max(0, a.x - right(b), b.x - right(a));
  const dy = Math.max(0, a.y - bottom(b), b.y - bottom(a));
  return Math.hypot(dx, dy);
};

// ---------- segments and polylines ----------

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function pointSegDist(p, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const l2 = vx * vx + vy * vy;
  const t = l2 < EPS ? 0 : clamp(((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2, 0, 1);
  return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
}

export function pointPolylineDist(p, pts) {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, pointSegDist(p, pts[i], pts[i + 1]));
  return d;
}

// Proper intersection of two segments (shared endpoints do not count).
export function segsCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}

// Does the segment pass through the interior of the rectangle?
export function segHitsRect(a, b, r, tol = 0) {
  const x0 = r.x + tol, y0 = r.y + tol, x1 = r.x + r.w - tol, y1 = r.y + r.h - tol;
  if (x1 <= x0 || y1 <= y0) return false;
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
    if (Math.abs(p) < EPS) { if (q <= 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > EPS;
}

export function polylineLength(pts) {
  let l = 0;
  for (let i = 0; i + 1 < pts.length; i++) l += dist(pts[i], pts[i + 1]);
  return l;
}

export function pointAlong(pts, t) {
  const total = polylineLength(pts);
  let want = clamp(t, 0, 1) * total;
  for (let i = 0; i + 1 < pts.length; i++) {
    const l = dist(pts[i], pts[i + 1]);
    if (want <= l || i + 2 === pts.length) {
      const k = l < EPS ? 0 : clamp(want / l, 0, 1);
      return { p: [lerp(pts[i][0], pts[i + 1][0], k), lerp(pts[i][1], pts[i + 1][1], k)], seg: i };
    }
    want -= l;
  }
  return { p: pts[pts.length - 1], seg: Math.max(0, pts.length - 2) };
}

// Drop zero-length steps and merge collinear runs.
export function simplifyPolyline(pts, tol = 1e-3) {
  const out = [];
  for (const p of pts) {
    if (out.length && dist(out[out.length - 1], p) < tol) continue;
    while (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      const cross = (b[0] - a[0]) * (p[1] - b[1]) - (b[1] - a[1]) * (p[0] - b[0]);
      const dot = (b[0] - a[0]) * (p[0] - b[0]) + (b[1] - a[1]) * (p[1] - b[1]);
      // b is redundant when it lies within 0.02 of the straight line a -> p
      if (Math.abs(cross) / (Math.hypot(p[0] - a[0], p[1] - a[1]) || 1) < 0.02 && dot >= 0) out.pop(); else break;
    }
    out.push(p);
  }
  return out;
}

// ---------- cubic Béziers ----------

export function cubicAt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}

export function cubicTangent(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const x = 3 * u * u * (p1[0] - p0[0]) + 6 * u * t * (p2[0] - p1[0]) + 3 * t * t * (p3[0] - p2[0]);
  const y = 3 * u * u * (p1[1] - p0[1]) + 6 * u * t * (p2[1] - p1[1]) + 3 * t * t * (p3[1] - p2[1]);
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

export function sampleCubic(p0, p1, p2, p3, n = 16) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(cubicAt(p0, p1, p2, p3, i / n));
  return out;
}

// ---------- path commands ----------
// A skeleton path is an array of ['M',x,y] | ['L',x,y] | ['C',x1,y1,x2,y2,x,y] | ['Z'].
// Arcs are expressed as cubics so every pen only has to understand lines and curves.

export function pathToD(cmds, d = 2) {
  let out = '';
  for (const c of cmds) {
    out += c[0];
    for (let i = 1; i < c.length; i++) out += (i > 1 ? ' ' : '') + fmt(c[i], d);
  }
  return out;
}

export function flattenPath(cmds, step = 12) {
  const polys = [];
  let cur = null, start = null, pen = null;
  for (const c of cmds) {
    if (c[0] === 'M') { cur = [[c[1], c[2]]]; polys.push(cur); start = pen = [c[1], c[2]]; }
    else if (c[0] === 'L') { pen = [c[1], c[2]]; cur.push(pen); }
    else if (c[0] === 'C') {
      const p0 = pen, p3 = [c[5], c[6]];
      const n = Math.max(4, Math.ceil((dist(p0, [c[1], c[2]]) + dist([c[1], c[2]], [c[3], c[4]]) + dist([c[3], c[4]], p3)) / step));
      for (let i = 1; i <= n; i++) cur.push(cubicAt(p0, [c[1], c[2]], [c[3], c[4]], p3, i / n));
      pen = p3;
    } else if (c[0] === 'Z') { if (start && dist(pen, start) > EPS) cur.push([start[0], start[1]]); cur.closed = true; pen = start; }
  }
  return polys;
}

export function pathBounds(cmds) {
  const pts = flattenPath(cmds, 6).flat();
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function translatePath(cmds, dx, dy) {
  return cmds.map((c) => {
    const o = [c[0]];
    for (let i = 1; i < c.length; i += 2) o.push(c[i] + dx, c[i + 1] + dy);
    return o;
  });
}

const K = 0.5522847498; // cubic approximation of a quarter circle

export function roundRectPath(x, y, w, h, r = 0) {
  r = clamp(r, 0, Math.min(w, h) / 2);
  if (r < 0.01) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
  const k = r * (1 - K);
  return [
    ['M', x + r, y], ['L', x + w - r, y], ['C', x + w - k, y, x + w, y + k, x + w, y + r],
    ['L', x + w, y + h - r], ['C', x + w, y + h - k, x + w - k, y + h, x + w - r, y + h],
    ['L', x + r, y + h], ['C', x + k, y + h, x, y + h - k, x, y + h - r],
    ['L', x, y + r], ['C', x, y + k, x + k, y, x + r, y], ['Z'],
  ];
}

export function ellipsePath(cxv, cyv, rx, ry) {
  const kx = rx * K, ky = ry * K;
  return [
    ['M', cxv + rx, cyv],
    ['C', cxv + rx, cyv + ky, cxv + kx, cyv + ry, cxv, cyv + ry],
    ['C', cxv - kx, cyv + ry, cxv - rx, cyv + ky, cxv - rx, cyv],
    ['C', cxv - rx, cyv - ky, cxv - kx, cyv - ry, cxv, cyv - ry],
    ['C', cxv + kx, cyv - ry, cxv + rx, cyv - ky, cxv + rx, cyv],
    ['Z'],
  ];
}

export function polyPath(pts, closed = true) {
  const out = pts.map((p, i) => [i ? 'L' : 'M', p[0], p[1]]);
  if (closed) out.push(['Z']);
  return out;
}

// Polyline with rounded corners, as a skeleton path.
export function roundedPolyline(pts, r) {
  if (pts.length < 3 || r < 0.01) return polyPath(pts, false);
  const out = [['M', pts[0][0], pts[0][1]]];
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const la = dist(a, b), lc = dist(b, c);
    const rr = Math.min(r, la / 2, lc / 2);
    if (rr < 0.01) { out.push(['L', b[0], b[1]]); continue; }
    const p = [b[0] + ((a[0] - b[0]) / la) * rr, b[1] + ((a[1] - b[1]) / la) * rr];
    const q = [b[0] + ((c[0] - b[0]) / lc) * rr, b[1] + ((c[1] - b[1]) / lc) * rr];
    out.push(['L', p[0], p[1]]);
    out.push(['C', lerp(p[0], b[0], K), lerp(p[1], b[1], K), lerp(q[0], b[0], K), lerp(q[1], b[1], K), q[0], q[1]]);
  }
  const last = pts[pts.length - 1];
  out.push(['L', last[0], last[1]]);
  return out;
}
