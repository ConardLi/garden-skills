// Zero-dependency inline LaTeX math parser, metric calculator and SVG renderer.
// Supports $...$ spans inside node labels, notes and edge labels:
//   - Greek letters, common operators & set/logic symbols
//   - Subscripts x_i / x_{t-1}, superscripts x^2 / Q^\top, simultaneous Q_k^\top
//   - Fractions \frac{a}{b}, radicals \sqrt{d_k}
//   - Styles \mathbf{h}, \mathbb{R}, \mathcal{L}, \mathrm{KL}, \text{Top-}
//   - Accents \hat{y}, \tilde{x}, \bar{h}, \vec{v}
// Pure JS (Node + Browser).
import { esc, fmt } from '../lib/util.mjs';

const SYMBOLS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ',
  tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  ell: 'ℓ', hbar: 'ℏ', nabla: '∇', partial: '∂', infty: '∞',
  sum: '∑', prod: '∏', int: '∫', oint: '∮',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
  cup: '∪', cap: '∩', emptyset: '∅', varnothing: '∅',
  forall: '∀', exists: '∃', neg: '¬', lnot: '¬', land: '∧', lor: '∨',
  times: '×', div: '÷', cdot: '·', cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮',
  oplus: '⊕', ominus: '⊖', otimes: '⊗', odot: '⊙', pm: '±', mp: '∓',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠',
  approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', propto: '∝', cong: '≅',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', mapsto: '↦',
  uparrow: '↑', downarrow: '↓',
  top: '⊤', bot: '⊥', perp: '⊥', parallel: '∥', mid: '∣',
  langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
  star: '⋆', ast: '∗', circ: '∘', bullet: '∙', dagger: '†',
  log: 'log', ln: 'ln', exp: 'exp', sin: 'sin', cos: 'cos', tan: 'tan',
  min: 'min', max: 'max', argmin: 'argmin', argmax: 'argmax', softmax: 'softmax',
  lim: 'lim', sup: 'sup', inf: 'inf', det: 'det', dim: 'dim',
};

const BLACKBOARD = {
  C: 'ℂ', E: '𝔼', H: 'ℍ', I: '𝕀', K: '𝕂', L: '𝕃', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', S: '𝕊', Z: 'ℤ', 1: '𝟙',
};

const CALLIGRAPHIC = {
  A: '𝒜', B: 'ℬ', C: '𝒞', D: '𝒟', E: 'ℰ', F: 'ℱ', G: '𝒢', H: 'ℋ', I: 'ℐ', J: '𝒥',
  K: '𝒦', L: 'ℒ', M: 'ℳ', N: '𝒩', O: '𝒪', P: '𝒫', Q: '𝒬', R: 'ℛ', S: '𝒮', T: '𝒯',
  U: '𝒰', V: '𝒱', W: '𝒲', X: '𝒳', Y: '𝒴', Z: ' Zachary'[1] === 'a' ? '𝒵' : 'Z',
};
CALLIGRAPHIC.Z = '𝒵';

const ACCENTS = { hat: '\u0302', bar: '\u0304', tilde: '\u0303', vec: '\u20d7', dot: '\u0307', ddot: '\u0308' };
const FUNCTIONS = new Set(['log', 'ln', 'exp', 'sin', 'cos', 'tan', 'min', 'max', 'argmin', 'argmax', 'softmax', 'lim', 'sup', 'inf', 'det', 'dim']);

export function hasMath(str) {
  if (typeof str !== 'string') return false;
  const idx = str.indexOf('$');
  return idx >= 0 && str.indexOf('$', idx + 1) > idx;
}

// Split mixed text "Loss $\mathcal{L}_{CE}$ weight" into [{ type: 'text'|'math', raw, ast? }].
export function splitMathSegments(str) {
  const s = String(str ?? '');
  if (!hasMath(s)) return [{ type: 'text', value: s }];
  const out = [];
  let i = 0;
  while (i < s.length) {
    const start = s.indexOf('$', i);
    if (start < 0) { out.push({ type: 'text', value: s.slice(i) }); break; }
    if (start > 0 && s[start - 1] === '\\') {
      out.push({ type: 'text', value: s.slice(i, start - 1) + '$' });
      i = start + 1;
      continue;
    }
    const end = s.indexOf('$', start + 1);
    if (end < 0) { out.push({ type: 'text', value: s.slice(i) }); break; }
    if (start > i) out.push({ type: 'text', value: s.slice(i, start) });
    const expr = s.slice(start + 1, end);
    if (expr.length) out.push({ type: 'math', raw: expr, ast: parseMath(expr) });
    i = end + 1;
  }
  return out.length ? out : [{ type: 'text', value: s }];
}

export function parseMath(expr) {
  let pos = 0;
  const n = expr.length;
  const skipWs = () => { while (pos < n && /\s/.test(expr[pos])) pos++; };

  function readGroup() {
    skipWs();
    if (pos >= n) return { type: 'row', items: [] };
    if (expr[pos] === '{') {
      pos++;
      const items = readList('}');
      if (expr[pos] === '}') pos++;
      return items.length === 1 ? items[0] : { type: 'row', items };
    }
    return readAtom();
  }

  function readTextGroup() {
    skipWs();
    if (expr[pos] !== '{') return expr[pos++] ?? '';
    pos++;
    let depth = 1, s = '';
    while (pos < n && depth > 0) {
      const ch = expr[pos++];
      if (ch === '{') { depth++; s += ch; }
      else if (ch === '}') { depth--; if (depth > 0) s += ch; }
      else s += ch;
    }
    return s;
  }

  function readAtom() {
    skipWs();
    if (pos >= n) return { type: 'sym', text: '', style: 'normal' };
    const ch = expr[pos];
    if (ch === '{') return readGroup();
    if (ch === '\\') {
      pos++;
      if (pos >= n) return { type: 'sym', text: '', style: 'normal' };
      if (!/[A-Za-z]/.test(expr[pos])) {
        const escCh = expr[pos++];
        if (escCh === ',' || escCh === ';') return { type: 'space', em: 0.18 };
        if (escCh === 'quad') return { type: 'space', em: 0.8 };
        if (escCh === '!') return { type: 'space', em: 0 };
        return { type: 'sym', text: escCh, style: 'normal' };
      }
      let cmd = '';
      while (pos < n && /[A-Za-z]/.test(expr[pos])) cmd += expr[pos++];
      if (cmd === 'left' || cmd === 'right' || cmd === 'bigl' || cmd === 'bigr') {
        skipWs();
        const delim = pos < n ? (expr[pos] === '\\' ? (pos++, expr[pos++] ?? '') : expr[pos++]) : '';
        return { type: 'sym', text: delim === '.' ? '' : delim, style: 'normal' };
      }
      if (cmd === 'quad') return { type: 'space', em: 0.8 };
      if (cmd === 'qquad') return { type: 'space', em: 1.4 };
      if (cmd === 'frac') {
        const num = readGroup();
        const den = readGroup();
        return { type: 'frac', num, den };
      }
      if (cmd === 'sqrt') {
        skipWs();
        if (expr[pos] === '[') { while (pos < n && expr[pos] !== ']') pos++; pos++; }
        return { type: 'sqrt', body: readGroup() };
      }
      if (['mathbf', 'textbf', 'bm', 'boldsymbol'].includes(cmd)) {
        const text = astToPlain(readGroup());
        return { type: 'sym', text, style: 'bold' };
      }
      if (['mathrm', 'text', 'textrm', 'operatorname', 'mathsf'].includes(cmd)) {
        const text = readTextGroup();
        return { type: 'sym', text, style: 'upright' };
      }
      if (cmd === 'mathbb') {
        const text = [...readTextGroup()].map((c) => BLACKBOARD[c] ?? c).join('');
        return { type: 'sym', text, style: 'upright' };
      }
      if (cmd === 'mathcal') {
        const text = [...readTextGroup()].map((c) => CALLIGRAPHIC[c] ?? c).join('');
        return { type: 'sym', text, style: 'italic' };
      }
      if (cmd in ACCENTS) {
        const base = astToPlain(readGroup());
        const combined = base ? base[0] + ACCENTS[cmd] + base.slice(1) : '';
        return { type: 'sym', text: combined, style: 'italic' };
      }
      if (cmd in SYMBOLS) {
        return { type: 'sym', text: SYMBOLS[cmd], style: FUNCTIONS.has(cmd) ? 'upright' : /^[a-z]/.test(cmd) && SYMBOLS[cmd].codePointAt(0) >= 0x03b1 && SYMBOLS[cmd].codePointAt(0) <= 0x03c9 ? 'italic' : 'upright', op: ['sum', 'prod', 'int', 'oint', 'in', 'notin', 'times', 'cdot', 'oplus', 'otimes', 'pm', 'le', 'leq', 'ge', 'geq', 'neq', 'approx', 'equiv', 'to', 'rightarrow', 'leftarrow', 'Rightarrow'].includes(cmd) };
      }
      return { type: 'sym', text: cmd, style: 'upright' };
    }
    pos++;
    if (/[A-Za-z]/.test(ch)) return { type: 'sym', text: ch, style: 'italic' };
    if (/[0-9.]/.test(ch)) {
      let num = ch;
      while (pos < n && /[0-9.]/.test(expr[pos])) num += expr[pos++];
      return { type: 'sym', text: num, style: 'upright' };
    }
    const op = '+-=<>*/'.includes(ch);
    const glyph = ch === '-' ? '−' : ch === '*' ? '∗' : ch;
    return { type: 'sym', text: glyph, style: 'upright', op };
  }

  function readList(stopChar = null) {
    const items = [];
    while (pos < n) {
      skipWs();
      if (pos >= n || expr[pos] === stopChar) break;
      if (expr[pos] === '}' && stopChar === null) { pos++; continue; }
      let base = readAtom();
      let sub = null, sup = null;
      for (;;) {
        skipWs();
        if (pos < n && expr[pos] === '_' && !sub) { pos++; sub = readGroup(); }
        else if (pos < n && expr[pos] === '^' && !sup) { pos++; sup = readGroup(); }
        else if (pos < n && expr[pos] === '\'') {
          let primes = '';
          while (pos < n && expr[pos] === '\'') { primes += '′'; pos++; }
          sup = sup ? { type: 'row', items: [sup, { type: 'sym', text: primes, style: 'upright' }] } : { type: 'sym', text: primes, style: 'upright' };
        } else break;
      }
      if (sub || sup) base = { type: 'script', base, sub, sup };
      items.push(base);
    }
    return items;
  }

  const items = readList(null);
  return items.length === 1 ? items[0] : { type: 'row', items };
}

// Plain text for editors that cannot typeset (PPTX, draw.io, Excalidraw,
// search): scripts become Unicode super- and subscripts when every character
// has one, otherwise _{…} / ^{…}.
const SUPERS = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', f: 'ᶠ', g: 'ᵍ', h: 'ʰ', i: 'ⁱ', j: 'ʲ', k: 'ᵏ', l: 'ˡ', m: 'ᵐ', n: 'ⁿ', o: 'ᵒ', p: 'ᵖ', r: 'ʳ', s: 'ˢ', t: 'ᵗ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', x: 'ˣ', y: 'ʸ', z: 'ᶻ', T: 'ᵀ', '⊤': 'ᵀ', '′': '′', '*': '*', '∗': '*' };
const SUBS = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ' };
function scriptPlain(text, table, mark) {
  const chars = [...text];
  if (chars.length && chars.every((c) => table[c])) return chars.map((c) => table[c]).join('');
  return chars.length === 1 ? `${mark}${text}` : `${mark}{${text}}`;
}

export function astToPlain(node) {
  if (!node) return '';
  switch (node.type) {
    case 'sym': return node.text;
    case 'space': return ' ';
    case 'row': return node.items.map(astToPlain).join('');
    case 'script': {
      const b = astToPlain(node.base);
      const sb = node.sub ? scriptPlain(astToPlain(node.sub), SUBS, '_') : '';
      const sp = node.sup ? scriptPlain(astToPlain(node.sup), SUPERS, '^') : '';
      return `${b}${sb}${sp}`;
    }
    case 'frac': return `(${astToPlain(node.num)}/${astToPlain(node.den)})`;
    case 'sqrt': return `√(${astToPlain(node.body)})`;
    default: return '';
  }
}

export function stripMathToPlain(str) {
  if (!hasMath(str)) return String(str ?? '');
  return splitMathSegments(str).map((seg) => (seg.type === 'math' ? astToPlain(seg.ast) : seg.value)).join('');
}

function glyphEmWidth(ch, style) {
  const cp = ch.codePointAt(0);
  if (cp >= 0x2e80 && cp <= 0x9fff) return 1.0;
  if ('∑∏∫∮'.includes(ch)) return 0.85;
  if ('∈∉⊂⊆⊃⊇∪∩⊕⊗⊙±∓≤≥≠≈≡∼→←↔⇒⇐↦×÷'.includes(ch)) return 0.72;
  if ('()[]{}|⟨⟩⌈⌉⌊⌋'.includes(ch)) return 0.38;
  if ('.,:;!\'′'.includes(ch)) return 0.28;
  if ('il1jI'.includes(ch)) return style === 'bold' ? 0.38 : 0.33;
  if ('mwMW'.includes(ch)) return 0.82;
  if (cp >= 65 && cp <= 90) return style === 'bold' ? 0.7 : 0.66;
  return style === 'bold' ? 0.58 : 0.54;
}

// Measure AST in fontSize pixels/points. Returns { width, ascent, descent } where baseline is y=0.
// `env.upright(text, size)` measures upright ASCII runs with the style's own
// width table, so operator names and \text{} match the label font exactly.
const OP_PAD = 0.11;
const isOpSym = (n) => n?.type === 'sym' && n.op && n.text.length <= 2;
function symWidth(node, size, env) {
  if (env?.upright && node.style !== 'italic' && /^[\x20-\x7e]+$/.test(node.text)) return env.upright(node.text, size, node.style === 'bold');
  let w = 0;
  for (const ch of node.text) w += glyphEmWidth(ch, node.style) * size;
  return w;
}

export function measureMathAst(node, size, env = null) {
  if (!node) return { width: 0, ascent: 0, descent: 0 };
  switch (node.type) {
    case 'space': return { width: node.em * size, ascent: size * 0.72, descent: size * 0.18 };
    case 'sym': {
      let w = symWidth(node, size, env);
      if (isOpSym(node)) w += size * OP_PAD * 2;
      return { width: w, ascent: size * 0.76, descent: size * 0.2 };
    }
    case 'row': {
      let w = 0, asc = size * 0.74, desc = size * 0.18;
      for (const it of node.items) {
        const m = measureMathAst(it, size, env);
        w += m.width;
        asc = Math.max(asc, m.ascent);
        desc = Math.max(desc, m.descent);
      }
      return { width: w, ascent: asc, descent: desc };
    }
    case 'script': {
      const bm = measureMathAst(node.base, size, env);
      const sSize = size * 0.7;
      const subM = node.sub ? measureMathAst(node.sub, sSize, env) : null;
      const supM = node.sup ? measureMathAst(node.sup, sSize, env) : null;
      const scriptW = Math.max(subM?.width ?? 0, supM?.width ?? 0) + size * 0.05;
      const asc = Math.max(bm.ascent, supM ? size * 0.38 + supM.ascent : 0);
      const desc = Math.max(bm.descent, subM ? size * 0.22 + subM.descent : 0);
      return { width: bm.width + scriptW, ascent: asc, descent: desc };
    }
    case 'frac': {
      const fSize = size * 0.76;
      const nm = measureMathAst(node.num, fSize, env);
      const dm = measureMathAst(node.den, fSize, env);
      const pad = size * 0.14;
      const w = Math.max(nm.width, dm.width) + 2 * pad;
      const axis = size * 0.28;
      return {
        width: w + size * 0.1,
        ascent: axis + size * 0.12 + nm.ascent + nm.descent,
        descent: Math.max(size * 0.2, dm.ascent + dm.descent + size * 0.14 - axis),
      };
    }
    case 'sqrt': {
      const bm = measureMathAst(node.body, size * 0.92, env);
      const hookW = size * 0.52;
      return {
        width: hookW + bm.width + size * 0.12,
        ascent: bm.ascent + size * 0.18,
        descent: bm.descent + size * 0.06,
      };
    }
    default: return { width: 0, ascent: size * 0.74, descent: size * 0.18 };
  }
}

export function renderMathAstSvg(node, x, baselineY, size, { color = '#1f2933', fontCss = 'Georgia, serif', sansCss = 'Arial, sans-serif', env = null } = {}) {
  const o = { color, fontCss, sansCss, env };
  if (!node) return { svg: '', width: 0 };
  switch (node.type) {
    case 'space': return { svg: '', width: node.em * size };
    case 'sym': {
      const m = measureMathAst(node, size, env);
      if (!node.text) return { svg: '', width: m.width };
      const pad = isOpSym(node) ? size * OP_PAD : 0;
      const italic = node.style === 'italic' ? ' font-style="italic"' : '';
      const weight = node.style === 'bold' ? ' font-weight="700"' : '';
      const family = node.style === 'italic' ? fontCss : sansCss;
      const svg = `<text x="${fmt(x + pad)}" y="${fmt(baselineY)}" font-family="${esc(family)}" font-size="${fmt(size)}" fill="${color}"${italic}${weight}>${esc(node.text)}</text>`;
      return { svg, width: m.width };
    }
    case 'row': {
      let cx = x, svg = '';
      for (const it of node.items) {
        const r = renderMathAstSvg(it, cx, baselineY, size, o);
        svg += r.svg;
        cx += r.width;
      }
      return { svg, width: cx - x };
    }
    case 'script': {
      const b = renderMathAstSvg(node.base, x, baselineY, size, o);
      const tuck = isOpSym(node.base) ? size * OP_PAD : 0;
      const sSize = size * 0.7;
      const sx = x + b.width - tuck + size * 0.02;
      let svg = b.svg, sw = 0;
      if (node.sup) {
        const r = renderMathAstSvg(node.sup, sx, baselineY - size * 0.36, sSize, o);
        svg += r.svg;
        sw = Math.max(sw, r.width);
      }
      if (node.sub) {
        const r = renderMathAstSvg(node.sub, sx, baselineY + size * 0.22, sSize, o);
        svg += r.svg;
        sw = Math.max(sw, r.width);
      }
      return { svg, width: b.width + sw + size * 0.05 }; // the operator's right pad moves after the scripts
    }
    case 'frac': {
      const fSize = size * 0.76;
      const nm = measureMathAst(node.num, fSize, env);
      const dm = measureMathAst(node.den, fSize, env);
      const pad = size * 0.14;
      const barW = Math.max(nm.width, dm.width) + 2 * pad;
      const left = x + size * 0.05;
      const barY = baselineY - size * 0.28;
      const numBase = barY - size * 0.12 - nm.descent;
      const denBase = barY + size * 0.14 + dm.ascent;
      const nr = renderMathAstSvg(node.num, left + (barW - nm.width) / 2, numBase, fSize, o);
      const dr = renderMathAstSvg(node.den, left + (barW - dm.width) / 2, denBase, fSize, o);
      const rule = `<line x1="${fmt(left)}" y1="${fmt(barY)}" x2="${fmt(left + barW)}" y2="${fmt(barY)}" stroke="${color}" stroke-width="${fmt(Math.max(0.6, size * 0.065))}"/>`;
      return { svg: nr.svg + rule + dr.svg, width: barW + size * 0.1 };
    }
    case 'sqrt': {
      const bSize = size * 0.92;
      const bm = measureMathAst(node.body, bSize, env);
      const hookW = size * 0.52;
      const topY = baselineY - bm.ascent - size * 0.12;
      const botY = baselineY + bm.descent + size * 0.04;
      const midY = baselineY - bm.ascent * 0.35;
      const br = renderMathAstSvg(node.body, x + hookW, baselineY, bSize, o);
      const d = `M${fmt(x + size * 0.05)} ${fmt(midY)}L${fmt(x + hookW * 0.36)} ${fmt(botY)}L${fmt(x + hookW * 0.92)} ${fmt(topY)}L${fmt(x + hookW + bm.width + size * 0.08)} ${fmt(topY)}`;
      const rad = `<path d="${d}" fill="none" stroke="${color}" stroke-width="${fmt(Math.max(0.65, size * 0.07))}" stroke-linejoin="round" stroke-linecap="round"/>`;
      return { svg: rad + br.svg, width: hookW + bm.width + size * 0.12 };
    }
    default: return { svg: '', width: 0 };
  }
}
