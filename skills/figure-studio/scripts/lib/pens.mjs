// Pens turn skeleton paths into marks. A pen never moves a line further from
// the skeleton than the style's `maxDisplacement`, so a layout that passed the
// gates still holds after it is drawn by hand. All randomness comes from a
// seed derived from the element id: same input, same strokes, and editing one
// node leaves the others' lines alone.
//
// The marker's double stroke and hachure fill follow the idea of rough.js
// (Preet Shihn, MIT) with our own bounded, low-frequency displacement.
import { rng, flattenPath, dist, fmt, clamp, lerp, pathToD } from './util.mjs';

// Split a skeleton path into strokes: runs of segments that join smoothly.
// A rounded rectangle is one continuous stroke; a diamond is four.
function strokesOf(cmds, step) {
  const subpaths = [];
  let cur = null, pen = null, start = null;
  for (const c of cmds) {
    if (c[0] === 'M') { cur = { segs: [], closed: false }; subpaths.push(cur); pen = start = [c[1], c[2]]; }
    else if (c[0] === 'L') { cur.segs.push({ type: 'L', a: pen, b: [c[1], c[2]] }); pen = [c[1], c[2]]; }
    else if (c[0] === 'C') { cur.segs.push({ type: 'C', a: pen, c1: [c[1], c[2]], c2: [c[3], c[4]], b: [c[5], c[6]] }); pen = [c[5], c[6]]; }
    else if (c[0] === 'Z') { if (dist(pen, start) > 0.01) cur.segs.push({ type: 'L', a: pen, b: start }); cur.closed = true; pen = start; }
  }
  const out = [];
  const tangentIn = (s) => (s.type === 'L' ? [s.b[0] - s.a[0], s.b[1] - s.a[1]] : nz([s.c1[0] - s.a[0], s.c1[1] - s.a[1]], [s.b[0] - s.a[0], s.b[1] - s.a[1]]));
  const tangentOut = (s) => (s.type === 'L' ? [s.b[0] - s.a[0], s.b[1] - s.a[1]] : nz([s.b[0] - s.c2[0], s.b[1] - s.c2[1]], [s.b[0] - s.a[0], s.b[1] - s.a[1]]));
  const smooth = (p, q) => { const a = tangentOut(p), b = tangentIn(q); const cos = (a[0] * b[0] + a[1] * b[1]) / ((Math.hypot(...a) || 1) * (Math.hypot(...b) || 1)); return cos > 0.86; };
  for (const sp of subpaths) {
    const segs = sp.segs.filter((s) => dist(s.a, s.b) > 0.01 || s.type === 'C');
    if (!segs.length) continue;
    const n = segs.length;
    const breaks = [];
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; if ((j !== 0 || sp.closed) && !smooth(segs[i], segs[j])) breaks.push(j); if (j === 0 && !sp.closed) breaks.push(0); }
    const sample = (list) => {
      const pts = [];
      for (const s of list) {
        const poly = s.type === 'L' ? [s.a, s.b] : flattenPath([['M', ...s.a], ['C', ...s.c1, ...s.c2, ...s.b]], step)[0];
        for (const p of poly) if (!pts.length || dist(pts[pts.length - 1], p) > 0.01) pts.push(p);
      }
      return pts;
    };
    if (!breaks.length) { out.push({ pts: sample(segs), closed: sp.closed }); continue; }
    const uniq = [...new Set(breaks)].sort((a, b) => a - b);
    for (let b = 0; b < uniq.length; b++) {
      const from = uniq[b], to = uniq[(b + 1) % uniq.length];
      const list = [];
      for (let i = from; ; i = (i + 1) % n) { list.push(segs[i]); if ((i + 1) % n === to) break; if (list.length > n) break; }
      out.push({ pts: sample(list), closed: false, corner: true });
      if (uniq.length === 1) break;
    }
  }
  return out;
}
const nz = (v, fallback) => (Math.hypot(v[0], v[1]) > 1e-6 ? v : fallback);

// Resample a polyline at an even spacing, keeping the end points.
function resample(pts, spacing, closed) {
  const total = pts.slice(1).reduce((s, p, i) => s + dist(p, pts[i]), 0);
  const n = Math.max(closed ? 6 : 2, Math.round(total / spacing));
  const out = [];
  let seg = 0, acc = 0;
  for (let i = 0; i <= n; i++) {
    const want = (total * i) / n;
    while (seg + 2 < pts.length && acc + dist(pts[seg], pts[seg + 1]) < want) { acc += dist(pts[seg], pts[seg + 1]); seg++; }
    const l = dist(pts[seg], pts[seg + 1]) || 1;
    const t = clamp((want - acc) / l, 0, 1);
    out.push([lerp(pts[seg][0], pts[seg + 1][0], t), lerp(pts[seg][1], pts[seg + 1][1], t), want]);
  }
  return { pts: out, total };
}

// Low-frequency noise: random knots every `corr` units, cosine in between.
// Bounded by `amp` everywhere.
function noise1d(rnd, total, corr, amp, closed) {
  const n = Math.max(2, Math.ceil(total / corr) + 1);
  const knots = Array.from({ length: n }, () => rnd.sym(amp));
  if (closed) knots[n - 1] = knots[0];
  return (s) => {
    const x = clamp((s / total) * (n - 1), 0, n - 1 - 1e-9), i = Math.floor(x), t = x - i;
    const k = (1 - Math.cos(t * Math.PI)) / 2;
    return knots[i] * (1 - k) + knots[i + 1] * k;
  };
}

function splineD(pts, closed) {
  const n = pts.length;
  if (n === 2) return `M${fmt(pts[0][0])} ${fmt(pts[0][1])}L${fmt(pts[1][0])} ${fmt(pts[1][1])}`;
  const at = (i) => (closed ? pts[((i % (n - 1)) + (n - 1)) % (n - 1)] : pts[clamp(i, 0, n - 1)]);
  let d = `M${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  for (let i = 0; i + 1 < n; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    d += `C${fmt(p1[0] + (p2[0] - p0[0]) / 6)} ${fmt(p1[1] + (p2[1] - p0[1]) / 6)} ${fmt(p2[0] - (p3[0] - p1[0]) / 6)} ${fmt(p2[1] - (p3[1] - p1[1]) / 6)} ${fmt(p2[0])} ${fmt(p2[1])}`;
  }
  return d;
}

// One hand-drawn pass over a stroke. Returns path data and the largest
// distance any sample moved from the skeleton.
function wobble(stroke, rnd, { amp, corr, overshoot = 0, endJitter = amp * 0.6 }) {
  const spacing = Math.max(corr / 3, 2);
  const { pts, total } = resample(stroke.pts, spacing, stroke.closed);
  if (total < 0.5) return { d: '', disp: 0 };
  const f = noise1d(rnd, total, corr, amp, stroke.closed);
  const g = stroke.closed ? () => 0 : noise1d(rnd, total, corr * 1.7, endJitter * 0.5, false);
  let disp = 0;
  const out = pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const l = dist(a, b) || 1, tx = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l;
    const across = f(p[2]), along = g(p[2]);
    disp = Math.max(disp, Math.hypot(across, along));
    return [p[0] - ty * across + tx * along, p[1] + tx * across + ty * along];
  });
  if (stroke.closed) {
    // a closed shape drawn in one go: the end runs a little past the start
    const extra = Math.min(3, out.length - 2);
    const lap = out.slice(1, 1 + extra).map((p) => [p[0] + rnd.sym(amp * 0.35), p[1] + rnd.sym(amp * 0.35)]);
    disp = Math.max(disp, amp * 1.0);
    return { d: splineD([...out, ...lap], false), disp };
  }
  if (overshoot > 0 && out.length >= 2) {
    const ext = (p, q, len) => { const l = dist(p, q) || 1; return [p[0] + ((p[0] - q[0]) / l) * len, p[1] + ((p[1] - q[1]) / l) * len]; };
    const o0 = rnd.between(0.15, 1) * overshoot, o1 = rnd.between(0.15, 1) * overshoot;
    out[0] = ext(out[0], out[1], o0); out[out.length - 1] = ext(out[out.length - 1], out[out.length - 2], o1);
    disp = Math.max(disp, o0, o1);
  }
  return { d: splineD(out, false), disp };
}

// Scanline hatching of a filled outline (even-odd), at any angle.
function hatchLines(cmds, gap, angleDeg, phase = 0) {
  const polys = flattenPath(cmds, 3);
  const a = (angleDeg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const rot = (p) => [p[0] * cos + p[1] * sin, -p[0] * sin + p[1] * cos];
  const back = (p) => [p[0] * cos - p[1] * sin, p[0] * sin + p[1] * cos];
  const rp = polys.map((poly) => poly.map(rot));
  let y0 = Infinity, y1 = -Infinity;
  for (const poly of rp) for (const p of poly) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const lines = [];
  const first = Math.ceil((y0 - phase) / gap) * gap + phase;
  for (let y = first + gap * 0.5; y < y1; y += gap) {
    const xs = [];
    for (const poly of rp) for (let i = 0; i + 1 < poly.length; i++) {
      const p = poly[i], q = poly[i + 1];
      if ((p[1] <= y && q[1] > y) || (q[1] <= y && p[1] > y)) xs.push(p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0]));
    }
    xs.sort((m, n) => m - n);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 0.4) lines.push([back([xs[i], y]), back([xs[i + 1], y])]);
  }
  return lines;
}

const attr = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([k, v]) => ` ${k}="${v}"`).join('');
const pathEl = (d, a) => (d ? `<path d="${d}"${attr(a)}/>` : '');

export function createPen(theme, seedBase = 1) {
  const pen = theme.pen;
  const k = pen.scale ?? 1;
  const tool = pen.tool;
  const limit = theme.limits.maxDisplacement;
  const rough = pen.roughness ?? 1;
  // Amplitudes are a fraction of the limit so the spline's small overshoot stays inside it.
  const amp = tool === 'clean' ? 0 : Math.min(limit * 0.8, 1.9 * k * rough * (tool === 'pencil' ? 0.75 : 1));
  const corr = (tool === 'pencil' ? 34 : 46) * k / Math.max(0.6, pen.bowing ?? 1);
  const passes = tool === 'clean' ? 1 : pen.passes ?? 2;
  const overshoot = Math.min(pen.overshoot ?? 0, limit);
  const seedOf = (id, part) => rng(`${seedBase}:${id}:${part}`);
  const state = { maxDisp: 0 };
  const track = (v) => { if (v > state.maxDisp) state.maxDisp = v; };

  // Outline or open line. opts: { id, color, width, dash, single, cap }
  function stroke(cmds, opts) {
    const width = opts.width ?? pen.width;
    const common = { fill: 'none', stroke: opts.color, 'stroke-width': fmt(width), 'stroke-linecap': opts.cap ?? pen.cap ?? 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': opts.dash ? opts.dash.map((v) => fmt(v)).join(' ') : undefined, opacity: opts.opacity };
    if (tool === 'clean') {
      const butt = (opts.cap ?? pen.cap) === 'butt';
      return pathEl(pathToD(cmds), { ...common, 'stroke-linejoin': butt ? 'miter' : 'round' });
    }
    const strokes = strokesOf(cmds, 3);
    const n = opts.dash || opts.single ? 1 : passes;
    let out = '';
    for (let p = 0; p < n; p++) {
      let d = '';
      strokes.forEach((s, i) => {
        const rnd = seedOf(opts.id, `s${i}p${p}`);
        const res = wobble(s, rnd, { amp: amp * (p === 0 ? 1 : 0.8), corr, overshoot: s.corner && !opts.dash ? overshoot : 0 });
        track(res.disp);
        d += res.d;
      });
      const a = { ...common };
      if (tool === 'pencil') { a.opacity = fmt((opts.opacity ?? 1) * [0.85, 0.5, 0.38][p % 3]); a['stroke-width'] = fmt(width * [1, 0.72, 0.6][p % 3]); }
      if (tool === 'chalk') {
        // Chalk on a board: a broken, grainy main pass and a faint dusty second one.
        // The grain is a fixed dash rhythm, so it adds no randomness and no displacement.
        a.opacity = fmt((opts.opacity ?? 1) * [0.9, 0.42][p % 2]);
        a['stroke-width'] = fmt(width * [1, 1.55][p % 2]);
        if (!opts.dash && p % 2 === 0) a['stroke-dasharray'] = [7, 0.9, 3.2, 0.7, 11, 1.1].map((v) => fmt(v * width)).join(' ');
      }
      out += pathEl(d, a);
    }
    return out;
  }

  // Fill of a closed outline. opts: { id, color, mode, pattern, paper }
  function fill(cmds, opts) {
    const mode = opts.mode ?? theme.fill.mode;
    if (!opts.color || mode === 'none') return '';
    const d = pathToD(cmds);
    if (mode === 'solid' || mode === 'tint') return pathEl(d, { fill: opts.color, stroke: 'none' });
    if (mode === 'wash') return pathEl(d, { fill: opts.color, stroke: 'none', 'fill-opacity': fmt(theme.fill.opacity ?? 0.55) });
    const gap = theme.fill.gap, weight = theme.fill.weight;
    const rnd = seedOf(opts.id, 'fill');
    if (mode === 'hachure' || mode === 'cross-hatch') {
      let ld = '';
      const angles = mode === 'cross-hatch' ? [theme.fill.angle ?? -41, (theme.fill.angle ?? -41) + 90] : [theme.fill.angle ?? -41];
      for (const ang of angles) for (const [p, q] of hatchLines(cmds, gap, ang, rnd.sym(gap / 2))) {
        const j = tool === 'clean' ? 0 : Math.min(limit * 0.5, 0.9 * k);
        const a = [p[0] + rnd.sym(j), p[1] + rnd.sym(j)], b = [q[0] + rnd.sym(j), q[1] + rnd.sym(j)];
        const mx = (a[0] + b[0]) / 2 + rnd.sym(j), my = (a[1] + b[1]) / 2 + rnd.sym(j);
        ld += tool === 'clean' ? `M${fmt(a[0])} ${fmt(a[1])}L${fmt(b[0])} ${fmt(b[1])}` : `M${fmt(a[0])} ${fmt(a[1])}Q${fmt(mx)} ${fmt(my)} ${fmt(b[0])} ${fmt(b[1])}`;
      }
      return pathEl(ld, { fill: 'none', stroke: opts.color, 'stroke-width': fmt(weight), 'stroke-linecap': 'round' });
    }
    if (mode === 'highlight') {
      // Two or three broad swipes of a highlighter across the shape.
      const polys = flattenPath(cmds, 4).flat();
      const xs = polys.map((p) => p[0]), ys = polys.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const h = y1 - y0, bands = h > 40 * k ? 3 : 2, bw = (h * 0.86) / bands, inset = Math.min((x1 - x0) * 0.06, 5 * k);
      let hd = '';
      const outline = flattenPath(cmds, 3);
      const spanAt = (y) => {
        const hits = [];
        for (const poly of outline) for (let i = 0; i + 1 < poly.length; i++) { const p = poly[i], q = poly[i + 1]; if ((p[1] <= y && q[1] > y) || (q[1] <= y && p[1] > y)) hits.push(p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0])); }
        return hits.length >= 2 ? [Math.min(...hits), Math.max(...hits)] : [x0, x1];
      };
      for (let i = 0; i < bands; i++) {
        const y = y0 + h * 0.07 + bw * (i + 0.5);
        // stay inside the shape at the band's top and bottom, not just its middle
        const spans = [spanAt(y - bw * 0.42), spanAt(y), spanAt(y + bw * 0.42)];
        const sx0 = Math.max(...spans.map((sp) => sp[0])), sx1 = Math.min(...spans.map((sp) => sp[1]));
        const a = [sx0 + inset + rnd.sym(1.5 * k), y + rnd.sym(1.2 * k)], b = [sx1 - inset + rnd.sym(1.5 * k), y + rnd.sym(1.2 * k)];
        if (b[0] - a[0] < bw * 0.5) continue;
        hd += `M${fmt(a[0])} ${fmt(a[1])}Q${fmt((a[0] + b[0]) / 2)} ${fmt(y + rnd.sym(1.6 * k))} ${fmt(b[0])} ${fmt(b[1])}`;
      }
      return pathEl(hd, { fill: 'none', stroke: opts.color, 'stroke-width': fmt(bw * 1.04), 'stroke-linecap': 'butt', opacity: fmt(theme.fill.weight ? clamp(theme.fill.weight / (theme.minStroke || 1) > 1 ? 0.62 : theme.fill.weight, 0.3, 0.9) : 0.62), style: 'mix-blend-mode:multiply' });
    }
    if (mode === 'pattern') {
      const pat = opts.pattern ?? 'none';
      if (pat === 'none') return pathEl(d, { fill: opts.paper ?? '#ffffff', stroke: 'none' });
      if (pat === 'tone-1' || pat === 'tone-2') return pathEl(d, { fill: pat === 'tone-1' ? '#ececec' : '#d4d4d4', stroke: 'none' });
      let pd = '';
      const base = pathEl(d, { fill: opts.paper ?? '#ffffff', stroke: 'none' });
      if (pat === 'dots') {
        const rows = hatchLines(cmds, gap, 0, 0);
        rows.forEach(([p, q], ri) => { for (let x = Math.ceil((p[0] - (ri % 2 ? gap / 2 : 0)) / gap) * gap + (ri % 2 ? gap / 2 : 0); x < q[0]; x += gap) if (x - p[0] > weight && q[0] - x > weight) pd += `M${fmt(x)} ${fmt(p[1])}h0.01`; });
        return base + pathEl(pd, { fill: 'none', stroke: opts.lineColor ?? opts.color, 'stroke-width': fmt(weight * 2.3), 'stroke-linecap': 'round' });
      }
      const angles = pat === 'diag' ? [45] : pat === 'anti' ? [-45] : [0, 90];
      for (const ang of angles) for (const [p, q] of hatchLines(cmds, gap, ang, 0)) pd += `M${fmt(p[0])} ${fmt(p[1])}L${fmt(q[0])} ${fmt(q[1])}`;
      return base + pathEl(pd, { fill: 'none', stroke: opts.lineColor ?? opts.color, 'stroke-width': fmt(weight), 'stroke-linecap': 'butt' });
    }
    if (mode === 'dots') {
      let pd = '';
      const rows = hatchLines(cmds, gap, 0, 0);
      rows.forEach(([p, q], ri) => { for (let x = p[0] + (ri % 2 ? gap : gap / 2); x < q[0] - gap / 3; x += gap) pd += `M${fmt(x + rnd.sym(0.5 * k))} ${fmt(p[1] + rnd.sym(0.5 * k))}h0.01`; });
      return pathEl(pd, { fill: 'none', stroke: opts.color, 'stroke-width': fmt(weight * 2.2), 'stroke-linecap': 'round' });
    }
    return pathEl(d, { fill: opts.color, stroke: 'none' });
  }

  // A small filled mark (arrowheads, badges): solid, with the pen's hand on its outline.
  function solid(cmds, opts) {
    if (tool === 'clean') return pathEl(pathToD(cmds), { fill: opts.color, stroke: opts.outline ? opts.color : 'none', 'stroke-width': opts.outline ? fmt(opts.width ?? pen.width * 0.6) : undefined, 'stroke-linejoin': 'round' });
    return pathEl(pathToD(cmds), { fill: opts.color, stroke: opts.color, 'stroke-width': fmt((opts.width ?? pen.width) * 0.5), 'stroke-linejoin': 'round' });
  }

  return { stroke, fill, solid, tool, state, amp, seedOf };
}

export { hatchLines, strokesOf, wobble, attr, pathEl };
