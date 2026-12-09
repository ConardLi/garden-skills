// The parts library: small parametric drawings for the things method figures
// keep needing. Each part returns skeleton primitives; the active style's pen
// draws them, so a tensor cube is crisp in a paper style and wobbly in a sketch.
//
// A primitive is { d: path, fill, stroke } where fill names a colour slot:
//   'fill'  the node's fill      'fill2' a lighter face    'fill3' a darker face
//   'paper' the page             'ink'   the node's stroke 'none'
import { roundRectPath, ellipsePath, polyPath, range } from './util.mjs';

const P = (d, fill = 'none', stroke = true, extra = {}) => ({ d, fill, stroke, ...extra });
const line = (...pts) => polyPath(pts, false);

function halfRing(x0, x1, y, ry) {
  const K = 0.5522847498, cxv = (x0 + x1) / 2, rx = (x1 - x0) / 2;
  return [['M', x0, y], ['C', x0, y + ry * K, cxv - rx * K, y + ry, cxv, y + ry], ['C', cxv + rx * K, y + ry, x1, y + ry * K, x1, y]];
}

// Each icon is drawn in the square (x, y, s, s).
export const ICONS = {
  tensor(x, y, s) {
    const d = s * 0.28, f = s - d;
    return [
      P(polyPath([[x, y + d], [x + d, y], [x + s, y], [x + f, y + d]]), 'fill2'),
      P(polyPath([[x + f, y + d], [x + s, y], [x + s, y + f], [x + f, y + s]]), 'fill3'),
      P(roundRectPath(x, y + d, f, f, 0), 'fill'),
    ];
  },
  featuremap(x, y, s) {
    const f = s * 0.62, o = (s - f) / 3;
    return range(4).map((i) => P(roundRectPath(x + (3 - i) * o, y + i * o, f, f, 0), i === 3 ? 'fill' : 'fill2'));
  },
  matrix(x, y, s) {
    const n = 4, c = s / n, out = [P(roundRectPath(x, y, s, s, 0), 'paper')];
    const shaded = new Set([0, 5, 6, 10, 15, 3, 9]);
    for (let i = 0; i < n * n; i++) if (shaded.has(i)) out.push(P(roundRectPath(x + (i % n) * c, y + Math.floor(i / n) * c, c, c, 0), i % 3 ? 'fill' : 'fill3', false));
    for (let i = 1; i < n; i++) { out.push(P(line([x + i * c, y], [x + i * c, y + s]), 'none', true, { thin: true })); out.push(P(line([x, y + i * c], [x + s, y + i * c]), 'none', true, { thin: true })); }
    out.push(P(roundRectPath(x, y, s, s, 0), 'none'));
    return out;
  },
  tokens(x, y, s) {
    const n = 4, gap = s * 0.07, c = (s - gap * (n - 1)) / n, top = y + (s - c) / 2;
    return range(n).map((i) => P(roundRectPath(x + i * (c + gap), top, c, c, c * 0.18), i === 1 ? 'fill3' : 'fill'));
  },
  vector(x, y, s) {
    const n = 5, c = s / n, left = x + (s - c * 1.15) / 2, w = c * 1.15;
    const out = range(n).map((i) => P(roundRectPath(left, y + i * c, w, c, 0), [0, 3].includes(i) ? 'fill3' : i === 2 ? 'fill2' : 'fill', false));
    for (let i = 1; i < n; i++) out.push(P(line([left, y + i * c], [left + w, y + i * c]), 'none', true, { thin: true }));
    out.push(P(roundRectPath(left, y, w, s, 0), 'none'));
    return out;
  },
  image(x, y, s) {
    const h = s * 0.78, top = y + (s - h) / 2, r = s * 0.09;
    return [
      P(roundRectPath(x, top, s, h, s * 0.06), 'fill2'),
      P(polyPath([[x + s * 0.08, top + h * 0.86], [x + s * 0.36, top + h * 0.44], [x + s * 0.54, top + h * 0.66], [x + s * 0.68, top + h * 0.52], [x + s * 0.92, top + h * 0.86]]), 'fill'),
      P(ellipsePath(x + s * 0.72, top + h * 0.27, r, r), 'fill3'),
    ];
  },
  doc(x, y, s) {
    const w = s * 0.76, left = x + (s - w) / 2, f = s * 0.24;
    return [
      P(polyPath([[left, y], [left + w - f, y], [left + w, y + f], [left + w, y + s], [left, y + s]]), 'fill2'),
      P(line([left + w - f, y], [left + w - f, y + f], [left + w, y + f])),
      ...[0.46, 0.62, 0.78].map((t, i) => P(line([left + w * 0.2, y + s * t], [left + w * (i === 2 ? 0.6 : 0.8), y + s * t]), 'none', true, { thin: true })),
    ];
  },
  chat(x, y, s) {
    const h = s * 0.66, top = y + s * 0.08, r = s * 0.14;
    const body = roundRectPath(x, top, s, h, r);
    const tail = polyPath([[x + s * 0.22, top + h - 0.5], [x + s * 0.2, top + h + s * 0.2], [x + s * 0.44, top + h - 0.5]], false);
    return [
      P(tail, 'fill2'), P(body, 'fill2'),
      P(line([x + s * 0.22, top + h * 0.38], [x + s * 0.78, top + h * 0.38]), 'none', true, { thin: true }),
      P(line([x + s * 0.22, top + h * 0.64], [x + s * 0.58, top + h * 0.64]), 'none', true, { thin: true }),
    ];
  },
  agent(x, y, s) {
    const hw = s * 0.8, hh = s * 0.58, left = x + (s - hw) / 2, top = y + s * 0.3, e = s * 0.065;
    return [
      P(line([x + s / 2, top], [x + s / 2, y + s * 0.12])),
      P(ellipsePath(x + s / 2, y + s * 0.09, s * 0.06, s * 0.06), 'ink'),
      P(roundRectPath(left - s * 0.07, top + hh * 0.3, s * 0.07, hh * 0.36, s * 0.02), 'fill'),
      P(roundRectPath(left + hw, top + hh * 0.3, s * 0.07, hh * 0.36, s * 0.02), 'fill'),
      P(roundRectPath(left, top, hw, hh, s * 0.14), 'fill2'),
      P(ellipsePath(left + hw * 0.3, top + hh * 0.42, e, e), 'ink', false),
      P(ellipsePath(left + hw * 0.7, top + hh * 0.42, e, e), 'ink', false),
      P(line([left + hw * 0.36, top + hh * 0.74], [left + hw * 0.64, top + hh * 0.74])),
    ];
  },
  user(x, y, s) {
    const r = s * 0.19, cxv = x + s / 2, K = 0.5522847498, bw = s * 0.38, by = y + s * 0.96, sy = y + s * 0.56;
    const body = [['M', cxv - bw, by], ['C', cxv - bw, sy + (by - sy) * (1 - K), cxv - bw * K, sy, cxv, sy], ['C', cxv + bw * K, sy, cxv + bw, sy + (by - sy) * (1 - K), cxv + bw, by], ['Z']];
    return [P(body, 'fill2'), P(ellipsePath(cxv, y + s * 0.27, r, r), 'fill2')];
  },
  db(x, y, s) {
    const w = s * 0.8, left = x + (s - w) / 2, ry = s * 0.13, K = 0.5522847498, x1 = left + w, cxv = left + w / 2, rx = w / 2;
    const top = [['M', left, y + ry], ['C', left, y + ry - ry * K, cxv - rx * K, y, cxv, y], ['C', cxv + rx * K, y, x1, y + ry - ry * K, x1, y + ry]];
    const main = [...top, ['L', x1, y + s - ry], ['C', x1, y + s - ry + ry * K, cxv + rx * K, y + s, cxv, y + s], ['C', cxv - rx * K, y + s, left, y + s - ry + ry * K, left, y + s - ry], ['Z']];
    return [P(main, 'fill2'), P(halfRing(left, x1, y + ry, ry)), P(halfRing(left, x1, y + ry + (s - 2 * ry) * 0.36, ry), 'none', true, { thin: true }), P(halfRing(left, x1, y + ry + (s - 2 * ry) * 0.72, ry), 'none', true, { thin: true })];
  },
  gear(x, y, s) {
    const cxv = x + s / 2, cyv = y + s / 2, teeth = 8, ro = s * 0.48, ri = s * 0.37, pts = [];
    for (let i = 0; i < teeth; i++) {
      const a = (i / teeth) * Math.PI * 2, w = (Math.PI / teeth) * 0.5;
      for (const [da, rr] of [[-w * 1.5, ri], [-w * 0.75, ro], [w * 0.75, ro], [w * 1.5, ri]]) pts.push([cxv + Math.cos(a + da) * rr, cyv + Math.sin(a + da) * rr]);
    }
    return [P(polyPath(pts), 'fill2'), P(ellipsePath(cxv, cyv, s * 0.15, s * 0.15), 'paper')];
  },
  cloud(x, y, s) {
    const b = y + s * 0.8, K = 0.5522847498;
    const arc = (x0, x1, top) => { const cxv = (x0 + x1) / 2, rx = (x1 - x0) / 2, ry = b - top; return [['C', x0, b - ry * K * 1.3, cxv - rx * K, top, cxv, top], ['C', cxv + rx * K, top, x1, b - ry * K * 1.3, x1, b]]; };
    const d = [['M', x + s * 0.06, b], ...arc(x + s * 0.06, x + s * 0.4, y + s * 0.42).slice(0, 1), ['C', x + s * 0.3, y + s * 0.12, x + s * 0.68, y + s * 0.1, x + s * 0.7, y + s * 0.4],
      ['C', x + s * 0.98, y + s * 0.38, x + s * 1.02, y + s * 0.8, x + s * 0.8, b], ['Z']];
    d[1] = ['C', x - s * 0.06, y + s * 0.6, x + s * 0.08, y + s * 0.36, x + s * 0.26, y + s * 0.42];
    return [P(d, 'fill2')];
  },
  mha(x, y, s) { // Multi-Head Attention: Q/K/V parallel heads converging to output projection
    const out = [];
    const bw = s * 0.24, bh = s * 0.26, top = y + s * 0.66, outY = y + s * 0.08;
    for (let i = 0; i < 3; i++) {
      const lx = x + i * (s * 0.38);
      out.push(P(roundRectPath(lx, top, bw, bh, s * 0.04), i === 1 ? 'fill3' : 'fill'));
      out.push(P(line([lx + bw / 2, top], [x + s / 2, outY + bh]), 'none', true, { thin: true }));
    }
    out.push(P(roundRectPath(x + s * 0.18, outY, s * 0.64, bh, s * 0.05), 'fill2'));
    return out;
  },
  conv3d(x, y, s) { // 3D Convolution spatial-temporal pyramid frustum
    return [
      P(polyPath([[x + s * 0.04, y + s * 0.18], [x + s * 0.44, y + s * 0.06], [x + s * 0.44, y + s * 0.82], [x + s * 0.04, y + s * 0.94]]), 'fill2'),
      P(polyPath([[x + s * 0.44, y + s * 0.06], [x + s * 0.94, y + s * 0.32], [x + s * 0.94, y + s * 0.68], [x + s * 0.44, y + s * 0.82]]), 'fill3'),
      P(roundRectPath(x + s * 0.68, y + s * 0.32, s * 0.28, s * 0.36, s * 0.03), 'fill'),
    ];
  },
  lora(x, y, s) { // LoRA low-rank bypass adapter (down-rank A -> bottleneck -> up-rank B)
    const cxv = x + s / 2;
    return [
      P(polyPath([[x + s * 0.12, y + s * 0.08], [x + s * 0.88, y + s * 0.08], [cxv + s * 0.14, y + s * 0.44], [cxv - s * 0.14, y + s * 0.44]]), 'fill2'),
      P(polyPath([[cxv - s * 0.14, y + s * 0.56], [cxv + s * 0.14, y + s * 0.56], [x + s * 0.88, y + s * 0.92], [x + s * 0.12, y + s * 0.92]]), 'fill'),
      P(line([cxv, y + s * 0.44], [cxv, y + s * 0.56])),
    ];
  },
  stopgrad(x, y, s) { // Stop-gradient / detached tensor gate (double bar + diagonal slash)
    const r = s * 0.42, cxv = x + s / 2, cyv = y + s / 2;
    return [
      P(ellipsePath(cxv, cyv, r, r), 'fill2'),
      P(line([cxv - r * 0.36, cyv - r * 0.45], [cxv - r * 0.36, cyv + r * 0.45])),
      P(line([cxv + r * 0.36, cyv - r * 0.45], [cxv + r * 0.36, cyv + r * 0.45])),
      P(line([cxv - r * 0.72, cyv + r * 0.72], [cxv + r * 0.72, cyv - r * 0.72])),
    ];
  },
  router(x, y, s) { // MoE Top-k router switch
    const cyv = y + s / 2;
    return [
      P(roundRectPath(x + s * 0.05, cyv - s * 0.16, s * 0.3, s * 0.32, s * 0.05), 'fill3'),
      P(line([x + s * 0.35, cyv], [x + s * 0.68, y + s * 0.2])),
      P(line([x + s * 0.35, cyv], [x + s * 0.68, cyv]), 'none', true, { thin: true }),
      P(line([x + s * 0.35, cyv], [x + s * 0.68, y + s * 0.8])),
      P(roundRectPath(x + s * 0.68, y + s * 0.08, s * 0.26, s * 0.22, s * 0.04), 'fill'),
      P(roundRectPath(x + s * 0.68, cyv - s * 0.11, s * 0.26, s * 0.22, s * 0.04), 'paper'),
      P(roundRectPath(x + s * 0.68, y + s * 0.7, s * 0.26, s * 0.22, s * 0.04), 'fill2'),
    ];
  },
  loss(x, y, s) { // Loss / objective target bullseye
    const cxv = x + s / 2, cyv = y + s / 2;
    return [
      P(ellipsePath(cxv, cyv, s * 0.45, s * 0.45), 'fill2'),
      P(ellipsePath(cxv, cyv, s * 0.27, s * 0.27), 'paper'),
      P(ellipsePath(cxv, cyv, s * 0.12, s * 0.12), 'fill3'),
    ];
  },
};

// State badges, drawn in the square (x, y, s, s).
export const BADGES = {
  trainable(x, y, s) { // flame
    const cxv = x + s / 2;
    const d = [['M', cxv, y + s * 0.02],
      ['C', cxv + s * 0.1, y + s * 0.3, cxv + s * 0.42, y + s * 0.42, cxv + s * 0.36, y + s * 0.72],
      ['C', cxv + s * 0.3, y + s * 1.0, cxv - s * 0.3, y + s * 1.0, cxv - s * 0.36, y + s * 0.72],
      ['C', cxv - s * 0.4, y + s * 0.52, cxv - s * 0.2, y + s * 0.44, cxv - s * 0.16, y + s * 0.3],
      ['C', cxv - s * 0.06, y + s * 0.4, cxv - s * 0.02, y + s * 0.26, cxv, y + s * 0.02], ['Z']];
    return [P(d, 'accent', false)];
  },
  frozen(x, y, s) { // snowflake
    const cxv = x + s / 2, cyv = y + s / 2, r = s * 0.46, out = [];
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 2, c = Math.cos(a), sn = Math.sin(a);
      out.push(P(line([cxv - c * r, cyv - sn * r], [cxv + c * r, cyv + sn * r]), 'none', true, { accent: true }));
      for (const dir of [1, -1]) {
        const bx = cxv + dir * c * r * 0.62, byv = cyv + dir * sn * r * 0.62, t = r * 0.27;
        for (const da of [0.9, -0.9]) out.push(P(line([bx, byv], [bx + dir * Math.cos(a + da) * t, byv + dir * Math.sin(a + da) * t]), 'none', true, { accent: true }));
      }
    }
    return out;
  },
  error(x, y, s) {
    const cxv = x + s / 2;
    return [
      P(polyPath([[cxv, y + s * 0.04], [x + s * 0.98, y + s * 0.94], [x + s * 0.02, y + s * 0.94]]), 'accent', false),
      P(line([cxv, y + s * 0.38], [cxv, y + s * 0.66]), 'none', true, { onAccent: true }),
      P(ellipsePath(cxv, y + s * 0.8, s * 0.045, s * 0.045), 'paper', false),
    ];
  },
  active(x, y, s) { // bolt
    return [P(polyPath([[x + s * 0.6, y], [x + s * 0.14, y + s * 0.58], [x + s * 0.46, y + s * 0.58], [x + s * 0.36, y + s], [x + s * 0.86, y + s * 0.4], [x + s * 0.54, y + s * 0.4]]), 'accent', false)];
  },
};

// Operator symbols inside the operator circle. Anything else is set as text.
export function operatorStrokes(label, cxv, cyv, r) {
  const a = r * 0.52, b = a * Math.SQRT1_2;
  if (['+', '⊕', '＋', 'add', 'sum'].includes(label)) return [line([cxv - a, cyv], [cxv + a, cyv]), line([cxv, cyv - a], [cxv, cyv + a])];
  if (['×', 'x', '*', '⊗', '✕', 'mul'].includes(label)) return [line([cxv - b, cyv - b], [cxv + b, cyv + b]), line([cxv - b, cyv + b], [cxv + b, cyv - b])];
  if (['-', '−', '⊖', 'sub'].includes(label)) return [line([cxv - a, cyv], [cxv + a, cyv])];
  if (['·', '⊙', 'dot'].includes(label)) return [ellipsePath(cxv, cyv, r * 0.14, r * 0.14)];
  if (['||', '∥', 'concat', '⧺'].includes(label)) return [line([cxv - a * 0.36, cyv - a], [cxv - a * 0.36, cyv + a]), line([cxv + a * 0.36, cyv - a], [cxv + a * 0.36, cyv + a])];
  return null;
}
