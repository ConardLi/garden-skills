// Run with: node --test scripts/test/math.test.mjs
// Inline formulas: measured with the label font, typeset in SVG as live text,
// exported to editors as Unicode with real super- and subscripts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMath, measureMathAst, renderMathAstSvg, stripMathToPlain, splitMathSegments } from '../core/math.mjs';
import { textWidth, textBlock, baselineOf, mathEnv } from '../lib/text.mjs';
import { produce } from '../lib/engine.mjs';
import { loadStyle } from '../lib/store.mjs';
import { exportPptx } from '../lib/export-pptx.mjs';
import { exportDrawio } from '../lib/export-drawio.mjs';

const face = loadStyle('journal-plain').faces.sans;

const FIG = {
  schema: 1, title: 'Attention', pattern: 'pipeline',
  nodes: [
    { id: 'x', kind: 'data', label: '$\\mathbf{h}_t \\in \\mathbb{R}^d$' },
    { id: 'att', kind: 'module', label: 'Attention', note: '$\\sigma(QK^\\top / \\sqrt{d_k})V$' },
    { id: 'f', kind: 'operator', label: '$\\frac{1}{N}\\sum_i x_i$' },
    { id: 'loss', kind: 'artifact', label: '$\\mathcal{L}_{\\text{CE}}$ loss' },
  ],
  edges: [['x', 'att', '$\\text{Top-}k$'], ['att', 'f'], ['f', 'loss', '$\\hat{y}$']],
};

test('math: measuring and drawing agree, so boxes fit what is drawn', () => {
  for (const expr of ['\\mathbf{h}_t \\in \\mathbb{R}^d', '\\sigma(QK^\\top / \\sqrt{d_k})V', '\\frac{1}{N}\\sum_i x_i', '\\mathcal{L}_{\\text{CE}}', 'x_{t-1}^{(2)}']) {
    const ast = parseMath(expr);
    const env = mathEnv(face);
    const m = measureMathAst(ast, 10, env);
    const r = renderMathAstSvg(ast, 0, 0, 10, { env });
    assert.ok(Math.abs(m.width - r.width) < 1e-6, `${expr}: measured ${m.width}, drew ${r.width}`);
  }
});

test('math: upright runs use the label font; scripts hug a big operator', () => {
  const env = mathEnv(face);
  const t = parseMath('\\text{Top-}');
  assert.ok(Math.abs(measureMathAst(t, 10, env).width - textWidth('Top-', face, 10)) < 1e-6);
  const sum = measureMathAst(parseMath('\\sum_i'), 10, env).width;
  const bare = measureMathAst(parseMath('\\sum'), 10, env).width;
  assert.ok(sum - bare < 10 * 0.5, 'the subscript sits inside the operator padding, not after it');
});

test('math: a line with a fraction is taller and its baseline moves down', () => {
  const spec = { face, size: 10, lineHeight: 1.25 };
  const plain = textBlock('mean x', spec);
  const frac = textBlock('$\\frac{1}{N}\\sum_i x_i$', spec);
  assert.ok(frac.height > plain.height);
  assert.ok(baselineOf(frac, face, 0) > baselineOf(plain, face, 0));
});

test('math: text next to a formula keeps its space', () => {
  const segs = splitMathSegments('$\\mathcal{L}$ loss');
  assert.equal(segs[1].value, ' loss');
  const p = produce(FIG, { style: 'journal-plain', medium: 'paper.nature.double' });
  assert.equal(p.status, 'pass', JSON.stringify(p.diagnostics.filter((d) => d.severity === 'error')));
  const svg = p.rendered.svg;
  assert.ok(!/>\s+loss</.test(svg), 'leading space becomes an advance, not a collapsed character');
  assert.ok(svg.includes('class="fig-math-line"'));
  assert.ok(svg.includes('aria-label="ℒ_{CE} loss"'));
});

test('math: formulas pass the gates in paper, hand-drawn and dark styles', () => {
  for (const style of ['journal-plain', 'ml-paper-pastel', 'sketch-marker', 'console-dark']) {
    const medium = style === 'sketch-marker' || style === 'console-dark' ? 'doc.inline' : 'paper.nature.double';
    const p = produce(FIG, { style, medium });
    assert.equal(p.status === 'fail' ? 'fail' : 'ok', 'ok', `${style}: ${p.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)}`);
  }
});

test('math: editors get Unicode super- and subscripts, never raw LaTeX', () => {
  assert.equal(stripMathToPlain('$\\mathbf{h}_t \\in \\mathbb{R}^d$'), 'hₜ∈ℝᵈ');
  assert.equal(stripMathToPlain('$QK^\\top$'), 'QKᵀ');
  assert.equal(stripMathToPlain('$x_{t-1}$'), 'xₜ₋₁');
  assert.equal(stripMathToPlain('$\\mathcal{L}_{\\text{CE}}$'), 'ℒ_{CE}');
  const p = produce(FIG, { style: 'journal-plain', medium: 'paper.nature.double' });
  const xml = exportDrawio(p).xml;
  assert.ok(xml.includes('hₜ∈ℝᵈ'));
  assert.ok(!xml.includes('\\mathbf'));
  const pptx = exportPptx(p, { deflate: null });
  assert.equal(pptx.report.bindingRate, 1);
});
