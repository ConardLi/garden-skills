// Diagram Family Plugins: `multipanel` (Academic (a)/(b)/(c) multi-panel joint
// composition with unified typography scale & shared legend) AND `quadrant`
// (2x2 positioning & priority matrix with semantic scoring and de-overlapping).
// Pure JS (Node + Browser).
import {
  ID_RE, structDiag, mapRoleToKind, scanForbiddenCoordinates,
  normalizeSourcesList, normalizeRepositoryField, normalizeViews,
} from '../core/schema.mjs';
import { maxOf, sum, snap, clamp, rectsOverlap, translatePath } from '../lib/util.mjs';
import { measureNode, finishNode, block } from '../lib/measure.mjs';
import { baselineOf } from '../lib/text.mjs';

// ==================== QUADRANT (2x2 MATRIX) ====================

const RANK_SCORE = { low: 25, medium: 50, mid: 50, high: 78 };

function parseScore(val, fallback = 50, scale = 1) {
  if (typeof val === 'number' && Number.isFinite(val)) return clamp(val * scale, 4, 96);
  if (typeof val === 'string' && val.toLowerCase() in RANK_SCORE) return RANK_SCORE[val.toLowerCase()];
  return fallback;
}

export function normalizeQuadrantFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out, { allowSizeToken: true });
  const repository = normalizeRepositoryField(raw.repository, out);

  const xAxis = {
    label: typeof raw.xAxis === 'string' ? raw.xAxis : (raw.xAxis?.label ?? 'Effort / Cost'),
    low: raw.xAxis?.low ?? 'Low',
    high: raw.xAxis?.high ?? 'High',
  };
  const yAxis = {
    label: typeof raw.yAxis === 'string' ? raw.yAxis : (raw.yAxis?.label ?? 'Impact / Value'),
    low: raw.yAxis?.low ?? 'Low',
    high: raw.yAxis?.high ?? 'High',
  };
  const qLabels = {
    topLeft: raw.quadrants?.topLeft ?? 'Quick Wins',
    topRight: raw.quadrants?.topRight ?? 'Strategic Bets',
    bottomLeft: raw.quadrants?.bottomLeft ?? 'Low Priority',
    bottomRight: raw.quadrants?.bottomRight ?? 'Re-evaluate',
  };

  const rawItems = Array.isArray(raw.items ?? raw.nodes) ? (raw.items ?? raw.nodes) : [];
  // Scores are 0..100. A figure whose every numeric score lies in 0..1 was written as fractions.
  const authored = rawItems.flatMap((it) => [it?.xScore ?? it?.effort ?? it?.cost, it?.yScore ?? it?.impact ?? it?.value])
    .filter((v) => typeof v === 'number' && Number.isFinite(v));
  const scale = authored.length && authored.every((v) => v >= 0 && v <= 1) ? 100 : 1;

  const items = [];
  const nodeById = new Map();
  for (const [i, it] of rawItems.entries()) {
    const id = it?.id ?? `item_${i + 1}`;
    const subject = `item:${id}`;
    if (!it || typeof it !== 'object' || !ID_RE.test(id)) {
      out.push(structDiag('struct/node-id', 'error', subject, 'Each quadrant item needs a valid "id".'));
      continue;
    }
    if (nodeById.has(id)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate item "${id}".`)); continue; }
    // Allow quadrant preset ('top-right', 'top-left', 'bottom-right', 'bottom-left') OR semantic xScore / yScore [0..100]
    const xs = it.xScore ?? it.effort ?? it.cost ?? null;
    const ys = it.yScore ?? it.impact ?? it.value ?? null;
    const q = String(it.quadrant ?? '').toLowerCase();
    const xVal = xs !== null ? parseScore(xs, 50, scale) : q.includes('right') ? 72 : q.includes('left') ? 28 : 50;
    const yVal = ys !== null ? parseScore(ys, 50, scale) : q.includes('top') ? 74 : q.includes('bottom') ? 26 : 50;
    const role = xVal >= 50 && yVal >= 50 ? 'module' : xVal < 50 && yVal >= 50 ? 'store' : xVal < 50 && yVal < 50 ? 'external' : 'decision';
    const label = typeof it.label === 'string' && it.label.trim() ? it.label.trim() : id;
    const note = typeof it.note === 'string' && it.note.trim() ? it.note.trim() : null;

    const item = {
      id,
      index: items.length,
      schema: 2,
      xScore: xVal,
      yScore: yVal,
      itemSize: ['sm', 'md', 'lg'].includes(it.size) ? it.size : 'md',
      kind: mapRoleToKind(it.role ?? role, role),
      role: String(it.role ?? role),
      shapeOverride: 'pill',
      label,
      rawLabel: label,
      note,
      rawNote: note,
      focal: it.focal === true,
      sources: normalizeSourcesList(it.sources, subject, out),
      parent: null,
    };
    items.push(item);
    nodeById.set(id, item);
  }
  if (!items.length) out.push(structDiag('struct/no-nodes', 'error', 'fig.items', 'A quadrant diagram needs at least one item in "items".'));

  return {
    fig: {
      schema: 2,
      kind: 'quadrant',
      pattern: 'quadrant',
      flow: 'right',
      flowGiven: true,
      title: raw.title ?? '',
      subtitle: raw.subtitle ?? '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views, new Set(nodeById.keys()), out),
      cards: raw.cards ?? [],
      xAxis,
      yAxis,
      qLabels,
      items,
      nodes: items,
      edges: [],
      groups: [],
      mainPath: [],
      notes: [],
      hints: { break: [], side: {}, align: [] },
      nodeById,
      groupById: new Map(),
    },
    diagnostics: out,
  };
}

export function compileQuadrantScene(fig, theme, medium, room = { w: Infinity, h: Infinity }, variant = {}) {
  const m = theme.m;
  const measured = new Map();
  for (const it of fig.items) {
    const mn = measureNode(it, theme, 'right');
    const scale = it.itemSize === 'lg' ? 1.15 : it.itemSize === 'sm' ? 0.88 : 1;
    mn.w = Math.round(mn.w * scale);
    mn.h = Math.round(mn.h * scale);
    measured.set(it.id, mn);
  }

  const maxItemW = maxOf(fig.items, (it) => measured.get(it.id).w, 72 * theme.k);
  const maxItemH = maxOf(fig.items, (it) => measured.get(it.id).h, 34 * theme.k);
  const boardSide = Math.max(360 * theme.k, Math.ceil(Math.sqrt(fig.items.length + 3)) * (maxItemW + 32 * theme.k));
  // A screen candidate may widen the board towards the window's shape.
  let boardW = boardSide * (variant.boardAspect ?? 1.18);
  let boardH = boardSide;
  // The y-axis words sit left of the board: leave room for the widest of them.
  const yAxisW = maxOf([`↑ ${fig.yAxis.high}`, fig.yAxis.label, `↓ ${fig.yAxis.low}`], (str) => block(theme, 'note', str, { maxLines: 1 }).width, 0);
  const leftAxisPad = Math.max(28 * theme.k, yAxisW + 10 * theme.k);
  const topPad = 12 * theme.k;
  const bottomAxisPad = 32 * theme.k;
  // A finite medium gets a board of the room it has (it need not be square), as long as
  // each quadrant still holds its widest item beside its name and its tallest item below it.
  if (Number.isFinite(room.w) || Number.isFinite(room.h)) {
    const qTitleH = block(theme, 'group', 'Ag', { maxLines: 1 }).height;
    const minW = 2 * (maxItemW + 34 * theme.k);
    const minH = 2 * (maxItemH + qTitleH + 34 * theme.k);
    boardW = Math.max(minW, Math.min(boardW, room.w - leftAxisPad - 8 * theme.k));
    boardH = Math.max(minH, Math.min(boardH, room.h - topPad - bottomAxisPad));
  }

  const bx = leftAxisPad, by = topPad;
  const halfW = boardW / 2, halfH = boardH / 2;

  // 4 Quadrant background regions as groups
  const qSpecs = [
    { id: 'q-tl', label: fig.qLabels.topLeft, x: bx, y: by, w: halfW, h: halfH },
    { id: 'q-tr', label: fig.qLabels.topRight, x: bx + halfW, y: by, w: halfW, h: halfH },
    { id: 'q-bl', label: fig.qLabels.bottomLeft, x: bx, y: by + halfH, w: halfW, h: halfH },
    { id: 'q-br', label: fig.qLabels.bottomRight, x: bx + halfW, y: by + halfH, w: halfW, h: halfH },
  ];

  const groups = qSpecs.map((q, idx) => {
    const tb = block(theme, 'group', q.label, { maxLines: 1, maxWidth: q.w - 16 * theme.k });
    const tx = idx % 2 === 0 ? q.x + 10 * theme.k : q.x + q.w - tb.width - 10 * theme.k;
    const ty = idx < 2 ? q.y + 8 * theme.k : q.y + q.h - tb.height - 8 * theme.k;
    tb.x = tx; tb.top = ty; tb.align = 'left';
    tb.lines.forEach((ln, li) => { ln.x = tx; ln.y = ty + baselineOf(tb, theme.type.group.face, li); });
    return {
      id: q.id,
      x: q.x,
      y: q.y,
      w: q.w,
      h: q.h,
      depth: 1,
      index: idx,
      label: q.label,
      boundaryType: 'quadrant',
      memberIds: [],
      title: tb,
      titleSide: 'top',
      titleRect: { x: tx, y: ty, w: tb.width, h: tb.height },
    };
  });

  // Place items at normalized (xScore, yScore) inside their quadrant and resolve any overlap
  const padIn = 26 * theme.k;
  const placed = [];
  for (const it of fig.items) {
    const mn = measured.get(it.id);
    let cx = bx + padIn + ((it.xScore / 100) * (boardW - 2 * padIn));
    let cy = by + boardH - padIn - ((it.yScore / 100) * (boardH - 2 * padIn));
    // Clamp strictly to stay inside its intended quadrant
    const qxMin = it.xScore >= 50 ? bx + halfW + 8 * theme.k : bx + 8 * theme.k;
    const qxMax = it.xScore >= 50 ? bx + boardW - 8 * theme.k : bx + halfW - 8 * theme.k;
    const qyMin = it.yScore >= 50 ? by + 26 * theme.k : by + halfH + 8 * theme.k;
    const qyMax = it.yScore >= 50 ? by + halfH - 8 * theme.k : by + boardH - 26 * theme.k;

    let rx = clamp(cx - mn.w / 2, qxMin, Math.max(qxMin, qxMax - mn.w));
    let ry = clamp(cy - mn.h / 2, qyMin, Math.max(qyMin, qyMax - mn.h));

    // Spiral nudge if overlapping an already-placed item
    for (let step = 1; step <= 24; step++) {
      const cand = { x: rx, y: ry, w: mn.w, h: mn.h };
      if (!placed.some((p) => rectsOverlap(cand, p, 6 * theme.k))) break;
      const angle = step * 1.15;
      const rad = step * (maxItemH * 0.36);
      rx = clamp(cx - mn.w / 2 + Math.cos(angle) * rad, qxMin, Math.max(qxMin, qxMax - mn.w));
      ry = clamp(cy - mn.h / 2 + Math.sin(angle) * rad, qyMin, Math.max(qyMin, qyMax - mn.h));
    }
    mn.x = snap(rx, m.grid);
    mn.y = snap(ry, m.grid);
    placed.push(finishNode(mn, theme));
  }

  // Axis lines & labels
  const decors = [
    { kind: 'line', a: [bx, by + halfH], b: [bx + boardW, by + halfH], width: theme.pen.width * 1.2 },
    { kind: 'line', a: [bx + halfW, by], b: [bx + halfW, by + boardH], width: theme.pen.width * 1.2 },
  ];
  const texts = [];
  const addAxisText = (id, str, x, y, align = 'center', bold = false) => {
    const b = block(theme, 'note', str, { maxLines: 1 });
    const lx = align === 'center' ? x - b.width / 2 : align === 'right' ? x - b.width : x;
    b.x = lx; b.top = y; b.align = align;
    b.lines.forEach((ln, li) => { ln.x = lx; ln.y = y + baselineOf(b, theme.type.note.face, li); });
    texts.push({ id, role: 'note', block: b, rect: { x: lx, y, w: b.width, h: b.height }, color: bold ? 'ink' : 'muted', bold });
  };
  addAxisText('xaxis-title', `${fig.xAxis.low}  ←  ${fig.xAxis.label}  →  ${fig.xAxis.high}`, bx + halfW, by + boardH + 8 * theme.k, 'center', true);
  addAxisText('yaxis-top', `↑ ${fig.yAxis.high}`, 2 * theme.k, by + 4 * theme.k, 'left', false);
  addAxisText('yaxis-mid', fig.yAxis.label, 2 * theme.k, by + halfH - 8 * theme.k, 'left', true);
  addAxisText('yaxis-low', `↓ ${fig.yAxis.low}`, 2 * theme.k, by + boardH - 18 * theme.k, 'left', false);

  const totalW = bx + boardW + 8 * theme.k;
  const totalH = by + boardH + bottomAxisPad;

  return {
    schema: 2,
    schemaVersion: 2,
    kind: 'quadrant',
    pattern: 'quadrant',
    flow: 'right',
    bands: 1,
    unit: medium.unit,
    nodes: placed,
    groups,
    edges: [],
    notes: [],
    texts,
    decors,
    content: { x: 0, y: 0, w: totalW, h: totalH },
  };
}

// ==================== MULTIPANEL ((a), (b), (c) JOINT ACADEMIC FIGURE) ====================

export function normalizeMultipanelFamily(raw, normalizeChildFn) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository, out);
  const rawPanels = Array.isArray(raw.panels) ? raw.panels : [];
  if (!rawPanels.length) {
    out.push(structDiag('struct/no-panels', 'error', 'fig.panels', 'A multipanel figure requires a non-empty "panels" array.'));
  }

  const panels = [];
  const allNodes = [];
  const allEdges = [];
  const nodeById = new Map();

  for (const [i, p] of rawPanels.entries()) {
    const pid = p?.id ?? String.fromCharCode(97 + i);
    const letter = `(${String.fromCharCode(97 + i)})`;
    const pLabel = typeof p?.label === 'string' && p.label.trim()
      ? (/^\([a-z]\)/i.test(p.label.trim()) ? p.label.trim() : `${letter} ${p.label.trim()}`)
      : letter;
    const childRaw = p?.figure ?? p;
    if (!childRaw || typeof childRaw !== 'object') {
      out.push(structDiag('multipanel/panel-figure', 'error', `panel:${pid}`, 'Each panel needs a "figure" specification.'));
      continue;
    }
    const { fig: subFig, diagnostics: subDiag } = normalizeChildFn({ ...childRaw, schema: childRaw.schema ?? 2 });
    for (const d of subDiag) out.push({ ...d, subject: `panel:${pid}/${d.subject}` });
    if (!subFig) continue;
    panels.push({ id: pid, label: pLabel, span: Number.isInteger(p.span) && p.span > 0 ? p.span : 1, fig: subFig });
    for (const n of subFig.nodes || []) {
      const prefId = `${pid}_${n.id}`;
      const copy = { ...n, id: prefId };
      allNodes.push(copy);
      nodeById.set(prefId, copy);
    }
    for (const e of subFig.edges || []) {
      allEdges.push({ ...e, id: `${pid}_${e.id}`, from: `${pid}_${e.from}`, to: `${pid}_${e.to}` });
    }
  }

  const arrange = ['row', 'column', 'grid'].includes(raw.arrange) ? raw.arrange : 'row';
  const cols = Number.isInteger(raw.cols) && raw.cols > 0 ? raw.cols : (arrange === 'column' ? 1 : panels.length);

  return {
    fig: {
      schema: 2,
      kind: 'multipanel',
      pattern: 'multipanel',
      flow: 'right',
      flowGiven: true,
      arrange,
      cols,
      colsGiven: Number.isInteger(raw.cols) && raw.cols > 0 || ['column', 'grid'].includes(raw.arrange),
      title: raw.title ?? '',
      subtitle: raw.subtitle ?? '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: [],
      cards: raw.cards ?? [],
      panels,
      nodes: allNodes,
      edges: allEdges,
      groups: [],
      mainPath: [],
      notes: [],
      hints: { break: [], side: {}, align: [] },
      legend: raw.legend !== false,
      nodeById,
      groupById: new Map(),
    },
    diagnostics: out,
  };
}

function shiftSubScene(subScene, prefix, dx, dy, theme) {
  const pref = (id) => `${prefix}_${id}`;
  const shiftBlk = (b) => {
    if (!b) return b;
    if (b.x != null) b.x += dx;
    if (b.top != null) b.top += dy;
    if (b.cx != null) b.cx += dx;
    for (const l of b.lines) { if (l.x != null) l.x += dx; if (l.y != null) l.y += dy; }
    return b;
  };
  const nodes = (subScene.nodes || []).map((n) => {
    const copy = { ...n, id: pref(n.id), x: n.x + dx, y: n.y + dy };
    return finishNode(copy, theme);
  });
  const groups = (subScene.groups || []).map((g) => ({
    ...g,
    id: pref(g.id),
    x: g.x + dx,
    y: g.y + dy,
    memberIds: (g.memberIds || []).map(pref),
    title: shiftBlk(g.title),
    titleRect: g.titleRect ? { ...g.titleRect, x: g.titleRect.x + dx, y: g.titleRect.y + dy } : null,
    headerDividerY: g.headerDividerY ? g.headerDividerY + dy : undefined,
    branchDividers: (g.branchDividers || []).map((bd) => ({ y: bd.y + dy, guardBlock: shiftBlk(bd.guardBlock) })),
  }));
  const edges = (subScene.edges || []).map((e) => ({
    ...e,
    id: pref(e.id),
    from: pref(e.from),
    to: pref(e.to),
    bus: e.bus ? `${prefix}:${e.bus}` : null,
    points: e.points.map((p) => [p[0] + dx, p[1] + dy]),
    poly: e.poly.map((p) => [p[0] + dx, p[1] + dy]),
    path: translatePath(e.path, dx, dy),
    labelBox: e.labelBox ? { ...e.labelBox, rect: { ...e.labelBox.rect, x: e.labelBox.rect.x + dx, y: e.labelBox.rect.y + dy }, block: shiftBlk(e.labelBox.block) } : null,
  }));
  const lifelines = (subScene.lifelines || []).map((l) => ({
    ...l,
    id: pref(l.id),
    x: l.x + dx,
    y0: l.y0 + dy,
    y1: l.y1 + dy,
    header: { ...l.header, x: l.header.x + dx, y: l.header.y + dy },
    brandBox: l.brandBox ? { ...l.brandBox, x: l.brandBox.x + dx, y: l.brandBox.y + dy } : null,
    labelBlock: shiftBlk(l.labelBlock),
    noteBlock: shiftBlk(l.noteBlock),
    activations: (l.activations || []).map((a) => ({ ...a, x: a.x + dx, y: a.y + dy })),
  }));
  const spanBars = (subScene.spanBars || []).map((s) => ({
    ...s,
    id: pref(s.id),
    parent: s.parent ? pref(s.parent) : null,
    x: s.x + dx,
    y: s.y + dy,
    rowBg: s.rowBg ? { ...s.rowBg, x: s.rowBg.x + dx, y: s.rowBg.y + dy } : null,
    treeGuide: s.treeGuide ? translatePath(s.treeGuide, dx, dy) : null,
    nameBlock: shiftBlk(s.nameBlock),
    serviceBlock: shiftBlk(s.serviceBlock),
    durBlock: shiftBlk(s.durBlock),
  }));
  const notes = (subScene.notes || []).map((nt) => ({
    ...nt,
    id: pref(nt.id),
    at: pref(nt.at),
    rect: { ...nt.rect, x: nt.rect.x + dx, y: nt.rect.y + dy },
    block: shiftBlk(nt.block),
    leader: nt.leader ? nt.leader.map((p) => [p[0] + dx, p[1] + dy]) : null,
  }));
  const texts = (subScene.texts || []).map((t) => ({
    ...t,
    id: pref(t.id),
    rect: { ...t.rect, x: t.rect.x + dx, y: t.rect.y + dy },
    block: shiftBlk(t.block),
  }));
  const decors = (subScene.decors || []).map((d) => {
    if (d.kind === 'line') return { ...d, a: [d.a[0] + dx, d.a[1] + dy], b: [d.b[0] + dx, d.b[1] + dy] };
    if (d.kind === 'rect') return { ...d, x: d.x + dx, y: d.y + dy };
    return d;
  });
  return { nodes, groups, edges, lifelines, spanBars, notes, texts, decors };
}

export function compileMultipanelScene(fig, theme, medium, buildSubSceneFn, room = { w: Infinity, h: Infinity }, variant = {}) {
  const m = theme.m;
  const panelGapX = Math.max(m.gap * 1.15, 28 * theme.k);
  const panelGapY = Math.max(m.rowGap * 1.25, 26 * theme.k);
  const panelPad = m.group.pad * 0.95;

  // Compile each sub-figure at the unified `theme` (so all panels share exact font scale!)
  const subMedium = { ...medium, unbounded: true, title: 'none', canvas: null }; // a panel is not a page: never pad it to the medium's canvas
  const buildPanels = (turn) => fig.panels.map((p) => {
    const flow = turn && ['pipeline', 'architecture', 'workflow', 'tree', 'layers', 'c4'].includes(p.fig.kind) ? (p.fig.flow === 'down' ? 'right' : 'down') : p.fig.flow;
    const subScene = buildSubSceneFn(turn ? { ...p.fig, flow } : p.fig, theme, subMedium, { flow }, { showTitle: false });
    const headerBlock = block(theme, 'group', p.label, { maxLines: 1, maxWidth: Math.max(subScene.width, m.node.maxTextW * 2) });
    const boxW = Math.max(subScene.width, headerBlock.width) + 2 * panelPad;
    const headerGap = headerBlock.height + 8 * theme.k;
    const boxH = headerGap + subScene.height + 2 * panelPad;
    return { p, subScene, headerBlock, headerGap, boxW, boxH };
  });

  // Arrange panels on grid. On a finite medium, step down from the authored column count
  // to the first arrangement that fits the room (or, failing that, overflows it least).
  // A screen candidate may turn the panels that can turn.
  let built = buildPanels(!!variant.turnPanels);
  const gridOf = (ncols) => {
    const nrows = Math.ceil(built.length / ncols);
    const colW = Array(ncols).fill(0);
    const rowH = Array(nrows).fill(0);
    built.forEach((b, idx) => {
      const r = Math.floor(idx / ncols), c = idx % ncols;
      colW[c] = Math.max(colW[c], b.boxW);
      rowH[r] = Math.max(rowH[r], b.boxH);
    });
    const w = colW.reduce((a, v) => a + v, 0) + (ncols - 1) * panelGapX;
    const h = rowH.reduce((a, v) => a + v, 0) + (nrows - 1) * panelGapY;
    return { ncols, nrows, colW, rowH, over: Math.max(0, w / room.w - 1) + Math.max(0, h / room.h - 1) };
  };
  // A screen candidate may try another column count than the authored one.
  const authored = Math.max(1, Math.min(fig.panels.length, variant.cols ?? fig.cols));
  let grid = gridOf(authored);
  if (grid.over > 0) {
    for (let n = authored - 1; n >= 1; n--) {
      const g = gridOf(n);
      if (g.over < grid.over) grid = g;
      if (g.over === 0) break;
    }
  }
  // Still too big: turn the panels that can turn, and keep whichever overflows less.
  if (grid.over > 0) {
    const plain = { built, grid };
    built = buildPanels(true);
    let turned = gridOf(authored);
    for (let n = authored - 1; n >= 1 && turned.over > 0; n--) { const g = gridOf(n); if (g.over < turned.over) turned = g; }
    if (turned.over < grid.over) grid = turned;
    else built = plain.built;
  }
  const { ncols, nrows, colW, rowH } = grid;

  const colX = [], rowY = [];
  let cx = 0, cy = 0;
  for (let c = 0; c < ncols; c++) { colX.push(cx); cx += colW[c] + (c + 1 < ncols ? panelGapX : 0); }
  for (let r = 0; r < nrows; r++) { rowY.push(cy); cy += rowH[r] + (r + 1 < nrows ? panelGapY : 0); }

  const allNodes = [], allGroups = [], allEdges = [], allLifelines = [], allSpans = [], allNotes = [], allTexts = [], allDecors = [];

  built.forEach((b, idx) => {
    const r = Math.floor(idx / ncols), c = idx % ncols;
    const px = colX[c], py = rowY[r];
    const pw = colW[c], ph = rowH[r];

    // Panel frame & bold `(a)` header
    const hb = b.headerBlock;
    hb.x = px + panelPad;
    hb.top = py + panelPad * 0.75;
    hb.align = 'left';
    hb.lines.forEach((ln, li) => { ln.x = hb.x; ln.y = hb.top + baselineOf(hb, theme.type.group.face, li); });

    const subDx = px + (pw - b.subScene.width) / 2;
    const subDy = py + panelPad + b.headerGap + (ph - 2 * panelPad - b.headerGap - b.subScene.height) / 2;
    const shifted = shiftSubScene(b.subScene, b.p.id, subDx, subDy, theme);

    allGroups.push({
      id: `panel_${b.p.id}`,
      x: snap(px, m.grid),
      y: snap(py, m.grid),
      w: snap(pw, m.grid),
      h: snap(ph, m.grid),
      depth: 0,
      index: idx,
      label: b.p.label,
      boundaryType: 'panel',
      memberIds: shifted.nodes.map((n) => n.id),
      title: hb,
      titleSide: 'top',
      titleRect: { x: hb.x, y: hb.top, w: hb.width, h: hb.height },
    });

    allNodes.push(...shifted.nodes);
    allGroups.push(...shifted.groups.map((g) => ({ ...g, depth: g.depth + 1 })));
    allEdges.push(...shifted.edges);
    allLifelines.push(...shifted.lifelines);
    allSpans.push(...shifted.spanBars);
    allNotes.push(...shifted.notes);
    allTexts.push(...shifted.texts);
    allDecors.push(...shifted.decors);
  });

  return {
    schema: 2,
    schemaVersion: 2,
    kind: 'multipanel',
    pattern: 'multipanel',
    flow: 'right',
    bands: nrows,
    unit: medium.unit,
    nodes: allNodes,
    groups: allGroups,
    edges: allEdges,
    lifelines: allLifelines,
    spanBars: allSpans,
    notes: allNotes,
    texts: allTexts,
    decors: allDecors,
    content: { x: 0, y: 0, w: cx, h: cy },
  };
}
