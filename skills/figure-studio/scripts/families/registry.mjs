// Central Diagram Family Plugin Registry.
// Routes all 18 native diagram kinds cleanly through normalization and
// Scene v2 layout compilation, while preserving 100% legacy v1 compatibility.
// Pure JS (Node + Browser).
import {
  DIAGRAM_KINDS, isSchemaV1Only, normalizeLegacyV1, inferKind, structDiag,
} from '../core/schema.mjs';
import { normalizeTopologyFamily, layoutTopologyFamily, normalizeC4Family } from './topology.mjs';
import { normalizeWorkflowFamily, layoutWorkflowFamily } from './workflow.mjs';
import { normalizeSequenceFamily, compileSequenceScene } from './sequence.mjs';
import { normalizeDataflowFamily, layoutDataflowFamily, normalizeLifecycleFamily, layoutLifecycleFamily } from './dataflow-lifecycle.mjs';
import { normalizeErdFamily, layoutErdFamily, normalizeClassFamily, layoutClassFamily } from './erd-class.mjs';
import { normalizeTreeFamily, layoutTreeFamily, normalizeMindmapFamily, layoutMindmapFamily } from './tree-mindmap.mjs';
import { normalizeTimelineFamily, compileTimelineScene, normalizeWaterfallFamily, compileWaterfallScene } from './timeline-waterfall.mjs';
import { normalizeQuadrantFamily, compileQuadrantScene, normalizeMultipanelFamily, compileMultipanelScene } from './multipanel-quadrant.mjs';
import { requirementsLedger } from '../core/requirements.mjs';
import { checkBrandMark, brandIndex, resolveBrandMark, brandNamesOf } from '../core/brand-marks.mjs';

const SIDES = new Set(['left', 'right', 'above', 'below']);

// Every kind, then the requirements ledger if the file keeps one.
export function normalizeAnyFig(raw) {
  const res = normalizeFigure(raw);
  if (res?.fig) brandsOf(raw, res);
  return res;
}

// The marks a figure carries (raw.brandMarks, put there by the command line
// from the project brand file, or written by hand), checked once at the top:
// panels and sub-figures draw with their parent's marks.
function brandsOf(raw, res) {
  const marks = {};
  const add = (d) => { res.diagnostics = [...(res.diagnostics ?? []), d]; };
  const given = raw?.brandMarks;
  if (given !== undefined && (!given || typeof given !== 'object' || Array.isArray(given))) {
    add(structDiag('brand/invalid-mark', 'warn', 'fig.brandMarks', '"brandMarks" must be an object of marks keyed by name.', { fixes: [{ op: 'remove-field', target: 'fig', field: 'brandMarks' }] }));
  } else {
    for (const [id, m] of Object.entries(given ?? {})) {
      const r = checkBrandMark(id, m);
      if (r.mark) marks[r.mark.id] = r.mark;
      else add(structDiag('brand/invalid-mark', 'warn', `brand:${id}`, `Brand mark "${id}" ${r.problem}; it is left out.`, { evidence: { mark: id }, fixes: [{ op: 'add-brand', command: `fig brands add ${id}` }] }));
    }
  }
  if (Object.keys(marks).length) res.fig.brandMarks = marks;
  const index = brandIndex(marks);
  for (const [name, ids] of brandNamesOf(raw)) {
    if (resolveBrandMark(name, index)) continue;
    add(structDiag('brand/not-found', 'warn', `brand:${name}`, `No brand mark for "${name}" (on ${ids.slice(0, 4).join(', ')}${ids.length > 4 ? ', …' : ''}); the box shows its role icon instead. Add it with: fig brands add ${name}`, {
      evidence: { brand: name, elements: ids }, fixes: [{ op: 'add-brand', command: `fig brands add ${name}` }],
    }));
  }
}

function normalizeFigure(raw) {
  const res = normalizeKind(raw);
  // "layout": { "wrap": 2 } asks for a long chain in that many bands.
  const wrap = raw?.layout && typeof raw.layout === 'object' && Number.isInteger(raw.layout.wrap) ? Math.max(1, Math.min(4, raw.layout.wrap)) : null;
  if (res?.fig && wrap) res.fig.layoutIntent = { wrap };
  if (res?.fig) {
    const known = new Set([...(res.fig.nodes ?? []), ...(res.fig.groups ?? [])].map((x) => x.id));
    for (const x of [...(res.fig.nodes ?? []), ...(res.fig.groups ?? [])]) {
      if (x.side && !SIDES.has(x.side)) {
        res.diagnostics = [...(res.diagnostics ?? []), structDiag('struct/unknown-side', 'warn', x.id, `"${x.id}" asks for side "${x.side}"; it takes left, right, above or below. It is placed by its edges.`, { evidence: { side: x.side }, fixes: [{ op: 'set', target: `${x.id}.side`, hint: 'left | right | above | below' }] })];
        delete x.side;
      }
      if (x.near && !known.has(x.near)) {
        res.diagnostics = [...(res.diagnostics ?? []), structDiag('struct/unknown-near', 'warn', x.id, `"${x.id}" asks to sit near "${x.near}", which is not in the figure; it is placed by its edges.`, { evidence: { near: x.near }, fixes: [{ op: 'set', target: `${x.id}.near`, hint: 'an existing node or group id' }] })];
      }
    }
  }
  if (!res?.fig || raw?.requirements === undefined) return res;
  const { ledger, diagnostics } = requirementsLedger(raw);
  if (ledger) res.fig.requirements = ledger;
  return { ...res, diagnostics: [...(res.diagnostics ?? []), ...diagnostics] };
}

function normalizeKind(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { fig: null, diagnostics: [structDiag('struct/not-an-object', 'error', 'fig', 'The structure file must be a JSON object.')] };
  }
  if (isSchemaV1Only(raw)) {
    return normalizeLegacyV1(raw);
  }
  if (raw.schema !== undefined && raw.schema !== 1 && raw.schema !== 2) {
    return {
      fig: null,
      diagnostics: [structDiag('struct/schema', 'error', 'fig.schema', `"schema" must be 1 or 2; got ${JSON.stringify(raw.schema)}.`, {
        evidence: { got: raw.schema },
        fixes: [{ op: 'set', target: 'schema', value: 2 }],
      })],
    };
  }

  const kind = inferKind(raw);
  if (!DIAGRAM_KINDS.includes(kind)) {
    return {
      fig: null,
      diagnostics: [structDiag('struct/kind', 'error', 'fig.kind', `Unknown diagram kind "${kind}". Supported kinds: ${DIAGRAM_KINDS.join(', ')}.`, {
        evidence: { got: kind, supported: DIAGRAM_KINDS },
        fixes: DIAGRAM_KINDS.slice(0, 6).map((k) => ({ op: 'set', target: 'kind', value: k })),
      })],
    };
  }

  switch (kind) {
    case 'architecture':
    case 'pipeline':
    case 'layers':
    case 'cycle':
    case 'compare':
      return normalizeTopologyFamily(raw, kind);
    case 'c4':
      return normalizeC4Family(raw);
    case 'workflow':
      return normalizeWorkflowFamily(raw);
    case 'sequence':
      return normalizeSequenceFamily(raw);
    case 'dataflow':
      return normalizeDataflowFamily(raw);
    case 'lifecycle':
      return normalizeLifecycleFamily(raw);
    case 'erd':
      return normalizeErdFamily(raw);
    case 'class':
      return normalizeClassFamily(raw);
    case 'tree':
      return normalizeTreeFamily(raw);
    case 'mindmap':
      return normalizeMindmapFamily(raw);
    case 'timeline':
      return normalizeTimelineFamily(raw);
    case 'waterfall':
      return normalizeWaterfallFamily(raw);
    case 'quadrant':
      return normalizeQuadrantFamily(raw);
    case 'multipanel':
      return normalizeMultipanelFamily(raw, normalizeFigure);
    default:
      return normalizeTopologyFamily(raw, 'pipeline');
  }
}

// Families that return a complete custom Scene v2 directly (bypassing generic box-edge router)
export const DIRECT_SCENE_KINDS = new Set(['sequence', 'timeline', 'waterfall', 'quadrant', 'multipanel']);

// `variant.availMain` / `availCross`: room (width / height) a finite medium leaves for
// the content; both are Infinity on unbounded media, where nothing is squeezed.
export function compileDirectFamilyScene(fig, theme, medium, buildSubSceneFn, variant = {}) {
  const room = { w: variant.availMain ?? Infinity, h: variant.availCross ?? Infinity };
  switch (fig.kind) {
    case 'sequence': return compileSequenceScene(fig, theme, medium, room, variant);
    case 'timeline': return compileTimelineScene(fig, theme, medium, room);
    case 'waterfall': return compileWaterfallScene(fig, theme, medium, room, variant);
    case 'quadrant': return compileQuadrantScene(fig, theme, medium, room, variant);
    case 'multipanel': return compileMultipanelScene(fig, theme, medium, buildSubSceneFn, room, variant);
    default: return null;
  }
}

export function layoutRoutedFamily(fig, theme, variant) {
  switch (fig.kind) {
    case 'architecture':
    case 'pipeline':
    case 'layers':
    case 'cycle':
    case 'compare':
    case 'c4':
      return layoutTopologyFamily(fig, theme, variant);
    case 'workflow':
      return layoutWorkflowFamily(fig, theme, variant);
    case 'dataflow':
      return layoutDataflowFamily(fig, theme, variant);
    case 'lifecycle':
      return layoutLifecycleFamily(fig, theme, variant);
    case 'erd':
      return layoutErdFamily(fig, theme, variant);
    case 'class':
      return layoutClassFamily(fig, theme, variant);
    case 'tree':
      return layoutTreeFamily(fig, theme, variant);
    case 'mindmap':
      return layoutMindmapFamily(fig, theme, variant);
    default:
      return layoutTopologyFamily(fig, theme, variant);
  }
}
