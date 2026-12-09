#!/usr/bin/env node
// Figure Studio command line. Zero dependencies; Node 18+.
//
//   fig.mjs finalize <fig.json> [--medium M] [--style S | --styles a,b | --styles auto3] [--to svg,png,pdf,...]
//   fig.mjs sheet    <fig.json> [--styles all|a,b,c] [--medium M]
//   fig.mjs export   <fig.json> --to svg,pdf,png,html,pptx,drawio,excalidraw
//   fig.mjs preview  <fig.json> [out.html]
//   fig.mjs review   <fig.json>
//   fig.mjs diff     <base.fig.json> <head.fig.json>
//   fig.mjs guide "<scenario>" | doctor | styles | mediums | fonts | lock | set check | style extract | import
import { readFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const lib = (name) => import(new URL(`./lib/${name}.mjs`, import.meta.url));
const mod = (rel) => import(new URL(`./${rel}.mjs`, import.meta.url));
const { atomicWriteFile } = await mod('core/atomic-io');

// ---------- arguments ----------
const FLAGS_WITH_VALUE = new Set(['medium', 'style', 'styles', 'to', 'out', 'seed', 'width', 'max-height', 'mediums', 'styles-dir', 'name', 'from', 'base', 'title', 'dpi', 'lock', 'columns', 'scale', 'repo-root', 'port', 'dir', 'brands-from']);
function parseArgs(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const eq = a.indexOf('=');
    const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (eq > 0) flags[key] = a.slice(eq + 1);
    else if (FLAGS_WITH_VALUE.has(key)) { if (i + 1 >= argv.length) fail(`--${key} needs a value`); flags[key] = argv[++i]; }
    else flags[key] = true;
  }
  return { pos, flags };
}
function fail(message, code = 2) { process.stderr.write(`figure-studio: ${message}\n`); process.exit(code); }
const print = (v) => process.stdout.write((typeof v === 'string' ? v : JSON.stringify(v, null, 2)) + '\n');
const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// Staged + fsynced + renamed; refuses to write through symlinks or hard links.
function atomicWrite(file, data) { atomicWriteFile(file, data); }

class UsageError extends Error { constructor(m) { super(m); this.exitCode = 2; } }
function readFig(file) {
  if (!file) throw new UsageError('give a structure file, e.g. fig.mjs finalize method.fig.json');
  if (!existsSync(file)) throw new UsageError(`no such file: ${file}`);
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (err) { throw new UsageError(`${file} is not valid JSON: ${err.message}`); }
  const dir = path.dirname(path.resolve(file));
  const base = path.basename(file).replace(/\.fig\.json$|\.json$/i, '');
  return { raw, dir, base };
}

// v2 figures go to the screen unless told otherwise: one interactive reader file.
const isV2 = async (raw) => { const { isSchemaV1Only } = await mod('core/schema'); return !isSchemaV1Only(raw) && raw?.schema !== 1; };

// Declared source evidence is checked against the pinned commit before anything
// is drawn. Only verified paths, line ranges and snippets reach the reader.
async function verifyEvidence(raw, flags) {
  const repo = await mod('repo/verify');
  if (!repo.hasDeclaredEvidence(raw)) {
    if (flags['repo-root']) return { raw, repo: { ok: true, diagnostics: [{ code: 'repo/no-evidence', severity: 'info', subject: 'fig', message: '--repo-root was given but no element declares "sources"; nothing to verify.' }] } };
    return { raw, repo: null };
  }
  const v = repo.verifyRepositorySources(raw, flags['repo-root']);
  return { raw: v.ok ? repo.attachVerifiedEvidenceToRaw(raw, v) : raw, repo: v };
}

const offline = (flags) => !!flags.offline || !!process.env.FIG_OFFLINE;
async function withBrands(raw, dir, flags) {
  const { attachBrands } = await lib('brand-source');
  return attachBrands(raw, dir, { offline: offline(flags), from: typeof flags['brands-from'] === 'string' ? flags['brands-from'] : null });
}

// A brand name that matched nothing gets the close names Simple Icons has.
function hintBrands(p, ctx) {
  const missing = new Map((ctx.brands?.missing ?? []).map((m) => [m.name, m.suggestions ?? []]));
  for (const d of p?.diagnostics ?? []) {
    if (d.code !== 'brand/not-found') continue;
    const near = missing.get(d.evidence?.brand) ?? [];
    if (near.length) {
      d.message = d.message.replace(/ Add it with: .*$/, ` Did you mean ${near.slice(0, 3).map((x) => `"${x}"`).join(', ')}? Write that name instead.`);
      d.evidence = { ...d.evidence, suggestions: near };
      d.fixes = [{ op: 'set', target: `brand "${d.evidence.brand}"`, value: near[0] }, ...(d.fixes ?? [])];
    } else if (ctx.brands?.note) d.message += ' Simple Icons was not reachable this time; run that command when online, or pass --brands-from <simple-icons package>.';
  }
  return p;
}

function repoFailure(v, name) {
  return { status: 'fail', stage: 'repo', name, diagnostics: v.diagnostics, next: 'Fix the cited paths, line ranges or repository revision (or pass --repo-root <dir>), then run again.' };
}

async function context(file, flags) {
  const read = readFig(file);
  const { dir, base } = read;
  const evidence = await verifyEvidence(read.raw, flags);
  // Brand marks the figure names come from the project brand file (fetched into it once).
  const brands = await withBrands(evidence.raw, dir, flags);
  const raw = brands.raw;
  const v2 = await isV2(raw);
  const store = await lib('store');
  const styleLib = await lib('style');
  const outDir = path.resolve(flags.out ?? path.join(dir, 'out'));
  const lockFile = typeof flags.lock === 'string' ? path.resolve(flags.lock) : path.join(dir, 'style.lock.json');
  const lock = !flags['no-lock'] && existsSync(lockFile) ? JSON.parse(readFileSync(lockFile, 'utf8')) : null;
  const dirs = [flags['styles-dir'], path.join(dir, 'styles')].filter((d) => d && existsSync(d));
  const mediumId = flags.medium ?? lock?.medium ?? (v2 ? 'web.interactive' : 'doc.inline');
  const mediumBase = store.loadMedium(mediumId, { extraFile: flags.mediums });
  const common = {
    medium: mediumId, dirs, mediumsFile: flags.mediums, seed: flags.seed !== undefined ? Number(flags.seed) : lock?.seed ?? 1,
    width: flags.width ? styleLib.parseLength(flags.width, mediumBase.unit) : undefined,
    maxHeight: flags['max-height'] ? styleLib.parseLength(flags['max-height'], mediumBase.unit) : undefined,
    showTitle: flags.title === 'on' ? true : flags.title === 'off' ? false : undefined,
    transparent: !!flags.transparent, lock,
  };
  const layoutFile = path.join(dir, `${base}.layout.json`);
  const kept = !flags.relayout && existsSync(layoutFile) ? JSON.parse(readFileSync(layoutFile, 'utf8')) : null;
  return { raw, dir, base, outDir, lock, lockFile, dirs, common, layoutFile, kept, store, mediumId, v2, repo: evidence.repo, brands: brands.report, file: path.resolve(file) };
}

// ---------- writing a figure in the requested formats ----------
const viewerOpts = (ctx) => ({ kept: ctx.kept ?? null, source: path.relative(process.cwd(), ctx.file) || path.basename(ctx.file) });

// viewer: { kept, source } for the HTML viewer, so the page re-solves other
// combinations with the same kept layouts and can print the matching command.
// `studio` and `reader` are old names of `html`: the authoring workbench and
// the reader are one page now. `studio` goes away in the next minor version.
function htmlAliases(formats, notes) {
  const out = [];
  for (const f of formats) {
    const g = f === 'studio' || f === 'reader' ? 'html' : f;
    if (f === 'studio') {
      notes.push({ format: 'studio', note: 'merged into html: wrote <name>.html, the one viewer that also changes style and format. Use --to html; studio goes away in the next version.' });
      if (!htmlAliases.warned) { htmlAliases.warned = true; process.stderr.write('figure-studio: --to studio is now --to html (one viewer for reading and adjusting); writing <name>.html. studio goes away in the next version.\n'); }
    }
    if (!out.includes(g)) out.push(g);
  }
  return out;
}

async function writeFormats(p, formats, outDir, stem, flags, raw = null, dirs = [], viewer = {}) {
  const outputs = {};
  const notes = [];
  formats = htmlAliases(formats, notes);
  const scene = p.result.scene, unit = p.medium.unit;
  const svg = p.rendered.svg;
  for (const f of formats) {
    const file = path.join(outDir, `${stem}.${f}`);
    try {
      if (f === 'svg') atomicWrite(file, svg);
      else if (f === 'png' || f === 'pdf') {
        const browser = await lib('browser');
        if (!browser.findBrowser()) { notes.push({ format: f, skipped: browser.browserHint() }); continue; }
        mkdirSync(outDir, { recursive: true });
        const tmp = `${file}.tmp-${process.pid}.${f}`;
        if (f === 'pdf') browser.svgToPdf(svg, tmp, { width: scene.width, height: scene.height, unit });
        else {
          const dpi = flags.dpi ? Number(flags.dpi) : p.medium.raster?.dpi ?? 192;
          const res = browser.svgToPng(svg, tmp, { width: scene.width, height: scene.height, unit, dpi: unit === 'pt' ? dpi : 96 * (flags.scale ? Number(flags.scale) : p.medium.canvas ? 1 : 2) });
          outputs.pngPixels = res.pixels;
        }
        renameSync(tmp, file);
      } else if (f === 'html') {
        const { buildReaderHtml } = await mod('exporters/html-reader');
        const html = buildReaderHtml(p, raw, { dirs, engine: !flags['no-engine'], kept: viewer.kept ?? null, source: viewer.source ?? null });
        atomicWrite(file, html);
        notes.push({ format: 'html', bytes: Buffer.byteLength(html), engine: !flags['no-engine'] });
      } else if (f === 'pptx') {
        const { exportPptx } = await lib('export-pptx');
        const { deflateRawSync } = await import('node:zlib');
        const res = exportPptx(p, { steps: !!flags.steps, deflate: (b) => deflateRawSync(b) });
        atomicWrite(file, res.bytes);
        notes.push({ format: f, ...res.report });
      } else if (f === 'drawio') {
        const { exportDrawio } = await lib('export-drawio');
        const res = exportDrawio(p);
        atomicWrite(file, res.xml);
        notes.push({ format: f, ...res.report });
      } else if (f === 'excalidraw') {
        const { exportExcalidraw } = await lib('export-excalidraw');
        const res = exportExcalidraw(p);
        atomicWrite(file, JSON.stringify(res.json, null, 1));
        notes.push({ format: f, ...res.report });
      } else { notes.push({ format: f, skipped: `unknown format "${f}"` }); continue; }
      outputs[f] = file;
    } catch (err) { notes.push({ format: f, failed: err.message }); }
  }
  return { outputs, notes };
}

async function stylesFor(flags, ctx, engine) {
  const medium = ctx.store.loadMedium(ctx.mediumId, { extraFile: flags.mediums });
  if (flags.style) return { ids: [flags.style], multi: false };
  // The reader switches styles in the page, so a screen figure needs one run.
  if (!flags.styles && !ctx.lock?.style && medium.unbounded) return { ids: [medium.styles?.[0] ?? 'product-light'], multi: false };
  if (flags.styles && flags.styles !== 'auto3') {
    const ids = flags.styles === 'all' ? ctx.store.listStyles({ dirs: ctx.dirs }).map((s) => s.id) : list(flags.styles);
    return { ids, multi: ids.length > 1 };
  }
  if (!flags.styles && ctx.lock?.style) return { ids: [ctx.lock.style], multi: false };
  // --styles auto3: three styles on one comparison sheet, for when the HTML
  // cannot be opened (a chat that only shows images) or for a visual check.
  if (flags.styles === 'auto3') return { ids: engine.pickStyles(medium, { dirs: ctx.dirs }), multi: true };
  // Otherwise one style is enough, since the page's proof book shows the rest:
  // the medium's suited styles in order, keeping the first that passes.
  return { ids: engine.pickStyles(medium, { dirs: ctx.dirs }), multi: false, firstPassing: true };
}

const statusOf = (p) => (p.status === 'fail' ? 'fail' : p.diagnostics.some((d) => d.severity === 'warn') ? 'warn' : 'pass');

async function buildSheet(runs, ctx, title, flags) {
  const { sheetSvg } = await lib('compose');
  const tiles = runs.filter((r) => r.p.rendered).map(({ p }) => {
    const s = p.result.scene, px = p.medium.unit === 'pt' ? 96 / 72 : 1;
    return { svg: p.rendered.svg, width: s.width * px, height: s.height * px, vbW: s.width, vbH: s.height, label: p.styleId, sub: `${s.width} × ${s.height} ${p.medium.unit} · label ${Math.round(p.result.theme.labelSize * 100) / 100}`, status: statusOf(p) };
  });
  if (!tiles.length) return null;
  const sheet = sheetSvg(tiles, { title, columns: flags.columns ? Number(flags.columns) : undefined });
  const svgFile = path.join(ctx.outDir, `${ctx.base}.sheet.svg`);
  atomicWrite(svgFile, sheet.svg);
  const out = { svg: svgFile };
  const browser = await lib('browser');
  if (browser.findBrowser()) {
    const pngFile = path.join(ctx.outDir, `${ctx.base}.sheet.png`);
    try { browser.svgToPng(sheet.svg, pngFile, { width: sheet.width, height: sheet.height, unit: 'px', scale: 2 }); out.png = pngFile; } catch (err) { out.pngError = err.message; }
  } else out.pngSkipped = browser.browserHint();
  return out;
}

// ---------- commands ----------
const commands = {
  async finalize({ pos, flags }) {
    const ctx = await context(pos[0], flags);
    if (ctx.repo && !ctx.repo.ok) { print(JSON.stringify(repoFailure(ctx.repo, ctx.base), null, flags.json ? 0 : 2)); process.exit(1); }
    const engine = await lib('engine');
    const { ids, multi, firstPassing } = await stylesFor(flags, ctx, engine);
    const medium0 = ctx.store.loadMedium(ctx.mediumId, { extraFile: flags.mediums });
    // One figure: the viewer page (plus SVG for fixed formats). A comparison sheet: SVGs.
    const formats = list(flags.to ?? (multi ? 'svg' : medium0.unbounded ? 'html' : 'html,svg'));
    let runs = [];
    for (const style of ids) {
      const prefer = ctx.kept?.[`${style}@${ctx.mediumId}`] ?? null;
      let p;
      try { p = hintBrands(engine.produce(ctx.raw, { ...ctx.common, style, prefer }), ctx); } catch (err) { fail(err.message); }
      runs.push({ style, p });
      if (p.stage === 'struct') break; // structure errors are the same for every style
      if (firstPassing && p.ok) break;
    }
    let styleChoice = null;
    if (firstPassing) {
      const chosen = runs.find((r) => r.p.ok) ?? runs[0];
      styleChoice = { picked: chosen.style, tried: runs.map((r) => ({ style: r.style, status: r.p.status })) };
      runs = [chosen];
    }
    const receipts = [];
    for (const { style, p } of runs) {
      const stem = multi ? `${ctx.base}.${style}` : ctx.base;
      let outputs = {}, notes = [];
      if (p.stage === 'done') {
        if (p.ok) {
          ({ outputs, notes } = await writeFormats(p, formats, ctx.outDir, stem, flags, ctx.raw, ctx.dirs, viewerOpts(ctx)));
          atomicWrite(path.join(ctx.outDir, `${stem}.scene.json`), JSON.stringify(engine.serializeScene(p.result.scene, { medium: p.medium.id, style: p.styleId, labelSize: p.result.theme.labelSize }), null, 1));
          outputs.scene = path.join(ctx.outDir, `${stem}.scene.json`);
          rmSync(path.join(ctx.outDir, `${stem}.failed.svg`), { force: true });
        } else {
          // A failed figure never replaces the last one that passed.
          const failed = path.join(ctx.outDir, `${stem}.failed.svg`);
          atomicWrite(failed, p.rendered.svg);
          outputs.failedPreview = failed;
          const lastGood = path.join(ctx.outDir, `${stem}.svg`);
          if (existsSync(lastGood)) outputs.lastGood = lastGood;
        }
      }
      // Screen figures: open the page in a real browser and measure its first screen.
      let firstScreen = null;
      if (p.ok && outputs.html && p.medium.unbounded && p.medium.group === 'web' && !flags['no-browser-check'] && !process.env.FIG_NO_BROWSER_CHECK) {
        const browser = await lib('browser');
        if (browser.findBrowser()) {
          try {
            firstScreen = browser.measureFirstScreen(readFileSync(outputs.html, 'utf8'), { labelSize: p.result.theme.labelSize });
            p.diagnostics.push(...(await lib('check')).measuredScreenDiagnostics(firstScreen));
          } catch (err) { firstScreen = { skipped: String(err.message).slice(0, 160) }; }
        } else firstScreen = { skipped: browser.browserHint() };
      }
      const receipt = engine.receiptOf(p, { outputs, name: ctx.base });
      if (firstScreen) receipt.firstScreen = firstScreen;
      if (notes.length) receipt.exports = notes;
      if (ctx.brands) receipt.brands = ctx.brands;
      if (ctx.repo) receipt.repository = { verified: ctx.repo.ok, revision: ctx.repo.repository?.shortRevision ?? null, sources: [...(ctx.repo.enrichedByNode?.values() ?? [])].reduce((n, l) => n + l.length, 0), diagnostics: ctx.repo.diagnostics.filter((d) => d.severity !== 'info') };
      const receiptFile = path.join(ctx.outDir, `${stem}.receipt.json`);
      atomicWrite(receiptFile, JSON.stringify(receipt, null, 1));
      receipt.outputs = { ...(receipt.outputs ?? {}), receipt: receiptFile };
      receipts.push(receipt);
    }
    // Remember the arrangement that passed, so small edits keep the layout.
    const kept = { ...(ctx.kept ?? {}) };
    let changed = false;
    for (const { style, p } of runs) if (p.ok) { kept[`${style}@${ctx.mediumId}`] = stripVariant(p.result.variant); changed = true; }
    if (changed) atomicWrite(ctx.layoutFile, JSON.stringify(kept, null, 1) + '\n');
    let sheet = null;
    if (multi && runs.some((r) => r.p.rendered)) sheet = await buildSheet(runs, ctx, `${ctx.raw.title ?? ctx.base} · ${runs[0].p.medium.name}`, flags);
    const anyPass = receipts.some((r) => r.status === 'pass');
    if (flags.json) {
      const compact = receipts.map((r) => engine.compactReceipt(r));
      const single = compact[0];
      if (styleChoice) single.styleChoice = styleChoice;
      if (!multi && !medium0.unbounded && single.outputs?.html && anyPass) single.next = 'Send the user <name>.html. In the page, Adjust (top right) shows this figure in every style and format and marks failed checks; its "Copy command" gives the fig export line for the chosen one. Run it for the submission PDF/PNG.';
      print(JSON.stringify(multi ? { status: anyPass ? 'pass' : 'fail', medium: ctx.mediumId, sheet, styles: compact, next: anyPass ? 'Show the sheet, let the user pick a style, then run finalize again with --style <id>.' : 'Repair the errors (see references/repair.md) and run finalize again.' } : single));
    } else {
      if (styleChoice && styleChoice.tried.length > 1) print(`style: ${styleChoice.picked} (tried ${styleChoice.tried.map((t) => `${t.style} ${t.status}`).join(', ')})`);
      for (const r of receipts) printHuman(r);
      if (sheet) print(`sheet: ${sheet.png ?? sheet.svg}`);
    }
    process.exit(anyPass ? 0 : 1);
  },

  async sheet({ pos, flags }) {
    const ctx = await context(pos[0], flags);
    const engine = await lib('engine');
    const ids = flags.styles && flags.styles !== 'all' ? list(flags.styles) : ctx.store.listStyles({ dirs: ctx.dirs }).map((s) => s.id);
    const runs = ids.map((style) => ({ style, p: hintBrands(engine.produce(ctx.raw, { ...ctx.common, style, lock: null }), ctx) }));
    if (runs[0].p.stage === 'struct') { print(engine.compactReceipt(engine.receiptOf(runs[0].p))); process.exit(1); }
    const sheet = await buildSheet(runs, ctx, `${ctx.raw.title ?? ctx.base} · ${runs[0].p.medium.name}`, flags);
    const summary = { sheet, styles: runs.map(({ style, p }) => ({ style, status: p.status, errors: p.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code) })) };
    print(flags.json ? JSON.stringify(summary) : summary);
  },

  async export({ pos, flags }) {
    const ctx = await context(pos[0], flags);
    if (ctx.repo && !ctx.repo.ok) { print(JSON.stringify(repoFailure(ctx.repo, ctx.base), null, flags.json ? 0 : 2)); process.exit(1); }
    const engine = await lib('engine');
    const style = flags.style ?? ctx.lock?.style ?? (ctx.store.loadMedium(ctx.mediumId, { extraFile: flags.mediums }).unbounded ? ctx.store.loadMedium(ctx.mediumId).styles?.[0] : undefined);
    if (!style) fail('export needs --style <id> (or a style.lock.json next to the figure)');
    const formats = list(flags.to ?? 'svg');
    const prefer = ctx.kept?.[`${style}@${ctx.mediumId}`] ?? null;
    const p = hintBrands(engine.produce(ctx.raw, { ...ctx.common, style, prefer }), ctx);
    if (!p.ok && !flags.force) {
      print(JSON.stringify(engine.compactReceipt(engine.receiptOf(p, { name: ctx.base }))));
      fail('the figure does not pass its gates; nothing was exported. Repair it, or pass --force to export anyway.', 1);
    }
    const { outputs, notes } = await writeFormats(p, formats, ctx.outDir, ctx.base, flags, ctx.raw, ctx.dirs, viewerOpts(ctx));
    print(JSON.stringify({ status: p.status, forced: !p.ok || undefined, outputs, exports: notes }, null, flags.json ? 0 : 2));
  },

  async review({ pos, flags }) {
    const ctx = await context(pos[0], flags);
    const engine = await lib('engine');
    const style = flags.style ?? ctx.lock?.style;
    if (!style) fail('review needs --style <id> (or a style.lock.json next to the figure)');
    const p = hintBrands(engine.produce(ctx.raw, { ...ctx.common, style, prefer: ctx.kept?.[`${style}@${ctx.mediumId}`] ?? null }), ctx);
    if (p.stage === 'struct') { print(JSON.stringify(engine.compactReceipt(engine.receiptOf(p)))); process.exit(1); }
    const { reviewSvg } = await lib('compose');
    const scene = p.result.scene;
    const sheet = reviewSvg({ svg: p.rendered.svg, width: scene.width, height: scene.height, unit: p.medium.unit, dense: densest(scene), name: ctx.base, medium: p.medium.id, style: p.styleId, status: statusOf(p) });
    const svgFile = path.join(ctx.outDir, `${ctx.base}.review.svg`);
    atomicWrite(svgFile, sheet.svg);
    const out = { svg: svgFile };
    const browser = await lib('browser');
    if (browser.findBrowser()) { const png = path.join(ctx.outDir, `${ctx.base}.review.png`); browser.svgToPng(sheet.svg, png, { width: sheet.width, height: sheet.height, unit: 'px', scale: 2 }); out.png = png; }
    else out.pngSkipped = browser.browserHint();
    print(JSON.stringify({ status: p.status, review: out, look: ['small text at final size', 'line joins and arrow tips in the zoomed area', 'categories still distinct in greyscale and in the three simulations'], then: 'Fix what you see by editing the structure file only, then finalize again. Report automated checks and visual review separately.' }, null, flags.json ? 0 : 2));
  },

  async diff({ pos, flags }) {
    if (pos.length < 2) fail('usage: fig.mjs diff <base.fig.json> <head.fig.json> [--style S] [--medium M] [--out DIR] [--exit-code]');
    const baseRead = readFig(pos[0]);
    baseRead.raw = (await withBrands(baseRead.raw, baseRead.dir, flags)).raw;
    const ctx = await context(pos[1], flags);
    const engine = await lib('engine');
    const d = await lib('diff');
    const { createHash } = await import('node:crypto');
    const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
    const report = d.compareFigures(baseRead.raw, ctx.raw);
    if (!report.comparable) {
      print({ status: 'fail', stage: 'diff', message: `The two files are different kinds of figure ("${baseRead.raw.kind ?? baseRead.raw.pattern}" and "${ctx.raw.kind ?? ctx.raw.pattern}"); a diff aligns elements of one figure across versions.` });
      process.exit(1);
    }
    // A calm light style by default: the change colours should be the only accents.
    const style = flags.style ?? ctx.lock?.style ?? 'editorial-hairline';
    const opts = { ...ctx.common, style, lock: null };
    const before = engine.produce(baseRead.raw, opts);
    const after = engine.produce(ctx.raw, opts);
    for (const [side, p, file] of [['base', before, pos[0]], ['head', after, pos[1]]]) {
      if (p.stage === 'struct') { print({ status: 'fail', stage: 'struct', side, file, receipt: engine.compactReceipt(engine.receiptOf(p)) }); process.exit(1); }
    }
    const union = engine.produce(d.quietFigure(d.unionFigure(baseRead.raw, ctx.raw)), opts);
    if (union.stage === 'struct') { print({ status: 'fail', stage: 'union', message: 'The merged figure could not be built.', receipt: engine.compactReceipt(engine.receiptOf(union)) }); process.exit(1); }
    const marked = d.markDeltaSvg(union.rendered.svg, { fig: union.fig, scene: union.result.scene, report });
    const rows = d.describeChanges(report).map((r) => ({ ...r, target: marked.targets[`${r.type}:${r.id}`] ?? null }));
    const notShown = rows.filter((r) => !r.target && r.type !== 'meta');
    const stem = `${ctx.base}.diff`;
    const outputs = {};
    const formats = String(flags.to ?? 'html,svg').split(',').map((f) => f.trim()).filter(Boolean);
    if (formats.includes('svg')) { outputs.svg = path.join(ctx.outDir, `${stem}.svg`); atomicWrite(outputs.svg, marked.svg); }
    if (formats.includes('html')) {
      const { buildDiffHtml } = await mod('exporters/html-diff');
      outputs.html = path.join(ctx.outDir, `${stem}.html`);
      atomicWrite(outputs.html, buildDiffHtml({
        title: ctx.raw.title || baseRead.raw.title || ctx.base, baseName: path.basename(pos[0]), headName: path.basename(pos[1]),
        before: before.rendered?.svg, delta: marked.svg, after: after.rendered?.svg, rows, summary: report.summary,
        dark: !!union.result.theme.colors.dark, notShown,
      }));
    }
    const receipt = {
      schema: 1, tool: 'figure-studio', command: 'diff', kind: report.kind, identical: report.identical, style: union.styleId, medium: union.medium.id,
      base: { file: path.resolve(pos[0]), sha256: sha(pos[0]), status: before.status },
      head: { file: path.resolve(pos[1]), sha256: sha(pos[1]), status: after.status },
      summary: report.summary,
      changes: rows.map(({ type, id, status, text, target }) => ({ type, id, status, text, drawn: !!target })),
      delta: { status: union.status, marked: marked.marked, notShown: notShown.map((r) => r.text) },
      outputs,
    };
    outputs.receipt = path.join(ctx.outDir, `${stem}.json`);
    atomicWrite(outputs.receipt, JSON.stringify(receipt, null, 1) + '\n');
    print(flags.json ? JSON.stringify(receipt) : {
      identical: report.identical, summary: report.summary, changes: rows.map((r) => `${r.status.padEnd(8)} ${r.text}`),
      ...(notShown.length ? { notShown: notShown.map((r) => r.text) } : {}),
      checks: { before: before.status, after: after.status, delta: union.status }, outputs,
    });
    if (flags['exit-code'] && !report.identical) process.exit(1);
  },

  async preview({ pos, flags }) {
    const { startPreview } = await mod('preview');
    if (!pos[0]) fail('usage: fig.mjs preview <fig.json> [out.html] [--style S] [--medium M] [--repo-root DIR] [--port N]');
    const file = path.resolve(pos[0]);
    if (!existsSync(file)) fail(`no such file: ${pos[0]}`);
    const out = pos[1] ? path.resolve(pos[1]) : null;
    const srv = await startPreview({
      file, out, port: flags.port ? Number(flags.port) : 0,
      compile: async () => {
        const ctx = await context(file, flags);
        if (ctx.repo && !ctx.repo.ok) return { ok: false, diagnostics: ctx.repo.diagnostics, stage: 'repo' };
        const engine = await lib('engine');
        const medium = ctx.store.loadMedium(ctx.mediumId, { extraFile: flags.mediums });
        const style = flags.style ?? ctx.lock?.style ?? medium.styles?.[0] ?? 'product-light';
        const p = hintBrands(engine.produce(ctx.raw, { ...ctx.common, style, prefer: ctx.kept?.[`${style}@${ctx.mediumId}`] ?? null }), ctx);
        if (!p.ok) return { ok: false, stage: p.stage, diagnostics: p.diagnostics };
        const { buildReaderHtml } = await mod('exporters/html-reader');
        return { ok: true, html: buildReaderHtml(p, ctx.raw, { ...viewerOpts(ctx), dirs: ctx.dirs, engine: !flags['no-engine'] }), diagnostics: p.diagnostics, write: (f, d) => atomicWrite(f, d) };
      },
    });
    print(`preview: ${srv.url}  (watching ${path.relative(process.cwd(), file) || file}${out ? `, writing ${path.relative(process.cwd(), out)}` : ''}; Ctrl-C to stop)`);
  },

  async doctor({ flags }) { const { doctor } = await lib('tools'); const r = await doctor(); print(flags.json ? JSON.stringify(r) : r.text); process.exit(r.ok ? 0 : 1); },
  async guide({ pos, flags }) { const { guide } = await lib('tools'); print(JSON.stringify(await guide(pos.join(' ')), null, flags.json ? 0 : 2)); },
  async styles({ flags }) { const { stylesTable } = await lib('tools'); const t = await stylesTable(flags); print(flags.json ? JSON.stringify(t.rows) : t.text); },
  async mediums({ flags }) { const { mediumsTable } = await lib('tools'); const t = await mediumsTable(flags); print(flags.json ? JSON.stringify(t.rows) : t.text); },
  async fonts({ pos, flags }) { const { fontsCommand } = await lib('tools'); print(JSON.stringify(await fontsCommand(pos, flags), null, 2)); },
  async lock({ pos, flags }) { const { lockCommand } = await lib('sets'); const ctx = await context(pos[0], flags); print(JSON.stringify(await lockCommand(ctx, flags), null, 2)); },
  async set({ pos, flags }) { const { setCheck } = await lib('sets'); if (pos[0] !== 'check') fail('usage: fig.mjs set check <fig.json> [<fig.json> ...]'); const r = await setCheck(pos.slice(1), flags); print(JSON.stringify(r, null, flags.json ? 0 : 2)); process.exit(r.status === 'pass' ? 0 : 1); },
  async style({ pos, flags }) { const { styleCommand } = await lib('style-extract'); print(JSON.stringify(await styleCommand(pos, flags), null, 2)); },
  async brands({ pos, flags }) {
    const bs = await lib('brand-source');
    const [sub, ...names] = pos;
    const dir = path.resolve(typeof flags.dir === 'string' ? flags.dir : process.cwd());
    const from = typeof flags.from === 'string' ? flags.from : null;
    const out = (v) => print(JSON.stringify(v, null, flags.json ? 0 : 2));
    if (sub === 'add') {
      if (!names.length) fail('usage: fig.mjs brands add <name> [<name> ...] [--dir DIR] [--from simple-icons.tgz|DIR] [--offline]');
      const r = await bs.addBrands(names, { dir, from, offline: offline(flags) });
      out({ ...r, ...(r.missing.length ? { next: 'For a missing name: try one of the suggestions, run `fig brands search <word>`, or add your own mark to the brand file as { "title", "hex", "path" }.' } : {}) });
      process.exit(r.missing.length || r.error ? 1 : 0);
    }
    if (sub === 'search') {
      if (!names.length) fail('usage: fig.mjs brands search <word> [--from simple-icons.tgz|DIR] [--offline]');
      try { out(await bs.searchBrands(names.join(' '), { from, offline: offline(flags) })); } catch (err) { fail(`Simple Icons ${bs.SIMPLE_ICONS_VERSION} is not reachable (${err.message}). Pass --from <simple-icons package>, or check the network.`); }
      return;
    }
    if (sub === 'list' || !sub) {
      const { BUILTIN_MARKS } = await mod('core/brand-marks');
      const { file, marks } = bs.readBrandFile(dir);
      out({ file: existsSync(file) ? file : null, marks: Object.entries(marks).map(([id, m]) => ({ id, title: m.title, ...(m.aliases ? { aliases: m.aliases } : {}), source: m.source ?? 'own' })),
        builtIn: BUILTIN_MARKS.map((m) => m.id), source: bs.brandSourceInfo() });
      return;
    }
    fail('usage: fig.mjs brands add|search|list ...');
  },

  async import({ pos, flags }) { const { importCommand } = await lib('importers'); const r = await importCommand(pos, flags); if (flags.out) { atomicWrite(path.resolve(flags.out), JSON.stringify(r.fig, null, 2) + '\n'); print(JSON.stringify({ written: path.resolve(flags.out), notes: r.notes }, null, 2)); } else print(JSON.stringify(r, null, 2)); },
  async version() { const { VERSION } = await lib('engine'); print(VERSION); },
  async help() { print(HELP); },
};

const stripVariant = (v) => { const { availMain, ...rest } = v; return rest; };

function densest(scene) {
  // Centre of the 3x3 cell holding the most text and line ends.
  const cells = new Map();
  const bump = (x, y, w = 1) => { const k = `${Math.min(2, Math.floor((x / scene.width) * 3))},${Math.min(2, Math.floor((y / scene.height) * 3))}`; cells.set(k, (cells.get(k) ?? 0) + w); };
  for (const n of scene.nodes) bump(n.x + n.w / 2, n.y + n.h / 2, 2 + (n.note ? 1 : 0));
  for (const e of scene.edges) { for (const p of e.points) bump(p[0], p[1], 0.5); if (e.labelBox) bump(e.labelBox.rect.x, e.labelBox.rect.y, 1.5); }
  const best = [...cells.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!best) return null;
  const [cx, cy] = best[0].split(',').map(Number);
  return { x: ((cx + 0.5) * scene.width) / 3, y: ((cy + 0.5) * scene.height) / 3 };
}

function printHuman(r) {
  const mark = r.status === 'pass' ? 'PASS' : 'FAIL';
  print(`${mark}  ${r.style ?? ''} @ ${r.medium}${r.figure ? `  ${r.figure.width} × ${r.figure.height} ${r.figure.unit} (${r.figure.widthMm} × ${r.figure.heightMm} mm), labels ${r.figure.labelSize} ${r.figure.unit}` : ''}`);
  for (const d of r.diagnostics) {
    if (d.severity === 'info') continue;
    print(`  ${d.severity === 'error' ? 'error' : 'warn '}  ${d.code}  ${d.subject}\n         ${d.message}`);
    if (d.severity === 'error' && d.fixes?.length) print(`         repairs: ${d.fixes.map((f) => f.op + (f.value ? `=${f.value}` : f.target ? `(${f.target})` : '')).join(', ')}`);
  }
  for (const [k, v] of Object.entries(r.outputs ?? {})) if (typeof v === 'string') print(`  ${k}: ${v}`);
}

const HELP = `Figure Studio — one structure, any style, ready to publish.

  finalize <fig.json> [--medium M] [--style S | --styles a,b,c | --styles auto3] [--to html,svg,png,pdf,pptx,drawio,excalidraw] [--repo-root DIR] [--no-engine] [--json]
        Validate, lay out, run every gate and render. The default output is <name>.html, one self-contained
        viewer: browse, search, trace, switch style and format in the page (re-laid out in the background),
        export, and copy the command for the chosen one. Fixed formats (papers, slides, social) add <name>.svg.
        Schema 2 figures default to web.interactive. Without --style, the medium's first suitable style that
        passes is used; --styles auto3 instead draws three styles on a comparison sheet (<name>.sheet.png).
        --no-engine: browse only, no in-page re-layout (smaller file). --to studio is an old name of html.
  sheet <fig.json> [--styles all|a,b,c] [--medium M]     The same figure in several styles on one page.
  export <fig.json> --style S --to pdf,pptx,drawio,...   Write other formats of a figure that passes.
  preview <fig.json> [out.html] [--port N]               Live reader on 127.0.0.1; keeps the last good figure on errors.
  diff <base.fig.json> <head.fig.json> [--style S] [--exit-code]
        Before / Changes / After on one page (<head>.diff.html), the Changes view as SVG and a receipt listing
        every added, removed, changed and moved element. Elements match by id, never by position.
  review <fig.json> --style S                            Final size, zoom, greyscale and colour-vision views on one page.
  lock <fig.json> --style S --medium M                   Write style.lock.json so later figures match this one.
  set check <a.json> <b.json> ...                        Check that a set of figures is consistent.
  style extract <image> --name my-lab [--base S]         Derive a style pack from a reference image.
  brands add <name> [<name> ...] [--dir DIR]             Put brand marks (logos) into the folder's fig-brands.json, from Simple Icons.
  brands search <word> | brands list                     Find a mark by name; list the folder's marks and the built-in ones.
  import mermaid|drawio|excalidraw|archify <file> [--out f.json]
        Draft a structure file from an existing diagram (Archify JSON is migrated to schema 2).
  guide "<scenario>"                                     Suggest pattern, medium and styles.
  styles | mediums | fonts [install xiaolai --yes] | doctor | version

Common flags: --repo-root DIR (verify declared "sources" against the pinned commit)  --out DIR  --seed N  --width 120mm  --title on|off  --relayout  --no-lock  --transparent  --dpi N  --steps`;

const { pos, flags } = parseArgs(process.argv.slice(2));
const name = flags.help || !pos.length ? 'help' : pos[0];
if (!commands[name]) fail(`unknown command "${name}". Run fig.mjs help.`);
commands[name]({ pos: pos.slice(1), flags }).catch((err) => fail(flags.debug ? err.stack : err.message, err.exitCode ?? 1));
