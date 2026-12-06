// draw.io export: every edge names its source and target and carries its
// waypoints, groups are real containers, text stays text. Opens in
// app.diagrams.net and the desktop app.
import { nodeColors, noteColor, calloutColor } from './style.mjs';
import { mix } from './color.mjs';
import { esc, round, pathToD } from './util.mjs';
import { ICONS } from './parts.mjs';
import { stripMathToPlain } from '../core/math.mjs';
import { legendParts } from './legend.mjs';

export function exportDrawio(p) {
  const scene = p.result.scene, theme = p.result.theme, fig = p.fig, medium = p.medium;
  const col = theme.colors;
  const k = medium.unit === 'pt' ? 100 / 72 : 1; // draw.io pages are 100 units per inch
  const r = (v) => round(v * k, 2);
  const hand = theme.pen.tool !== 'clean';
  const report = { cells: 0, edges: 0, boundEnds: 0, unboundEnds: 0, containers: 0 };
  const cells = [];
  const idOf = (id) => `fs-${String(id).replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const style = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([key, v]) => (v === true ? key : `${key}=${v}`)).join(';') + ';';
  const font = (t, color) => ({ fontFamily: t.latinName, fontSize: round(t.size * k, 1), fontColor: color, fontStyle: (t.weight >= 600 ? 1 : 0) + (t.italic ? 2 : 0) || undefined });
  const sketch = hand ? { sketch: 1, curveFitting: 1, jiggle: 2 } : {};
  const html = (b) => (b ? b.lines.map((l) => esc(stripMathToPlain(l.text))).join('<br>') : '');

  // Position of a box relative to its innermost containing group.
  const parentOf = (id) => (fig.nodeById?.get(id) ?? fig.groupById?.get(id))?.parent ?? null;
  const frame = (gid) => scene.groups.find((g) => g.id === gid);
  const rel = (x, y, parent) => { const f = parent ? frame(parent) : null; return { x: r(x - (f?.x ?? 0)), y: r(y - (f?.y ?? 0)) }; };
  const cell = (attrs, geom) => { report.cells++; cells.push(`<mxCell ${Object.entries(attrs).map(([a, v]) => `${a}="${esc(v)}"`).join(' ')}>${geom}</mxCell>`); };
  const geomXml = (x, y, w, h) => `<mxGeometry x="${x}" y="${y}" width="${r(w)}" height="${r(h)}" as="geometry"/>`;

  for (const g of [...scene.groups].sort((a, b) => a.depth - b.depth)) {
    const gc = col.groups[g.index % col.groups.length];
    const par = parentOf(g.id);
    const pos = rel(g.x, g.y, par);
    report.containers++;
    cell({
      id: idOf(g.id), value: g.title ? html(g.title) : '', vertex: 1, parent: par ? idOf(par) : '1',
      style: style({
        rounded: theme.m.group.radius > 0.5 ? 1 : 0, arcSize: round((theme.m.group.radius * k) * 2, 1), absoluteArcSize: 1, html: 1, whiteSpace: 'wrap', container: 1, collapsible: 0, recursiveResize: 0,
        fillColor: theme.group.fill === 'tint' && gc.fill ? gc.fill : 'none', strokeColor: theme.group.stroke === 'none' ? 'none' : gc.stroke, strokeWidth: round(theme.group.width * k, 2),
        dashed: theme.group.stroke === 'dashed' ? 1 : 0, dashPattern: theme.group.stroke === 'dashed' && theme.group.dash ? theme.group.dash.map((v) => round(v / theme.group.width, 1)).join(' ') : undefined,
        verticalAlign: g.titleSide === 'left' ? 'middle' : 'top', align: g.titleSide === 'center' ? 'center' : 'left', spacingLeft: round(theme.m.group.pad * k, 1), spacingTop: round(theme.m.group.pad * 0.5 * k, 1),
        ...font(theme.type.group, gc.text), ...sketch,
      }),
    }, geomXml(pos.x, pos.y, g.w, g.h));
  }

  for (const l of scene.lifelines || []) {
    const c = nodeColors(theme, { kind: l.kind || 'module', state: null, focal: false });
    const fill = !c.fill || theme.fill.mode === 'none' ? col.paper : c.fill;
    const hdr = l.header;
    const noteHtml = l.noteBlock ? `<br><font style="font-size:${round(theme.type.note.size * k, 1)}px" color="${noteColor(theme, c)}">${html(l.noteBlock)}</font>` : '';
    cell({
      id: idOf(l.id), value: html(l.labelBlock) + noteHtml, vertex: 1, parent: '1',
      style: style({ shape: 'umlLifeline', perimeter: 'lifelinePerimeter', whiteSpace: 'wrap', html: 1, container: 1, collapsible: 0, recursiveResize: 0, outlineConnect: 0, size: r(hdr.h), fillColor: fill, strokeColor: c.stroke, strokeWidth: round(theme.pen.width * k, 2), ...font(theme.type.label, c.text), ...sketch }),
    }, geomXml(r(hdr.x), r(hdr.y), hdr.w, l.y1 - hdr.y));
  }

  for (const s of scene.spanBars || []) {
    const c = nodeColors(theme, { kind: s.kind || 'module', state: s.error ? 'error' : null, focal: !!s.critical });
    const fill = !c.fill || theme.fill.mode === 'none' ? col.paper : c.fill;
    cell({
      id: idOf(s.id), value: esc(`${s.name || s.id} (${s.duration}${s.unit || 'ms'})`), vertex: 1, parent: '1',
      style: style({ rounded: 1, whiteSpace: 'wrap', html: 1, fillColor: fill, strokeColor: c.stroke, strokeWidth: round(theme.pen.width * k, 2), ...font(theme.type.note, col.ink), ...sketch }),
    }, geomXml(r(s.x), r(s.y), Math.max(8, s.w), s.h));
  }

  for (const n of scene.nodes) {
    const c = nodeColors(theme, n);
    const par = parentOf(n.id);
    const pos = rel(n.x, n.y, par);
    const fill = !c.fill || theme.fill.mode === 'none' ? col.paper : theme.fill.mode === 'pattern' ? col.paper : c.fill;
    const base = {
      html: 1, whiteSpace: 'wrap', fillColor: fill, strokeColor: c.stroke, strokeWidth: round(theme.pen.width * (n.focal ? theme.node.focalWidth ?? 1.6 : 1) * k, 2),
      dashed: n.kind === 'external' ? 1 : 0, ...font(theme.type.label, c.text), ...sketch,
      fillStyle: hand && ['hachure', 'cross-hatch'].includes(theme.fill.mode) ? theme.fill.mode : theme.fill.mode === 'pattern' && ['diag', 'anti'].includes(c.pattern) ? 'hatch' : undefined,
    };
    if (n.compartment) {
      const comp = n.compartment;
      const rowsHtml = comp.sections.map((sec) =>
        sec.rows.map((row) => `${row.keyBadge ? `<b>[${esc(row.keyBadge)}]</b> ` : ''}${esc(stripMathToPlain(row.rawLeft))}${row.rawRight ? ` <font color="${col.muted}">${esc(stripMathToPlain(row.rawRight))}</font>` : ''}${row.cb && row.note ? ` <i><font color="${col.muted}">${esc(stripMathToPlain(row.note))}</font></i>` : ''}`).join('<br>'),
      ).join('<hr size="1"/>');
      const hdrTitle = `${comp.stereotype ? `<i>${esc(comp.stereotype)}</i><br>` : ''}<b>${html(comp.titleBlock)}</b>`;
      cell({
        id: idOf(n.id), value: `${hdrTitle}<hr size="1"/><div style="text-align:left;padding:2px 4px">${rowsHtml}</div>`, vertex: 1, parent: par ? idOf(par) : '1',
        style: style({ verticalAlign: 'top', align: 'center', overflow: 'fill', rounded: 1, arcSize: 6, ...base }),
      }, geomXml(pos.x, pos.y, n.w, n.h));
      continue;
    }
    const noteHtml = n.note ? `<br><font style="font-size:${round(theme.type.note.size * k, 1)}px" color="${noteColor(theme, c)}">${html(n.note)}</font>` : '';
    let value = html(n.label) + noteHtml, shape;
    const radius = n.kind === 'data' ? theme.node.dataRadius * theme.k : theme.m.node.radius;
    switch (n.shape) {
      case 'rect': shape = { rounded: radius > 0.5 ? 1 : 0, arcSize: round(radius * k * 2, 1), absoluteArcSize: 1 }; break;
      case 'pill': shape = { rounded: 1, arcSize: 50 }; break;
      case 'ellipse': case 'circle': shape = { ellipse: true }; if (n.operator) value = esc(n.operator); break;
      case 'diamond': shape = { rhombus: true }; break;
      case 'cylinder': shape = { shape: 'cylinder3', boundedLbl: 1, backgroundOutline: 1, size: round(Math.min(n.h * 0.16, theme.m.node.minH * 0.24) * k, 1) }; break;
      case 'parallelogram': shape = { shape: 'parallelogram', perimeter: 'parallelogramPerimeter', fixedSize: 1, size: round(Math.min(n.h * 0.3, n.w * 0.2) * k, 1) }; break;
      case 'hexagon': shape = { shape: 'hexagon', perimeter: 'hexagonPerimeter2', fixedSize: 1, size: round(Math.min(n.h * 0.34, n.w * 0.22) * k, 1) }; break;
      case 'doc': shape = { shape: 'note', size: round(Math.min(n.h * 0.32, n.w * 0.2) * k, 1), backgroundOutline: 1 }; break;
      case 'document': shape = { shape: 'document', boundedLbl: 1, size: 0.22 }; break;
      case 'encoder': case 'decoder': shape = { shape: 'trapezoid', perimeter: 'trapezoidPerimeter', fixedSize: 1, size: round((n.flow === 'right' ? n.h * 0.2 : n.w * 0.14) * k, 1), direction: n.flow === 'right' ? (n.shape === 'encoder' ? 'south' : 'north') : n.shape === 'encoder' ? 'west' : 'east', horizontal: n.flow === 'right' ? 0 : undefined }; break;
      case 'stack': shape = { shape: 'mxgraph.basic.layered_rect', dx: round(theme.m.node.padY * 0.84 * k, 1), outlineConnect: 0 }; break;
      case 'icon': {
        // the drawing travels as an embedded SVG image; the caption stays live text underneath
        const s = n.icon.s;
        const slot = (name) => ({ fill: c.fill ?? col.paper, fill2: mix(c.fill ?? col.paper, col.paper, 0.5), fill3: mix(c.fill ?? col.paper, c.stroke, 0.24), paper: col.paper, ink: c.stroke }[name] ?? col.paper);
        const body = ICONS[n.icon.name](0, 0, s).map((part) => `<path d="${pathToD(part.d)}" fill="${part.fill && part.fill !== 'none' ? slot(part.fill) : 'none'}" stroke="${part.stroke ? c.stroke : 'none'}" stroke-width="${round(theme.pen.width * (part.thin ? 0.6 : 0.85), 2)}" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
        const pad = theme.pen.width;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${s + 2 * pad} ${s + 2 * pad}">${body}</svg>`;
        cell({ id: idOf(n.id), value, vertex: 1, parent: par ? idOf(par) : '1', style: style({ shape: 'image', html: 1, verticalLabelPosition: 'bottom', verticalAlign: 'top', labelPosition: 'center', align: 'center', imageAspect: 1, aspect: 'fixed', image: `data:image/svg+xml,${encodeURIComponent(svg).replace(/;/g, '%3B')}`, ...font(theme.type.label, c.text) }) },
          geomXml(r(n.icon.x - (par ? frame(par).x : 0)), r(n.icon.y - (par ? frame(par).y : 0)), s, s));
        continue;
      }
      default: shape = {};
    }
    cell({ id: idOf(n.id), value, vertex: 1, parent: par ? idOf(par) : '1', style: style({ ...shape, ...base }) }, geomXml(pos.x, pos.y, n.w, n.h));
  }

  const boxOf = (id) => scene.nodes.find((n) => n.id === id)
    ?? scene.groups.find((g) => g.id === id)
    ?? (scene.lifelines || []).map((l) => ({ id: l.id, x: l.header.x, y: l.header.y, w: l.header.w, h: l.y1 - l.header.y })).find((l) => l.id === id)
    ?? (scene.spanBars || []).find((s) => s.id === id);
  const drawioArrow = (mk) => {
    if (!mk || mk === 'none') return { arrow: 'none', fill: 0 };
    if (mk === 'hollow-triangle') return { arrow: 'block', fill: 0 };
    if (mk === 'filled-diamond') return { arrow: 'diamondThin', fill: 1 };
    if (mk === 'hollow-diamond') return { arrow: 'diamondThin', fill: 0 };
    if (mk === 'one') return { arrow: 'ERone', fill: 0 };
    if (mk === 'zero-or-one') return { arrow: 'ERzeroToOne', fill: 0 };
    if (mk === 'one-or-many') return { arrow: 'ERoneToMany', fill: 0 };
    if (mk === 'zero-or-many') return { arrow: 'ERzeroToMany', fill: 0 };
    if (mk === 'open') return { arrow: 'open', fill: 0 };
    return { arrow: 'block', fill: 1 };
  };
  for (const e of scene.edges) {
    report.edges++;
    const a = boxOf(e.from), b = boxOf(e.to);
    const boxFor = (n) => (!n ? { x: 0, y: 0, w: 1, h: 1 } : n.shape === 'icon' ? { x: n.icon.x, y: n.icon.y, w: n.icon.s, h: n.icon.s } : n);
    const frac = (n, pt) => { const bx = boxFor(n); return [round(Math.min(1, Math.max(0, (pt[0] - bx.x) / Math.max(1, bx.w))), 4), round(Math.min(1, Math.max(0, (pt[1] - bx.y) / Math.max(1, bx.h))), 4)]; };
    const S = e.points[0], E = e.points[e.points.length - 1];
    const [ex, ey] = frac(a, S), [nx, ny] = frac(b, E);
    for (const end of [a, b]) end ? report.boundEnds++ : report.unboundEnds++;
    const way = e.geometry === 'arc' ? e.points.filter((_, i) => i % 10 === 5) : e.points.slice(1, -1);
    const dash = e.dashOverride ?? theme.edge.dash?.[e.kind];
    const stMk = e.startMarker ? drawioArrow(e.startMarker) : null;
    const endMk = e.endMarker ? drawioArrow(e.endMarker) : drawioArrow(e.kind === 'contains' || theme.edge.head === 'none' ? 'none' : theme.edge.head === 'open' ? 'open' : 'triangle');
    const st = style({
      edgeStyle: e.geometry === 'orthogonal' ? 'orthogonalEdgeStyle' : undefined, curved: e.geometry === 'curved' || e.geometry === 'arc' ? 1 : undefined, rounded: theme.edge.radius > 0.5 ? 1 : 0, html: 1,
      exitX: ex, exitY: ey, exitDx: 0, exitDy: 0, entryX: nx, entryY: ny, entryDx: 0, entryDy: 0,
      startArrow: stMk?.arrow, startFill: stMk ? stMk.fill : undefined,
      endArrow: endMk.arrow, endFill: endMk.fill, endSize: round(theme.m.arrow.len * k * 0.75, 1),
      strokeColor: e.channelColor ?? col.line, strokeWidth: round(theme.edge.width * k, 2), dashed: dash ? 1 : 0, dashPattern: dash ? dash.map((v) => round(v / theme.edge.width, 1)).join(' ') : undefined,
      labelBackgroundColor: e.labelBox?.kind === 'on' ? col.paper : 'none', ...font(theme.type.edge, col.ink), ...sketch,
    });
    const points = way.length ? `<Array as="points">${way.map((q) => `<mxPoint x="${r(q[0])}" y="${r(q[1])}"/>`).join('')}</Array>` : '';
    cell({ id: idOf(`edge-${e.id}`), value: e.labelBox ? html(e.labelBox.block) : '', edge: 1, parent: '1', source: idOf(e.from), target: idOf(e.to), style: st }, `<mxGeometry relative="1" as="geometry">${points}</mxGeometry>`);
  }

  for (const nt of scene.notes) {
    const accent = calloutColor(theme);
    cell({ id: idOf(nt.id), value: html(nt.block), vertex: 1, parent: '1', style: style({ text: true, html: 1, align: 'center', verticalAlign: 'middle', strokeColor: nt.kind === 'tag' ? accent : 'none', fillColor: nt.kind === 'tag' ? col.paper : 'none', rounded: nt.kind === 'tag' ? 1 : 0, arcSize: 50, ...font(theme.type.callout, accent) }) }, geomXml(r(nt.rect.x), r(nt.rect.y), nt.rect.w, nt.rect.h));
    if (nt.leader) cell({ id: idOf(`${nt.id}-leader`), value: '', edge: 1, parent: '1', source: idOf(nt.id), target: idOf(nt.at), style: style({ html: 1, endArrow: 'oval', endFill: 1, endSize: 4, strokeColor: accent, strokeWidth: round(theme.pen.width * 0.72 * k, 2) }) }, '<mxGeometry relative="1" as="geometry"/>');
  }
  for (const t of scene.texts) cell({ id: idOf(`text-${t.id}`), value: html(t.block), vertex: 1, parent: '1', style: style({ text: true, html: 1, align: t.block.align === 'center' ? 'center' : t.block.align === 'right' ? 'right' : 'left', verticalAlign: 'middle', strokeColor: 'none', fillColor: 'none', ...font(theme.type[t.role], t.color === 'muted' ? col.muted : col.ink) }) }, geomXml(r(t.rect.x), r(t.rect.y), t.rect.w, t.rect.h));

  // The legend and key facts: plain shapes, lines and text, in the SVG's places.
  const lg = legendParts(scene.legend, theme);
  if (lg) {
    for (const sh of lg.shapes) cell({ id: idOf(sh.id), value: '', vertex: 1, parent: '1', style: style({
      shape: sh.shape === 'diamond' ? 'rhombus' : sh.shape === 'ellipse' ? 'ellipse' : undefined, rounded: sh.shape === 'rect' && sh.radius > 0.5 ? 1 : 0, arcSize: round(sh.radius * k * 2, 1), absoluteArcSize: 1,
      fillColor: sh.fill ?? 'none', strokeColor: sh.stroke ?? 'none', strokeWidth: round(sh.width * k, 2), dashed: sh.dash ? 1 : 0, ...sketch,
    }) }, geomXml(r(sh.x), r(sh.y), sh.w, sh.h));
    for (const ln of lg.lines) cell({ id: idOf(ln.id), value: '', edge: 1, parent: '1', style: style({
      html: 1, endArrow: ln.head === 'none' ? 'none' : ln.head === 'open' ? 'open' : 'block', endFill: ln.head === 'triangle' ? 1 : 0, endSize: round(theme.m.arrow.len * k * 0.75, 1),
      strokeColor: ln.color, strokeWidth: round(ln.width * k, 2), dashed: ln.dash ? 1 : 0, dashPattern: ln.dash ? ln.dash.map((v) => round(v / Math.max(0.1, ln.width), 1)).join(' ') : undefined, ...sketch,
    }) }, `<mxGeometry relative="1" as="geometry"><mxPoint x="${r(ln.x0)}" y="${r(ln.y0)}" as="sourcePoint"/><mxPoint x="${r(ln.x1)}" y="${r(ln.y1)}" as="targetPoint"/></mxGeometry>`);
    for (const t of lg.texts) {
      const f = font(theme.type[t.block.role], t.color);
      cell({ id: idOf(t.id), value: html(t.block), vertex: 1, parent: '1', style: style({ text: true, html: 1, align: 'left', verticalAlign: 'middle', strokeColor: 'none', fillColor: 'none', ...f, fontStyle: t.bold ? 1 : f.fontStyle }) }, geomXml(r(t.rect.x), r(t.rect.y), t.rect.w, t.rect.h));
    }
  }

  const W = Math.ceil(scene.width * k), H = Math.ceil(scene.height * k);
  const xml = `<mxfile host="figure-studio" agent="figure-studio" version="24.0.0"><diagram id="figure" name="${esc(fig.title || 'Figure')}"><mxGraphModel dx="0" dy="0" grid="0" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${W}" pageHeight="${H}" background="${col.paper}" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join('')}</root></mxGraphModel></diagram></mxfile>\n`;
  report.bindingRate = report.boundEnds + report.unboundEnds ? report.boundEnds / (report.boundEnds + report.unboundEnds) : 1;
  if (hand) report.note = 'Exported with draw.io sketch mode on; strokes are redrawn by draw.io, not copied.';
  return { xml, report };
}
