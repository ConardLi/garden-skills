#!/usr/bin/env node
// Maintainer tool: layout quality across a fixed corpus, so an engine change
// can be judged by numbers instead of by one figure. Every example, every eval
// figure, the real-world architecture case and two synthetic graphs are drawn
// in every style; for each run it records the gate status and the geometry
// that readers feel: crossings, bends, label clashes, size.
//
//   node scripts/tools/quality-bench.mjs --out /tmp/before.json
//   node scripts/tools/quality-bench.mjs --compare /tmp/before.json
//   node scripts/tools/quality-bench.mjs --only algo-platform --styles console-dark
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { produce } from '../lib/engine.mjs';
import { listStyles } from '../lib/store.mjs';
import { syntheticArchitecture } from './gen-synthetic.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };

export function corpus() {
  const cases = [];
  const add = (id, file, medium) => cases.push({ id, raw: JSON.parse(readFileSync(file, 'utf8')), medium });
  const ex = path.join(root, 'assets/examples');
  for (const f of readdirSync(ex).filter((f) => f.endsWith('.fig.json'))) add(`ex/${f.replace('.fig.json', '')}`, path.join(ex, f), 'doc.inline');
  for (const f of readdirSync(path.join(ex, 'v2')).filter((f) => f.endsWith('.fig.json'))) add(`v2/${f.replace('.fig.json', '')}`, path.join(ex, 'v2', f), 'web.interactive');
  const ev = path.join(root, 'evals/files');
  for (const dir of readdirSync(ev)) {
    for (const f of readdirSync(path.join(ev, dir)).filter((f) => f.endsWith('.fig.json'))) {
      const raw = JSON.parse(readFileSync(path.join(ev, dir, f), 'utf8'));
      add(`eval/${dir}/${f.replace('.fig.json', '')}`, path.join(ev, dir, f), raw.schema === 2 ? 'web.interactive' : 'doc.inline');
    }
  }
  for (const n of [24, 40]) cases.push({ id: `synthetic/${n}`, raw: syntheticArchitecture(n), medium: 'web.interactive' });
  return cases;
}

export function measure(c, style) {
  const t0 = performance.now();
  let p;
  try { p = produce(c.raw, { style, medium: c.medium, cjk: true }); } catch (err) { return { status: 'crash', error: String(err?.message ?? err).slice(0, 160) }; }
  const ms = Math.round(performance.now() - t0);
  if (!p.geometry) return { status: p.status, stage: p.stage, ms };
  const g = p.geometry;
  const errors = p.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
  return {
    status: p.status, ms, errors: [...new Set(errors)],
    crossings: g.crossings?.count ?? 0,
    bends: g.bends, labelClashes: g.labelClashes.length, hard: g.hard,
    area: Math.round((p.result.scene.width * p.result.scene.height) / 1000),
  };
}

function summarize(rows) {
  const vals = Object.values(rows);
  const sum = (k) => vals.reduce((s, r) => s + (r[k] ?? 0), 0);
  return { runs: vals.length, pass: vals.filter((r) => r.status === 'pass').length, fail: vals.filter((r) => r.status === 'fail').length, crash: vals.filter((r) => r.status === 'crash').length,
    crossings: sum('crossings'), bends: sum('bends'), labelClashes: sum('labelClashes'), area: sum('area'), ms: sum('ms') };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = arg('--only'), stylesArg = arg('--styles');
  const styles = stylesArg ? stylesArg.split(',') : listStyles().map((s) => s.id ?? s);
  const rows = {};
  for (const c of corpus().filter((c) => !only || c.id.includes(only))) {
    for (const s of styles) rows[`${c.id}@${s}`] = measure(c, s);
  }
  const summary = summarize(rows);
  const out = arg('--out');
  if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 1));
  const base = arg('--compare');
  if (base && existsSync(base)) {
    const before = JSON.parse(readFileSync(base, 'utf8'));
    const keys = Object.keys(rows).filter((k) => before.rows[k]);
    const b = summarize(Object.fromEntries(keys.map((k) => [k, before.rows[k]])));
    const a = summarize(Object.fromEntries(keys.map((k) => [k, rows[k]])));
    console.log('metric        before   after');
    for (const k of ['pass', 'fail', 'crash', 'crossings', 'bends', 'labelClashes', 'area', 'ms']) console.log(`${k.padEnd(13)} ${String(b[k]).padStart(7)} ${String(a[k]).padStart(7)}`);
    const broke = keys.filter((k) => before.rows[k].status === 'pass' && rows[k].status !== 'pass');
    const fixed = keys.filter((k) => before.rows[k].status !== 'pass' && rows[k].status === 'pass');
    if (fixed.length) console.log(`\nnow passing (${fixed.length}): ${fixed.join(', ')}`);
    if (broke.length) console.log(`\nREGRESSED (${broke.length}): ${broke.map((k) => `${k} ${rows[k].errors?.join('+') ?? rows[k].error}`).join('\n  ')}`);
  } else {
    console.log(JSON.stringify(summary));
    const bad = Object.entries(rows).filter(([, r]) => r.status !== 'pass');
    for (const [k, r] of bad) console.log(`${r.status.padEnd(5)} ${k} ${(r.errors ?? [r.error ?? r.stage]).join(',')}`);
  }
}
