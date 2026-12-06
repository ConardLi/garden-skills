// Diagram Family Plugins: `dataflow` (Stage-column ETL/lineage pipeline with PII &
// field lineage checks) AND `lifecycle` (State machine with mainPath spine +
// upper/lower clean waiting, retry, and terminal exit corridors!).
// Pure JS (Node + Browser).
import {
  ID_RE, structDiag, mapRoleToKind, scanForbiddenCoordinates,
  normalizeSourcesList, normalizeRepositoryField, normalizeViews,
} from '../core/schema.mjs';
import { maxOf, sum, snap } from '../lib/util.mjs';
import { measureNode, finishNode, edgeLabelBlock, block } from '../lib/measure.mjs';
import { baselineOf } from '../lib/text.mjs';
import { removeCyclesGreedy, assignRanks, minimizeCrossingsBarycenter } from '../layout/sugiyama.mjs';
import { expandHighDegreeNodes } from '../layout/ports.mjs';
import { detectSharedBuses } from '../layout/bus-router.mjs';

// ==================== DATAFLOW ====================

export function normalizeDataflowFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);

  const stages = (Array.isArray(raw.stages) ? raw.stages : []).map((s, i) => ({
    id: typeof s === 'string' ? `stage_${i}` : (s?.id ?? `stage_${i}`),
    index: i,
    label: typeof s === 'string' ? s.trim() : String(s?.label ?? `Stage ${i + 1}`).trim(),
  }));

  const nodes = [];
  const nodeById = new Map();
  for (const [i, n] of (Array.isArray(raw.nodes) ? raw.nodes : []).entries()) {
    const subject = `node:${n?.id ?? `#${i}`}`;
    if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !ID_RE.test(n.id)) {
      out.push(structDiag('struct/node-id', 'error', subject, 'Each dataflow node needs a valid "id".'));
      continue;
    }
    if (nodeById.has(n.id)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate node "${n.id}".`)); continue; }
    const role = n.role ?? n.type ?? 'processor';
    const pii = n.pii === true;
    const baseTag = typeof n.tag === 'string' ? n.tag.trim() : null;
    const tag = pii ? (baseTag ? `${baseTag} · PII` : 'PII') : baseTag;
    const label = typeof n.label === 'string' && n.label.trim() ? n.label.trim() : n.id;
    const note = typeof (n.note ?? n.sublabel) === 'string' ? (n.note ?? n.sublabel).trim() : null;
    let stageIdx = null;
    if (Number.isInteger(n.stage) && n.stage >= 0) stageIdx = n.stage;
    else if (typeof n.stage === 'string') {
      const found = stages.findIndex((s) => s.id === n.stage || s.label === n.stage);
      if (found >= 0) stageIdx = found;
    }
    const nd = {
      id: n.id,
      index: nodes.length,
      schema: 2,
      stage: stageIdx,
      row: Number.isInteger(n.row) ? n.row : null,
      kind: mapRoleToKind(role, 'module'),
      role: String(role),
      label,
      rawLabel: label,
      note,
      rawNote: note,
      tag,
      brand: typeof n.brand === 'string' ? n.brand.trim() : null,
      state: pii ? 'trainable' : (n.state ?? null),
      focal: n.focal === true,
      inputs: Array.isArray(n.inputs) ? n.inputs.map(String) : null,
      outputs: Array.isArray(n.outputs) ? n.outputs.map(String) : null,
      sources: normalizeSourcesList(n.sources, subject, out),
      assumed: n.assumed === true,
      iconable: true,
      parent: null,
    };
    nodes.push(nd);
    nodeById.set(nd.id, nd);
  }
  if (!nodes.length) out.push(structDiag('struct/no-nodes', 'error', 'fig.nodes', 'A dataflow diagram needs at least one node.'));

  const rawFlows = raw.flows ?? raw.edges ?? [];
  const edges = [];
  for (const [i, f] of (Array.isArray(rawFlows) ? rawFlows : []).entries()) {
    const spec = Array.isArray(f) ? { from: f[0], to: f[1], label: f[2] } : f;
    if (!spec || !nodeById.has(spec.from) || !nodeById.has(spec.to)) {
      out.push(structDiag('struct/dangling-edge', 'error', `flow:#${i}`, 'Dataflow edge references missing node.'));
      continue;
    }
    const cls = typeof spec.classification === 'string' && spec.classification.trim() ? spec.classification.trim() : null;
    const baseLabel = typeof spec.label === 'string' && spec.label.trim() ? spec.label.trim() : null;
    const fullLabel = baseLabel && cls ? `${baseLabel} [${cls}]` : (baseLabel || cls);
    const rawKind = spec.kind ?? spec.variant ?? 'flow';
    const kind = rawKind === 'dashed' ? 'async' : rawKind === 'default' ? 'flow' : rawKind;
    edges.push({
      id: spec.id ?? `${spec.from}--${spec.to}-${i}`,
      index: edges.length,
      from: spec.from,
      to: spec.to,
      kind: ['flow', 'emphasis', 'async', 'security', 'feedback'].includes(kind) ? kind : 'flow',
      label: fullLabel,
      rawLabel: fullLabel,
      classification: cls,
      // Which pipeline the flow belongs to ("realtime", "offline", "实时"):
      // each channel is drawn in its own colour and listed in the legend.
      channel: typeof spec.channel === 'string' && spec.channel.trim() ? spec.channel.trim().slice(0, 24) : null,
    });
  }

  // Lineage consistency check: verify declared `inputs` exist in upstream `outputs` when upstream declares `outputs`
  for (const n of nodes) {
    if (!n.inputs?.length) continue;
    const upIds = edges.filter((e) => e.to === n.id).map((e) => e.from);
    const upWithOutputs = upIds.map((id) => nodeById.get(id)).filter((u) => u?.outputs?.length);
    if (upWithOutputs.length) {
      const produced = new Set(upWithOutputs.flatMap((u) => u.outputs));
      const missingFields = n.inputs.filter((f) => !produced.has(f));
      if (missingFields.length) {
        out.push(structDiag('dataflow/lineage-mismatch', 'warn', `node:${n.id}`, `Node "${n.id}" consumes field(s) [${missingFields.join(', ')}] not listed in upstream outputs.`, {
          evidence: { node: n.id, missingFields, availableUpstream: [...produced] },
          fixes: [{ op: 'align-lineage-fields', target: n.id }],
        }));
      }
    }
  }

  const validIds = new Set(nodeById.keys());
  return {
    fig: {
      schema: 2,
      kind: 'dataflow',
      pattern: 'dataflow',
      flow: 'right',
      flowGiven: true,
      title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
      subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views ?? raw.meta?.views, validIds, out),
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      stages,
      nodes,
      edges,
      groups: [],
      mainPath: Array.isArray(raw.mainPath) ? raw.mainPath.filter((id) => nodeById.has(id)) : [],
      notes: [],
      hints: { break: [], side: {}, align: [] },
      nodeById,
      groupById: new Map(),
    },
    diagnostics: out,
  };
}

export function layoutDataflowFamily(fig, theme, variant = {}) {
  const m = theme.m;
  const measured = new Map(fig.nodes.map((n) => [n.id, measureNode(n, theme, 'right')]));
  expandHighDegreeNodes(measured, fig.edges, theme, { flow: 'right' });
  const edgeLabels = new Map(fig.edges.filter((e) => e.label).map((e) => [e.id, edgeLabelBlock(theme, e.label)]));

  const ids = fig.nodes.map((n) => n.id);
  const pinRank = new Map();
  for (const n of fig.nodes) if (n.stage !== null) pinRank.set(n.id, n.stage);
  const { order, dagEdges } = removeCyclesGreedy(ids, fig.edges, fig.mainPath);
  const rank = assignRanks(order, dagEdges, { mainPath: fig.mainPath, pinRank: pinRank.size ? pinRank : null });
  for (const n of fig.nodes) if (n.stage !== null) rank.set(n.id, n.stage);

  const nCols = Math.max(fig.stages.length, maxOf(ids, (id) => rank.get(id) ?? 0, 0) + 1);
  let layers = Array.from({ length: nCols }, () => []);
  for (const id of order) layers[rank.get(id) ?? 0].push(id);
  // Honor explicit `row` hints inside each stage, else Barycenter crossing minimization
  layers = minimizeCrossingsBarycenter(layers, dagEdges, { mainPath: fig.mainPath, sweeps: 8 });
  for (const l of layers) {
    if (l.some((id) => fig.nodeById.get(id)?.row !== null)) {
      l.sort((a, b) => (fig.nodeById.get(a)?.row ?? 999) - (fig.nodeById.get(b)?.row ?? 999));
    }
  }

  const colW = layers.map((l, idx) => {
    const stLabelW = fig.stages[idx] ? block(theme, 'group', fig.stages[idx].label, { maxLines: 1 }).width + 16 * theme.k : 0;
    return Math.max(stLabelW, maxOf(l, (id) => measured.get(id).w, m.node.minW));
  });
  const colGap = Array.from({ length: Math.max(0, nCols - 1) }, (_, c) => {
    let need = m.gap * 1.25;
    for (const e of fig.edges) {
      const ca = rank.get(e.from), cb = rank.get(e.to);
      if (Math.min(ca, cb) === c && Math.abs(ca - cb) === 1 && edgeLabels.has(e.id)) {
        need = Math.max(need, edgeLabels.get(e.id).width + 2 * m.labelPad + m.arrow.len * 3);
      }
    }
    return need;
  });

  const headerH = fig.stages.length ? theme.type.group.size * 2.3 : 0;
  const colX = [];
  let cx = m.group.pad;
  for (let c = 0; c < nCols; c++) {
    colX.push(cx);
    cx += colW[c] + (c + 1 < nCols ? colGap[c] : m.group.pad);
  }
  const maxStageH = maxOf(layers, (l) => sum(l, (id) => measured.get(id).h) + Math.max(0, l.length - 1) * (m.rowGap * 1.2), m.node.minH);
  const totalH = headerH + maxStageH + m.group.pad * 1.5;

  const outNodes = new Map();
  const groups = [];
  for (let c = 0; c < nCols; c++) {
    const l = layers[c];
    if (fig.stages[c]) {
      const st = fig.stages[c];
      const tb = block(theme, 'group', st.label, { maxWidth: colW[c], maxLines: 1 });
      const gx = colX[c] - m.group.pad * 0.55;
      const gw = colW[c] + m.group.pad * 1.1;
      tb.x = gx + (gw - tb.width) / 2;
      tb.top = 6 * theme.k;
      tb.align = 'center';
      tb.lines.forEach((ln, li) => { ln.x = gx + (gw - ln.width) / 2; ln.y = tb.top + baselineOf(tb, theme.type.group.face, li); });
      groups.push({
        id: st.id,
        x: snap(gx, m.grid),
        y: 0,
        w: snap(gw, m.grid),
        h: snap(totalH, m.grid),
        depth: 1,
        index: c,
        label: st.label,
        boundaryType: 'lane',
        memberIds: [...l],
        title: tb,
        titleSide: 'center',
        titleRect: { x: tb.x, y: tb.top, w: tb.width, h: tb.height },
      });
    }
    const colContentH = sum(l, (id) => measured.get(id).h) + Math.max(0, l.length - 1) * (m.rowGap * 1.2);
    let y = headerH + (maxStageH - colContentH) / 2;
    for (const id of l) {
      const mn = measured.get(id);
      mn.x = snap(colX[c] + (colW[c] - mn.w) / 2, m.grid);
      mn.y = snap(y, m.grid);
      outNodes.set(id, finishNode(mn, theme));
      y += mn.h + m.rowGap * 1.2;
    }
  }

  return {
    flow: 'right',
    bands: 1,
    nodes: outNodes,
    groups,
    texts: [],
    edgeLabels,
    bus: detectSharedBuses(fig.edges, outNodes, { flow: 'right', labelAware: !!variant.screen }),
    box: { x: 0, y: 0, w: cx, h: totalH },
  };
}

// ==================== LIFECYCLE (STATE MACHINE) ====================

// The spine is the longest chain of transitions from the start state, walked
// in declaration order. Back edges (retries, revisions) and failure states stay
// off it, so side branches hang below the line instead of joining it.
function inferLifecycleSpine(states, edges) {
  if (!states.length) return [];
  const byId = new Map(states.map((s) => [s.id, s]));
  const out = new Map(states.map((s) => [s.id, []]));
  for (const e of edges) if (e.kind !== 'feedback' && e.from !== e.to) out.get(e.from)?.push(e.to);
  const incoming = new Set(edges.map((e) => e.to));
  const root = states.find((s) => s.stateCategory === 'start') ?? states.find((s) => !incoming.has(s.id)) ?? states[0];
  // DFS from the root: edges into a node on the current stack are back edges.
  const dag = new Map(states.map((s) => [s.id, []]));
  const color = new Map();
  const visit = (id) => {
    color.set(id, 1);
    for (const to of out.get(id)) {
      if (color.get(to) === 1) continue;
      dag.get(id).push(to);
      if (!color.has(to)) visit(to);
    }
    color.set(id, 2);
  };
  visit(root.id);
  const offSpine = (id) => ['failure', 'waiting'].includes(byId.get(id).stateCategory);
  const memo = new Map();
  const longest = (id) => {
    if (memo.has(id)) return memo.get(id);
    let best = [id];
    for (const to of dag.get(id)) {
      if (offSpine(to)) continue;
      const tail = longest(to);
      if (tail.length + 1 > best.length) best = [id, ...tail];
    }
    memo.set(id, best);
    return best;
  };
  const spine = longest(root.id);
  return spine.length >= 2 ? spine : states.slice(0, Math.min(5, states.length)).map((s) => s.id);
}

export function normalizeLifecycleFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);

  const states = [];
  const nodeById = new Map();
  for (const [i, s] of (Array.isArray(raw.states ?? raw.nodes) ? (raw.states ?? raw.nodes) : []).entries()) {
    const subject = `state:${s?.id ?? `#${i}`}`;
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !ID_RE.test(s.id)) {
      out.push(structDiag('struct/node-id', 'error', subject, 'Each lifecycle state needs a valid "id".'));
      continue;
    }
    if (nodeById.has(s.id)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate state "${s.id}".`)); continue; }
    const sType = String(s.type ?? s.role ?? 'active').toLowerCase();
    const shapeOverride = ['start', 'success', 'completed', 'terminal'].includes(sType) ? 'pill'
      : sType === 'decision' ? 'diamond'
      : 'rect';
    const themeKind = sType === 'decision' ? 'decision'
      : sType === 'waiting' ? 'data'
      : sType === 'failure' ? 'external'
      : sType === 'start' || sType === 'success' ? 'actor'
      : 'module';
    // Only a failure carries a badge. The frozen / trainable marks belong to
    // model diagrams; on an order or ticket state machine they mean nothing.
    const stateBadge = sType === 'failure' ? 'error' : null;
    const label = typeof s.label === 'string' && s.label.trim() ? s.label.trim() : s.id;
    const note = typeof (s.note ?? s.sublabel) === 'string' ? (s.note ?? s.sublabel).trim() : null;

    const nd = {
      id: s.id,
      index: states.length,
      schema: 2,
      stateCategory: sType,
      shapeOverride,
      kind: themeKind,
      role: sType,
      label,
      rawLabel: label,
      note,
      rawNote: note,
      tag: typeof s.tag === 'string' ? s.tag.trim() : null,
      state: stateBadge,
      focal: s.focal === true || sType === 'success',
      sources: normalizeSourcesList(s.sources, subject, out),
      parent: null,
    };
    states.push(nd);
    nodeById.set(nd.id, nd);
  }
  if (!states.length) out.push(structDiag('struct/no-nodes', 'error', 'fig.states', 'A lifecycle diagram needs at least one state.'));

  const edges = [];
  const rawTrans = raw.transitions ?? raw.edges ?? [];
  for (const [i, t] of (Array.isArray(rawTrans) ? rawTrans : []).entries()) {
    const spec = Array.isArray(t) ? { from: t[0], to: t[1], label: t[2] } : t;
    if (!spec || !nodeById.has(spec.from) || !nodeById.has(spec.to)) {
      out.push(structDiag('struct/dangling-edge', 'error', `transition:#${i}`, 'Lifecycle transition references unknown state.'));
      continue;
    }
    const rawKind = spec.kind ?? spec.variant ?? 'flow';
    const kind = rawKind === 'dashed' ? 'feedback' : rawKind === 'default' ? 'flow' : rawKind;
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

  // Infer mainPath if not explicitly provided: start -> active/decision -> success
  let mainPath = Array.isArray(raw.mainPath) ? raw.mainPath.filter((id) => nodeById.has(id)) : [];
  if (mainPath.length < 2) mainPath = inferLifecycleSpine(states, edges);
  // A plain transition that runs back along the spine is a loop-back: route it around the line, not through it.
  const spineAt = new Map(mainPath.map((id, i) => [id, i]));
  for (const e of edges) {
    if (e.kind === 'flow' && spineAt.has(e.from) && spineAt.has(e.to) && spineAt.get(e.to) < spineAt.get(e.from)) e.kind = 'feedback';
  }

  const validIds = new Set(nodeById.keys());
  return {
    fig: {
      schema: 2,
      kind: 'lifecycle',
      pattern: 'lifecycle',
      flow: 'right',
      flowGiven: true,
      title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
      subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views ?? raw.meta?.views, validIds, out),
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      nodes: states,
      edges,
      groups: [],
      mainPath,
      notes: [],
      hints: { break: [], side: {}, align: [] },
      nodeById,
      groupById: new Map(),
    },
    diagnostics: out,
  };
}

export function layoutLifecycleFamily(fig, theme, variant = {}) {
  const m = theme.m;
  const flow = variant.flow === 'down' ? 'down' : 'right';
  const measured = new Map(fig.nodes.map((n) => [n.id, measureNode(n, theme, flow)]));
  expandHighDegreeNodes(measured, fig.edges, theme, { flow });
  const edgeLabels = new Map(fig.edges.filter((e) => e.label).map((e) => [e.id, edgeLabelBlock(theme, e.label)]));

  const spine = fig.mainPath.length ? [...fig.mainPath] : [fig.nodes[0].id];
  const spineSet = new Set(spine);
  const spineCol = new Map(spine.map((id, i) => [id, i]));

  // Classify off-spine states into upper corridor (waiting/pause) vs lower corridor (retry/failure/terminal)
  const upperByCol = new Map();
  const lowerByCol = new Map();
  for (const n of fig.nodes) {
    if (spineSet.has(n.id)) continue;
    // Anchor off-spine state to the column of its nearest spine neighbor
    const connectedSpine = fig.edges
      .flatMap((e) => (e.from === n.id && spineCol.has(e.to) ? [spineCol.get(e.to)] : e.to === n.id && spineCol.has(e.from) ? [spineCol.get(e.from)] : []));
    let col = connectedSpine.length ? Math.round(sum(connectedSpine) / connectedSpine.length) : spine.length - 1;
    // If this is a terminal exit hanging off another off-spine state, push 1 column right
    if (!connectedSpine.length) {
      const parentOff = fig.edges.find((e) => e.to === n.id && !spineSet.has(e.from));
      if (parentOff) {
        const pSpine = fig.edges.find((e) => e.to === parentOff.from && spineCol.has(e.from));
        if (pSpine) col = spineCol.get(pSpine.from) + 1;
      }
    }
    const isUpper = n.stateCategory === 'waiting';
    const bucketMap = isUpper ? upperByCol : lowerByCol;
    while (bucketMap.has(col)) col++;
    bucketMap.set(col, n.id);
  }

  if (flow === 'down') return lifecycleDown(fig, theme, { measured, edgeLabels, spine, upperByCol, lowerByCol, screen: !!variant.screen });

  const maxCol = Math.max(
    spine.length - 1,
    ...[...upperByCol.keys()],
    ...[...lowerByCol.keys()],
    0,
  );
  const nCols = maxCol + 1;
  const colW = Array.from({ length: nCols }, (_, c) => {
    const idsAtCol = [spine[c], upperByCol.get(c), lowerByCol.get(c)].filter(Boolean);
    return maxOf(idsAtCol, (id) => measured.get(id).w, m.node.minW);
  });
  // Every labelled edge between neighbouring columns, in any row, needs its label to fit in that gap.
  const colOf = new Map(spine.map((id, i) => [id, i]));
  for (const [c, id] of upperByCol) colOf.set(id, c);
  for (const [c, id] of lowerByCol) colOf.set(id, c);
  const colGap = Array.from({ length: Math.max(0, nCols - 1) }, (_, c) => {
    let need = m.gap * 1.3;
    for (const e of fig.edges) {
      if (!edgeLabels.has(e.id)) continue;
      const a = colOf.get(e.from), b = colOf.get(e.to);
      if (a === undefined || b === undefined || Math.min(a, b) !== c || Math.max(a, b) !== c + 1) continue;
      need = Math.max(need, edgeLabels.get(e.id).width + 2 * m.labelPad + m.arrow.len * 3);
    }
    return need;
  });

  const colX = [];
  let cx = 0;
  for (let c = 0; c < nCols; c++) {
    colX.push(cx);
    cx += colW[c] + (c + 1 < nCols ? colGap[c] : 0);
  }

  const upperH = upperByCol.size ? maxOf([...upperByCol.values()], (id) => measured.get(id).h, 0) : 0;
  const spineH = maxOf(spine, (id) => measured.get(id).h, m.node.minH);
  const lowerH = lowerByCol.size ? maxOf([...lowerByCol.values()], (id) => measured.get(id).h, 0) : 0;
  const corridorGap = Math.max(m.rowGap * 1.75, 48 * theme.k);

  const upperY = 0;
  const spineY = upperH ? upperH + corridorGap : 0;
  const lowerY = spineY + spineH + (lowerH ? corridorGap : 0);
  const totalH = lowerY + lowerH;

  const outNodes = new Map();
  const placeAt = (id, col, bandTop, bandH) => {
    const mn = measured.get(id);
    mn.x = snap(colX[col] + (colW[col] - mn.w) / 2, m.grid);
    mn.y = snap(bandTop + (bandH - mn.h) / 2, m.grid);
    outNodes.set(id, finishNode(mn, theme));
  };
  spine.forEach((id, c) => placeAt(id, c, spineY, spineH));
  for (const [c, id] of upperByCol) placeAt(id, c, upperY, upperH);
  for (const [c, id] of lowerByCol) placeAt(id, c, lowerY, lowerH);

  return {
    flow: 'right',
    bands: 1,
    nodes: outNodes,
    groups: [],
    texts: [],
    edgeLabels,
    // On screen a trunk only joins transitions with the same trigger.
    bus: detectSharedBuses(fig.edges, outNodes, { flow: 'right', labelAware: !!variant.screen }),
    box: { x: 0, y: 0, w: cx, h: totalH },
  };
}

// Narrow media: the spine runs top to bottom; waiting states sit to its left, the
// retry / failure / terminal corridor to its right. Same bucketing as the row layout.
function lifecycleDown(fig, theme, { measured, edgeLabels, spine, upperByCol, lowerByCol, screen = false }) {
  const m = theme.m;
  const nRows = Math.max(spine.length - 1, ...upperByCol.keys(), ...lowerByCol.keys(), 0) + 1;
  const rowOf = new Map(spine.map((id, i) => [id, i]));
  const sideOf = new Map(spine.map((id) => [id, 1]));
  for (const [r, id] of upperByCol) { rowOf.set(id, r); sideOf.set(id, 0); }
  for (const [r, id] of lowerByCol) { rowOf.set(id, r); sideOf.set(id, 2); }
  const rowH = Array.from({ length: nRows }, (_, r) => maxOf([spine[r], upperByCol.get(r), lowerByCol.get(r)].filter(Boolean), (id) => measured.get(id).h, m.node.minH));
  // A labelled edge between neighbouring rows needs its label's height; between columns, its width.
  const rowGap = Array.from({ length: Math.max(0, nRows - 1) }, (_, r) => {
    let need = Math.max(m.rowGap * 1.2, 30 * theme.k);
    for (const e of fig.edges) {
      const a = rowOf.get(e.from), b = rowOf.get(e.to);
      if (!edgeLabels.has(e.id) || a === undefined || b === undefined || Math.min(a, b) !== r || Math.max(a, b) !== r + 1) continue;
      need = Math.max(need, edgeLabels.get(e.id).height + 2 * m.labelPad + m.arrow.len * 2.5);
    }
    return need;
  });
  const colW = [0, 1, 2].map((c) => maxOf(fig.nodes.filter((n) => sideOf.get(n.id) === c).map((n) => n.id), (id) => measured.get(id).w, 0));
  const sideGap = (c) => {
    let need = Math.max(m.gap * 1.3, 40 * theme.k);
    for (const e of fig.edges) {
      const sides = new Set([sideOf.get(e.from), sideOf.get(e.to)]);
      if (edgeLabels.has(e.id) && sides.has(1) && sides.has(c)) need = Math.max(need, edgeLabels.get(e.id).width + 2 * m.labelPad + m.arrow.len * 3);
    }
    return need;
  };
  const colX = [0, 0, 0];
  colX[1] = colW[0] ? colW[0] + sideGap(0) : 0;
  colX[2] = colX[1] + colW[1] + (colW[2] ? sideGap(2) : 0);
  const rowY = [];
  let y = 0;
  for (let r = 0; r < nRows; r++) { rowY.push(y); y += rowH[r] + (r + 1 < nRows ? rowGap[r] : 0); }

  const outNodes = new Map();
  for (const n of fig.nodes) {
    const mn = measured.get(n.id), r = rowOf.get(n.id), c = sideOf.get(n.id);
    if (r === undefined) continue;
    mn.x = snap(colX[c] + (colW[c] - mn.w) / 2, m.grid);
    mn.y = snap(rowY[r] + (rowH[r] - mn.h) / 2, m.grid);
    outNodes.set(n.id, finishNode(mn, theme));
  }
  return {
    flow: 'down',
    bands: 1,
    nodes: outNodes,
    groups: [],
    texts: [],
    edgeLabels,
    bus: detectSharedBuses(fig.edges, outNodes, { flow: 'down', labelAware: screen }),
    box: { x: 0, y: 0, w: colX[2] + colW[2], h: y },
  };
}

