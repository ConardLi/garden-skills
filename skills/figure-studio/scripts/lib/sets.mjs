// One look across a set of figures: the style lock and the set check.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { produce, receiptOf, compactReceipt, VERSION } from './engine.mjs';
import { pickBrandMarks } from '../core/brand-marks.mjs';
import { readBrandFile } from './brand-source.mjs';
import { nodeColors } from './style.mjs';
import { KINDS } from './style.mjs';
import { round } from './util.mjs';
import { normalizeText } from './text.mjs';

export async function lockCommand(ctx, flags) {
  const style = flags.style ?? ctx.lock?.style;
  if (!style) throw new Error('lock needs --style <id>');
  const p = produce(ctx.raw, { ...ctx.common, style, lock: null, prefer: ctx.kept?.[`${style}@${ctx.mediumId}`] ?? null });
  if (!p.ok && !flags.force) return { locked: false, why: 'the figure does not pass its gates; lock a figure that passes, or use --force', receipt: compactReceipt(receiptOf(p, { name: ctx.base })) };
  const theme = p.result.theme;
  const lock = {
    schema: 1, tool: `figure-studio ${VERSION}`, lockedFrom: `${ctx.base}`, style: p.styleId, medium: p.medium.id, seed: ctx.common.seed,
    typeScale: Object.fromEntries(Object.entries(theme.type).map(([role, t]) => [role, round(t.size, 2)])),
    fonts: Object.fromEntries(Object.entries(theme.type).map(([, t]) => [t.key, { latin: t.latinName, cjk: p.env[t.key]?.cjk ? p.env[t.key].cjkName : null, cjkVersion: p.env[t.key]?.cjkVersion ?? null, mode: t.mode }])),
    shapes: Object.fromEntries(KINDS.map((k) => [k, p.resolved.style.shape[k]])),
    roles: Object.fromEntries(KINDS.map((k) => { const c = nodeColors(theme, { kind: k }); return [k, { fill: c.fill, stroke: c.stroke, text: c.text }]; })),
    focal: { ...theme.colors.focal },
  };
  writeFileSync(ctx.lockFile, JSON.stringify(lock, null, 2) + '\n');
  return { locked: true, file: ctx.lockFile, style: lock.style, medium: lock.medium, labelSize: lock.typeScale.label, note: 'Figures finalized next to this file now use this style, medium, seed and label size by default. Use --no-lock to ignore it.' };
}

// Every figure of a set must share style, medium, label size and the meaning of its kinds.
export async function setCheck(files, flags = {}) {
  if (files.length < 2) throw new Error('set check needs at least two structure files');
  const dir = path.dirname(path.resolve(files[0]));
  const lockFile = typeof flags.lock === 'string' ? path.resolve(flags.lock) : path.join(dir, 'style.lock.json');
  const lock = existsSync(lockFile) ? JSON.parse(readFileSync(lockFile, 'utf8')) : null;
  const out = [];
  const D = (code, severity, subject, message, evidence, fixes = []) => out.push({ code, gate: 'set', severity, subject, message, evidence, fixes });
  if (!lock && !flags.style) D('set/no-lock', 'error', 'style.lock.json', 'There is no style.lock.json next to the first figure, and no --style was given.', { expected: lockFile }, [{ op: 'lock', command: 'node scripts/fig.mjs lock <first.fig.json> --style <id> --medium <id>' }]);
  const style = flags.style ?? lock?.style, medium = flags.medium ?? lock?.medium ?? 'doc.inline';
  const figures = [];
  if (style) {
    for (const file of files) {
      let raw = JSON.parse(readFileSync(file, 'utf8'));
      try { raw = pickBrandMarks(raw, readBrandFile(path.dirname(path.resolve(file))).marks); } catch { /* drawn without brand marks */ }
      const p = produce(raw, { style, medium, seed: lock?.seed ?? 1, lock, dirs: [path.join(path.dirname(path.resolve(file)), 'styles')].filter(existsSync) });
      figures.push({ file, p, raw });
    }
    const sizes = figures.filter((f) => f.p.result).map((f) => ({ file: path.basename(f.file), label: round(f.p.result.theme.labelSize, 2), note: round(f.p.result.theme.type.note.size, 2) }));
    if (new Set(sizes.map((s) => s.label)).size > 1) {
      const smallest = Math.min(...sizes.map((s) => s.label));
      D('set/label-size', 'error', 'set', `Label sizes differ across the set (${sizes.map((s) => `${s.file}: ${s.label}`).join(', ')}).`, { sizes, smallest },
        [{ op: 'lock', hint: `lock the figure that needs the smallest size (${smallest}) so the others follow it` }, { op: 'shorten', hint: 'or shorten the crowded figure until it fits at the larger size' }]);
    }
    // The same thing should not be a module in one figure and data in the next.
    const seen = new Map();
    for (const f of figures) for (const n of f.p.fig?.nodes ?? []) {
      const key = normalizeText(n.label).toLowerCase();
      if (!key) continue;
      const prev = seen.get(key);
      if (prev && prev.kind !== n.kind) D('set/kind-mismatch', 'warn', `node:${n.id}`, `"${n.label}" is a ${prev.kind} in ${prev.file} and a ${n.kind} in ${path.basename(f.file)}; it will change shape or colour between figures.`, { label: n.label, kinds: [prev.kind, n.kind] }, [{ op: 'set-kind', target: n.id, value: prev.kind }]);
      else if (!prev) seen.set(key, { kind: n.kind, file: path.basename(f.file) });
    }
    const focalCounts = figures.map((f) => (f.p.fig?.nodes ?? []).filter((n) => n.focal).length);
    if (focalCounts.some((c) => c === 0) && focalCounts.some((c) => c > 0)) D('set/focal-uneven', 'warn', 'set', 'Some figures mark a focal node and others do not.', { focalCounts }, []);
  }
  const perFigure = figures.map((f) => ({ file: f.file, status: f.p.status, errors: f.p.diagnostics.filter((d) => d.severity === 'error').map((d) => ({ code: d.code, subject: d.subject, message: d.message })), labelSize: f.p.result ? round(f.p.result.theme.labelSize, 2) : null }));
  const failed = out.some((d) => d.severity === 'error') || perFigure.some((f) => f.status === 'fail');
  return { status: failed ? 'fail' : 'pass', style, medium, lock: lock ? lockFile : null, figures: perFigure, diagnostics: out };
}
