// Node shapes as skeleton geometry: clean paths that pens later draw in their
// own hand. Also answers "where exactly does a line meet this shape".
import { clamp, roundRectPath, ellipsePath, polyPath, flattenPath, EPS } from './util.mjs';

export const SHAPES = ['rect', 'pill', 'parallelogram', 'cylinder', 'diamond', 'ellipse', 'circle', 'hexagon', 'doc', 'document', 'encoder', 'decoder', 'stack'];

const K = 0.5522847498;

// Size a shape needs to hold a text block of tw x th. `dy` shifts the text
// centre where the shape's visual centre is not its box centre.
export function fitShape(shape, tw, th, m, { flow = 'right' } = {}) {
  const n = m.node;
  let w = Math.max(n.minW, tw + 2 * n.padX), h = Math.max(n.minH, th + 2 * n.padY), dy = 0, dx = 0;
  switch (shape) {
    case 'pill': w = Math.max(n.minW, tw + 2 * n.padX + h * 0.22); break;
    case 'parallelogram': w = Math.max(n.minW, tw + 1.5 * n.padX + h * 0.3); break;
    case 'hexagon': w = Math.max(n.minW, tw + 1.4 * n.padX + h * 0.34); break;
    case 'cylinder': { const ry = cylinderRy(h, n); h += ry * 0.9; dy = ry * 0.5; break; }
    case 'document': { const a = h * 0.12; h += a; dy = -a * 0.45; break; }
    case 'doc': w = Math.max(n.minW, tw + 2 * n.padX + n.padY * 0.5); break;
    case 'diamond': {
      const b = th + n.padY * 0.95;
      const a = tw / (2 * (1 - th / (2 * b))) + n.padX * 0.55;
      w = Math.max(n.minW * 1.15, 2 * a); h = Math.max(n.minH * 1.3, 2 * b);
      break;
    }
    case 'ellipse': {
      const b = th / 2 + n.padY * 1.05;
      const a = tw / 2 / Math.sqrt(1 - (th / (2 * b)) ** 2) + n.padX * 0.35;
      w = Math.max(n.minW, 2 * a); h = Math.max(n.minH, 2 * b);
      break;
    }
    case 'circle': { const d = Math.max(tw + n.padY * 1.3, th + n.padY * 0.9, n.minH * 0.78); w = d; h = d; break; }
    case 'encoder': case 'decoder':
      if (flow === 'right') w = Math.max(n.minW, tw + 2.3 * n.padX); else h += n.padY * 0.6;
      break;
    case 'stack': { const o = stackOffset(n); w += 2 * o; h += 2 * o; dx = -o; dy = o; break; }
    default: break;
  }
  return { w, h, dx, dy };
}

const cylinderRy = (h, n) => clamp(h * 0.16, n.minH * 0.1, n.minH * 0.24);
const stackOffset = (n) => n.padY * 0.42;

function halfEllipse(x0, x1, y, ry, down) {
  // Two quarter arcs from (x0, y) to (x1, y), bulging down (or up).
  const cxv = (x0 + x1) / 2, rx = (x1 - x0) / 2, s = down ? 1 : -1;
  return [
    ['C', x0, y + s * ry * K, cxv - rx * K, y + s * ry, cxv, y + s * ry],
    ['C', cxv + rx * K, y + s * ry, x1, y + s * ry * K, x1, y],
  ];
}

// Skeleton of a shape in the box (x, y, w, h).
// { back: paths painted first (filled), main: the filled outline, extras: stroke-only details }
export function shapeOutline(shape, x, y, w, h, m, { flow = 'right', radius } = {}) {
  const n = m.node;
  const r = radius ?? n.radius;
  switch (shape) {
    case 'pill': return { main: roundRectPath(x, y, w, h, h / 2) };
    case 'parallelogram': { const s = Math.min(h * 0.3, w * 0.2); return { main: polyPath([[x + s, y], [x + w, y], [x + w - s, y + h], [x, y + h]]) }; }
    case 'hexagon': { const s = Math.min(h * 0.34, w * 0.22); return { main: polyPath([[x + s, y], [x + w - s, y], [x + w, y + h / 2], [x + w - s, y + h], [x + s, y + h], [x, y + h / 2]]) }; }
    case 'diamond': return { main: polyPath([[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]]) };
    case 'ellipse': return { main: ellipsePath(x + w / 2, y + h / 2, w / 2, h / 2) };
    case 'circle': { const rr = Math.min(w, h) / 2; return { main: ellipsePath(x + w / 2, y + h / 2, rr, rr) }; }
    case 'cylinder': {
      const ry = cylinderRy(h / 1.14, n);
      return {
        main: [['M', x, y + ry], ...halfEllipse(x, x + w, y + ry, ry, false), ['L', x + w, y + h - ry], ...halfEllipse(x + w, x, y + h - ry, ry, true), ['Z']],
        extras: [[['M', x, y + ry], ...halfEllipse(x, x + w, y + ry, ry, true)]],
      };
    }
    case 'doc': {
      const f = Math.min(h * 0.32, w * 0.2, n.minH * 0.3);
      return {
        main: polyPath([[x, y], [x + w - f, y], [x + w, y + f], [x + w, y + h], [x, y + h]]),
        extras: [polyPath([[x + w - f, y], [x + w - f, y + f], [x + w, y + f]], false)],
      };
    }
    case 'document': {
      const a = h * 0.107, yb = y + h - a;
      return {
        main: [['M', x, y], ['L', x + w, y], ['L', x + w, yb],
          ['C', x + w * 0.83, yb - 1.9 * a, x + w * 0.67, yb - 1.9 * a, x + w / 2, yb],
          ['C', x + w * 0.33, yb + 1.3 * a, x + w * 0.17, yb + 1.3 * a, x, yb], ['Z']],
      };
    }
    case 'encoder': case 'decoder': {
      const narrowEnd = shape === 'encoder';
      if (flow === 'right') {
        const t = h * 0.2;
        const pts = narrowEnd ? [[x, y], [x + w, y + t], [x + w, y + h - t], [x, y + h]] : [[x, y + t], [x + w, y], [x + w, y + h], [x, y + h - t]];
        return { main: polyPath(pts) };
      }
      const t = w * 0.14;
      const pts = narrowEnd ? [[x, y], [x + w, y], [x + w - t, y + h], [x + t, y + h]] : [[x + t, y], [x + w - t, y], [x + w, y + h], [x, y + h]];
      return { main: polyPath(pts) };
    }
    case 'stack': {
      const o = stackOffset(n), fw = w - 2 * o, fh = h - 2 * o;
      return {
        back: [roundRectPath(x + 2 * o, y, fw, fh, r), roundRectPath(x + o, y + o, fw, fh, r)],
        main: roundRectPath(x, y + 2 * o, fw, fh, r),
      };
    }
    default: return { main: roundRectPath(x, y, w, h, r) };
  }
}

// ---------- ports ----------
// Sides are N, E, S, W. A port is addressed by its coordinate along the side
// (x for N/S, y for E/W); the returned point lies on the real outline.

export const SIDES = ['N', 'E', 'S', 'W'];
export const OPPOSITE = { N: 'S', S: 'N', E: 'W', W: 'E' };
export const NORMAL = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
export const isHorizontalSide = (s) => s === 'E' || s === 'W';

export function geomPolys(geom) {
  if (!geom._polys) {
    const paths = geom.outline ? [...(geom.outline.back || []), geom.outline.main] : [];
    geom._polys = paths.flatMap((p) => flattenPath(p, 3));
    for (const r of geom.extraRects || []) geom._polys.push([[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h], [r.x, r.y]]);
  }
  return geom._polys;
}

function rayHit(polys, origin, dir, maxLen) {
  let best = maxLen;
  for (const poly of polys) {
    for (let i = 0; i + 1 < poly.length; i++) {
      const a = poly[i], b = poly[i + 1];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const den = dir[0] * ey - dir[1] * ex;
      if (Math.abs(den) < EPS) continue;
      const t = ((a[0] - origin[0]) * ey - (a[1] - origin[1]) * ex) / den;
      const u = ((a[0] - origin[0]) * dir[1] - (a[1] - origin[1]) * dir[0]) / den;
      if (t >= -EPS && u >= -EPS && u <= 1 + EPS && t < best) best = t;
    }
  }
  return best;
}

export function portPoint(geom, side, coord) {
  const { x, y, w, h } = geom;
  const inward = [-NORMAL[side][0], -NORMAL[side][1]];
  const origin = side === 'N' ? [coord, y - 1] : side === 'S' ? [coord, y + h + 1] : side === 'W' ? [x - 1, coord] : [x + w + 1, coord];
  const maxLen = (isHorizontalSide(side) ? w : h) + 2;
  const t = rayHit(geomPolys(geom), origin, inward, maxLen);
  const depth = t >= maxLen ? 0 : Math.max(0, t - 1);
  return [origin[0] + inward[0] * (depth + 1), origin[1] + inward[1] * (depth + 1)];
}

// Preferred coordinate for a single port on this side.
export function sideCenter(geom, side) {
  if (geom.anchor) {
    if (isHorizontalSide(side) && geom.anchor.y != null) return geom.anchor.y;
    if (!isHorizontalSide(side) && geom.anchor.x != null) return geom.anchor.x;
  }
  return isHorizontalSide(side) ? geom.y + geom.h / 2 : geom.x + geom.w / 2;
}

// Stretch of a side where lines can attach without ending up on a corner or a
// steep slant: [lo, hi] around the side's centre.
export function sideExtent(geom, side) {
  if (geom._ext?.[side]) return geom._ext[side];
  const horizontal = isHorizontalSide(side);
  const lo0 = horizontal ? geom.y : geom.x, len = horizontal ? geom.h : geom.w, across = horizontal ? geom.w : geom.h;
  const c = sideCenter(geom, side);
  const limit = Math.min(across * 0.3, len * 0.2) + 0.5;
  const depthAt = (v) => {
    const p = portPoint(geom, side, v);
    return side === 'N' ? p[1] - geom.y : side === 'S' ? geom.y + geom.h - p[1] : side === 'W' ? p[0] - geom.x : geom.x + geom.w - p[0];
  };
  const steps = 16, d = len / 2 / steps;
  let lo = c, hi = c;
  for (let i = 1; i <= steps && c - i * d >= lo0 + len * 0.06 && depthAt(c - i * d) <= limit; i++) lo = c - i * d;
  for (let i = 1; i <= steps && c + i * d <= lo0 + len * 0.94 && depthAt(c + i * d) <= limit; i++) hi = c + i * d;
  (geom._ext ||= {})[side] = [lo, hi];
  return geom._ext[side];
}

// Top-left corner of a state badge of size `s`. It sits on the box's top-right corner,
// or for a diamond / ellipse / circle on the outline at that corner's direction, so it
// stays attached to the shape (schema 2 only: v1 renderings stay byte-identical).
export function badgeBox(n, s, onOutline = false) {
  if (n.shape === 'icon' && n.icon) return { x: n.icon.x + n.icon.s - s * 0.62, y: n.icon.y - s * 0.42 };
  if (onOutline && n.shape === 'diamond') return { x: n.x + n.w * 0.75 - s * 0.35, y: n.y + n.h * 0.25 - s * 0.65 };
  if (onOutline && (n.shape === 'ellipse' || n.shape === 'circle')) {
    const rx = n.shape === 'circle' ? Math.min(n.w, n.h) / 2 : n.w / 2, ry = n.shape === 'circle' ? rx : n.h / 2;
    return { x: n.x + n.w / 2 + rx * Math.SQRT1_2 - s * 0.4, y: n.y + n.h / 2 - ry * Math.SQRT1_2 - s * 0.6 };
  }
  return { x: n.x + n.w - s * 0.62, y: n.y - s * 0.42 };
}

