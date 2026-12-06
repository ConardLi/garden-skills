// PPTX export: native shapes with their own text, and connectors glued to the
// shapes' connection sites, so dragging a box in PowerPoint, Keynote or WPS
// takes its lines along. Written directly as OOXML; no library.
//
// Hand-drawn styles export their clean skeleton with the handwriting font:
// editable shapes matter more here than pen strokes.
import { zip } from './zip.mjs';
import { nodeColors, noteColor, calloutColor } from './style.mjs';
import { mix } from './color.mjs';
import { flattenPath, esc, dist } from './util.mjs';
import { ICONS, BADGES, operatorStrokes } from './parts.mjs';
import { stripMathToPlain } from '../core/math.mjs';
import { badgeBox } from './shapes.mjs';
import { legendParts } from './legend.mjs';

const EMU_PT = 12700;
const hex = (c) => String(c).replace('#', '').toUpperCase();

// `deflate` is an optional raw-deflate function (zlib in Node); without it entries are stored.
export function exportPptx(p, { steps = false, deflate = null } = {}) {
  const scene = p.result.scene, theme = p.result.theme, fig = p.fig, medium = p.medium;
  const col = theme.colors;
  const k = medium.unit === 'pt' ? 1 : 0.75; // figure unit -> pt
  const page = medium.page ? { w: medium.page.w, h: medium.page.h } : { w: Math.max(72, scene.width * k), h: Math.max(72, scene.height * k) };
  const ox = (page.w - scene.width * k) / 2, oy = medium.page ? Math.max((page.h - scene.height * k) / 2, page.h - scene.height * k - 36) : 0;
  const X = (v) => Math.round((v * k + ox) * EMU_PT), Y = (v) => Math.round((v * k + oy) * EMU_PT), L = (v) => Math.max(0, Math.round(v * k * EMU_PT));
  const fontPt = (size) => Math.round(size * k * 100);
  const report = { shapes: 0, connectors: 0, boundEnds: 0, unboundEnds: 0, textRuns: 0, approximated: [] };
  let nextId = 2;
  const idOf = new Map();
  const newId = () => nextId++;

  const typeface = (t) => `<a:latin typeface="${esc(t.latinName)}"/><a:ea typeface="${esc(t.cjkName)}"/><a:cs typeface="${esc(t.latinName)}"/>`;
  const run = (rawText, t, color, boldOver = false) => {
    const text = stripMathToPlain(rawText);
    report.textRuns++;
    return `<a:r><a:rPr lang="${/[\u2e80-\u9fff]/.test(text) ? 'zh-CN' : 'en-US'}" sz="${fontPt(t.size)}"${(t.weight >= 600 || boldOver) ? ' b="1"' : ''}${t.italic ? ' i="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${hex(color)}"/></a:solidFill>${typeface(t)}</a:rPr><a:t>${esc(text)}</a:t></a:r>`;
  };
  const para = (b, color, align = 'ctr', boldOver = false) => {
    if (!b) return '';
    const t = theme.type[b.role];
    return `<a:p><a:pPr algn="${align}"><a:lnSpc><a:spcPct val="${Math.round(t.lineHeight * 100000 * 0.86)}"/></a:lnSpc></a:pPr>${b.lines.map((l, i) => (i ? '<a:br/>' : '') + run(l.text, t, color, boldOver)).join('')}</a:p>`;
  };
  // `shift` moves centred text off the box centre (a cylinder's label sits below its rim).
  const body = (paras, anchor = 'ctr', shift = null) => {
    const ins = { l: 0, t: 0, r: 0, b: 0 };
    if (shift?.dy > 0) ins.t = L(2 * shift.dy); else if (shift?.dy < 0) ins.b = L(-2 * shift.dy);
    if (shift?.dx > 0) ins.l = L(2 * shift.dx); else if (shift?.dx < 0) ins.r = L(-2 * shift.dx);
    return `<p:txBody><a:bodyPr wrap="none" lIns="${ins.l}" tIns="${ins.t}" rIns="${ins.r}" bIns="${ins.b}" anchor="${anchor}" anchorCtr="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras || '<a:p><a:endParaRPr lang="en-US"/></a:p>'}</p:txBody>`;
  };
  const solid = (c) => (c ? `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>` : '<a:noFill/>');
  const PATT = { diag: 'ltUpDiag', anti: 'ltDnDiag', dots: 'pct20', grid: 'smGrid' };
  const fillOf = (c, pattern) => {
    if (pattern && PATT[pattern]) return `<a:pattFill prst="${PATT[pattern]}"><a:fgClr><a:srgbClr val="${hex(c.stroke)}"/></a:fgClr><a:bgClr><a:srgbClr val="${hex(col.paper)}"/></a:bgClr></a:pattFill>`;
    if (pattern === 'tone-1') return solid('#ececec');
    if (pattern === 'tone-2') return solid('#d4d4d4');
    if (!c.fill || theme.fill.mode === 'none') return solid(col.paper);
    // hatched and highlighted fills become a lighter solid of the same colour
    return solid(['hachure', 'cross-hatch', 'highlight', 'wash', 'dots'].includes(theme.fill.mode) ? mix(c.fill, col.paper, 0.45) : c.fill);
  };
  const dashOf = (dash) => (dash ? `<a:prstDash val="${dash[0] <= dash[1] * 0.6 ? 'sysDot' : 'dash'}"/>` : '');
  const line = (color, width, dash, extra = '') => (color ? `<a:ln w="${Math.max(3175, Math.round(width * k * EMU_PT))}" cap="rnd">${solid(color)}${dashOf(dash)}<a:round/>${extra}</a:ln>` : '<a:ln><a:noFill/></a:ln>');

  // Freeform geometry in a shape's own box, with connection sites at the four side midpoints (N, W, S, E).
  const custGeom = (paths, x, y, w, h, sites = true) => {
    const px = (v) => Math.round((v - x) * k * EMU_PT), py = (v) => Math.round((v - y) * k * EMU_PT);
    const W = L(w), H = L(h);
    let out = '';
    for (const cmds of paths) {
      let d = '';
      for (const c of cmds) {
        if (c[0] === 'M') d += `<a:moveTo><a:pt x="${px(c[1])}" y="${py(c[2])}"/></a:moveTo>`;
        else if (c[0] === 'L') d += `<a:lnTo><a:pt x="${px(c[1])}" y="${py(c[2])}"/></a:lnTo>`;
        else if (c[0] === 'C') d += `<a:cubicBezTo><a:pt x="${px(c[1])}" y="${py(c[2])}"/><a:pt x="${px(c[3])}" y="${py(c[4])}"/><a:pt x="${px(c[5])}" y="${py(c[6])}"/></a:cubicBezTo>`;
        else if (c[0] === 'Z') d += '<a:close/>';
      }
      out += `<a:path w="${W}" h="${H}">${d}</a:path>`;
    }
    const cxn = sites ? `<a:cxnLst><a:cxn ang="16200000"><a:pos x="${Math.round(W / 2)}" y="0"/></a:cxn><a:cxn ang="10800000"><a:pos x="0" y="${Math.round(H / 2)}"/></a:cxn><a:cxn ang="5400000"><a:pos x="${Math.round(W / 2)}" y="${H}"/></a:cxn><a:cxn ang="0"><a:pos x="${W}" y="${Math.round(H / 2)}"/></a:cxn></a:cxnLst>` : '<a:cxnLst/>';
    return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/>${cxn}<a:rect l="0" t="0" r="r" b="b"/><a:pathLst>${out}</a:pathLst></a:custGeom>`;
  };
  const xfrm = (x, y, w, h) => `<a:xfrm><a:off x="${X(x)}" y="${Y(y)}"/><a:ext cx="${L(w)}" cy="${L(h)}"/></a:xfrm>`;
  const sp = (id, name, geom, fill, ln, tx = '', txBox = false) => { report.shapes++; return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr${txBox ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr>${geom}${fill}${ln}</p:spPr>${tx}</p:sp>`; };
  const textBox = (name, rect, paras, anchor = 'ctr', fill = '<a:noFill/>') => sp(newId(), name, `${xfrm(rect.x, rect.y, rect.w, rect.h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, fill, '<a:ln><a:noFill/></a:ln>', body(paras, anchor), true);

  // Site indices for the four sides, per geometry family.
  const SITE = { rect: { N: 0, W: 1, S: 2, E: 3 }, ellipse: { N: 0, W: 2, S: 4, E: 6 } };
  const siteOf = new Map(); // element id -> { N, W, S, E }

  function nodeXml(n) {
    const c = nodeColors(theme, n);
    const id = newId();
    idOf.set(n.id, id);
    const width = theme.pen.width * (n.focal ? theme.node.focalWidth ?? 1.6 : 1);
    const ln = line(c.stroke, width, n.kind === 'external' ? theme.node.externalDash : null);
    if (n.compartment) {
      siteOf.set(n.id, SITE.rect);
      const comp = n.compartment;
      const radius = Math.min(0.5, theme.m.node.radius / Math.min(n.w, n.h));
      const prst = radius < 0.004 ? 'rect' : 'roundRect';
      const geom = `${xfrm(n.x, n.y, n.w, n.h)}<a:prstGeom prst="${prst}"><a:avLst>${prst === 'roundRect' ? `<a:gd name="adj" fmla="val ${Math.round(radius * 100000)}"/>` : ''}</a:avLst></a:prstGeom>`;
      let hdrParas = para(comp.stereoBlock, noteColor(theme, c)) + para(comp.titleBlock, c.text, 'ctr', true) + para(comp.subBlock, noteColor(theme, c));
      for (const sec of comp.sections) {
        for (const r of sec.rows) {
          const rowText = `${r.keyBadge ? `[${r.keyBadge}] ` : ''}${r.rawLeft}${r.rawRight ? ` : ${r.rawRight}` : ''}${r.cb && r.note ? ` — ${r.note}` : ''}`;
          hdrParas += `<a:p><a:pPr algn="l"><a:lnSpc><a:spcPct val="110000"/></a:lnSpc></a:pPr>${run(rowText, theme.type.note, col.ink)}</a:p>`;
        }
      }
      let out = sp(id, `table ${n.id}`, geom, fillOf(c, c.pattern), ln, `<p:txBody><a:bodyPr wrap="none" lIns="${L(comp.padX)}" tIns="${L(comp.padY)}" rIns="${L(comp.padX)}" bIns="${L(comp.padY)}" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${hdrParas}</p:txBody>`);
      for (const [si, sec] of comp.sections.entries()) {
        out += sp(newId(), `divider ${n.id} ${si}`, `${xfrm(n.x, sec.ruleY, n.w, 0)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>`, '', line(mix(c.stroke, col.paper, 0.35), width * 0.72, null));
      }
      return out;
    }
    const paras = para(n.label, c.text) + para(n.note, noteColor(theme, c));
    let out = '';
    if (n.shape === 'icon') {
      // an invisible box carries the bindings and the caption; the drawing sits on top
      siteOf.set(n.id, SITE.rect);
      const captionH = n.h - n.icon.s;
      out += sp(id, `node ${n.id}`, `${xfrm(n.x, n.y, n.w, n.h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, '<a:noFill/>', '<a:ln><a:noFill/></a:ln>', body(paras, 'b'));
      out += partsXml(ICONS[n.icon.name](n.icon.x, n.icon.y, n.icon.s), c, `icon ${n.id}`);
      void captionH;
      return out;
    }
    const o = n.outline;
    for (const [i, back] of (o.back || []).entries()) { const b = boundsOf(back); out += sp(newId(), `layer ${n.id} ${i}`, `${xfrm(b.x, b.y, b.w, b.h)}${custGeom([back], b.x, b.y, b.w, b.h, false)}`, fillOf(c, c.pattern), line(c.stroke, width * 0.85, null)); }
    const preset = { rect: 'roundRect', pill: 'roundRect', ellipse: 'ellipse', circle: 'ellipse', diamond: 'diamond' }[n.shape];
    const bb = n.shape === 'stack' ? boundsOf(o.main) : n;
    let geom;
    if (preset && !(o.back || []).length) {
      const radius = n.shape === 'pill' ? 0.5 : n.shape === 'rect' ? Math.min(0.5, (n.kind === 'data' ? theme.node.dataRadius * theme.k : theme.m.node.radius) / Math.min(n.w, n.h)) : 0;
      const prst = preset === 'roundRect' && radius < 0.004 ? 'rect' : preset;
      geom = `${xfrm(bb.x, bb.y, bb.w, bb.h)}<a:prstGeom prst="${prst}"><a:avLst>${prst === 'roundRect' ? `<a:gd name="adj" fmla="val ${Math.round(radius * 100000)}"/>` : ''}</a:avLst></a:prstGeom>`;
      siteOf.set(n.id, preset === 'ellipse' ? SITE.ellipse : SITE.rect);
    } else {
      geom = `${xfrm(bb.x, bb.y, bb.w, bb.h)}${custGeom([o.main], bb.x, bb.y, bb.w, bb.h)}`;
      siteOf.set(n.id, SITE.rect);
    }
    const opStrokes = n.operator ? operatorStrokes(n.operator, n.x + n.w / 2, n.y + n.h / 2, n.w / 2) : null;
    out += sp(id, `node ${n.id}`, geom, fillOf(c, c.pattern), ln, body(opStrokes ? '' : paras, 'ctr', n.shape === 'stack' ? null : n.fit));
    for (const [i, extra] of (o.extras || []).entries()) { const b = boundsOf(extra); out += sp(newId(), `detail ${n.id} ${i}`, `${xfrm(b.x, b.y, Math.max(b.w, 0.1), Math.max(b.h, 0.1))}${custGeom([extra], b.x, b.y, Math.max(b.w, 0.1), Math.max(b.h, 0.1), false)}`, '<a:noFill/>', line(c.stroke, width * 0.85, null)); }
    for (const [i, s] of (opStrokes || []).entries()) { const b = boundsOf(s); out += sp(newId(), `operator ${n.id} ${i}`, `${xfrm(b.x, b.y, Math.max(b.w, 0.1), Math.max(b.h, 0.1))}${custGeom([s], b.x, b.y, Math.max(b.w, 0.1), Math.max(b.h, 0.1), false)}`, '<a:noFill/>', line(c.text, theme.pen.width * 1.15, null)); }
    if (n.state && n.state !== 'muted' && BADGES[n.state]) {
      const s = theme.m.badge, { x: bx, y: by } = badgeBox(n, s, (scene.schema ?? 1) >= 2), accent = col.states[n.state]?.accent ?? c.stroke;
      out += sp(newId(), `badge plate ${n.id}`, `${xfrm(bx - s * 0.18, by - s * 0.18, s * 1.36, s * 1.36)}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>`, solid(col.paper), '<a:ln><a:noFill/></a:ln>');
      out += partsXml(BADGES[n.state](bx, by, s), { ...c, accent, stroke: accent }, `badge ${n.id}`);
    }
    return out;
  }

  function partsXml(list, c, name) {
    const slot = (s) => ({ fill: c.fill ?? col.paper, fill2: mix(c.fill ?? col.paper, col.paper, 0.5), fill3: mix(c.fill ?? col.paper, c.stroke, 0.24), paper: col.paper, ink: c.stroke, accent: c.accent }[s] ?? col.paper);
    let out = '';
    list.forEach((part, i) => {
      const b = boundsOf(part.d);
      const w = Math.max(b.w, 0.1), h = Math.max(b.h, 0.1);
      out += sp(newId(), `${name} ${i}`, `${xfrm(b.x, b.y, w, h)}${custGeom([part.d], b.x, b.y, w, h, false)}`, part.fill && part.fill !== 'none' ? solid(theme.fill.mode === 'none' && !['ink', 'accent'].includes(part.fill) ? col.paper : slot(part.fill)) : '<a:noFill/>', part.stroke ? line(part.accent ? c.accent : part.onAccent ? col.paper : c.stroke, theme.pen.width * (part.thin ? 0.6 : 0.85), null) : '<a:ln><a:noFill/></a:ln>');
    });
    return out;
  }

  function groupXml(g) {
    const gc = col.groups[g.index % col.groups.length];
    const id = newId();
    idOf.set(g.id, id);
    siteOf.set(g.id, SITE.rect);
    const r = Math.min(0.5, theme.m.group.radius / Math.min(g.w, g.h));
    const rule = theme.group.stroke === 'rule' && !g.closed;
    let out = sp(id, `group ${g.id}`, `${xfrm(g.x, g.y, g.w, g.h)}<a:prstGeom prst="${r > 0.004 ? 'roundRect' : 'rect'}"><a:avLst>${r > 0.004 ? `<a:gd name="adj" fmla="val ${Math.round(r * 100000)}"/>` : ''}</a:avLst></a:prstGeom>`,
      theme.group.fill === 'tint' && gc.fill ? solid(gc.fill) : '<a:noFill/>', rule || theme.group.stroke === 'none' ? '<a:ln><a:noFill/></a:ln>' : line(gc.stroke, theme.group.width, theme.group.stroke === 'dashed' ? theme.group.dash : null));
    if (rule) out += sp(newId(), `group rule ${g.id}`, `${xfrm(g.x, g.y, g.w, 0)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>`, '', line(gc.stroke, theme.group.width, null));
    if (g.title) out += textBox(`group title ${g.id}`, g.titleRect, para(g.title, gc.text, g.title.align === 'center' ? 'ctr' : 'l'), 't');
    return out;
  }

  // Connector from the routed points: preset straight / elbow / curved connectors
  // reproduce routes of up to five segments exactly; anything longer is drawn
  // as a straight glued connector and reported.
  const geomRectOf = (id) => scene.nodes.find((n) => n.id === id)
    ?? scene.groups.find((g) => g.id === id)
    ?? (scene.lifelines || []).find((l) => l.id === id)?.header
    ?? (scene.spanBars || []).find((s) => s.id === id);

  function edgeXml(e) {
    report.connectors++;
    const from = idOf.get(e.from), to = idOf.get(e.to);
    const nearestSide = (id, pt) => {
      const r = geomRectOf(id) ?? { x: pt[0], y: pt[1], w: 1, h: 1 };
      const d = { N: Math.abs(pt[1] - r.y), S: Math.abs(pt[1] - r.y - r.h), W: Math.abs(pt[0] - r.x), E: Math.abs(pt[0] - r.x - r.w) };
      return Object.entries(d).sort((a, b) => a[1] - b[1])[0][0];
    };
    const pts = e.points;
    const S = pts[0], E = pts[pts.length - 1];
    const sSide = e.fromSide ?? nearestSide(e.from, S), eSide = e.toSide ?? nearestSide(e.to, E);
    const st = from ? `<a:stCxn id="${from}" idx="${(siteOf.get(e.from) ?? SITE.rect)[sSide]}"/>` : '';
    const en = to ? `<a:endCxn id="${to}" idx="${(siteOf.get(e.to) ?? SITE.rect)[eSide]}"/>` : '';
    for (const bound of [from, to]) bound ? report.boundEnds++ : report.unboundEnds++;
    const curved = e.geometry === 'curved' || e.geometry === 'arc';
    const ortho = e.geometry === 'orthogonal' || e.geometry === 'curved';
    let segs = e.from === e.to ? 3 : (ortho ? pts.length - 1 : 1);
    if (segs > 5) { report.approximated.push({ edge: e.id, why: `${segs} segments; drawn straight, PowerPoint re-routes it when either end moves` }); segs = 1; }
    if (e.geometry === 'arc') report.approximated.push({ edge: e.id, why: 'ring arc drawn as a curved connector' });
    const firstHorizontal = segs > 1 ? Math.abs(pts[1][1] - pts[0][1]) < Math.abs(pts[1][0] - pts[0][0]) : true;
    const dx = E[0] - S[0], dy = E[1] - S[1];
    const tiny = 1 / k; // one point, in figure units
    let w = Math.abs(dx), h = Math.abs(dy), prst, adj = [], rot = 0, flipH = dx < 0, flipV = dy < 0;
    const ratio = (v, a, b) => { const span = b - a; return Math.round(((v - a) / (Math.abs(span) < tiny ? (span < 0 ? -tiny : tiny) : span)) * 100000); };
    if (segs <= 1) prst = e.geometry === 'arc' ? 'curvedConnector3' : 'straightConnector1';
    else {
      prst = `${curved ? 'curved' : 'bent'}Connector${segs}`;
      const bendCoords = pts.slice(1, -1); // interior points
      for (let i = 0; i < segs - 2; i++) {
        const alongFirst = i % 2 === 0;
        const pt = bendCoords[i] ?? S;
        adj.push(alongFirst === firstHorizontal ? ratio(pt[0], S[0], E[0]) : ratio(pt[1], S[1], E[1]));
      }
      if (!firstHorizontal) { rot = 5400000; [w, h] = [h, w]; flipH = dy < 0; flipV = dx > 0; }
    }
    if (segs > 1) { w = Math.max(w, tiny); h = Math.max(h, tiny); }
    const cxm = (S[0] + E[0]) / 2, cym = (S[1] + E[1]) / 2;
    const off = rot ? { x: cxm - w / 2, y: cym - h / 2 } : { x: Math.min(S[0], E[0]), y: Math.min(S[1], E[1]) };
    const pptHead = (mk) => {
      if (!mk || mk === 'none') return null;
      if (mk === 'filled-diamond' || mk === 'hollow-diamond') return 'diamond';
      if (mk === 'open' || mk === 'one-or-many' || mk === 'zero-or-many') return 'arrow';
      if (mk === 'zero-or-one') return 'oval';
      return 'triangle';
    };
    const stType = pptHead(e.startMarker);
    const endType = e.endMarker ? pptHead(e.endMarker) : (e.kind === 'contains' || theme.edge.head === 'none' ? null : theme.edge.head === 'open' ? 'arrow' : 'triangle');
    const heads = (stType ? `<a:headEnd type="${stType}" w="med" len="med"/>` : '') + (endType ? `<a:tailEnd type="${endType}" w="med" len="med"/>` : '');
    const av = adj.map((v, i) => `<a:gd name="adj${i + 1}" fmla="val ${v}"/>`).join('');
    return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${newId()}" name="${esc(`edge ${e.id}`)}"/><p:cNvCxnSpPr>${st}${en}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm${rot ? ` rot="${rot}"` : ''}${flipH ? ' flipH="1"' : ''}${flipV ? ' flipV="1"' : ''}><a:off x="${X(off.x)}" y="${Y(off.y)}"/><a:ext cx="${L(w)}" cy="${L(h)}"/></a:xfrm><a:prstGeom prst="${prst}"><a:avLst>${av}</a:avLst></a:prstGeom>${line(e.channelColor ?? col.line, theme.edge.width, e.dashOverride ?? theme.edge.dash?.[e.kind] ?? null, heads)}</p:spPr></p:cxnSp>`;
  }

  function lifelineXml(l) {
    const c = nodeColors(theme, { kind: l.kind || 'module', state: null, focal: false });
    const id = newId();
    idOf.set(l.id, id);
    siteOf.set(l.id, SITE.rect);
    const hdr = l.header;
    const paras = para(l.labelBlock, c.text) + para(l.noteBlock, noteColor(theme, c));
    let out = sp(id, `participant ${l.id}`, `${xfrm(hdr.x, hdr.y, hdr.w, hdr.h)}<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 12000"/></a:avLst></a:prstGeom>`, fillOf(c, c.pattern), line(c.stroke, theme.pen.width, null), body(paras));
    out += sp(newId(), `lifeline ${l.id}`, `${xfrm(l.x, l.y0, 0, Math.max(1, l.y1 - l.y0))}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>`, '', line(col.muted, theme.edge.width * 0.85, [5, 4]));
    for (const [ai, act] of (l.activations || []).entries()) {
      out += sp(newId(), `activation ${l.id} ${ai}`, `${xfrm(act.x, act.y, act.w, act.h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, solid(c.fill ?? col.paper), line(c.stroke, theme.pen.width * 0.85, null));
    }
    return out;
  }

  function spanBarXml(s) {
    const c = nodeColors(theme, { kind: s.kind || 'module', colorClass: s.colorClass, state: s.error ? 'error' : null, focal: !!s.critical });
    const id = newId();
    idOf.set(s.id, id);
    siteOf.set(s.id, SITE.rect);
    let out = sp(id, `span ${s.id}`, `${xfrm(s.x, s.y, Math.max(2, s.w), s.h)}<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 15000"/></a:avLst></a:prstGeom>`, fillOf(c, null), line(c.stroke, theme.pen.width, null));
    if (s.nameBlock) out += textBox(`span name ${s.id}`, { x: s.nameBlock.x, y: s.nameBlock.top, w: s.nameBlock.width + 6, h: s.nameBlock.height }, para(s.nameBlock, col.ink, 'l'), 'ctr');
    if (s.durBlock) out += textBox(`span dur ${s.id}`, { x: s.durBlock.x, y: s.durBlock.top, w: s.durBlock.width + 6, h: s.durBlock.height }, para(s.durBlock, col.ink, 'l'), 'ctr');
    return out;
  }

  // The legend and key facts, as separate shapes the reader can move or delete.
  function legendXml() {
    const lg = legendParts(scene.legend, theme);
    if (!lg) return '';
    let out = '';
    for (const sh of lg.shapes) {
      const round = sh.shape === 'rect' && sh.radius > 0.5;
      const prst = sh.shape === 'diamond' ? 'diamond' : sh.shape === 'ellipse' ? 'ellipse' : round ? 'roundRect' : 'rect';
      out += sp(newId(), sh.id, `${xfrm(sh.x, sh.y, sh.w, sh.h)}<a:prstGeom prst="${prst}"><a:avLst>${round ? `<a:gd name="adj" fmla="val ${Math.round(Math.min(0.5, sh.radius / Math.min(sh.w, sh.h)) * 100000)}"/>` : ''}</a:avLst></a:prstGeom>`,
        solid(sh.fill), sh.stroke ? line(sh.stroke, sh.width, sh.dash ? [3, 2.5] : null) : '<a:ln><a:noFill/></a:ln>');
    }
    for (const ln of lg.lines) {
      const head = ln.head === 'none' ? '' : `<a:tailEnd type="${ln.head === 'open' ? 'arrow' : 'triangle'}" w="sm" len="sm"/>`;
      out += sp(newId(), ln.id, `${xfrm(ln.x0, ln.y0, ln.x1 - ln.x0, 0)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>`, '', line(ln.color, ln.width, ln.dash, head));
    }
    for (const t of lg.texts) out += textBox(t.id, t.rect, para(t.block, t.color, 'l', t.bold), 'ctr');
    return out;
  }

  function slideXml(visible) {
    const show = (id) => !visible || visible.has(id);
    let tree = '';
    for (const g of [...scene.groups].sort((a, b) => a.depth - b.depth)) if (!visible || g.memberIds.some(show)) tree += groupXml(g);
    if (scene.timeAxis) {
      const ax = scene.timeAxis;
      tree += sp(newId(), 'time axis', `${xfrm(ax.x, ax.y, ax.w, 0)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>`, '', line(col.line, theme.pen.width, null));
      for (const [ti, tk] of (ax.ticks || []).entries()) {
        if (tk.labelBlock) tree += textBox(`tick ${ti}`, { x: tk.labelBlock.x - 4, y: tk.labelBlock.top, w: tk.labelBlock.width + 8, h: tk.labelBlock.height }, para(tk.labelBlock, col.muted), 'ctr');
      }
    }
    let nodesXml = '';
    for (const l of scene.lifelines || []) if (show(l.id)) nodesXml += lifelineXml(l);
    for (const s of scene.spanBars || []) if (show(s.id)) nodesXml += spanBarXml(s);
    for (const n of scene.nodes) if (show(n.id)) nodesXml += nodeXml(n);
    let edgesXml = '', labelsXml = '';
    for (const e of scene.edges) {
      const endsShown = [e.from, e.to].every((id) => show(id) || idOf.has(id) || scene.groups.some((g) => g.id === id && idOf.has(id)));
      if (!endsShown) continue;
      edgesXml += edgeXml(e);
      if (e.labelBox) { const r = e.labelBox.rect, pad = theme.m.labelPad * 0.6; labelsXml += textBox(`label ${e.id}`, { x: r.x - pad, y: r.y, w: r.w + 2 * pad, h: r.h }, para(e.labelBox.block, col.ink), 'ctr', e.labelBox.kind === 'on' ? solid(col.paper) : '<a:noFill/>'); }
    }
    let notesXml = '';
    for (const nt of scene.notes) {
      if (!show(nt.at) && !idOf.has(nt.at)) continue;
      const accent = calloutColor(theme);
      if (nt.leader) { const [a, b] = nt.leader; notesXml += `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${newId()}" name="${esc(`leader ${nt.id}`)}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm${b[0] < a[0] ? ' flipH="1"' : ''}${b[1] < a[1] ? ' flipV="1"' : ''}><a:off x="${X(Math.min(a[0], b[0]))}" y="${Y(Math.min(a[1], b[1]))}"/><a:ext cx="${L(Math.abs(a[0] - b[0]))}" cy="${L(Math.abs(a[1] - b[1]))}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom>${line(accent, theme.pen.width * 0.72, null, '<a:tailEnd type="oval" w="sm" len="sm"/>')}</p:spPr></p:cxnSp>`; }
      notesXml += textBox(`note ${nt.id}`, nt.rect, para(nt.block, accent, nt.block.align === 'left' ? 'l' : nt.block.align === 'right' ? 'r' : 'ctr'), 'ctr', nt.kind === 'tag' ? solid(col.paper) : '<a:noFill/>');
    }
    for (const t of scene.texts) notesXml += textBox(`text ${t.id}`, t.rect, para(t.block, t.color === 'muted' ? col.muted : col.ink, t.block.align === 'center' ? 'ctr' : t.block.align === 'right' ? 'r' : 'l'), 't');
    notesXml += legendXml();
    // edges under nodes, labels above lines
    tree += edgesXml + labelsXml + nodesXml + notesXml;
    const bg = `<p:bg><p:bgPr>${solid(col.paper)}<a:effectLst/></p:bgPr></p:bg>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld>${bg}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${tree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  }

  // One slide, or one per step along the main path.
  const slides = [];
  if (steps && scene.nodes.length > 1) {
    const order = fig.mainPath.length ? [...fig.mainPath, ...fig.nodes.map((n) => n.id).filter((id) => !fig.mainPath.includes(id))] : fig.nodes.map((n) => n.id);
    for (let i = 1; i <= order.length; i++) { nextId = 2; idOf.clear(); siteOf.clear(); slides.push(slideXml(new Set(order.slice(0, i)))); }
    Object.assign(report, { shapes: 0, connectors: 0, boundEnds: 0, unboundEnds: 0, textRuns: 0, approximated: [] });
    nextId = 2; idOf.clear(); siteOf.clear(); slides[slides.length - 1] = slideXml(null);
  } else slides.push(slideXml(null));

  const cx = Math.round(page.w * EMU_PT), cy = Math.round(page.h * EMU_PT);
  const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const label = theme.type.label;
  const files = [
    { name: '[Content_Types].xml', data: `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `${head}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(fig.title || 'Figure')}</dc:title><dc:creator>Figure Studio</dc:creator></cp:coreProperties>` },
    { name: 'docProps/app.xml', data: `${head}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Figure Studio</Application><Slides>${slides.length}</Slides></Properties>` },
    { name: 'ppt/presentation.xml', data: `${head}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>` },
    { name: 'ppt/_rels/presentation.xml.rels', data: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>${slides.map((_, i) => `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}<Relationship Id="rId${slides.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>` },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: `${head}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(col.paper)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>` },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>` },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: `${head}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>` },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>` },
    { name: 'ppt/theme/theme1.xml', data: `${head}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Figure Studio"><a:themeElements><a:clrScheme name="Figure"><a:dk1><a:srgbClr val="${hex(col.dark ? col.paper : col.ink)}"/></a:dk1><a:lt1><a:srgbClr val="${hex(col.dark ? col.ink : col.paper)}"/></a:lt1><a:dk2><a:srgbClr val="${hex(col.muted)}"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="${hex(col.roles.module.stroke)}"/></a:accent1><a:accent2><a:srgbClr val="${hex(col.focal.stroke ?? col.ink)}"/></a:accent2><a:accent3><a:srgbClr val="${hex(col.roles.store.stroke)}"/></a:accent3><a:accent4><a:srgbClr val="${hex(col.roles.data.stroke)}"/></a:accent4><a:accent5><a:srgbClr val="${hex(col.roles.actor.stroke)}"/></a:accent5><a:accent6><a:srgbClr val="${hex(col.roles.event.stroke)}"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Figure"><a:majorFont><a:latin typeface="${esc(label.latinName)}"/><a:ea typeface="${esc(label.cjkName)}"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${esc(label.latinName)}"/><a:ea typeface="${esc(label.cjkName)}"/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Figure"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>` },
    ...slides.flatMap((xml, i) => [
      { name: `ppt/slides/slide${i + 1}.xml`, data: xml },
      { name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>` },
    ]),
  ];
  report.slides = slides.length;
  report.bindingRate = report.boundEnds + report.unboundEnds ? report.boundEnds / (report.boundEnds + report.unboundEnds) : 1;
  report.fonts = { latin: label.latinName, eastAsian: label.cjkName };
  if (theme.pen.tool !== 'clean') report.note = 'Hand-drawn strokes are not carried over; shapes are clean and use the handwriting font if it is installed on the machine that opens the file.';
  return { bytes: zip(files, deflate), report };
}

function boundsOf(cmds) {
  const pts = flattenPath(cmds, 4).flat();
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export { dist };
