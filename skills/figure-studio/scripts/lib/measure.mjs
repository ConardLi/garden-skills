// Sizes before positions: every label is measured with the style's width
// tables, then each node gets the smallest shape that holds its text.
import { textBlock, baselineOf, textWidth, normalizeText, upperCaseHeading } from './text.mjs';
import { fitShape, shapeOutline } from './shapes.mjs';
import { ICON_GLYPHS, BOX_GLYPHS } from './ir.mjs';
import { operatorStrokes } from './parts.mjs';
import { resolveBrandMark } from '../core/brand-marks.mjs';
import { roleClassOf, roleClassIcon } from '../core/roles.mjs';
import { maxOf } from './util.mjs';

const UNIFORM = new Set(['rect', 'pill', 'parallelogram', 'hexagon', 'doc', 'document', 'cylinder', 'encoder', 'decoder', 'stack']);

export function block(theme, role, str, opts = {}) {
  const t = theme.type[role];
  const text = t.upper ? upperCaseHeading(str) : str;
  const b = textBlock(text, { face: t.face, size: t.size, lineHeight: t.lineHeight }, opts);
  if (t.tracking) {
    for (const l of b.lines) l.width += t.tracking * t.size * Math.max(0, [...l.text].length - 1);
    b.width = Math.max(0, ...b.lines.map((l) => l.width));
  }
  b.role = role;
  return b;
}

export function measureNode(node, theme, flow) {
  const m = theme.m;
  const out = { id: node.id, kind: node.kind, state: node.state, focal: node.focal, glyph: node.glyph, x: 0, y: 0 };
  const iconName = node.glyph && ICON_GLYPHS.includes(node.glyph) ? node.glyph : null;
  const opLabel = node.kind === 'operator' ? normalizeText(node.label) : null;
  // The UML start dot: a small filled circle with no words.
  if (node.pseudo === 'initial') {
    const d = Math.round(m.node.minH * 0.42);
    Object.assign(out, { shape: 'circle', w: d, h: d, label: null, note: null, rawLabel: '', pseudo: 'initial', fit: { dx: 0, dy: 0 }, resizable: false });
    return out;
  }

  if (opLabel !== null && [...opLabel].length <= 3 && !iconName) {
    const strokes = operatorStrokes(opLabel, 0, 0, 1);
    const label = strokes || !opLabel ? null : block(theme, 'label', opLabel, { maxLines: 1 });
    const d = Math.max(m.node.minH * 0.74, label ? Math.max(label.width, label.height) + m.node.padY * 0.9 : 0);
    Object.assign(out, { shape: 'circle', w: d, h: d, label, note: null, operator: strokes ? opLabel : null, fit: { dx: 0, dy: 0 }, resizable: false });
    return out;
  }

  const label = block(theme, 'label', node.label, { maxWidth: iconName ? m.node.maxTextW * 0.8 : m.node.maxTextW * (node.schema >= 2 ? 1.25 : 1), maxLines: 3 });
  const noteText = node.tag && node.note ? `${node.note} · ${node.tag}` : (node.note || node.tag || null);
  const note = noteText ? block(theme, 'note', noteText, { maxWidth: Math.max(label.width, m.node.maxTextW * (node.schema >= 2 ? 1.25 : 1)), maxLines: 2 }) : null;
  const brandMark = node.brand ? resolveBrandMark(node.brand, theme.brands) : null;
  const brandSize = brandMark ? Math.round(theme.type.label.size * 1.65) : 0;
  const brandGap = brandMark ? m.node.padX * 0.55 : 0;
  // Styles that colour by meaning also mark it: a small line icon before the
  // label. A brand mark says more, so it wins.
  const roleIcon = theme.node.roleIcon && node.iconable && !brandMark && !iconName && !node.glyph ? roleClassIcon(roleClassOf(node)) : null;
  const roleIconSize = roleIcon ? theme.type.label.size * 1.12 : 0;
  const roleIconGap = roleIcon ? m.node.padX * 0.45 : 0;
  const tw = Math.max(label.width, note?.width ?? 0) + (brandMark && !iconName ? brandSize + brandGap : 0) + (roleIcon ? roleIconSize + roleIconGap : 0);
  const th = Math.max(brandSize, label.height + (note ? m.node.noteGap + note.height : 0));
  Object.assign(out, {
    label, note, tw, th,
    rawLabel: node.label, rawNote: node.note ?? null, tag: node.tag ?? null,
    role: node.role ?? null, brand: brandMark?.id ?? null, brandMark, brandSize, brandGap, roleIcon, roleIconSize, roleIconGap,
    assumed: node.assumed === true,
    ...(node.eventKind ? { eventKind: node.eventKind } : {}),
    ...(node.stateCategory ? { stateCategory: node.stateCategory } : {}),
    sources: node.sources ?? null, metrics: node.metrics ?? null, drilldown: node.drilldown ?? null,
    schemaVersion: node.schema ?? 1,
  });

  if (iconName) {
    const s = m.icon, gap = m.node.padY * 0.45;
    Object.assign(out, {
      shape: 'icon', icon: { name: iconName, s, dx: (Math.max(s, tw) - s) / 2, dy: 0 },
      w: Math.max(s, tw), h: s + gap + th, fit: { dx: 0, dy: (s + gap) / 2 }, anchorY: s / 2, resizable: false,
    });
    return out;
  }
  const shape = node.shapeOverride ?? (node.glyph && BOX_GLYPHS.includes(node.glyph) ? node.glyph : theme.shape[node.kind] ?? 'rect');
  const fit = fitShape(shape, tw, th, m, { flow });
  Object.assign(out, { shape, w: fit.w, h: fit.h, fit: { dx: fit.dx, dy: fit.dy }, resizable: UNIFORM.has(shape), flow });
  return out;
}

// Same-kind boxes in one container read as a set when they share a height, and
// a width when their widths are already close.
export function uniformize(nodes) {
  const set = nodes.filter((n) => n.resizable);
  if (set.length < 2) return;
  const maxH = Math.max(...set.map((n) => n.h)), minH = Math.min(...set.map((n) => n.h));
  if (maxH / minH <= 1.75) for (const n of set) n.h = maxH;
  const byShape = new Map();
  for (const n of set) { const key = n.shape === 'doc' || n.shape === 'pill' ? 'rect' : n.shape; (byShape.get(key) ?? byShape.set(key, []).get(key)).push(n); }
  for (const list of byShape.values()) {
    const sorted = [...list].sort((a, b) => a.w - b.w);
    // Greedy runs: boxes within 30% of the run's widest take that width.
    for (let i = sorted.length - 1; i >= 0;) {
      const wMax = sorted[i].w;
      let j = i;
      while (j >= 0 && wMax / sorted[j].w <= 1.3) { sorted[j].w = wMax; j--; }
      i = j;
    }
  }
}

// Fill in everything that depends on the final box: outline, text baselines,
// optional brand plate and compartment table rows.
export function finishNode(n, theme) {
  const m = theme.m;
  if (n.compartment) {
    return finishCompartmentNode(n, theme);
  }
  const lines = [];
  const brandShift = n.brandMark && n.shape !== 'icon' ? (n.brandSize + n.brandGap) / 2 : n.roleIcon && n.shape !== 'icon' ? (n.roleIconSize + n.roleIconGap) / 2 : 0;
  const cxv = n.x + n.w / 2 + n.fit.dx + brandShift, cyv = n.y + n.h / 2 + n.fit.dy;
  const total = (n.label?.height ?? 0) + (n.note ? m.node.noteGap + n.note.height : 0);
  let top = cyv - total / 2;
  const place = (b) => {
    const t = theme.type[b.role];
    b.cx = cxv; b.top = top; b.x = cxv - b.width / 2; b.align = 'center';
    b.lines.forEach((l, i) => { l.x = cxv - l.width / 2; l.y = top + baselineOf(b, t.face, i); });
    top += b.height;
    lines.push(b);
  };
  if (n.label) place(n.label);
  if (n.note) { top += m.node.noteGap; place(n.note); }
  const textW = Math.max(n.label?.width ?? 0, n.note?.width ?? 0);
  n.textBox = total ? { x: cxv - textW / 2, y: cyv - total / 2, w: textW, h: total } : null;
  if (n.brandMark && n.shape !== 'icon') {
    const bx = (n.textBox ? n.textBox.x : cxv) - n.brandGap - n.brandSize;
    const by = cyv - n.brandSize / 2;
    n.brandBox = { x: bx, y: by, s: n.brandSize };
  } else if (n.roleIcon && n.shape !== 'icon') {
    // Level with the first line of the label, left of the text.
    const s = n.roleIconSize, lt = theme.type.label;
    const firstLine = n.label ? n.label.top + Math.min(n.label.height, lt.size * lt.lineHeight) / 2 : cyv;
    n.roleIconBox = { x: (n.textBox ? n.textBox.x : cxv) - n.roleIconGap - s, y: firstLine - s / 2, s };
  }

  if (n.shape === 'icon') {
    const ix = n.x + n.icon.dx, iy = n.y + n.icon.dy, s = n.icon.s;
    n.icon.x = ix; n.icon.y = iy;
    n.outline = { main: [['M', ix, iy], ['L', ix + s, iy], ['L', ix + s, iy + s], ['L', ix, iy + s], ['Z']] };
    // lines attach clear of the caption, not on its letters
    const tp = m.labelPad * 0.9;
    n.extraRects = n.textBox ? [{ x: n.textBox.x - tp, y: n.textBox.y, w: n.textBox.w + 2 * tp, h: n.textBox.h }] : [];
    n.anchor = { x: null, y: iy + s / 2 };
  } else {
    const radius = n.kind === 'data' && n.shape === 'rect' ? theme.node.dataRadius * theme.k : undefined;
    n.outline = shapeOutline(n.shape, n.x, n.y, n.w, n.h, m, { flow: n.flow, radius });
    n.anchor = null;
  }
  delete n._polys; delete n._ext;
  return n;
}

// Measure an ERD physical table or UML class compartment box.
// sections: [{ id, rows: [{ keyBadge?, left, right?, note?, id? }] }]
export function measureCompartmentNode(spec, theme) {
  const m = theme.m;
  const padX = m.node.padX * 0.9;
  const padY = m.node.padY * 0.65;
  const rowH = Math.max(theme.type.note.size * 1.65, 16 * theme.k);
  const stereoBlock = spec.stereotype ? block(theme, 'note', spec.stereotype, { maxLines: 1, maxWidth: m.node.maxTextW * 2.2 }) : null;
  const titleBlock = block(theme, 'label', spec.label, { maxLines: 1, maxWidth: m.node.maxTextW * 2.4 });
  const subBlock = spec.note ? block(theme, 'note', spec.note, { maxLines: 1, maxWidth: m.node.maxTextW * 2.4 }) : null;

  const headerH = padY * 1.15
    + (stereoBlock ? stereoBlock.height + 2 * theme.k : 0)
    + titleBlock.height
    + (subBlock ? subBlock.height + 2 * theme.k : 0)
    + padY * 0.95;

  let maxKeyW = 0, maxLeftW = 0, maxRightW = 0, maxNoteW = 0;
  const builtSections = (spec.sections || []).map((sec) => {
    const builtRows = (sec.rows || []).map((r) => {
      const kb = r.keyBadge ? block(theme, 'edge', r.keyBadge, { maxLines: 1, maxWidth: m.node.maxTextW }) : null;
      const lb = block(theme, 'note', r.left || '', { maxLines: 1, maxWidth: m.node.maxTextW * 2.5 });
      const rb = r.right ? block(theme, 'edge', r.right, { maxLines: 1, maxWidth: m.node.maxTextW * 1.8 }) : null;
      // Column comments, where the figure shows them: a fourth column, up to two lines.
      const cb = spec.showNotes && r.note ? block(theme, 'edge', r.note, { maxLines: 2, maxWidth: m.node.maxTextW * 1.45 }) : null;
      if (kb) maxKeyW = Math.max(maxKeyW, kb.width + 6 * theme.k);
      maxLeftW = Math.max(maxLeftW, lb.width);
      if (rb) maxRightW = Math.max(maxRightW, rb.width);
      if (cb) maxNoteW = Math.max(maxNoteW, cb.width);
      return { id: r.id ?? r.left, keyBadge: r.keyBadge || null, kb, lb, rb, cb, rawLeft: r.left, rawRight: r.right || null, note: r.note || null };
    });
    return { id: sec.id, rows: builtRows };
  }).filter((s) => s.rows.length > 0);

  const colGap = 10 * theme.k;
  const rowContentW = (maxKeyW ? maxKeyW + colGap * 0.7 : 0) + maxLeftW + (maxRightW ? colGap + maxRightW : 0) + (maxNoteW ? colGap * 1.4 + maxNoteW : 0);
  const headerW = Math.max(titleBlock.width, stereoBlock?.width ?? 0, subBlock?.width ?? 0);
  const w = Math.max(m.node.minW * 1.6, Math.max(headerW, rowContentW) + 2 * padX);

  let yCursor = headerH;
  const rowY = {};
  for (const sec of builtSections) {
    yCursor += padY * 0.45;
    sec.topRel = yCursor - padY * 0.45;
    for (const r of sec.rows) {
      r.yRel = yCursor;
      r.h = r.cb ? Math.max(rowH, r.cb.height + 4 * theme.k) : rowH;
      if (r.id) rowY[r.id] = yCursor + rowH / 2;
      yCursor += rowH;
    }
    yCursor += padY * 0.45;
  }
  const h = Math.max(headerH + padY * 0.4, yCursor);

  return {
    id: spec.id,
    kind: spec.kind ?? 'store',
    role: spec.role ?? 'store',
    state: spec.state ?? null,
    focal: !!spec.focal,
    brand: spec.brand ?? null,
    sources: spec.sources ?? null,
    rawLabel: spec.label,
    rawNote: spec.note ?? null,
    shape: 'rect',
    x: 0,
    y: 0,
    w: Math.ceil(w),
    h: Math.ceil(h),
    label: titleBlock,
    note: subBlock,
    fit: { dx: 0, dy: 0 },
    resizable: false,
    compartment: {
      stereotype: spec.stereotype || null,
      stereoBlock,
      titleBlock,
      subBlock,
      headerH,
      padX,
      padY,
      maxKeyW,
      colGap,
      noteW: maxNoteW,
      sections: builtSections,
      rowY,
    },
  };
}

function finishCompartmentNode(n, theme) {
  const m = theme.m;
  const comp = n.compartment;
  const cxv = n.x + n.w / 2;
  let top = n.y + comp.padY * 1.1;
  const placeCenter = (b) => {
    if (!b) return;
    const t = theme.type[b.role];
    b.cx = cxv; b.top = top; b.x = cxv - b.width / 2; b.align = 'center';
    b.lines.forEach((l, i) => { l.x = cxv - l.width / 2; l.y = top + baselineOf(b, t.face, i); });
    top += b.height + 2 * theme.k;
  };
  placeCenter(comp.stereoBlock);
  placeCenter(comp.titleBlock);
  placeCenter(comp.subBlock);

  for (const sec of comp.sections) {
    sec.ruleY = n.y + sec.topRel;
    for (const r of sec.rows) {
      const ry = n.y + r.yRel;
      let lx = n.x + comp.padX;
      if (comp.maxKeyW > 0) {
        if (r.kb) {
          const kf = theme.type[r.kb.role].face;
          const kt = ry + (r.h - r.kb.height) / 2;
          r.kb.x = lx; r.kb.top = kt; r.kb.align = 'left';
          r.kb.lines.forEach((l, i) => { l.x = lx; l.y = kt + baselineOf(r.kb, kf, i); });
        }
        lx += comp.maxKeyW + comp.colGap * 0.7;
      }
      const lf = theme.type[r.lb.role].face;
      const lt = ry + (r.h - r.lb.height) / 2;
      r.lb.x = lx; r.lb.top = lt; r.lb.align = 'left';
      r.lb.lines.forEach((l, i) => { l.x = lx; l.y = lt + baselineOf(r.lb, lf, i); });
      // With a comment column the type column ends where the comments begin.
      const typeRight = n.x + n.w - comp.padX - (comp.noteW ? comp.noteW + comp.colGap * 1.4 : 0);
      if (r.rb) {
        const rf = theme.type[r.rb.role].face;
        const rt = ry + (r.h - r.rb.height) / 2;
        const rx = typeRight - r.rb.width;
        r.rb.x = rx; r.rb.top = rt; r.rb.align = 'right';
        r.rb.lines.forEach((l, i) => { l.x = typeRight - l.width; l.y = rt + baselineOf(r.rb, rf, i); });
      }
      if (r.cb) {
        const cf = theme.type[r.cb.role].face;
        const ct = ry + (r.h - r.cb.height) / 2;
        const cx0 = n.x + n.w - comp.padX - comp.noteW;
        r.cb.x = cx0; r.cb.top = ct; r.cb.align = 'left';
        r.cb.lines.forEach((l, i) => { l.x = cx0; l.y = ct + baselineOf(r.cb, cf, i); });
      }
    }
  }
  n.textBox = { x: n.x + comp.padX, y: n.y + comp.padY, w: n.w - 2 * comp.padX, h: n.h - 2 * comp.padY };
  n.outline = shapeOutline('rect', n.x, n.y, n.w, n.h, m, { radius: m.node.radius });
  n.anchor = null;
  delete n._polys; delete n._ext;
  return n;
}

export const edgeLabelBlock = (theme, text) => block(theme, 'edge', text, { maxWidth: theme.m.node.maxTextW * 0.9, maxLines: 2 });
export const groupTitleBlock = (theme, text, maxWidth) => block(theme, 'group', text, { maxWidth, maxLines: 2 });
export { textWidth };
