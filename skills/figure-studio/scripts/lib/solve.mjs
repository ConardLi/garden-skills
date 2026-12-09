// From structure to scene: lay out, route, label, and pick the best of a few
// candidates. Deterministic: the same input always yields the same scene.
//
// Reflow order when a figure does not fit its medium: tighten spacing, step the
// label size down inside the medium's allowed range, wrap the main line into
// bands, and only then turn the main axis.
import { makeTheme, labelSizes } from './style.mjs';
import { brandIndex } from '../core/brand-marks.mjs';
import { layoutFig } from './layout.mjs';
import { routeEdges } from './route.mjs';
import { placeEdgeLabels, placeNotes, setLines } from './labels.mjs';
import { finishNode, block } from './measure.mjs';
import { measureGeometry, SCREEN, onScreen } from './check.mjs';
export { SCREEN };
import { badgeBox } from './shapes.mjs';
import { leavesOf } from './ir.mjs';
import { unionRect, translatePath, pathBounds, round, snap } from './util.mjs';
import { DIRECT_SCENE_KINDS, compileDirectFamilyScene, layoutRoutedFamily } from '../families/registry.mjs';
import { buildSceneGraph, serializeSceneV2 } from '../core/scene-v2.mjs';
import { legendEntries, placeLegend, shiftLegend, legendRect } from './legend.mjs';
import { figLang } from '../core/roles.mjs';
import { hexToOklch, oklch } from './color.mjs';

const shiftBlock = (b, dx, dy) => {
  if (!b) return;
  if (b.x != null) b.x += dx;
  if (b.top != null) b.top += dy;
  if (b.cx != null) b.cx += dx;
  for (const l of b.lines) { if (l.x != null) l.x += dx; if (l.y != null) l.y += dy; }
};
const shiftRect = (r, dx, dy) => { if (r) { r.x += dx; r.y += dy; } };
const shiftPts = (pts, dx, dy) => { for (const p of pts) { p[0] += dx; p[1] += dy; } };

function shiftScene(scene, theme, dx, dy) {
  for (const n of scene.nodes) { n.x += dx; n.y += dy; finishNode(n, theme); }
  for (const g of scene.groups) {
    shiftRect(g, dx, dy); shiftBlock(g.title, dx, dy); shiftRect(g.titleRect, dx, dy);
    if (g.headerDividerY != null) g.headerDividerY += dy;
    for (const bd of g.branchDividers || []) { bd.y += dy; shiftBlock(bd.guardBlock, dx, dy); }
  }
  for (const l of scene.lifelines || []) {
    l.x += dx; l.y0 += dy; l.y1 += dy;
    shiftRect(l.header, dx, dy);
    if (l.brandBox) shiftRect(l.brandBox, dx, dy);
    shiftBlock(l.labelBlock, dx, dy);
    shiftBlock(l.noteBlock, dx, dy);
    for (const a of l.activations || []) shiftRect(a, dx, dy);
  }
  if (scene.timeAxis) {
    scene.timeAxis.x += dx; scene.timeAxis.y += dy;
    for (const tk of scene.timeAxis.ticks || []) { tk.x += dx; shiftBlock(tk.labelBlock, dx, dy); }
    for (const br of scene.timeAxis.breaks || []) { br.x0 += dx; br.x1 += dx; shiftBlock(br.labelBlock, dx, dy); }
  }
  for (const s of scene.spanBars || []) {
    s.x += dx; s.y += dy;
    if (s.rowBg) shiftRect(s.rowBg, dx, dy);
    if (s.treeGuide) s.treeGuide = translatePath(s.treeGuide, dx, dy);
    shiftBlock(s.nameBlock, dx, dy);
    shiftBlock(s.serviceBlock, dx, dy);
    shiftBlock(s.durBlock, dx, dy);
  }
  for (const d of scene.decors || []) {
    if (d.kind === 'line') { shiftPts([d.a, d.b], dx, dy); }
    else if (d.kind === 'rect') shiftRect(d, dx, dy);
    else if (d.kind === 'curve' && d.path) d.path = translatePath(d.path, dx, dy);
  }
  for (const e of scene.edges) {
    shiftPts(e.points, dx, dy);
    if (e.poly !== e.points) shiftPts(e.poly.filter((p) => !e.points.includes(p)), dx, dy);
    e.path = translatePath(e.path, dx, dy);
    if (e.labelBox) { shiftRect(e.labelBox.rect, dx, dy); shiftBlock(e.labelBox.block, dx, dy); }
  }
  for (const n of scene.notes) { shiftRect(n.rect, dx, dy); shiftBlock(n.block, dx, dy); if (n.leader) shiftPts(n.leader, dx, dy); }
  for (const t of scene.texts) { shiftRect(t.rect, dx, dy); shiftBlock(t.block, dx, dy); }
  if (scene.ring) { scene.ring.cx += dx; scene.ring.cy += dy; }
  shiftLegend(scene.legend, dx, dy);
}

function contentBox(scene, theme) {
  const m = theme.m;
  const rects = [...scene.nodes, ...scene.groups];
  for (const l of scene.lifelines || []) {
    rects.push(l.header, { x: l.x - 4, y: l.y0, w: 8, h: Math.max(0, l.y1 - l.y0) }, ...(l.activations || []));
  }
  if (scene.timeAxis) {
    rects.push({ x: scene.timeAxis.x, y: scene.timeAxis.y - 16 * theme.k, w: scene.timeAxis.w, h: (scene.timeAxis.gridH || 0) + 20 * theme.k });
    for (const tk of scene.timeAxis.ticks || []) if (tk.labelBlock) rects.push({ x: tk.labelBlock.x, y: tk.labelBlock.top, w: tk.labelBlock.width, h: tk.labelBlock.height });
    for (const br of scene.timeAxis.breaks || []) if (br.labelBlock) rects.push({ x: br.labelBlock.x, y: br.labelBlock.top, w: br.labelBlock.width, h: br.labelBlock.height });
  }
  for (const s of scene.spanBars || []) {
    rects.push({ x: s.x, y: s.y, w: s.w, h: s.h });
    if (s.rowBg) rects.push(s.rowBg);
    if (s.nameBlock) rects.push({ x: s.nameBlock.x, y: s.nameBlock.top, w: s.nameBlock.width, h: s.nameBlock.height });
    if (s.durBlock) rects.push({ x: s.durBlock.x, y: s.durBlock.top, w: s.durBlock.width, h: s.durBlock.height });
  }
  for (const n of scene.nodes) if (n.state && n.state !== 'muted') rects.push({ ...badgeBox(n, m.badge, (scene.schema ?? 1) >= 2), w: m.badge, h: m.badge });
  const half = Math.max(m.arrow.w / 2, theme.edge.width) + theme.limits.maxDisplacement;
  for (const e of scene.edges) {
    const b = pathBounds(e.path);
    rects.push({ x: b.x - half, y: b.y - half, w: b.w + 2 * half, h: b.h + 2 * half });
    if (e.labelBox) rects.push(e.labelBox.rect);
  }
  for (const n of scene.notes) { rects.push(n.rect); if (n.leader) rects.push({ x: Math.min(n.leader[0][0], n.leader[1][0]), y: Math.min(n.leader[0][1], n.leader[1][1]), w: Math.abs(n.leader[0][0] - n.leader[1][0]), h: Math.abs(n.leader[0][1] - n.leader[1][1]) }); }
  for (const t of scene.texts) rects.push(t.rect);
  if (scene.legend) rects.push(legendRect(scene.legend));
  const box = unionRect(rects) ?? { x: 0, y: 0, w: 0, h: 0 };
  const bleed = theme.pen.width / 2 + theme.limits.maxDisplacement + (theme.pen.overshoot ?? 0);
  return { x: box.x - bleed, y: box.y - bleed, w: box.w + 2 * bleed, h: box.h + 2 * bleed };
}

// UML multiplicities ("1", "*", "0..1") at the ends of class relations: a
// small text just beside the line, a little way back from the box.
function placeMultiplicity(scene, fig, theme) {
  const byId = new Map(fig.edges.map((e) => [e.id, e]));
  const k = theme.k;
  for (const e of scene.edges) {
    const mult = byId.get(e.id)?.multiplicity;
    if (!mult || !e.points?.length) continue;
    for (const [end, txt] of [[0, mult[0]], [1, mult[1]]]) {
      if (!txt) continue;
      const pts = end === 0 ? e.points : [...e.points].reverse();
      const [p, q] = [pts[0], pts[1] ?? pts[0]];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const ux = (q[0] - p[0]) / len, uy = (q[1] - p[1]) / len;
      const b = block(theme, 'edge', txt, { maxLines: 1 });
      const back = Math.min(len * 0.5, theme.m.arrow.len * 1.6 + 6 * k);
      const ax = p[0] + ux * back, ay = p[1] + uy * back;
      // Beside the line: right of a vertical run, above a horizontal one.
      const x = Math.abs(uy) > Math.abs(ux) ? ax + 4 * k : ax - b.width / 2;
      const y = Math.abs(uy) > Math.abs(ux) ? ay - b.height / 2 : ay - b.height - 3 * k;
      setLines(b, theme.type.edge.face, x, y, 'left');
      scene.texts.push({ id: `mult-${e.id}-${end}`, role: 'edge', block: b, rect: { x, y, w: b.width, h: b.height }, color: 'muted' });
    }
  }
}

// Dataflow channels ("realtime" / "offline"): with two or more, each gets its
// own line colour, at the lightness of the style's lines and away from its
// accent, so the two pipelines read apart and the legend can name them.
const CHANNEL_HUES = [190, 62, 305, 150, 12, 235, 98];
function colorChannels(scene, fig, theme) {
  const byId = new Map((fig.edges ?? []).map((e) => [e.id, e.channel]));
  const names = [...new Set((fig.edges ?? []).map((e) => e.channel).filter(Boolean))];
  if (names.length < 2) return;
  const col = theme.colors;
  const line = hexToOklch(col.line);
  const accentH = col.accent ? hexToOklch(col.accent).h : null;
  const near = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) < 28;
  const hues = CHANNEL_HUES.filter((h) => accentH === null || !near(h, accentH));
  const l = col.dark ? Math.max(0.7, line.l) : Math.min(0.56, line.l);
  const color = new Map(names.map((n, i) => [n, oklch(l, 0.15, hues[i % hues.length])]));
  for (const e of scene.edges) {
    const ch = byId.get(e.id);
    if (ch) { e.channel = ch; e.channelColor = color.get(ch); }
  }
}

// Main-path steps numbered ①②③ in their labels, where the style asks for it.
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
// Screen only: a state machine whose main line starts at its start state opens
// on the UML start dot, one plain arrow into that state.
const INITIAL = '__initial';
function withInitialDot(fig) {
  const start = fig.nodes.find((n) => n.stateCategory === 'start');
  if (!start || fig.mainPath?.[0] !== start.id || fig.nodeById?.has(INITIAL)) return fig;
  const dot = { id: INITIAL, index: -1, schema: 2, pseudo: 'initial', stateCategory: 'initial', kind: 'actor', role: 'initial', label: '', rawLabel: '', note: null, rawNote: null, tag: null, state: null, focal: false, sources: [], parent: null };
  const edge = { id: `${INITIAL}--${start.id}`, index: fig.edges.length, from: INITIAL, to: start.id, kind: 'flow', label: null, rawLabel: null, pseudo: true };
  const nodeById = new Map(fig.nodeById ?? []);
  nodeById.set(INITIAL, dot);
  return { ...fig, nodes: [dot, ...fig.nodes], edges: [...fig.edges, edge], nodeById, mainPath: [INITIAL, ...fig.mainPath] };
}

function numberMainPath(fig) {
  const path = fig.mainPath ?? [];
  if (path.length < 3) return fig;
  const picked = new Map();
  for (let i = 0; i + 1 < path.length && i < 20; i++) {
    const e = fig.edges.find((x) => x.from === path[i] && x.to === path[i + 1] && !picked.has(x.id));
    if (e) picked.set(e.id, i);
  }
  if (picked.size < 2) return fig;
  const edges = fig.edges.map((e) => (picked.has(e.id) ? { ...e, label: `${[...CIRCLED][picked.get(e.id)]}${e.label ? ` ${e.label}` : ''}`, rawLabel: e.rawLabel ?? e.label ?? null, step: picked.get(e.id) + 1 } : e));
  return { ...fig, edges };
}

export function buildScene(fig, theme, medium, variant, { showTitle, legend = false } = {}) {
  const isV2 = (fig.schema ?? 1) >= 2 || !!fig.kind;
  const figIn = fig;
  if (isV2 && theme.edge.numberMain && !DIRECT_SCENE_KINDS.has(fig.kind) && fig.edges?.length) fig = numberMainPath(fig);
  if (isV2 && variant.screen && fig.kind === 'lifecycle') fig = withInitialDot(fig);
  let scene;
  if (isV2 && DIRECT_SCENE_KINDS.has(fig.kind)) {
    scene = compileDirectFamilyScene(fig, theme, medium, buildScene, variant);
  } else {
    const layout = isV2 ? layoutRoutedFamily(fig, theme, variant) : layoutFig(fig, theme, variant);
    const edges = routeEdges(fig, layout, theme);
    scene = {
      schema: isV2 ? 2 : 1,
      schemaVersion: isV2 ? 2 : 1,
      kind: fig.kind ?? fig.pattern,
      pattern: fig.pattern,
      flow: layout.flow,
      bands: layout.bands ?? 1,
      unit: medium.unit,
      nodes: [...layout.nodes.values()],
      groups: layout.groups,
      edges,
      notes: [],
      texts: layout.texts ?? [],
      decors: layout.decors ?? [],
      ring: layout.ring ?? null,
    };
    for (const g of scene.groups) if (!g.memberIds) g.memberIds = leavesOf(fig, g.id);
    colorChannels(scene, fig, theme);
    placeEdgeLabels(scene, theme, layout.edgeLabels);
    if (fig.kind === 'class') placeMultiplicity(scene, fig, theme);
    const slack = 2 * theme.m.margin + 2 * (theme.pen.width + theme.limits.maxDisplacement + (theme.pen.overshoot ?? 0));
    const roomW = medium.unbounded ? Infinity : medium.width - slack;
    scene.notes = placeNotes(fig, scene, theme, { w: roomW, h: (medium.unbounded ? Infinity : (medium.maxHeight ?? Infinity)) - slack });
  }

  let box = contentBox(scene, theme);
  const m = theme.m;
  if (legend && isV2 && fig.kind !== 'multipanel' && fig.kind !== 'quadrant') {
    const lang = figLang(figIn);
    const entries = legendEntries(scene, theme, figIn, lang);
    const stats = scene.insights ?? [];
    if (entries.length || stats.length) {
      scene.legend = placeLegend(entries, theme, lang, { x: box.x + theme.pen.width + theme.limits.maxDisplacement, y: box.y + box.h + m.rowGap * 0.85, maxWidth: Math.max(box.w, 520 * theme.k), stats });
      box = contentBox(scene, theme);
    }
  }
  const wantTitle = showTitle ?? medium.title === 'top';
  if (wantTitle && fig.title) {
    const maxWidth = Math.max(box.w, Math.min((medium.unbounded ? 1600 : medium.width) - 2 * m.margin, m.node.maxTextW * 4));
    const t = block(theme, 'title', fig.title, { maxWidth, maxLines: 2 });
    const sub = fig.subtitle ? block(theme, 'note', fig.subtitle, { maxWidth, maxLines: 2 }) : null;
    const centred = medium.group === 'social';
    const gap = m.rowGap * 0.9, between = m.node.noteGap + theme.type.note.size * 0.35;
    const totalH = t.height + (sub ? between + sub.height : 0);
    const width = Math.max(t.width, sub?.width ?? 0);
    const left = centred ? box.x + (box.w - width) / 2 : box.x;
    const top = box.y - gap - totalH;
    setLines(t, theme.type.title.face, centred ? box.x + (box.w - t.width) / 2 : left, top, centred ? 'center' : 'left');
    scene.texts.push({ id: 'title', role: 'title', block: t, rect: { x: t.x, y: top, w: t.width, h: t.height }, color: 'ink' });
    if (sub) {
      setLines(sub, theme.type.note.face, centred ? box.x + (box.w - sub.width) / 2 : left, top + t.height + between, centred ? 'center' : 'left');
      scene.texts.push({ id: 'subtitle', role: 'note', block: sub, rect: { x: sub.x, y: sub.top, w: sub.width, h: sub.height }, color: 'muted' });
    }
    box = contentBox(scene, theme);
  }
  const margin = m.margin;
  let width = box.w + 2 * margin, height = box.h + 2 * margin, dx = margin - box.x, dy = margin - box.y;
  if (medium.canvas) {
    width = medium.canvas.w; height = medium.canvas.h;
    dx = (width - box.w) / 2 - box.x; dy = (height - box.h) / 2 - box.y;
  }
  dx = snap(dx, m.grid); dy = snap(dy, m.grid);
  shiftScene(scene, theme, dx, dy);
  scene.width = round(width, 2); scene.height = round(height, 2);
  scene.content = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  scene.natural = { w: box.w + 2 * margin, h: box.h + 2 * margin };
  if (onScreen(medium) && theme.group.stroke === 'rule') closeUnclearGroups(scene);
  if (isV2) scene.graph = buildSceneGraph(scene, figIn);
  return scene;
}

// A rule over a group says who belongs to it only when the group is a whole
// row of the figure and nothing else sits beside it. A group among other
// boxes, or one that outside boxes cut into, gets a closed frame (screen only:
// print keeps the style's own look).
function closeUnclearGroups(scene) {
  const boxes = [...scene.nodes, ...scene.groups, ...(scene.lifelines ?? []).map((l) => l.header).filter(Boolean)];
  if (!boxes.length) return;
  const x0 = Math.min(...boxes.map((b) => b.x)), x1 = Math.max(...boxes.map((b) => b.x + b.w));
  for (const g of scene.groups) {
    const members = new Set(g.memberIds ?? []);
    const wholeRow = g.w >= 0.9 * (x1 - x0);
    const beside = scene.nodes.some((n) => !members.has(n.id) && n.y + n.h > g.y + 1 && n.y < g.y + g.h - 1);
    if (!wholeRow || beside) g.closed = true;
  }
}

// ---------- candidates ----------

// A v2 `pipeline` goes to the compound grid once it is large or nested; below that it
// uses the v1 pipeline engine (see layoutTopologyFamily).
const layoutsAsV1 = (fig) => !(fig.nodes.length > 10 || fig.groups.some((g) => g.parent));

// Figures the compound grid lays out (see layoutTopologyFamily).
const usesCompoundGrid = (fig) => fig.kind === 'architecture' || (fig.kind === 'pipeline' && !layoutsAsV1(fig));

// An authored "layout": { "wrap": N } keeps only the candidates in N bands,
// where the family can wrap at all.
function structuralVariants(fig, medium) {
  const all = candidateVariants(fig, medium);
  const w = fig.layoutIntent?.wrap;
  if (!w) return all;
  const keep = all.filter((v) => (v.wrap ?? 1) === w);
  if (keep.length) return keep;
  if (fig.kind === 'workflow' && fig.flow === 'right') return [{ flow: fig.flow, wrap: w }];
  return all;
}

function candidateVariants(fig, medium) {
  const isV2 = (fig.schema ?? 1) >= 2 || !!fig.kind;
  if (isV2) {
    if (medium.unbounded && usesCompoundGrid(fig)) {
      // A screen figure has room for any arrangement, so the choice is about
      // reading, not fitting: try the authored order, cycles broken by edge
      // weight, and the mirrored tie order, and keep the one that scores best
      // (crossings, bends, label clashes). One candidate meant any small edit
      // could flip the whole figure with nothing to catch a worse result.
      // An authored wrap folds the long run; the score picks the fold.
      const w = fig.layoutIntent?.wrap;
      if (w > 1 && !fig.tiers?.length) return [{ flow: fig.flow, wrap: w, wrapMode: 's' }, { flow: fig.flow, weighted: true, wrap: w, wrapMode: 's' }, { flow: fig.flow, wrap: w, wrapMode: 'z' }];
      const v = [{ flow: fig.flow }, { flow: fig.flow, weighted: true }];
      if (fig.tiers?.length) for (const tierOrder of ['search', 'barycenter']) v.push({ flow: fig.flow, tierOrder }, { flow: fig.flow, weighted: true, tierOrder });
      else if (fig.nodes.length <= 80) v.push({ flow: fig.flow, tie: 'reverse' }, { flow: fig.flow, weighted: true, tie: 'reverse' });
      return v;
    }
    // On screen, the figures the solver draws directly try several widths: the
    // viewer's width and narrower ones, which stack more and read larger.
    if (medium.unbounded && DIRECT_SCENE_KINDS.has(fig.kind)) return screenDirectVariants(fig, medium);
    if (DIRECT_SCENE_KINDS.has(fig.kind)) return [{ flow: fig.flow }];
    const other = fig.flow === 'right' ? 'down' : 'right';
    if (fig.kind === 'c4' || (fig.kind === 'pipeline' && fig.pattern === 'pipeline' && layoutsAsV1(fig))) {
      // Laid out by the v1 pipeline engine, so it can wrap into bands as well as turn.
      const mode = (flow) => (flow === 'right' ? 's' : 'z');
      const v = [1, 2, 3].map((wrap) => ({ flow: fig.flow, wrap, wrapMode: mode(fig.flow) }));
      v.push({ flow: other, wrap: 1, wrapMode: mode(other), turned: true }, { flow: other, wrap: 2, wrapMode: mode(other), turned: true });
      return v;
    }
    // ER domains side by side, then wrapped onto more rows of domains.
    if (fig.kind === 'erd' && fig.groups.length > 1) {
      const n = fig.groups.length;
      const cols = [...new Set([n, Math.ceil(n / 2), 1])];
      return cols.map((domainCols, i) => ({ flow: fig.flow, ...(i ? { domainCols, turned: true } : {}) }));
    }
    // A balanced mind map is five columns wide; all branches on the right is three.
    if (fig.kind === 'mindmap' && fig.mindmapMode !== 'right') return [{ flow: fig.flow }, { flow: fig.flow, mindmapMode: 'right', turned: true }];
    if (fig.kind === 'architecture' || fig.kind === 'pipeline') {
      // The compound grid cannot wrap; packing boxes into grids is its narrow-media fallback.
      return [{ flow: fig.flow }, { flow: other, turned: true }, { flow: fig.flow, gridAll: true, turned: true }, { flow: other, gridAll: true, turned: true }];
    }
    // On screen a long swimlane process may also wrap into bands of lanes.
    if (fig.kind === 'workflow' && medium.unbounded && fig.flow === 'right') {
      return [{ flow: fig.flow }, { flow: other, turned: true }, { flow: fig.flow, wrap: 2 }, { flow: fig.flow, wrap: 3 }];
    }
    if (['architecture', 'pipeline', 'workflow', 'tree', 'layers', 'lifecycle'].includes(fig.kind)) {
      return [{ flow: fig.flow }, { flow: other, turned: true }];
    }
    return [{ flow: fig.flow }];
  }
  const other = fig.flow === 'right' ? 'down' : 'right';
  const v = [];
  if (fig.pattern === 'pipeline') {
    const mode = (flow) => (flow === 'right' ? 's' : 'z');
    for (const wrap of [1, 2, 3]) v.push({ flow: fig.flow, wrap, wrapMode: mode(fig.flow) });
    v.push({ flow: other, wrap: 1, wrapMode: mode(other), turned: true });
    v.push({ flow: other, wrap: 2, wrapMode: mode(other), turned: true });
  } else if (fig.pattern === 'cycle') {
    for (const aspect of [1.35, 1, 1.75]) v.push({ flow: fig.flow, aspect });
  } else if (fig.pattern === 'tree' || fig.pattern === 'layers') {
    v.push({ flow: fig.flow });
    v.push({ flow: other, turned: true });
  } else v.push({ flow: fig.flow });
  return v;
}

// The reader's first screen: a 1600 × 1000 window less its bars and margins.

function screenDirectVariants(fig, medium) {
  const W = medium.width ?? 1440;
  if (fig.kind === 'timeline') return [1, 0.8, 0.62].map((f, i) => ({ flow: fig.flow, screenW: Math.round(W * f), ...(i ? { turned: false } : {}) }));
  if (fig.kind === 'sequence') return [{ flow: fig.flow, screenW: Math.round(W * 0.95) }, { flow: fig.flow }];
  // A waterfall's rows are its spans; what can change is how wide its time
  // scale runs: its own width, or across the window so short spans read.
  if (fig.kind === 'waterfall') return [{ flow: fig.flow }, { flow: fig.flow, fillW: Math.round(W * 0.95) }];
  // A quadrant board near square, or wider like the window.
  if (fig.kind === 'quadrant') return [{ flow: fig.flow }, { flow: fig.flow, boardAspect: 1.6 }];
  // Panels in the authored grid, then (unless the author fixed the columns)
  // other column counts, then with the panels that can turn turned.
  if (fig.kind === 'multipanel') {
    const n = fig.panels.length;
    const v = [{ flow: fig.flow }];
    if (!fig.colsGiven) for (const cols of [...new Set([Math.ceil(n / 2), Math.ceil(n / 3), 1])]) if (cols !== fig.cols && cols >= 1 && n > 1) v.push({ flow: fig.flow, cols });
    v.push({ flow: fig.flow, turnPanels: true, turned: true });
    return v;
  }
  return [{ flow: fig.flow }];
}

const CONFIG_ORDER = (sizes) => {
  const out = [];
  for (const s of sizes) for (const d of ['normal', 'tight']) out.push({ labelSize: s, density: d });
  out.push({ labelSize: sizes[sizes.length - 1], density: 'compact' });
  return out;
};

const limits = (medium) => (medium.unbounded ? { w: Infinity, h: Infinity } : { w: medium.width, h: medium.maxHeight ?? Infinity });

// The wrap mode is the v1 default for the flow ('s' across, 'z' down) unless marked.
function variantKey(v) { return `${v.flow}/w${v.wrap ?? 1}${v.wrapMode && (v.wrap ?? 1) > 1 && v.wrapMode !== (v.flow === 'right' ? 's' : 'z') ? `/${v.wrapMode}` : ''}${v.screenW ? `/s${v.screenW}` : ''}${v.weighted ? '/wt' : ''}${v.tie === 'reverse' ? '/tr' : ''}${v.tierOrder ? `/t-${v.tierOrder}` : ''}${v.mirror ? '/m' : ''}${v.aspect ? `/a${v.aspect}` : ''}${v.mindmapMode ? `/${v.mindmapMode}` : ''}${v.domainCols ? `/d${v.domainCols}` : ''}${v.gridAll ? '/grid' : ''}${v.fillW ? `/f${v.fillW}` : ''}${v.boardAspect ? `/b${v.boardAspect}` : ''}${v.cols ? `/c${v.cols}` : ''}${v.turnPanels ? '/tp' : ''}`; }

// Flow edges whose arrow points against the figure's reading direction.
function againstFlow(scene) {
  let n = 0;
  for (const e of scene.edges) {
    if (e.kind !== 'flow') continue;
    const a = e.points[0], b = e.points[e.points.length - 1];
    const d = scene.flow === 'right' ? b[0] - a[0] : b[1] - a[1], across = scene.flow === 'right' ? Math.abs(b[1] - a[1]) : Math.abs(b[0] - a[0]);
    if (d < -1 && Math.abs(d) > across * 0.5) n++;
  }
  return n;
}

function scoreScene(scene, theme, medium, variant, fig, geo) {
  const m = theme.m;
  const [, hi] = medium.type.label;
  const parts = {
    hard: 1000 * geo.hard,
    crossings: 9 * geo.crossings.count,
    bends: 1.1 * geo.bends,
    // Messages in a sequence run between fixed lifelines: their length is the
    // spacing, not a detour.
    length: fig.kind === 'sequence' ? 0 : 0.35 * (geo.length / m.gap),
    // A clash or a line drawn on top of another fails the gate: any passing
    // arrangement must beat it, however many more crossings it has.
    labels: 400 * geo.labelClashes.length + 2 * geo.noteClashes.length,
    parallel: 6 * geo.parallel.length + 400 * geo.parallel.filter((p) => p.separation < 0.6).length + 1.5 * geo.jogs.length,
    size: 26 * (1 - theme.labelSize / hi),
    density: { normal: 0, tight: 3, compact: 8 }[theme.density],
    // Wrapping costs a page column its reading order; on screen it is how a
    // long chain fits the window, so it costs less there.
    wrap: (onScreen(medium) ? 4 : 12) * (scene.bands - 1),
    turned: variant.turned ? (fig.flowGiven ? 12 : 2.5) : 0,
    mirror: variant.mirror ? 0.4 : 0,
    // Panels moved off the authored grid: worth it only when that grid opens too small.
    // A board or time scale stretched past its own size: only when it reads better.
    regrid: variant.cols ? 3 : variant.boardAspect || variant.fillW ? 1 : 0,
    against: 1.5 * againstFlow(scene),
    aspect: 0,
  };
  const lim = limits(medium);
  if (onScreen(medium)) {
    // The reader opens on the whole figure: a shape near the window's reads at
    // a size people can read without zooming. Outside 1.2–2.2 : 1 the cost
    // grows with the log of the distance; under 11 px of label it grows fast.
    const ratio = scene.width / Math.max(1, scene.height);
    const off = ratio < 1.2 ? Math.log(1.2 / ratio) : ratio > 2.2 ? Math.log(ratio / 2.2) : 0;
    const fit = Math.min(1, SCREEN.w / Math.max(1, scene.width), SCREEN.h / Math.max(1, scene.height));
    // A figure that opens at full size reads fine whatever its shape.
    parts.aspect = (fit < 1 ? 14 : 4) * off;
    const eff = theme.labelSize * fit;
    parts.legibility = eff < SCREEN.minText ? 14 * (SCREEN.minText - eff) : 0;
    // On screen there is room to choose: crossings and long lines weigh more,
    // and a line more than twice as long as the gap it bridges is a detour.
    if (fig.kind !== 'sequence') {
      parts.crossings = 12 * geo.crossings.count;
      parts.length = 0.5 * (geo.length / m.gap);
      parts.detour = detourCost(scene, m);
    }
    // A label as near another line as its own reads as that line's.
    parts.ownership = 5 * (geo.labelOwnership?.length ?? 0);
  } else if (medium.canvas) {
    const target = lim.w / lim.h, got = scene.content.w / Math.max(1, scene.content.h);
    parts.aspect = 9 * Math.abs(Math.log(got / target));
  } else if (lim.h !== Infinity) {
    // a figure taller than it is wide costs page space in a column
    const tall = scene.height / Math.max(1, scene.width);
    if (tall > 1.6) parts.aspect = 3 * (tall - 1.6);
  }
  const total = Object.values(parts).reduce((s, v) => s + v, 0);
  return { total: round(total, 2), parts: Object.fromEntries(Object.entries(parts).filter(([, v]) => v).map(([k, v]) => [k, round(v, 2)])) };
}

// Each edge whose drawn length is more than twice the gap between its two
// boxes costs a little, capped per edge so one long feedback line cannot
// decide the layout alone.
function detourCost(scene, m) {
  const boxes = new Map([...scene.nodes.map((n) => [n.id, n]), ...(scene.groups ?? []).map((g) => [g.id, g])]);
  let cost = 0;
  for (const e of scene.edges) {
    if (e.from === e.to || !e.length) continue;
    const a = boxes.get(e.from), b = boxes.get(e.to);
    if (!a || !b) continue;
    const dx = Math.max(0, Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) - (a.w + b.w) / 2);
    const dy = Math.max(0, Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) - (a.h + b.h) / 2);
    const ratio = e.length / Math.max(dx + dy, m.gap);
    if (ratio > 2) cost += Math.min(6, 1.5 * (ratio - 2));
  }
  return cost;
}

// resolved: a loaded style; fonts: outline fonts for it; prefer: a variant kept from the last run.
export function solve(fig, resolved, medium, { fonts = null, prefer = null, showTitle, only = null, labelSize = null, legend = false } = {}) {
  const lim = limits(medium);
  // a locked set fixes the label size; otherwise try the medium's range from the top
  const sizes = labelSize ? [labelSize] : labelSizes(medium);
  const configs = CONFIG_ORDER(sizes);
  // The figure's brand marks travel on the theme to every measured box, panels included.
  const brands = brandIndex(fig.brandMarks);
  const themeFor = (cfg) => Object.assign(makeTheme(resolved, medium, { labelSize: cfg.labelSize, density: cfg.density, fonts }), { brands });
  const tried = [];
  const candidates = [];
  const fitsBox = (w, h) => w <= lim.w + 0.5 && h <= lim.h + 0.5;
  // Room left for boxes once the margin and the pen's reach are taken off both sides.
  const bleedOf = (theme) => theme.pen.width / 2 + theme.limits.maxDisplacement + (theme.pen.overshoot ?? 0);
  const roomOf = (theme) => lim.w - 2 * theme.m.margin - 2 * bleedOf(theme);
  const roomHOf = (theme) => lim.h - 2 * theme.m.margin - 2 * bleedOf(theme);

  const attempt = (variant) => {
    const isV2 = (fig.schema ?? 1) >= 2 || !!fig.kind;
    if (medium.unbounded) {
      // Unbounded interactive/canvas medium: solve once at comfortable reading scale!
      const cfg = configs[0];
      const theme = themeFor(cfg);
      const scene = buildScene(fig, theme, medium, { ...variant, availMain: variant.screenW ?? Infinity, screen: onScreen(medium) }, { showTitle, legend });
      const geo = measureGeometry(scene, theme);
      return { variant, theme, scene, geo, fits: true, config: cfg, natural: { w: scene.natural.w, h: scene.natural.h, labelSize: cfg.labelSize } };
    }
    if (isV2 && DIRECT_SCENE_KINDS.has(fig.kind)) {
      let last = null;
      for (let i = 0; i < configs.length; i++) {
        const theme = themeFor(configs[i]);
        const scene = buildScene(fig, theme, medium, { ...variant, availMain: roomOf(theme), availCross: roomHOf(theme) }, { showTitle, legend });
        const geo = measureGeometry(scene, theme);
        const ok = fitsBox(scene.natural.w, scene.natural.h);
        last = { variant, theme, scene, geo, fits: ok, config: configs[i], natural: { w: scene.natural.w, h: scene.natural.h, labelSize: configs[i].labelSize } };
        if (ok) break;
      }
      return last;
    }
    // Cheap pass: layout only, to find the first configuration whose boxes fit.
    let start = -1, lastNatural = null;
    for (let i = 0; i < configs.length; i++) {
      const theme = themeFor(configs[i]);
      const layout = isV2 ? layoutRoutedFamily(fig, theme, { ...variant, availMain: roomOf(theme) }) : layoutFig(fig, theme, { ...variant, availMain: roomOf(theme) });
      const w = layout.box.w + 2 * theme.m.margin + 2 * bleedOf(theme), h = layout.box.h + 2 * theme.m.margin + 2 * bleedOf(theme);
      lastNatural = { w, h, labelSize: configs[i].labelSize, bands: layout.bands ?? 1 };
      if ((variant.wrap ?? 1) > (layout.bands ?? 1)) return { variant, skipped: 'no-such-wrap' };
      if (fitsBox(w, h)) { start = i; break; }
    }
    if (start < 0) return { variant, fits: false, natural: lastNatural };
    // Full pass: routes, labels and notes can push the canvas out, so step down if needed.
    let last = null;
    for (let i = start; i < Math.min(configs.length, start + 4); i++) {
      const theme = themeFor(configs[i]);
      const scene = buildScene(fig, theme, medium, { ...variant, availMain: roomOf(theme) }, { showTitle, legend });
      const geo = measureGeometry(scene, theme);
      const ok = fitsBox(scene.natural.w, scene.natural.h);
      last = { variant, theme, scene, geo, fits: ok, config: configs[i], natural: { w: scene.natural.w, h: scene.natural.h, labelSize: configs[i].labelSize } };
      if (ok) break;
    }
    return last;
  };

  const variants = only ? [only] : structuralVariants(fig, medium);
  if (prefer && !only) {
    const kept = attempt(prefer);
    if (kept?.fits && kept.geo.hard === 0) {
      const score = scoreScene(kept.scene, kept.theme, medium, prefer, fig, kept.geo);
      return finish(kept, score, [{ ...summary(kept, score), kept: true }], 'kept the layout chosen last time', medium, sizes);
    }
  }
  // Ordering variants often land on the same box positions (no cycle to
  // break, no tie to flip); routing is the expensive part, so a layout seen
  // before is not routed again.
  const seenLayouts = new Set();
  const isV2fig = (fig.schema ?? 1) >= 2 || !!fig.kind;
  // Every arrangement looked at, including ones that came out the same as an
  // earlier one, for the receipt's "tried automatically".
  const considered = [];
  for (const v of variants) {
    considered.push(variantKey(v));
    if (medium.unbounded && isV2fig && variants.length > 1 && !DIRECT_SCENE_KINDS.has(fig.kind)) {
      const theme = themeFor(configs[0]);
      const lay = layoutRoutedFamily(fig, theme, { ...v, availMain: Infinity, screen: onScreen(medium) });
      const sig = `${lay.flow}|${[...lay.nodes.values()].map((n) => `${n.id}:${Math.round(n.x)},${Math.round(n.y)},${Math.round(n.w)},${Math.round(n.h)}`).join(';')}`;
      if (seenLayouts.has(sig)) continue;
      seenLayouts.add(sig);
    }
    const res = attempt(v);
    if (!res || res.skipped) continue;
    tried.push(res);
    if (res.fits) candidates.push({ ...res, score: scoreScene(res.scene, res.theme, medium, v, fig, res.geo) });
  }
  // On screen, a compound-grid figure whose best arrangement is still a long
  // strip that opens too small is folded into bands and turned, and those
  // compete with it on the same score. Only then: most figures never pay for
  // the extra routing.
  if (candidates.length && !only && onScreen(medium) && usesCompoundGrid(fig) && !fig.tiers?.length && !fig.layoutIntent?.wrap) {
    const best = [...candidates].sort((a, b) => a.score.total - b.score.total)[0];
    const s = best.scene, ratio = s.width / Math.max(1, s.height);
    const fit = Math.min(1, SCREEN.w / Math.max(1, s.width), SCREEN.h / Math.max(1, s.height));
    const flow = best.variant.flow ?? fig.flow ?? 'right';
    const long = flow === 'right' ? ratio > 2.2 : ratio < 1 / 1.6;
    // Only a strip that opens clearly shrunk: one that nearly fits reads fine.
    if (long && fit < 0.9) {
      const base = { ...best.variant };
      const more = [{ ...base, wrap: 2, wrapMode: 's' }, { ...base, wrap: 2, wrapMode: 'z' }, { ...base, wrap: 3, wrapMode: 's' }, { ...base, flow: flow === 'right' ? 'down' : 'right', turned: true }];
      for (const v of more) {
        considered.push(variantKey(v));
        const res = attempt(v);
        if (!res?.fits) continue;
        if ((v.wrap ?? 1) > 1 && (res.scene.bands ?? 1) < 2) continue;
        tried.push(res);
        candidates.push({ ...res, score: scoreScene(res.scene, res.theme, medium, v, fig, res.geo) });
      }
    }
  }
  // Mirror the branch side of the best candidate when it has branches (v1 pipeline).
  if (candidates.length && fig.pattern === 'pipeline' && !fig.kind && !only) {
    const best = [...candidates].sort((a, b) => a.score.total - b.score.total)[0];
    const lanes = new Set(best.scene.nodes.map((n) => (best.scene.flow === 'right' ? Math.round(n.anchor?.y ?? n.y + n.h / 2) : Math.round(n.x + n.w / 2))));
    if (lanes.size > 1) {
      const res = attempt({ ...best.variant, mirror: true });
      if (res?.fits) { tried.push(res); candidates.push({ ...res, score: scoreScene(res.scene, res.theme, medium, res.variant, fig, res.geo) }); }
    }
  }
  if (candidates.length) {
    candidates.sort((a, b) => a.score.total - b.score.total || variantKey(a.variant).localeCompare(variantKey(b.variant)));
    const chosen = candidates[0];
    const table = candidates.map((c) => summary(c, c.score));
    const why = candidates.length === 1 ? 'the only arrangement that fits this medium'
      : `lowest score of ${candidates.length} arrangements that fit (${Object.entries(chosen.score.parts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(', ') || 'no penalties'})`;
    return { ...finish(chosen, chosen.score, table, why, medium, sizes), considered };
  }
  // Nothing fits. Render the least-overflowing arrangement at the smallest size
  // so the receipt can say how far off it is.
  const overflow = (t) => Math.max(t.natural.w / lim.w, lim.h === Infinity ? 0 : t.natural.h / lim.h);
  const least = tried.filter((t) => t.natural).sort((a, b) => overflow(a) - overflow(b))[0];
  const cfg = configs[configs.length - 1];
  const theme = themeFor(cfg);
  const variant = least?.variant ?? variants[0];
  const scene = least?.scene ?? buildScene(fig, theme, medium, { ...variant, availMain: roomOf(theme) }, { showTitle, legend });
  const usedTheme = least?.theme ?? theme;
  const geo = least?.geo ?? measureGeometry(scene, usedTheme);
  const k = Math.min(lim.w / scene.natural.w, lim.h === Infinity ? Infinity : lim.h / scene.natural.h, 1);
  const fit = {
    fits: false, neededSize: usedTheme.labelSize * k, naturalWidth: scene.natural.w, naturalHeight: scene.natural.h,
    tried: [...new Set(['tighten', ...sizes.map((s) => `size:${s}`), ...tried.map((t) => ((t.variant.wrap ?? 1) > 1 ? `wrap:${t.variant.wrap}` : t.variant.turned ? `flow:${t.variant.flow}` : null)).filter(Boolean)])],
  };
  return { scene, theme: usedTheme, variant, geometry: geo, fit, score: null, candidates: tried.filter((t) => t.natural).map((t) => ({ variant: variantKey(t.variant), fits: false, width: round(t.natural.w, 1), height: round(t.natural.h, 1), labelSize: t.natural.labelSize })), reason: 'nothing fits; showing the closest arrangement' };
}

function summary(c, score) {
  return {
    variant: variantKey(c.variant), labelSize: c.config.labelSize, density: c.config.density, fits: true,
    width: round(c.scene.width, 1), height: round(c.scene.height, 1), score: score.total,
    crossings: c.geo.crossings.count, bends: c.geo.bends, parts: score.parts,
  };
}

function finish(c, score, table, reason, medium, sizes) {
  return {
    scene: c.scene, theme: c.theme, variant: c.variant, geometry: c.geo, score, candidates: table, reason,
    fit: { fits: true, labelSize: c.config.labelSize, density: c.config.density, sizesTried: sizes },
  };
}

// A plain-data copy of the scene: what scene.json holds.
export function serializeScene(scene, extra = {}) {
  if ((scene.schemaVersion ?? 1) >= 2) return serializeSceneV2(scene, extra);
  const r = (v) => round(v, 2);
  const pts = (list) => list.map((p) => [r(p[0]), r(p[1])]);
  const text = (b) => (b ? { role: b.role, size: r(b.size), lines: b.lines.map((l) => ({ text: l.text, x: r(l.x), y: r(l.y), width: r(l.width) })) } : null);
  const rect = (o) => ({ x: r(o.x), y: r(o.y), w: r(o.w), h: r(o.h) });
  return {
    schema: 1, ...extra, unit: scene.unit, width: scene.width, height: scene.height, pattern: scene.pattern, flow: scene.flow,
    nodes: scene.nodes.map((n) => ({ id: n.id, kind: n.kind, shape: n.shape, glyph: n.glyph ?? undefined, state: n.state ?? undefined, focal: n.focal || undefined, ...rect(n), label: text(n.label), note: text(n.note) ?? undefined })),
    groups: scene.groups.map((g) => ({ id: g.id, ...rect(g), depth: g.depth, members: g.memberIds, title: text(g.title) ?? undefined })),
    edges: scene.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, kind: e.kind, geometry: e.geometry, fromSide: e.fromSide ?? undefined, toSide: e.toSide ?? undefined, points: pts(e.points), bends: e.bends, label: e.labelBox ? { ...rect(e.labelBox.rect), ...text(e.labelBox.block) } : undefined })),
    notes: scene.notes.map((n) => ({ id: n.id, at: n.at, kind: n.kind, ...rect(n.rect), ...text(n.block), leader: n.leader ? pts(n.leader) : undefined })),
    texts: scene.texts.map((t) => ({ id: t.id, ...rect(t.rect), ...text(t.block) })),
  };
}

export { variantKey };
