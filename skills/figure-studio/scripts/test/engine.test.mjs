// Run with: node --test scripts/test/engine.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrast, simulate, worstCaseDeltaE, hexToOklch, oklch, toGray } from '../lib/color.mjs';
import { wrapText, normalizeText, textWidth } from '../lib/text.mjs';
import { normalizeFig } from '../lib/ir.mjs';
import { produce, receiptOf, compactReceipt, pickStyles } from '../lib/engine.mjs';
import { loadStyle, loadMedium, loadMediums, listStyles } from '../lib/store.mjs';
import { rng, rectsOverlap, pointSegDist } from '../lib/util.mjs';
import { geomPolys } from '../lib/shapes.mjs';
import { exportPptx } from '../lib/export-pptx.mjs';
import { exportDrawio } from '../lib/export-drawio.mjs';
import { exportExcalidraw } from '../lib/export-excalidraw.mjs';
import { importMermaid } from '../lib/importers.mjs';
import { crc32 } from '../lib/zip.mjs';
import { renderAll, renderV2, v2Kinds, PATTERN_FILES } from '../tools/build-previews.mjs';
import { DIAGRAM_KINDS } from '../core/schema.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const example = (name) => JSON.parse(readFileSync(path.join(here, '..', '..', 'assets', 'examples', `${name}.fig.json`), 'utf8'));
const face = loadStyle('ml-paper-pastel').faces.sans;
const codes = (p, severity = 'error') => p.diagnostics.filter((d) => d.severity === severity).map((d) => d.code);

test('colour: WCAG contrast, OKLCH round trip, colour-vision simulation', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  assert.ok(Math.abs(contrast('#767676', '#ffffff') - 4.54) < 0.02);
  const c = hexToOklch('#56b4e9');
  assert.equal(oklch(c.l, c.c, c.h), '#56b4e9');
  assert.equal(simulate('#808080', 'deutan'), '#808080', 'greys are unchanged');
  assert.ok(worstCaseDeltaE('#d7191c', '#1a9641').dE < 8, 'red and green merge for red-green colour blindness');
  assert.ok(worstCaseDeltaE('#e69f00', '#0072b2').dE > 15, 'Okabe-Ito orange and blue stay apart');
  assert.match(toGray('#e69f00'), /^#([0-9a-f]{2})\1\1$/);
});

test('text: width table, spacing between scripts, line breaking rules', () => {
  assert.equal(normalizeText('模型 A  的输出'), '模型A的输出');
  assert.ok(Math.abs(textWidth('查询编码器', face, 10) - 50) < 1e-9, 'Han characters are one em');
  assert.ok(textWidth('模型A', face, 10) > 20 + 6.67, 'a gap is added between Chinese and Latin');
  const lines = (s, w) => wrapText(s, face, 10, { maxWidth: w, maxLines: 3 }).lines.map((l) => l.text);
  assert.deepEqual(lines('带引用的回答', 40), ['带引用', '的回答'], 'two lines come out even');
  for (const l of lines('检索增强生成，含重排。', 46)) assert.ok(!/^[，。、]/.test(l), `no line starts with punctuation: ${l}`);
  assert.deepEqual(lines('Transformer 编码器', 60), ['Transformer', '编码器'], 'breaks where the script changes');
});

test('structure: presentational fields and dangling edges are rejected with repairs', () => {
  const { diagnostics } = normalizeFig({ schema: 1, nodes: [{ id: 'a', label: 'A', x: 10, color: 'red' }, { id: 'b', label: 'B' }], edges: [['a', 'zz']] });
  const found = diagnostics.map((d) => d.code);
  assert.ok(found.includes('struct/presentational-field'));
  assert.ok(found.includes('struct/dangling-edge'));
  assert.ok(diagnostics.every((d) => d.severity !== 'error' || d.fixes?.length || d.code === 'struct/presentational-field'));
  const three = normalizeFig({ schema: 1, nodes: ['a', 'b', 'c'].map((id) => ({ id, label: id, focal: true })), edges: [['a', 'b'], ['b', 'c']] });
  assert.ok(three.diagnostics.some((d) => d.code === 'struct/too-many-focal'));
});

test('every style draws every example and passes its gates', () => {
  const { hashes } = renderAll();
  const failing = Object.entries(hashes).filter(([, v]) => v.status !== 'pass').map(([k]) => k);
  assert.deepEqual(failing, []);
  assert.equal(Object.keys(hashes).length, listStyles().length * 7);
});

test('snapshots: output is byte-identical to the recorded renderings', () => {
  const recorded = JSON.parse(readFileSync(path.join(here, 'snapshots.json'), 'utf8'));
  const { hashes, previews } = renderAll();
  const drift = Object.keys(recorded).filter((k) => recorded[k].svg !== hashes[k]?.svg);
  assert.deepEqual(drift, [], 'run node scripts/tools/build-previews.mjs if the change is intended');
  for (const [id, svg] of Object.entries(previews)) assert.equal(readFileSync(path.join(here, '..', '..', 'styles', id, 'preview.svg'), 'utf8'), svg, `styles/${id}/preview.svg is stale`);
});

test('snapshots v2: every diagram kind has an example and renders byte-identically in every style', () => {
  const covered = new Set([...v2Kinds(), ...PATTERN_FILES]);
  assert.deepEqual(DIAGRAM_KINDS.filter((k) => !covered.has(k)), [], 'add assets/examples/v2/<kind>.fig.json');
  const recorded = JSON.parse(readFileSync(path.join(here, 'snapshots-v2.json'), 'utf8'));
  const now = renderV2();
  assert.deepEqual(Object.keys(now).filter((k) => now[k].status !== 'pass'), [], 'every example passes every gate');
  assert.deepEqual(Object.keys(now).sort(), Object.keys(recorded).sort(), 'run node scripts/tools/build-previews.mjs after adding an example or a style');
  const drift = Object.keys(recorded).filter((k) => recorded[k].svg !== now[k]?.svg).map((k) => `${k} ${recorded[k].size} -> ${now[k]?.size}`);
  assert.deepEqual(drift, [], 'run node scripts/tools/build-previews.mjs if the change is intended');
});

test('timeline ticks follow the author\'s timestamps, not the machine timezone', () => {
  const at = (h) => `2024-03-04T${h}:00+08:00`;
  const fig = { schema: 2, kind: 'timeline', title: 'Zones', events: [
    { id: 'a', at: at('09:00'), title: 'Deploy' }, { id: 'b', at: at('09:20'), title: 'Alert', kind: 'alert' }, { id: 'c', at: at('10:00'), title: 'Fixed', kind: 'recovery' }] };
  const svg = produce(fig, { style: 'editorial-hairline', medium: 'web.interactive', cjk: false }).rendered.svg;
  assert.match(svg, />09:00</, 'ticks read in +08:00, the zone the timestamps were written in');
  assert.ok(!/>01:00</.test(svg), 'not converted to UTC or the local zone');
  const days = produce({ ...fig, events: [{ id: 'a', at: '2024-01-01', title: 'Start' }, { id: 'b', at: '2024-01-20', title: 'Mid' }, { id: 'c', at: '2024-02-10', title: 'End' }] },
    { style: 'editorial-hairline', medium: 'web.interactive', cjk: false }).rendered.svg;
  assert.ok(!/2023-12-31/.test(days), 'a date-only start is not shifted to the day before west of UTC');
});

test('one structure re-solves for each style and medium; nothing is hand-placed', () => {
  const raw = example('pipeline');
  const paper = produce(raw, { style: 'journal-plain', medium: 'paper.nature.single', cjk: false });
  const slide = produce(raw, { style: 'sketch-marker', medium: 'slide.16x9', cjk: false });
  assert.equal(paper.status, 'pass');
  assert.equal(slide.status, 'pass');
  assert.ok(paper.result.scene.width <= 252.28 + 0.5, 'fits the 89 mm column');
  assert.ok(Math.min(...Object.values(paper.result.theme.type).map((t) => t.size)) >= 5, 'no text under 5 pt');
  assert.ok(paper.result.theme.type.label.size <= 7);
  assert.ok(slide.result.theme.type.label.size >= 18);
  // the same node, measured in label sizes, differs between styles: sizes come from the style's own metrics
  const em = (p, id) => { const n = p.result.scene.nodes.find((x) => x.id === id); return [n.w / p.result.theme.labelSize, n.h / p.result.theme.labelSize]; };
  const [pw, ph] = em(paper, 'q'), [sw, sh] = em(slide, 'q');
  assert.ok(Math.abs(pw - sw) > 0.1 || Math.abs(ph - sh) > 0.1, 'box proportions follow the style, not a fixed drawing');
  const pastel = produce(raw, { style: 'ml-paper-pastel', medium: 'paper.nature.single', cjk: false });
  assert.notEqual(paper.result.scene.nodes.find((x) => x.id === 'q').shape, pastel.result.scene.nodes.find((x) => x.id === 'q').shape, 'the same kind takes the shape its style gives it');
});

test('pens stay within the displacement limit and are reproducible', () => {
  const hand = listStyles().filter((s) => s.family === 'hand').map((s) => s.id);
  assert.ok(hand.length >= 6, `hand-drawn styles: ${hand}`);
  for (const id of hand) {
    const a = produce(example('agent'), { style: id, medium: 'doc.wide', cjk: false, seed: 7 });
    const b = produce(example('agent'), { style: id, medium: 'doc.wide', cjk: false, seed: 7 });
    const c = produce(example('agent'), { style: id, medium: 'doc.wide', cjk: false, seed: 8 });
    assert.ok(a.rendered.maxDisplacement > 0 && a.rendered.maxDisplacement <= a.result.theme.limits.maxDisplacement, `${id}: ${a.rendered.maxDisplacement}`);
    assert.equal(a.rendered.svg, b.rendered.svg, 'same seed, same strokes');
    assert.notEqual(a.rendered.svg, c.rendered.svg, 'another seed, other strokes');
  }
});

test('layout invariants on random structures: no overlap, inside the canvas, edges end on their boxes', () => {
  const rnd = rng(20261122);
  const kinds = ['module', 'data', 'store', 'decision', 'actor', 'artifact', 'external'];
  for (let round = 0; round < 40; round++) {
    const n = 3 + Math.floor(rnd() * 9);
    const nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, kind: kinds[Math.floor(rnd() * kinds.length)], label: ['Encoder', '向量索引', 'Reranker module', '用户', 'Cache', 'Planner'][Math.floor(rnd() * 6)] + (rnd() < 0.3 ? ` ${i}` : '') }));
    const edges = [];
    for (let i = 1; i < n; i++) edges.push([`n${Math.floor(rnd() * i)}`, `n${i}`, ...(rnd() < 0.3 ? ['x'] : [])]);
    for (let k = 0; k < Math.floor(n / 4); k++) { const a = Math.floor(rnd() * n), b = Math.floor(rnd() * n); if (a !== b && !edges.some((e) => (e[0] === `n${a}` && e[1] === `n${b}`) || (e[0] === `n${b}` && e[1] === `n${a}`))) edges.push({ from: `n${a}`, to: `n${b}`, kind: a < b ? 'skip' : 'feedback' }); }
    const fig = { schema: 1, pattern: rnd() < 0.75 ? 'pipeline' : 'tree', nodes, edges };
    if (fig.pattern === 'pipeline' && n >= 5 && rnd() < 0.5) { const s = 1 + Math.floor(rnd() * (n - 3)); fig.groups = [{ id: 'g', label: 'Stage', members: [`n${s}`, `n${s + 1}`] }]; }
    const style = ['ml-paper-pastel', 'sketch-marker', 'whiteboard', 'editorial-hairline'][round % 4];
    const p = produce(fig, { style, medium: round % 3 ? 'doc.wide' : 'slide.16x9', cjk: false });
    const tag = `round ${round} (${style}, ${fig.pattern}, ${n} nodes)`;
    assert.equal(p.stage, 'done', tag);
    const scene = p.result.scene;
    for (const a of scene.nodes) {
      assert.ok([a.x, a.y, a.w, a.h].every(Number.isFinite), `${tag}: finite geometry`);
      assert.ok(a.x >= -0.01 && a.y >= -0.01 && a.x + a.w <= scene.width + 0.01 && a.y + a.h <= scene.height + 0.01, `${tag}: ${a.id} inside the canvas`);
      for (const b of scene.nodes) if (a.id < b.id) assert.ok(!rectsOverlap(a, b, 0), `${tag}: ${a.id} overlaps ${b.id}`);
    }
    assert.equal(scene.edges.length, edges.length, `${tag}: every edge is drawn`);
    if (!p.fit || p.result.fit.fits) {
      for (const e of scene.edges) {
        const target = scene.nodes.find((x) => x.id === e.to), tip = e.poly[e.poly.length - 1];
        let gap = Infinity;
        for (const poly of geomPolys(target)) for (let i = 0; i + 1 < poly.length; i++) gap = Math.min(gap, pointSegDist(tip, poly[i], poly[i + 1]));
        assert.ok(gap <= p.result.theme.limits.tipTolerance + 0.05, `${tag}: arrow of ${e.id} ends ${gap.toFixed(2)} from its target`);
      }
    }
  }
});

test('gates: a hand-drawn style is refused where text must stay editable; a dark one where it must print', () => {
  const hand = produce(example('pipeline'), { style: 'sketch-marker', medium: 'paper.nature.double', cjk: false });
  assert.ok(codes(hand).includes('type/font-not-allowed'));
  const dark = produce(example('pipeline'), { style: 'console-dark', medium: 'paper.nature.double' });
  assert.ok(codes(dark).includes('medium/dark-paper'));
  assert.ok(pickStyles(loadMedium('paper.nature.single')).every((id) => !['sketch-marker', 'whiteboard', 'notebook', 'console-dark'].includes(id)));
});

test('gates: a figure that cannot fit reports how far off it is and offers semantic repairs only', () => {
  const nodes = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, label: `A rather long stage name ${i}` }));
  const p = produce({ schema: 1, pattern: 'compare', nodes, groups: Array.from({ length: 6 }, (_, g) => ({ id: `g${g}`, label: `Option ${g}`, members: [`s${2 * g}`, `s${2 * g + 1}`] })) }, { style: 'journal-plain', medium: 'paper.science.1col' });
  assert.equal(p.status, 'fail');
  const d = p.diagnostics.find((x) => x.code === 'type/below-floor');
  assert.ok(d && d.evidence.finalSize < d.evidence.floor && d.evidence.tried.length > 0);
  const ops = p.diagnostics.flatMap((x) => (x.fixes ?? []).map((f) => f.op));
  assert.ok(ops.includes('shorten') && ops.includes('split-figure') && ops.includes('medium'));
  assert.ok(!JSON.stringify(p.diagnostics.map((x) => x.fixes)).match(/"(x|y|dx|dy|px|offset)"/), 'no repair asks for coordinates');
  const compact = compactReceipt(receiptOf(p, { name: 't' }));
  assert.equal(compact.status, 'fail');
});

test('gates: large graphs scale freely on web.interactive, while narrow print columns report physical-capacity', () => {
  const nodes = Array.from({ length: 45 }, (_, i) => ({ id: `n${i}`, label: `Service ${i}` }));
  const edges = nodes.slice(1).map((n, i) => [`n${Math.floor(i / 2)}`, n.id]);
  const webRun = produce({ schema: 2, kind: 'architecture', nodes, edges }, { style: 'console-dark', medium: 'web.interactive', cjk: false });
  assert.equal(webRun.status, 'pass', '45-node architecture passes without maxNodes cap on web.interactive');
  const printRun = produce({ schema: 2, kind: 'architecture', nodes: nodes.slice(0, 22), edges: edges.slice(0, 21) }, { style: 'journal-plain', medium: 'paper.science.1col', cjk: false });
  assert.equal(printRun.status, 'fail');
  const d = printRun.diagnostics.find((x) => x.code === 'medium/physical-capacity');
  assert.ok(d && d.fixes.some((f) => f.op === 'split-figure') && d.fixes.some((f) => f.value === 'web.interactive'));
});

test('routing: a 35-node DAG routes without collinear overlaps in two styles (near-line cost + rip-up)', () => {
  // Replays the fuzz sequence (5/10/20/35 nodes, tree then DAG) that found the bug; takes the 35-node DAG.
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let nodes, edges;
  for (const n of [5, 10, 20, 35]) for (const shape of ['tree', 'dag']) {
    nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: `Svc ${i}` }));
    edges = shape === 'tree' ? nodes.slice(1).map((x, i) => [`n${Math.floor(rnd() * (i + 1))}`, x.id])
      : nodes.slice(1).flatMap((x, i) => { const k = 1 + Math.floor(rnd() * 2); return Array.from({ length: k }, () => [`n${Math.floor(rnd() * (i + 1))}`, x.id]); }).filter((e, i, a) => a.findIndex((f) => f[0] === e[0] && f[1] === e[1]) === i);
  }
  for (const style of ['console-dark', 'editorial-hairline']) {
    const p = produce({ schema: 2, kind: 'architecture', nodes, edges }, { style, medium: 'web.interactive' });
    assert.deepEqual(p.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code), [], style);
  }
});

test('layout: large graphs keep one column per rank, trees draw without crossings, an 80-node DAG passes', () => {
  // A connected rank is never split into extra columns, and long edges keep a corridor.
  const nodes = Array.from({ length: 80 }, (_, i) => ({ id: `n${i}`, label: `Svc ${i}` }));
  const tree = produce({ schema: 2, kind: 'architecture', nodes, edges: nodes.slice(1).map((n, i) => [`n${Math.floor(i / 3)}`, n.id]) }, { style: 'console-dark', medium: 'web.interactive' });
  assert.equal(tree.status, 'pass');
  const depth = (i) => (i === 0 ? 0 : 1 + depth(Math.floor((i - 1) / 3)));
  const columns = new Set(tree.result.scene.nodes.map((n) => Math.round(n.x))).size;
  assert.equal(columns, depth(79) + 1, 'one column per tree level');
  assert.ok(!tree.diagnostics.some((d) => d.code === 'geom/crossings'), 'a tree has no crossings');
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const dagEdges = nodes.slice(1).flatMap((x, i) => Array.from({ length: 1 + Math.floor(rnd() * 2) }, () => [`n${Math.floor(rnd() * (i + 1))}`, x.id]))
    .filter((e, i, a) => a.findIndex((f) => f[0] === e[0] && f[1] === e[1]) === i);
  const dag = produce({ schema: 2, kind: 'architecture', nodes, edges: dagEdges }, { style: 'editorial-hairline', medium: 'web.interactive' });
  assert.deepEqual(dag.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code), []);
});

test('mediums: every entry resolves, has sane limits, and names its source or says it is a house value', () => {
  const table = loadMediums();
  for (const id of Object.keys(table.mediums)) {
    const m = loadMedium(id);
    assert.ok(m.width > 0 && m.type.label[0] <= m.type.label[1] && m.type.min <= m.type.label[0], id);
    assert.ok(['verified', 'unverified', 'house'].includes(m.status), id);
    if (m.status !== 'house') assert.match(m.source, /^https:\/\//, `${id} needs a source`);
    assert.match(m.verified, /^\d{4}-\d{2}-\d{2}$/, id);
    for (const s of m.styles) assert.ok(listStyles().some((x) => x.id === s), `${id} recommends unknown style ${s}`);
  }
  for (const [alias, target] of Object.entries(table.aliases)) assert.ok(table.mediums[target], alias);
  assert.ok(Math.abs(loadMedium('paper.nature.single').width / 2.834645669 - 89) < 0.01);
});

test('exports keep structure: every connector is bound at both ends, every label stays text', () => {
  const p = produce(example('agent'), { style: 'ml-paper-pastel', medium: 'slide.16x9' });
  const edges = p.result.scene.edges.length;
  const pptx = exportPptx(p);
  assert.equal(pptx.report.connectors, edges);
  assert.equal(pptx.report.bindingRate, 1);
  assert.ok(pptx.report.textRuns >= p.result.scene.nodes.length);
  const bytes = Buffer.from(pptx.bytes);
  assert.equal(bytes.readUInt32LE(0), 0x04034b50, 'a zip file');
  assert.ok(bytes.includes(Buffer.from('ppt/slides/slide1.xml')) && bytes.includes(Buffer.from('[Content_Types].xml')));
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const drawio = exportDrawio(p);
  assert.equal((drawio.xml.match(/edge="1"/g) ?? []).length, edges);
  assert.equal((drawio.xml.match(/edge="1" parent="1" source="[^"]+" target="[^"]+"/g) ?? []).length, edges);
  const ex = exportExcalidraw(p).json;
  const ids = new Set(ex.elements.map((e) => e.id));
  const arrows = ex.elements.filter((e) => e.type === 'arrow');
  assert.equal(arrows.length, edges);
  for (const a of arrows) { assert.ok(ids.has(a.startBinding.elementId) && ids.has(a.endBinding.elementId)); assert.ok(ex.elements.find((e) => e.id === a.endBinding.elementId).boundElements.some((b) => b.id === a.id)); }
  assert.ok(ex.elements.filter((e) => e.type === 'text' && e.containerId).length >= p.result.scene.nodes.filter((n) => n.shape !== 'icon').length);
  const steps = exportPptx(p, { steps: true });
  assert.ok(steps.report.slides > 1);
});

test('svg: live text for paper styles, outlines plus a hidden copy for hand-drawn ones, stable ids', () => {
  const clean = produce(example('preview'), { style: 'journal-plain', medium: 'doc.inline' }).rendered.svg;
  assert.match(clean, /<text [^>]*font-family="'Arial', 'Helvetica'/);
  assert.match(clean, /<g id="node-rr" class="fig-node" data-kind="module" data-state="trainable" data-focal="true">/);
  assert.match(clean, /<title>Retrieval-augmented generation<\/title><desc>/);
  assert.ok(!/href=|url\(http|<image/.test(clean), 'nothing is linked from outside');
  const hand = produce(example('preview'), { style: 'sketch-marker', medium: 'doc.inline', cjk: false });
  assert.ok(hand.rendered.outlinedGlyphs > 40);
  assert.match(hand.rendered.svg, /fill-opacity="0"[^>]*>Reranker<\/text>/);
});

test('import: a Mermaid flowchart becomes a structure file without styling', () => {
  const { fig, notes } = importMermaid('flowchart LR\n  A[Start] -->|go| B{Check}\n  B -- yes --> C[(Store)]\n  C --> A\n  style A fill:#f00');
  assert.deepEqual(fig.nodes.map((n) => n.kind), ['module', 'decision', 'store']);
  assert.equal(fig.flow, 'right');
  assert.deepEqual(fig.edges[0], ['A', 'B', 'go']);
  assert.deepEqual(fig.edges[1], ['B', 'C', 'yes']);
  assert.equal(fig.edges[2].kind, 'feedback');
  assert.ok(notes.some((n) => /styling/.test(n)));
  assert.equal(produce(fig, { style: 'editorial-hairline', medium: 'doc.inline' }).status, 'pass');
  assert.throws(() => importMermaid('pie\n "a": 1'), /"pie" is not imported/);
});

test('import: every Mermaid diagram family drafts a native figure that passes the gates', () => {
  const cases = {
    sequence: ['sequenceDiagram\n actor U as User\n participant W as Web\n participant A as API\n U->>W: open\n W->>+A: GET /me\n alt ok\n  A-->>W: 200\n else fail\n  A-->>W: 401\n  Note over W,A: retry once\n end\n loop poll\n  W->>A: ping\n end\n A-->>-W: done',
      (f) => { assert.equal(f.participants[0].role, 'user'); assert.equal(f.messages[2].fragment, 'alt'); assert.equal(f.messages[2].branches[1].events[1].note, 'retry once'); assert.equal(f.messages[4].deactivate, true); }],
    erd: ['erDiagram\n CUSTOMER ||--o{ ORDER : places\n ORDER ||--|{ ITEM : contains\n CUSTOMER {\n  uuid id PK\n  text email UK "login"\n }\n ORDER {\n  uuid id PK\n  uuid customer_id FK\n }\n ITEM {\n  uuid order_id FK\n  int qty\n }',
      (f) => { assert.deepEqual(f.relations.map((r) => r.cardinality), ['0..*', '1..*']); assert.equal(f.tables[0].columns[1].unique, true); }],
    class: ['classDiagram\n class Animal {\n  <<abstract>>\n  +String name\n  +eat(food) void\n }\n Animal <|-- Duck\n Duck ..|> Swimmer\n Zoo *-- Animal : houses\n Duck : +swim()',
      (f) => { assert.deepEqual(f.relationships.map((r) => [r.from, r.to, r.kind]), [['Duck', 'Animal', 'inheritance'], ['Duck', 'Swimmer', 'realization'], ['Zoo', 'Animal', 'composition']]); assert.equal(f.types[0].stereotype, 'abstract'); }],
    lifecycle: ['stateDiagram-v2\n [*] --> Draft\n Draft --> Review : submit\n state check <<choice>>\n Review --> check\n check --> Approved : ok\n check --> Rejected : changes\n Rejected --> Draft : revise\n Approved --> [*]',
      (f) => { assert.equal(f.states[0].type, 'start'); assert.equal(f.states.find((s) => s.id === 'check').type, 'decision'); }],
    timeline: ['gantt\n title Plan\n dateFormat YYYY-MM-DD\n section Build\n Design :done, des, 2024-01-01, 10d\n Backend :be, after des, 20d\n section Ship\n Launch :milestone, l, after be, 0d',
      (f) => { assert.deepEqual(f.events.map((e) => e.at), ['2024-01-01', '2024-01-11', '2024-01-31']); assert.equal(f.events[2].kind, 'milestone'); }],
  };
  for (const [kind, [src, check]] of Object.entries(cases)) {
    const { fig, notes } = importMermaid(src);
    assert.equal(fig.kind, kind);
    assert.ok(notes.length, `${kind} explains what it guessed`);
    check(fig);
    for (const style of ['console-dark', 'editorial-hairline', 'ml-paper-pastel']) {
      const r = produce(fig, { style, medium: 'web.interactive' });
      assert.equal(r.status, 'pass', `${kind}/${style}: ${JSON.stringify(r.diagnostics?.filter((d) => d.severity === 'error').map((d) => d.message))}`);
    }
  }
  // The lifecycle spine follows transitions: the rejected branch is not on the main line.
  const life = produce(importMermaid(cases.lifecycle[0]).fig, { style: 'console-dark', medium: 'web.interactive' });
  const y = (id) => life.result.scene.nodes.find((n) => n.id === id).y;
  assert.ok(y('Rejected') > y('Approved') + 10, 'side branch hangs below the spine');
});

test('import: Excalidraw and draw.io exports read back to the same structure', async () => {
  const { importExcalidraw, importDrawio } = await import('../lib/importers.mjs');
  const grouped = {
    schema: 2, kind: 'architecture', title: 'Round trip',
    boundaries: [
      { id: 'prod', label: 'Production', type: 'vpc' },
      { id: 'edge', label: 'Edge', parent: 'prod', members: ['cdn', 'lb'] },
      { id: 'svc', label: 'Services', parent: 'prod', members: ['api', 'auth', 'pay'] },
      { id: 'data', label: 'Data', parent: 'prod', members: ['pg', 'redis'] },
    ],
    components: [
      { id: 'cdn', label: 'CDN' }, { id: 'lb', label: 'Load balancer' },
      { id: 'api', label: 'API' }, { id: 'auth', label: 'Auth' }, { id: 'pay', label: 'Payments' },
      { id: 'pg', label: 'Postgres', kind: 'store' }, { id: 'redis', label: 'Redis', kind: 'store' },
    ],
    edges: [['cdn', 'lb'], ['lb', 'api'], ['api', 'auth'], ['api', 'pay'], ['pay', 'pg'], ['auth', 'redis'], { from: 'api', to: 'pg', kind: 'async' }],
  };
  for (const raw of [example('pipeline'), example('agent'), grouped]) {
    const p = produce(raw, { style: 'editorial-hairline', medium: 'web.interactive' });
    assert.equal(p.status, 'pass');
    const labels = (fig) => fig.nodes.map((n) => n.label).sort();
    const pairs = (fig) => fig.edges.map((e) => (Array.isArray(e) ? `${e[0]}>${e[1]}` : `${e.from}>${e.to}`));
    const want = labels(p.fig);
    const byLabel = (fig) => new Map(fig.nodes.map((n) => [n.id, n.label]));
    const edgeLabels = (fig, ids) => pairs(fig).map((s) => s.split('>').map((id) => ids.get(id)).join('>')).sort();
    const wantEdges = edgeLabels(p.fig, byLabel(p.fig));
    for (const [name, back] of [
      ['excalidraw', importExcalidraw(JSON.stringify(exportExcalidraw(p).json))],
      ['drawio', importDrawio(exportDrawio(p).xml)],
    ]) {
      assert.deepEqual(labels(back.fig), want, `${name}: every node comes back`);
      assert.deepEqual(edgeLabels(back.fig, byLabel(back.fig)), wantEdges, `${name}: every edge comes back bound at both ends`);
      assert.equal(back.fig.groups?.length ?? 0, p.fig.groups?.length ?? 0, `${name}: groups come back`);
      assert.equal(produce(back.fig, { style: 'console-dark', medium: 'web.interactive' }).status, 'pass', `${name}: the draft renders`);
    }
  }
});

test('import: Archify JSON migrates to schema 2 without its hand-placed geometry', async () => {
  const { importArchify } = await import('../lib/importers.mjs');
  const arch = {
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'Ticket desk', viewBox: [0, 0, 1200, 700], quality_profile: 'showcase' },
    components: [
      { id: 'agents', type: 'external', label: 'Support agents', pos: [40, 300], size: [120, 60] },
      { id: 'lb', type: 'gateway', label: 'Ingress', pos: [300, 300], size: [120, 60] },
      { id: 'api', type: 'backend', label: 'Ticket API', pos: [500, 300], size: [120, 60] },
      { id: 'db', type: 'database', label: 'Ticket store', pos: [700, 300], size: [120, 60] },
      { id: 'dr', type: 'database', label: 'Standby copy', pos: [700, 500], size: [120, 60] },
    ],
    boundaries: [
      { kind: 'region', label: 'Primary site', wraps: ['lb', 'api', 'db'] },
      { kind: 'security-group', label: 'App tier', wraps: ['lb', 'api'] },
      { kind: 'region', label: 'Backup site', wraps: ['dr'] },
      { kind: 'security-group', label: 'Standby tier', wraps: ['dr'], pad: 14 },
    ],
    connections: [
      { from: 'agents', to: 'lb', label: 'HTTPS', variant: 'emphasis' },
      { from: 'lb', to: 'api', fromSide: 'right', toSide: 'left', labelDy: -6 },
      { from: 'api', to: 'db', label: 'write', via: [[620, 330], [680, 330]] },
      { from: 'db', to: 'dr', label: 'nightly copy', variant: 'async' },
    ],
  };
  const a = importArchify(JSON.stringify(arch));
  assert.equal(a.fig.schema, 2);
  assert.equal(a.fig.kind, 'architecture');
  assert.equal(a.fig.title, 'Ticket desk');
  assert.ok(!/"(pos|size|via|fromSide|labelDy|viewBox|pad)"/.test(JSON.stringify(a.fig)), 'geometry is gone');
  assert.ok(a.notes.some((n) => /pos×5/.test(n)));
  const pa = produce(a.fig, { style: 'console-dark', medium: 'web.interactive' });
  assert.equal(pa.status, 'pass');
  // Subset and identical wraps lists nest instead of colliding.
  const parentOf = (label) => { const g = pa.fig.groups.find((x) => x.label === label); return pa.fig.groups.find((x) => x.id === g.parent)?.label; };
  assert.equal(parentOf('App tier'), 'Primary site');
  assert.equal(parentOf('Standby tier'), 'Backup site');

  const seq = importArchify({
    schema_version: 1, diagram_type: 'sequence', meta: { title: 'Jobs' },
    participants: [{ id: 'c', label: 'Client' }, { id: 'api', label: 'API' }, { id: 'q', label: 'Queue' }],
    segments: [{ from: 150, to: 300, label: 'Accept' }],
    messages: [
      { from: 'c', to: 'api', y: 180, label: 'POST /jobs' },
      { from: 'api', to: 'q', y: 220, label: 'enqueue' },
      { from: 'api', to: 'c', y: 260, label: '202', variant: 'return' },
    ],
    activations: [{ participant: 'api', from: 174, to: 272 }],
  });
  assert.equal(seq.fig.messages[0].activate, true);
  assert.equal(seq.fig.messages[2].deactivate, true);
  assert.ok(!('y' in seq.fig.messages[0]) && !seq.fig.activations && !seq.fig.segments);
  assert.ok(seq.notes.some((n) => /"Accept"/.test(n)), 'dropped phase bands are named');
  assert.equal(produce(seq.fig, { style: 'editorial-hairline', medium: 'web.interactive' }).status, 'pass');

  const erd = importArchify({
    schema_version: 1, diagram_type: 'erd', layout: { mode: 'grid', gapX: 72 },
    entities: [
      { id: 'customer', label: 'customer', attributes: [{ name: 'id', type: 'bigint', key: 'pk' }] },
      { id: 'order', label: 'order', attributes: [{ name: 'id', type: 'bigint', key: 'pk' }, { name: 'customer_id', type: 'bigint', key: 'fk' }] },
    ],
    relationships: [{ from: 'order', to: 'customer', label: 'placed by', fromCardinality: 'many', toCardinality: 'one' }],
  });
  assert.equal(erd.fig.relationships[0].cardinality, '*..1');
  assert.equal(produce(erd.fig, { style: 'ml-paper-pastel', medium: 'web.interactive' }).status, 'pass');
  assert.throws(() => importArchify({ schema_version: 1, diagram_type: 'explainer' }), /explainer pages are not supported/);
  assert.throws(() => importArchify({ nodes: [] }), /not an Archify file/);
});

test('diff: elements align by id across versions; the Changes view marks every change in place', async () => {
  const d = await import('../lib/diff.mjs');
  const { buildDiffHtml } = await import('../exporters/html-diff.mjs');
  const base = JSON.parse(readFileSync(path.join(here, '..', '..', 'assets', 'examples', 'v2', 'architecture.fig.json'), 'utf8'));
  const head = structuredClone(base);
  head.components = head.components.filter((c) => c.id !== 'redis');
  head.components.splice(head.components.findIndex((c) => c.id === 'pay'), 0, { id: 'fraud', label: 'Fraud gate', role: 'security' });
  head.components.find((c) => c.id === 'auth').label = 'Identity';
  for (const b of head.boundaries) {
    if (b.id === 'data') b.members = b.members.filter((m) => m !== 'redis' && m !== 'bus');
    if (b.id === 'svc') b.members.push('fraud', 'bus');
  }
  head.connections = head.connections.filter((c) => !(c.from === 'cart' && c.to === 'redis') && !(c.from === 'api' && c.to === 'pay'));
  head.connections.push({ from: 'api', to: 'fraud', label: 'score' }, { from: 'fraud', to: 'pay', label: 'allow' });
  head.connections.find((c) => c.from === 'pay' && c.to === 'pg').label = 'SQL + outbox';

  const rep = d.compareFigures(base, head);
  const status = (id) => rep.changes.elements.find((c) => c.id === id)?.status;
  assert.equal(status('fraud'), 'added');
  assert.equal(status('redis'), 'removed');
  assert.equal(status('auth'), 'changed', 'a renamed box is changed, not removed + added');
  assert.equal(status('bus'), 'moved');
  assert.deepEqual(rep.changes.elements.find((c) => c.id === 'bus').group, { before: 'data', after: 'svc' });
  assert.deepEqual(rep.summary.edges, { removed: 2, changed: 1, added: 2 });
  assert.deepEqual(rep.changes.groups, [], 'membership explained by member changes is not reported twice');
  assert.equal(d.compareFigures(base, structuredClone(base)).identical, true);
  const reordered = structuredClone(base); reordered.components.reverse();
  assert.ok(d.compareFigures(base, reordered).summary.meta.includes('order'), 'declaration order drives layout');

  const union = produce(d.quietFigure(d.unionFigure(base, head)), { style: 'editorial-hairline', medium: 'web.interactive', cjk: false });
  assert.equal(union.status, 'pass', 'the merged figure passes every gate');
  assert.ok(union.fig.nodes.some((n) => n.id === 'redis') && union.fig.nodes.some((n) => n.id === 'fraud'));
  assert.ok(!union.fig.nodes.some((n) => n.focal), 'the style accent is switched off in the Changes view');
  const m = d.markDeltaSvg(union.rendered.svg, { fig: union.fig, scene: union.result.scene, report: rep });
  assert.deepEqual(m.marked, { elements: 4, edges: 5, groups: 0 });
  assert.match(m.svg, /<g data-delta="removed" id="node-redis"[^>]*opacity="0.38"/, 'removed boxes stay, ghosted, where they were');
  assert.match(m.svg, /<g data-delta="added" id="node-fraud"/);
  assert.equal((m.svg.match(/class="fig-delta-badge"/g) ?? []).length, 9);
  for (const glyph of ['+', '−', '~', '→']) assert.ok(m.svg.includes(`>${glyph}</text>`), `glyph ${glyph} carries the status without colour`);

  const before = produce(base, { style: 'editorial-hairline', medium: 'web.interactive', cjk: false });
  const after = produce(head, { style: 'editorial-hairline', medium: 'web.interactive', cjk: false });
  const rows = d.describeChanges(rep).map((r) => ({ ...r, target: m.targets[`${r.type}:${r.id}`] ?? null }));
  assert.ok(rows.some((r) => r.text === 'Auth renamed to Identity'));
  const html = buildDiffHtml({ title: head.title, baseName: 'a.fig.json', headName: 'b.fig.json', before: before.rendered.svg, delta: m.svg, after: after.rendered.svg, rows, summary: rep.summary });
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((x) => x[1]);
  assert.equal(new Set(ids).size, ids.length, 'three SVGs on one page share no ids');
  assert.ok(ids.includes('b-node-redis') && !ids.includes('a-node-redis') && ids.includes('d-node-redis'));
  assert.ok(!/https?:\/\//.test(html.replace(/xmlns(:\w+)?="[^"]+"/g, '')), 'no external requests');
});

test('diff: trees and nested figures are never reported as identical when they differ', async () => {
  const d = await import('../lib/diff.mjs');
  const mm = JSON.parse(readFileSync(path.join(here, '..', '..', 'assets', 'examples', 'v2', 'mindmap.fig.json'), 'utf8'));
  const cut = structuredClone(mm); cut.root.children.pop();
  const r = d.compareFigures(mm, cut);
  assert.deepEqual(r.changes.elements.map((c) => [c.id, c.status]), [['gtm', 'removed'], ['/Launch/Go to market/Blog post', 'removed'], ['/Launch/Go to market/Webinar', 'removed']]);
  const u = produce(d.quietFigure(d.unionFigure(mm, cut)), { style: 'console-dark', medium: 'web.interactive', cjk: false });
  assert.equal(u.status, 'pass');
  assert.deepEqual(d.markDeltaSvg(u.rendered.svg, { fig: u.fig, scene: u.result.scene, report: r }).marked.elements, 3, 'label-path keys find generated ids');
  const mp = JSON.parse(readFileSync(path.join(here, '..', '..', 'assets', 'examples', 'v2', 'multipanel.fig.json'), 'utf8'));
  const mp2 = structuredClone(mp); mp2.panels[1].figure.nodes[2].label = 'Cited answer';
  const r2 = d.compareFigures(mp, mp2);
  assert.equal(r2.identical, false);
  // Panels are compared one by one: the change is named inside its panel and drawn there.
  assert.deepEqual(r2.summary.meta, []);
  assert.deepEqual(r2.changes.elements.map((c) => [c.id, c.status, c.panelLabel]), [['b_ans', 'changed', 'Inference']]);
  const mp3 = structuredClone(mp); mp3.panels.splice(0, 1); mp3.panels[0].figure.edges.pop();
  const r3 = d.compareFigures(mp, mp3);
  assert.ok(r3.changes.groups.some((c) => c.id === 'a' && c.status === 'removed'), 'a removed panel is reported as a panel');
  assert.ok(r3.changes.edges.some((c) => c.status === 'removed' && c.from === 'b_m2'), 'panels after a removed one keep their identity');
  const um = produce(d.quietFigure(d.unionFigure(mp, mp3)), { style: 'editorial-hairline', medium: 'web.interactive', cjk: false });
  assert.equal(um.status, 'pass');
  const mk = d.markDeltaSvg(um.rendered.svg, { fig: um.fig, scene: um.result.scene, report: r3 });
  assert.equal(mk.marked.groups, 1, 'the removed panel frame is marked');
  assert.equal(mk.marked.elements, r3.changes.elements.length);
});

test('references/families: every full example on the kind pages passes, and documents only what is drawn', async () => {
  const { readdirSync } = await import('node:fs');
  const { normalizeAnyFig } = await import('../families/registry.mjs');
  const dir = path.join(here, '..', '..', 'references', 'families');
  const pages = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md');
  const kinds = new Set();
  for (const page of pages) {
    const blocks = [...readFileSync(path.join(dir, page), 'utf8').matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
    const figs = blocks.flatMap((b) => { try { const j = JSON.parse(b); return j.schema === 2 ? [j] : []; } catch { return []; } });
    assert.ok(figs.length, `${page} has a complete example`);
    for (const fig of figs) {
      kinds.add(fig.kind);
      const p = produce(fig, { style: 'editorial-hairline', medium: 'web.interactive' });
      assert.equal(p.status, 'pass', `${page}: ${codes(p).join(', ')}`);
    }
  }
  assert.deepEqual([...kinds].sort(), DIAGRAM_KINDS.filter((k) => !['pipeline', 'layers', 'cycle', 'compare'].includes(k)).sort());

  // Quadrant scores written as 0..1 fractions land where 0..100 scores would.
  const q = normalizeAnyFig({ schema: 2, kind: 'quadrant', items: [{ id: 'a', label: 'A', effort: 0.3, impact: 0.8 }, { id: 'b', label: 'B', effort: 70, impact: 20 }] }).fig;
  assert.deepEqual(q.items.map((i) => [i.xScore, i.yScore]), [[4, 4], [70, 20]], 'a figure mixing scales keeps 0..100');
  const qf = normalizeAnyFig({ schema: 2, kind: 'quadrant', items: [{ id: 'a', label: 'A', effort: 0.3, impact: 0.8 }, { id: 'b', label: 'B', effort: 0.7, impact: 'low' }] }).fig;
  assert.deepEqual(qf.items.map((i) => [i.xScore, i.yScore]), [[30, 80], [70, 25]]);
  // ER domains whose names have no ASCII letters stay separate groups.
  const erd = normalizeAnyFig({ schema: 2, kind: 'erd', tables: [
    { id: 'u', domain: '账户', columns: [{ name: 'id', pk: true }] },
    { id: 'o', domain: '交易', columns: [{ name: 'id', pk: true }] },
    { id: 'p', domain: 'catalog', columns: [{ name: 'id', pk: true }] },
  ] }).fig;
  assert.deepEqual(erd.groups.map((g) => [g.id, g.label]), [['domain_1', '账户'], ['domain_2', '交易'], ['domain_catalog', 'catalog']]);
  // A C4 stereotype is drawn once.
  const c4 = produce({ schema: 2, kind: 'c4', systems: [{ id: 's', label: 'Shop', containers: [{ id: 'web', label: 'Web', technology: 'React' }] }] }, { style: 'editorial-hairline', medium: 'web.interactive', cjk: false });
  assert.equal((c4.rendered.svg.match(/\[Container \(React\)\]/g) ?? []).length, 1);
});

test('fit: schema 2 figures re-solve for fixed-size media instead of keeping their screen layout', () => {
  const kinds = v2Kinds();
  const run = (medium) => Object.fromEntries(kinds.map((k) => {
    const fig = JSON.parse(readFileSync(path.join(here, '..', '..', 'assets', 'examples', 'v2', `${k}.fig.json`), 'utf8'));
    return [k, produce(fig, { style: 'editorial-hairline', medium, cjk: false }).status];
  }));
  const failing = (r) => Object.entries(r).filter(([, s]) => s !== 'pass').map(([k]) => k).sort();
  // Columns and documents: every kind fits.
  for (const medium of ['doc.inline', 'paper.nature.single']) assert.deepEqual(failing(run(medium)), [], medium);
  // Portrait social card (30 px floor): known capacity limits only.
  assert.deepEqual(failing(run('social.xhs')), ['architecture', 'sequence', 'workflow']);
  // 16:9 slide (18 pt floor, 400 pt tall): the kinds that turn, wrap, pack or compress fit.
  const slide = run('slide.16x9');
  for (const k of ['c4', 'dataflow', 'mindmap', 'multipanel', 'quadrant', 'tree', 'waterfall']) assert.equal(slide[k], 'pass', `slide.16x9 ${k}`);
});
