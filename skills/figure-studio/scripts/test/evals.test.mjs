// The evaluation set and the tools that grade agent runs against it.
//   node --test scripts/test/evals.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_TYPES, gradeAll } from '../tuning/grade.mjs';
import { traceAll, markdown } from '../tuning/trace.mjs';
import { bindingOf, parseTranscript, finalizeOutcome, repairRounds } from '../tuning/lib.mjs';
import { DIAGRAM_KINDS } from '../core/schema.mjs';

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = path.join(SKILL, 'scripts', 'test', 'fixtures', 'tuning');
const doc = JSON.parse(readFileSync(path.join(SKILL, 'evals', 'evals.json'), 'utf8'));
const EVALS = doc.evals;
const MEDIUMS = new Set(Object.keys(JSON.parse(readFileSync(path.join(SKILL, 'assets', 'mediums.json'), 'utf8')).mediums));
const STYLES = new Set(readdirSync(path.join(SKILL, 'styles')).filter((d) => !d.startsWith('_') && existsSync(path.join(SKILL, 'styles', d, 'style.json'))));
// Style packs being added in parallel; a check may name them only next to an existing one.
const UPCOMING = new Set(['textbook-line', 'cn-thesis', 'blueprint', 'chalkboard', 'pencil-draft', 'sticky-notes', 'swiss-grid']);
const KINDS = new Set([...DIAGRAM_KINDS, 'pipeline', 'layers', 'tree', 'cycle', 'compare']);
const PLAN = { arch: 15, repo: 10, families: 25, diff: 5, research: 12, 'social-redraw': 8 };
const asList = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const flat = (c) => [c, ...(c.type === 'any' ? c.of.flatMap(flat) : c.type === 'not' ? flat(c.check) : [])];

test('evals: at least 80 tasks in the planned mix, both languages, well formed', () => {
  assert.ok(EVALS.length >= 80, `${EVALS.length} evals`);
  const ids = EVALS.map((e) => e.id), names = EVALS.map((e) => e.name);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  assert.equal(new Set(names).size, names.length, 'names are unique');
  const by = {};
  for (const e of EVALS) {
    const where = `eval ${e.id} ${e.name}`;
    assert.ok(Number.isInteger(e.id) && e.id > 0, where);
    assert.match(e.name, /^[a-z0-9]+(-[a-z0-9]+)*$/, where);
    for (const k of ['prompt', 'expected_output']) assert.ok(typeof e[k] === 'string' && e[k].length > 10, `${where}: ${k}`);
    assert.ok(Array.isArray(e.assertions) && e.assertions.length >= 2 && e.assertions.every((a) => typeof a === 'string' && a.trim()), `${where}: assertions`);
    assert.ok(Array.isArray(e.files), `${where}: files`);
    for (const f of e.files) assert.ok(existsSync(path.join(SKILL, f)), `${where}: missing file ${f}`);
    assert.ok(e.category in PLAN, `${where}: category ${e.category}`);
    assert.ok(['easy', 'medium', 'hard'].includes(e.difficulty), `${where}: difficulty`);
    assert.ok(['zh', 'en'].includes(e.lang), `${where}: lang`);
    by[e.category] = (by[e.category] ?? 0) + 1;
  }
  for (const [cat, n] of Object.entries(PLAN)) assert.ok((by[cat] ?? 0) >= n, `${cat}: ${by[cat] ?? 0} < ${n}`);
  const zh = EVALS.filter((e) => e.lang === 'zh').length;
  assert.ok(zh / EVALS.length > 0.35 && zh / EVALS.length < 0.65, `zh share ${zh}/${EVALS.length}`);
  for (const d of ['easy', 'medium', 'hard']) assert.ok(EVALS.some((e) => e.difficulty === d), d);
});

test('evals: every check is a known type and names real mediums, styles and kinds', () => {
  let covered = 0, total = 0;
  for (const e of EVALS) {
    const where = `eval ${e.id} ${e.name}`;
    assert.ok(Array.isArray(e.checks) && e.checks.length > 0, `${where}: has machine checks`);
    for (const top of e.checks) {
      if (top.a !== undefined) assert.ok(Number.isInteger(top.a) && top.a >= 0 && top.a < e.assertions.length, `${where}: check index ${top.a}`);
      for (const c of flat(top)) {
        assert.ok(CHECK_TYPES.includes(c.type), `${where}: unknown check type ${c.type}`);
        for (const m of asList(c.medium)) assert.ok(MEDIUMS.has(m), `${where}: unknown medium ${m}`);
        const styles = [...asList(c.style), ...asList(c.styleNot)];
        for (const s of styles) assert.ok(STYLES.has(s) || UPCOMING.has(s), `${where}: unknown style ${s}`);
        if (asList(c.style).length) assert.ok(asList(c.style).some((s) => STYLES.has(s)), `${where}: style list ${c.style} needs an existing style`);
        for (const k of asList(c.kind)) assert.ok(KINDS.has(k), `${where}: unknown kind ${k}`);
        if (c.type === 'delta-from') assert.ok(existsSync(path.join(SKILL, c.file)), `${where}: ${c.file}`);
        for (const p of [...asList(c.any), ...asList(c.none), ...(c.match ? [c.match] : [])]) assert.doesNotThrow(() => new RegExp(p), `${where}: regex ${p}`);
      }
    }
    total += e.assertions.length;
    covered += new Set(e.checks.filter((c) => c.a !== undefined).map((c) => c.a)).size;
  }
  // Most assertions must be decidable from the files the agent leaves behind.
  assert.ok(covered / total >= 0.75, `only ${covered}/${total} assertions have machine checks`);
});

test('evals: input materials import cleanly and diff pairs really differ', async () => {
  const { importCommand } = await import('../lib/importers.mjs');
  const { produce } = await import('../lib/engine.mjs');
  const { compareFigures } = await import('../lib/diff.mjs');
  const F = (p) => path.join(SKILL, 'evals', 'files', p);
  const imports = [['mermaid', 'families/billing-er.mmd', 'erd'], ['mermaid', 'families/payments-class.mmd', 'class'], ['mermaid', 'families/release-gantt.mmd', 'timeline'],
    ['mermaid', 'families/order-state.mmd', 'lifecycle'], ['mermaid', 'redraw/readme-flow.mmd', 'pipeline'], ['drawio', 'redraw/legacy-architecture.drawio', 'pipeline'],
    ['excalidraw', 'redraw/whiteboard-session.excalidraw', 'pipeline'], ['archify', 'redraw/photo-upload.architecture.json', 'architecture']];
  for (const [type, file, kind] of imports) {
    const { fig } = await importCommand([type, F(file)]);
    assert.equal(fig.kind ?? fig.pattern ?? 'pipeline', kind, file);
    const p = produce(fig, { medium: 'web.interactive', style: 'editorial-hairline' });
    assert.equal(p.status, 'pass', `${file}: ${p.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)}`);
  }
  for (const k of ['arch', 'erd', 'workflow', 'reorder']) {
    const base = JSON.parse(readFileSync(F(`diff/${k}-base.fig.json`), 'utf8')), head = JSON.parse(readFileSync(F(`diff/${k}-head.fig.json`), 'utf8'));
    const r = compareFigures(base, head);
    assert.ok(r.comparable && !r.identical, `${k} pair differs`);
    for (const f of [base, head]) assert.equal(produce(f, { medium: 'web.interactive', style: 'editorial-hairline' }).status, 'pass', `${k} figure passes`);
  }
  const inv = (f) => readFileSync(F(f), 'utf8').split('\n').filter((l) => l.startsWith('- ')).length;
  assert.equal(inv('arch/platform-60.md'), 60);
  assert.equal(inv('arch/platform-80.md'), 80);
});

test('tuning: binding is measured from the exported files', () => {
  const good = bindingOf(path.join(FIX, 'run', 'eval-1', 'out', 'fig.pptx'));
  assert.deepEqual([good.connectors, good.bound, good.rate], [2, 2, 1]);
  const bad = bindingOf(path.join(FIX, 'run', 'eval-2', 'out', 'fig.pptx'));
  assert.deepEqual([bad.connectors, bad.bound], [2, 1]);
});

test('tuning: transcripts yield finalize outcomes, repair rounds and error codes', () => {
  assert.equal(finalizeOutcome('PASS  journal-plain @ paper.neurips  390 × 120 pt'), 'pass');
  assert.equal(finalizeOutcome('{"status":"fail","errors":[]}'), 'fail');
  assert.equal(finalizeOutcome('figure-studio: no such file', true), 'fail');
  const t = parseTranscript(readFileSync(path.join(FIX, 'run', 'eval-1', 'transcript.jsonl'), 'utf8'), 'jsonl');
  assert.deepEqual(t.finalize.map((f) => f.status), ['fail', 'pass']);
  assert.deepEqual(t.finalize[0].codes, ['type/below-floor', 'medium/overflow']);
  assert.equal(repairRounds(t.finalize), 1);
  assert.equal(t.durationMs, 30000);
  assert.match(t.finalText, /out\/rag\.svg/);
  const md = parseTranscript(readFileSync(path.join(FIX, 'run', 'eval-2', 'transcript.md'), 'utf8'), 'md');
  assert.equal(md.approximate, true);
  assert.deepEqual(md.finalize.map((f) => f.status), ['fail', 'fail']);
  assert.equal(repairRounds([{ file: 'a', status: 'fail' }, { file: 'b', status: 'pass' }, { file: 'a', status: 'pass' }]), 1);
});

test('tuning: grade.mjs scores a run directory in skill-creator format', () => {
  const { results, missing } = gradeAll(path.join(FIX, 'run'), { evalsFile: path.join(FIX, 'evals.json'), write: false });
  assert.deepEqual(missing, []);
  const get = (id, config = 'run') => results.find((g) => g.eval_id === id && g.config === config);

  const g1 = get(1);
  assert.equal(g1.summary.total, 7);
  assert.equal(g1.summary.passed, 7, JSON.stringify(g1.expectations.filter((e) => !e.passed)));
  assert.equal(g1.manual.length, 0);
  assert.deepEqual([g1.trace.finalizeCalls, g1.trace.firstFinalize, g1.trace.repairRounds], [2, 'fail', 1]);
  for (const e of g1.expectations) assert.ok(typeof e.text === 'string' && typeof e.passed === 'boolean' && typeof e.evidence === 'string');

  const g2 = get(2);
  const byText = Object.fromEntries(g2.expectations.map((e) => [e.text, e]));
  assert.equal(byText['no coordinates'].passed, false);
  assert.match(byText['no coordinates'].evidence, /\.x/);
  assert.equal(byText.passes.passed, false);
  assert.equal(byText['pptx bound'].passed, false);
  assert.match(byText['pptx bound'].evidence, /1\/2/);
  assert.equal(byText['no overlap errors'].passed, false);
  assert.deepEqual(g2.manual.map((m) => m.text), ['a human judges the look']);
  assert.equal(g2.summary.pass_rate, 0);

  const withSkill = get(3, 'with_skill'), without = get(3, 'without_skill');
  assert.equal(withSkill.summary.passed, 2);
  assert.equal(without.expectations.find((e) => e.text === 'diff found the change').passed, false);
  assert.ok(without.manual.some((m) => m.text === 'reply mentions cache'), 'no transcript: left for a human');
});

test('tuning: trace.mjs summarises first-pass rate, repairs and top error codes per configuration', () => {
  const { rows, summary } = traceAll([path.join(FIX, 'run')], { evalsFile: path.join(FIX, 'evals.json') });
  assert.equal(rows.length, 4);
  assert.deepEqual(Object.keys(summary).sort(), ['run', 'with_skill', 'without_skill']);
  const s = summary.run;
  assert.equal(s.runs, 2);
  assert.equal(s.firstFinalizePassRate, 0);
  assert.equal(s.meanRepairRounds, 1);
  assert.equal(s.finalPassRate, 0.5);
  assert.equal(s.topErrorCodes[0].code, 'struct/presentational-field');
  assert.equal(s.topErrorCodes[0].count, 3);
  assert.ok(s.byCategory.research && s.byCategory.arch);
  const md = markdown(summary);
  assert.match(md, /首次 finalize 通过率/);
  assert.match(md, /`struct\/presentational-field` × 3/);
});
