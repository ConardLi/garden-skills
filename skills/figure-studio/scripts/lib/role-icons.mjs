// Small line icons that say what a box is at a glance: a window for a client,
// a cylinder for a store, a shield for a gateway. Drawn by the style's pen in
// the node's own stroke colour, inside the square (x, y, s, s). They repeat
// what the role already says, so a figure means the same without them.
import { roundRectPath, ellipsePath, polyPath } from './util.mjs';

const P = (d, fill = 'none', extra = {}) => ({ d, fill, stroke: true, ...extra });

// Unit-square path helpers.
const at = (x, y, s) => ([u, v]) => [x + u * s, y + v * s];
const curve = (x, y, s, list) => list.map(([cmd, ...nums]) => [cmd, ...nums.map((n, i) => (i % 2 === 0 ? x + n * s : y + n * s))]);

export const ROLE_ICONS = {
  window(x, y, s) {
    return [
      P(roundRectPath(x + 0.08 * s, y + 0.16 * s, 0.84 * s, 0.68 * s, 0.1 * s)),
      P(polyPath([[x + 0.08 * s, y + 0.36 * s], [x + 0.92 * s, y + 0.36 * s]], false)),
    ];
  },
  code(x, y, s) {
    const p = at(x, y, s);
    return [
      P(polyPath([p([0.38, 0.24]), p([0.12, 0.5]), p([0.38, 0.76])], false)),
      P(polyPath([p([0.62, 0.24]), p([0.88, 0.5]), p([0.62, 0.76])], false)),
    ];
  },
  db(x, y, s) {
    const cx = x + 0.5 * s, rx = 0.34 * s, ry = 0.11 * s, top = y + 0.22 * s, bot = y + 0.78 * s;
    const K = 0.5522847498;
    const arc = (yy) => [['M', cx - rx, yy], ['C', cx - rx, yy + ry * K, cx - rx * K, yy + ry, cx, yy + ry], ['C', cx + rx * K, yy + ry, cx + rx, yy + ry * K, cx + rx, yy]];
    return [
      P(ellipsePath(cx, top, rx, ry)),
      P([['M', cx - rx, top], ['L', cx - rx, bot]]),
      P([['M', cx + rx, top], ['L', cx + rx, bot]]),
      P(arc((top + bot) / 2)),
      P(arc(bot)),
    ];
  },
  queue(x, y, s) {
    const p = at(x, y, s);
    return [0.3, 0.5, 0.7].map((v) => P(polyPath([p([0.14, v]), p([0.86, v])], false)));
  },
  shield(x, y, s) {
    return [P([...curve(x, y, s, [['M', 0.5, 0.08], ['L', 0.84, 0.22], ['L', 0.84, 0.48], ['C', 0.84, 0.72, 0.68, 0.86, 0.5, 0.94], ['C', 0.32, 0.86, 0.16, 0.72, 0.16, 0.48], ['L', 0.16, 0.22]]), ['Z']])];
  },
  cloud(x, y, s) {
    return [P([...curve(x, y, s, [['M', 0.27, 0.76], ['C', 0.08, 0.76, 0.06, 0.5, 0.27, 0.49], ['C', 0.28, 0.27, 0.54, 0.22, 0.62, 0.4], ['C', 0.76, 0.32, 0.93, 0.44, 0.86, 0.58], ['C', 0.98, 0.62, 0.95, 0.77, 0.8, 0.76]]), ['Z']])];
  },
  spark(x, y, s) {
    return [P([...curve(x, y, s, [['M', 0.5, 0.08], ['C', 0.55, 0.42, 0.58, 0.45, 0.92, 0.5], ['C', 0.58, 0.55, 0.55, 0.58, 0.5, 0.92], ['C', 0.45, 0.58, 0.42, 0.55, 0.08, 0.5], ['C', 0.42, 0.45, 0.45, 0.42, 0.5, 0.08]]), ['Z']])];
  },
  pulse(x, y, s) {
    const p = at(x, y, s);
    return [P(polyPath([p([0.06, 0.54]), p([0.3, 0.54]), p([0.4, 0.28]), p([0.56, 0.8]), p([0.66, 0.5]), p([0.94, 0.5])], false))];
  },
  person(x, y, s) {
    return [
      P(ellipsePath(x + 0.5 * s, y + 0.32 * s, 0.16 * s, 0.16 * s)),
      P(curve(x, y, s, [['M', 0.16, 0.9], ['C', 0.16, 0.6, 0.84, 0.6, 0.84, 0.9]])),
    ];
  },
  external(x, y, s) {
    const p = at(x, y, s);
    return [
      P(polyPath([p([0.52, 0.2]), p([0.14, 0.2]), p([0.14, 0.86]), p([0.8, 0.86]), p([0.8, 0.48])], false)),
      P(polyPath([p([0.46, 0.54]), p([0.88, 0.12])], false)),
      P(polyPath([p([0.6, 0.12]), p([0.88, 0.12]), p([0.88, 0.4])], false)),
    ];
  },
  table(x, y, s) {
    const p = at(x, y, s);
    return [
      P(roundRectPath(x + 0.12 * s, y + 0.18 * s, 0.76 * s, 0.64 * s, 0.06 * s)),
      P(polyPath([p([0.12, 0.4]), p([0.88, 0.4])], false)),
      P(polyPath([p([0.42, 0.18]), p([0.42, 0.82])], false)),
    ];
  },
  // Timeline events.
  alert(x, y, s) {
    const p = at(x, y, s);
    return [
      P(polyPath([p([0.5, 0.12]), p([0.92, 0.86]), p([0.08, 0.86])], true)),
      P(polyPath([p([0.5, 0.38]), p([0.5, 0.6])], false)),
      P(polyPath([p([0.5, 0.71]), p([0.5, 0.74])], false)),
    ];
  },
  upload(x, y, s) {
    const p = at(x, y, s);
    return [
      P(polyPath([p([0.5, 0.66]), p([0.5, 0.14])], false)),
      P(polyPath([p([0.28, 0.36]), p([0.5, 0.14]), p([0.72, 0.36])], false)),
      P(polyPath([p([0.14, 0.62]), p([0.14, 0.86]), p([0.86, 0.86]), p([0.86, 0.62])], false)),
    ];
  },
  check(x, y, s) {
    const p = at(x, y, s);
    return [
      P(ellipsePath(x + 0.5 * s, y + 0.5 * s, 0.4 * s, 0.4 * s)),
      P(polyPath([p([0.32, 0.52]), p([0.45, 0.65]), p([0.69, 0.38])], false)),
    ];
  },
  flag(x, y, s) {
    const p = at(x, y, s);
    return [
      P(polyPath([p([0.22, 0.9]), p([0.22, 0.1])], false)),
      P(polyPath([p([0.22, 0.14]), p([0.8, 0.14]), p([0.66, 0.32]), p([0.8, 0.5]), p([0.22, 0.5])], false)),
    ];
  },
  // Not a role: the "to be confirmed" mark on assumed elements.
  question(x, y, s) {
    return [
      P(ellipsePath(x + 0.5 * s, y + 0.5 * s, 0.42 * s, 0.42 * s)),
      P(curve(x, y, s, [['M', 0.36, 0.38], ['C', 0.36, 0.22, 0.64, 0.22, 0.64, 0.38], ['C', 0.64, 0.5, 0.5, 0.5, 0.5, 0.6]])),
      P(polyPath([[x + 0.5 * s, y + 0.7 * s], [x + 0.5 * s, y + 0.74 * s]], false)),
    ];
  },
};
