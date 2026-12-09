// The engine as one object, with no file system: used inside the HTML viewer,
// where switching style or medium re-solves the figure in the browser.
// Runs the same checks and drilldown sub-figures as `engine.produce()`.
import { hasErrors } from './ir.mjs';
import { normalizeAnyFig } from '../families/registry.mjs';
import { resolveStyle, resolveMedium } from './style.mjs';
import { solve } from './solve.mjs';
import { runGates, gateStatus } from './check.mjs';
import { renderSvg } from './render.mjs';
import { fontFromAtlas } from './font.mjs';
import { exportPptx } from './export-pptx.mjs';
import { exportDrawio } from './export-drawio.mjs';
import { exportExcalidraw } from './export-excalidraw.mjs';
import { displacementDiagnostics, subrunsOf } from './run.mjs';
import { viewOf } from './geometry.mjs';
import { legendWanted } from './legend.mjs';

// data: { fig, prefer: { 'style@medium': keptLayout }, styles: { id: { style, metrics } }, mediums: { aliases, mediums }, atlases: { name: atlas }, fontEnv: { styleFontKey: { latin, cjk, unified, latinName, cjkName } } }
export function createStudio(data) {
  const fonts = Object.fromEntries(Object.entries(data.atlases ?? {}).map(([name, a]) => [name, fontFromAtlas(a)]));
  const read = (id) => data.styles[id] ?? null;
  const envFor = (style) => {
    const env = {};
    for (const [key, f] of Object.entries(style.fonts)) {
      if (f.mode !== 'outline') continue;
      const spec = data.fontEnv?.[key];
      if (!spec) continue;
      env[key] = { latin: fonts[spec.latin] ?? null, cjk: spec.cjk ? fonts[spec.cjk] ?? null : null, unified: !!spec.unified, latinName: spec.latinName, cjkName: spec.cjkName };
    }
    return env;
  };

  function run(raw, styleId, mediumId, seed) {
    const { fig, diagnostics: structDiagnostics } = normalizeAnyFig(raw);
    const medium = resolveMedium(mediumId, data.mediums);
    if (!fig || hasErrors(structDiagnostics)) return { ok: false, stage: 'struct', fig, medium, styleId, diagnostics: structDiagnostics, ...gateStatus(structDiagnostics) };
    const resolved = resolveStyle(styleId, read);
    const env = envFor(resolved.style);
    const prefer = raw === data.fig ? data.prefer?.[`${styleId}@${mediumId}`] ?? null : null;
    const result = solve(fig, resolved, medium, { fonts: env, prefer, legend: legendWanted(raw, medium) });
    const rendered = renderSvg(result.scene, result.theme, fig, { seed, lang: fig.lang ?? undefined });
    const extra = displacementDiagnostics(rendered, result, resolved, medium);
    const { diagnostics, geometry } = runGates({ fig, scene: result.scene, theme: result.theme, medium, fit: result.fit, structDiagnostics, extra });
    const { status, gates } = gateStatus(diagnostics);
    const subruns = subrunsOf(fig, medium, (subRaw, subMedium) => run(subRaw, styleId, subMedium, seed));
    return { ok: status === 'pass', stage: 'done', fig, medium, styleId: resolved.style.id, resolved, env, result, rendered, subruns, diagnostics, geometry, status, gates };
  }

  const cache = new Map();
  function produce(styleId, mediumId, { seed = 1 } = {}) {
    const key = `${styleId}@${mediumId}@${seed}`;
    if (!cache.has(key)) cache.set(key, run(data.fig, styleId, mediumId, seed));
    return cache.get(key);
  }

  // Office files for a finished run, as bytes or text plus a file extension.
  function exportFile(p, format, { deflate = null } = {}) {
    if (format === 'pptx') return { ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', data: exportPptx(p, { deflate }).bytes };
    if (format === 'drawio') return { ext: 'drawio', mime: 'application/xml', data: exportDrawio(p).xml };
    if (format === 'excalidraw') return { ext: 'excalidraw', mime: 'application/json', data: JSON.stringify(exportExcalidraw(p).json) };
    throw new Error(`unknown export format "${format}"`);
  }

  return {
    styles: () => Object.values(data.styles).filter((s) => !s.style.abstract).map((s) => ({ id: s.style.id, name: s.style.name ?? s.style.id, family: s.style.family })),
    mediums: () => Object.keys(data.mediums.mediums).map((id) => { const m = resolveMedium(id, data.mediums); return { id, name: m.name, group: m.group, unit: m.unit, width: m.width }; }),
    produce,
    view: (p) => (p.stage === 'done' ? viewOf(p) : { status: p.status, gates: p.gates, diagnostics: p.diagnostics.map((d) => ({ code: d.code, severity: d.severity, message: d.message })) }),
    exportFile,
    pptx: (p, opts) => exportPptx(p, opts),
    drawio: (p) => exportDrawio(p),
    excalidraw: (p) => exportExcalidraw(p),
  };
}
