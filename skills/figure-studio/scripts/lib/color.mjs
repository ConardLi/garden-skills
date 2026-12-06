// Colour maths used by palette derivation and by the colour gate.
// sRGB <-> OKLab/OKLCH (Ottosson 2020), WCAG 2.1 contrast, colour-vision-deficiency
// simulation (Machado, Oliveira & Fernandes 2009, severity 1.0), print greyscale.
import { clamp, round } from './util.mjs';

export function parseHex(hex) {
  let h = String(hex).trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`Not a hex colour: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}

export const toHex = (rgb) =>
  '#' + rgb.map((v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export const linear = (rgb) => rgb.map(toLinear);
export const gamma = (lin) => lin.map(toGamma);

export function linearToOklab([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToLinear([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export const hexToOklab = (hex) => linearToOklab(linear(parseHex(hex)));

export function hexToOklch(hex) {
  const [L, a, b] = hexToOklab(hex);
  const c = Math.hypot(a, b);
  return { l: L, c, h: c < 1e-4 ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

const inGamut = (lin) => lin.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

// OKLCH -> hex. Out-of-gamut colours keep lightness and hue and give up chroma,
// which is what keeps a tint ladder looking like one family.
export function oklch(l, c, h) {
  const at = (cc) => oklabToLinear([l, cc * Math.cos((h * Math.PI) / 180), cc * Math.sin((h * Math.PI) / 180)]);
  let lin = at(c);
  if (!inGamut(lin)) {
    let lo = 0, hi = c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(at(mid))) lo = mid; else hi = mid;
    }
    lin = at(lo);
  }
  return toHex(gamma(lin.map((v) => clamp(v, 0, 1))));
}

export function mix(hexA, hexB, t) {
  const a = hexToOklab(hexA), b = hexToOklab(hexB);
  const lin = oklabToLinear(a.map((v, i) => v + (b[i] - v) * t));
  return toHex(gamma(lin.map((v) => clamp(v, 0, 1))));
}

// Alpha-composite in sRGB, the way a renderer would.
export function over(fg, bg, alpha) {
  const a = parseHex(fg), b = parseHex(bg);
  return toHex(a.map((v, i) => v * alpha + b[i] * (1 - alpha)));
}

export function luminance(hex) {
  const [r, g, b] = linear(parseHex(hex));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(hexA, hexB) {
  const a = luminance(hexA), b = luminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// What a greyscale printer makes of a colour, and its CIE L* (0..100).
export function toGray(hex) {
  const y = luminance(hex);
  return toHex([y, y, y].map(toGamma));
}
export function lstar(hex) {
  const y = luminance(hex);
  return y <= 216 / 24389 ? (y * 24389) / 27 : 116 * Math.cbrt(y) - 16;
}

const CVD = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
export const CVD_TYPES = Object.keys(CVD);

export function simulate(hex, type) {
  const m = CVD[type];
  if (!m) throw new Error(`Unknown colour-vision type: ${type}`);
  const lin = linear(parseHex(hex));
  return toHex(gamma(m.map((row) => clamp(row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2], 0, 1))));
}

// Perceptual distance, scaled so that ~2 is a just-noticeable difference and
// two swatches meant to read as different categories should be well above 8.
export function deltaE(hexA, hexB) {
  const a = hexToOklab(hexA), b = hexToOklab(hexB);
  return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Smallest distance a pair keeps across normal vision and the three simulations.
export function worstCaseDeltaE(hexA, hexB) {
  let worst = { type: 'normal', dE: deltaE(hexA, hexB) };
  for (const type of CVD_TYPES) {
    const dE = deltaE(simulate(hexA, type), simulate(hexB, type));
    if (dE < worst.dE) worst = { type, dE };
  }
  return { type: worst.type, dE: round(worst.dE, 1) };
}

// ---------- palettes ----------
// Published colour-blind-safe sets. Names are ours; values are the authors'.
export const PALETTES = {
  // Okabe & Ito 2008, as reproduced in the Nature figure guide.
  'okabe-ito': { orange: '#e69f00', sky: '#56b4e9', green: '#009e73', yellow: '#f0e442', blue: '#0072b2', vermilion: '#d55e00', purple: '#cc79a7', black: '#000000' },
  // Paul Tol, SRON technical note (2021 revision).
  'tol-bright': { blue: '#4477aa', cyan: '#66ccee', green: '#228833', yellow: '#ccbb44', red: '#ee6677', purple: '#aa3377', grey: '#bbbbbb' },
  'tol-vibrant': { blue: '#0077bb', cyan: '#33bbee', teal: '#009988', orange: '#ee7733', red: '#cc3311', magenta: '#ee3377', grey: '#bbbbbb' },
  'tol-muted': { indigo: '#332288', cyan: '#88ccee', teal: '#44aa99', green: '#117733', olive: '#999933', sand: '#ddcc77', rose: '#cc6677', wine: '#882255', purple: '#aa4499' },
  'tol-light': { blue: '#77aadd', cyan: '#99ddff', mint: '#44bb99', pear: '#bbcc33', olive: '#aaaa00', yellow: '#eedd88', orange: '#ee8866', pink: '#ffaabb', grey: '#dddddd' },
};

// Hue angles for styles that derive their own ladder in OKLCH.
export const HUES = { red: 27, vermilion: 42, orange: 62, amber: 80, yellow: 98, lime: 125, green: 150, mint: 168, teal: 190, cyan: 215, sky: 235, blue: 258, indigo: 278, purple: 305, magenta: 332, pink: 355, rose: 12 };

// Resolve "blue", "okabe-ito:blue", "#3366cc" or "h:210" to a hue anchor.
export function resolveAnchor(name, palette) {
  if (name == null) return null;
  const s = String(name);
  if (s.startsWith('#')) return { hex: s, ...hexToOklch(s) };
  if (s.startsWith('h:')) return { hex: null, l: 0.6, c: 0.14, h: Number(s.slice(2)) };
  if (s === 'gray' || s === 'grey' || s === 'neutral') return { hex: null, l: 0.6, c: 0, h: 0, neutral: true };
  const [pal, key] = s.includes(':') ? s.split(':') : [palette, s];
  const hex = PALETTES[pal]?.[key];
  if (hex) return { hex, ...hexToOklch(hex) };
  if (HUES[key] !== undefined) return { hex: null, l: 0.6, c: 0.14, h: HUES[key] };
  throw new Error(`Unknown colour "${name}"${palette ? ` in palette ${palette}` : ''}`);
}

// One step of a ladder: { l, c } fixes lightness and caps chroma; `keep: true`
// uses the anchor colour itself; a hex string is taken literally.
export function ladderStep(anchor, step, fallback) {
  if (step == null) return fallback;
  if (typeof step === 'string') return step;
  if (step.keep && anchor.hex) return anchor.hex;
  const c = anchor.neutral ? 0 : Math.min(step.c ?? anchor.c, step.cMax ?? Infinity);
  return oklch(step.l ?? anchor.l, c, anchor.h);
}

export function describe(hex) {
  const { l, c, h } = hexToOklch(hex);
  return { hex, l: round(l, 3), c: round(c, 3), h: round(h, 0) };
}
