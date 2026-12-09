// The legend: one row (or a few) under the figure that names every encoding
// the figure actually uses — the colour of each kind of box, each line style,
// the main-path numbers, the focus ring, "to be confirmed" — with how many of
// each there are. Nothing is listed that is not drawn, so the legend can never
// introduce a fact; tests hold it to that.
import { nodeColors, colorKey } from './style.mjs';
import { mix } from './color.mjs';
import { block } from './measure.mjs';
import { setLines } from './labels.mjs';
import { roleClassOf, roleClassName, roleClassIcon, FIGURE_CLASSES } from '../core/roles.mjs';
import { pathToD, roundRectPath, polyPath, ellipsePath, fmt, round } from './util.mjs';
import { pathEl } from './pens.mjs';

const KIND_NAMES = {
  module: ['模块', 'Module'], data: ['数据', 'Data'], store: ['存储', 'Store'], actor: ['角色', 'Actor'],
  decision: ['判断', 'Decision'], event: ['事件', 'Event'], external: ['外部', 'External'], operator: ['运算', 'Operator'],
  artifact: ['产物', 'Artifact'], control: ['网关/安全', 'Gateway / security'],
};
const EDGE_NAMES = {
  flow: ['调用/流向', 'Call / flow'], async: ['异步', 'Async'], security: ['安全/鉴权', 'Security'], feedback: ['回路', 'Loop back'],
  return: ['返回', 'Return'], skip: ['跳过', 'Skip'], contains: ['包含', 'Contains'], emphasis: ['强调', 'Emphasis'],
};
// A plain line means different things in different figures.
const FLOW_NAMES = {
  lifecycle: ['状态转移', 'Transition'], workflow: ['流转', 'Flow'], sequence: ['请求/调用', 'Call'], dataflow: ['数据流', 'Data flow'],
  pipeline: ['流向', 'Flow'], erd: ['关系', 'Relationship'], class: ['继承/关联', 'Inheritance / association'], timeline: ['因果', 'Leads to'],
};
// Dashed lines too: an optional relation in an ER diagram, a realization or
// dependency in a class diagram.
const ASYNC_NAMES = { erd: ['可选关系（可为空）', 'Optional relation'], class: ['实现/依赖', 'Realization / dependency'], sequence: ['异步消息', 'Async message'] };
const WORDS = {
  title: ['图例', 'Legend'], main: ['①② 主线顺序', '①② main path, in order'], focal: ['重点', 'Focus'],
  assumed: ['待确认（推测补全）', 'Assumed, to confirm'], error: ['出错/超时', 'Error / timeout'], critical: ['★ 关键路径', '★ Critical path'],
  pii: ['含个人信息', 'Contains PII'], trainable: ['可训练', 'Trainable'], frozen: ['冻结', 'Frozen'], active: ['活跃', 'Active'],
  retry: ['重试', 'Retry'],
};
const say = (pair, lang) => (lang === 'zh' ? pair[0] : pair[1]);

// Default: on for screen media (the web group), off elsewhere; `legend: true`
// or `false` in the structure file decides.
export function legendWanted(raw, medium) {
  if (raw?.legend === false) return false;
  if (raw?.legend === true) return true;
  // On by default on screen canvases (the reader, the wide doc canvas);
  // print and slide media keep their figures bare unless asked.
  return !!medium?.unbounded && (medium.group === 'web' || medium.group === 'doc');
}

// What the figure encodes, as legend entries with resolved colours.
export function legendEntries(scene, theme, fig, lang) {
  const col = theme.colors;
  const nodes = [];
  const groups = new Map();
  const add = (key, make) => { if (!groups.has(key)) groups.set(key, { ...make(), count: 0, names: new Set() }); const g = groups.get(key); g.count++; return g; };
  // Boxes: one entry per colour family (and per diamond, which is a shape of its own).
  const boxes = [...scene.nodes.filter((n) => !n.compartment && n.shape !== 'icon' && !n.pseudo), ...(scene.lifelines ?? []).map((l) => ({ ...l, shape: 'rect' }))];
  for (const n of boxes) {
    const plain = { ...n, focal: false, state: null };
    const key = `${colorKey(theme, plain)}|${n.shape === 'diamond' ? 'diamond' : 'box'}`;
    const own = roleClassOf(plain);
    const cls = col.classes || FIGURE_CLASSES.has(own) ? own : null;
    const g = add(key, () => {
      const c = nodeColors(theme, plain);
      return { type: 'node', shape: n.shape === 'diamond' ? 'diamond' : n.shape === 'circle' ? 'circle' : n.shape === 'pill' ? 'pill' : 'rect', fill: c.fill ?? col.paper, stroke: c.stroke, icon: theme.node.roleIcon && cls ? roleClassIcon(cls) : null,
        label: cls && (col.classes?.[cls] || FIGURE_CLASSES.has(cls)) ? roleClassName(cls, lang) : say(KIND_NAMES[n.kind] ?? KIND_NAMES.module, lang) };
    });
    g.names.add(n.id);
  }
  for (const g of groups.values()) nodes.push(g);
  const out = nodes.length >= 2 ? nodes : [];

  // Waterfall spans: their colour says which service they belong to.
  if (scene.spanBars?.length) {
    const svc = new Map();
    for (const s of scene.spanBars) {
      const name = s.service || null;
      if (!name) continue;
      if (!svc.has(name)) { const c = nodeColors(theme, { kind: s.kind || 'module', colorClass: s.colorClass }); svc.set(name, { type: 'node', shape: 'bar', fill: c.fill ?? mix(c.stroke, col.paper, 0.76), stroke: c.stroke, label: name, count: 0 }); }
      svc.get(name).count++;
    }
    // Services sharing a colour read as one entry.
    const byColor = new Map();
    for (const e of svc.values()) { const k = e.stroke; if (!byColor.has(k)) byColor.set(k, { ...e, labels: [] }); const b = byColor.get(k); b.labels.push(e.label); if (b !== e) b.count += e.count; }
    const list = [...byColor.values()].map((b) => ({ ...b, label: b.labels.slice(0, 3).join(' · ') + (b.labels.length > 3 ? ' …' : '') }));
    if (list.length >= 2) out.push(...list);
    const errors = scene.spanBars.filter((s) => s.error).length;
    if (errors) out.push({ type: 'node', shape: 'bar', fill: col.states?.error?.fill ?? mix('#dc2626', col.paper, 0.78), stroke: col.states?.error?.accent ?? '#dc2626', label: say(WORDS.error, lang), count: errors, mark: '!' });
    const crit = scene.spanBars.filter((s) => s.critical).length;
    if (crit) out.push({ type: 'text', glyph: '★', color: col.focal.stroke ?? col.ink, label: say(WORDS.critical, lang).replace(/^★\s*/, ''), count: crit });
  }

  // Lines: listed once any line differs from the plain one.
  const kinds = new Map();
  const channels = new Map();
  for (const e of scene.edges ?? []) {
    if (e.pseudo || (theme.edge.mainEmphasis && e.main)) continue;
    // A line in a channel's colour is listed under its channel.
    if (e.channelColor && e.kind === 'flow') { const c = channels.get(e.channel) ?? channels.set(e.channel, { color: e.channelColor, count: 0 }).get(e.channel); c.count++; continue; }
    kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
  }
  for (const m of scene.messages ?? []) kinds.set(m.kind, (kinds.get(m.kind) ?? 0) + 1);
  const mainCount = (scene.edges ?? []).filter((e) => theme.edge.mainEmphasis && e.main && !e.pseudo).length;
  if (kinds.size >= 2 || [...kinds.keys()].some((k) => k !== 'flow') || mainCount) {
    for (const [kind, count] of [...kinds].sort((a, b) => edgeOrder(a[0]) - edgeOrder(b[0]))) {
      const name = (kind === 'flow' && FLOW_NAMES[fig?.kind]) || (kind === 'async' && ASYNC_NAMES[fig?.kind]) || EDGE_NAMES[kind] || [kind, kind];
      out.push({ type: 'edge', kind, count, label: say(name, lang), ...edgeLook(theme, kind, mainCount > 0) });
    }
  }
  for (const [name, c] of channels) out.push({ type: 'edge', kind: 'channel', count: c.count, label: name, color: c.color, width: theme.edge.width, dash: null });
  if (mainCount) out.push({ type: 'edge', kind: 'main', count: mainCount, label: say(theme.edge.numberMain ? WORDS.main : [WORDS.main[0].replace(/^①②\s*/, ''), WORDS.main[1].replace(/^①②\s*/, '')], lang), color: col.accent ?? col.focal.stroke ?? col.ink, width: theme.edge.width * 1.6, dash: null });

  // Marks on boxes.
  const focal = scene.nodes.filter((n) => n.focal).length;
  if (focal && (out.length || theme.node.halo)) {
    const c = theme.node.halo && col.focal.mode === 'halo' ? { fill: col.paper, stroke: mix(col.focal.stroke ?? col.accent, col.paper, 0.4), halo: true } : nodeColors(theme, { kind: 'module', focal: true });
    out.push({ type: 'node', shape: 'rect', fill: c.fill ?? col.paper, stroke: c.stroke, halo: !!c.halo, label: say(WORDS.focal, lang), count: focal });
  }
  const assumed = scene.nodes.filter((n) => n.assumed).length + (scene.groups ?? []).filter((g) => g.assumed).length;
  if (assumed) out.push({ type: 'node', shape: 'rect', fill: col.paper, stroke: col.muted, dash: true, mark: '?', label: say(WORDS.assumed, lang), count: assumed });
  const states = new Map();
  for (const n of scene.nodes) if (n.state && n.state !== 'muted') states.set(n.state, (states.get(n.state) ?? 0) + 1);
  for (const [st, count] of states) {
    const word = st === 'trainable' && fig?.kind === 'dataflow' ? WORDS.pii : WORDS[st];
    if (word) out.push({ type: 'badge', state: st, count, color: col.states?.[st]?.accent ?? col.ink, label: say(word, lang) });
  }
  return out;
}

const edgeOrder = (k) => ['flow', 'async', 'return', 'security', 'feedback', 'skip', 'contains', 'emphasis'].indexOf(k) + 1 || 99;

// As the renderer draws it: beside a main line, plain lines step back a little.
function edgeLook(theme, kind, besideMain = false) {
  const col = theme.colors;
  const isRet = kind === 'return';
  const soft = besideMain && !!theme.edge.mainEmphasis && !col.edgeKinds?.[kind] && !['security', 'emphasis', 'return'].includes(kind);
  const color = col.edgeKinds?.[kind] ?? (kind === 'security' ? col.states?.error?.accent ?? col.line : kind === 'emphasis' ? col.focal.stroke ?? col.ink : isRet ? col.muted : soft ? mix(col.line, col.paper, 0.16) : col.line);
  const dash = theme.edge.dash?.[kind] ?? (isRet ? [4 * theme.k, 3 * theme.k] : null);
  return { color, dash, width: theme.edge.width * (kind === 'emphasis' ? 1.35 : soft || isRet ? 0.9 : 1) };
}

// Entries laid out in rows under the figure, starting at (x, y).
export function placeLegend(entries, theme, lang, { x, y, maxWidth, stats = [] }) {
  if (!entries.length && !stats.length) return null;
  const k = theme.k, m = theme.m;
  const sw = 20 * k, sh = 12 * k, gapIn = 6 * k, gapOut = 18 * k, rowGap = 9 * k;
  const faceOf = (b) => theme.type[b.role].face;
  // Key facts computed from the data (total time, where it went, impact window)
  // come first, as chips; the legend rows follow.
  const chips = [];
  let sy = y;
  if (stats.length) {
    const padX = 8 * k, padY = 4 * k;
    let cx = x, rowH = 0;
    for (const st of stats) {
      const lb = block(theme, 'note', st.label, { maxLines: 1 });
      const vb = block(theme, 'note', st.value, { maxLines: 2, maxWidth: Math.max(200 * k, maxWidth - lb.width - 3 * padX) });
      const w = padX + lb.width + gapIn + vb.width * 1.05 + padX, h = Math.max(lb.height, vb.height) + 2 * padY;
      if (cx > x && cx + w > x + maxWidth) { cx = x; sy += rowH + rowGap; rowH = 0; }
      const rect = { x: cx, y: sy, w, h };
      setLines(lb, faceOf(lb), cx + padX, sy + (h - lb.height) / 2, 'left');
      setLines(vb, faceOf(vb), cx + padX + lb.width + gapIn, sy + (h - vb.height) / 2, 'left');
      chips.push({ rect, labelBlock: lb, valueBlock: vb });
      cx += w + gapIn * 1.5; rowH = Math.max(rowH, h);
    }
    sy += rowH + (entries.length ? rowGap * 1.4 : 0);
  }
  if (!entries.length) {
    const w = Math.max(...chips.map((c) => c.rect.x + c.rect.w)) - x;
    return { x, y, w, h: sy - y, title: null, items: [], chips, lineH: 0 };
  }
  y = sy;
  const top0 = chips.length ? chips[0].rect.y : y;
  const title = block(theme, 'group', say(WORDS.title, lang), { maxLines: 1 });
  const items = entries.map((e) => {
    const label = block(theme, 'note', e.label, { maxLines: 1, maxWidth: m.node.maxTextW * 2.2 });
    const count = e.count > 0 ? block(theme, 'note', String(e.count), { maxLines: 1 }) : null;
    const swW = e.type === 'edge' ? sw * 1.35 : e.type === 'text' ? Math.max(sh, label.height) : sw;
    const w = swW + gapIn + label.width + (count ? gapIn * 0.8 + count.width + 8 * k : 0);
    return { ...e, labelBlock: label, countBlock: count, swW, w };
  });
  const lineH = Math.max(sh, items[0].labelBlock.height, title.height);
  let cx = x + title.width + gapOut, cy = y, width = cx - x;
  const rows = [[]];
  for (const it of items) {
    if (cx + it.w > x + maxWidth && rows[rows.length - 1].length) { rows.push([]); cx = x + title.width + gapOut; cy += lineH + rowGap; }
    it.x = cx; it.y = cy; rows[rows.length - 1].push(it);
    cx += it.w + gapOut; width = Math.max(width, cx - gapOut - x);
  }
  setLines(title, faceOf(title), x, y + (lineH - title.height) / 2, 'left');
  for (const it of items) {
    const mid = it.y + lineH / 2;
    it.swatch = { x: it.x, y: mid - sh / 2, w: it.swW, h: sh };
    setLines(it.labelBlock, faceOf(it.labelBlock), it.x + it.swW + gapIn, mid - it.labelBlock.height / 2, 'left');
    if (it.countBlock) setLines(it.countBlock, faceOf(it.countBlock), it.x + it.swW + gapIn + it.labelBlock.width + gapIn * 0.8 + 4 * k, mid - it.countBlock.height / 2, 'left');
  }
  const height = cy + lineH - top0;
  for (const c of chips) width = Math.max(width, c.rect.x + c.rect.w - x);
  return { x, y: top0, w: width, h: height, title, items, chips, lineH };
}

export function shiftLegend(lg, dx, dy) {
  if (!lg) return;
  lg.x += dx; lg.y += dy;
  const sb = (b) => { if (!b) return; b.x += dx; b.top += dy; if (b.cx != null) b.cx += dx; for (const l of b.lines) { l.x += dx; l.y += dy; } };
  sb(lg.title);
  for (const c of lg.chips ?? []) { c.rect.x += dx; c.rect.y += dy; sb(c.labelBlock); sb(c.valueBlock); }
  for (const it of lg.items) { it.x += dx; it.y += dy; it.swatch.x += dx; it.swatch.y += dy; sb(it.labelBlock); sb(it.countBlock); }
}

// Drawing, with the renderer's own text and pen so outlines and hand styles match.
export function legendSvg(lg, theme, { text, pen, parts, roleIcons, markerSvg }) {
  const col = theme.colors, k = theme.k;
  let body = '';
  for (const c of lg.chips ?? []) {
    const r = c.rect;
    body += `<g class="fig-insight">${pathEl(pathToD(roundRectPath(r.x, r.y, r.w, r.h, Math.min(6 * k, r.h / 2))), { fill: mix(col.ink, col.paper, col.dark ? 0.88 : 0.955), stroke: mix(col.ink, col.paper, col.dark ? 0.7 : 0.82), 'stroke-width': fmt(Math.max(0.6, theme.minStroke)) })}${text(c.labelBlock, col.muted)}${text(c.valueBlock, col.ink, { 'font-weight': 700 })}</g>`;
  }
  if (lg.title) body += text(lg.title, col.muted, { 'font-weight': 700 });
  for (const [i, it] of lg.items.entries()) {
    const s = it.swatch;
    let sw = '';
    if (it.type === 'edge') {
      const y = s.y + s.h / 2, x0 = s.x, x1 = s.x + s.w;
      sw += pen.stroke(polyPath([[x0, y], [x1 - theme.m.arrow.len * 0.7, y]], false), { id: `legend:${i}`, color: it.color, width: it.width, dash: it.dash, cap: it.dash ? 'butt' : undefined, single: true });
      sw += markerSvg(it.kind === 'return' ? 'open' : theme.edge.head, [x1, y], 1, 0, `legend:${i}:h`, it.color, it.width);
    } else if (it.type === 'text') {
      sw += `<text x="${fmt(s.x)}" y="${fmt(s.y + s.h * 0.9)}" font-size="${fmt(s.h * 1.15)}" fill="${it.color}">${it.glyph}</text>`;
    } else if (it.type === 'badge') {
      sw += pathEl(pathToD(ellipsePath(s.x + s.h / 2, s.y + s.h / 2, s.h * 0.45, s.h * 0.45)), { fill: it.color, stroke: 'none' });
    } else {
      const shape = it.shape === 'diamond'
        ? polyPath([[s.x + s.w / 2, s.y - 1 * k], [s.x + s.w, s.y + s.h / 2], [s.x + s.w / 2, s.y + s.h + 1 * k], [s.x, s.y + s.h / 2]])
        : it.shape === 'circle' ? ellipsePath(s.x + s.w / 2, s.y + s.h / 2, s.h / 2, s.h / 2)
        : roundRectPath(s.x, s.y, s.w, s.h, it.shape === 'bar' ? s.h / 3 : it.shape === 'pill' ? s.h / 2 : Math.min(4 * k, s.h / 2));
      if (it.halo) sw += pathEl(pathToD(roundRectPath(s.x - 2.5 * k, s.y - 2.5 * k, s.w + 5 * k, s.h + 5 * k, 5 * k)), { fill: 'none', stroke: it.stroke, 'stroke-width': fmt(2 * k) });
      sw += pathEl(pathToD(shape), { fill: it.fill, stroke: 'none' });
      sw += pen.stroke(shape, { id: `legend:${i}`, color: it.stroke, width: theme.pen.width, dash: it.dash ? [3 * k, 2.5 * k] : null, single: true });
      if (it.mark === '?') sw += parts(roleIcons.question(s.x + s.w - s.h * 0.55, s.y - s.h * 0.45, s.h * 0.9), { stroke: col.muted, fill: col.paper, accent: col.muted }, `legend:${i}:q`, 0.8);
    }
    let txt = text(it.labelBlock, col.ink);
    if (it.countBlock) {
      const cb = it.countBlock, px = 4 * k;
      txt += pathEl(pathToD(roundRectPath(cb.x - px, cb.top - 0.5 * k, cb.width + 2 * px, cb.height + 1 * k, (cb.height + k) / 2)), { fill: mix(col.ink, col.paper, col.dark ? 0.86 : 0.93), stroke: 'none' });
      txt += text(cb, col.muted);
    }
    body += `<g class="fig-legend-item" data-type="${it.type}"${it.kind ? ` data-kind="${it.kind}"` : ''}>${sw}${txt}</g>`;
  }
  // Every legend text shares one font stack: say it once on the group.
  const faces = [...body.matchAll(/ font-family="([^"]*)"/g)].map((m) => m[1]);
  const common = faces.length > 1 && faces.every((f) => f === faces[0]) ? faces[0] : null;
  if (common) body = body.split(` font-family="${common}"`).join('');
  return `<g id="fig-legend" class="fig-legend"${common ? ` font-family="${common}"` : ''}>${body}</g>`;
}

// The legend as plain parts for the editable exports (PPTX, draw.io,
// Excalidraw): boxes, short lines and text at the places the SVG draws them,
// in the SVG's colours, so a pasted figure keeps its key.
export function legendParts(lg, theme) {
  if (!lg) return null;
  const col = theme.colors, k = theme.k;
  const shapes = [], lines = [], texts = [];
  const textOf = (id, b, color, bold = false) => { if (b) texts.push({ id, block: b, rect: { x: b.x, y: b.top, w: b.width, h: b.height }, color, bold }); };
  for (const [i, c] of (lg.chips ?? []).entries()) {
    shapes.push({ id: `legend-chip-${i}`, shape: 'rect', ...c.rect, radius: Math.min(6 * k, c.rect.h / 2), fill: mix(col.ink, col.paper, col.dark ? 0.88 : 0.955), stroke: mix(col.ink, col.paper, col.dark ? 0.7 : 0.82), width: Math.max(0.6, theme.minStroke), dash: false });
    textOf(`legend-chip-${i}-label`, c.labelBlock, col.muted);
    textOf(`legend-chip-${i}-value`, c.valueBlock, col.ink, true);
  }
  textOf('legend-title', lg.title, col.muted, true);
  for (const [i, it] of lg.items.entries()) {
    const s = it.swatch;
    if (it.type === 'edge') {
      lines.push({ id: `legend-${i}-line`, x0: s.x, y0: s.y + s.h / 2, x1: s.x + s.w, y1: s.y + s.h / 2, color: it.color, width: it.width, dash: it.dash ?? null, head: it.kind === 'return' ? 'open' : theme.edge.head === 'none' ? 'none' : 'triangle' });
    } else if (it.type === 'text') {
      texts.push({ id: `legend-${i}-glyph`, block: { role: 'note', align: 'left', lines: [{ text: it.glyph }] }, rect: { x: s.x, y: s.y - s.h * 0.15, w: s.w, h: s.h * 1.3 }, color: it.color, bold: false });
    } else if (it.type === 'badge') {
      shapes.push({ id: `legend-${i}-swatch`, shape: 'ellipse', x: s.x + s.h * 0.05, y: s.y + s.h * 0.05, w: s.h * 0.9, h: s.h * 0.9, fill: it.color, stroke: null, width: 0, dash: false });
    } else {
      const shape = it.shape === 'diamond' ? 'diamond' : it.shape === 'circle' ? 'ellipse' : 'rect';
      const radius = it.shape === 'bar' ? s.h / 3 : it.shape === 'pill' ? s.h / 2 : Math.min(4 * k, s.h / 2);
      const x = shape === 'ellipse' ? s.x + (s.w - s.h) / 2 : s.x, w = shape === 'ellipse' ? s.h : s.w;
      shapes.push({ id: `legend-${i}-swatch`, shape, x, y: s.y, w, h: s.h, radius, fill: it.fill, stroke: it.stroke, width: theme.pen.width, dash: !!it.dash });
    }
    textOf(`legend-${i}-label`, it.labelBlock, col.ink);
    if (it.countBlock) textOf(`legend-${i}-count`, it.countBlock, col.muted);
  }
  return { shapes, lines, texts };
}

export const legendRect = (lg) => (lg ? { x: lg.x, y: lg.y, w: lg.w, h: lg.h } : null);
export { round };
