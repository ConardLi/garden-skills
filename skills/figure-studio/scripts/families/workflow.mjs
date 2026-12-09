// Diagram Family Plugin: `workflow` (Multi-lane horizontal or vertical swimlanes,
// optional phases, start/end terminators, diamond gateways, fork/join bars,
// exception corridors, and orthogonal A* routing).
// Pure JS (Node + Browser).
import {
  ID_RE, structDiag, mapRoleToKind, scanForbiddenCoordinates,
  normalizeSourcesList, normalizeRepositoryField, normalizeViews,
} from '../core/schema.mjs';
import { maxOf, sum, snap } from '../lib/util.mjs';
import { measureNode, finishNode, edgeLabelBlock, groupTitleBlock, block } from '../lib/measure.mjs';
import { baselineOf } from '../lib/text.mjs';
import { removeCyclesGreedy, assignRanks } from '../layout/sugiyama.mjs';
import { expandHighDegreeNodes } from '../layout/ports.mjs';
import { figLang } from '../core/roles.mjs';

export function normalizeWorkflowFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);

  const lanes = [];
  const laneById = new Map();
  for (const [i, l] of (Array.isArray(raw.lanes) ? raw.lanes : []).entries()) {
    const lid = typeof l === 'string' ? `lane_${i + 1}` : (l?.id ?? `lane_${i + 1}`);
    const label = typeof l === 'string' ? l.trim() : (l?.label ?? lid).trim();
    if (laneById.has(lid)) continue;
    const lane = { id: lid, index: lanes.length, label, variant: l?.variant ?? null };
    lanes.push(lane);
    laneById.set(lid, lane);
  }
  if (!lanes.length) {
    const def = { id: 'default', index: 0, label: 'Workflow', variant: null };
    lanes.push(def);
    laneById.set(def.id, def);
  }

  const nodes = [];
  const nodeById = new Map();
  for (const [i, n] of (Array.isArray(raw.nodes ?? raw.steps) ? (raw.nodes ?? raw.steps) : []).entries()) {
    const subject = `node:${n?.id ?? `#${i}`}`;
    if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !ID_RE.test(n.id)) {
      out.push(structDiag('struct/node-id', 'error', subject, 'Each workflow step needs a valid "id".'));
      continue;
    }
    if (nodeById.has(n.id)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate step id "${n.id}".`)); continue; }
    const laneId = n.lane && laneById.has(n.lane) ? n.lane : lanes[0].id;
    if (n.lane && !laneById.has(n.lane)) {
      out.push(structDiag('workflow/unknown-lane', 'error', subject, `Step "${n.id}" references unknown lane "${n.lane}".`, {
        evidence: { lane: n.lane, available: lanes.map((l) => l.id) },
        fixes: lanes.map((l) => ({ op: 'set-lane', target: subject, value: l.id })),
      }));
    }
    const rawType = String(n.type ?? n.role ?? n.kind ?? 'step').toLowerCase();
    const shapeOverride = ['start', 'end', 'terminator'].includes(rawType) ? 'pill'
      : ['decision', 'gateway', 'condition'].includes(rawType) ? 'diamond'
      : ['fork', 'join', 'bar'].includes(rawType) ? 'rect'
      : null;
    const themeKind = ['decision', 'gateway', 'condition', 'security'].includes(rawType) ? 'decision'
      : ['start', 'end', 'event'].includes(rawType) ? 'actor'
      : mapRoleToKind(rawType, 'module');
    const label = typeof n.label === 'string' && n.label.trim() ? n.label.trim() : n.id;
    const note = typeof (n.note ?? n.sublabel) === 'string' && (n.note ?? n.sublabel).trim() ? (n.note ?? n.sublabel).trim() : null;

    const nd = {
      id: n.id,
      index: nodes.length,
      schema: 2,
      lane: laneId,
      col: Number.isInteger(n.col) && n.col >= 0 ? n.col : null,
      stepType: rawType,
      shapeOverride,
      kind: themeKind,
      role: rawType,
      label,
      rawLabel: label,
      note,
      rawNote: note,
      tag: typeof n.tag === 'string' ? n.tag.trim() : null,
      brand: typeof n.brand === 'string' ? n.brand.trim() : null,
      state: n.state ?? (rawType === 'error' ? 'error' : null),
      focal: n.focal === true || rawType === 'end',
      sources: normalizeSourcesList(n.sources, subject, out),
      parent: laneId,
    };
    nodes.push(nd);
    nodeById.set(nd.id, nd);
  }
  if (!nodes.length) out.push(structDiag('struct/no-nodes', 'error', 'fig.nodes', 'A workflow diagram needs at least one step node.'));

  const edges = [];
  for (const [i, e] of (Array.isArray(raw.edges) ? raw.edges : []).entries()) {
    const spec = Array.isArray(e) ? { from: e[0], to: e[1], label: e[2] } : e;
    if (!spec || !nodeById.has(spec.from) || !nodeById.has(spec.to)) {
      out.push(structDiag('struct/dangling-edge', 'error', `edge:#${i}`, `Workflow edge references missing step.`));
      continue;
    }
    const rawKind = spec.kind ?? spec.variant ?? (spec.role === 'return' ? 'feedback' : 'flow');
    const kind = rawKind === 'dashed' ? 'async' : rawKind === 'default' ? 'flow' : rawKind;
    const label = typeof spec.label === 'string' && spec.label.trim() ? spec.label.trim() : null;
    edges.push({
      id: spec.id ?? `${spec.from}--${spec.to}-${i}`,
      index: edges.length,
      from: spec.from,
      to: spec.to,
      kind: ['flow', 'emphasis', 'async', 'security', 'feedback', 'skip'].includes(kind) ? kind : 'flow',
      label,
      rawLabel: label,
    });
  }

  const phases = (Array.isArray(raw.phases) ? raw.phases : []).map((p, i) => ({
    id: p.id ?? `phase_${i + 1}`,
    label: String(p.label ?? ''),
    fromCol: Number.isInteger(p.fromCol) ? p.fromCol : 0,
    toCol: Number.isInteger(p.toCol) ? p.toCol : 0,
  }));

  const groupById = new Map();
  const groups = lanes.map((l) => {
    const members = nodes.filter((n) => n.lane === l.id).map((n) => n.id);
    const g = { id: l.id, index: l.index, label: l.label, boundaryType: 'lane', variant: l.variant, members, parent: null };
    groupById.set(g.id, g);
    return g;
  });

  const validIds = new Set([...nodeById.keys(), ...groupById.keys()]);
  return {
    fig: {
      schema: 2,
      kind: 'workflow',
      pattern: 'workflow',
      flow: raw.flow === 'down' ? 'down' : 'right',
      flowGiven: raw.flow !== undefined,
      title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
      subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views ?? raw.meta?.views, validIds, out),
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      lanes,
      phases,
      nodes,
      edges,
      groups,
      mainPath: Array.isArray(raw.mainPath) ? raw.mainPath.filter((id) => nodeById.has(id)) : [],
      notes: [],
      hints: { break: [], side: {}, align: [] },
      nodeById,
      groupById,
    },
    diagnostics: out,
  };
}

export function layoutWorkflowFamily(fig, theme, variant) {
  const m = theme.m;
  const flow = variant.flow ?? fig.flow ?? 'right';
  const horiz = flow === 'right';
  const measured = new Map();
  for (const n of fig.nodes) {
    const mn = measureNode(n, theme, flow);
    if (n.stepType === 'fork' || n.stepType === 'join') {
      mn.w = horiz ? Math.max(12 * theme.k, mn.w * 0.25) : Math.max(mn.w, m.node.minW * 1.3);
      mn.h = horiz ? Math.max(mn.h * 1.4, m.node.minH * 1.6) : Math.max(12 * theme.k, mn.h * 0.25);
    }
    measured.set(n.id, mn);
  }
  expandHighDegreeNodes(measured, fig.edges, theme, { flow });
  const edgeLabels = new Map(fig.edges.filter((e) => e.label).map((e) => [e.id, edgeLabelBlock(theme, e.label)]));

  // Determine step columns (along main flow) via DAG topological ranks + authored `col` pins
  const ids = fig.nodes.map((n) => n.id);
  const pinRank = new Map();
  for (const n of fig.nodes) if (n.col !== null) pinRank.set(n.id, n.col);
  const { order, dagEdges } = removeCyclesGreedy(ids, fig.edges, fig.mainPath);
  const colOf = assignRanks(order, dagEdges, { mainPath: fig.mainPath, pinRank: pinRank.size ? pinRank : null });
  for (const n of fig.nodes) if (n.col !== null) colOf.set(n.id, n.col);
  if (variant.screen) placeLoopTargets(fig, colOf);

  // Resolve same-(lane, col) collisions into stacked sub-rows within that lane
  const laneSubRow = new Map();
  const occupied = new Map(); // `${laneId}:${col}` -> count
  for (const n of fig.nodes) {
    const c = colOf.get(n.id) ?? 0;
    const key = `${n.lane}:${c}`;
    const sub = occupied.get(key) ?? 0;
    occupied.set(key, sub + 1);
    laneSubRow.set(n.id, sub);
  }

  const nCols = maxOf(ids, (id) => colOf.get(id) ?? 0, 0) + 1;
  const colSize = Array.from({ length: nCols }, (_, c) =>
    maxOf(fig.nodes.filter((n) => colOf.get(n.id) === c), (n) => (horiz ? measured.get(n.id).w : measured.get(n.id).h), m.node.minW * 0.8),
  );

  // Channel gap between adjacent columns (accounting for edge labels!)
  const colGap = Array.from({ length: Math.max(0, nCols - 1) }, (_, c) => {
    let need = m.gap * 1.15;
    for (const e of fig.edges) {
      const ca = colOf.get(e.from), cb = colOf.get(e.to);
      if (Math.min(ca, cb) === c && Math.abs(ca - cb) === 1 && edgeLabels.has(e.id)) {
        const lb = edgeLabels.get(e.id);
        need = Math.max(need, (horiz ? lb.width : lb.height) + 2 * m.labelPad + m.arrow.len * 3);
      }
    }
    return need;
  });

  // Lane header strip size
  const laneTitles = new Map(fig.lanes.map((l) => [
    l.id,
    groupTitleBlock(theme, l.label, horiz ? m.node.maxTextW * 0.95 : m.node.maxTextW * 1.4),
  ]));
  const sideStrip = maxOf([...laneTitles.values()], (t) => t.width, 60 * theme.k) + m.group.pad * 2.2;
  // Horizontal lanes on a medium too narrow for the title strip: each title goes above its lane.
  const stepsSpan = m.group.pad * 1.3 + sum(colSize) + sum(colGap) + m.group.pad * 1.4;
  const titlesAbove = horiz && sideStrip + stepsSpan > (variant.availMain ?? Infinity);
  const titleGap = m.group.titleGap ?? 6 * theme.k;
  const headerStrip = horiz
    ? (titlesAbove ? 0 : sideStrip)
    : maxOf([...laneTitles.values()], (t) => t.height, 24 * theme.k) + m.group.pad * 1.8;

  const phaseOffset = fig.phases?.length && horiz ? theme.type.group.size * 2.2 : 0;

  // A long process can wrap into bands of columns stacked one under another,
  // each with its own run of lanes (a lane met again is marked as continued).
  const bandOfCol = new Array(nCols).fill(0);
  const wantBands = horiz && !fig.phases?.length ? Math.max(1, Math.min(variant.wrap ?? 1, Math.floor(nCols / 3))) : 1;
  if (wantBands > 1) {
    const spans = colSize.map((sz, c) => sz + (colGap[c] ?? 0));
    const total = sum(spans);
    let acc = 0, b = 0;
    for (let c = 0; c < nCols; c++) {
      if (c > 0 && b < wantBands - 1 && acc + spans[c] / 2 > (total * (b + 1)) / wantBands) b++;
      bandOfCol[c] = b;
      acc += spans[c];
    }
  }
  const nBands = bandOfCol[nCols - 1] + 1;

  const colStart = [];
  let mainCursor = (horiz ? headerStrip : 0) + m.group.pad * 1.3;
  let totalMainSpan = 0;
  for (let c = 0; c < nCols; c++) {
    if (c > 0 && bandOfCol[c] !== bandOfCol[c - 1]) mainCursor = (horiz ? headerStrip : 0) + m.group.pad * 1.3;
    colStart.push(mainCursor);
    mainCursor += colSize[c] + (c + 1 < nCols && bandOfCol[c + 1] === bandOfCol[c] ? colGap[c] : m.group.pad * 1.4);
    totalMainSpan = Math.max(totalMainSpan, mainCursor);
  }
  const cont = figLang(fig) === 'zh' ? '（续）' : ' (cont.)';
  const seenLane = new Set();

  // On screen, return lines run between lanes, not through them: each gap
  // between two lanes gets a track for every return line that crosses it
  // (up to three), so lines that pass it run side by side, not on top of
  // each other or along a lane's edge.
  const laneIndex = new Map(fig.lanes.map((l, i) => [l.id, i]));
  const gapLines = new Array(fig.lanes.length).fill(0);
  if (variant.screen) {
    const laneOf = new Map(fig.nodes.map((n) => [n.id, laneIndex.get(n.lane) ?? 0]));
    for (const e of fig.edges) {
      if (e.kind !== 'feedback') continue;
      const a = laneOf.get(e.from), b = laneOf.get(e.to);
      if (a === undefined || b === undefined || a === b) continue;
      if (nBands > 1 && bandOfCol[colOf.get(e.from) ?? 0] !== bandOfCol[colOf.get(e.to) ?? 0]) continue;
      for (let k = Math.min(a, b); k < Math.max(a, b); k++) gapLines[k]++;
    }
  }
  const laneGapAfter = (l) => m.rowGap * 0.35 + Math.min(3, gapLines[laneIndex.get(l.id) ?? 0] ?? 0) * m.lineGap * 1.5;

  // Compute each lane's cross thickness
  const lanePad = m.group.pad * 1.25;
  const outNodes = new Map();
  const outGroups = [];
  const texts = [];
  let crossCursor = phaseOffset;

  for (let band = 0; band < nBands; band++) for (const l0 of fig.lanes) {
    const lNodes = fig.nodes.filter((n) => n.lane === l0.id && (nBands === 1 || bandOfCol[colOf.get(n.id) ?? 0] === band));
    if (nBands > 1 && !lNodes.length) continue;
    const again = seenLane.has(l0.id);
    seenLane.add(l0.id);
    const l = again ? { ...l0, id: `${l0.id}~${band + 1}`, label: `${l0.label}${cont}` } : l0;
    if (again) laneTitles.set(l.id, groupTitleBlock(theme, l.label, horiz ? m.node.maxTextW * 0.95 : m.node.maxTextW * 1.4));
    const nSub = Math.max(1, maxOf(lNodes, (n) => (laneSubRow.get(n.id) ?? 0) + 1, 1));
    const subSizes = Array.from({ length: nSub }, (_, sr) =>
      maxOf(lNodes.filter((n) => laneSubRow.get(n.id) === sr), (n) => (horiz ? measured.get(n.id).h : measured.get(n.id).w), m.node.minH),
    );
    const innerCross = sum(subSizes) + Math.max(0, nSub - 1) * (m.rowGap * 1.05);
    const title = laneTitles.get(l.id);
    const aboveH = titlesAbove ? title.height + titleGap : 0;
    const laneCross = titlesAbove
      ? innerCross + 2 * lanePad + aboveH
      : Math.max(innerCross + 2 * lanePad, (horiz ? title.height : title.width) + 2 * lanePad);

    const gx = horiz ? 0 : crossCursor;
    const gy = horiz ? crossCursor : 0;
    const gw = horiz ? totalMainSpan : laneCross;
    const gh = horiz ? laneCross : totalMainSpan;

    const face = theme.type.group.face;
    if (horiz) {
      title.x = m.group.pad;
      title.top = titlesAbove ? gy + lanePad * 0.7 : gy + (gh - title.height) / 2;
      title.align = 'left';
      title.lines.forEach((ln, idx) => { ln.x = title.x; ln.y = title.top + baselineOf(title, face, idx); });
    } else {
      title.x = gx + (gw - title.width) / 2;
      title.top = m.group.pad * 0.8;
      title.align = 'center';
      title.lines.forEach((ln, idx) => { ln.x = gx + (gw - ln.width) / 2; ln.y = title.top + baselineOf(title, face, idx); });
    }

    outGroups.push({
      id: l.id,
      x: snap(gx, m.grid),
      y: snap(gy, m.grid),
      w: snap(gw, m.grid),
      h: snap(gh, m.grid),
      depth: 1,
      index: l.index,
      label: l.label,
      boundaryType: 'lane',
      variant: l.variant,
      memberIds: lNodes.map((n) => n.id),
      title,
      titleSide: horiz && !titlesAbove ? 'left' : 'top',
      titleRect: { x: title.x, y: title.top, w: title.width, h: title.height },
    });

    // Place nodes inside lane
    let subStart = crossCursor + aboveH + (laneCross - aboveH - innerCross) / 2;
    const subPos = [];
    for (let sr = 0; sr < nSub; sr++) {
      subPos.push(subStart);
      subStart += subSizes[sr] + m.rowGap * 1.05;
    }
    for (const n of lNodes) {
      const mn = measured.get(n.id);
      const c = colOf.get(n.id) ?? 0;
      const sr = laneSubRow.get(n.id) ?? 0;
      if (horiz) {
        mn.x = snap(colStart[c] + (colSize[c] - mn.w) / 2, m.grid);
        mn.y = snap(subPos[sr] + (subSizes[sr] - mn.h) / 2, m.grid);
      } else {
        mn.x = snap(subPos[sr] + (subSizes[sr] - mn.w) / 2, m.grid);
        mn.y = snap(colStart[c] + (colSize[c] - mn.h) / 2, m.grid);
      }
      outNodes.set(n.id, finishNode(mn, theme));
    }

    crossCursor += laneCross + laneGapAfter(l0);
    if (nBands > 1 && band < nBands - 1 && l0 === [...fig.lanes].reverse().find((x) => fig.nodes.some((n) => n.lane === x.id && bandOfCol[colOf.get(n.id) ?? 0] === band))) crossCursor += m.rowGap * 1.6;
  }

  // Optional phase headers across top columns
  const decors = [];
  if (fig.phases?.length && horiz) {
    for (const ph of fig.phases) {
      const c0 = Math.max(0, Math.min(nCols - 1, ph.fromCol));
      const c1 = Math.max(c0, Math.min(nCols - 1, ph.toCol));
      const px0 = colStart[c0] - m.gap * 0.25;
      const px1 = colStart[c1] + colSize[c1] + m.gap * 0.25;
      const pb = block(theme, 'group', ph.label, { maxWidth: px1 - px0, maxLines: 1 });
      const tx = px0 + (px1 - px0 - pb.width) / 2;
      const ty = 2 * theme.k;
      pb.x = tx; pb.top = ty; pb.align = 'center';
      pb.lines.forEach((ln, idx) => { ln.x = tx; ln.y = ty + baselineOf(pb, theme.type.group.face, idx); });
      texts.push({ id: `phase-${ph.id}`, role: 'group', block: pb, rect: { x: tx, y: ty, w: pb.width, h: pb.height }, color: 'muted', bold: true });
      decors.push({ kind: 'line', a: [px0, ty + pb.height + 4 * theme.k], b: [px1, ty + pb.height + 4 * theme.k], width: theme.group.width });
    }
  }

  const totalW = horiz ? totalMainSpan : crossCursor;
  const totalH = horiz ? crossCursor : totalMainSpan;

  return {
    flow,
    bands: nBands,
    nodes: outNodes,
    groups: outGroups,
    texts,
    decors,
    edgeLabels,
    bus: variant.screen ? loopTrunks(fig) : undefined,
    laneChannels: !!variant.screen,
    box: { x: 0, y: 0, w: totalW, h: totalH },
  };
}

// Screen only. Loops that say the same thing and return to the same step
// ("rejected" from three approvals, all back to "amend the claim") join one
// line that enters the step once, instead of three lines side by side.
function loopTrunks(fig) {
  const by = new Map();
  for (const e of fig.edges) {
    if (e.kind !== 'feedback') continue;
    const key = `loop:${e.to}:${String(e.label ?? '').trim().toLowerCase()}`;
    (by.get(key) ?? by.set(key, []).get(key)).push(e.id);
  }
  const bus = new Map();
  for (const [key, ids] of by) if (ids.length >= 2) for (const id of ids) bus.set(id, key);
  return bus.size ? bus : undefined;
}

// A rework step that is only reached by loops and only leads back (an "amend
// the claim" box) belongs next to where the loop re-enters, not after every
// check that sends work to it: there all its loop lines run across the top.
function placeLoopTargets(fig, colOf) {
  let moved = false;
  for (const n of fig.nodes) {
    if (n.col !== null) continue;
    const ins = fig.edges.filter((e) => e.to === n.id), outs = fig.edges.filter((e) => e.from === n.id);
    if (!outs.length || ![...ins, ...outs].every((e) => e.kind === 'feedback')) continue;
    const back = Math.min(...outs.map((e) => colOf.get(e.to) ?? 0));
    if (back + 1 < (colOf.get(n.id) ?? 0)) { colOf.set(n.id, back + 1); moved = true; }
  }
  if (!moved) return;
  // Close the columns left empty.
  const used = [...new Set([...colOf.values()])].sort((a, b) => a - b);
  const remap = new Map(used.map((c, i) => [c, i]));
  for (const [id, c] of colOf) colOf.set(id, remap.get(c));
}
