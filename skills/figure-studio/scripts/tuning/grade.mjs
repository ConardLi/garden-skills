#!/usr/bin/env node
// Grade one evaluation run against evals/evals.json.
//
//   node scripts/tuning/grade.mjs <runDir> [--evals evals/evals.json] [--eval <id>] [--json] [--no-write]
//
// <runDir> holds one directory per eval (eval-<id>, eval-<id>-<slug>, <id>-<name> or <name>);
// each may hold skill-creator style sub-runs (with_skill/run-1 …). In every run the grader
// looks at what the agent left: *.fig.json, out/*.receipt.json, *.diff.json, exported files,
// and transcript.jsonl / transcript.md when present.
//
// Each eval's "assertions" are the human statements. "checks" are the machine-checkable
// ones; a check with "a": i verifies assertion i. Assertions without checks (and checks that
// need a transcript when there is none) are listed under "manual" for a human or model grader.
// Output: grading.json in each run dir, compatible with skill-creator
// ({ expectations: [{ text, passed, evidence }], summary }).
import { writeFileSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { scanForbiddenCoordinates, inferKind } from '../core/schema.mjs';
import { loadEvals, findEvalDir, runLeaves, collectRun, bindingOf, readJson, SKILL_DIR, repairRounds } from './lib.mjs';

const asList = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const inRange = (n, c) => (c.eq === undefined || n === c.eq) && (c.min === undefined || n >= c.min) && (c.max === undefined || n <= c.max);
const rangeText = (c) => (c.eq !== undefined ? `= ${c.eq}` : [c.min !== undefined ? `>= ${c.min}` : '', c.max !== undefined ? `<= ${c.max}` : ''].filter(Boolean).join(' and '));
const kindOf = (raw) => inferKind(raw);
const getPath = (obj, p) => String(p).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

function figsOfKind(run, kind) {
  const kinds = asList(kind);
  return kinds.length ? run.figs.filter((f) => kinds.includes(kindOf(f.raw))) : run.figs;
}

// Count the first existing array among `of`. With `deep`, count objects anywhere
// inside it that carry that key (messages inside fragments, mindmap children …).
function countIn(raw, of, deep) {
  for (const key of asList(of)) {
    const v = getPath(raw, key);
    if (v === undefined) continue;
    if (!deep) return Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0;
    let n = 0;
    const visit = (x) => {
      if (Array.isArray(x)) x.forEach(visit);
      else if (x && typeof x === 'object') { if (deep in x) n++; Object.values(x).forEach(visit); }
    };
    visit(v);
    return n;
  }
  return null;
}

const passing = (run) => run.receipts.filter((x) => x.r.status === 'pass');
function receiptMatches(r, c) {
  if (c.status && r.status !== c.status) return false;
  if (c.medium && !asList(c.medium).includes(r.medium)) return false;
  if (c.style && !asList(c.style).includes(r.style)) return false;
  if (c.styleNot && asList(c.styleNot).includes(r.style)) return false;
  if (c.kind && !asList(c.kind).includes(r.figure?.kind ?? r.figure?.pattern ?? r.kind)) return false;
  return true;
}

// ---------- checks ----------
// Each returns { passed: true|false|null, evidence }. null = cannot be decided from the files.
export const CHECKS = {
  'no-presentational-fields'(run) {
    if (!run.figs.length) return { passed: false, evidence: 'no *.fig.json in the run' };
    const bad = [];
    for (const f of run.figs) { const out = []; scanForbiddenCoordinates(f.raw, 'fig', out); for (const d of out) bad.push(`${f.file}: ${d.subject}.${d.evidence?.field}`); }
    return { passed: bad.length === 0, evidence: bad.length ? bad.slice(0, 5).join('; ') : `${run.figs.length} structure file(s), none has coordinates, colours or font sizes` };
  },
  fig(run, c) {
    const hits = run.figs.filter((f) => (!c.kind || asList(c.kind).includes(kindOf(f.raw))) && (c.schema === undefined || (f.raw.schema ?? 1) === c.schema));
    return { passed: hits.length > 0, evidence: hits.length ? `${hits.map((f) => `${f.file} (${kindOf(f.raw)})`).join(', ')}` : `figs: ${run.figs.map((f) => `${f.file} (${kindOf(f.raw)})`).join(', ') || 'none'}` };
  },
  figs(run, c) {
    const n = figsOfKind(run, c.kind).length;
    return { passed: inRange(n, c), evidence: `${n} structure file(s); want ${rangeText(c)}` };
  },
  count(run, c) {
    const seen = [];
    for (const f of figsOfKind(run, c.kind)) {
      const n = countIn(f.raw, c.of, c.deep);
      if (n === null) continue;
      seen.push(`${f.file}: ${n}`);
      if (inRange(n, c)) return { passed: true, evidence: `${f.file}: ${asList(c.of).join('|')} = ${n} (${rangeText(c)})` };
    }
    return { passed: false, evidence: `${asList(c.of).join('|')} ${rangeText(c)}; found ${seen.join(', ') || 'no such field'}` };
  },
  labels(run, c) {
    // Case-insensitive: authors may write "Quick wins" for "quick wins".
    const text = figsOfKind(run, c.kind).map((f) => JSON.stringify(f.raw)).join('\n').toLowerCase();
    const missing = asList(c.all).filter((l) => !text.includes(String(l).toLowerCase()));
    return { passed: !!text && missing.length === 0, evidence: missing.length ? `missing: ${missing.join(', ')}` : `all ${asList(c.all).length} found` };
  },
  // An element whose label contains `label` (case-insensitive) and carries every prop in `props`.
  node(run, c) {
    const want = String(c.label).toLowerCase();
    const found = [];
    const visit = (x, file) => {
      if (Array.isArray(x)) x.forEach((y) => visit(y, file));
      else if (x && typeof x === 'object') {
        const lab = x.label ?? x.name ?? x.title;
        if (typeof lab === 'string' && lab.toLowerCase().includes(want)) found.push({ file, x });
        Object.values(x).forEach((y) => visit(y, file));
      }
    };
    for (const f of figsOfKind(run, c.kind)) visit(f.raw, f.file);
    const props = Object.entries(c.props ?? {});
    const ok = found.find(({ x }) => props.every(([k, v]) => JSON.stringify(x[k]) === JSON.stringify(v)));
    if (ok) return { passed: true, evidence: `${ok.file}: "${ok.x.label ?? ok.x.name ?? ok.x.title}" ${props.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ')}` };
    return { passed: false, evidence: found.length ? `"${c.label}" found without ${props.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ')}` : `no element labelled "${c.label}"` };
  },
  field(run, c) {
    for (const f of figsOfKind(run, c.kind)) {
      const v = getPath(f.raw, c.path);
      if (v === undefined) continue;
      if (c.match && !new RegExp(c.match).test(String(v))) continue;
      return { passed: true, evidence: `${f.file}: ${c.path} = ${JSON.stringify(v).slice(0, 80)}` };
    }
    return { passed: false, evidence: `no structure file has ${c.path}${c.match ? ` matching /${c.match}/` : ''}` };
  },
  receipt(run, c) {
    const hit = run.receipts.find((x) => receiptMatches(x.r, { status: 'pass', ...c }));
    return { passed: !!hit, evidence: hit ? `${hit.file}: ${hit.r.status} ${hit.r.style} @ ${hit.r.medium}` : `receipts: ${run.receipts.map((x) => `${x.r.status} ${x.r.style}@${x.r.medium}`).join(', ') || 'none'}` };
  },
  'receipts-same'(run, c) {
    const vals = [...new Set(passing(run).map((x) => getPath(x.r, c.field)))];
    const n = passing(run).length;
    return { passed: n >= (c.min ?? 2) && vals.length === 1, evidence: `${n} passing receipt(s); ${c.field}: ${vals.join(', ') || 'none'}` };
  },
  figure(run, c) {
    const cands = passing(run).filter((x) => !c.medium || asList(c.medium).includes(x.r.medium));
    for (const x of cands) {
      const fg = x.r.figure ?? {};
      const ok = (c.labelSizeMin === undefined || fg.labelSize >= c.labelSizeMin)
        && (c.smallestTextMin === undefined || (fg.smallestText ?? fg.labelSize) >= c.smallestTextMin)
        && (c.widthMax === undefined || fg.width <= c.widthMax)
        && (c.heightMax === undefined || fg.height <= c.heightMax)
        && (c.widthEq === undefined || Math.abs(fg.width - c.widthEq) < 0.5)
        && (c.heightEq === undefined || Math.abs(fg.height - c.heightEq) < 0.5);
      if (ok) return { passed: true, evidence: `${x.file}: ${fg.width} × ${fg.height} ${fg.unit}, labels ${fg.labelSize}, smallest ${fg.smallestText}` };
    }
    return { passed: false, evidence: cands.length ? cands.map((x) => `${x.r.medium}: ${x.r.figure?.width} × ${x.r.figure?.height}, labels ${x.r.figure?.labelSize}, smallest ${x.r.figure?.smallestText}`).join('; ') : 'no passing receipt for that medium' };
  },
  'no-diagnostic'(run, c) {
    const sev = c.severity ?? 'error';
    const pool = c.passingOnly === false ? run.receipts : passing(run).length ? passing(run) : run.receipts;
    const hits = pool.filter((x) => (x.r.diagnostics ?? []).some((d) => d.code === c.code && d.severity === sev));
    if (!run.receipts.length) return { passed: false, evidence: 'no receipt' };
    return { passed: hits.length === 0, evidence: hits.length ? `${c.code} (${sev}) in ${hits.map((x) => x.file).join(', ')}` : `no ${c.code} at ${sev} in ${pool.length} receipt(s)` };
  },
  diagnostic(run, c) {
    const pool = [...run.receipts.map((x) => ({ file: x.file, diags: x.r.diagnostics ?? [] }))];
    const hit = pool.find((x) => x.diags.some((d) => d.code === c.code));
    if (hit) return { passed: true, evidence: `${c.code} in ${hit.file}` };
    if (run.transcript && run.transcript.allText.includes(c.code)) return { passed: true, evidence: `${c.code} seen in the transcript` };
    if (run.transcript) for (const f of run.transcript.finalize) if (f.codes.includes(c.code)) return { passed: true, evidence: `${c.code} in a finalize output` };
    return { passed: false, evidence: `${c.code} not reported` };
  },
  output(run, c) {
    const re = c.match ? new RegExp(c.match) : null;
    const exts = asList(c.ext).map((e) => `.${String(e).replace(/^\./, '')}`);
    const hits = run.abs.filter((f) => (!exts.length || exts.includes(path.extname(f).toLowerCase())) && (!re || re.test(path.basename(f))) && statSync(f).size > 0);
    return { passed: hits.length >= (c.min ?? 1), evidence: hits.length ? hits.slice(0, 4).map((f) => path.relative(run.dir, f)).join(', ') : `no ${exts.join('/') || ''} ${re ? `/${c.match}/` : ''} file` };
  },
  binding(run, c) {
    const files = run.abs.filter((f) => path.extname(f).toLowerCase() === `.${c.format}`);
    if (!files.length) return { passed: false, evidence: `no .${c.format} file` };
    const res = files.map((f) => ({ f, b: (() => { try { return bindingOf(f); } catch (err) { return { error: err.message }; } })() }));
    const min = c.min ?? 1;
    const ok = res.filter((x) => x.b && !x.b.error && x.b.connectors > 0 && x.b.rate >= min);
    const all = c.all ? ok.length === res.length : ok.length > 0;
    return { passed: all, evidence: res.map((x) => `${path.relative(run.dir, x.f)}: ${x.b?.error ?? `${x.b.bound}/${x.b.connectors} connectors bound`}`).join('; ') };
  },
  'html-offline'(run, c) {
    const re = c.match ? new RegExp(c.match) : null;
    const files = run.abs.filter((f) => /\.html?$/i.test(f) && (!re || re.test(path.basename(f))));
    if (!files.length) return { passed: false, evidence: 'no html file' };
    const ext = /<script\b[^>]*\bsrc\s*=\s*["']https?:|<link\b[^>]*\bhref\s*=\s*["']https?:|<img\b[^>]*\bsrc\s*=\s*["']https?:|@import\s+url\(\s*["']?https?:/i;
    const bad = files.filter((f) => ext.test(readFileSync(f, 'utf8')));
    return { passed: bad.length === 0, evidence: bad.length ? `external resources in ${bad.map((f) => path.relative(run.dir, f)).join(', ')}` : `${files.length} html file(s) load nothing from the network` };
  },
  'repo-verified'(run, c) {
    const hit = run.receipts.find((x) => x.r.status === 'pass' && x.r.repository?.verified === true && (x.r.repository.sources ?? 0) >= (c.minSources ?? 1));
    const seen = run.receipts.filter((x) => x.r.repository).map((x) => `${x.file}: verified=${x.r.repository.verified}, sources=${x.r.repository.sources}`);
    return { passed: !!hit, evidence: hit ? `${hit.file}: ${hit.r.repository.sources} source(s) verified at ${hit.r.repository.revision}` : seen.join('; ') || 'no receipt carries a repository block (was --repo-root used?)' };
  },
  diff(run, c) {
    for (const x of run.diffs) {
      const r = x.r;
      if (c.identical !== undefined && r.identical !== c.identical) continue;
      const changes = (r.changes ?? []).length;
      if (c.minChanges !== undefined && changes < c.minChanges) continue;
      const by = {};
      for (const ch of r.changes ?? []) by[ch.status] = (by[ch.status] ?? 0) + 1;
      const statusOk = Object.entries(c.statuses ?? {}).every(([k, n]) => (by[k] ?? 0) >= n);
      if (!statusOk) continue;
      return { passed: true, evidence: `${x.file}: identical=${r.identical}, ${changes} change(s) ${JSON.stringify(by)}` };
    }
    return { passed: false, evidence: run.diffs.length ? run.diffs.map((x) => `${x.file}: identical=${x.r.identical}, ${(x.r.changes ?? []).length} change(s)`).join('; ') : 'no *.diff.json receipt' };
  },
  'delta-from'(run, c) {
    const base = readJson(path.resolve(SKILL_DIR, c.file));
    if (!base) return { passed: false, evidence: `cannot read ${c.file}` };
    const ids = (raw) => { const s = new Set(); const v = (x) => { if (Array.isArray(x)) x.forEach(v); else if (x && typeof x === 'object') { if (typeof x.id === 'string') s.add(x.id); Object.values(x).forEach(v); } }; v(raw); return s; };
    const b = ids(base);
    const best = run.figs.filter((f) => kindOf(f.raw) === kindOf(base)).map((f) => {
      const h = ids(f.raw);
      return { f, added: [...h].filter((i) => !b.has(i)), removed: [...b].filter((i) => !h.has(i)) };
    }).find((d) => inRange(d.added.length, c.added ?? {}) && inRange(d.removed.length, c.removed ?? { max: 0 }));
    return best ? { passed: true, evidence: `${best.f.file}: +${best.added.join(',') || 0} −${best.removed.join(',') || 0}` } : { passed: false, evidence: `no structure file adds ${rangeText(c.added ?? {})} and removes ${rangeText(c.removed ?? { max: 0 })} ids relative to ${c.file}` };
  },
  transcript(run, c) {
    if (!run.transcript) return { passed: null, evidence: 'no transcript' };
    const text = c.where === 'all' ? run.transcript.allText : run.transcript.finalText;
    const any = asList(c.any), none = asList(c.none);
    const okAny = !any.length || any.some((p) => new RegExp(p, 'i').test(text));
    const badNone = none.filter((p) => new RegExp(p, 'i').test(text));
    return { passed: okAny && !badNone.length, evidence: `${okAny ? 'matched' : `none of /${any.join('|')}/`}${badNone.length ? `; forbidden /${badNone.join('|')}/ present` : ''}` };
  },
  'finalize-calls'(run, c) {
    if (!run.transcript) return { passed: null, evidence: 'no transcript' };
    const n = run.transcript.finalize.length;
    const r = repairRounds(run.transcript.finalize);
    const ok = inRange(n, c) && (c.maxRepairs === undefined || r <= c.maxRepairs);
    return { passed: ok, evidence: `${n} finalize call(s), ${r} repair round(s)` };
  },
  any(run, c) {
    const res = asList(c.of).map((x) => runCheck(run, x));
    const hit = res.find((r) => r.passed === true);
    if (hit) return { passed: true, evidence: hit.evidence };
    return { passed: res.some((r) => r.passed === null) ? null : false, evidence: res.map((r) => r.evidence).join(' | ') };
  },
  not(run, c) {
    const r = runCheck(run, c.check);
    return { passed: r.passed === null ? null : !r.passed, evidence: `negated: ${r.evidence}` };
  },
};

export const CHECK_TYPES = Object.keys(CHECKS);

export function runCheck(run, c) {
  const fn = CHECKS[c.type];
  if (!fn) return { passed: false, evidence: `unknown check type "${c.type}"` };
  try { return fn(run, c); } catch (err) { return { passed: false, evidence: `check failed to run: ${err.message}` }; }
}

export function gradeRun(ev, dir) {
  const run = collectRun(dir);
  const assertions = ev.assertions ?? [];
  const checks = ev.checks ?? [];
  const expectations = [];
  const manual = [];
  const byAssertion = new Map();
  for (const c of checks) {
    const r = runCheck(run, c);
    if (typeof c.a === 'number') { if (!byAssertion.has(c.a)) byAssertion.set(c.a, []); byAssertion.get(c.a).push(r); }
    else if (r.passed === null) manual.push({ text: c.text ?? c.type, reason: r.evidence });
    else expectations.push({ text: c.text ?? c.type, passed: r.passed, evidence: r.evidence, auto: true });
  }
  assertions.forEach((text, i) => {
    const rs = byAssertion.get(i);
    if (!rs) { manual.push({ text, reason: 'needs a human or model grader' }); return; }
    if (rs.some((r) => r.passed === false)) expectations.push({ text, passed: false, evidence: rs.map((r) => r.evidence).join(' / '), auto: true });
    else if (rs.some((r) => r.passed === null)) manual.push({ text, reason: rs.map((r) => r.evidence).join(' / ') });
    else expectations.push({ text, passed: true, evidence: rs.map((r) => r.evidence).join(' / '), auto: true });
  });
  const passed = expectations.filter((e) => e.passed).length;
  const t = run.transcript;
  return {
    eval_id: ev.id, eval_name: ev.name, category: ev.category ?? null, run_dir: dir,
    expectations,
    manual,
    summary: { passed, failed: expectations.length - passed, total: expectations.length, pass_rate: expectations.length ? Number((passed / expectations.length).toFixed(3)) : null, manual: manual.length },
    trace: t ? { format: t.format, approximate: t.approximate, finalizeCalls: t.finalize.length, firstFinalize: t.finalize[0]?.status ?? null, repairRounds: repairRounds(t.finalize), errorCodes: t.finalize.flatMap((f) => f.codes) } : null,
    files: { figs: run.figs.map((f) => f.file), receipts: run.receipts.map((x) => x.file), diffs: run.diffs.map((x) => x.file) },
  };
}

export function gradeAll(runRoot, { evalsFile, only, write = true } = {}) {
  const doc = loadEvals(evalsFile);
  const results = [];
  const missing = [];
  for (const ev of doc.evals) {
    if (only !== undefined && String(ev.id) !== String(only)) continue;
    const dir = findEvalDir(runRoot, ev);
    if (!dir) { missing.push(ev.id); continue; }
    for (const leaf of runLeaves(dir)) {
      const g = gradeRun(ev, leaf.dir);
      g.config = leaf.config;
      if (write) writeFileSync(path.join(leaf.dir, 'grading.json'), JSON.stringify(g, null, 2) + '\n');
      results.push(g);
    }
  }
  return { results, missing };
}

// ---------- CLI ----------
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  const flags = {}; const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--evals' || a === '--eval') flags[a.slice(2)] = argv[++i];
    else if (a.startsWith('--')) flags[a.slice(2)] = true;
    else pos.push(a);
  }
  if (!pos[0] || flags.help) {
    process.stdout.write('usage: node scripts/tuning/grade.mjs <runDir> [--evals evals/evals.json] [--eval <id>] [--json] [--no-write]\n');
    process.exit(pos[0] ? 0 : 2);
  }
  const { results, missing } = gradeAll(path.resolve(pos[0]), { evalsFile: flags.evals ? path.resolve(flags.evals) : undefined, only: flags.eval, write: !flags['no-write'] });
  if (flags.json) process.stdout.write(JSON.stringify({ results, missing }) + '\n');
  else {
    for (const g of results) {
      const s = g.summary;
      process.stdout.write(`${String(g.eval_id).padStart(3)} ${g.eval_name.padEnd(44)} ${g.config.padEnd(13)} auto ${s.passed}/${s.total}  manual ${s.manual}${g.trace ? `  finalize ${g.trace.finalizeCalls} (first ${g.trace.firstFinalize}, repairs ${g.trace.repairRounds})` : ''}\n`);
      for (const e of g.expectations.filter((x) => !x.passed)) process.stdout.write(`      ✗ ${e.text}\n        ${e.evidence}\n`);
    }
    if (missing.length) process.stdout.write(`no run directory for ${missing.length} eval(s)${missing.length <= 12 ? `: ${missing.join(', ')}` : ''}\n`);
  }
}
