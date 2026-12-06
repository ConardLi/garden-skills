#!/usr/bin/env node
// Summarise agent trajectories across a whole evaluation run.
//
//   node scripts/tuning/trace.mjs <runDir> [<runDir2> …] [--evals evals/evals.json] [--out DIR] [--json]
//
// For every run (eval × configuration) it reads the transcript, the receipts and
// grading.json (grading is computed on the fly when missing) and reports, per
// configuration (with_skill, without_skill, baseline, …):
//   - first finalize pass rate: the first `fig finalize` call of the run passed
//   - mean repair rounds: finalize calls that follow a failing finalize of the same file
//   - Top 10 error codes seen in failing finalize outputs and in the final receipts
//   - automatic assertion pass rate, overall and per category
//   - tokens, duration and cost when the transcript or timing.json records them
// Writes benchmark.json and benchmark.md to --out (default: the first runDir).
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { loadEvals, findEvalDir, runLeaves, collectRun, readJson, repairRounds } from './lib.mjs';
import { gradeRun } from './grade.mjs';

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const r3 = (x) => (x === null || x === undefined ? null : Number(x.toFixed(3)));

export function traceRun(ev, dir, config, label) {
  const run = collectRun(dir);
  const g = readJson(path.join(dir, 'grading.json')) ?? gradeRun(ev, dir);
  const t = run.transcript;
  const codes = [];
  if (t) for (const f of t.finalize) if (f.status === 'fail') codes.push(...f.codes);
  for (const x of run.receipts) for (const d of x.r.diagnostics ?? []) if (d.severity === 'error') codes.push(d.code);
  const tokens = t?.usage && (t.usage.input || t.usage.output) ? t.usage.input + t.usage.output + t.usage.cacheRead + t.usage.cacheWrite : run.timing?.total_tokens ?? null;
  const durationMs = t?.durationMs ?? run.timing?.duration_ms ?? (run.timing?.total_duration_seconds ? run.timing.total_duration_seconds * 1000 : null);
  return {
    eval_id: ev.id, eval_name: ev.name, category: ev.category ?? null, difficulty: ev.difficulty ?? null,
    config: label ? `${label}:${config}` : config, dir,
    finalizeCalls: t ? t.finalize.length : null,
    firstFinalize: t?.finalize[0]?.status ?? null,
    repairRounds: t ? repairRounds(t.finalize) : null,
    approximate: t?.approximate ?? null,
    finalStatus: run.receipts.length ? (run.receipts.some((x) => x.r.status === 'pass') ? 'pass' : 'fail') : null,
    errorCodes: codes,
    auto: { passed: g.summary?.passed ?? 0, total: g.summary?.total ?? 0 },
    manual: g.summary?.manual ?? 0,
    tokens, durationMs, costUsd: t?.costUsd ?? null, turns: t?.turns ?? null,
  };
}

export function summarise(rows) {
  const configs = [...new Set(rows.map((r) => r.config))];
  const block = (rs) => {
    const withF = rs.filter((r) => r.finalizeCalls);
    const auto = rs.reduce((a, r) => ({ p: a.p + r.auto.passed, t: a.t + r.auto.total }), { p: 0, t: 0 });
    const codeCount = new Map();
    for (const r of rs) for (const c of r.errorCodes) codeCount.set(c, (codeCount.get(c) ?? 0) + 1);
    const nums = (k) => rs.map((r) => r[k]).filter((x) => typeof x === 'number');
    return {
      runs: rs.length,
      runsWithTranscript: rs.filter((r) => r.finalizeCalls !== null).length,
      firstFinalizePassRate: withF.length ? r3(withF.filter((r) => r.firstFinalize === 'pass').length / withF.length) : null,
      meanRepairRounds: r3(mean(withF.map((r) => r.repairRounds))),
      meanFinalizeCalls: r3(mean(withF.map((r) => r.finalizeCalls))),
      finalPassRate: rs.some((r) => r.finalStatus) ? r3(rs.filter((r) => r.finalStatus === 'pass').length / rs.filter((r) => r.finalStatus).length) : null,
      autoAssertionPassRate: auto.t ? r3(auto.p / auto.t) : null,
      autoAssertions: auto,
      topErrorCodes: [...codeCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([code, count]) => ({ code, count })),
      meanTokens: r3(mean(nums('tokens'))), meanDurationMs: r3(mean(nums('durationMs'))), totalCostUsd: r3(nums('costUsd').reduce((a, b) => a + b, 0) || 0),
    };
  };
  const out = {};
  for (const c of configs) {
    const rs = rows.filter((r) => r.config === c);
    const cats = [...new Set(rs.map((r) => r.category ?? 'uncategorised'))];
    out[c] = { ...block(rs), byCategory: Object.fromEntries(cats.map((k) => [k, block(rs.filter((r) => (r.category ?? 'uncategorised') === k))])) };
  }
  return out;
}

const pct = (x) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(1)}%`);
const num = (x) => (x === null || x === undefined ? '—' : String(x));

export function markdown(summary, { targets = { firstPass: 0.9, repairs: 0.25 } } = {}) {
  const lines = ['# Figure Studio 评测汇总', ''];
  const cfgs = Object.keys(summary);
  lines.push('| 配置 | 运行数 | 首次 finalize 通过率 | 平均修复轮数 | 最终通过率 | 自动断言通过率 | 平均词元 | 平均耗时 (s) |', '|---|---|---|---|---|---|---|---|');
  for (const c of cfgs) {
    const s = summary[c];
    lines.push(`| ${c} | ${s.runs} | ${pct(s.firstFinalizePassRate)} | ${num(s.meanRepairRounds)} | ${pct(s.finalPassRate)} | ${pct(s.autoAssertionPassRate)} (${s.autoAssertions.p}/${s.autoAssertions.t}) | ${num(s.meanTokens && Math.round(s.meanTokens))} | ${s.meanDurationMs ? (s.meanDurationMs / 1000).toFixed(1) : '—'} |`);
  }
  lines.push('', `目标（v2 规划）：首次 finalize 通过率 ≥ ${pct(targets.firstPass)}，平均修复轮数 ≤ ${targets.repairs}。`, '');
  for (const c of cfgs) {
    const s = summary[c];
    lines.push(`## ${c}`, '', '| 类别 | 运行数 | 首次通过率 | 修复轮数 | 自动断言通过率 |', '|---|---|---|---|---|');
    for (const [k, b] of Object.entries(s.byCategory)) lines.push(`| ${k} | ${b.runs} | ${pct(b.firstFinalizePassRate)} | ${num(b.meanRepairRounds)} | ${pct(b.autoAssertionPassRate)} |`);
    lines.push('', 'Top 10 错误码：', '');
    if (!s.topErrorCodes.length) lines.push('- （无）');
    for (const e of s.topErrorCodes) lines.push(`- \`${e.code}\` × ${e.count}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function traceAll(runRoots, { evalsFile } = {}) {
  const doc = loadEvals(evalsFile);
  const rows = [];
  for (const root of runRoots) {
    const label = runRoots.length > 1 ? path.basename(root) : null;
    for (const ev of doc.evals) {
      const dir = findEvalDir(root, ev);
      if (!dir) continue;
      for (const leaf of runLeaves(dir)) rows.push(traceRun(ev, leaf.dir, leaf.config, label));
    }
  }
  return { rows, summary: summarise(rows) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  const flags = {}; const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--evals' || a === '--out') flags[a.slice(2)] = argv[++i];
    else if (a.startsWith('--')) flags[a.slice(2)] = true;
    else pos.push(a);
  }
  if (!pos.length || flags.help) {
    process.stdout.write('usage: node scripts/tuning/trace.mjs <runDir> [<runDir2> …] [--evals evals/evals.json] [--out DIR] [--json]\n');
    process.exit(pos.length ? 0 : 2);
  }
  const roots = pos.map((p) => path.resolve(p));
  const { rows, summary } = traceAll(roots, { evalsFile: flags.evals ? path.resolve(flags.evals) : undefined });
  const outDir = path.resolve(flags.out ?? roots[0]);
  mkdirSync(outDir, { recursive: true });
  const bench = { generated: new Date().toISOString(), runRoots: roots, summary, runs: rows.map(({ dir, ...r }) => ({ ...r, dir: path.relative(outDir, dir) })) };
  writeFileSync(path.join(outDir, 'benchmark.json'), JSON.stringify(bench, null, 2) + '\n');
  const md = markdown(summary);
  writeFileSync(path.join(outDir, 'benchmark.md'), md + '\n');
  process.stdout.write(flags.json ? JSON.stringify(bench) + '\n' : `${md}\nwritten: ${path.join(outDir, 'benchmark.json')}, benchmark.md\n`);
}
