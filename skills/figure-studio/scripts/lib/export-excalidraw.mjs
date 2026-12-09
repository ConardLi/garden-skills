// Excalidraw export: arrows are bound to the boxes they join, labels are bound
// text inside their containers, top-level groups are frames. Excalidraw draws
// by hand itself, so roughness and fill style are mapped, not copied.
import { nodeColors, calloutColor } from './style.mjs';
import { mix } from './color.mjs';
import { hash32, round, flattenPath } from './util.mjs';
import { stripMathToPlain } from '../core/math.mjs';
import { legendParts } from './legend.mjs';

export function exportExcalidraw(p) {
  const scene = p.result.scene, theme = p.result.theme, fig = p.fig, medium = p.medium;
  const col = theme.colors;
  const k = medium.unit === 'pt' ? 96 / 72 : 1;
  const r = (v) => round(v * k, 2);
  const hand = theme.pen.tool !== 'clean';
  const report = { elements: 0, arrows: 0, boundEnds: 0, unboundEnds: 0, boundTexts: 0, frames: 0, simplified: [] };
  const elements = [];
  const byId = new Map();
  const idOf = (id) => `fs-${String(id).replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const fontFamily = theme.type.label.cls === 'hand' ? 5 : theme.type.label.cls === 'mono' ? 3 : 2;
  const base = (id, type, x, y, w, h, extra = {}) => {
    const el = {
      id, type, x: r(x), y: r(y), width: r(w), height: r(h), angle: 0, strokeColor: col.ink, backgroundColor: 'transparent', fillStyle: 'solid',
      strokeWidth: Math.max(1, Math.round(theme.pen.width * k)), strokeStyle: 'solid', roughness: hand ? 1 : 0, opacity: 100, groupIds: [], frameId: null, roundness: null,
      seed: hash32(id) % 2147483647, version: 1, versionNonce: hash32(`${id}:n`) % 2147483647, isDeleted: false, boundElements: [], updated: 1, link: null, locked: false, ...extra,
    };
    elements.push(el); byId.set(id, el); report.elements++;
    return el;
  };
  const textEl = (id, b, x, y, w, h, color, extra = {}) => {
    const t = theme.type[b.role];
    const text = b.lines.map((l) => stripMathToPlain(l.text)).join('\n');
    return base(id, 'text', x, y, w, h, { strokeColor: color, text, originalText: text, fontSize: r(t.size), fontFamily: t.cls === 'hand' ? 5 : t.cls === 'mono' ? 3 : 2, textAlign: 'center', verticalAlign: 'middle', containerId: null, autoResize: true, lineHeight: t.lineHeight, roughness: 0, ...extra });
  };
  const parentOf = (id) => (fig.nodeById?.get(id) ?? fig.groupById?.get(id))?.parent ?? null;
  const topFrame = (id) => { let top = null; for (let g = parentOf(id); g; g = parentOf(g)) top = g; return top; };

  for (const g of [...scene.groups].sort((a, b) => a.depth - b.depth)) {
    const gc = col.groups[g.index % col.groups.length];
    if (g.depth === 1) { base(idOf(g.id), 'frame', g.x, g.y, g.w, g.h, { name: g.label || null, strokeColor: gc.stroke, roughness: 0 }); report.frames++; }
    else {
      // Excalidraw frames do not nest: inner groups become dashed rectangles inside the frame
      base(idOf(g.id), 'rectangle', g.x, g.y, g.w, g.h, { strokeColor: gc.stroke, strokeStyle: 'dashed', frameId: idOf(topFrame(g.id)), roundness: { type: 3 } });
      if (g.title) textEl(idOf(`${g.id}-title`), g.title, g.titleRect.x, g.titleRect.y, g.titleRect.w, g.titleRect.h, gc.text, { textAlign: 'left', frameId: idOf(topFrame(g.id)) });
    }
  }

  for (const l of scene.lifelines || []) {
    const c = nodeColors(theme, { kind: l.kind || 'module', state: null, focal: false });
    const hdr = l.header;
    const fill = !c.fill || theme.fill.mode === 'none' ? 'transparent' : c.fill;
    const el = base(idOf(l.id), 'rectangle', hdr.x, hdr.y, hdr.w, hdr.h, { strokeColor: c.stroke, backgroundColor: fill, roundness: { type: 3 } });
    if (l.labelBlock) {
      const t = textEl(idOf(`${l.id}-text`), l.labelBlock, hdr.x, hdr.y, hdr.w, hdr.h, c.text, { containerId: el.id });
      el.boundElements.push({ type: 'text', id: t.id });
      report.boundTexts++;
    }
    base(idOf(`${l.id}-stem`), 'line', l.x, l.y0, 1, Math.max(1, l.y1 - l.y0), { strokeColor: col.muted, strokeStyle: 'dashed', points: [[0, 0], [0, r(l.y1 - l.y0)]], startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, lastCommittedPoint: null });
  }

  for (const s of scene.spanBars || []) {
    const c = nodeColors(theme, { kind: s.kind || 'module', state: s.error ? 'error' : null, focal: !!s.critical });
    const fill = !c.fill || theme.fill.mode === 'none' ? 'transparent' : c.fill;
    const el = base(idOf(s.id), 'rectangle', s.x, s.y, Math.max(8, s.w), s.h, { strokeColor: c.stroke, backgroundColor: fill, roundness: { type: 3 } });
    const t = textEl(idOf(`${s.id}-text`), { role: 'note', lines: [{ text: `${s.name || s.id} (${s.duration}${s.unit || 'ms'})` }] }, s.x, s.y, Math.max(8, s.w), s.h, col.ink, { containerId: el.id });
    el.boundElements.push({ type: 'text', id: t.id });
    report.boundTexts++;
  }

  const SHAPE = { diamond: 'diamond', ellipse: 'ellipse', circle: 'ellipse' };
  for (const n of scene.nodes) {
    const c = nodeColors(theme, n);
    const frameId = topFrame(n.id) ? idOf(topFrame(n.id)) : null;
    const type = SHAPE[n.shape] ?? 'rectangle';
    if (!SHAPE[n.shape] && !['rect', 'pill'].includes(n.shape)) report.simplified.push({ node: n.id, shape: n.shape, as: 'rectangle' });
    const fill = !c.fill || theme.fill.mode === 'none' ? 'transparent' : ['highlight', 'wash'].includes(theme.fill.mode) ? mix(c.fill, col.paper, 0.4) : c.fill;
    const box = n.shape === 'icon' ? { x: n.icon.x, y: n.icon.y, w: n.icon.s, h: n.icon.s } : n;
    const el = base(idOf(n.id), type, box.x, box.y, box.w, box.h, {
      strokeColor: c.stroke, backgroundColor: fill, fillStyle: ['hachure', 'cross-hatch'].includes(theme.fill.mode) ? theme.fill.mode : 'solid',
      strokeStyle: n.kind === 'external' ? 'dashed' : 'solid', strokeWidth: Math.max(1, Math.round(theme.pen.width * (n.focal ? 1.6 : 1) * k)),
      roundness: type === 'rectangle' && (n.shape === 'pill' || theme.m.node.radius > 1) ? { type: 3 } : type === 'rectangle' ? null : { type: 2 }, frameId,
    });
    if (n.compartment) {
      const comp = n.compartment;
      const lines = [
        ...(comp.stereotype ? [comp.stereotype] : []),
        ...comp.titleBlock.lines.map((l) => l.text),
        '────────',
        ...comp.sections.flatMap((sec) => sec.rows.map((rw) => `${rw.keyBadge ? `[${rw.keyBadge}] ` : ''}${rw.rawLeft}${rw.rawRight ? ` : ${rw.rawRight}` : ''}${rw.cb && rw.note ? ` — ${rw.note}` : ''}`)),
      ];
      const t = textEl(idOf(`${n.id}-text`), { role: 'note', lines: lines.map((text) => ({ text })) }, n.x + comp.padX, n.y + comp.padY, n.w - 2 * comp.padX, n.h - 2 * comp.padY, col.ink, { containerId: el.id, frameId, textAlign: 'left', verticalAlign: 'top' });
      el.boundElements.push({ type: 'text', id: t.id });
      report.boundTexts++;
      continue;
    }
    if (n.shape === 'cylinder' && n.outline.extras?.[0]) {
      // the rim, so a store still reads as a store
      const pts = flattenPath(n.outline.extras[0], 4)[0];
      base(idOf(`${n.id}-rim`), 'line', pts[0][0], pts[0][1], n.w, 1, { strokeColor: c.stroke, points: pts.map((q) => [r(q[0] - pts[0][0]), r(q[1] - pts[0][1])]), groupIds: [idOf(`${n.id}-g`)], frameId, roundness: { type: 2 }, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, lastCommittedPoint: null });
      el.groupIds = [idOf(`${n.id}-g`)];
    }
    const label = n.label ?? null;
    if (label && n.shape !== 'icon') {
      const lines = [...label.lines.map((l) => l.text), ...(n.note ? n.note.lines.map((l) => l.text) : [])];
      const t = textEl(idOf(`${n.id}-text`), { role: 'label', lines: lines.map((text) => ({ text })) }, n.textBox.x, n.textBox.y, n.textBox.w, n.textBox.h, c.text, { containerId: el.id, frameId, groupIds: el.groupIds });
      el.boundElements.push({ type: 'text', id: t.id });
      report.boundTexts++;
    } else if (label) textEl(idOf(`${n.id}-text`), label, n.textBox.x, n.textBox.y, n.textBox.w, n.textBox.h, c.text, { frameId });
    else if (n.operator) { const t = textEl(idOf(`${n.id}-text`), { role: 'label', lines: [{ text: n.operator }] }, n.x, n.y, n.w, n.h, c.text, { containerId: el.id, frameId }); el.boundElements.push({ type: 'text', id: t.id }); report.boundTexts++; }
  }

  for (const e of scene.edges) {
    report.arrows++;
    const pts = e.geometry === 'arc' ? e.points.filter((_, i, arr) => i % 8 === 0 || i === arr.length - 1) : e.geometry === 'orthogonal' || e.points.length <= 2 ? e.points : flattenPath(e.path, theme.m.gap * 0.5)[0];
    const S = pts[0];
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const a = byId.get(idOf(e.from)), b = byId.get(idOf(e.to));
    const fixed = (el, pt) => [round((pt[0] * k - el.x) / el.width, 4), round((pt[1] * k - el.y) / el.height, 4)];
    const elbow = e.geometry === 'orthogonal' && pts.length > 2;
    const bind = (el, pt) => (el ? { elementId: el.id, focus: 0, gap: 1, ...(elbow ? { fixedPoint: fixed(el, pt) } : {}) } : null);
    const exHead = (mk) => {
      if (!mk || mk === 'none') return null;
      if (mk === 'hollow-triangle') return 'triangle_outline';
      if (mk === 'filled-diamond') return 'diamond';
      if (mk === 'hollow-diamond') return 'diamond_outline';
      if (mk === 'one') return 'bar';
      if (mk === 'one-or-many') return 'crowfoot_one_or_many';
      if (mk === 'zero-or-many') return 'crowfoot_many';
      if (mk === 'open') return 'arrow';
      return 'triangle';
    };
    const dash = e.dashOverride ?? theme.edge.dash?.[e.kind];
    const arrow = base(idOf(`edge-${e.id}`), 'arrow', S[0], S[1], Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), {
      strokeColor: e.channelColor ?? col.line, strokeWidth: Math.max(1, Math.round(theme.edge.width * k)), strokeStyle: dash ? (dash[0] < dash[1] * 0.6 ? 'dotted' : 'dashed') : 'solid',
      points: pts.map((q) => [r(q[0] - S[0]), r(q[1] - S[1])]), lastCommittedPoint: null, startBinding: bind(a, S), endBinding: bind(b, pts[pts.length - 1]),
      startArrowhead: exHead(e.startMarker), endArrowhead: e.endMarker ? exHead(e.endMarker) : (e.kind === 'contains' || theme.edge.head === 'none' ? null : theme.edge.head === 'open' ? 'arrow' : 'triangle'),
      elbowed: elbow, roundness: !elbow && (e.geometry === 'curved' || e.geometry === 'arc') ? { type: 2 } : null,
    });
    for (const end of [a, b]) { if (end) { end.boundElements.push({ type: 'arrow', id: arrow.id }); report.boundEnds++; } else report.unboundEnds++; }
    if (e.labelBox) {
      const rect = e.labelBox.rect;
      const t = textEl(idOf(`edge-${e.id}-label`), e.labelBox.block, rect.x, rect.y, rect.w, rect.h, col.ink, { containerId: arrow.id });
      arrow.boundElements.push({ type: 'text', id: t.id });
      report.boundTexts++;
    }
  }
  for (const nt of scene.notes) {
    const accent = calloutColor(theme);
    const t = textEl(idOf(nt.id), nt.block, nt.rect.x, nt.rect.y, nt.rect.w, nt.rect.h, accent);
    if (nt.leader) {
      const [s, q] = nt.leader, target = byId.get(idOf(nt.at));
      const line = base(idOf(`${nt.id}-leader`), 'arrow', s[0], s[1], Math.abs(q[0] - s[0]), Math.abs(q[1] - s[1]), { strokeColor: accent, strokeWidth: 1, points: [[0, 0], [r(q[0] - s[0]), r(q[1] - s[1])]], lastCommittedPoint: null, startBinding: null, endBinding: target ? { elementId: target.id, focus: 0, gap: 1 } : null, startArrowhead: null, endArrowhead: 'dot', elbowed: false });
      if (target) target.boundElements.push({ type: 'arrow', id: line.id });
    }
    void t;
  }
  for (const t of scene.texts) textEl(idOf(`text-${t.id}`), t.block, t.rect.x, t.rect.y, t.rect.w, t.rect.h, t.color === 'muted' ? col.muted : col.ink, { textAlign: t.block.align === 'center' ? 'center' : t.block.align === 'right' ? 'right' : 'left' });

  // The legend and key facts: plain shapes, arrows and text, in the SVG's places.
  const lg = legendParts(scene.legend, theme);
  if (lg) {
    for (const sh of lg.shapes) base(idOf(sh.id), sh.shape === 'diamond' ? 'diamond' : sh.shape === 'ellipse' ? 'ellipse' : 'rectangle', sh.x, sh.y, sh.w, sh.h, {
      strokeColor: sh.stroke ?? 'transparent', backgroundColor: sh.fill ?? 'transparent', strokeStyle: sh.dash ? 'dashed' : 'solid', roundness: sh.shape === 'rect' && sh.radius > 0.5 ? { type: 3 } : null });
    for (const ln of lg.lines) base(idOf(ln.id), 'arrow', ln.x0, ln.y0, ln.x1 - ln.x0, 0, {
      strokeColor: ln.color, strokeWidth: Math.max(1, Math.round(ln.width * k)), strokeStyle: ln.dash ? (ln.dash[0] <= ln.dash[1] * 0.6 ? 'dotted' : 'dashed') : 'solid',
      points: [[0, 0], [r(ln.x1 - ln.x0), 0]], lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: ln.head === 'none' ? null : ln.head === 'open' ? 'arrow' : 'triangle', elbowed: false });
    for (const t of lg.texts) textEl(idOf(t.id), t.block, t.rect.x, t.rect.y, t.rect.w, t.rect.h, t.color, { textAlign: 'left' });
  }

  report.bindingRate = report.boundEnds + report.unboundEnds ? report.boundEnds / (report.boundEnds + report.unboundEnds) : 1;
  if (report.simplified.length) report.note = 'Excalidraw binds arrows only to rectangles, diamonds and ellipses, so other shapes are exported as rectangles.';
  void fontFamily;
  return { json: { type: 'excalidraw', version: 2, source: 'https://github.com/ConardLi/garden-skills', elements, appState: { gridSize: null, viewBackgroundColor: col.paper }, files: {} }, report };
}
