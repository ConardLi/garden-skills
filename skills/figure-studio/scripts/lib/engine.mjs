// One call from a structure file to a checked, rendered figure.
// The command line, the tests and the viewer build all go through here.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { hasErrors, figStats } from './ir.mjs';
import { normalizeAnyFig } from '../families/registry.mjs';
import { loadStyle, loadMedium, loadFontEnv, listStyles, SKILL_DIR } from './store.mjs';
import { solve, serializeScene, variantKey } from './solve.mjs';
import { runGates, gateStatus, GATES } from './check.mjs';
import { renderSvg } from './render.mjs';
import { toMm } from './style.mjs';
import { round } from './util.mjs';
import { displacementDiagnostics, subrunsOf } from './run.mjs';
import { legendWanted } from './legend.mjs';

export const VERSION = JSON.parse(readFileSync(path.join(SKILL_DIR, 'manifest.json'), 'utf8')).version;

// Three styles from different families that the medium accepts.
export function pickStyles(medium, { count = 3, dirs = [] } = {}) {
  const all = listStyles({ dirs });
  const allow = medium.fonts?.allow ?? ['sans', 'serif', 'mono', 'hand'];
  const ok = (s) => (s.family !== 'hand' || allow.includes('hand')) && !(medium.fonts?.text === 'live' && s.family === 'hand');
  // The medium's own list comes first: different families where it offers
  // them, then the rest of its list, and only then anything else that fits.
  const listed = (medium.styles ?? []).map((id) => all.find((s) => s.id === id)).filter(Boolean).filter(ok);
  const others = all.filter((s) => !listed.includes(s)).filter(ok).filter((s) => !(medium.group === 'paper' && s.dark));
  const picked = [];
  for (const s of listed) if (picked.length < count && !picked.some((p) => p.family === s.family)) picked.push(s);
  for (const s of [...listed, ...others]) if (picked.length < count && !picked.includes(s)) picked.push(s);
  return picked.map((s) => s.id);
}

// opts: { style, medium, seed, dirs, width, maxHeight, mediumsFile, prefer, showTitle, cjk, lock }
export function produce(raw, opts = {}) {
  const { fig, diagnostics: structDiagnostics } = normalizeAnyFig(raw);
  const medium = loadMedium(opts.medium ?? 'doc.inline', { extraFile: opts.mediumsFile, width: opts.width, maxHeight: opts.maxHeight });
  if (!fig || hasErrors(structDiagnostics)) {
    const { status, gates } = gateStatus(structDiagnostics);
    return { ok: false, fig, medium, styleId: opts.style, diagnostics: structDiagnostics, status, gates, stage: 'struct' };
  }
  const resolved = loadStyle(opts.style, { dirs: opts.dirs });
  const { env, notes: fontNotes } = loadFontEnv(resolved.style, { cjk: opts.cjk !== false });
  const lockedSize = opts.labelSize ?? (opts.lock?.typeScale?.label && opts.lock.medium === medium.id && opts.lock.style === resolved.style.id ? opts.lock.typeScale.label : null);
  const legend = opts.legend ?? legendWanted(raw, medium);
  const result = solve(fig, resolved, medium, { fonts: env, prefer: opts.prefer ?? null, showTitle: opts.showTitle, labelSize: lockedSize, only: opts.only ?? null, legend });
  const rendered = renderSvg(result.scene, result.theme, fig, { seed: opts.seed ?? 1, lang: fig.lang ?? undefined, transparent: opts.transparent });
  const extra = [...(opts.extraDiagnostics ?? []), ...displacementDiagnostics(rendered, result, resolved, medium)];
  if (opts.lock) extra.push(...lockDrift(opts.lock, resolved, result, env, medium));
  const usedCjk = (fig.nodes || []).some((n) => /[\u2e80-\u9fff]/.test((n.label || '') + (n.note ?? ''))) || /[\u2e80-\u9fff]/.test(fig.title || '');
  const { diagnostics, geometry } = runGates({ fig, scene: result.scene, theme: result.theme, medium, fit: result.fit, structDiagnostics, env: { fontNotes: usedCjk ? fontNotes : [] }, extra });
  const { status, gates } = gateStatus(diagnostics);

  // C4 drilldown sub-scenes, so the viewer can navigate down and back.
  const subruns = subrunsOf(fig, medium, (subRaw, mediumId) => produce(subRaw, { ...opts, medium: mediumId, lock: null, prefer: null }));

  return { ok: status === 'pass', stage: 'done', fig, medium, styleId: resolved.style.id, resolved, env, result, rendered, subruns, diagnostics, geometry, status, gates };
}

function lockDrift(lock, resolved, result, env, medium) {
  const out = [];
  const D = (message, evidence) => out.push({ code: 'style/lock-drift', gate: 'style', severity: 'error', subject: 'style.lock.json', message, evidence, fixes: [{ op: 'relock', command: 'node scripts/fig.mjs lock <fig.json> --style <id> --medium <id>' }] });
  if (lock.style && lock.style !== resolved.style.id) D(`The set is locked to style "${lock.style}" but this figure uses "${resolved.style.id}".`, { locked: lock.style, used: resolved.style.id });
  for (const [key, f] of Object.entries(lock.fonts ?? {})) {
    const now = env[key];
    if (f.cjk && !now?.cjk) D(`The set was locked with the ${f.cjk} handwriting font, which is not installed here.`, { font: f.cjk });
  }
  for (const [kind, shape] of Object.entries(lock.shapes ?? {})) {
    if (resolved.style.shape[kind] && resolved.style.shape[kind] !== shape) D(`"${kind}" was a ${shape} when the set was locked and is now a ${resolved.style.shape[kind]}.`, { kind, locked: shape, now: resolved.style.shape[kind] });
  }
  if (lock.typeScale && lock.medium === medium.id && Math.abs(lock.typeScale.label - result.theme.labelSize) > 0.01) {
    out.push({ code: 'style/lock-size', gate: 'style', severity: 'warn', subject: 'style.lock.json', message: `Labels are ${round(result.theme.labelSize, 2)} ${medium.unit} here and ${lock.typeScale.label} in the locked set.`, evidence: { locked: lock.typeScale.label, now: round(result.theme.labelSize, 2) }, fixes: [{ op: 'shorten', hint: 'so this figure fits at the set size' }, { op: 'split-figure' }] });
  }
  return out;
}

// The receipt: what was made, which gates ran, what failed and how to repair it.
export function receiptOf(p, { outputs = {}, name = null, visual = 'not-reviewed' } = {}) {
  const r = p.result;
  const base = {
    schema: 1, tool: 'figure-studio', version: VERSION, name,
    status: p.status, medium: p.medium.id, style: p.styleId, gates: p.gates,
  };
  if (p.stage === 'struct') return { ...base, stage: 'struct', diagnostics: p.diagnostics, checks: { automated: ['struct'], visual: 'not-reviewed' } };
  const scene = r.scene;
  return {
    ...base,
    figure: {
      width: scene.width, height: scene.height, unit: p.medium.unit, widthMm: round(toMm(scene.width, p.medium.unit), 1), heightMm: round(toMm(scene.height, p.medium.unit), 1),
      labelSize: round(r.theme.labelSize, 2), smallestText: round(Math.min(...Object.values(r.theme.type).map((t) => t.size)), 2), density: r.theme.density,
      pattern: scene.pattern, flow: scene.flow, bands: scene.bands, ...figStats(p.fig),
      ...(p.fig.requirements ? { requirements: ledgerSummary(p.fig.requirements) } : {}),
    },
    layout: { chosen: variantKey(r.variant), reason: r.reason, candidates: r.candidates, auto: autoLayout(r, scene, p.diagnostics, p.medium) },
    fonts: { used: p.rendered.fonts, outlinedGlyphs: p.rendered.outlinedGlyphs, liveFallbackRuns: p.rendered.liveFallbackRuns },
    pen: { tool: r.theme.pen.tool, maxDisplacement: p.rendered.maxDisplacement, limit: round(r.theme.limits.maxDisplacement, 2) },
    mediumNote: p.medium.status === 'verified' ? null : { status: p.medium.status, caveat: p.medium.caveat ?? null },
    checks: { automated: GATES, visual },
    diagnostics: p.diagnostics,
    outputs,
  };
}

// What the engine already tried on its own, and what is still off after the
// best of it, so a repair starts from the layout, not from cutting content.
const IDEAS = [
  [(t, v) => t === 'wt', () => 'ordered by edge weight'],
  [(t) => t === 'tr', () => 'mirrored the tie order'],
  [(t) => t.startsWith('t-'), (t) => `reordered within tiers (${t.slice(2)})`],
  [(t) => t === 'grid', () => 'packed boxes into grids'],
  [(t) => /^s\d/.test(t), (t) => `fitted to a ${t.slice(1)} px width`],
  [(t) => /^f\d/.test(t), () => 'ran the time scale across the window'],
  [(t) => /^b[\d.]/.test(t), () => 'widened the board'],
  [(t) => /^c\d/.test(t), (t) => `${t.slice(1)} column(s) of panels`],
  [(t) => t === 'tp', () => 'turned the panels'],
  [(t) => /^d\d/.test(t), (t) => `${t.slice(1)} column(s) of domains`],
  [(t) => t === 'right', () => 'all branches on one side'],
];
function autoLayout(r, scene, diagnostics, medium) {
  const keys = (r.considered ?? (r.candidates ?? []).map((c) => c.variant)).filter(Boolean);
  const flow0 = String(keys[0] ?? variantKey(r.variant)).split('/')[0];
  const tried = new Set();
  for (const key of keys) {
    const [flow, w, ...rest] = String(key).split('/');
    if (flow !== flow0) tried.add(`turned to flow ${flow}`);
    const wrap = Number(String(w ?? 'w1').slice(1)) || 1;
    if (wrap > 1) tried.add(`folded into ${wrap} rows${rest.includes('z') ? ' (Z)' : rest.includes('s') ? ' (S)' : ''}`);
    for (const t of rest) for (const [test, say] of IDEAS) if (test(t)) tried.add(say(t));
  }
  if (scene.breaks?.length) tried.add(`cut ${scene.breaks.length} long gap(s) out of the time axis`);
  if (!medium?.unbounded && (r.fit?.sizesTried?.length ?? 0) > 1) tried.add(`label sizes down to ${r.fit.sizesTried[r.fit.sizesTried.length - 1]}`);
  if (r.reason === 'kept the layout chosen last time') tried.add('kept the layout chosen last time (run with --relayout to try the others)');
  const folded = new Map();
  for (const d of diagnostics ?? []) {
    if (d.severity !== 'error' && d.severity !== 'warn') continue;
    if (!/^(geom|medium|screen)\//.test(d.code)) continue;
    const f = folded.get(d.code) ?? { code: d.code, count: 0, severity: d.severity, evidence: d.evidence };
    f.count++;
    folded.set(d.code, f);
  }
  const stillOff = [...folded.values()].sort((a, b) => (a.severity === 'error' ? 0 : 1) - (b.severity === 'error' ? 0 : 1) || b.count - a.count)
    .map((f) => ({ code: f.code, count: f.count, ...(f.code === 'screen/first-screen-legibility' ? { detail: `labels open at ${f.evidence.effectiveLabel} px, need ${f.evidence.min}` }
      : f.code === 'screen/first-screen-measured' ? { detail: `measured at 1600×1000: labels ${f.evidence.labelPx} px, ${Math.round((f.evidence.visible ?? 0) * 100)}% of the figure in view` } : {}) }));
  const list = [...tried];
  const said = (o) => `${o.code}${o.count > 1 ? ` ×${o.count}` : ''}${o.detail ? ` (${o.detail})` : ''}`;
  const same = keys.length > 1 && (r.candidates?.length ?? 0) <= 1 ? ` (${keys.length} orderings tried came out the same)` : '';
  const summary = `${list.length ? `Tried automatically: ${list.join('; ')}${same}.` : keys.length > 1 ? `Tried ${keys.length} orderings automatically; they came out the same.` : 'Only one arrangement applies here.'} ${stillOff.length ? `Still off after the best of them: ${stillOff.map(said).join(', ')}. Try a layout intent (layout.wrap, near, side, axis.breaks, views) before cutting content.` : 'Nothing left to fix in the layout.'}`;
  return { tried: list, stillOff, summary };
}

// Repairs that change the layout come first; ones that cut content last.
const FIX_ORDER = { 'layout-intent': 0, flow: 1, reorder: 1, set: 1, 'set-side': 1, 'add-views': 2, medium: 3, shorten: 4, 'move-to-caption': 5, 'remove-label': 6, 'remove-edge': 7, 'split-figure': 8 };
const layoutFirst = (fixes) => (Array.isArray(fixes) ? fixes.map((f, i) => [f, i]).sort((a, b) => (FIX_ORDER[a[0].op] ?? 3) - (FIX_ORDER[b[0].op] ?? 3) || a[1] - b[1]).map(([f]) => f) : fixes);

// Asked for, shown, and left out on purpose (with the reason).
function ledgerSummary(list) {
  return {
    total: list.length,
    shown: list.filter((r) => r.status === 'shown').length,
    missing: list.filter((r) => r.status === 'missing' || r.status === 'partial').map((r) => r.need),
    dropped: list.filter((r) => r.status === 'dropped').map((r) => ({ need: r.need, reason: r.dropped })),
  };
}

// What the model reads on stdout: status, every error in full, warnings folded by rule.
export function compactReceipt(receipt) {
  const errors = receipt.diagnostics.filter((d) => d.severity === 'error').map((d) => ({ ...d, fixes: layoutFirst(d.fixes) }));
  const warns = receipt.diagnostics.filter((d) => d.severity === 'warn');
  const folded = new Map();
  for (const w of warns) { const f = folded.get(w.code) ?? { code: w.code, count: 0, first: w.message, subject: w.subject, fixes: layoutFirst(w.fixes) }; f.count++; folded.set(w.code, f); }
  return {
    status: receipt.status, medium: receipt.medium, style: receipt.style, gates: receipt.gates,
    figure: receipt.figure ? { size: `${receipt.figure.width} × ${receipt.figure.height} ${receipt.figure.unit}`, mm: `${receipt.figure.widthMm} × ${receipt.figure.heightMm}`, labelSize: receipt.figure.labelSize, layout: receipt.layout.chosen, ...(receipt.figure.requirements ? { requirements: receipt.figure.requirements } : {}) } : undefined,
    errors, warnings: [...folded.values()],
    ...(receipt.layout?.auto ? { layoutNote: receipt.layout.auto.summary } : {}),
    ...(receipt.firstScreen ? { firstScreen: receipt.firstScreen } : {}),
    note: receipt.mediumNote?.caveat ?? undefined, outputs: receipt.outputs, repository: receipt.repository,
    ...(receipt.brands ? { brands: receipt.brands } : {}),
    visual: receipt.checks.visual,
  };
}

export { serializeScene, variantKey };
