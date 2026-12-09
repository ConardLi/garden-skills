// Style packs and mediums -> a concrete theme: every length in final units,
// every colour resolved. Pure: callers hand in the parsed JSON.
import { merge, clone, clamp, round } from './util.mjs';
import { resolveAnchor, ladderStep, mix, contrast } from './color.mjs';
import { roleClassOf } from '../core/roles.mjs';

// `control` (gateways, auth, policy) is a box that guards a path, not a
// branch: styles draw it as a card in the decision hue unless they say otherwise.
export const KINDS = ['module', 'data', 'store', 'actor', 'decision', 'event', 'external', 'operator', 'artifact', 'control'];
export const STATES = ['trainable', 'frozen', 'active', 'muted', 'error'];
export const DENSITIES = { normal: 1, tight: 0.8, compact: 0.64 };

// `read(id)` returns { style, metrics } for one folder; the chain is merged base-first.
export function resolveStyle(id, read, seen = []) {
  if (seen.includes(id)) throw new Error(`Style inheritance loop: ${[...seen, id].join(' -> ')}`);
  const raw = read(id);
  if (!raw) throw new Error(`Unknown style "${id}"`);
  if (!raw.style.extends) return { style: clone(raw.style), faces: { ...(raw.metrics?.faces || {}) } };
  const base = resolveStyle(raw.style.extends, read, [...seen, id]);
  const style = merge(base.style, raw.style);
  delete style.abstract;
  if (raw.style.abstract) style.abstract = true;
  return { style, faces: { ...base.faces, ...(raw.metrics?.faces || {}) } };
}

export function resolveMedium(id, table) {
  const key = table.aliases?.[id] ?? id;
  const raw = table.mediums[key];
  if (!raw) return null;
  const base = raw.extends ? resolveMedium(raw.extends, table) : {};
  const out = merge(base, raw);
  delete out.extends;
  out.id = key;
  if (raw.extends && !raw.caveat && base.caveat) out.caveat = base.caveat;
  return out;
}

const MM = 2.834645669;
// "120mm", "5in", "400pt", "720px" or a bare number in the medium's unit.
export function parseLength(v, unit) {
  const m = /^([\d.]+)\s*(mm|cm|in|pt|px)?$/.exec(String(v).trim());
  if (!m) throw new Error(`Cannot read length "${v}"`);
  const n = Number(m[1]), u = m[2] || unit;
  const pt = u === 'mm' ? n * MM : u === 'cm' ? n * MM * 10 : u === 'in' ? n * 72 : u === 'px' ? n * 0.75 : n;
  return unit === 'px' ? pt / 0.75 : pt;
}
export const toMm = (v, unit) => (unit === 'px' ? v * 0.75 : v) / MM;

const quote = (name) => (/^[a-z-]+$/.test(name) ? name : `'${name}'`);

function buildType(style, faces, medium, k, fonts) {
  const out = {};
  for (const [role, spec] of Object.entries(style.type)) {
    const font = style.fonts[spec.font];
    if (!font) throw new Error(`Style ${style.id}: text role "${role}" uses unknown font "${spec.font}"`);
    const env = fonts?.[spec.font];
    const bold = (spec.weight ?? 400) >= 600;
    const useCjkForLatin = env?.cjk && env.unified;
    const baseName = useCjkForLatin ? font.cjkMetrics : font.metrics;
    const face = faces[baseName + (bold ? '-bold' : '') + (spec.italic ? '-italic' : '')] || faces[baseName + (bold ? '-bold' : '')] || faces[baseName];
    if (!face) throw new Error(`Style ${style.id}: no width table for "${baseName}"`);
    const floor = medium?.type?.min ?? 0;
    const size = Math.max(spec.size * k, floor);
    out[role] = {
      role, key: spec.font, cls: font.class, face, size, lineHeight: spec.lineHeight ?? 1.25,
      weight: spec.weight ?? 400, italic: !!spec.italic, upper: !!spec.upper, tracking: spec.tracking ?? 0,
      css: [...font.stack, ...(font.cjk || []), font.generic].map(quote).join(', '),
      latinName: useCjkForLatin ? env.cjkName : font.stack[0], cjkName: env?.cjk ? env.cjkName : font.cjk?.[0] ?? font.generic,
      mode: font.mode === 'outline' && env?.latin ? 'outline' : 'live',
      outline: font.mode === 'outline' && env?.latin ? env : null,
      clamped: spec.size * k < floor - 1e-6,
    };
  }
  return out;
}

function buildColors(style) {
  const c = style.color;
  const named = { paper: c.paper, ink: c.ink, muted: c.muted, line: c.line, none: null };
  const anchorOf = (name) => (name == null || name === 'none' ? null : resolveAnchor(name, c.palette));
  const step = (anchor, spec, fallback) => {
    if (spec === undefined || spec === null) return fallback;
    if (typeof spec === 'string') return spec in named ? named[spec] : spec;
    if (!anchor) return fallback;
    if (spec.keep && !anchor.hex) return anchor.neutral ? mix(c.paper, c.ink, 0.1) : ladderStep(anchor, { l: 0.86, cMax: 0.09 });
    return ladderStep(anchor, spec);
  };
  const ladder = (anchor, spec) => ({
    fill: step(anchor, spec.fill, anchor ? c.paper : null),
    stroke: step(anchor, spec.stroke, c.ink),
    text: step(anchor, spec.text, c.ink),
  });
  const roles = {};
  for (const kind of KINDS) {
    const name = c.roles[kind] ?? (kind === 'control' ? c.roles.decision : null) ?? c.roles.module;
    const anchor = anchorOf(name);
    roles[kind] = { ...ladder(anchor, c.node), anchor: name, pattern: c.patterns?.[kind] ?? c.patterns?.[kind === 'control' ? 'decision' : kind] ?? null };
    if (!anchor) roles[kind].fill = null;
    // a style may pin single roles to literal colours
    Object.assign(roles[kind], c.override?.[kind] ?? (kind === 'control' ? c.override?.decision : null) ?? {});
  }
  // Styles that colour by meaning: one ladder per role class (see core/roles.mjs).
  let classes = null;
  if (c.classes) {
    classes = {};
    for (const [cls, name] of Object.entries(c.classes)) {
      const anchor = anchorOf(name);
      classes[cls] = { ...ladder(anchor, c.node), anchor: name, pattern: null };
      if (!anchor) classes[cls].fill = null;
    }
  }
  // Edge kinds drawn in their own colour (async, security, feedback...).
  const edgeKinds = {};
  for (const [kind, name] of Object.entries(c.edges ?? {})) edgeKinds[kind] = typeof name === 'string' && name.startsWith('#') ? name : ladderStep(anchorOf(name), c.edgeStep ?? { l: 0.58, c: 0.15 }, c.line);
  // Boundary frames tinted by what they are (VPC, cluster, trust zone...).
  let boundaries = null;
  if (c.boundaries) {
    boundaries = {};
    for (const [type, name] of Object.entries(c.boundaries)) boundaries[type] = ladder(anchorOf(name), c.boundary ?? c.group);
  }
  const focalAnchor = anchorOf(c.focal.anchor);
  const focal = { mode: c.focal.mode ?? 'stroke', ...ladder(focalAnchor, c.focal) };
  if (c.focal.text === undefined) focal.text = null;
  const states = {};
  for (const [name, a] of Object.entries(c.states || {})) {
    const anchor = anchorOf(a);
    states[name] = { ...ladder(anchor, c.node), accent: anchor?.hex ?? step(anchor, { l: 0.62, c: 0.16 }, c.ink) };
  }
  const groups = (c.groups?.length ? c.groups : ['gray']).map((g) => ladder(anchorOf(g), c.group));
  const accent = c.accent ? ladderStep(anchorOf(c.accent), c.accentStep ?? { l: 0.55, c: 0.2 }, c.ink) : null;
  return {
    paper: c.paper, ink: c.ink, muted: c.muted, line: c.line, accent2: c.accent2 ?? null, callout: c.callout ? named[c.callout] ?? c.callout : null,
    roles, focal, states, groups, stateRecolor: !!c.stateRecolor, stateTarget: c.stateTarget ?? 'both',
    classes, edgeKinds, boundaries, accent, lineSoft: c.lineSoft ?? null, labelBorder: c.labelBorder ?? null,
    dark: resolveAnchor(c.paper).l < 0.5,
  };
}

// The colour family a node is drawn in: its role class where the style colours
// by meaning, else its theme kind.
export function colorKey(theme, node) {
  const cls = theme.colors.classes ? roleClassOf(node) : null;
  return cls && theme.colors.classes[cls] ? `class:${cls}` : `kind:${node.kind ?? 'module'}`;
}

// Colours of one node after focal and state are applied.
export function nodeColors(theme, node) {
  const col = theme.colors;
  if (node.pseudo === 'initial') return { fill: col.ink, stroke: col.ink, text: col.ink };
  const cls = col.classes ? roleClassOf(node) : null;
  let out = { ...(cls && col.classes[cls] ? col.classes[cls] : col.roles[node.kind] ?? col.roles.module) };
  const st = node.state && col.states[node.state];
  if (st && col.stateRecolor && node.state !== 'muted') {
    if (col.stateTarget === 'stroke') out = { ...out, stroke: st.accent, text: out.text };
    else out = { ...out, fill: st.fill, stroke: st.stroke };
  }
  if (node.focal) {
    const f = col.focal;
    if (f.mode === 'fill' || f.mode === 'both') out.fill = f.fill ?? out.fill;
    if (f.mode === 'stroke' || f.mode === 'both') out.stroke = f.stroke ?? out.stroke;
    if (f.text) out.text = f.text;
  }
  if (node.state === 'muted') out = { ...out, fill: out.fill ? mix(out.fill, col.paper, 0.65) : null, stroke: mix(out.stroke, col.paper, 0.55), text: col.muted, pattern: null };
  return out;
}

// labelSize is in the medium's unit. Everything in the style scales with it.
export function makeTheme(resolved, medium, { labelSize, density = 'normal', fonts = null } = {}) {
  const { style, faces } = resolved;
  const k = labelSize / style.type.label.size;
  const d = DENSITIES[density] ?? 1;
  const minStroke = medium?.stroke?.min ?? 0;
  const sw = (w) => Math.max(w * k, minStroke);
  const m = clone(style.metrics);
  const scale = (o) => { for (const key of Object.keys(o)) { if (typeof o[key] === 'number') o[key] *= k; else if (o[key] && typeof o[key] === 'object') scale(o[key]); } };
  scale(m);
  m.gap *= d; m.rowGap *= d; m.group.pad *= Math.max(d, 0.75); m.margin *= Math.max(d, 0.8);
  m.node.padX *= Math.max(d, 0.85); m.node.padY *= Math.max(d, 0.88);
  const dash = (arr) => (arr ? arr.map((v) => v * k * Math.max(1, minStroke / (style.pen.width * k || 1)) ** 0.5) : null);
  const theme = {
    id: style.id, name: style.name ?? style.id, family: style.family, k, density, unit: medium?.unit ?? 'px',
    labelSize, m,
    type: buildType(style, faces, medium, k, fonts),
    pen: { ...style.pen, width: sw(style.pen.width), overshoot: (style.pen.overshoot ?? 0) * k, scale: k },
    fill: { ...style.fill, gap: (style.fill.gap ?? 6) * k, weight: sw(style.fill.weight ?? 1) },
    shape: style.shape,
    node: { ...style.node, externalDash: dash(style.node.externalDash) },
    edge: { ...style.edge, radius: (style.edge.radius ?? 0) * k, width: sw(style.edge.width), dash: Object.fromEntries(Object.entries(style.edge.dash || {}).map(([key, v]) => [key, dash(v)])) },
    group: { ...style.group, width: sw(style.group.width ?? 1), dash: dash(style.group.dash) },
    paper: { ...style.paper, step: (style.paper?.step ?? 0) * k, width: (style.paper?.width ?? 1) * k },
    colors: buildColors(style),
    maxHues: style.color.maxHues ?? 4,
    limits: { ...style.limits, maxDisplacement: (style.limits.maxDisplacement ?? 0) * k, tipTolerance: (style.limits.tipTolerance ?? 0.6) * Math.max(k, 0.5) },
    minStroke,
  };
  theme.m.grid = style.metrics.grid * (k >= 1 ? 1 : 0.5);
  return theme;
}

// Label sizes to try for a medium, largest first.
export function labelSizes(medium, steps = 4) {
  const [lo, hi] = medium.type.label;
  if (hi - lo < 1e-6) return [hi];
  const out = [];
  for (let i = 0; i < steps; i++) out.push(round(hi - ((hi - lo) * i) / (steps - 1), 2));
  return out;
}

export const describeTheme = (theme) => ({ style: theme.id, labelSize: round(theme.labelSize, 2), unit: theme.unit, density: theme.density });
export { clamp };

// Frame colours of a group: tinted by boundary type where the style says so
// (VPC, cluster, trust zone), else the style's group ladder by index.
export const groupColors = (theme, g) => {
  const col = theme.colors;
  return (col.boundaries && g?.boundaryType && col.boundaries[g.boundaryType]) || col.groups[(g?.index ?? 0) % col.groups.length];
};

// Secondary text inside a node: quieter than the label, unless the node carries its own text colour.
// The muted grey is stepped toward ink only on fills where it would miss 4.5:1, so passing figures are unchanged.
export const noteColor = (theme, c) => {
  if (c.text !== theme.colors.ink) return c.text;
  const muted = theme.colors.muted, bg = c.fill;
  if (!bg || !/^#[0-9a-f]{6}$/i.test(bg) || !/^#[0-9a-f]{6}$/i.test(muted) || contrast(muted, bg) >= 4.5) return muted;
  for (let t = 0.1; t < 1; t += 0.1) { const m = mix(muted, theme.colors.ink, t); if (contrast(m, bg) >= 4.55) return m; }
  return theme.colors.ink;
};
export const calloutColor = (theme) => theme.colors.callout ?? theme.colors.focal.text ?? theme.colors.focal.stroke ?? theme.colors.ink;
