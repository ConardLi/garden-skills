// The parts of one run that the command line and the in-page engine share, so a
// figure re-solved in the browser is checked and drilled down the same way.
// Pure JS (Node + browser).
import { round } from './util.mjs';
import { overviewOf, OVERVIEW_ID } from './overview.mjs';

// Hand-drawn pens may wander from the skeleton only as far as the style allows.
export function displacementDiagnostics(rendered, result, resolved, medium) {
  const limit = result.theme.limits.maxDisplacement;
  if (!(rendered.maxDisplacement > limit + 1e-6)) return [];
  return [{ code: 'style/displacement', gate: 'style', severity: 'error', subject: `style:${resolved.style.id}`, message: `Pen strokes move ${rendered.maxDisplacement} ${medium.unit} from the skeleton; the style allows ${round(limit, 2)}.`, evidence: { measured: rendered.maxDisplacement, limit: round(limit, 2) }, fixes: [{ op: 'style' }] }];
}

// C4 drilldown sub-figures: each is its own run. Fixed-size mediums lay the
// sub-figures out for the screen, because they are only ever read in the viewer.
// On screen a large figure also gets its grouped overview, which the viewer
// opens on. run(subRaw, mediumId) -> a produce() result.
export function subrunsOf(fig, medium, run) {
  const out = {};
  // Sub-figures and the overview draw with the parent's brand marks.
  const withMarks = (r) => (fig.brandMarks && r && typeof r === 'object' && !r.brandMarks ? { ...r, brandMarks: fig.brandMarks } : r);
  for (const [subId, subRaw] of Object.entries(fig.subfigures ?? {})) {
    const sub = run(withMarks(subRaw), medium.unbounded ? medium.id : 'web.interactive');
    if (sub.rendered) out[subId] = { title: subRaw.title, subtitle: subRaw.subtitle, svg: sub.rendered.svg, scene: sub.result.scene };
  }
  if (medium.unbounded && medium.group === 'web') {
    const ov = overviewOf(fig);
    if (ov) {
      try {
        const sub = run(withMarks(ov.raw), medium.id);
        if (sub.rendered) out[OVERVIEW_ID] = { title: ov.title, subtitle: '', svg: sub.rendered.svg, scene: sub.result.scene, expand: ov.expand, overview: true };
      } catch { /* the full figure still opens */ }
    }
  }
  return Object.keys(out).length ? out : null;
}
