// Scene + theme -> SVG. Text is real text wherever the style allows; handwriting
// styles draw outlines (only the glyphs used) and keep an invisible live copy
// for search, copy and screen readers. Layers and ids are stable, nothing is
// linked from outside the file.
import { esc, fmt, pathToD, roundRectPath, ellipsePath, polyPath, dist, pointAlong, polylineLength, round } from './util.mjs';
import { nodeColors, noteColor, calloutColor, groupColors } from './style.mjs';
import { mix } from './color.mjs';
import { createPen, attr, pathEl } from './pens.mjs';
import { ICONS, BADGES, operatorStrokes } from './parts.mjs';
import { layoutRuns, charWidth, AUTO_SPACE, isWide, mathEnv } from './text.mjs';
import { renderMathAstSvg, stripMathToPlain } from '../core/math.mjs';
import { renderBrandBadgeSvg } from '../core/brand-marks.mjs';
import { badgeBox } from './shapes.mjs';
import { ROLE_ICONS } from './role-icons.mjs';
import { legendSvg } from './legend.mjs';

const idSafe = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, '_');
const DASHED_BOUNDARIES = new Set(['cluster', 'namespace', 'security-group', 'trust-zone', 'fragment']);

export function renderSvg(scene, theme, fig, opts = {}) {
  const { seed = 1, transparent = false, lang } = opts;
  const pen = createPen(theme, seed);
  const col = theme.colors;
  const m = theme.m;
  const fontsUsed = new Set();
  const stats = { outlinedGlyphs: 0, liveFallbackRuns: 0 };

  // ---------- text ----------
  function mathLineSvg(line, t, color) {
    // line.x is the left edge for every alignment; segments are laid end to end.
    let cx = line.x;
    let out = '';
    const env = mathEnv(t.face);
    for (const seg of line.mathSegments) {
      if (seg.type === 'math') {
        const r = renderMathAstSvg(seg.ast, cx, line.y, t.size, { color, fontCss: "'Times New Roman', Times, Georgia, serif", sansCss: t.css, env });
        out += r.svg;
        cx += r.width;
      } else if (seg.value) {
        // SVG collapses leading and trailing spaces, so they become an advance.
        const lead = seg.value.match(/^\s*/)[0], body = seg.value.trim();
        cx += lead ? layoutRuns(lead, t.face, t.size).width : 0;
        if (body) {
          const w = layoutRuns(body, t.face, t.size).width;
          out += liveLine({ text: body, x: cx, y: line.y, width: w }, t, color, 'left');
          cx += w;
        }
        const trail = seg.value.slice(lead.length + body.length);
        cx += trail ? layoutRuns(trail, t.face, t.size).width : 0;
      }
    }
    return `<g class="fig-math-line" aria-label="${esc(stripMathToPlain(line.text))}">${out}</g>`;
  }

  function liveLine(line, t, color, align, extra = {}) {
    if (line.mathSegments) return mathLineSvg(line, t, color);
    const { runs } = layoutRuns(line.text, t.face, t.size);
    const x = align === 'center' ? line.x + line.width / 2 : align === 'right' ? line.x + line.width : line.x;
    const a = {
      x: fmt(x), y: fmt(line.y), 'font-family': t.css, 'font-size': fmt(t.size), fill: color,
      'font-weight': t.weight >= 600 ? 700 : undefined, 'font-style': t.italic ? 'italic' : undefined,
      'text-anchor': align === 'center' ? 'middle' : align === 'right' ? 'end' : undefined,
      'letter-spacing': t.tracking ? fmt(t.tracking * t.size) : undefined, ...extra,
    };
    fontsUsed.add(t.latinName); if ([...line.text].some((ch) => isWide(ch.codePointAt(0)))) fontsUsed.add(t.cjkName);
    if (runs.length <= 1) return `<text${attr(a)}>${esc(line.text)}</text>`;
    let prevEnd = 0, body = '';
    runs.forEach((r, i) => {
      const gap = r.x - prevEnd;
      body += i > 0 && gap > 0.01 ? `<tspan dx="${fmt(gap)}">${esc(r.text)}</tspan>` : i === 0 ? esc(r.text) : `<tspan>${esc(r.text)}</tspan>`;
      prevEnd = r.x + r.width;
    });
    return `<text${attr(a)}>${body}</text>`;
  }

  function outlineLine(line, t, color) {
    if (line.mathSegments) return mathLineSvg(line, t, color);
    const env = t.outline;
    const { runs } = layoutRuns(line.text, t.face, t.size);
    let d = '', live = '';
    for (const r of runs) {
      let x = line.x + r.x;
      let pendingText = '', pendingX = x;
      const flush = () => {
        if (!pendingText) return;
        stats.liveFallbackRuns++;
        fontsUsed.add(t.cjkName);
        live += `<text${attr({ x: fmt(pendingX), y: fmt(line.y), 'font-family': t.css, 'font-size': fmt(t.size), fill: color })}>${esc(pendingText)}</text>`;
        pendingText = '';
      };
      for (const ch of r.text) {
        const cp = ch.codePointAt(0);
        const adv = (charWidth(t.face, ch) * t.size) / 1000;
        const wide = isWide(cp);
        const order = wide ? [env.cjk, env.latin] : env.unified ? [env.cjk, env.latin] : [env.latin, env.cjk];
        const font = ch === ' ' ? null : order.find((f) => f && f.has(cp));
        if (font) {
          flush();
          // centre the glyph in the advance the layout measured for it
          const own = (font.advanceOf(cp) / font.unitsPerEm) * t.size;
          d += font.pathData(cp, x + (adv - own) / 2, line.y, t.size);
          stats.outlinedGlyphs++;
        } else if (ch !== ' ') { if (!pendingText) pendingX = x; pendingText += ch; } else flush();
        x += adv;
      }
      flush();
    }
    fontsUsed.add(env.unified ? env.cjkName : env.latinName);
    const hidden = `<text${attr({ x: fmt(line.x), y: fmt(line.y), 'font-size': fmt(t.size), 'font-family': t.css, 'fill-opacity': 0, 'aria-hidden': live ? 'true' : undefined })}>${esc(line.text)}</text>`;
    return (d ? `<path d="${d}" fill="${color}"/>` : '') + live + (live ? '' : hidden);
  }

  function text(b, color, extra) {
    if (!b || !b.lines.length) return '';
    const t = theme.type[b.role];
    const align = b.align ?? 'left';
    return b.lines.map((l) => (t.mode === 'outline' ? outlineLine(l, t, color) : liveLine(l, t, color, align, extra))).join('');
  }

  // Frames are tinted by boundary type where the style says so (VPC, cluster, trust zone).
  const groupColorsOf = (g) => groupColors(theme, g);

  // ---------- pieces ----------
  const slotColor = (slot, c) => {
    const base = c.fill ?? col.paper;
    if (theme.fill.mode === 'none') return slot === 'ink' ? c.stroke : slot === 'accent' ? c.accent : col.paper;
    if (theme.fill.mode === 'pattern') return { fill: '#ececec', fill2: '#ffffff', fill3: '#cfcfcf', paper: col.paper, ink: c.stroke, accent: c.accent }[slot] ?? col.paper;
    return { fill: base, fill2: mix(base, col.paper, 0.5), fill3: mix(base, c.stroke, 0.24), paper: col.paper, ink: c.stroke, accent: c.accent }[slot] ?? col.paper;
  };
  function parts(list, c, id, widthScale = 1) {
    let out = '';
    list.forEach((p, i) => {
      const pid = `${id}:p${i}`;
      if (p.fill && p.fill !== 'none') out += pathEl(pathToD(p.d), { fill: slotColor(p.fill, c), stroke: 'none' });
      if (p.stroke) out += pen.stroke(p.d, { id: pid, color: p.accent ? c.accent : p.onAccent ? col.paper : c.stroke, width: theme.pen.width * (p.thin ? 0.6 : 0.85) * widthScale, single: true });
    });
    return out;
  }

  function compartmentSvg(n, c, width) {
    const comp = n.compartment;
    const id = `node:${n.id}`;
    const r = m.node.radius;
    const o = n.outline;
    let body = '';
    body += pathEl(pathToD(o.main), { fill: col.paper, stroke: 'none' });
    // Header tint band clipped to top of table
    const headerFill = c.fill ? mix(c.fill, col.paper, 0.25) : mix(c.stroke, col.paper, 0.88);
    const hh = Math.min(comp.headerH, n.h);
    const topBand = roundRectPath(n.x, n.y, n.w, hh, Math.min(r, hh / 2));
    body += pen.fill(topBand, { id: `${id}:hdr`, color: headerFill, mode: theme.fill.mode === 'pattern' ? 'solid' : undefined, paper: col.paper, lineColor: c.stroke });
    if (hh < n.h - r) {
      body += pathEl(`M${fmt(n.x)} ${fmt(n.y + hh - Math.min(r, hh / 2))}H${fmt(n.x + n.w)}V${fmt(n.y + hh)}H${fmt(n.x)}Z`, { fill: headerFill, stroke: 'none' });
    }
    body += pen.stroke(o.main, { id, color: c.stroke, width });
    if (comp.stereoBlock) body += text(comp.stereoBlock, noteColor(theme, c));
    if (comp.titleBlock) body += text(comp.titleBlock, c.text, { 'font-weight': 700 });
    if (comp.subBlock) body += text(comp.subBlock, noteColor(theme, c));
    for (const [si, sec] of comp.sections.entries()) {
      body += pen.stroke(polyPath([[n.x, sec.ruleY], [n.x + n.w, sec.ruleY]], false), { id: `${id}:rule${si}`, color: mix(c.stroke, col.paper, 0.35), width: Math.max(theme.minStroke, width * 0.72), single: true });
      for (const [ri, row] of sec.rows.entries()) {
        if (ri % 2 === 1 && theme.fill.mode === 'solid') {
          body += pathEl(`M${fmt(n.x + width)} ${fmt(n.y + row.yRel)}H${fmt(n.x + n.w - width)}V${fmt(n.y + row.yRel + row.h)}H${fmt(n.x + width)}Z`, { fill: mix(col.ink, col.paper, 0.965), stroke: 'none' });
        }
        if (row.kb) {
          const padK = 2.5 * theme.k;
          const isPk = /pk/i.test(row.keyBadge || '');
          const kBg = isPk ? mix(col.focal.stroke || c.stroke, col.paper, 0.84) : mix(c.stroke, col.paper, 0.88);
          const kFg = isPk ? (col.focal.stroke || c.stroke) : c.stroke;
          body += pathEl(pathToD(roundRectPath(row.kb.x - padK, row.kb.top - 1 * theme.k, row.kb.width + 2 * padK, row.kb.height + 2 * theme.k, 3 * theme.k)), { fill: kBg, stroke: 'none' });
          body += text(row.kb, kFg, { 'font-weight': 700 });
        }
        if (row.lb) body += text(row.lb, col.ink);
        if (row.rb) body += text(row.rb, col.muted);
        if (row.cb) body += `<g class="fig-col-note">${text(row.cb, noteColor(theme, { ...c, text: col.ink, fill: col.paper }))}</g>`;
      }
    }
    return body;
  }

  function nodeSvg(n) {
    const c = nodeColors(theme, n);
    const id = `node:${n.id}`;
    const width = theme.pen.width * (n.focal ? theme.node.focalWidth ?? 1.6 : 1) * (n.state === 'muted' ? 0.8 : 1);
    // Assumed elements (filled in for missing facts) are drawn dashed whatever their kind.
    const dash = n.assumed ? [4 * theme.k, 3 * theme.k] : n.kind === 'external' ? theme.node.externalDash : null;
    let body = '';
    // A focal node in a style that colours by meaning keeps its colour and gets a ring in the accent.
    if (n.focal && theme.node.halo && col.focal.mode === 'halo' && n.outline?.main && !n.compartment) {
      const o = 3.6 * theme.k;
      const ring = n.shape === 'rect' || n.shape === 'pill' || !n.shape ? roundRectPath(n.x - o, n.y - o, n.w + 2 * o, n.h + 2 * o, (n.shape === 'pill' ? n.h / 2 : m.node.radius) + o) : null;
      if (ring) body += pathEl(pathToD(ring), { fill: 'none', stroke: mix(col.focal.stroke ?? col.accent ?? c.stroke, col.paper, 0.55), 'stroke-width': fmt(2.6 * theme.k) });
    }
    if (n.compartment) {
      body += compartmentSvg(n, c, width);
    } else if (n.shape === 'icon') {
      body += parts(ICONS[n.icon.name](n.icon.x, n.icon.y, n.icon.s), c, id);
      body += text(n.label, c.text) + text(n.note, noteColor(theme, c));
    } else {
      const o = n.outline;
      (o.back || []).forEach((p, i) => { body += pen.fill(p, { id: `${id}:b${i}`, color: c.fill ?? col.paper, mode: theme.fill.mode === 'none' || !c.fill ? 'solid' : undefined, pattern: c.pattern, paper: col.paper, lineColor: c.stroke }) || pathEl(pathToD(p), { fill: col.paper }); body += pen.stroke(p, { id: `${id}:b${i}`, color: c.stroke, width: width * 0.85, single: true }); });
      const seeThrough = theme.fill.mode === 'none' || !c.fill || ['hachure', 'cross-hatch', 'highlight', 'dots', 'wash'].includes(theme.fill.mode);
      if (o.back?.length || (seeThrough && (theme.group.fill === 'tint' || theme.paper.pattern === 'none'))) {
        body += pathEl(pathToD(o.main), { fill: col.paper, stroke: 'none' });
      }
      body += pen.fill(o.main, { id, color: c.fill, pattern: c.pattern, paper: col.paper, lineColor: c.stroke });
      body += pen.stroke(o.main, { id, color: c.stroke, width, dash });
      for (const [i, p] of (o.extras || []).entries()) body += pen.stroke(p, { id: `${id}:x${i}`, color: c.stroke, width: width * 0.85, single: true });
      if (n.operator) for (const [i, s] of (operatorStrokes(n.operator, n.x + n.w / 2, n.y + n.h / 2, n.w / 2) || []).entries()) body += pen.stroke(s, { id: `${id}:op${i}`, color: c.text, width: theme.pen.width * 1.15, single: true });
      if (n.textBox && theme.node.plate && c.pattern && !['none', 'tone-1', 'tone-2'].includes(c.pattern)) {
        const tb = n.textBox, px = m.labelPad * 0.9, py = m.labelPad * 0.35;
        body += pathEl(pathToD(roundRectPath(tb.x - px, tb.y - py, tb.w + 2 * px, tb.h + 2 * py, 0)), { fill: col.paper, stroke: 'none' });
      }
      if (n.brandMark && n.brandBox) {
        body += renderBrandBadgeSvg(n.brandMark, n.brandBox.x, n.brandBox.y, n.brandBox.s, { dark: col.dark });
      } else if (n.roleIcon && n.roleIconBox && ROLE_ICONS[n.roleIcon]) {
        const b = n.roleIconBox;
        body += `<g class="fig-role-icon" data-icon="${n.roleIcon}">${parts(ROLE_ICONS[n.roleIcon](b.x, b.y, b.s), c, `${id}:ri`, 1.05)}</g>`;
      }
      body += text(n.label, c.text) + text(n.note, noteColor(theme, c));
    }
    if (n.assumed) {
      // "to be confirmed": a small question mark on the top-right corner.
      const s = m.badge * 1.05, bx = n.x + n.w - s * 0.55, by = n.y - s * 0.45;
      body += pathEl(pathToD(ellipsePath(bx + s / 2, by + s / 2, s * 0.62, s * 0.62)), { fill: col.paper, stroke: 'none' });
      body += `<g class="fig-assumed-mark">${parts(ROLE_ICONS.question(bx, by, s), { ...c, stroke: col.muted }, `${id}:q`, 0.95)}</g>`;
    }
    if (n.state && n.state !== 'muted' && BADGES[n.state]) {
      const s = m.badge;
      const { x: bx, y: by } = badgeBox(n, s, (scene.schema ?? 1) >= 2);
      const accent = col.states[n.state]?.accent ?? c.stroke;
      body += pathEl(pathToD(ellipsePath(bx + s / 2, by + s / 2, s * 0.68, s * 0.68)), { fill: col.paper, stroke: 'none' });
      body += parts(BADGES[n.state](bx, by, s), { ...c, accent, stroke: accent }, `${id}:badge`, 0.9);
    }
    const v2Attrs = (n.role ? ` data-role="${esc(n.role)}"` : '')
      + (n.brand ? ` data-brand="${esc(n.brand)}"` : '')
      + (n.drilldown ? ` data-drilldown="${esc(n.drilldown)}"` : '');
    return `<g id="${idSafe(`node-${n.id}`)}" class="fig-node" data-kind="${n.kind}"${n.state ? ` data-state="${n.state}"` : ''}${n.focal ? ' data-focal="true"' : ''}${n.assumed ? ' data-assumed="true"' : ''}${v2Attrs}>${body}</g>`;
  }

  function groupSvg(g) {
    const gc = groupColorsOf(g);
    const id = `group:${g.id}`;
    const frame = roundRectPath(g.x, g.y, g.w, g.h, m.group.radius);
    const isSecGroup = g.boundaryType === 'security-group' || g.boundaryType === 'trust-zone' || g.variant === 'security';
    const gStroke = isSecGroup ? (col.focal.stroke ?? gc.stroke) : gc.stroke;
    const gFill = g.variant === 'exception' ? mix(col.focal.stroke ?? gc.stroke, col.paper, 0.94) : gc.fill;
    let body = '';
    if (theme.group.fill === 'tint' && gFill) body += pathEl(pathToD(frame), { fill: gFill, stroke: 'none' });
    if (g.headerDividerY) {
      body += pen.stroke(polyPath([[g.x, g.headerDividerY], [g.x + g.w, g.headerDividerY]], false), { id: `${id}:hdr`, color: mix(gStroke, col.paper, 0.35), width: theme.group.width, single: true });
    }
    for (const [bi, br] of (g.branchDividers || []).entries()) {
      body += pen.stroke(polyPath([[g.x, br.y], [g.x + g.w, br.y]], false), { id: `${id}:br${bi}`, color: gStroke, width: theme.group.width * 0.85, dash: [4 * theme.k, 3 * theme.k], single: true });
      if (br.guardBlock) body += text(br.guardBlock, gc.text);
    }
    // A hairline style draws a group as a rule over it, unless its members
    // would be unclear that way (`closed`, screen only): then it gets a frame.
    if (theme.group.stroke === 'rule' && !g.closed) body += pen.stroke(polyPath([[g.x, g.y], [g.x + g.w, g.y]], false), { id, color: gStroke, width: theme.group.width, single: true });
    else if (theme.group.stroke !== 'none') {
      const useDash = theme.group.stroke === 'dashed' || isSecGroup || g.assumed || g.boundaryType === 'fragment' || (col.boundaries && DASHED_BOUNDARIES.has(g.boundaryType));
      body += pen.stroke(frame, { id, color: gStroke, width: theme.group.width * (g.boundaryType === 'trust-zone' ? 1.35 : 1), dash: useDash ? (theme.group.dash ?? [5 * theme.k, 3.5 * theme.k]) : null, single: true });
    }
    if (theme.group.titleStyle === 'chip' && g.title && g.titleRect) {
      // The group's name on a small tinted chip, like a tab on the frame.
      const r = g.titleRect, px = m.labelPad * 1.25, py = m.labelPad * 0.45;
      const chip = roundRectPath(r.x - px, r.y - py, r.w + 2 * px, r.h + 2 * py, Math.min(6 * theme.k, (r.h + 2 * py) / 2));
      body += pathEl(pathToD(chip), { fill: mix(gStroke, col.paper, col.dark ? 0.7 : 0.86), stroke: mix(gStroke, col.paper, 0.35), 'stroke-width': fmt(Math.max(theme.minStroke, 0.8 * theme.k)) });
    }
    body += text(g.title, isSecGroup ? gStroke : gc.text);
    if (g.assumed) {
      // "to be confirmed": the same question mark as on assumed boxes, after the title.
      const s = m.badge * 1.05;
      const r = g.titleRect ?? { x: g.x + m.group.pad, y: g.y + m.group.pad * 0.5, w: 0, h: s };
      const bx = r.x + r.w + m.labelPad * (theme.group.titleStyle === 'chip' ? 2.2 : 1), by = r.y + r.h / 2 - s / 2;
      body += `<g class="fig-assumed-mark">${parts(ROLE_ICONS.question(bx, by, s), { fill: col.paper, stroke: col.muted, text: col.muted }, `${id}:q`, 0.95)}</g>`;
    }
    const extraAttr = (g.boundaryType ? ` data-boundary="${esc(g.boundaryType)}"` : '') + (g.collapsible ? ' data-collapsible="true"' : '') + (g.assumed ? ' data-assumed="true"' : '');
    return `<g id="${idSafe(`group-${g.id}`)}" class="fig-group"${extraAttr}>${body}</g>`;
  }

  function headAt(e) {
    const poly = e.poly, total = polylineLength(poly);
    const tip = poly[poly.length - 1];
    const back = pointAlong(poly, Math.max(0, 1 - Math.min(m.arrow.len, total * 0.9) / (total || 1))).p;
    const l = dist(tip, back) || 1;
    return { tip, ux: (tip[0] - back[0]) / l, uy: (tip[1] - back[1]) / l };
  }

  // Shorten the drawn line so a filled head ends in a point, not a blunt cap.
  function trimmed(e, by) {
    const last = e.path[e.path.length - 1];
    const total = polylineLength(e.poly);
    if (by <= 0 || total <= by * 1.5) return e.path;
    if (last[0] === 'L') {
      const prev = e.path[e.path.length - 2];
      const p = [prev[prev.length - 2], prev[prev.length - 1]], q = [last[1], last[2]], l = dist(p, q);
      if (l > by + 0.5) return [...e.path.slice(0, -1), ['L', q[0] - ((q[0] - p[0]) / l) * by, q[1] - ((q[1] - p[1]) / l) * by]];
    }
    // curved end: rebuild from the sampled curve, stopping short
    const keep = total - by;
    const pts = [];
    const stepN = Math.max(6, Math.round(keep / (m.gap * 0.35)));
    for (let i = 0; i <= stepN; i++) pts.push(pointAlong(e.poly, (keep * i) / stepN / total).p);
    const out = [['M', pts[0][0], pts[0][1]]];
    for (let i = 0; i + 1 < pts.length; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      out.push(['C', p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]]);
    }
    return out;
  }

  function markerSvg(marker, tip, ux, uy, id, color, width) {
    // Crow's-foot ends read at a glance only when they are a little larger than an arrowhead.
    const crow = marker === 'one' || marker === 'zero-or-one' || marker === 'one-or-many' || marker === 'zero-or-many' ? (theme.edge.crowScale ?? 1) : 1;
    const len = m.arrow.len * crow, hw = (m.arrow.w / 2) * crow;
    const bx = tip[0] - ux * len, by = tip[1] - uy * len;
    const px = -uy, py = ux;
    switch (marker) {
      case 'none': return '';
      case 'triangle':
        return pen.solid(polyPath([tip, [bx + px * hw, by + py * hw], [bx - px * hw, by - py * hw]]), { color, width });
      case 'hollow-triangle': {
        const tri = polyPath([tip, [bx + px * hw * 1.15, by + py * hw * 1.15], [bx - px * hw * 1.15, by - py * hw * 1.15]]);
        return pathEl(pathToD(tri), { fill: col.paper, stroke: 'none' }) + pen.stroke(tri, { id: `${id}:ht`, color, width, single: true });
      }
      case 'filled-diamond': {
        const dLen = len * 1.45, mx = tip[0] - ux * (dLen / 2), my = tip[1] - uy * (dLen / 2), ex = tip[0] - ux * dLen, ey = tip[1] - uy * dLen;
        return pen.solid(polyPath([tip, [mx + px * hw * 0.95, my + py * hw * 0.95], [ex, ey], [mx - px * hw * 0.95, my - py * hw * 0.95]]), { color, width });
      }
      case 'hollow-diamond': {
        const dLen = len * 1.45, mx = tip[0] - ux * (dLen / 2), my = tip[1] - uy * (dLen / 2), ex = tip[0] - ux * dLen, ey = tip[1] - uy * dLen;
        const dia = polyPath([tip, [mx + px * hw * 0.95, my + py * hw * 0.95], [ex, ey], [mx - px * hw * 0.95, my - py * hw * 0.95]]);
        return pathEl(pathToD(dia), { fill: col.paper, stroke: 'none' }) + pen.stroke(dia, { id: `${id}:hd`, color, width, single: true });
      }
      case 'one': {
        const t1x = tip[0] - ux * (len * 0.45), t1y = tip[1] - uy * (len * 0.45);
        const t2x = tip[0] - ux * (len * 0.85), t2y = tip[1] - uy * (len * 0.85);
        return pen.stroke(polyPath([[t1x + px * hw * 0.85, t1y + py * hw * 0.85], [t1x - px * hw * 0.85, t1y - py * hw * 0.85]], false), { id: `${id}:c1`, color, width, single: true })
          + pen.stroke(polyPath([[t2x + px * hw * 0.85, t2y + py * hw * 0.85], [t2x - px * hw * 0.85, t2y - py * hw * 0.85]], false), { id: `${id}:c2`, color, width, single: true });
      }
      case 'zero-or-one': {
        const t1x = tip[0] - ux * (len * 0.4), t1y = tip[1] - uy * (len * 0.4);
        const cx0 = tip[0] - ux * (len * 1.05), cy0 = tip[1] - uy * (len * 1.05), cr = hw * 0.58;
        const circ = ellipsePath(cx0, cy0, cr, cr);
        return pen.stroke(polyPath([[t1x + px * hw * 0.85, t1y + py * hw * 0.85], [t1x - px * hw * 0.85, t1y - py * hw * 0.85]], false), { id: `${id}:zo1`, color, width, single: true })
          + pathEl(pathToD(circ), { fill: col.paper, stroke: 'none' }) + pen.stroke(circ, { id: `${id}:zoc`, color, width, single: true });
      }
      case 'one-or-many':
      case 'zero-or-many': {
        const base = [tip[0] - ux * (len * 0.95), tip[1] - uy * (len * 0.95)];
        let s = pen.stroke(polyPath([[tip[0] + px * hw, tip[1] + py * hw], base], false), { id: `${id}:cf1`, color, width, single: true })
          + pen.stroke(polyPath([[tip[0] - px * hw, tip[1] - py * hw], base], false), { id: `${id}:cf2`, color, width, single: true });
        if (marker === 'one-or-many') {
          const tx = tip[0] - ux * (len * 1.05), ty = tip[1] - uy * (len * 1.05);
          s += pen.stroke(polyPath([[tx + px * hw * 0.85, ty + py * hw * 0.85], [tx - px * hw * 0.85, ty - py * hw * 0.85]], false), { id: `${id}:cft`, color, width, single: true });
        } else {
          const cx0 = tip[0] - ux * (len * 1.38), cy0 = tip[1] - uy * (len * 1.38), cr = hw * 0.56;
          const circ = ellipsePath(cx0, cy0, cr, cr);
          s += pathEl(pathToD(circ), { fill: col.paper, stroke: 'none' }) + pen.stroke(circ, { id: `${id}:cfc`, color, width, single: true });
        }
        return s;
      }
      default: // 'open'
        return pen.stroke(polyPath([[bx - uy * hw, by + ux * hw], tip], false), { id: `${id}:h1`, color, width, single: true })
          + pen.stroke(polyPath([[bx + uy * hw, by - ux * hw], tip], false), { id: `${id}:h2`, color, width, single: true });
    }
  }

  function startAt(e) {
    const poly = e.poly, total = polylineLength(poly);
    const tip = poly[0];
    const fwd = pointAlong(poly, Math.min(1, Math.min(m.arrow.len, total * 0.9) / (total || 1))).p;
    const l = dist(tip, fwd) || 1;
    return { tip, ux: (tip[0] - fwd[0]) / l, uy: (tip[1] - fwd[1]) / l };
  }

  const hasMainLine = scene.edges.some((e) => e.main);
  function edgeSvg(e) {
    const id = `edge:${e.id}`;
    const isSec = e.kind === 'security';
    const isEmph = e.kind === 'emphasis';
    const isRet = e.kind === 'return';
    const mainLine = theme.edge.mainEmphasis && e.main;
    // With a main line drawn in the accent, the plain lines beside it step
    // back a little, so the eye follows the main line first.
    const secondary = theme.edge.mainEmphasis && hasMainLine && !e.main;
    const color = mainLine ? (col.accent ?? col.focal.stroke ?? col.ink)
      : e.channelColor ? e.channelColor
      : col.edgeKinds?.[e.kind] ? col.edgeKinds[e.kind]
      : isSec ? (col.states?.error?.accent ?? col.focal.stroke ?? col.line)
      : isEmph ? (col.focal.stroke ?? col.ink)
      : isRet ? col.muted
      : secondary ? mix(col.line, col.paper, 0.16)
      : col.line;
    const dash = e.dashOverride ?? theme.edge.dash?.[e.kind] ?? (isRet ? [4 * theme.k, 3 * theme.k] : null);
    const endMarker = e.endMarker ?? (e.kind === 'contains' ? 'none' : isRet || e.kind === 'async' && e.openHead ? 'open' : theme.edge.head);
    const startMarker = e.startMarker ?? 'none';
    const width = theme.edge.width * (mainLine ? 1.6 : isEmph ? 1.35 : isRet || secondary ? 0.9 : 1);
    let body = '';
    const trimEnd = endMarker === 'triangle' || endMarker === 'hollow-triangle' ? m.arrow.len * 0.82 : 0;
    const path = trimEnd > 0 ? trimmed(e, trimEnd) : e.path;
    body += pen.stroke(path, { id, color, width, dash, cap: dash ? 'butt' : undefined });
    if (startMarker !== 'none') {
      const s = startAt(e);
      body += markerSvg(startMarker, s.tip, s.ux, s.uy, `${id}:st`, color, width);
    }
    if (endMarker !== 'none') {
      const { tip, ux, uy } = headAt(e);
      body += markerSvg(endMarker, tip, ux, uy, id, color, width);
    }
    return `<g id="${idSafe(`edge-${e.id}`)}" class="fig-edge" data-kind="${e.kind}" data-from="${esc(e.from)}" data-to="${esc(e.to)}"${e.main ? ' data-main="true"' : ''}>${body}</g>`;
  }

  function edgeLabelSvg(e) {
    if (!e.labelBox) return '';
    const { rect, block: b, kind } = e.labelBox;
    let body = '';
    const pill = theme.edge.labelStyle === 'pill';
    if (kind === 'on' && pill) {
      // A bordered chip: the label reads as belonging to the line it sits on.
      const px = m.labelPad * 0.95, py = m.labelPad * 0.3;
      const h = rect.h + 2 * py;
      const tint = theme.edge.mainEmphasis && e.main ? mix(col.accent ?? col.line, col.paper, col.dark ? 0.82 : 0.93) : col.paper;
      const border = theme.edge.mainEmphasis && e.main ? mix(col.accent ?? col.line, col.paper, 0.55) : col.edgeKinds?.[e.kind] ? mix(col.edgeKinds[e.kind], col.paper, 0.55) : col.labelBorder ?? mix(col.line, col.paper, 0.6);
      body += pathEl(pathToD(roundRectPath(rect.x - px, rect.y - py, rect.w + 2 * px, h, Math.min(h / 2, 8 * theme.k))), { fill: tint, stroke: border, 'stroke-width': fmt(Math.max(theme.minStroke * 0.8, 0.85 * theme.k)) });
    } else if (kind === 'on') {
      const px = m.labelPad * 0.75, py = m.labelPad * 0.12;
      body += pathEl(pathToD(roundRectPath(rect.x - px, rect.y - py, rect.w + 2 * px, rect.h + 2 * py, Math.min(2 * theme.k, rect.h / 2))), { fill: col.paperAt?.(rect) ?? col.paper, stroke: 'none' });
    }
    const ink = pill && theme.edge.mainEmphasis && e.main ? (col.focal.text ?? col.ink) : pill && col.edgeKinds?.[e.kind] && e.kind !== 'feedback' && e.kind !== 'return' ? mix(col.edgeKinds[e.kind], col.ink, col.dark ? 0.15 : 0.25) : pill ? mix(col.ink, col.muted, 0.35) : col.ink;
    body += text(b, ink);
    return `<g id="${idSafe(`label-${e.id}`)}" class="fig-edge-label">${body}</g>`;
  }

  function noteSvg(n) {
    const accent = calloutColor(theme);
    let body = '';
    if (n.kind === 'tag') {
      const r = n.rect, shape = roundRectPath(r.x, r.y, r.w, r.h, r.h / 2);
      body += pathEl(pathToD(shape), { fill: col.focal.fill && col.focal.fill !== col.paper ? mix(col.focal.fill, col.paper, 0.35) : col.paper, stroke: 'none' });
      body += pen.stroke(shape, { id: `note:${n.id}`, color: accent, width: theme.pen.width * 0.8, single: true });
      body += text(n.block, accent);
    } else {
      const [a, b] = n.leader;
      const l = dist(a, b) || 1, ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
      const gapA = m.labelPad * 0.9, r = Math.max(theme.pen.width * 1.05, 1.1 * theme.k);
      const start = [a[0] + ux * Math.min(gapA, l * 0.3), a[1] + uy * Math.min(gapA, l * 0.3)];
      const end = [b[0] - ux * r * 0.6, b[1] - uy * r * 0.6];
      body += pen.stroke(polyPath([start, end], false), { id: `note:${n.id}`, color: accent, width: Math.max(theme.pen.width * 0.72, theme.minStroke), single: true });
      body += pathEl(pathToD(ellipsePath(b[0], b[1], r, r)), { fill: accent, stroke: 'none' });
      body += text(n.block, accent);
    }
    return `<g id="${idSafe(n.id)}" class="fig-note" data-at="${esc(n.at)}">${body}</g>`;
  }

  // Background behind edge labels: the innermost tinted frame, if any.
  if (theme.group.fill === 'tint') {
    col.paperAt = (rect) => {
      const cxv = rect.x + rect.w / 2, cyv = rect.y + rect.h / 2;
      const inside = scene.groups.filter((g) => cxv > g.x && cxv < g.x + g.w && cyv > g.y && cyv < g.y + g.h).sort((a, b) => b.depth - a.depth)[0];
      return inside ? groupColorsOf(inside).fill ?? col.paper : col.paper;
    };
  } else col.paperAt = null;

  // ---------- assemble ----------
  const W = scene.width, H = scene.height;
  let bg = '';
  if (!transparent) bg += `<rect id="fig-paper" width="${fmt(W)}" height="${fmt(H)}" fill="${col.paper}"/>`;
  if (theme.paper.pattern === 'grid' && theme.paper.step > 0) {
    let d = '';
    const s = theme.paper.step;
    for (let x = s / 2; x < W; x += s) d += `M${fmt(x)} 0V${fmt(H)}`;
    for (let y = s / 2; y < H; y += s) d += `M0 ${fmt(y)}H${fmt(W)}`;
    bg += pathEl(d, { id: 'fig-paper-grid', fill: 'none', stroke: theme.paper.color, 'stroke-width': fmt(theme.paper.width) });
  } else if (theme.paper.pattern === 'dots' && theme.paper.step > 0) {
    let d = '';
    const s = theme.paper.step;
    for (let y = s / 2; y < H; y += s) for (let x = s / 2; x < W; x += s) d += `M${fmt(x)} ${fmt(y)}h0.01`;
    bg += pathEl(d, { id: 'fig-paper-grid', fill: 'none', stroke: theme.paper.color, 'stroke-width': fmt(theme.paper.width * 2), 'stroke-linecap': 'round' });
  }
  function lifelineSvg(l) {
    const c = nodeColors(theme, { kind: l.kind || 'module', state: null, focal: false });
    const id = `lifeline:${l.id}`;
    const hdr = l.header;
    const r = m.node.radius;
    const hdrShape = roundRectPath(hdr.x, hdr.y, hdr.w, hdr.h, r);
    let body = '';
    body += pen.stroke(polyPath([[l.x, l.y0], [l.x, l.y1]], false), { id: `${id}:stem`, color: mix(col.line, col.paper, 0.25), width: Math.max(theme.minStroke, theme.edge.width * 0.9), dash: [5 * theme.k, 4 * theme.k], single: true });
    for (const [ai, act] of (l.activations || []).entries()) {
      const actPath = roundRectPath(act.x, act.y, act.w, act.h, 2 * theme.k);
      body += pathEl(pathToD(actPath), { fill: c.fill ? mix(c.fill, c.stroke, 0.18) : mix(c.stroke, col.paper, 0.8), stroke: 'none' });
      body += pen.stroke(actPath, { id: `${id}:act${ai}`, color: c.stroke, width: theme.pen.width * 0.85, single: true });
    }
    body += pathEl(pathToD(hdrShape), { fill: col.paper, stroke: 'none' });
    body += pen.fill(hdrShape, { id, color: c.fill, pattern: c.pattern, paper: col.paper, lineColor: c.stroke });
    body += pen.stroke(hdrShape, { id, color: c.stroke, width: theme.pen.width });
    if (l.brandMark && l.brandBox) body += renderBrandBadgeSvg(l.brandMark, l.brandBox.x, l.brandBox.y, l.brandBox.s, { dark: col.dark });
    body += text(l.labelBlock, c.text) + text(l.noteBlock, noteColor(theme, c));
    return `<g id="${idSafe(`node-${l.id}`)}" class="fig-node fig-lifeline" data-kind="${l.kind || 'module'}"${l.role ? ` data-role="${esc(l.role)}"` : ''}>${body}</g>`;
  }

  function timeAxisSvg(ax) {
    if (!ax) return '';
    let body = '';
    // The axis line, broken where a quiet stretch is cut out: two slanted
    // strokes, a faint band through the lanes and the time it leaves out.
    const brk = [...(ax.breaks || [])].sort((a, b) => a.x0 - b.x0);
    let from = ax.x;
    const segs = [];
    for (const b of brk) { segs.push([from, b.x0]); from = b.x1; }
    segs.push([from, ax.x + ax.w]);
    segs.forEach(([a, b], i) => { if (b > a) body += pen.stroke(polyPath([[a, ax.y], [b, ax.y]], false), { id: i ? `axis:main${i}` : 'axis:main', color: col.line, width: theme.pen.width, single: true }); });
    for (const [bi, b] of brk.entries()) {
      const k = theme.k, hh = 5 * k;
      if (ax.gridH) body += pathEl(`M${fmt(b.x0)} ${fmt(ax.y)}H${fmt(b.x1)}V${fmt(ax.y + ax.gridH)}H${fmt(b.x0)}Z`, { fill: mix(col.line, col.paper, 0.93), stroke: 'none' });
      for (const [si, x] of [b.x0, b.x1].entries()) body += pen.stroke(polyPath([[x - 2.5 * k, ax.y + hh], [x + 2.5 * k, ax.y - hh]], false), { id: `axis:br${bi}:${si}`, color: col.line, width: theme.pen.width, single: true });
      if (b.labelBlock) body += text(b.labelBlock, col.muted);
    }
    for (const [ti, tk] of (ax.ticks || []).entries()) {
      if (ax.gridH) {
        body += pathEl(`M${fmt(tk.x)} ${fmt(ax.y)}V${fmt(ax.y + ax.gridH)}`, { fill: 'none', stroke: mix(col.line, col.paper, 0.75), 'stroke-width': fmt(Math.max(0.5, theme.minStroke)), 'stroke-dasharray': `${fmt(3 * theme.k)} ${fmt(4 * theme.k)}` });
      }
      body += pen.stroke(polyPath([[tk.x, ax.y - 4 * theme.k], [tk.x, ax.y + 4 * theme.k]], false), { id: `axis:tk${ti}`, color: col.line, width: theme.pen.width * 0.85, single: true });
      if (tk.labelBlock) body += text(tk.labelBlock, col.muted);
    }
    return `<g id="fig-time-axis" class="fig-axis">${body}</g>`;
  }

  function spanBarSvg(s) {
    const c = nodeColors(theme, { kind: s.kind || 'module', colorClass: s.colorClass, state: s.error ? 'error' : s.critical ? 'trainable' : null, focal: !!s.critical });
    const id = `span:${s.id}`;
    const bar = roundRectPath(s.x, s.y, Math.max(s.w, 3 * theme.k), s.h, Math.min(4 * theme.k, s.h / 2));
    const fillCol = s.error ? (col.states?.error?.fill ?? mix('#dc2626', col.paper, 0.78))
      : s.isParent ? mix(c.stroke, col.paper, 0.84)
      : (c.fill ?? mix(c.stroke, col.paper, 0.76));
    const strokeCol = s.error ? (col.states?.error?.accent ?? '#dc2626')
      : s.critical ? (col.focal.stroke ?? c.stroke)
      : c.stroke;
    let body = '';
    if (s.rowBg) {
      body += pathEl(`M${fmt(s.rowBg.x)} ${fmt(s.rowBg.y)}H${fmt(s.rowBg.x + s.rowBg.w)}V${fmt(s.rowBg.y + s.rowBg.h)}H${fmt(s.rowBg.x)}Z`, { fill: mix(col.ink, col.paper, 0.97), stroke: 'none' });
    }
    if (s.treeGuide) {
      body += pathEl(pathToD(s.treeGuide), { fill: 'none', stroke: mix(col.line, col.paper, 0.45), 'stroke-width': fmt(Math.max(0.7, theme.minStroke)) });
    }
    body += pen.fill(bar, { id, color: fillCol, paper: col.paper, lineColor: strokeCol });
    body += pen.stroke(bar, { id, color: strokeCol, width: theme.pen.width * (s.critical ? 1.55 : 0.95), single: true });
    if (s.nameBlock) body += text(s.nameBlock, col.ink);
    if (s.serviceBlock) body += text(s.serviceBlock, col.muted);
    if (s.durBlock) body += text(s.durBlock, s.critical ? strokeCol : col.ink, s.critical ? { 'font-weight': 700 } : undefined);
    return `<g id="${idSafe(`node-${s.id}`)}" class="fig-node fig-span" data-kind="${s.kind || 'module'}"${s.service ? ` data-role="${esc(s.service)}"` : ''}${s.critical ? ' data-focal="true" data-critical="true"' : ''}>${body}</g>`;
  }

  function decorSvg(d, idx) {
    if (d.kind === 'line') {
      return pen.stroke(polyPath([d.a, d.b], false), { id: `decor:${idx}`, color: d.color || col.line, width: d.width || theme.pen.width, dash: d.dash || null, single: true });
    }
    if (d.kind === 'curve') {
      return pen.stroke(d.path, { id: `decor:${idx}`, color: d.color || col.line, width: d.width || theme.pen.width, single: true });
    }
    if (d.kind === 'rect') {
      const p = roundRectPath(d.x, d.y, d.w, d.h, d.r || 0);
      return (d.fill ? pathEl(pathToD(p), { fill: d.fill, stroke: 'none' }) : '')
        + (d.stroke ? pen.stroke(p, { id: `decor:${idx}`, color: d.stroke, width: d.width || theme.pen.width, dash: d.dash || null, single: true }) : '');
    }
    return '';
  }

  const groups = [...scene.groups].sort((a, b) => a.depth - b.depth || a.index - b.index).map(groupSvg).join('');
  const decors = (scene.decors || []).map(decorSvg).join('');
  const axis = scene.timeAxis ? timeAxisSvg(scene.timeAxis) : '';
  const lifelines = (scene.lifelines || []).map(lifelineSvg).join('');
  const spans = (scene.spanBars || []).map(spanBarSvg).join('');
  const edges = scene.edges.map(edgeSvg).join('');
  const labels = scene.edges.map(edgeLabelSvg).join('');
  const nodes = scene.nodes.map(nodeSvg).join('');
  const notes = scene.notes.map(noteSvg).join('');
  const texts = scene.texts.map((t) => `<g id="${idSafe(`text-${t.id}`)}" class="fig-text">${text(t.block, t.color === 'muted' ? col.muted : col.ink, t.bold ? { 'font-weight': 700 } : undefined)}</g>`).join('');
  const legend = scene.legend ? legendSvg(scene.legend, theme, { text, pen, parts, roleIcons: ROLE_ICONS, markerSvg }) : '';
  const unit = scene.unit === 'pt' ? 'pt' : '';
  const title = fig?.title ? `<title>${esc(stripMathToPlain(fig.title))}</title>` : '';
  const desc = fig ? `<desc>${esc(describe(fig))}</desc>` : '';
  const extraLayers = (decors ? `<g id="fig-decors">${decors}</g>` : '')
    + axis
    + (lifelines ? `<g id="fig-lifelines">${lifelines}</g>` : '')
    + (spans ? `<g id="fig-spans">${spans}</g>` : '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(W)}${unit}" height="${fmt(H)}${unit}" viewBox="0 0 ${fmt(W)} ${fmt(H)}" role="img"${lang ? ` xml:lang="${lang}"` : ''} data-style="${theme.id}">`
    + `${title}${desc}${bg}<g id="fig-groups">${groups}</g>${extraLayers}<g id="fig-edges">${edges}</g><g id="fig-edge-labels">${labels}</g><g id="fig-nodes">${nodes}</g><g id="fig-notes">${notes}</g><g id="fig-texts">${texts}</g>${legend}</svg>`;
  return { svg, maxDisplacement: round(pen.state.maxDisp, 3), fonts: [...fontsUsed].filter(Boolean), ...stats };
}

// One paragraph a screen reader can read instead of the picture.
export function describe(fig) {
  const nodesList = fig.nodes || [];
  const edgesList = fig.edges || [];
  const groupsList = fig.groups || [];
  const name = (id) => fig.nodeById?.get(id)?.label ?? fig.groupById?.get(id)?.label ?? id;
  const parts = [`${nodesList.length} nodes: ${nodesList.map((n) => stripMathToPlain(n.label || n.id)).join('; ')}.`];
  if (edgesList.length) parts.push(`Connections: ${edgesList.map((e) => `${stripMathToPlain(name(e.from))} → ${stripMathToPlain(name(e.to))}${e.label ? ` (${stripMathToPlain(e.label)})` : ''}`).join('; ')}.`);
  if (groupsList.length) parts.push(`Groups: ${groupsList.map((g) => `${stripMathToPlain(g.label || g.id)} [${(g.members || []).map((m) => stripMathToPlain(name(m))).join(', ')}]`).join('; ')}.`);
  return parts.join(' ');
}
