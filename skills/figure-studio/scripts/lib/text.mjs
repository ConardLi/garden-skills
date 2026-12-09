// Text measurement and line breaking without a font file or a browser.
// Widths come from per-face tables (1/1000 em); Han, kana and full-width forms
// are one em. Line breaking follows the basics of Chinese typesetting:
// no line may start or end with the wrong punctuation, and Chinese next to
// Latin letters or digits gets a sliver of space.
import { maxOf } from './util.mjs';
import { hasMath, splitMathSegments, measureMathAst } from '../core/math.mjs';

const NO_START = new Set('、。，．,.:;!?：；？！)]}）〕］｝〉》」』】〗〙〟’”·…‥ー々ヽヾ%％‰℃°');
const NO_END = new Set('([{（〔［｛〈《「『【〖〘〝‘“$￥£#＃');

export const AUTO_SPACE = 0.16; // em between a CJK run and a Latin run

export function isWide(cp) {
  return (
    (cp >= 0x2e80 && cp <= 0x9fff) || // radicals, CJK symbols and punctuation, kana, Han
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) || // full-width forms
    (cp >= 0x20000 && cp <= 0x3ffff)
  );
}

const classOf = (ch) => (ch === ' ' || ch === '\u00a0' ? 'space' : isWide(ch.codePointAt(0)) ? 'cjk' : 'latin');

export function charWidth(face, ch) {
  const cp = ch.codePointAt(0);
  if (cp >= 32 && cp < 127) return face.ascii[cp - 32];
  const extra = face.extra?.[cp];
  if (extra !== undefined) return extra;
  if (isWide(cp)) return face.cjk ?? 1000;
  // Circled numbers (①②③, ❶❷) come from a CJK or symbol fallback at full width.
  if ((cp >= 0x2460 && cp <= 0x24ff) || (cp >= 0x2776 && cp <= 0x2793)) return face.cjk ?? 1000;
  if (cp >= 0x1f000) return 1000; // emoji and pictographs
  return face.avg ?? 550;
}

// Small-caps style headings (`upper` in a style) shout generic words, but a
// name the author cased on purpose keeps its case: "AgentJar", "gRPC", "iOS",
// "PostgreSQL" stay as written, "order service" becomes "ORDER SERVICE".
export function upperCaseHeading(str) {
  return String(str ?? '').replace(/[A-Za-z][A-Za-z0-9]*/g, (w) => (/[a-z]/.test(w) && /[A-Z]/.test(w.slice(1)) ? w : w.toUpperCase()));
}

// "模型 A" and "模型A" should look the same: a single space between scripts is
// replaced by the automatic gap.
export function normalizeText(str) {
  const chars = [...String(str ?? '').replace(/\s+/g, ' ').trim()];
  const out = [];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === ' ' && i > 0 && i + 1 < chars.length) {
      const prevCh = chars[i - 1], nextCh = chars[i + 1];
      const a = classOf(prevCh), b = classOf(nextCh);
      // A space next to a separator such as "·" or "/" is the author's own
      // spacing around that separator, not a gap between scripts: keep it, or
      // "PMML · 自定义" would lose one side and come out lopsided.
      if (isPunct(prevCh) || isPunct(nextCh)) { out.push(' '); continue; }
      if ((a === 'cjk' && b === 'latin') || (a === 'latin' && b === 'cjk')) continue;
    }
    out.push(chars[i]);
  }
  return out.join('');
}

// Runs of one script with their x offset, for renderers that place live text
// and outlines differently per script.
export function layoutRuns(text, face, size) {
  const k = size / 1000;
  const runs = [];
  let x = 0, prev = null;
  for (const ch of text) {
    let cls = classOf(ch);
    if (cls === 'space') cls = prev && prev !== 'space' ? prev : 'latin';
    if (prev && cls !== prev) x += AUTO_SPACE * size * (isPunct(ch) || (runs.length && isPunct(lastChar(runs))) ? 0 : 1);
    if (!runs.length || cls !== prev) runs.push({ cls, text: '', x, width: 0 });
    const run = runs[runs.length - 1];
    const w = charWidth(face, ch) * k;
    run.text += ch;
    run.width += w;
    x += w;
    prev = cls;
  }
  return { runs, width: x };
}

const lastChar = (runs) => { const t = runs[runs.length - 1].text; return t[t.length - 1]; };
const isPunct = (ch) => NO_START.has(ch) || NO_END.has(ch) || ch === '/' || ch === '-' || ch === '·';

// Upright runs inside formulas (\text{}, operator names, digits) are set in the
// label font, so they are measured with its width table.
const mathEnvCache = new WeakMap();
export function mathEnv(face) {
  if (!face) return null;
  let env = mathEnvCache.get(face);
  if (!env) { env = { upright: (s, size, bold) => layoutRuns(s, face, size).width * (bold ? 1.06 : 1) }; mathEnvCache.set(face, env); }
  return env;
}

export const textWidth = (text, face, size) => {
  if (!hasMath(text)) return layoutRuns(text, face, size).width;
  let w = 0;
  for (const seg of splitMathSegments(text)) {
    w += seg.type === 'math' ? measureMathAst(seg.ast, size, mathEnv(face)).width : layoutRuns(seg.value, face, size).width;
  }
  return w;
};

// Split into unbreakable units. A break is allowed after each unit; `soft`
// marks breaks that fall inside a run of Han characters (legal, but worse than
// breaking at a space or where the script changes).
function units(text) {
  const chars = [...text];
  const out = [];
  let cur = '';
  const push = (soft) => { if (cur) out.push({ text: cur, soft }); cur = ''; };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '$') {
      const close = chars.indexOf('$', i + 1);
      if (close > i) {
        push(false);
        out.push({ text: chars.slice(i, close + 1).join(''), soft: false });
        i = close;
        continue;
      }
    }
    const next = chars[i + 1];
    cur += ch;
    if (next === undefined) { push(false); break; }
    const a = classOf(ch), b = classOf(next);
    if (b === 'space') continue; // trailing space stays with the unit
    if (a === 'space') { push(false); continue; }
    if (NO_START.has(next) || NO_END.has(ch)) continue;
    if (a === 'cjk' && b === 'cjk') { push(true); continue; }
    if (a !== b) { push(false); continue; }
    if ((ch === '-' || ch === '/') && a === 'latin') {
      const left = cur.length - 1;
      let rightLen = 0;
      for (let j = i + 1; j < chars.length && classOf(chars[j]) === 'latin' && chars[j] !== '-' && chars[j] !== '/'; j++) rightLen++;
      if (left >= 4 && rightLen >= 4) push(false);
    }
  }
  return out;
}

function measureLineInfo(s, face, size) {
  if (!hasMath(s)) return { text: s, ...layoutRuns(s, face, size) };
  const segs = splitMathSegments(s);
  let width = 0, extraAscent = 0, extraDescent = 0;
  for (const seg of segs) {
    if (seg.type === 'math') {
      const m = measureMathAst(seg.ast, size, mathEnv(face));
      width += m.width;
      extraAscent = Math.max(extraAscent, Math.max(0, m.ascent - size * 0.78));
      extraDescent = Math.max(extraDescent, Math.max(0, m.descent - size * 0.22));
    } else {
      width += layoutRuns(seg.value, face, size).width;
    }
  }
  return { text: s, runs: [], width, mathSegments: segs, extraHeight: extraAscent + extraDescent, extraAscent };
}

// Break `text` into lines no wider than maxWidth, using as few lines as possible
// and making them as even as possible. Explicit "\n" is honoured.
export function wrapText(str, face, size, { maxWidth = Infinity, maxLines = 3 } = {}) {
  const paragraphs = String(str ?? '').split(/\n/).map((p) => (hasMath(p) ? p.trim() : normalizeText(p))).filter((p) => p.length);
  if (!paragraphs.length) return { lines: [], width: 0 };
  const lines = [];
  const budget = Math.max(1, maxLines - (paragraphs.length - 1));
  for (const para of paragraphs) lines.push(...wrapParagraph(para, face, size, maxWidth, budget));
  return { lines, width: maxOf(lines, (l) => l.width, 0) };
}

function wrapParagraph(text, face, size, maxWidth, maxLines) {
  const whole = measureLineInfo(text, face, size);
  if (whole.width <= maxWidth || maxLines <= 1) return [whole];
  const us = units(text);
  const n = us.length;
  if (n === 1) return [whole];
  const measure = (i, j) => {
    const s = us.slice(i, j).map((u) => u.text).join('').trimEnd();
    return textWidth(s, face, size);
  };
  const softPenalty = size * 0.6;
  let best = null;
  for (let k = 2; k <= Math.min(maxLines, n); k++) {
    // cost[j][m]: best (max line width, raggedness) for the first j units in m lines
    const cost = Array.from({ length: n + 1 }, () => Array(k + 1).fill(null));
    cost[0][0] = { max: 0, rag: 0, prev: -1 };
    for (let m = 1; m <= k; m++) {
      for (let j = m; j <= n; j++) {
        for (let i = m - 1; i < j; i++) {
          const before = cost[i][m - 1];
          if (!before) continue;
          const w = measure(i, j) + (j < n && us[j - 1].soft ? softPenalty : 0);
          const cand = { max: Math.max(before.max, w), rag: before.rag + w * w, prev: i };
          const cur = cost[j][m];
          if (!cur || cand.max < cur.max - 1e-6 || (Math.abs(cand.max - cur.max) < 1e-6 && cand.rag < cur.rag)) cost[j][m] = cand;
        }
      }
    }
    const cuts = [];
    for (let j = n, m = k; m > 0; m--) { cuts.unshift([cost[j][m].prev, j]); j = cost[j][m].prev; }
    const out = cuts.map(([i, j]) => {
      const s = us.slice(i, j).map((u) => u.text).join('').trim();
      return measureLineInfo(s, face, size);
    });
    best = out;
    if (maxOf(out, (l) => l.width) <= maxWidth) break;
  }
  return best;
}

// A text block ready for layout and rendering.
// `spec` = { face, size, lineHeight }, where face is a metrics table.
export function textBlock(str, spec, opts = {}) {
  const { lines, width } = wrapText(str, spec.face, spec.size, opts);
  const lh = spec.size * (spec.lineHeight ?? 1.25);
  const mathExtra = lines.reduce((s, l) => s + (l.extraHeight ?? 0), 0);
  return { lines, width, height: lines.length * lh + mathExtra, lineHeight: lh, size: spec.size };
}

// Baseline of line i when the block's top-left sits at (0, 0): centres the
// visual mass of both Latin capitals and Han characters in the line box.
export function baselineOf(block, face, i) {
  const mid = (face.cap ?? 716) / 2000 + 0.012;
  // Lines holding a fraction or a radical are taller: earlier lines push this
  // one down by their extra height, and its own extra ascent sits above it.
  let shift = 0;
  const lines = block.lines ?? [];
  for (let k = 0; k < i && k < lines.length; k++) shift += lines[k].extraHeight ?? 0;
  shift += lines[i]?.extraAscent ?? 0;
  return block.lineHeight * (i + 0.5) + mid * block.size + shift;
}

// Counts for repair hints: a Han character is one unit, a Latin word about
// as wide as two.
export function textUnits(str) {
  let n = 0;
  for (const ch of normalizeText(str)) n += isWide(ch.codePointAt(0)) ? 1 : 0.5;
  return Math.ceil(n);
}
