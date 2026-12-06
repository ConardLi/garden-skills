// Recursive Compound Sugiyama + Grid Layout Engine.
// Guarantees nested boundaries (Region -> VPC -> Subnet -> Security Group)
// tightly wrap their members and NEVER allow non-member intrusions, while
// running multi-sweep Barycenter crossing minimization at every hierarchy level.
// Pure JS (Node + Browser).
import { maxOf, sum, snap } from '../lib/util.mjs';
import { removeCyclesGreedy, assignRanks, minimizeCrossingsBarycenter, alignLayerCoordinates } from './sugiyama.mjs';
import { expandHighDegreeNodes } from './ports.mjs';
import { estimateChannelDemand } from './orthogonal-router.mjs';
import { detectSharedBuses } from './bus-router.mjs';
import { measureNode, uniformize, finishNode, edgeLabelBlock, groupTitleBlock } from '../lib/measure.mjs';
import { baselineOf } from '../lib/text.mjs';

const GENERIC_BOUNDARY = new Set(['group', 'zone']);

function leavesUnder(id, nodeMap, groupMap) {
  if (nodeMap.has(id)) return [id];
  const g = groupMap.get(id);
  return g ? g.members.flatMap((m) => leavesUnder(m, nodeMap, groupMap)) : [];
}

// `gridAll`: containers of three or more children with no authored arrangement are packed
// as a near-square grid instead of a line (the solver's fallback for narrow media).
// `weighted`: lifted edges carry how many real edges they stand for, so cycle
// breaking keeps the heavier direction forward. `tie`: 'reverse' breaks
// barycenter ties against the declaration order. Both are alternatives the
// solver tries and scores; the default reproduces the authored reading.
// `tierOrder`: 'search' tries every order of each tier's members and keeps
// the one whose edges run least sideways; 'barycenter' sorts each tier by
// where its connections sit above; the default keeps the authored order.
// `wrap` (2–4, screen): the container whose run of ranks makes the figure
// long is folded into that many bands stacked across the flow, so a 6 : 1
// chain reads as a block. `wrapMode` 's' runs every other band backwards (the
// turn is a short drop, a U-shaped main line); 'z' starts every band at the
// same side, like lines of text.
export function layoutCompoundTopology(fig, theme, { flow = 'right', uniform = true, gridAll = false, weighted = false, tie = 'authored', tierOrder = 'authored', screen = false, wrap = 1, wrapMode = 's' } = {}) {
  const m = theme.m;
  const nodeMap = new Map(fig.nodes.map((n) => [n.id, n]));
  const groupMap = new Map((fig.groups || []).map((g) => [g.id, g]));

  // Measure all leaf nodes first, accounting for brand badges & tags
  const measured = new Map();
  for (const n of fig.nodes) {
    const mn = measureNode(n, theme, flow);
    measured.set(n.id, mn);
  }
  expandHighDegreeNodes(measured, fig.edges || [], theme, { flow });

  const edgeLabels = new Map((fig.edges || []).filter((e) => e.label).map((e) => [e.id, edgeLabelBlock(theme, e.label)]));
  const parentOf = (id) => (nodeMap.get(id) ?? groupMap.get(id))?.parent ?? null;

  const containers = new Map();
  containers.set('#root', { id: '#root', group: null, children: [], isRoot: true });
  for (const g of fig.groups || []) containers.set(g.id, { id: g.id, group: g, children: [], isRoot: false });
  for (const g of fig.groups || []) containers.get(g.parent ?? '#root').children.push(g.id);
  for (const n of fig.nodes) containers.get(n.parent ?? '#root').children.push(n.id);

  const childIn = (cid, targetId) => {
    for (let cur = targetId; cur; cur = parentOf(cur)) {
      if ((parentOf(cur) ?? '#root') === cid) return cur;
    }
    return null;
  };

  let boxes = new Map();
  // Per container laid out as ranks: how long its run is and its longest rank,
  // so a wrap can be given to the container that folding shortens most.
  const runs = new Map();
  let wrapTarget = null, wrapBands = 1, rootBandOf = null;

  function solveContainer(cid) {
    const c = containers.get(cid);
    const g = c.group;
    const dir = g?.flow ?? flow;
    for (const childId of c.children) {
      if (containers.has(childId)) solveContainer(childId);
      else boxes.set(childId, measured.get(childId));
    }
    const leafChildren = c.children.map((id) => boxes.get(id)).filter((b) => !b.isContainer);
    if (uniform && leafChildren.length >= 2) uniformize(leafChildren);

    if (!c.children.length) {
      const emptyBox = { id: cid, isContainer: !c.isRoot, w: m.node.minW, h: m.node.minH, pos: new Map() };
      boxes.set(cid, emptyBox);
      return emptyBox;
    }

    // Lift all figure edges into edges between direct children of `cid`
    const lifted = [];
    const seenPair = new Set();
    const traffic = []; // every real edge between two children, for sizing the gaps
    for (const e of fig.edges || []) {
      const a = childIn(cid, e.from), b = childIn(cid, e.to);
      if (!a || !b || a === b) continue;
      traffic.push({ id: e.id, from: a, to: b, kind: e.kind || 'flow' });
      const pk = `${a}->${b}`;
      if (seenPair.has(pk)) { if (weighted) lifted.find((l) => l.from === a && l.to === b).weight++; continue; }
      seenPair.add(pk);
      lifted.push({ id: e.id, from: a, to: b, kind: e.kind || 'flow', label: e.label, weight: 1 });
    }

    // Lift mainPath into direct children of `cid`
    const liftedMain = [];
    for (const mpId of fig.mainPath || []) {
      const ch = childIn(cid, mpId);
      if (ch && liftedMain[liftedMain.length - 1] !== ch && !liftedMain.includes(ch)) liftedMain.push(ch);
    }

    let innerW = 0, innerH = 0;
    const relPos = new Map();

    // Authored tiers at the root: one band per tier, top to bottom, members
    // left to right in the order written. The gap between bands grows with
    // the number of edges that must pass through it.
    if (c.isRoot && fig.tiers?.length) {
      const tierOf = new Map(fig.tiers.flatMap((t) => t.members.map((id) => [id, t.index])));
      const bands = fig.tiers.map((t) => t.members.filter((id) => boxes.has(id)).map((id) => boxes.get(id)));
      const centreX = new Map();
      // Edges leaving a tier run down the gaps beside their box, so each gap
      // is widened by the inter-tier traffic of the two members around it.
      const interTier = (id) => traffic.filter((e) => (e.from === id || e.to === id) && tierOf.get(e.from) !== tierOf.get(e.to)).length;
      // A labelled edge between the two neighbours needs its label to fit in
      // the gap as well, beside whatever runs down it.
      const labelBetween = (a, b) => maxOf(traffic.filter((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a)), (e) => edgeLabels.get(e.id)?.width ?? 0, 0);
      const gapAfter = (b, i) => m.gap * 1.6 + m.lineGap * 0.6 * Math.min(12, interTier(b[i].id) + interTier(b[i + 1].id)) + labelBetween(b[i].id, b[i + 1].id);
      const crossing = (r) => traffic.filter((e) => Math.min(tierOf.get(e.from), tierOf.get(e.to)) <= r && Math.max(tierOf.get(e.from), tierOf.get(e.to)) > r).length;
      const bandW = bands.map((b) => b.reduce((w, it, i) => w + it.w + (i + 1 < b.length ? gapAfter(b, i) : 0), 0));
      const widest = Math.max(...bandW);
      let y = 0;
      bands.forEach((b, r) => {
        if (tierOrder === 'barycenter' && r > 0) {
          // Sort by the mean position of each member's connections above.
          const authored = new Map(b.map((it, i) => [it.id, i]));
          const bary = (id) => {
            const xs = traffic.filter((e) => (e.from === id && centreX.has(e.to)) || (e.to === id && centreX.has(e.from))).map((e) => centreX.get(e.from === id ? e.to : e.from));
            return xs.length ? sum(xs) / xs.length : (widest * (authored.get(id) + 0.5)) / b.length;
          };
          b.sort((p, q) => bary(p.id) - bary(q.id) || authored.get(p.id) - authored.get(q.id));
          bandW[r] = b.reduce((w, it, i) => w + it.w + (i + 1 < b.length ? gapAfter(b, i) : 0), 0);
        }
        if (tierOrder === 'search' && b.length > 1 && b.length <= 6) {
          // Every order of this tier's members, scored by how far its edges
          // run sideways: to boxes in the tiers above, and between members of
          // this tier (those cut across the band, so they count double).
          const authored = b.map((it) => it.id);
          const idx = new Map(authored.map((id, i) => [id, i]));
          const local = traffic.filter((e) => idx.has(e.from) || idx.has(e.to));
          const xsOf = (perm) => {
            const w = perm.reduce((acc, it, i) => acc + it.w + (i + 1 < perm.length ? gapAfter(perm, i) : 0), 0);
            const xs = new Map();
            let x = (widest - w) / 2;
            perm.forEach((it, i) => { xs.set(it.id, x + it.w / 2); x += it.w + (i + 1 < perm.length ? gapAfter(perm, i) : 0); });
            return xs;
          };
          const cost = (perm) => {
            const xs = xsOf(perm);
            let c = 0;
            for (const e of local) {
              const a = xs.get(e.from) ?? centreX.get(e.from), z = xs.get(e.to) ?? centreX.get(e.to);
              if (a === undefined || z === undefined) continue;
              c += Math.abs(a - z) * (xs.has(e.from) && xs.has(e.to) ? 2 : 1);
            }
            // ties keep the authored order
            return c + perm.reduce((d, it, i) => d + Math.abs(idx.get(it.id) - i), 0) * 1e-3;
          };
          let best = [...b], bestCost = cost(b);
          const permute = (arr, k) => {
            if (k === arr.length) { const c = cost(arr); if (c < bestCost - 1e-9) { bestCost = c; best = [...arr]; } return; }
            for (let i = k; i < arr.length; i++) { [arr[k], arr[i]] = [arr[i], arr[k]]; permute(arr, k + 1); [arr[k], arr[i]] = [arr[i], arr[k]]; }
          };
          permute([...b], 0);
          b.splice(0, b.length, ...best);
          bandW[r] = b.reduce((w, it, i) => w + it.w + (i + 1 < b.length ? gapAfter(b, i) : 0), 0);
        }
        const h = maxOf(b, (it) => it.h, 0);
        let x = (widest - bandW[r]) / 2;
        b.forEach((it, i) => { relPos.set(it.id, { x: snap(x, m.grid), y: snap(y + (h - it.h) / 2, m.grid) }); centreX.set(it.id, x + it.w / 2); x += it.w + (i + 1 < b.length ? gapAfter(b, i) : 0); });
        y += h;
        if (r + 1 < bands.length) y += m.rowGap * 1.6 + Math.min(18, crossing(r)) * m.lineGap * 0.55;
      });
      innerW = widest;
      innerH = y;
      const rootBox = { id: '#root', isContainer: true, w: innerW, h: innerH, pos: relPos };
      boxes.set('#root', rootBox);
      return rootBox;
    }

    // Check explicit grid / row / column arrangement or explicit node cell pins
    const hasExplicitGrid = g?.arrange || c.children.some((id) => nodeMap.get(id)?.cell) || (gridAll && c.children.length >= 3);

    if (hasExplicitGrid) {
      const items = c.children.map((id) => boxes.get(id));
      const n = items.length;
      const arrange = g?.arrange ?? 'grid';
      const ncols = arrange === 'row' ? n : arrange === 'column' ? 1 : Math.max(1, Math.min(n, g?.cols ?? Math.ceil(Math.sqrt(n))));
      const cellMap = new Map();
      const used = new Set();
      for (const it of items) {
        const pin = nodeMap.get(it.id)?.cell;
        if (pin && !used.has(`${pin[0] - 1},${pin[1] - 1}`)) {
          cellMap.set(it.id, { r: pin[0] - 1, col: pin[1] - 1 });
          used.add(`${pin[0] - 1},${pin[1] - 1}`);
        }
      }
      let idx = 0;
      for (const it of items) {
        if (cellMap.has(it.id)) continue;
        while (used.has(`${Math.floor(idx / ncols)},${idx % ncols}`)) idx++;
        cellMap.set(it.id, { r: Math.floor(idx / ncols), col: idx % ncols });
        used.add(`${Math.floor(idx / ncols)},${idx % ncols}`);
        idx++;
      }
      const maxCol = maxOf(items, (it) => cellMap.get(it.id).col, 0) + 1;
      const maxRow = maxOf(items, (it) => cellMap.get(it.id).r, 0) + 1;
      const colW = Array(maxCol).fill(0), rowH = Array(maxRow).fill(0);
      for (const it of items) {
        const { r, col } = cellMap.get(it.id);
        colW[col] = Math.max(colW[col], it.w);
        rowH[r] = Math.max(rowH[r], it.h);
      }
      const gapX = lifted.length ? m.gap * 1.1 : m.rowGap * 0.75;
      const gapY = lifted.length ? m.rowGap * 1.1 : m.rowGap * 0.75;
      const colX = [], rowY = [];
      let cx = 0, cy = 0;
      for (let col = 0; col < maxCol; col++) { colX.push(cx); cx += colW[col] + (col + 1 < maxCol ? gapX : 0); }
      for (let r = 0; r < maxRow; r++) { rowY.push(cy); cy += rowH[r] + (r + 1 < maxRow ? gapY : 0); }
      for (const it of items) {
        const { r, col } = cellMap.get(it.id);
        relPos.set(it.id, { x: colX[col] + (colW[col] - it.w) / 2, y: rowY[r] + (rowH[r] - it.h) / 2 });
      }
      innerW = cx;
      innerH = cy;
    } else {
      // Compound Sugiyama placement on direct children
      const pinRank = new Map();
      for (const id of c.children) {
        const nd = nodeMap.get(id);
        if (nd?.stage !== undefined && Number.isInteger(nd.stage)) pinRank.set(id, nd.stage);
      }
      const { order, dagEdges } = removeCyclesGreedy(c.children, lifted, liftedMain);
      const ranks = assignRanks(order, dagEdges, { mainPath: liftedMain, pinRank: pinRank.size ? pinRank : null });
      // Authored placement intents are screen-only: print keeps its layout.
      const intentOf = (id) => nodeMap.get(id) ?? groupMap.get(id);
      if (screen) placeNear(c.children, ranks, (id) => intentOf(id)?.near, (t) => childIn(cid, t));
      if (screen) placeSide(c.children, ranks, (id) => intentOf(id)?.side, dir, lifted, (id) => intentOf(id)?.near);
      // An authored side or near wins over the automatic placement.
      if (screen && c.isRoot) besideCallers(c.children, ranks, lifted, liftedMain, (id) => !intentOf(id)?.side && !intentOf(id)?.near && leavesUnder(id, nodeMap, groupMap).every((l) => nodeMap.get(l).kind === 'external'));
      const nRanks = maxOf([...ranks.values()], (v) => v, 0) + 1;
      let layers = Array.from({ length: nRanks }, () => []);
      for (const id of order) layers[ranks.get(id)].push(id);

      // Only ranks of unconnected children wrap into extra columns. Splitting a
      // connected rank pushes nodes away from their neighbours and makes edges
      // thread through columns they do not belong to.
      const linked = new Set(lifted.flatMap((e) => [e.from, e.to]));
      const maxPerLayer = c.isRoot ? 8 : 5;
      const splitLayers = [];
      for (const layer of layers) {
        if (layer.length <= maxPerLayer || layer.some((id) => linked.has(id))) splitLayers.push(layer);
        else for (let i = 0; i < layer.length; i += maxPerLayer) splitLayers.push(layer.slice(i, i + maxPerLayer));
      }
      // Long edges keep their virtual nodes through coordinate assignment, so
      // each one gets a corridor instead of squeezing between boxes.
      layers = minimizeCrossingsBarycenter(splitLayers, dagEdges, { mainPath: liftedMain, sweeps: 12, keepDummies: true, tieOrder: new Map(c.children.map((id, i) => [id, tie === 'reverse' ? -i : i])) });
      if (screen) orderSide(layers, (id) => intentOf(id)?.side, dir);
      const isDummy = (id) => String(id).startsWith('__dummy_');
      for (const id of layers.flat()) if (isDummy(id)) boxes.set(id, { id, w: 0, h: 0, dummy: true });
      if (screen) evenStackedFrames(layers, boxes, dir, isDummy);
      const channelGaps = estimateChannelDemand(layers, traffic, edgeLabels, theme, { flow: dir });
      const alignOpts = {
        flow: dir,
        mainPath: liftedMain,
        gapMain: m.gap * (c.isRoot ? 1.15 : 1.0),
        gapCross: m.rowGap * (c.isRoot ? 1.1 : 0.95),
        grid: m.grid,
        extraMainGap: channelGaps,
        isDummy,
        dummyGap: m.lineGap * 1.6,
      };
      const unit = layers.unitEdges ?? dagEdges;
      let aligned;
      if (cid === wrapTarget) {
        aligned = alignWrapped(layers, boxes, unit, alignOpts, { bands: wrapBands, mode: wrapMode, traffic, m });
        if (c.isRoot) rootBandOf = aligned.bandOf;
        wrapped = aligned.bands;
      } else aligned = alignLayerCoordinates(layers, boxes, unit, alignOpts);
      if (dir === flow && layers.length >= 2) {
        const mainOf = (id) => (dir === 'right' ? boxes.get(id).w : boxes.get(id).h);
        runs.set(cid, { length: dir === 'right' ? aligned.width : aligned.height, longest: Math.max(...layers.map((l) => maxOf(l, mainOf, 0))) });
      }
      for (const id of layers.flat()) if (isDummy(id)) { aligned.coords.delete(id); boxes.delete(id); }
      for (const [id, p] of aligned.coords) relPos.set(id, p);
      innerW = aligned.width;
      innerH = aligned.height;
    }

    if (c.isRoot) {
      const rootBox = { id: '#root', isContainer: true, w: innerW, h: innerH, pos: relPos };
      boxes.set('#root', rootBox);
      return rootBox;
    }

    const pad = m.group.pad * 1.15;
    // Only a boundary type that says something earns an eyebrow prefix ("VPC ·",
    // "SUBNET ·"); a plain group or zone reads as its label alone.
    const typed = g.boundaryType && !GENERIC_BOUNDARY.has(g.boundaryType);
    const headerText = typed ? `${g.boundaryType.replace(/-/g, ' ').toUpperCase()} · ${g.label || g.id}` : (g.label || g.id || '');
    const title = headerText ? groupTitleBlock(theme, headerText, Math.max(innerW, m.node.maxTextW * 1.2)) : null;
    const topPad = title ? pad * 0.78 + title.height + m.group.titleGap * 1.15 : pad;
    const totalW = Math.max(innerW, (title?.width ?? 0) + (g.collapsible ? m.badge * 1.8 : 0)) + 2 * pad;
    const totalH = topPad + innerH + pad;
    const leftOffset = (totalW - innerW) / 2;
    const shifted = new Map([...relPos].map(([id, p]) => [id, { x: p.x + leftOffset, y: p.y + topPad }]));
    if (title) {
      title.x = pad;
      title.top = pad * 0.72;
    }
    const gBox = {
      id: cid,
      isContainer: true,
      w: totalW,
      h: totalH,
      pos: shifted,
      title,
      titleSide: 'top',
      boundaryType: g.boundaryType || null,
      collapsible: !!g.collapsible,
      variant: g.variant || null,
    };
    boxes.set(cid, gBox);
    return gBox;
  }

  let wrapped = 1;
  let rootBox = solveContainer('#root');
  if (wrap > 1 && !fig.tiers?.length) {
    // Fold the run whose length a wrap cuts most: the root when its ranks make
    // the length, else the boundary inside it that holds the long chain.
    const gain = ([, r]) => r.length - Math.max(r.length / wrap, r.longest);
    const best = [...runs].filter((x) => gain(x) > 0).sort((a, b) => gain(b) - gain(a))[0];
    if (best) {
      wrapTarget = best[0]; wrapBands = wrap;
      boxes = new Map();
      rootBox = solveContainer('#root');
    }
  }
  const outNodes = new Map();
  const outGroups = [];

  function materialize(cid, ox, oy, depth) {
    const c = containers.get(cid);
    const box = boxes.get(cid);
    if (!c.isRoot) {
      const frame = {
        id: cid,
        x: snap(ox, m.grid),
        y: snap(oy, m.grid),
        w: box.w,
        h: box.h,
        depth,
        index: c.group.index,
        label: c.group.label,
        boundaryType: box.boundaryType,
        collapsible: box.collapsible,
        variant: box.variant,
        memberIds: leavesUnder(cid, nodeMap, groupMap),
        ...(c.group.assumed ? { assumed: true } : {}),
        title: null,
        titleSide: 'top',
      };
      if (box.title) {
        const t = box.title;
        const face = theme.type.group.face;
        t.x += frame.x;
        t.top += frame.y;
        t.align = 'left';
        t.lines.forEach((l, i) => { l.x = t.x; l.y = t.top + baselineOf(t, face, i); });
        frame.title = t;
        frame.titleRect = { x: t.x, y: t.top, w: t.width, h: t.height };
      }
      outGroups.push(frame);
    }
    for (const childId of c.children) {
      const p = box.pos.get(childId) ?? { x: 0, y: 0 };
      if (containers.has(childId)) {
        materialize(childId, ox + p.x, oy + p.y, depth + 1);
      } else {
        const n = measured.get(childId);
        n.x = snap(ox + p.x, m.grid);
        n.y = snap(oy + p.y, m.grid);
        outNodes.set(childId, finishNode(n, theme));
      }
    }
  }

  materialize('#root', 0, 0, 0);
  outGroups.sort((a, b) => a.depth - b.depth || a.index - b.index);
  if (screen) alignRootChildren(fig, theme, containers, outNodes, outGroups, rootBox, { flow, gap: m.gap * 0.6, grid: m.grid, nodeMap, groupMap, bandOf: rootBandOf });
  const bus = detectSharedBuses(fig.edges || [], outNodes, { flow, labelAware: screen });

  return {
    flow,
    bands: wrapped,
    nodes: outNodes,
    groups: outGroups,
    texts: [],
    edgeLabels,
    bus,
    box: { x: 0, y: 0, w: rootBox.w, h: rootBox.h },
  };
}

// Screen only. The root packs its children as boxes, so a box beside a big
// boundary is centred on the boundary rather than on the node it talks to,
// and the main line climbs and drops at every frame. Slide each root child
// (a node, or a group with all it holds) along the cross axis until its edge
// to an already placed neighbour runs straight, preferring main-path edges,
// as long as it lands clear of everything else and inside the figure.
function alignRootChildren(fig, theme, containers, outNodes, outGroups, rootBox, { flow, gap, grid, nodeMap, groupMap, bandOf = null }) {
  const kids = containers.get('#root').children;
  if (!kids.some((id) => containers.has(id))) return;
  const horiz = flow !== 'down';
  const leafOf = (id) => (nodeMap.has(id) ? [id] : leavesUnder(id, nodeMap, groupMap));
  const kidOf = new Map();
  for (const k of kids) for (const id of leafOf(k)) kidOf.set(id, k);
  const under = (gid, k) => { for (let cur = gid; cur; cur = groupMap.get(cur)?.parent) if (cur === k) return true; return false; };
  const fixed = kids.filter((k) => containers.has(k)).sort((a, b) => leafOf(b).length - leafOf(a).length)[0];
  const settled = new Set([fixed]);
  const main = fig.mainPath || [];
  const onMain = (e) => main.some((id, i) => (id === e.from && main[i + 1] === e.to) || (id === e.to && main[i + 1] === e.from));
  const centre = (n) => (horiz ? n.y + n.h / 2 : n.x + n.w / 2);
  const hits = (a, b) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  // In a wrapped root only edges inside one band are straightened: one that
  // turns into the next band would pull a box out of its row.
  const sameBand = (e) => !bandOf || bandOf.get(kidOf.get(e.from)) === bandOf.get(kidOf.get(e.to));
  const edges = (fig.edges || []).filter((e) => kidOf.has(e.from) && kidOf.has(e.to) && kidOf.get(e.from) !== kidOf.get(e.to) && sameBand(e));
  for (let pass = 0; pass < kids.length; pass++) {
    let progressed = false;
    for (const k of kids) {
      if (settled.has(k)) continue;
      const links = edges.filter((e) => (kidOf.get(e.from) === k && settled.has(kidOf.get(e.to))) || (kidOf.get(e.to) === k && settled.has(kidOf.get(e.from))));
      if (!links.length) continue;
      settled.add(k);
      progressed = true;
      const nodes = leafOf(k).map((id) => outNodes.get(id));
      const frames = containers.has(k) ? outGroups.filter((g) => under(g.id, k)) : [];
      const rects = [...nodes, ...frames];
      const span = (r, across) => (across === horiz ? [r.y, r.y + r.h] : [r.x, r.x + r.w]);
      const lo = (across) => Math.min(...rects.map((r) => span(r, across)[0]));
      const hi = (across) => Math.max(...rects.map((r) => span(r, across)[1]));
      const others = [...[...outNodes.values()].filter((n) => kidOf.get(n.id) !== k), ...outGroups.filter((g) => !frames.includes(g))];
      // A box that sits beside the fixed boundary (same rank) slides along
      // the flow to level with the middle of its callers; any other box
      // slides across the flow to straighten one edge, main path first.
      const fx = outGroups.find((g) => g.id === fixed);
      const [flo, fhi] = fx ? span(fx, false) : [0, 0];
      const beside = fx && lo(false) < fhi && hi(false) > flo;
      let delta;
      if (beside) {
        const mid = (n) => (horiz ? n.x + n.w / 2 : n.y + n.h / 2);
        const far = links.map((e) => mid(outNodes.get(kidOf.get(e.from) === k ? e.to : e.from))).sort((a, b) => a - b);
        const want = far[Math.floor((far.length - 1) / 2)];
        delta = snap(want - (lo(false) + hi(false)) / 2, grid);
      } else {
        const pick = links.find(onMain) ?? links[0];
        const mineId = kidOf.get(pick.from) === k ? pick.from : pick.to;
        delta = snap(centre(outNodes.get(mineId === pick.from ? pick.to : pick.from)) - centre(outNodes.get(mineId)), grid);
      }
      if (!delta) continue;
      const across = !beside;
      const limit = across === horiz ? rootBox.h : rootBox.w;
      if (lo(across) + delta < 0 || hi(across) + delta > limit) {
        if (!beside) continue;
        delta = delta < 0 ? -lo(across) : limit - hi(across);
        delta = delta < 0 ? Math.ceil(delta / grid) * grid : Math.floor(delta / grid) * grid;
        if (!delta) continue;
      }
      const dx = across === horiz ? 0 : delta, dy = across === horiz ? delta : 0;
      if (rects.some((r) => others.some((o) => hits({ ...r, x: r.x + dx, y: r.y + dy }, o)))) continue;
      for (const n of nodes) { n.x += dx; n.y += dy; finishNode(n, theme); }
      for (const g of frames) {
        g.x += dx; g.y += dy;
        if (g.titleRect) { g.titleRect.x += dx; g.titleRect.y += dy; }
        if (g.title) { g.title.x += dx; g.title.top += dy; for (const l of g.title.lines) { l.x += dx; l.y += dy; } }
      }
    }
    if (!progressed) break;
  }
}

// Authored intent: "near": "<id>" on a node or group puts it in the same
// rank as the box holding <id>, so it sits beside it rather than where its
// edges would rank it. Ranks left empty are closed up.
function placeNear(children, ranks, nearOf, childOf) {
  let changed = false;
  for (const id of children) {
    const t = nearOf(id);
    const host = t ? childOf(t) : null;
    if (!host || host === id || !ranks.has(host) || !ranks.has(id)) continue;
    if (ranks.get(host) !== ranks.get(id)) { ranks.set(id, ranks.get(host)); changed = true; }
  }
  if (changed) closeRanks(ranks);
}

function closeRanks(ranks) {
  const used = [...new Set(ranks.values())].sort((a, b) => a - b);
  const to = new Map(used.map((r, i) => [r, i]));
  for (const [id, r] of ranks) ranks.set(id, to.get(r));
}

// Screen only. A box of third-party systems that is only called (a sink) and
// is not on the main line is ranked with the boundary that calls it, so it
// sits beside its callers instead of a full figure's length away from them.
// Ranks left empty are closed up.
function besideCallers(children, ranks, lifted, liftedMain, isExternal) {
  let changed = false;
  for (const id of children) {
    if (liftedMain.includes(id) || !isExternal(id) || !ranks.has(id)) continue;
    if (lifted.some((e) => e.from === id)) continue;
    const callers = lifted.filter((e) => e.to === id).map((e) => e.from).filter((f) => ranks.has(f));
    if (!callers.length) continue;
    const r = Math.max(...callers.map((f) => ranks.get(f)));
    if (r < ranks.get(id)) { ranks.set(id, r); changed = true; }
  }
  if (changed) closeRanks(ranks);
}

// Fold a run of ranks into `bands` bands: cut where the bands come out about
// equally long, lay each band out on its own (corridors of lines that leave
// the band are dropped), then stack the bands across the flow. In 's' mode
// every other band runs backwards and lines up with the end of the one before
// it, so the line between them is a short turn.
function alignWrapped(layers, boxes, unitEdges, opts, { bands, mode, traffic, m }) {
  const horiz = opts.flow === 'right';
  const isDummy = opts.isDummy ?? (() => false);
  const mainOf = (id) => (horiz ? boxes.get(id).w : boxes.get(id).h);
  const rankSize = layers.map((l) => maxOf(l, mainOf, 0));
  const gapAt = (r) => Math.max(opts.gapMain, opts.extraMainGap?.[r] ?? 0);
  const starts = balancedCuts(rankSize, gapAt, bands);
  const rankOf = new Map();
  layers.forEach((l, r) => l.forEach((id) => rankOf.set(id, r)));
  const bandOfRank = (r) => { let b = 0; while (b + 1 < starts.length && r >= starts[b + 1]) b++; return b; };
  const bandOf = new Map([...rankOf].filter(([id]) => !isDummy(id)).map(([id, r]) => [id, bandOfRank(r)]));

  // A long edge's corridor slots belong to one chain; when the chain's two
  // ends land in different bands the corridor would only hold empty room.
  const adj = new Map();
  for (const e of unitEdges) {
    if (!rankOf.has(e.u) || !rankOf.has(e.v)) continue;
    (adj.get(e.u) ?? adj.set(e.u, []).get(e.u)).push(e.v);
    (adj.get(e.v) ?? adj.set(e.v, []).get(e.v)).push(e.u);
  }
  const drop = new Set();
  const seen = new Set();
  for (const id of rankOf.keys()) {
    if (!isDummy(id) || seen.has(id)) continue;
    const chain = [], ends = new Set(), stack = [id];
    seen.add(id);
    while (stack.length) {
      const cur = stack.pop();
      chain.push(cur);
      for (const nb of adj.get(cur) ?? []) {
        if (!isDummy(nb)) { ends.add(bandOf.get(nb)); continue; }
        if (!seen.has(nb)) { seen.add(nb); stack.push(nb); }
      }
    }
    if (ends.size > 1) for (const d of chain) drop.add(d);
  }

  const parts = starts.map((s, b) => {
    const e = starts[b + 1] ?? layers.length;
    const sub = layers.slice(s, e).map((l) => l.filter((id) => !drop.has(id)));
    const inBand = new Set(sub.flat());
    const edges = unitEdges.filter((x) => inBand.has(x.u) && inBand.has(x.v));
    const res = alignLayerCoordinates(sub, boxes, edges, { ...opts, extraMainGap: (opts.extraMainGap ?? []).slice(s, e - 1) });
    return { coords: res.coords, main: horiz ? res.width : res.height, cross: horiz ? res.height : res.width };
  });

  // Where each band starts along the flow.
  const off = [0];
  for (let b = 1; b < parts.length; b++) {
    if (mode !== 's') { off.push(0); continue; }
    // A backward band ends where the band before it ended; a forward band
    // starts where the backward band before it stopped.
    off.push(b % 2 === 1 ? off[b - 1] + parts[b - 1].main - parts[b].main : off[b - 1]);
  }
  const minOff = Math.min(...off);
  const crossingAfter = (b) => traffic.filter((t) => {
    const x = bandOf.get(t.from), y = bandOf.get(t.to);
    return x !== undefined && y !== undefined && Math.min(x, y) <= b && Math.max(x, y) > b;
  }).length;
  const coords = new Map();
  let cursor = 0, mainMax = 0;
  parts.forEach((p, b) => {
    const back = mode === 's' && b % 2 === 1;
    const o = off[b] - minOff;
    mainMax = Math.max(mainMax, o + p.main);
    for (const [id, q] of p.coords) {
      const md = mainOf(id);
      const along = horiz ? q.x : q.y, across = horiz ? q.y : q.x;
      const a = o + (back ? p.main - along - md : along);
      const c = cursor + across;
      coords.set(id, horiz ? { x: snap(a, opts.grid), y: snap(c, opts.grid) } : { x: snap(c, opts.grid), y: snap(a, opts.grid) });
    }
    cursor += p.cross;
    if (b + 1 < parts.length) cursor += m.rowGap * 1.4 + Math.min(14, crossingAfter(b)) * m.lineGap * 0.6;
  });
  for (const [id, p] of coords) { const bx = boxes.get(id); bx.x = p.x; bx.y = p.y; }
  return { coords, width: horiz ? mainMax : cursor, height: horiz ? cursor : mainMax, bands: parts.length, bandOf };
}

// Cut a run of ranks into `count` bands so the longest band is as short as
// it can be. A band may be a single rank: two boundaries side by side fold
// into two stacked ones.
function balancedCuts(rankSize, gapAt, count) {
  const n = rankSize.length;
  const k = Math.max(1, Math.min(count, n));
  if (k <= 1) return [0];
  const span = (i, j) => { let s = 0; for (let r = i; r < j; r++) s += rankSize[r] + (r + 1 < j ? gapAt(r) : 0); return s; };
  const best = Array.from({ length: n + 1 }, () => Array(k + 1).fill(null));
  best[0][0] = { max: 0, prev: -1 };
  for (let b = 1; b <= k; b++) {
    for (let j = b; j <= n; j++) {
      for (let i = b - 1; i <= j - 1; i++) {
        if (!best[i][b - 1]) continue;
        const cand = Math.max(best[i][b - 1].max, span(i, j));
        if (!best[j][b] || cand < best[j][b].max - 1e-6) best[j][b] = { max: cand, prev: i };
      }
    }
  }
  if (!best[n][k]) return [0];
  const starts = [];
  for (let j = n, b = k; b > 0; b--) { starts.unshift(best[j][b].prev); j = best[j][b].prev; }
  return starts;
}

// Screen only. Boundaries that each fill a rank on their own form a stack
// (one under another going down, side by side going across); a stack whose
// frames share a width reads as one column of layers. Frames already close to
// the widest grow to it, their content re-centred; much narrower ones stay.
function evenStackedFrames(layers, boxes, dir, isDummy) {
  const cross = (b) => (dir === 'right' ? b.h : b.w);
  const frames = layers.map((l) => l.filter((id) => !isDummy(id))).filter((l) => l.length === 1).map((l) => boxes.get(l[0])).filter((b) => b?.isContainer);
  if (frames.length < 2) return;
  const want = Math.max(...frames.map(cross));
  for (const b of frames) {
    const extra = want - cross(b);
    if (extra <= 0.5 || cross(b) < want * 0.6) continue;
    if (dir === 'right') { b.h = want; for (const p of b.pos.values()) p.y += extra / 2; }
    else { b.w = want; for (const p of b.pos.values()) p.x += extra / 2; }
  }
}

// Authored intent: "side": "left" | "right" | "above" | "below" on a node or
// group, read against the container's flow. Along the flow (left / right when
// it runs across) the box gets a rank of its own before or after all others;
// across the flow it joins the rank of the box it talks to (its caller
// first; "near" decides when written) and goes to that end of it (orderSide).
function placeSide(children, ranks, sideOf, dir, lifted, nearOf) {
  const before = dir === 'right' ? 'left' : 'above', after = dir === 'right' ? 'right' : 'below';
  let changed = false;
  const max = Math.max(...ranks.values());
  for (const id of children) {
    const s = sideOf(id);
    if (!s || !ranks.has(id)) continue;
    if (s === before || s === after) { ranks.set(id, s === before ? -1 : max + 1); changed = true; continue; }
    if (nearOf(id)) continue;
    const partner = lifted.find((e) => e.to === id && ranks.has(e.from))?.from ?? lifted.find((e) => e.from === id && ranks.has(e.to))?.to;
    if (partner && ranks.get(partner) !== ranks.get(id)) { ranks.set(id, ranks.get(partner)); changed = true; }
  }
  if (changed) closeRanks(ranks);
}

function orderSide(layers, sideOf, dir) {
  const first = dir === 'right' ? 'above' : 'left', last = dir === 'right' ? 'below' : 'right';
  for (const layer of layers) {
    const head = layer.filter((id) => sideOf(id) === first), tail = layer.filter((id) => sideOf(id) === last);
    if (!head.length && !tail.length) continue;
    const mid = layer.filter((id) => !head.includes(id) && !tail.includes(id));
    layer.splice(0, layer.length, ...head, ...mid, ...tail);
  }
}
