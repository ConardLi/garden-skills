// Screen-track behaviour: trunks, accent, legend, intents, ledger, time axis.
// Run with: node --test scripts/test/screen.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { produce } from '../lib/engine.mjs';
import { detectSharedBuses } from '../layout/bus-router.mjs';
import { loadStyle, loadMedium, ASSETS_DIR } from '../lib/store.mjs';
import { makeTheme } from '../lib/style.mjs';
import { deltaE } from '../lib/color.mjs';
import { legendEntries } from '../lib/legend.mjs';
import { mapRoleToKind } from '../core/schema.mjs';
import { axisPieces } from '../families/timeline-waterfall.mjs';
import { requirementsLedger } from '../core/requirements.mjs';
import { roleClassOf } from '../core/roles.mjs';

const ORDER = {
  schema: 2, kind: 'architecture', title: 'Order', lang: 'zh', flow: 'right',
  boundaries: [{ id: 'vpc', type: 'vpc', label: '生产 VPC', members: ['gw', 'order', 'stock', 'pay', 'db', 'idem'] }],
  components: [
    { id: 'app', label: 'App', role: 'client' }, { id: 'gw', label: 'API 网关', role: 'gateway' },
    { id: 'order', label: '订单服务', role: 'service', focal: true }, { id: 'stock', label: '库存服务', role: 'service' },
    { id: 'pay', label: '支付服务', role: 'service' }, { id: 'db', label: '订单库', role: 'database' },
    { id: 'idem', label: '幂等键', role: 'cache' }, { id: 'psp', label: '第三方支付', role: 'external' },
  ],
  connections: [
    { from: 'app', to: 'gw', label: 'HTTPS' }, { from: 'gw', to: 'order', label: '下单' },
    { from: 'order', to: 'stock', label: '扣库存' }, { from: 'order', to: 'pay', label: '支付' },
    { from: 'order', to: 'db', label: '写订单' }, { from: 'order', to: 'idem', label: '幂等键' },
    { from: 'pay', to: 'psp', label: '渠道支付' },
  ],
  mainPath: ['app', 'gw', 'order', 'pay', 'psp'],
};

test('on screen a trunk only joins edges that say the same thing', () => {
  const nodes = new Map([['a', { x: 0, y: 0, w: 10, h: 10 }], ...['b', 'c', 'd', 'e'].map((id, i) => [id, { x: 100, y: i * 40, w: 10, h: 10 }])]);
  const edges = [
    { id: 'e1', from: 'a', to: 'b', kind: 'flow', label: 'x' }, { id: 'e2', from: 'a', to: 'c', kind: 'flow', label: 'y' },
    { id: 'e3', from: 'a', to: 'd', kind: 'flow' }, { id: 'e4', from: 'a', to: 'e', kind: 'flow' },
  ];
  const print = detectSharedBuses(edges, nodes, {});
  assert.equal(new Set(['e1', 'e2', 'e3', 'e4'].map((id) => print.get(id))).size, 1, 'publication media keep one trunk per fan-out');
  const screen = detectSharedBuses(edges, nodes, { labelAware: true });
  assert.equal(screen.size, 0, 'two labels and two plain edges: no group of three that says one thing');
  const same = detectSharedBuses(edges.map((e) => ({ ...e, label: 'sync' })), nodes, { labelAware: true });
  assert.equal(same.size, 4, 'four edges with one label share a trunk');
});

test('the main line runs straight through a boundary on screen', () => {
  const p = produce(ORDER, { medium: 'web.interactive', style: 'product-light' });
  assert.equal(p.status, 'pass');
  const at = (id) => p.result.scene.nodes.find((n) => n.id === id);
  const mid = (n) => n.y + n.h / 2;
  for (const [a, b] of [['app', 'gw'], ['pay', 'psp']]) assert.ok(Math.abs(mid(at(a)) - mid(at(b))) < 1, `${a} and ${b} sit on one line`);
});

// Mono-stroke styles mark focus by weight, not hue; ml-paper-pastel keeps its
// orange focus on the publication track, where the decision diamond's shape
// tells it apart.
test('the accent stays apart from every node colour in screen styles', () => {
  const medium = loadMedium('web.interactive');
  for (const id of medium.styles.filter((s) => s !== 'ml-paper-pastel')) {
    const theme = makeTheme(loadStyle(id), medium, { labelSize: 13, density: 'normal' });
    const c = theme.colors;
    const strokes = [...Object.entries(c.roles).filter(([k]) => !['external', 'operator'].includes(k)), ...Object.entries(c.classes ?? {})].map(([k, v]) => [k, v.stroke]);
    if (new Set(strokes.map(([, s]) => s)).size === 1) continue;
    const accent = c.accent ?? c.focal.stroke;
    for (const [k, s] of strokes) assert.ok(deltaE(accent, s) >= 12, `${id}: accent ${accent} is too close to ${k} ${s} (ΔE ${deltaE(accent, s).toFixed(1)})`);
  }
});

test('the legend lists only what the figure uses, drawn as the figure draws it', () => {
  const p = produce(ORDER, { medium: 'web.interactive', style: 'product-light' });
  const scene = p.result.scene;
  const entries = legendEntries(scene, p.result.theme, p.fig, 'zh');
  const kinds = new Set(scene.edges.map((e) => e.kind));
  for (const e of entries.filter((x) => x.type === 'edge' && x.kind !== 'main')) assert.ok(kinds.has(e.kind), `legend line ${e.kind} is drawn`);
  for (const e of entries) assert.ok(e.count > 0, `${e.label} counts something`);
  const svg = p.rendered.svg;
  const plain = entries.find((x) => x.type === 'edge' && x.kind === 'flow');
  assert.ok(plain && svg.includes(plain.color), 'the plain-line swatch has the colour of the plain lines');
});

test('gateways draw as control boxes; semantics 1 keeps the old diamond', () => {
  assert.equal(mapRoleToKind('gateway'), 'control');
  assert.equal(mapRoleToKind('gateway', 'module', { legacy: true }), 'decision');
  const legacy = produce({ ...ORDER, semantics: 1 }, { medium: 'web.interactive', style: 'product-light' });
  assert.equal(legacy.result.scene.nodes.find((n) => n.id === 'gw').shape, 'diamond');
});

test('assumed elements and groups are marked and listed', () => {
  const raw = structuredClone(ORDER);
  raw.boundaries[0].assumed = true;
  raw.components.find((c) => c.id === 'idem').assumed = true;
  const p = produce(raw, { medium: 'web.interactive', style: 'product-light' });
  assert.match(p.rendered.svg, /class="fig-group"[^>]*data-assumed="true"/);
  assert.match(p.rendered.svg, /class="fig-node"[^>]*data-assumed="true"/);
  const entry = legendEntries(p.result.scene, p.result.theme, p.fig, 'zh').find((e) => e.mark === '?');
  assert.equal(entry?.count, 2);
});

test('"near" puts a box beside the boundary that holds its partner', () => {
  const raw = structuredClone(ORDER);
  raw.components.find((c) => c.id === 'psp').near = 'pay';
  const p = produce(raw, { medium: 'web.interactive', style: 'product-light' });
  const at = (id) => p.result.scene.nodes.find((n) => n.id === id);
  const vpc = p.result.scene.groups.find((g) => g.id === 'vpc');
  const psp = at('psp');
  assert.ok(psp.x < vpc.x + vpc.w && psp.x + psp.w > vpc.x, 'psp shares the boundary\'s column');
  assert.ok(!p.diagnostics.some((d) => d.code === 'struct/unknown-near'));
  raw.components.find((c) => c.id === 'psp').near = 'nowhere';
  assert.ok(produce(raw, { medium: 'web.interactive', style: 'product-light' }).diagnostics.some((d) => d.code === 'struct/unknown-near'));
});

test('the requirements ledger names what fell off the figure', () => {
  const raw = { ...ORDER, requirements: [{ need: '幂等键', by: ['idem'] }, { need: '回调', by: ['callback'] }, '灰度', { need: '审计', dropped: '另一张图' }, { need: '下单', by: ['gw->order'] }] };
  const { ledger, diagnostics } = requirementsLedger(raw);
  assert.deepEqual(ledger.map((r) => r.status), ['shown', 'missing', 'missing', 'dropped', 'shown']);
  assert.equal(diagnostics.filter((d) => d.code === 'struct/dropped-requirement').length, 2);
  assert.ok(diagnostics.find((d) => d.code === 'struct/dropped-requirement').fixes.some((f) => f.op === 'layout-intent'), 'the repair offers a layout intent before cutting');
  assert.equal(diagnostics.find((d) => d.code === 'struct/requirement-dropped').severity, 'info');
});

test('the time axis cuts long quiet stretches and never hides an event', () => {
  const t = (m) => Date.parse(`2026-01-01T14:${String(m).padStart(2, '0')}:00Z`);
  const ev = [t(0), t(2), t(4), t(6), t(8), t(58)];
  const { cuts, pieces } = axisPieces(ev, 'auto');
  assert.equal(cuts.length, 1);
  assert.ok(cuts[0].t0 > t(8) && cuts[0].t1 < t(58), 'the cut sits inside the quiet stretch');
  for (const e of ev) assert.ok(!cuts.some((c) => e > c.t0 && e < c.t1), 'no event falls in a cut');
  assert.ok(pieces.some((p) => p.cut));
  assert.equal(axisPieces(ev, 'none').cuts.length, 0);
  assert.equal(axisPieces([t(0), t(5), t(10), t(15)], 'auto').cuts.length, 0, 'even spacing: nothing to cut');
});

test('timeline events are cards in class-coloured styles and keep their shapes elsewhere', () => {
  const raw = JSON.parse(readFileSync(path.join(ASSETS_DIR, 'examples', 'v2', 'timeline.fig.json'), 'utf8'));
  const screen = produce(raw, { medium: 'web.interactive', style: 'product-light' });
  assert.ok(screen.result.scene.nodes.every((n) => n.shape === 'rect'));
  const paper = produce(raw, { medium: 'paper.nature.double', style: 'ml-paper-pastel', cjk: false });
  assert.ok(paper.result.scene.nodes.some((n) => n.shape !== 'rect'), 'a second cue where colours are few');
  assert.equal(paper.status, 'pass');
});

test('event and state colours follow meaning', () => {
  assert.equal(roleClassOf({ eventKind: 'incident' }), 'incident');
  assert.equal(roleClassOf({ eventKind: 'recovery' }), 'recovery');
  assert.equal(roleClassOf({ stateCategory: 'failure' }), 'st-failure');
});

test('a figure too big to read whole on screen gets a first-screen warning, print does not', () => {
  const n = 26;
  const raw = {
    schema: 2, kind: 'architecture', title: 'Chain', lang: 'en', flow: 'right',
    components: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, label: `Service number ${i}` })),
    connections: Array.from({ length: n - 1 }, (_, i) => ({ from: `s${i}`, to: `s${i + 1}` })),
  };
  const p = produce(raw, { medium: 'web.interactive', style: 'product-light' });
  assert.ok(p.diagnostics.some((d) => d.code === 'screen/first-screen-legibility' && d.severity === 'warn'));
});

// ---------- P0 follow-ups: wrap, side, trunks, frames, channels, exports ----------
const chain = (n, extra = {}) => ({
  schema: 2, kind: 'architecture', title: 'Chain', lang: 'en', flow: 'right',
  boundaries: [
    { id: 'a', label: 'Ingest', members: Array.from({ length: Math.ceil(n / 2) }, (_, i) => `s${i}`) },
    { id: 'b', label: 'Serve', members: Array.from({ length: n - Math.ceil(n / 2) }, (_, i) => `s${i + Math.ceil(n / 2)}`) },
  ],
  components: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, label: `Step ${i}` })),
  connections: Array.from({ length: n - 1 }, (_, i) => ({ from: `s${i}`, to: `s${i + 1}` })),
  ...extra,
});

test('"layout": { "wrap": 2 } folds a long architecture chain on screen, and print ignores it', () => {
  const flat = produce(chain(14), { medium: 'web.interactive', style: 'product-light', only: { flow: 'right' } });
  const wrapped = produce(chain(14, { layout: { wrap: 2 } }), { medium: 'web.interactive', style: 'product-light' });
  assert.equal(flat.result.scene.bands, 1);
  assert.equal(wrapped.result.scene.bands, 2);
  const ratio = (p) => p.result.scene.width / p.result.scene.height;
  assert.ok(ratio(wrapped) < ratio(flat) / 1.6, `${ratio(wrapped)} vs ${ratio(flat)}`);
  assert.equal(wrapped.status, 'pass');
  const paper = (raw) => produce(raw, { medium: 'paper.nature.double', style: 'journal-plain', cjk: false }).rendered.svg;
  assert.equal(paper(chain(14, { layout: { wrap: 2 } })), paper(chain(14)), 'print layout is untouched');
});

test('a long strip on screen is folded without being asked, when that reads better', () => {
  const raw = JSON.parse(readFileSync(path.join(ASSETS_DIR, '..', 'evals', 'files', 'arch', 'algo-platform.fig.json'), 'utf8'));
  const p = produce(raw, { medium: 'web.interactive', style: 'product-light', cjk: true });
  const r = p.result.scene.width / p.result.scene.height;
  assert.ok(r < 2.6, `aspect ${r.toFixed(2)} (was about 6 : 1 unfolded)`);
  assert.ok((p.result.variant.wrap ?? 1) > 1 || p.result.variant.turned);
  assert.equal(p.status, 'pass');
});

test('"side" puts a box at that side of the box it talks to, on screen only', () => {
  const at = (side, medium = 'web.interactive') => {
    const raw = structuredClone(ORDER);
    if (side) raw.components.find((c) => c.id === 'psp').side = side;
    const p = produce(raw, { medium, style: medium === 'web.interactive' ? 'product-light' : 'journal-plain', cjk: medium === 'web.interactive' });
    const n = p.result.scene.nodes.find((x) => x.id === 'psp'), v = p.result.scene.groups.find((g) => g.id === 'vpc');
    return { n, v, p };
  };
  { const { n, v } = at('left'); assert.ok(n.x + n.w <= v.x, 'left of the boundary'); }
  { const { n, v } = at('right'); assert.ok(n.x >= v.x + v.w, 'right of the boundary'); }
  { const { n, v } = at('above'); assert.ok(n.y + n.h <= v.y, 'above the boundary'); }
  { const { n, v } = at('below'); assert.ok(n.y >= v.y + v.h, 'below the boundary'); }
  assert.ok(at('sideways').p.diagnostics.some((d) => d.code === 'struct/unknown-side'));
  assert.equal(at('left', 'paper.nature.double').p.rendered.svg, at(null, 'paper.nature.double').p.rendered.svg, 'print ignores it');
});

test('on screen no trunk joins lines that say different things, in any family', () => {
  const life = {
    schema: 2, kind: 'lifecycle', title: 'Ticket', lang: 'en',
    states: [{ id: 'open', category: 'start' }, { id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }, { id: 'd', label: 'D', category: 'success' }],
    transitions: [{ from: 'open', to: 'a', label: 'assign' }, { from: 'open', to: 'b', label: 'escalate' }, { from: 'open', to: 'c', label: 'close' }, { from: 'a', to: 'd' }, { from: 'b', to: 'd' }, { from: 'c', to: 'd' }],
  };
  for (const raw of [ORDER, life]) {
    const p = produce(raw, { medium: 'web.interactive', style: 'product-light' });
    const fig = new Map((p.fig.edges ?? []).map((e) => [e.id, e]));
    const byBus = new Map();
    for (const e of p.result.scene.edges) if (e.bus) (byBus.get(e.bus) ?? byBus.set(e.bus, new Set()).get(e.bus)).add(String(fig.get(e.id)?.label ?? ''));
    for (const [bus, labels] of byBus) assert.ok(labels.size <= 1, `${raw.kind}: trunk ${bus} carries ${[...labels].join(' / ')}`);
  }
});

test('the crossing budget is tighter on screen than on a page', () => {
  const raw = JSON.parse(readFileSync(path.join(ASSETS_DIR, '..', 'evals', 'files', 'arch', 'algo-platform.fig.json'), 'utf8'));
  const p = produce(raw, { medium: 'web.interactive', style: 'product-light', cjk: true });
  const d = p.diagnostics.find((x) => x.code === 'geom/crossings');
  const edges = p.result.scene.edges.length;
  assert.ok(d, 'this figure crosses more than the screen budget');
  assert.equal(JSON.stringify(d).match(/"budget":(\d+)/)?.[1], String(Math.floor(edges / 6)));
});

test('a hairline group gets a closed frame on screen when its members could be misread', () => {
  const raw = { schema: 1, title: 'QA', pattern: 'pipeline', flow: 'right',
    nodes: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, label: id.toUpperCase() })),
    edges: [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e']].map(([from, to]) => ({ from, to })),
    groups: [{ id: 'g', label: 'Middle', members: ['b', 'c'] }] };
  const screen = produce(raw, { medium: 'web.interactive', style: 'editorial-hairline' });
  assert.equal(screen.result.scene.groups[0].closed, true);
  const print = produce(raw, { medium: 'slide.16x9', style: 'editorial-hairline', cjk: false });
  assert.ok(!print.result.scene.groups[0].closed, 'slides keep the style\'s rule');
});

test('dataflow channels get their own colours and legend rows', () => {
  const raw = {
    schema: 2, kind: 'dataflow', title: 'Events', lang: 'en',
    nodes: [{ id: 'src', label: 'App', type: 'source' }, { id: 'k', label: 'Kafka', type: 'queue' }, { id: 'f', label: 'Flink', type: 'process' }, { id: 's', label: 'Spark', type: 'process' }, { id: 'bi', label: 'BI', type: 'sink' }],
    flows: [{ from: 'src', to: 'k' }, { from: 'k', to: 'f', channel: 'realtime' }, { from: 'f', to: 'bi', channel: 'realtime' }, { from: 'k', to: 's', channel: 'offline' }, { from: 's', to: 'bi', channel: 'offline' }],
  };
  const p = produce(raw, { medium: 'web.interactive', style: 'product-light' });
  const col = (ch) => new Set(p.result.scene.edges.filter((e) => e.channel === ch).map((e) => e.channelColor));
  assert.equal(col('realtime').size, 1);
  assert.equal(col('offline').size, 1);
  assert.notEqual([...col('realtime')][0], [...col('offline')][0]);
  const rows = p.result.scene.legend.items.filter((it) => it.kind === 'channel').map((it) => it.label).sort();
  assert.deepEqual(rows, ['offline', 'realtime']);
});

test('return lines with the same words into one step share a trunk on screen', () => {
  const raw = {
    schema: 2, kind: 'workflow', title: 'Claim', lang: 'en',
    lanes: [{ id: 'emp', label: 'Employee' }, { id: 'mgr', label: 'Manager' }, { id: 'fin', label: 'Finance' }],
    nodes: [{ id: 'submit', lane: 'emp', label: 'Submit' }, { id: 'fix', lane: 'emp', label: 'Amend' }, { id: 'm', lane: 'mgr', label: 'Approve?', type: 'decision' },
      { id: 'f', lane: 'fin', label: 'Check?', type: 'decision' }, { id: 'pay', lane: 'fin', label: 'Pay', type: 'end' }],
    edges: [{ from: 'submit', to: 'm' }, { from: 'm', to: 'f', label: 'yes' }, { from: 'f', to: 'pay', label: 'yes' },
      { from: 'm', to: 'fix', label: 'rejected', kind: 'feedback' }, { from: 'f', to: 'fix', label: 'rejected', kind: 'feedback' }, { from: 'fix', to: 'submit', label: 'resubmit', kind: 'feedback' }],
  };
  const p = produce(raw, { medium: 'web.interactive', style: 'product-light' });
  const loops = p.result.scene.edges.filter((x) => String(x.bus ?? '').startsWith('loop:'));
  assert.equal(loops.length, 2, 'both "rejected" lines, not the resubmit line');
  assert.ok(loops.every((e) => e.to === 'fix' && e.bus === loops[0].bus));
  const paper = produce(raw, { medium: 'paper.nature.double', style: 'journal-plain', cjk: false });
  assert.ok(!paper.result.scene.edges.some((x) => String(x.bus ?? '').startsWith('loop:')), 'screen only');
});

test('the legend travels into PPTX, draw.io and Excalidraw', async () => {
  const { exportDrawio } = await import('../lib/export-drawio.mjs');
  const { exportExcalidraw } = await import('../lib/export-excalidraw.mjs');
  const { exportPptx } = await import('../lib/export-pptx.mjs');
  const p = produce(ORDER, { medium: 'web.interactive', style: 'product-light' });
  const n = p.result.scene.legend.items.length;
  assert.ok(n >= 2);
  assert.ok((exportDrawio(p).xml.match(/id="fs-legend-\d+-label"/g) ?? []).length === n);
  assert.equal(exportExcalidraw(p).json.elements.filter((e) => /^fs-legend-\d+-label$/.test(e.id)).length, n);
  assert.ok(exportPptx(p).report.shapes > 0);
});

// ---------- P1/P2 follow-ups: lane channels, start dot, ownership, overview, candidates, receipt ----------
const claimFig = (feedback = true) => ({
  schema: 2, kind: 'workflow', title: 'Claim', lang: 'en',
  lanes: [{ id: 'emp', label: 'Employee' }, { id: 'mgr', label: 'Manager' }, { id: 'fin', label: 'Finance' }],
  nodes: [{ id: 'submit', lane: 'emp', label: 'Submit' }, { id: 'fix', lane: 'emp', label: 'Amend' }, { id: 'm', lane: 'mgr', label: 'Approve?', type: 'decision' },
    { id: 'f', lane: 'fin', label: 'Check?', type: 'decision' }, { id: 'pay', lane: 'fin', label: 'Pay', type: 'end' }],
  edges: [{ from: 'submit', to: 'm' }, { from: 'm', to: 'f', label: 'yes' }, { from: 'f', to: 'pay', label: 'yes' },
    ...(feedback ? [{ from: 'm', to: 'fix', label: 'rejected', kind: 'feedback' }, { from: 'f', to: 'fix', label: 'rejected', kind: 'feedback' }] : [{ from: 'm', to: 'fix', label: 'rejected' }]),
    { from: 'fix', to: 'submit', label: 'resubmit', kind: 'feedback' }],
});

test('on screen the gap between two lanes widens for each return line that crosses it', () => {
  const gaps = (raw) => {
    const p = produce(raw, { medium: 'web.interactive', style: 'product-light', only: { flow: 'right' } });
    const lanes = p.result.scene.groups.filter((g) => g.boundaryType === 'lane').sort((a, b) => a.y - b.y);
    return lanes.slice(1).map((l, i) => l.y - (lanes[i].y + lanes[i].h));
  };
  const [a0, a1] = gaps(claimFig(true));
  const [b0, b1] = gaps(claimFig(false));
  assert.ok(a0 > b0 && a1 > b1, `return lines cross both gaps: ${a0},${a1} vs ${b0},${b1}`);
  assert.ok(a0 > a1, 'two return lines cross the first gap, one the second');
});

const ORDER_STATES = {
  schema: 2, kind: 'lifecycle', title: 'Order', lang: 'en',
  states: [{ id: 's', label: 'New', type: 'start' }, { id: 'p', label: 'Paid' }, { id: 'd', label: 'Done', type: 'success' }],
  transitions: [['s', 'p', 'pay'], ['p', 'd', 'ship']],
};

test('a state machine gets a UML start dot on screen only, kept out of the legend', () => {
  const screen = produce(ORDER_STATES, { medium: 'web.interactive', style: 'product-light' });
  const dot = screen.result.scene.nodes.find((n) => n.id === '__initial');
  assert.ok(dot, 'start dot on screen');
  assert.equal(dot.shape, 'circle');
  assert.equal(dot.label, null);
  assert.ok(screen.result.scene.edges.some((e) => e.pseudo && e.from === '__initial' && e.to === 's'));
  const rows = legendEntries(screen.result.scene, screen.result.theme, screen.fig, 'en');
  assert.ok(rows.length > 0);
  assert.ok(!rows.some((e) => /initial/i.test(JSON.stringify(e))), 'not a legend row');
  assert.equal(screen.status, 'pass');
  const paper = produce(ORDER_STATES, { medium: 'paper.nature.double', style: 'journal-plain', cjk: false });
  assert.ok(!paper.result.scene.nodes.some((n) => n.id === '__initial'), 'print has no start dot');
});

test('a label as near to another line as to its own is flagged, unless both lines share a trunk and words', async () => {
  const { measureGeometry } = await import('../lib/check.mjs');
  const p = produce({ schema: 2, kind: 'architecture', title: 'T', lang: 'en', components: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], connections: [{ from: 'a', to: 'b', label: 'calls' }] }, { medium: 'web.interactive', style: 'product-light' });
  const scene = structuredClone(p.result.scene);
  const e = scene.edges.find((x) => x.labelBox);
  const r = e.labelBox.rect;
  assert.deepEqual(measureGeometry(scene, p.result.theme).labelOwnership, []);
  const beside = { ...e, id: 'x', from: 'b', to: 'a', label: null, rawLabel: null, labelBox: null, bus: null, poly: [[r.x - 20, r.y - 5], [r.x + r.w + 20, r.y - 5]] };
  const flagged = measureGeometry({ ...scene, edges: [...scene.edges, beside] }, p.result.theme).labelOwnership;
  assert.equal(flagged.length, 1);
  assert.equal(flagged[0].foreignEdge, 'x');
  const trunk = { ...beside, bus: 'in:b', label: e.label, rawLabel: e.rawLabel };
  assert.deepEqual(measureGeometry({ ...scene, edges: [...scene.edges.map((x) => (x.id === e.id ? { ...x, bus: 'in:b' } : x)), trunk] }, p.result.theme).labelOwnership, [], 'same trunk, same words');
});

const bigArch = (per = 8) => {
  const zones = ['edge', 'svc', 'data', 'ops'];
  const components = [{ id: 'user', label: 'User', role: 'user' }];
  const connections = [];
  zones.forEach((z) => { for (let i = 0; i < per; i++) { components.push({ id: `${z}${i}`, label: `${z} ${i}`, role: z === 'data' ? 'database' : 'service' }); if (i) connections.push([`${z}${i - 1}`, `${z}${i}`]); } });
  for (let i = 0; i < 3; i++) connections.push({ from: `edge${i}`, to: `svc${i}`, label: 'call' });
  connections.push({ from: 'svc0', to: 'data0', label: 'SQL' }, { from: 'svc1', to: 'data1', label: 'cache' }, ['data0', 'ops0'], ['user', 'edge0']);
  return {
    schema: 2, kind: 'architecture', title: 'Big', lang: 'en',
    boundaries: zones.map((z) => ({ id: z, label: z.toUpperCase(), members: components.filter((c) => c.id.startsWith(z)).map((c) => c.id) })),
    components, connections, mainPath: ['user', 'edge0', 'svc0', 'data0'],
  };
};

test('a big architecture gets a grouped overview on screen, made only from the figure', async () => {
  const { overviewOf, OVERVIEW_ID } = await import('../lib/overview.mjs');
  const p = produce(bigArch(), { medium: 'web.interactive', style: 'product-light' });
  const ov = p.subruns?.[OVERVIEW_ID];
  assert.ok(ov?.overview, 'overview built');
  assert.deepEqual(Object.keys(ov.expand).sort(), ['ov_data', 'ov_edge', 'ov_ops', 'ov_svc']);
  assert.deepEqual(ov.expand.ov_svc.members, Array.from({ length: 8 }, (_, i) => `svc${i}`));
  const boxes = new Map(ov.scene.nodes.map((n) => [n.id, n]));
  assert.equal(boxes.get('ov_svc').rawNote, '8 components');
  assert.ok(boxes.has('user'), 'a component outside every boundary stays');
  const said = new Map(ov.scene.edges.map((e) => [`${e.from}>${e.to}`, String(e.rawLabel ?? e.label ?? '')]));
  assert.match(said.get('ov_edge>ov_svc'), /call ×3/);
  assert.match(said.get('ov_svc>ov_data'), /2 links/);
  assert.equal(produce(bigArch(), { medium: 'paper.nature.double', style: 'journal-plain', cjk: false }).subruns, null, 'print has no overview');
  assert.equal(overviewOf(produce(bigArch(5), { medium: 'web.interactive', style: 'product-light' }).fig), null, '21 components read whole');
});

test('on screen a multipanel figure also tries other column counts, unless the author set them', () => {
  const mp = {
    schema: 2, kind: 'multipanel', title: 'Panels', lang: 'en',
    panels: Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, title: `Panel ${i}`, figure: { kind: 'architecture', components: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }, { id: 'c', label: 'Gamma' }], connections: [['a', 'b'], ['b', 'c']] } })),
  };
  const free = produce(mp, { medium: 'web.interactive', style: 'product-light' });
  assert.ok(free.result.considered.some((k) => /\/c\d/.test(k)), free.result.considered.join(' '));
  const fixed = produce({ ...mp, cols: 2 }, { medium: 'web.interactive', style: 'product-light' });
  assert.ok(!fixed.result.considered.some((k) => /\/c\d/.test(k)), fixed.result.considered.join(' '));
});

test('the receipt says what was tried automatically and what is still off, layout fixes first', async () => {
  const { receiptOf, compactReceipt } = await import('../lib/engine.mjs');
  const p = produce(ORDER_STATES, { medium: 'web.interactive', style: 'product-light' });
  const r = compactReceipt(receiptOf(p));
  assert.match(r.layoutNote, /^Tried automatically: .*turned to flow/);
  assert.match(r.layoutNote, /Nothing left to fix in the layout\.$/);
  const n = 26;
  const long = produce({
    schema: 2, kind: 'architecture', title: 'Chain', lang: 'en', flow: 'right',
    components: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, label: `Service number ${i}` })),
    connections: Array.from({ length: n - 1 }, (_, i) => ({ from: `s${i}`, to: `s${i + 1}` })),
  }, { medium: 'web.interactive', style: 'product-light' });
  const lr = compactReceipt(receiptOf(long));
  assert.match(lr.layoutNote, /Still off after the best of them: .*screen\/first-screen-legibility/);
  for (const d of [...(lr.errors ?? []), ...(lr.warnings ?? [])]) {
    const ops = (d.fixes ?? []).map((f) => f.op);
    const cut = ops.indexOf('split-figure'), intent = ops.indexOf('layout-intent');
    if (cut >= 0 && intent >= 0) assert.ok(intent < cut, `${d.code}: ${ops.join(',')}`);
  }
});
