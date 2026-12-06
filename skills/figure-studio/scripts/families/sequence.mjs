// Diagram Family Plugin: `sequence` (Participants, lifelines, automatic/nested
// activation bars, sync/async/return/security messages, native Self-Call loops,
// and alt/opt/loop/par/critical combined fragments!).
// Pure JS (Node + Browser).
import {
  ID_RE, structDiag, mapRoleToKind, scanForbiddenCoordinates,
  normalizeSourcesList, normalizeRepositoryField, normalizeViews,
} from '../core/schema.mjs';
import { maxOf, snap } from '../lib/util.mjs';
import { block, edgeLabelBlock, groupTitleBlock } from '../lib/measure.mjs';
import { baselineOf } from '../lib/text.mjs';
import { resolveBrandMark } from '../core/brand-marks.mjs';

const FRAGMENT_TYPES = new Set(['alt', 'opt', 'loop', 'par', 'break', 'critical', 'seq']);

function flattenEvents(items, pMap, out, list = [], fragments = [], depth = 0) {
  for (const [idx, ev] of (Array.isArray(items) ? items : []).entries()) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.fragment) {
      const fType = String(ev.fragment).toLowerCase();
      if (!FRAGMENT_TYPES.has(fType)) {
        out.push(structDiag('sequence/fragment-type', 'warn', `fragment:#${idx}`, `Unknown fragment type "${ev.fragment}", using "alt".`));
      }
      const branches = Array.isArray(ev.branches) && ev.branches.length
        ? ev.branches
        : [{ guard: ev.guard ?? ev.label ?? '', events: ev.events ?? [] }];
      const frag = {
        id: ev.id ?? `frag_${fragments.length + 1}`,
        type: FRAGMENT_TYPES.has(fType) ? fType : 'alt',
        depth,
        branches: [],
        participantsTouched: new Set(),
      };
      fragments.push(frag);
      for (const br of branches) {
        const startIdx = list.length;
        flattenEvents(br.events ?? [], pMap, out, list, fragments, depth + 1);
        const endIdx = list.length - 1;
        for (let k = startIdx; k <= endIdx; k++) {
          if (list[k].from) frag.participantsTouched.add(list[k].from);
          if (list[k].to) frag.participantsTouched.add(list[k].to);
          for (const id of list[k].over ?? []) frag.participantsTouched.add(id);
        }
        frag.branches.push({ guard: typeof br.guard === 'string' ? br.guard.trim() : '', startIdx, endIdx });
      }
      continue;
    }
    if (ev.note && (ev.at || ev.over)) {
      const over = Array.isArray(ev.over) ? ev.over : [ev.at ?? ev.over];
      const validOver = over.filter((id) => pMap.has(id));
      if (validOver.length) {
        list.push({ type: 'note', over: validOver, text: String(ev.note).trim() });
      }
      continue;
    }
    const from = String(ev.from ?? ''), to = String(ev.to ?? '');
    if (!pMap.has(from) || !pMap.has(to)) {
      out.push(structDiag('struct/dangling-edge', 'error', `event:${from}->${to}`, `Sequence message references unknown participant(s).`, {
        evidence: { from, to },
      }));
      continue;
    }
    const rawKind = ev.kind ?? ev.variant ?? 'sync';
    const kind = rawKind === 'dashed' ? 'async' : rawKind === 'default' || rawKind === 'sync' ? 'flow' : rawKind;
    list.push({
      type: 'message',
      id: ev.id ?? `msg_${list.length + 1}`,
      from,
      to,
      label: typeof ev.label === 'string' ? ev.label.trim() : '',
      kind: ['flow', 'return', 'async', 'emphasis', 'security'].includes(kind) ? kind : 'flow',
      activate: ev.activate === true,
      deactivate: ev.deactivate === true,
    });
  }
  return { list, fragments };
}

export function normalizeSequenceFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);

  const participants = [];
  const pMap = new Map();
  for (const [i, p] of (Array.isArray(raw.participants) ? raw.participants : []).entries()) {
    const pid = typeof p === 'string' ? p : p?.id;
    if (!pid || !ID_RE.test(pid)) {
      out.push(structDiag('struct/node-id', 'error', `participant:#${i}`, 'Each participant needs a valid "id".'));
      continue;
    }
    if (pMap.has(pid)) { out.push(structDiag('struct/duplicate-id', 'error', `participant:${pid}`, `Duplicate participant "${pid}".`)); continue; }
    const role = p?.role ?? p?.type ?? 'backend';
    const label = typeof p === 'string' ? p : (p.label ?? pid).trim();
    const note = typeof (p?.note ?? p?.sublabel) === 'string' ? (p.note ?? p.sublabel).trim() : null;
    const item = {
      id: pid,
      index: participants.length,
      role: String(role),
      kind: mapRoleToKind(role, 'module'),
      label,
      rawLabel: label,
      note,
      rawNote: note,
      brand: typeof p?.brand === 'string' ? p.brand.trim() : null,
      sources: normalizeSourcesList(p?.sources, `participant:${pid}`, out),
    };
    participants.push(item);
    pMap.set(pid, item);
  }
  if (!participants.length) out.push(structDiag('struct/no-nodes', 'error', 'fig.participants', 'A sequence diagram needs at least one participant.'));

  const rawEvents = raw.events ?? raw.messages ?? [];
  const { list: steps, fragments } = flattenEvents(rawEvents, pMap, out);
  if (!steps.length) out.push(structDiag('sequence/no-events', 'error', 'fig.events', 'A sequence diagram needs at least one event or message.'));

  const edges = steps.filter((s) => s.type === 'message').map((m, i) => ({
    id: m.id,
    index: i,
    from: m.from,
    to: m.to,
    kind: m.kind,
    label: m.label || null,
    rawLabel: m.label || null,
  }));

  const nodeById = new Map(participants.map((p) => [p.id, p]));
  const validIds = new Set(pMap.keys());

  return {
    fig: {
      schema: 2,
      kind: 'sequence',
      pattern: 'sequence',
      flow: 'right',
      flowGiven: true,
      title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
      subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views ?? raw.meta?.views, validIds, out),
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      participants,
      steps,
      fragments,
      nodes: participants,
      edges,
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

export function compileSequenceScene(fig, theme, medium, room = { w: Infinity, h: Infinity }, variant = {}) {
  const m = theme.m;
  const pCount = fig.participants.length;
  const padX = m.node.padX * 1.1, padY = m.node.padY * 0.95;

  // Measure participant headers
  const headers = fig.participants.map((p) => {
    const lb = block(theme, 'label', p.label, { maxWidth: m.node.maxTextW * 1.25, maxLines: 2 });
    const nb = p.note ? block(theme, 'note', p.note, { maxWidth: Math.max(lb.width, m.node.maxTextW * 1.25), maxLines: 1 }) : null;
    const brandMark = p.brand ? resolveBrandMark(p.brand, theme.brands) : null;
    const brandSize = brandMark ? Math.round(theme.type.label.size * 1.55) : 0;
    const brandGap = brandMark ? padX * 0.5 : 0;
    const tw = Math.max(lb.width, nb?.width ?? 0) + (brandMark ? brandSize + brandGap : 0);
    const th = Math.max(brandSize, lb.height + (nb ? m.node.noteGap + nb.height : 0));
    const w = Math.max(m.node.minW * 1.25, tw + 2 * padX);
    const h = Math.max(m.node.minH * 1.15, th + 2 * padY);
    return { p, lb, nb, brandMark, brandSize, brandGap, w, h, tw, th };
  });
  const uniformHdrH = maxOf(headers, (h) => h.h, m.node.minH);
  for (const h of headers) h.h = uniformHdrH;

  // Compute minimum center-to-center spacing between participants so every message label fits cleanly!
  const pIdx = new Map(fig.participants.map((p, i) => [p.id, i]));
  const adjGap = Array(Math.max(0, pCount - 1)).fill(0);
  for (let i = 0; i + 1 < pCount; i++) {
    adjGap[i] = headers[i].w / 2 + headers[i + 1].w / 2 + Math.max(m.gap * 1.25, 44 * theme.k);
  }

  // On screen, a note that only annotates the message just before it (its
  // parameters, its payload) becomes that message's second line instead of a
  // row of its own: the same words, one row shorter.
  const mergedLabel = new Map();
  const mergedNote = new Set();
  if (variant.screen) {
    const starts = new Set(fig.fragments.flatMap((fr) => fr.branches.map((br) => br.startIdx)));
    for (let i = 1; i < fig.steps.length; i++) {
      const st = fig.steps[i], prev = fig.steps[i - 1];
      if (st.type !== 'note' || prev.type !== 'message' || !prev.label || starts.has(i) || mergedNote.has(i - 1)) continue;
      if (!st.over.every((id) => id === prev.from || id === prev.to) || String(st.text).length > 60) continue;
      mergedLabel.set(prev.id, `${prev.label}\n${st.text}`);
      mergedNote.add(i);
    }
  }

  const msgBlocks = new Map();
  let maxSelfLoopRightExtra = 0;
  for (const st of fig.steps) {
    if (st.type !== 'message' || !st.label) continue;
    // On screen a message label may run wider (the participants spread out to
    // give it room) and keep a merged note as its own second line.
    const mb = variant.screen ? block(theme, 'edge', mergedLabel.get(st.id) ?? st.label, { maxWidth: theme.m.node.maxTextW * 2.2, maxLines: 3 }) : edgeLabelBlock(theme, st.label);
    msgBlocks.set(st.id, mb);
    const i = pIdx.get(st.from), j = pIdx.get(st.to);
    if (i === j) {
      const loopNeed = 36 * theme.k + mb.width + 20 * theme.k;
      if (i + 1 < pCount) adjGap[i] = Math.max(adjGap[i], loopNeed + headers[i + 1].w * 0.35);
      else maxSelfLoopRightExtra = Math.max(maxSelfLoopRightExtra, loopNeed);
    } else {
      const lo = Math.min(i, j), hi = Math.max(i, j);
      const spanNeed = mb.width + m.arrow.len * 3.5 + 24 * theme.k;
      const curSpan = adjGap.slice(lo, hi).reduce((a, b) => a + b, 0);
      if (spanNeed > curSpan) {
        const addEach = (spanNeed - curSpan) / (hi - lo);
        for (let k = lo; k < hi; k++) adjGap[k] += addEach;
      }
    }
  }

  // On screen with few participants, spread them over the window so every
  // message reads on one line and the figure is less of a tall strip.
  if (Number.isFinite(room.w) && medium.unbounded && pCount > 1) {
    const natural = adjGap.reduce((a, b) => a + b, 0) + headers[0].w / 2 + headers[pCount - 1].w / 2 + maxSelfLoopRightExtra + 24 * theme.k;
    const cap = 380 * theme.k;
    let extra = room.w - natural;
    for (let pass = 0; pass < 3 && extra > 1; pass++) {
      const open = adjGap.map((g, i) => (g < cap ? i : -1)).filter((i) => i >= 0);
      if (!open.length) break;
      const per = extra / open.length;
      for (const i of open) { const add = Math.min(per, cap - adjGap[i]); adjGap[i] += add; extra -= add; }
    }
  }

  const colX = [];
  let cx = headers[0] ? headers[0].w / 2 + 12 * theme.k : 40;
  for (let i = 0; i < pCount; i++) {
    colX.push(snap(cx, m.grid));
    if (i + 1 < pCount) cx += adjGap[i];
  }

  // Place headers
  const lifelines = headers.map((h, i) => {
    const xCenter = colX[i];
    const hx = xCenter - h.w / 2, hy = 0;
    const shiftX = h.brandMark ? (h.brandSize + h.brandGap) / 2 : 0;
    const tcx = xCenter + shiftX, tcy = hy + h.h / 2;
    const totalTH = h.lb.height + (h.nb ? m.node.noteGap + h.nb.height : 0);
    let top = tcy - totalTH / 2;
    h.lb.cx = tcx; h.lb.top = top; h.lb.x = tcx - h.lb.width / 2; h.lb.align = 'center';
    h.lb.lines.forEach((ln, li) => { ln.x = tcx - ln.width / 2; ln.y = top + baselineOf(h.lb, theme.type.label.face, li); });
    top += h.lb.height;
    if (h.nb) {
      top += m.node.noteGap;
      h.nb.cx = tcx; h.nb.top = top; h.nb.x = tcx - h.nb.width / 2; h.nb.align = 'center';
      h.nb.lines.forEach((ln, li) => { ln.x = tcx - ln.width / 2; ln.y = top + baselineOf(h.nb, theme.type.note.face, li); });
    }
    const textLeft = tcx - Math.max(h.lb.width, h.nb?.width ?? 0) / 2;
    const brandBox = h.brandMark ? { x: textLeft - h.brandGap - h.brandSize, y: tcy - h.brandSize / 2, s: h.brandSize } : null;
    return {
      id: h.p.id,
      role: h.p.role,
      kind: h.p.kind,
      rawLabel: h.p.label,
      rawNote: h.p.note,
      brand: h.p.brand,
      brandMark: h.brandMark,
      brandBox,
      sources: h.p.sources,
      x: xCenter,
      y0: hy + h.h,
      y1: 0,
      header: { x: hx, y: hy, w: h.w, h: h.h },
      labelBlock: h.lb,
      noteBlock: h.nb,
      activations: [],
    };
  });

  // Walk events top-to-bottom, tracking fragment headers/dividers & activations
  const stepYStart = [];
  const stepYEnd = [];
  const fragHeaderReserve = fig.fragments.map((fr) => ({
    fr,
    branchGuardBlocks: fr.branches.map((br) => (br.guard ? block(theme, 'edge', `[${br.guard}]`, { maxLines: 1, maxWidth: m.node.maxTextW * 2.4 }) : null)),
  }));

  let yCursor = uniformHdrH + 26 * theme.k;
  const actW = Math.max(8 * theme.k, 8);
  const actStacks = new Map(fig.participants.map((p) => [p.id, []])); // open activations
  const closedActs = new Map(fig.participants.map((p) => [p.id, []]));

  const edges = [];
  const notes = [];
  const edgeFace = theme.type.edge.face;
  // Room below every fragment whose last branch ends at step `idx`, so the next frame starts clear of it.
  const closingPad = (idx) => fragHeaderReserve
    .filter((fh) => fh.fr.branches[fh.fr.branches.length - 1]?.endIdx === idx).length * 12 * theme.k;

  for (let idx = 0; idx < fig.steps.length; idx++) {
    // Check if any fragment or branch starts right at `idx`
    for (const fh of fragHeaderReserve) {
      for (const [bi, br] of fh.fr.branches.entries()) {
        if (br.startIdx === idx) {
          yCursor += (bi === 0 ? 24 : 20) * theme.k;
          br.headerY = yCursor - (bi === 0 ? 20 : 16) * theme.k;
        }
      }
    }

    const st = fig.steps[idx];
    stepYStart[idx] = yCursor;

    if (st.type === 'note' && mergedNote.has(idx)) {
      stepYEnd[idx] = yCursor;
      yCursor += closingPad(idx);
      continue;
    }
    if (st.type === 'note') {
      const indices = st.over.map((id) => pIdx.get(id)).sort((a, b) => a - b);
      const x0 = colX[indices[0]] - headers[indices[0]].w * 0.4;
      const x1 = colX[indices[indices.length - 1]] + headers[indices[indices.length - 1]].w * 0.4;
      const nb = block(theme, 'callout', st.text, { maxWidth: Math.max(x1 - x0 - 16 * theme.k, m.node.maxTextW), maxLines: 3 });
      const nw = Math.max(nb.width + 18 * theme.k, x1 - x0);
      const nh = nb.height + 12 * theme.k;
      const nx = (x0 + x1) / 2 - nw / 2;
      nb.x = nx + (nw - nb.width) / 2; nb.top = yCursor + 6 * theme.k; nb.align = 'center';
      nb.lines.forEach((ln, li) => { ln.x = nx + (nw - ln.width) / 2; ln.y = nb.top + baselineOf(nb, theme.type.callout.face, li); });
      notes.push({ id: `seq-note-${idx}`, at: st.over[0], kind: 'tag', rect: { x: nx, y: yCursor, w: nw, h: nh }, block: nb, leader: null, clear: true });
      yCursor += nh + 18 * theme.k;
      stepYEnd[idx] = yCursor;
      yCursor += closingPad(idx);
      continue;
    }

    // Message event
    const mb = msgBlocks.get(st.id) ?? null;
    // A self-call's label sits beside its loop, so on screen it needs no row above.
    const selfCall = st.from === st.to;
    const labelSpace = mb && !(variant.screen && selfCall) ? mb.height + 7 * theme.k : 10 * theme.k;
    yCursor += labelSpace;
    const msgY = yCursor;

    // Activation push
    if (st.activate) {
      const stack = actStacks.get(st.to);
      stack.push({ startY: msgY - 4 * theme.k, depth: stack.length });
    }

    const fi = pIdx.get(st.from), ti = pIdx.get(st.to);
    const fromDepth = actStacks.get(st.from).length;
    const toDepth = actStacks.get(st.to).length;

    let points, path, poly;
    let labelBox = null;

    if (fi === ti) {
      // Self-call orthogonal right loop!
      const baseX = colX[fi] + (fromDepth > 0 ? actW / 2 + (fromDepth - 1) * 3 * theme.k : 0);
      const loopW = 30 * theme.k;
      const loopH = Math.max(22 * theme.k, mb ? mb.height + 8 * theme.k : 20 * theme.k);
      const endY = msgY + loopH;
      points = [[baseX, msgY], [baseX + loopW, msgY], [baseX + loopW, endY], [baseX, endY]];
      path = [['M', baseX, msgY], ['L', baseX + loopW, msgY], ['L', baseX + loopW, endY], ['L', baseX, endY]];
      poly = points;
      if (mb) {
        const lx = baseX + loopW + 7 * theme.k;
        const ly = msgY + (loopH - mb.height) / 2;
        mb.x = lx; mb.top = ly; mb.align = 'left';
        mb.lines.forEach((ln, li) => { ln.x = lx; ln.y = ly + baselineOf(mb, edgeFace, li); });
        labelBox = { rect: { x: lx, y: ly, w: mb.width, h: mb.height }, block: mb, kind: 'side', clear: true, touching: [] };
      }
      yCursor = endY + 18 * theme.k;
    } else {
      const goRight = ti > fi;
      const fromOff = fromDepth > 0 ? (goRight ? 1 : -1) * (actW / 2) + (fromDepth - 1) * 3 * theme.k : 0;
      const toOff = toDepth > 0 ? (goRight ? -1 : 1) * (actW / 2) + (toDepth - 1) * 3 * theme.k : 0;
      const sx = colX[fi] + fromOff;
      const ex = colX[ti] + toOff;
      points = [[sx, msgY], [ex, msgY]];
      path = [['M', sx, msgY], ['L', ex, msgY]];
      poly = points;
      if (mb) {
        const midX = (sx + ex) / 2;
        const lx = midX - mb.width / 2;
        const ly = msgY - mb.height - 4.5 * theme.k;
        mb.x = lx; mb.top = ly; mb.align = 'center';
        mb.lines.forEach((ln, li) => { ln.x = midX - ln.width / 2; ln.y = ly + baselineOf(mb, edgeFace, li); });
        labelBox = { rect: { x: lx, y: ly, w: mb.width, h: mb.height }, block: mb, kind: 'above', clear: true, touching: [] };
      }
      yCursor = msgY + 20 * theme.k;
    }

    if (st.deactivate) {
      const popTarget = actStacks.get(st.from).length ? st.from : st.to;
      const opened = actStacks.get(popTarget).pop();
      if (opened) {
        closedActs.get(popTarget).push({ startY: opened.startY, endY: yCursor - 10 * theme.k, depth: opened.depth });
      }
    }

    edges.push({
      id: st.id,
      from: st.from,
      to: st.to,
      kind: st.kind,
      label: st.label || null,
      rawLabel: st.label || null,
      endMarker: st.kind === 'return' || st.kind === 'async' ? 'open' : undefined,
      points,
      path,
      poly,
      geometry: fi === ti ? 'orthogonal' : 'straight',
      bends: fi === ti ? 2 : 0,
      length: Math.hypot(points[points.length - 1][0] - points[0][0], points[points.length - 1][1] - points[0][1]),
      labelBox,
      sequenceMessage: true,
    });

    stepYEnd[idx] = yCursor;
    yCursor += closingPad(idx);
  }

  // Close any unclosed activations at bottom
  const bottomY = yCursor + 12 * theme.k;
  for (const [pid, stack] of actStacks) {
    while (stack.length) {
      const op = stack.pop();
      closedActs.get(pid).push({ startY: op.startY, endY: bottomY - 10 * theme.k, depth: op.depth });
    }
  }
  for (const lf of lifelines) {
    lf.y1 = bottomY;
    lf.activations = (closedActs.get(lf.id) || []).map((a) => ({
      x: lf.x - actW / 2 + a.depth * (3 * theme.k),
      y: a.startY,
      w: actW,
      h: Math.max(10 * theme.k, a.endY - a.startY),
    }));
  }

  // Materialize fragment frames (`alt`, `opt`, `loop`, `par`)
  const groups = [];
  for (const [fi, fh] of fragHeaderReserve.entries()) {
    const fr = fh.fr;
    const firstBr = fr.branches[0], lastBr = fr.branches[fr.branches.length - 1];
    if (!firstBr || firstBr.startIdx > lastBr.endIdx) continue;
    const touchedIdx = [...fr.participantsTouched].map((id) => pIdx.get(id)).filter((v) => v !== undefined);
    const minP = touchedIdx.length ? Math.min(...touchedIdx) : 0;
    const maxP = touchedIdx.length ? Math.max(...touchedIdx) : pCount - 1;
    const padF = (26 - fr.depth * 5) * theme.k;
    const fx = colX[minP] - headers[minP].w * 0.48 - padF;
    const fw = (colX[maxP] + headers[maxP].w * 0.48 + padF) - fx;
    const fy = (firstBr.headerY ?? stepYStart[firstBr.startIdx]) - 6 * theme.k;
    const fhHeight = (stepYEnd[lastBr.endIdx] ?? bottomY) - fy + 6 * theme.k;

    const headText = `${fr.type.toUpperCase()}${firstBr.guard ? `  [${firstBr.guard}]` : ''}`;
    const title = groupTitleBlock(theme, headText, fw - 16 * theme.k);
    title.x = fx + 8 * theme.k;
    title.top = fy + 4 * theme.k;
    title.align = 'left';
    title.lines.forEach((ln, li) => { ln.x = title.x; ln.y = title.top + baselineOf(title, theme.type.group.face, li); });

    const branchDividers = [];
    for (let bi = 1; bi < fr.branches.length; bi++) {
      const br = fr.branches[bi];
      const divY = br.headerY ?? stepYStart[br.startIdx];
      const gb = fh.branchGuardBlocks[bi];
      if (gb) {
        gb.x = fx + 10 * theme.k;
        gb.top = divY + 3 * theme.k;
        gb.align = 'left';
        gb.lines.forEach((ln, li) => { ln.x = gb.x; ln.y = gb.top + baselineOf(gb, theme.type.edge.face, li); });
      }
      branchDividers.push({ y: divY, guardBlock: gb });
    }

    groups.push({
      id: fr.id,
      x: snap(fx, m.grid),
      y: snap(fy, m.grid),
      w: snap(fw, m.grid),
      h: snap(fhHeight, m.grid),
      depth: fr.depth + 1,
      index: fi,
      label: headText,
      boundaryType: 'fragment',
      memberIds: [...fr.participantsTouched],
      title,
      titleSide: 'top',
      titleRect: { x: title.x, y: title.top, w: title.width, h: title.height },
      branchDividers,
    });
  }

  // Normalize x >= 0
  const allLeft = Math.min(
    ...lifelines.map((l) => l.header.x),
    ...groups.map((g) => g.x),
    ...notes.map((n) => n.rect.x),
  );
  const dx = allLeft < 0 ? -allLeft + 4 : 0;
  if (dx !== 0) {
    for (const l of lifelines) {
      l.x += dx; l.header.x += dx;
      if (l.brandBox) l.brandBox.x += dx;
      for (const b of [l.labelBlock, l.noteBlock]) if (b) { b.x += dx; b.cx += dx; b.lines.forEach((ln) => { ln.x += dx; }); }
      for (const a of l.activations) a.x += dx;
    }
    for (const g of groups) {
      g.x += dx; g.titleRect.x += dx; g.title.x += dx; g.title.lines.forEach((ln) => { ln.x += dx; });
      for (const bd of g.branchDividers || []) if (bd.guardBlock) { bd.guardBlock.x += dx; bd.guardBlock.lines.forEach((ln) => { ln.x += dx; }); }
    }
    for (const e of edges) {
      e.points.forEach((p) => { p[0] += dx; });
      e.path.forEach((cmd) => { for (let k = 1; k < cmd.length; k += 2) cmd[k] += dx; });
      if (e.labelBox) { e.labelBox.rect.x += dx; e.labelBox.block.x += dx; e.labelBox.block.lines.forEach((ln) => { ln.x += dx; }); }
    }
    for (const nt of notes) { nt.rect.x += dx; nt.block.x += dx; nt.block.lines.forEach((ln) => { ln.x += dx; }); }
  }

  const maxRight = Math.max(
    ...lifelines.map((l) => l.header.x + l.header.w),
    ...groups.map((g) => g.x + g.w),
    ...edges.map((e) => Math.max(...e.points.map((p) => p[0]), e.labelBox ? e.labelBox.rect.x + e.labelBox.rect.w : 0)),
    ...notes.map((n) => n.rect.x + n.rect.w),
  ) + maxSelfLoopRightExtra * 0.1;

  return {
    schema: 2,
    schemaVersion: 2,
    kind: 'sequence',
    pattern: 'sequence',
    flow: 'right',
    bands: 1,
    unit: medium.unit,
    nodes: [],
    lifelines,
    groups,
    edges,
    notes,
    texts: [],
    content: { x: 0, y: 0, w: maxRight, h: bottomY },
  };
}
