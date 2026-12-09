// Figure Studio viewer: the proofing table.
// Built by scripts/exporters/html-reader.mjs into one self-contained page:
//
//   - the recommended style × format is pre-rendered in the payload and shown
//     at once, with no layout work in the page;
//   - any other combination is solved by the background engine
//     (viewer-runtime.js, a Web Worker) and re-proofed onto the table;
//   - every interface mark (selection, leaders, crop marks, proof marks, the
//     edge flow) lives outside the figure's SVG, so exports stay clean.
//
// Interface words are Simplified Chinese / English pairs, L(zh, en): the page
// speaks the figure's language.
'use strict';
(function () {

const DATA = JSON.parse(document.getElementById('fs-reader-data').textContent);
const RT = window.FigureRuntime ? window.FigureRuntime.create({ data: DATA, disabled: new URLSearchParams(location.search).get('engine') === 'off' }) : null;
const $ = (id) => document.getElementById(id);
// localStorage throws in sandboxed frames and some private modes.
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } },
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const safeId = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, '_');
const icon = (n, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const EASE = 'cubic-bezier(0.2, 0.7, 0.2, 1)';
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const T0 = performance.now();

// --------------------------------------------------------------- words --

// The interface speaks the figure's language: Simplified Chinese or English,
// the two locales the skill ships. ?lang=zh|en overrides it for review.
// Every bilingual table is [zh, en]; L(zh, en) picks one.
let LANG = 'zh';
const L = (zh, en) => (LANG === 'en' ? en : zh);
const pick = (pair) => (pair ? L(pair[0], pair[1]) : pair);
const LANG_PARAM = new URLSearchParams(location.search).get('lang');
const figLang = (f) => (LANG_PARAM === 'en' || LANG_PARAM === 'zh' ? LANG_PARAM : f.lang === 'zh' || f.lang === 'en' ? f.lang : /[\u4e00-\u9fff]/.test(f.title ?? '') ? 'zh' : 'en');
// Static markup carries its English in data-en-* attributes; the Chinese is
// kept in data-zh-* the first time so the page can switch both ways.
function applyStaticLang() {
  document.documentElement.lang = L('zh-CN', 'en');
  for (const el of document.querySelectorAll('[data-en-text]')) {
    if (el.dataset.zhText == null) el.dataset.zhText = el.textContent;
    el.textContent = L(el.dataset.zhText, el.dataset.enText);
  }
  for (const attr of ['aria-label', 'title', 'placeholder', 'aria-roledescription']) {
    const k = attr.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('');
    for (const el of document.querySelectorAll(`[data-en-${attr}]`)) {
      if (el.dataset[`zh${k}`] == null) el.dataset[`zh${k}`] = el.getAttribute(attr) ?? '';
      el.setAttribute(attr, L(el.dataset[`zh${k}`], el.dataset[`en${k}`]));
    }
  }
}

// Every role the structure files accept (scripts/core/schema.mjs ROLE_TO_THEME_KIND).
const ROLE = {
  module: ['模块', 'Module'], data: ['数据', 'Data'], store: ['存储', 'Store'], service: ['服务', 'Service'], database: ['数据库', 'Database'], queue: ['队列', 'Queue'], gateway: ['网关', 'Gateway'],
  frontend: ['前端', 'Frontend'], cache: ['缓存', 'Cache'], worker: ['后台任务', 'Worker'], external: ['外部系统', 'External system'], event: ['事件', 'Event'], decision: ['判断', 'Decision'], actor: ['参与者', 'Actor'],
  backend: ['后端服务', 'Backend service'], processor: ['处理器', 'Processor'], container: ['容器', 'Container'], component: ['组件', 'Component'], system: ['系统', 'System'],
  client: ['客户端', 'Client'], ui: ['界面', 'Interface'], source: ['数据源', 'Source'], storage: ['存储', 'Storage'], bus: ['消息总线', 'Message bus'], messagebus: ['消息总线', 'Message bus'],
  stream: ['数据流', 'Stream'], security: ['安全', 'Security'], policy: ['策略', 'Policy'], auth: ['认证', 'Authentication'], user: ['用户', 'User'], person: ['人员', 'Person'],
  consumer: ['消费方', 'Consumer'], cloud: ['云服务', 'Cloud service'], infra: ['基础设施', 'Infrastructure'], observability: ['可观测性', 'Observability'], artifact: ['产物', 'Artifact'],
  ai: ['AI 模块', 'AI module'], model: ['模型', 'Model'], operator: ['算子', 'Operator'], span: ['调用', 'Span'],
};
const STATE = { frozen: ['冻结', 'frozen'], trainable: ['可训练', 'trainable'], active: ['运行中', 'running'], error: ['出错', 'failing'] };
const KIND_PAIR = { 'module(frozen)': ['冻结模块', 'frozen modules'], module: ['模块', 'modules'], store: ['存储', 'stores'], data: ['数据', 'data'], service: ['服务', 'services'], database: ['数据库', 'databases'], queue: ['队列', 'queues'] };
const VISION = { protan: ['红色盲', 'protanopic'], deutan: ['绿色盲', 'deuteranopic'], tritan: ['蓝色盲', 'tritanopic'] };
const GATE = { struct: ['结构', 'Structure'], geom: ['几何', 'Geometry'], type: ['字号和字体', 'Type'], color: ['颜色', 'Color'], medium: ['版面', 'Format'], style: ['画风', 'Style'] };
const gateName = (g) => pick(GATE[g]) ?? g;
const mgroups = () => [['web', L('网页', 'Web')], ['doc', L('文档', 'Documents')], ['paper', L('论文', 'Papers')], ['slide', L('幻灯片', 'Slides')], ['social', L('社交', 'Social')]];
const cvdList = () => [['none', L('正常', 'Normal')], ['gray', L('灰度', 'Grayscale')], ['protan', L('红色盲', 'Protanopia')], ['deutan', L('绿色盲', 'Deuteranopia')], ['tritan', L('蓝色盲', 'Tritanopia')]];
// Style and format names come from the packs: `name` (Chinese) and `nameEn`.
const roleName = (r) => pick(ROLE[String(r ?? '').toLowerCase()]) ?? (r ? (LANG === 'en' ? String(r)[0].toUpperCase() + String(r).slice(1) : r) : '');
const styleName = (id) => L(DATA.styles[id]?.name ?? id, DATA.styles[id]?.nameEn ?? id);
const mediumOf = (id) => DATA.mediums[id] ?? DATA.mediums['web.interactive'];
const mediumName = (id) => L(DATA.mediums[id]?.name ?? id, DATA.mediums[id]?.nameEn ?? id);
const mediumShort = (id) => (id === 'web.interactive' ? L('交互', 'Interactive') : mediumName(id));
const isFixed = (mid) => !mediumOf(mid)?.unbounded;
const isPaper = (mid) => mediumOf(mid)?.group === 'paper';
const unitScale = (c) => (c.unit === 'pt' ? 96 / 72 : c.unit === 'mm' ? 96 / 25.4 : 1);
const PX_MM = 96 / 25.4;
const fmtBytes = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const secs = (ms) => (ms < 1500 ? L('约\u00a01\u00a0秒', 'about 1\u00a0s') : L(`约\u00a0${Math.round(ms / 1000)}\u00a0秒`, `about ${Math.round(ms / 1000)}\u00a0s`));
// English list: a, b and c.
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
// A space between Chinese and a following or preceding Latin word, as in 适合 Nature 双栏.
const sp = (a, b) => (/[A-Za-z0-9]$/.test(a) && /^[\u4e00-\u9fff]/.test(b)) || (/[\u4e00-\u9fff]$/.test(a) && /^[A-Za-z0-9]/.test(b)) ? `${a} ${b}` : a + b;
const cj = (...parts) => parts.reduce((acc, p) => sp(acc, String(p)), '');

// --------------------------------------------------------------- state --

const S = {
  frame: null, fig: null, style: null, medium: null, combo: null, sheetEl: null, svg: null, cvdSvg: null,
  cam: { k: 1, x: 0, y: 0 }, fit: true, actual: false, readable: true,
  tabletop: 'light', tabletopManual: store.get('fs-reader-tabletop'),
  sel: null, cardExpanded: false, hoverId: null,
  tool: null, view: null, probe: null, lens: null, reach: null, peek: null,
  panelOpen: false, exportOpen: false, paletteOpen: false, presenting: false,
  cvd: 'none', split: false, splitX: 0.5, steps: null, pageView: false,
  qOpen: false, qActive: null, moreStyles: false, mOpen: {},
  resolving: null, thumbQueue: null,
  previewing: null, anim: null, lastFps: null, firstPaint: null,
  flow: true, flowChoice: null,
};
const blobUrl = new Map();
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const layoutMode = () => (innerWidth < 600 ? 'phone' : innerWidth < 1024 ? 'narrow' : 'wide');
const keyOf = (style, medium) => `${style}@${medium}`;

// ------------------------------------------------------------ figures --
//
// A frame is one figure on the table: the root figure, or a C4 sub-figure the
// reader drilled into. Each frame keeps its solved combinations by
// style@medium; the root's come from the payload and the background engine,
// a sub-figure's come with its parent's.

const toMm = (v, unit) => (unit === 'pt' ? v * 25.4 / 72 : unit === 'mm' ? v : v * 25.4 / 96);
const r1 = (v) => Math.round(v * 10) / 10;
function comboOf(v) {
  const sc = v.scene;
  return {
    key: keyOf(v.style, v.medium), style: v.style, medium: v.medium,
    status: v.status ?? 'pass', gates: v.gates ?? null, labelSize: v.labelSize ?? null,
    dark: !!v.dark, paper: v.paper ?? DATA.styles[v.style]?.paper ?? '#ffffff',
    diagnostics: v.diagnostics ?? [], scene: sc, svg: v.svg,
    width: sc.width, height: sc.height, unit: sc.unit ?? mediumOf(v.medium).unit ?? 'px',
    widthMm: r1(toMm(sc.width, sc.unit)), heightMm: r1(toMm(sc.height, sc.unit)),
    svgBytes: new Blob([v.svg]).size,
  };
}
const ROOT = {
  id: 'root', title: DATA.title, subtitle: DATA.subtitle, caption: DATA.caption || '', lang: DATA.lang,
  file: DATA.source, base: DATA.base, recommended: DATA.recommended, mainPath: DATA.mainPath ?? [],
  graph: DATA.graph, combos: {}, parent: null,
};
const SUBS = {};
for (const [id, sub] of Object.entries(DATA.subscenes ?? {})) {
  SUBS[id] = { id, title: sub.title || id, subtitle: sub.subtitle || '', caption: '', lang: DATA.lang, file: DATA.source, base: `${DATA.base}-${id}`, recommended: DATA.recommended, mainPath: [], graph: sub.graph, combos: {}, parent: ROOT, expand: sub.expand ?? null, overview: !!sub.overview };
}
// A large figure comes with its grouped overview (one box per boundary): the
// page opens on it, a box opens the full figure at that boundary, and the
// bar's up button goes back to it.
const OVERVIEW = Object.values(SUBS).find((f) => f.overview) ?? null;
// The overview is drawn for screen combinations only; on a page or slide
// layout the full figure is the only level.
const overviewFor = (key) => (OVERVIEW?.combos[key] ? OVERVIEW : null);
const overviewHere = () => overviewFor(keyOf(S.style, S.medium));
// Puts a solved root combination (and the sub-figures that came with it) on file.
function addCombo(v) {
  const c = comboOf(v);
  ROOT.combos[c.key] = c;
  for (const [id, sub] of Object.entries(v.subscenes ?? {})) {
    if (!SUBS[id] || !sub?.svg) continue;
    SUBS[id].combos[c.key] = { ...comboOf({ ...v, svg: sub.svg, scene: sub.scene, diagnostics: [] }), status: c.status };
  }
  return c;
}
for (const v of Object.values(DATA.combos)) addCombo(v);

const canSolve = () => !!(RT && RT.available);
const ready = (key) => !!S.fig.combos[key];
const canMake = (style, medium) => ready(keyOf(style, medium)) || canSolve();
const hasCombo = canMake;

// What the style looks like before this figure has been proofed in it: this
// figure's own boxes, drawn on the style's paper with its ink.
function placeholderSvg(id) {
  const st = DATA.styles[id] ?? {};
  const c = S.combo; const sc = c.scene;
  const W = sc.width; const H = sc.height;
  const r = st.family === 'hand' ? Math.min(W, H) * 0.012 : 0;
  const boxes = sc.nodes.slice(0, 160).map((n) => `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${r}" fill="${st.ink}" fill-opacity=".07" stroke="${st.ink}" stroke-opacity=".55" stroke-width="${Math.max(1, W / 420)}"${st.family === 'hand' ? ` stroke-dasharray="${W / 90} ${W / 260}"` : ''}/>`).join('');
  const groups = (sc.groups ?? []).map((g) => `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" fill="none" stroke="${st.line}" stroke-opacity=".3" stroke-width="${Math.max(1, W / 600)}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet"><rect width="${W}" height="${H}" fill="${st.paper}"/>${groups}${boxes}</svg>`;
}
function svgOf(key) { return S.fig.combos[key]?.svg ?? ''; }
async function imgUrl(kind, id) {
  const k = kind === 'combo' ? `${S.fig.id}:combo:${id}` : `${S.fig.id}:${S.medium}:style:${id}`;
  if (blobUrl.has(k)) return blobUrl.get(k);
  const text = kind === 'combo' ? svgOf(id) : placeholderSvg(id);
  const u = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  blobUrl.set(k, u);
  return u;
}

// ---------------------------------------------------------- figure load --

const graph = () => S.fig.graph;
const nodeById = (id) => graph().nodes.find((n) => n.id === id);
const geomById = (id, combo = S.combo) => combo.scene.nodes.find((n) => n.id === id) ?? combo.scene.lifelines?.find((l) => l.id === id)?.header ?? combo.scene.spanBars?.find((b) => b.id === id);

function order() {
  if (S.fig._order) return S.fig._order;
  const g = graph();
  const seen = new Set();
  const out = [];
  const push = (id) => { if (!seen.has(id) && nodeById(id)) { seen.add(id); out.push(id); } };
  for (const id of S.fig.mainPath ?? []) push(id);
  const queue = [...out];
  while (queue.length) {
    const cur = queue.shift();
    for (const s of g.adj[cur] ?? []) if (!seen.has(s.to)) { push(s.to); queue.push(s.to); }
  }
  const rest = g.nodes.filter((n) => !seen.has(n.id)).map((n) => n.id);
  const geo = S.combo;
  rest.sort((a, b) => { const A = geomById(a, geo) ?? { x: 0, y: 0 }; const B = geomById(b, geo) ?? { x: 0, y: 0 }; return A.y - B.y || A.x - B.x; });
  for (const id of rest) push(id);
  S.fig._order = out;
  return out;
}

// Puts a frame on the table (the root figure at startup, or a sub-figure when
// drilling in or out), on the combination given or the current one.
async function loadFrame(frame, { key = null } = {}) {
  finishAnim();
  if (frame === ROOT || S.fig?.parent !== frame) cancelResolve(true);
  S.frame = frame; S.fig = frame;
  S.fig._order = null;
  const rec = ROOT.recommended;
  const want = key ?? (S.style ? keyOf(S.style, S.medium) : rec.key);
  const k = frame.combos[want] ? want : frame.combos[rec.key] ? rec.key : Object.keys(frame.combos)[0];
  Object.assign(S, { sel: null, cardExpanded: false, tool: null, view: null, probe: null, lens: null, reach: null, peek: null, steps: null, qActive: null, qOpen: false, previewing: null, pageView: false });
  closeCard();
  setHint();
  await showCombo(k, { mode: S.combo ? 'fade' : 'none' });
  buildA11yList();
  buildViews();
  buildCards();
  updateChrome(false);
  // The title block now has its text; fit again so no float covers the sheet.
  if (S.fit || S.actual) { S.cam = targetCam(); applyCam(); }
  if (S.panelOpen) renderPanel();
  if (S.exportOpen) renderExport();
  updateMinimap(true);
}
function drillInto(id) {
  if (S.fig.expand?.[id]) { expandGroup(id); return; }
  const n = nodeById(id);
  if (!n?.drilldown || !SUBS[n.drilldown]) return;
  SUBS[n.drilldown].parentNode = id;
  loadFrame(SUBS[n.drilldown]).then(() => { announce(L(`已进入「${SUBS[n.drilldown].title}」`, `Opened ${SUBS[n.drilldown].title}`)); S.readable = true; fitNow(false); });
}
function expandGroup(id) {
  const ex = S.fig.expand?.[id];
  if (!ex) return;
  const name = nodeById(id)?.label ?? ex.group;
  loadFrame(ROOT).then(() => {
    S.readable = true; fitNow(false);
    zoomToIds(ex.members, 1.15);
    announce(L(`已展开「${name}」`, `Opened ${name}`));
  });
}
function openOverview() {
  if (!overviewHere() || S.fig === OVERVIEW) return;
  loadFrame(OVERVIEW).then(() => { S.readable = true; fitNow(false); announce(L('分组概览', 'Grouped overview')); });
}
function drillOut() {
  if (S.fig === ROOT && overviewHere()) { openOverview(); return; }
  if (!S.fig.parent) return;
  const back = S.fig.parentNode;
  loadFrame(S.fig.parent).then(() => { S.readable = true; fitNow(false); if (back) selectNode(back, { open: false }); announce(L(`回到「${S.fig.title}」`, `Back to ${S.fig.title}`)); });
}

// --------------------------------------------------------------- sheet --

function makeSheet(combo, svg) {
  const u = unitScale(combo);
  const el = document.createElement('div');
  el.className = 'sheet';
  el.style.width = `${combo.width * u}px`;
  el.style.height = `${combo.height * u}px`;
  el.innerHTML = svg;
  const root = el.querySelector('svg');
  root.removeAttribute('width'); root.removeAttribute('height');
  root.setAttribute('preserveAspectRatio', 'none');
  root.setAttribute('focusable', 'false');
  root.setAttribute('aria-hidden', 'true');
  return el;
}

async function showCombo(key, { mode = 'flip', preview = false } = {}) {
  const combo = S.fig.combos[key];
  const svg = await svgOf(key);
  finishAnim();
  const old = S.sheetEl ? { el: S.sheetEl, combo: S.combo, cam: { ...S.cam } } : null;
  const sheet = makeSheet(combo, svg);
  S.combo = combo; S.sheetEl = sheet; S.svg = sheet.querySelector('svg'); S.cvdSvg = null;
  if (!preview) { S.style = combo.style; S.medium = combo.medium; S.previewing = null; }
  else S.previewing = key;
  const world = $('world');
  if (old) old.el.remove();
  world.appendChild(sheet);
  layoutPage();
  applyCvd();
  applySteps();
  applyFocus();
  S.cam = targetCam();
  applyCam(false);
  if (!preview && old && mode !== 'none') {
    // Readouts roll and the tabletop changes with the sheet, not after it.
    if (!S.tabletopManual) setTabletop(combo.dark ? 'dark' : 'light', false);
    updateChrome(true);
  }
  if (old && mode !== 'none') await transition(old, { el: sheet, combo, cam: { ...S.cam } }, mode);
  if (S.sheetEl === sheet) flowMount();
  renderOverlay();
  positionCard();
  updateMinimap(true);
  if (!S.firstPaint) S.firstPaint = Math.round(performance.now() - T0);
}

// ------------------------------------------------------------ 连线流光 --
// Data travelling downstream, drawn as comets on one canvas over the sheet.
// Every edge is sampled once from its own path data; a single rAF loop draws
// all comets with the current camera, so they stay crisp at any zoom and the
// SVG (and every export) is never touched. Speed is constant in scene units;
// each edge is phased by when data first reaches its source, so a comet that
// arrives at a node continues on that node's outgoing edges.
const FLOW_SPEED = 96;      // scene units per second
const FLOW_HOP = 0.14;      // seconds between arriving at a node and leaving it
const FLOW_PAUSE = 1.2;     // seconds between waves
const FLOW_MAX_PERIOD = 8;  // longer waves overlap instead of leaving the figure idle
const FLOW_STEP = 2;        // sample spacing, scene units
const FLOW_MAX_TRAVEL = 4.5; // a very long bypass (hundreds of units) may go faster than this, never slower
const FLOW = { edges: [], raf: 0, t0: 0, frozen: null, P: 0, map: null, clip: null, dark: false, ctx: null, dpr: 1, w: 0, h: 0, sprites: new Map(), drawn: false };

function parseColor(c) {
  if (!c) return null;
  let m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) return [...m[1]].map((h) => parseInt(h + h, 16));
  m = /^#([0-9a-f]{6})/i.exec(c);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /rgba?\(([^)]+)\)/.exec(c);
  return m ? m[1].split(',').slice(0, 3).map((v) => parseFloat(v)) : null;
}
const mixRgb = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;

// Path data to a polyline (absolute and relative M L H V C S Q T Z; arcs as chords).
function flattenPath(d) {
  const tok = String(d ?? '').match(/[a-df-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const pts = []; let i = 0; let cmd = ''; let x = 0; let y = 0; let sx = 0; let sy = 0; let cx = 0; let cy = 0;
  const num = () => parseFloat(tok[i++]);
  const cubic = (x1, y1, x2, y2, x3, y3) => {
    const n = clamp(Math.ceil((Math.hypot(x1 - x, y1 - y) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2)) / 3), 2, 24);
    for (let j = 1; j <= n; j++) {
      const t = j / n; const u = 1 - t;
      pts.push([u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]);
    }
    cx = x2; cy = y2; x = x3; y = y3;
  };
  while (i < tok.length) {
    if (/[a-z]/i.test(tok[i])) cmd = tok[i++];
    const rel = cmd === cmd.toLowerCase(); const C = cmd.toUpperCase();
    const ox = rel ? x : 0; const oy = rel ? y : 0;
    if (C === 'Z') { x = sx; y = sy; pts.push([x, y]); continue; }
    if (C === 'M') { x = ox + num(); y = oy + num(); sx = x; sy = y; pts.push([x, y]); cmd = rel ? 'l' : 'L'; cx = x; cy = y; continue; }
    if (C === 'L') { x = ox + num(); y = oy + num(); pts.push([x, y]); cx = x; cy = y; continue; }
    if (C === 'H') { x = ox + num(); pts.push([x, y]); cx = x; cy = y; continue; }
    if (C === 'V') { y = oy + num(); pts.push([x, y]); cx = x; cy = y; continue; }
    if (C === 'C') { const a = [num(), num(), num(), num(), num(), num()]; cubic(ox + a[0], oy + a[1], ox + a[2], oy + a[3], ox + a[4], oy + a[5]); continue; }
    if (C === 'S') { const a = [num(), num(), num(), num()]; cubic(2 * x - cx, 2 * y - cy, ox + a[0], oy + a[1], ox + a[2], oy + a[3]); continue; }
    if (C === 'Q' || C === 'T') {
      const q = C === 'Q' ? [ox + num(), oy + num()] : [2 * x - cx, 2 * y - cy];
      const e = [ox + num(), oy + num()];
      cubic(x + (2 / 3) * (q[0] - x), y + (2 / 3) * (q[1] - y), e[0] + (2 / 3) * (q[0] - e[0]), e[1] + (2 / 3) * (q[1] - e[1]), e[0], e[1]);
      cx = q[0]; cy = q[1];
      continue;
    }
    if (C === 'A') { i += 5; x = ox + num(); y = oy + num(); pts.push([x, y]); continue; }
    i++; // unknown token
  }
  return pts.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
}
// Even spacing by arc length, so a comet's position is one array lookup.
function samplePath(pts) {
  if (pts.length < 2) return null;
  const cum = [0];
  for (let j = 1; j < pts.length; j++) cum.push(cum[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
  const L = cum.at(-1);
  if (!(L > 1)) return null;
  const n = Math.floor(L / FLOW_STEP) + 2;
  const xs = new Float32Array(n); const ys = new Float32Array(n);
  let seg = 1;
  for (let j = 0; j < n; j++) {
    const at = Math.min(j * FLOW_STEP, L);
    while (seg < pts.length - 1 && cum[seg] < at) seg++;
    const t = (at - cum[seg - 1]) / ((cum[seg] - cum[seg - 1]) || 1);
    xs[j] = lerp(pts[seg - 1][0], pts[seg][0], t); ys[j] = lerp(pts[seg - 1][1], pts[seg][1], t);
  }
  return { xs, ys, L };
}
function flowAt(E, s, out) {
  const f = clamp(s, 0, E.L) / FLOW_STEP; const j = Math.min(Math.floor(f), E.xs.length - 2); const t = f - j;
  out.x = lerp(E.xs[j], E.xs[j + 1], t); out.y = lerp(E.ys[j], E.ys[j + 1], t);
  return out;
}
function flowTrace(ctx, E, a, b) {
  const p = flowAt(E, a, { x: 0, y: 0 });
  ctx.moveTo(p.x, p.y);
  for (let j = Math.ceil(a / FLOW_STEP); j * FLOW_STEP < b; j++) ctx.lineTo(E.xs[j], E.ys[j]);
  flowAt(E, b, p);
  ctx.lineTo(p.x, p.y);
}
function bboxOf(pts) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1 };
}

// Build the comets for the mounted sheet and restart the wave from the sources.
function flowMount() {
  flowPause();
  FLOW.edges = [];
  const svg = S.svg; const combo = S.combo;
  if (!svg || !combo) return;
  const u = unitScale(combo);
  const vb = svg.viewBox?.baseVal;
  const vw = vb?.width || combo.width; const vh = vb?.height || combo.height;
  FLOW.map = { x: vb?.x || 0, y: vb?.y || 0, sx: (combo.width * u) / vw, sy: (combo.height * u) / vh, w: vw };
  FLOW.dark = !!combo.dark;
  const g = graph();
  const mp = S.fig.mainPath ?? [];
  const mainPairs = new Set(mp.slice(1).map((id, j) => `${mp[j]}>${id}`));
  const white = [255, 255, 255]; const black = [0, 0, 0];
  for (const e of g.edges) {
    const el = svg.querySelector(`[id="edge-${safeId(e.id)}"]`);
    if (!el) continue;
    const kind = el.dataset.kind || e.kind || 'flow';
    if (kind === 'contains') continue;
    const line = el.querySelector('path[fill="none"]');
    if (!line) continue;
    const pts = flattenPath(line.getAttribute('d'));
    const smp = samplePath(pts);
    if (!smp) continue;
    const L = smp.L;
    const lw = parseFloat(line.getAttribute('stroke-width')) || 1.2;
    // Arrowheads (filled triangles, or short sketched strokes) at either end:
    // the comet finishes just before the arrow's base and never covers it.
    const gap = 2 + lw;
    let s0 = gap * 0.5; let s1 = L - gap * 0.5;
    const A = pts[0]; const B = pts.at(-1);
    const tanEnd = (() => { for (let j = pts.length - 2; j >= 0; j--) { const dx = B[0] - pts[j][0]; const dy = B[1] - pts[j][1]; const h = Math.hypot(dx, dy); if (h > 0.5) return [dx / h, dy / h]; } return [1, 0]; })();
    const tanStart = (() => { for (let j = 1; j < pts.length; j++) { const dx = pts[j][0] - A[0]; const dy = pts[j][1] - A[1]; const h = Math.hypot(dx, dy); if (h > 0.5) return [dx / h, dy / h]; } return [1, 0]; })();
    for (const o of el.querySelectorAll('path, polygon')) {
      if (o === line) continue;
      const op = o.tagName === 'polygon' ? (o.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number).reduce((acc, v, j, arr) => (j % 2 ? acc : [...acc, [v, arr[j + 1]]]), []) : flattenPath(o.getAttribute('d'));
      if (!op.length) continue;
      const bb = bboxOf(op);
      if (Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0) > Math.max(30, lw * 14)) continue;
      const mx = (bb.x0 + bb.x1) / 2; const my = (bb.y0 + bb.y1) / 2;
      const near = Math.max(16, lw * 8);
      if (Math.hypot(mx - B[0], my - B[1]) < near) s1 = Math.min(s1, L + Math.min(...op.map(([x, y]) => (x - B[0]) * tanEnd[0] + (y - B[1]) * tanEnd[1])) - gap);
      else if (Math.hypot(mx - A[0], my - A[1]) < near) s0 = Math.max(s0, Math.max(...op.map(([x, y]) => (x - A[0]) * tanStart[0] + (y - A[1]) * tanStart[1])) + gap);
    }
    if (s1 - s0 < 10) continue;
    const main = mainPairs.has(`${e.from}>${e.to}`);
    const strong = main || kind === 'emphasis';
    const slow = kind === 'return';
    const v = Math.max(FLOW_SPEED * (strong ? 1.15 : slow ? 0.75 : 1), (s1 - s0) / FLOW_MAX_TRAVEL);
    const base = parseColor(line.getAttribute('stroke')) ?? [128, 128, 128];
    // Lifted toward white on dark styles, deepened on light ones.
    const c = FLOW.dark ? mixRgb(base, white, strong ? 0.62 : 0.45) : mixRgb(base, black, strong ? 0.4 : 0.28);
    const head = FLOW.dark ? mixRgb(base, white, 0.85) : c;
    const E = {
      id: e.id, from: e.from, to: e.to, el, kind, main, strong, xs: smp.xs, ys: smp.ys, L, s0, s1, v,
      travel: (s1 - s0) / v, W: lw * 1.6, T: Math.min(strong ? 38 : 32, (s1 - s0) * 0.55),
      alpha: strong ? 1 : slow ? 0.5 : kind === 'skip' ? 0.7 : 0.85, c, head, cue: null, cueW: 0,
    };
    // Arrival cue on the main path: the target's own outline, in the line colour.
    if (main) {
      const shape = svg.querySelector(`[id="node-${safeId(e.to)}"] path[fill="none"][stroke]`);
      if (shape?.getAttribute('d')) { E.cue = new Path2D(shape.getAttribute('d')); E.cueW = (parseFloat(shape.getAttribute('stroke-width')) || 1) + 1.2; }
    }
    FLOW.edges.push(E);
  }
  // When data first reaches each node: earliest arrival from the sources, by
  // path length. Back edges and cycles only ever start later than their
  // target was reached, so they cannot pull the ordering backwards.
  const ids = g.nodes.map((n) => n.id);
  const incoming = new Map(ids.map((id) => [id, 0]));
  for (const E of FLOW.edges) incoming.set(E.to, (incoming.get(E.to) ?? 0) + 1);
  const arrive = new Map();
  let seeds = ids.filter((id) => !incoming.get(id));
  if (!seeds.length && ids.length) seeds = [mp[0] ?? ids[0]];
  const out = new Map();
  for (const E of FLOW.edges) { if (!out.has(E.from)) out.set(E.from, []); out.get(E.from).push(E); }
  const relax = (starts) => {
    for (const id of starts) if (!arrive.has(id)) arrive.set(id, { t: 0, src: true });
    const done = new Set();
    for (;;) {
      let best = null;
      for (const [id, a] of arrive) if (!done.has(id) && (!best || a.t < best[1].t)) best = [id, a];
      if (!best) break;
      done.add(best[0]);
      for (const E of out.get(best[0]) ?? []) {
        const t = best[1].t + (best[1].src ? 0 : FLOW_HOP) + E.travel;
        const cur = arrive.get(E.to);
        if (!cur || t < cur.t) arrive.set(E.to, { t, src: false });
      }
    }
  };
  relax(seeds);
  for (const id of ids) if (!arrive.has(id)) relax([id]); // islands and closed cycles
  let W = 0; let maxTravel = 0;
  for (const E of FLOW.edges) {
    const a = arrive.get(E.from) ?? { t: 0, src: true };
    E.start = a.t + (a.src ? 0 : FLOW_HOP);
    W = Math.max(W, E.start + E.travel); maxTravel = Math.max(maxTravel, E.travel);
  }
  FLOW.P = W + FLOW_PAUSE <= FLOW_MAX_PERIOD ? W + FLOW_PAUSE : Math.max(FLOW_MAX_PERIOD, maxTravel + FLOW_PAUSE);
  // Edge labels sit on their lines; comets pass behind them.
  const clip = new Path2D();
  clip.rect(FLOW.map.x - 1e5, FLOW.map.y - 1e5, 2e5, 2e5);
  for (const lab of svg.querySelectorAll('.fig-edge-label')) {
    const box = lab.querySelector('path, rect');
    const bp = box?.tagName === 'rect' ? [[+box.getAttribute('x'), +box.getAttribute('y')], [+box.getAttribute('x') + +box.getAttribute('width'), +box.getAttribute('y') + +box.getAttribute('height')]] : flattenPath(box?.getAttribute('d'));
    if (!bp.length) continue;
    const bb = bboxOf(bp);
    clip.rect(bb.x0, bb.y0, bb.x1 - bb.x0, bb.y1 - bb.y0);
  }
  FLOW.clip = clip;
  FLOW.t0 = performance.now();
  flowSync();
}
function flowResize() {
  const cv = $('flow');
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const w = cv.clientWidth; const h = cv.clientHeight;
  if (w === FLOW.w && h === FLOW.h && dpr === FLOW.dpr && FLOW.ctx) return;
  FLOW.w = w; FLOW.h = h; FLOW.dpr = dpr;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  FLOW.ctx = cv.getContext('2d');
}
function flowClear() {
  if (!FLOW.drawn || !FLOW.ctx) return;
  FLOW.ctx.setTransform(1, 0, 0, 1, 0, 0);
  FLOW.ctx.clearRect(0, 0, FLOW.ctx.canvas.width, FLOW.ctx.canvas.height);
  FLOW.drawn = false;
}
function flowPause() {
  cancelAnimationFrame(FLOW.raf); FLOW.raf = 0;
  flowClear();
}
// Runs only while the switch is on, the page is visible and no re-proof is playing.
function flowSync() {
  const run = S.flow && !document.hidden && !S.anim && FLOW.edges.length > 0;
  if (run && !FLOW.raf) { flowResize(); FLOW.raf = requestAnimationFrame(flowFrame); }
  else if (!run && FLOW.raf) flowPause();
  else if (!run) flowClear();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) flowPause(); else flowSync(); });
// A soft round glow for dark styles, one small sprite per colour.
function flowSprite(c) {
  const key = c.join(',');
  let sp = FLOW.sprites.get(key);
  if (sp) return sp;
  sp = document.createElement('canvas'); sp.width = sp.height = 64;
  const x = sp.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, rgba(c, 0.9)); gr.addColorStop(0.35, rgba(c, 0.32)); gr.addColorStop(1, rgba(c, 0));
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  FLOW.sprites.set(key, sp);
  return sp;
}
const smooth = (t) => t * t * (3 - 2 * t);
const P1 = { x: 0, y: 0 }; const P2 = { x: 0, y: 0 };
function flowFrame(now) {
  FLOW.raf = requestAnimationFrame(flowFrame);
  const ctx = FLOW.ctx; const m = FLOW.map;
  if (!ctx || !m) return;
  flowClear();
  const t = FLOW.frozen ?? (now - FLOW.t0) / 1000;
  const { k, x, y } = S.cam;
  const a = k * m.sx; const d = k * m.sy; const e = x - a * m.x; const f = y - d * m.y;
  const dpr = FLOW.dpr;
  ctx.setTransform(dpr * a, 0, 0, dpr * d, dpr * e, dpr * f);
  const focus = S.svg.classList.contains('has-focus');
  const dim = S.sheetEl.classList.contains('resolving') ? 0.62 : 1;
  const P = FLOW.P;
  const cues = [];
  ctx.save();
  ctx.clip(FLOW.clip, 'evenodd');
  if (S.split && S.cvd !== 'none') { ctx.beginPath(); ctx.rect(m.x - 1e5, m.y - 1e5, 1e5 + m.w * S.splitX, 2e5); ctx.clip(); }
  ctx.lineJoin = 'round';
  for (const E of FLOW.edges) {
    if (t < E.start) continue;                       // the first wave has not got here yet
    if (focus && !E.el.classList.contains('is-lit')) continue;   // dimmed: no comet, as before
    if (E.el.classList.contains('step-off')) continue;
    const tau = (t - E.start) % P;
    if (E.cue && tau >= E.travel && tau < E.travel + 0.2) { cues.push([E, (tau - E.travel) / 0.2]); continue; }
    if (tau >= E.travel) continue;
    const h = E.s0 + tau * E.v;
    flowAt(E, h, P2);
    const sx = (a * P2.x + e); const sy = (d * P2.y + f); const pad = (E.T + 10) * a + 12;
    if (sx < -pad || sy < -pad || sx > FLOW.w + pad || sy > FLOW.h + pad) continue;
    const span = E.s1 - E.s0;
    const env = smooth(clamp(Math.min((h - E.s0) / Math.max(6, span * 0.08), (E.s1 - h) / Math.max(8, span * 0.12)), 0, 1));
    const al = E.alpha * env * dim;
    if (al < 0.01) continue;
    if (E.kind === 'async') {
      // Two or three small spaced packets instead of a comet.
      ctx.fillStyle = rgba(E.c, al);
      for (let j = 0; j < 3; j++) {
        const s = h - j * Math.max(6, E.W * 4);
        if (s < E.s0) break;
        flowAt(E, s, P1);
        ctx.globalAlpha = [1, 0.6, 0.32][j];
        ctx.beginPath(); ctx.arc(P1.x, P1.y, E.W * 0.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      continue;
    }
    // Comet: a thin long tail and a fuller short one, both fading to nothing,
    // then a small bright head. Two strokes and a dot per edge.
    const tail = Math.max(E.s0, h - E.T);
    flowAt(E, tail, P1);
    let gr = ctx.createLinearGradient(P1.x, P1.y, P2.x, P2.y);
    gr.addColorStop(0, rgba(E.c, 0)); gr.addColorStop(1, rgba(E.c, al * 0.7));
    ctx.strokeStyle = gr; ctx.lineWidth = E.W * 0.5; ctx.lineCap = 'butt';
    ctx.beginPath(); flowTrace(ctx, E, tail, h); ctx.stroke();
    const mid = Math.max(E.s0, h - E.T * 0.4);
    flowAt(E, mid, P1);
    gr = ctx.createLinearGradient(P1.x, P1.y, P2.x, P2.y);
    gr.addColorStop(0, rgba(E.c, 0)); gr.addColorStop(1, rgba(E.c, al));
    ctx.strokeStyle = gr; ctx.lineWidth = E.W; ctx.lineCap = 'round';
    ctx.beginPath(); flowTrace(ctx, E, mid, h); ctx.stroke();
    if (!FLOW.dark) {
      // Light styles draw near-black hairlines, where a deepened comet only
      // thickens the line. A faint ink halo along the front of the tail makes
      // it read, the light-paper counterpart of the glow on dark styles.
      gr = ctx.createLinearGradient(P1.x, P1.y, P2.x, P2.y);
      gr.addColorStop(0, rgba(E.c, 0)); gr.addColorStop(1, rgba(E.c, al * 0.16));
      ctx.strokeStyle = gr; ctx.lineWidth = E.W * 3; ctx.lineCap = 'round';
      ctx.beginPath(); flowTrace(ctx, E, mid, h); ctx.stroke();
    }
    if (FLOW.dark) {
      const R = E.W * 3.2;
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = al * 0.55;
      ctx.drawImage(flowSprite(E.c), P2.x - R, P2.y - R, R * 2, R * 2);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }
    ctx.fillStyle = rgba(E.head, al);
    ctx.beginPath(); ctx.arc(P2.x, P2.y, E.W * 0.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // Arrival on the main path: the target's outline brightens once, 200 ms.
  for (const [E, uu] of cues) {
    ctx.strokeStyle = rgba(E.c, 0.32 * Math.sin(Math.PI * uu) * dim);
    ctx.lineWidth = E.cueW;
    ctx.stroke(E.cue);
  }
  FLOW.drawn = true;
}
addEventListener('resize', () => { if (FLOW.raf) flowResize(); });

// --------------------------------------------------------- re-proofing --

function finishAnim() {
  if (!S.anim) return;
  const a = S.anim; S.anim = null;
  a.cleanup();
}

function screenRectOf(combo, cam) {
  const u = unitScale(combo) * cam.k;
  return { x: cam.x, y: cam.y, w: combo.width * u, h: combo.height * u };
}

// The one place the page spends motion: the sheet is re-proofed on the table.
// Nodes are matched by id and FLIP from their old boxes to the new ones,
// position first and colour after; old edges fade, new edges draw along their
// route; crop marks travel to the new format and the scale readout rolls.
function transition(old, next, mode) {
  return new Promise((resolve) => {
    const world = $('world');
    const D = reduced() ? 120 : mode === 'fade' ? 160 : 440;
    const nodesCount = next.combo.scene.nodes.length;
    const flip = mode === 'flip' && !reduced() && nodesCount <= 150;
    const kn = next.cam.k;
    // Old sheet keeps its old screen position inside the new camera.
    const ghost = document.createElement('div');
    ghost.className = 'ghost-world';
    ghost.style.transform = `translate(${(old.cam.x - next.cam.x) / kn}px, ${(old.cam.y - next.cam.y) / kn}px) scale(${old.cam.k / kn})`;
    ghost.appendChild(old.el);
    world.insertBefore(ghost, next.el);
    const oldR = screenRectOf(old.combo, old.cam);
    const newR = screenRectOf(next.combo, next.cam);
    const anims = [];
    const styled = [];
    const A = (el, kf, opts) => { const a = el.animate(kf, { duration: D, fill: 'both', ...opts }); anims.push(a); return a; };
    const oldSvg = old.el.querySelector('svg');
    const newSvg = next.el.querySelector('svg');
    // 连线流光 pauses while the sheet is re-proofed; showCombo restarts the wave
    // from the sources once the new proof has landed.
    flowPause();

    let paper = null;
    if (!flip) {
      A(ghost, [{ opacity: 1 }, { opacity: 0 }], { easing: 'linear' });
      A(next.el, [{ opacity: 0 }, { opacity: 1 }], { easing: 'linear' });
    } else {
      // Paper: one sheet that changes format and colour under both drawings.
      paper = document.createElement('div');
      paper.className = 'sheet';
      paper.style.boxShadow = 'none';
      const toWorld = (r) => ({ left: `${(r.x - next.cam.x) / kn}px`, top: `${(r.y - next.cam.y) / kn}px`, width: `${r.w / kn}px`, height: `${r.h / kn}px` });
      world.insertBefore(paper, ghost);
      A(paper, [{ ...toWorld(oldR), backgroundColor: old.combo.paper }, { ...toWorld(newR), backgroundColor: next.combo.paper }], { easing: EASE });
      for (const s of [old.el, next.el]) { s.style.overflow = 'visible'; s.style.boxShadow = 'none'; s.querySelector('svg').style.overflow = 'visible'; styled.push(s); }
      for (const p of [oldSvg.querySelector('#fig-paper'), newSvg.querySelector('#fig-paper')]) if (p) { p.style.opacity = '0'; styled.push(p); }

      const ou = unitScale(old.combo) * old.cam.k;
      const nu = unitScale(next.combo) * next.cam.k;
      const oldById = new Map(old.combo.scene.nodes.map((n) => [n.id, n]));
      const newIds = new Set(next.combo.scene.nodes.map((n) => n.id));
      const colourAt = 0.27;
      for (const n of next.combo.scene.nodes) {
        const N = newSvg.querySelector(`[id="node-${safeId(n.id)}"]`);
        if (!N) continue;
        const o = oldById.get(n.id);
        if (!o) { A(N, [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], { easing: 'linear' }); continue; }
        const OB = { x: oldR.x + o.x * ou, y: oldR.y + o.y * ou, w: o.w * ou, h: o.h * ou };
        const NB = { x: newR.x + n.x * nu, y: newR.y + n.y * nu, w: n.w * nu, h: n.h * nu };
        N.style.transformOrigin = `${n.x}px ${n.y}px`;
        styled.push(N);
        A(N, [{ transform: `translate(${(OB.x - newR.x) / nu - n.x}px, ${(OB.y - newR.y) / nu - n.y}px) scale(${OB.w / NB.w}, ${OB.h / NB.h})` }, { transform: 'translate(0px, 0px) scale(1, 1)' }], { easing: EASE });
        A(N, [{ opacity: 0 }, { opacity: 0, offset: colourAt }, { opacity: 1 }], { easing: 'linear', composite: 'replace' });
        const O = oldSvg.querySelector(`[id="node-${safeId(n.id)}"]`);
        if (O) {
          O.style.transformOrigin = `${o.x}px ${o.y}px`;
          styled.push(O);
          A(O, [{ transform: 'translate(0px, 0px) scale(1, 1)' }, { transform: `translate(${(NB.x - oldR.x) / ou - o.x}px, ${(NB.y - oldR.y) / ou - o.y}px) scale(${NB.w / OB.w}, ${NB.h / OB.h})` }], { easing: EASE });
          A(O, [{ opacity: 1 }, { opacity: 1, offset: colourAt }, { opacity: 0, offset: 0.92 }, { opacity: 0 }], { easing: 'linear' });
        }
      }
      for (const o of old.combo.scene.nodes) {
        if (newIds.has(o.id)) continue;
        const O = oldSvg.querySelector(`[id="node-${safeId(o.id)}"]`);
        if (O) A(O, [{ opacity: 1 }, { opacity: 0 }], { duration: D * 0.5, easing: 'linear' });
      }
      // Everything else of the old proof lifts off quickly.
      for (const sel of ['#fig-edges', '#fig-edge-labels', '#fig-groups', '#fig-notes', '#fig-texts', ':scope > text', ':scope > g:not([id])', '.fig-lifeline-line']) {
        for (const el of oldSvg.querySelectorAll(sel)) A(el, [{ opacity: 1 }, { opacity: 0 }], { duration: D * 0.32, easing: 'linear' });
      }
      // New edges draw along their route; arrowheads and labels land after.
      for (const e of newSvg.querySelectorAll('.fig-edge')) {
        for (const p of e.querySelectorAll('path, line, polyline')) {
          const dashed = p.getAttribute('stroke-dasharray');
          const isStroke = p.getAttribute('fill') === 'none' && !dashed;
          if (isStroke && p.getTotalLength) {
            const L = p.getTotalLength();
            if (L > 0) {
              p.style.strokeDasharray = `${L} ${L}`;
              styled.push(p);
              A(p, [{ strokeDashoffset: L }, { strokeDashoffset: L, offset: 0.36 }, { strokeDashoffset: 0 }], { easing: 'cubic-bezier(0.3, 0.5, 0.2, 1)' });
              continue;
            }
          }
          A(p, [{ opacity: 0 }, { opacity: 0, offset: 0.78 }, { opacity: 1 }], { easing: 'linear' });
        }
      }
      for (const sel of ['#fig-edge-labels', '#fig-notes', '#fig-texts', ':scope > text']) for (const el of newSvg.querySelectorAll(sel)) A(el, [{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }], { easing: 'linear' });
      for (const el of newSvg.querySelectorAll('#fig-groups')) A(el, [{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1 }], { easing: 'linear' });
      A(ghost, [{ opacity: 1 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { easing: 'linear' });
    }

    // Crop marks and sheet edge travel in the overlay; readouts roll.
    const fixedFrom = isFixed(old.combo.medium); const fixedTo = isFixed(next.combo.medium);
    let frames = 0; const t0 = performance.now();
    const state = { t: 0, from: oldR, to: newR, fixedFrom, fixedTo, flip };
    let raf = 0;
    const tick = () => {
      frames++;
      state.t = clamp((performance.now() - t0) / D, 0, 1);
      renderOverlay(state);
      positionCard();
      if (state.t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    let done = false;
    const cleanup = () => {
      if (done) return; done = true;
      cancelAnimationFrame(raf);
      for (const a of anims) a.cancel();
      for (const el of styled) { el.style.transformOrigin = ''; el.style.overflow = ''; el.style.boxShadow = ''; el.style.opacity = ''; el.style.strokeDasharray = ''; }
      ghost.remove(); paper?.remove();
      const ms = performance.now() - t0;
      if (ms > D * 0.8) S.lastFps = Math.round(frames / (ms / 1000));
      renderOverlay();
      positionCard();
      resolve();
    };
    S.anim = { cleanup };
    setTimeout(() => { if (S.anim?.cleanup === cleanup) { S.anim = null; cleanup(); } }, D + 30);
  });
}

// ------------------------------------------------------------ re-solving --
//
// Any combination that is not on file is solved by the background engine.
// The sheet stays browsable meanwhile; a newer request supersedes an older
// one, and Cancel stops the worker.

function estimateMs() {
  const n = ROOT.graph.nodes.length;
  return RT ? RT.estimate(n) : 1000;
}
const splitKey = (key) => { const i = key.indexOf('@'); return [key.slice(0, i), key.slice(i + 1)]; };

// Why this page cannot lay out another combination, in the reader's words.
function unavailableText() {
  if (RT?.reason === 'no-engine') return L('这个页面是浏览版，没有内嵌排版引擎', 'This page is browse-only and carries no layout engine');
  return L('这个浏览器不能在后台重排', 'This browser cannot lay out in the background');
}
function showUnavailable(style, medium) {
  copyParams(style, medium, true).then((ok) => toast(unavailableText(), ok
    ? L('换画风或版面请用命令行，参数已复制。', 'Use the command line to change the style or format; the command is copied.')
    : L(`换画风或版面请用命令行：${paramsText(style, medium).split('\n').pop()}`, `Use the command line to change the style or format: ${paramsText(style, medium).split('\n').pop()}`)));
}

async function commit(style, medium, { fromLink = false } = {}) {
  const key = keyOf(style, medium);
  // Clicking the combination being previewed keeps the sheet as it is: no
  // jump back to the old one and no second re-proof.
  if (S.previewing === key) { clearTimeout(S._hover); adoptPreview(); return; }
  if (S.previewing) await endPreview(true);
  if (key === keyOf(S.style, S.medium) && !S.resolving) return;
  if (ready(key)) { cancelResolve(true); await reproofTo(key); return; }
  if (S.fig === OVERVIEW && ROOT.combos[key]) { cancelResolve(true); await leaveOverviewFor(key); return; }
  if (!canSolve()) { showUnavailable(style, medium); return; }
  const n = ROOT.graph.nodes.length;
  const est = estimateMs();
  if (n > 60 && !fromLink) {
    const ok = await confirmBig(n, est);
    if (!ok) return;
  }
  startResolve(key, est);
}

// The overview exists on screen only: a page or slide combination is shown on
// the full figure.
async function leaveOverviewFor(key) {
  await loadFrame(ROOT, { key });
  S.readable = true; fitNow(false);
  afterCommit();
}

async function reproofTo(key) {
  await showCombo(key, { mode: 'flip' });
  afterCommit();
}

function afterCommit() {
  S.qActive = null;
  if (!S.tabletopManual) setTabletop(S.combo.dark ? 'dark' : 'light', false);
  updateChrome(true);
  syncSide();
  if (S.panelOpen) { renderPanel(); startThumbs(); }
  if (S.exportOpen) renderExport();
  syncUrl();
  const errs = qualityItems().filter((i) => i.sev === 'error').length;
  announce(L(cj('已换成', styleName(S.style), '，', mediumShort(S.medium), '版面', errs ? `，质量检查有 ${errs} 项需要处理` : ''), `Now ${styleName(S.style)}, ${mediumShort(S.medium)}${errs ? `; ${errs} ${errs === 1 ? 'check' : 'checks'} to fix` : ''}`));
}

function endResolve(r) {
  cancelAnimationFrame(r.raf);
  if (S.resolving !== r) return false;
  S.resolving = null;
  setStatus(null);
  S.sheetEl?.classList.remove('resolving');
  renderOverlay();
  return true;
}
function startResolve(key, est) {
  // Only the interface state: the runtime itself supersedes the older run.
  if (S.resolving) endResolve(S.resolving);
  const [style, medium] = splitKey(key);
  const r = { key, est, t0: performance.now(), raf: 0 };
  S.resolving = r;
  S.sheetEl.classList.add('resolving');
  const label = L(cj('正在按', mediumShort(medium), style !== S.style ? `、${styleName(style)}` : '', '重排，', secs(est)),
    `Laying out for ${mediumShort(medium)}${style !== S.style ? ` in ${styleName(style)}` : ''}, ${secs(est)}`);
  r.label = label;
  setStatus(label);
  announce(label);
  const tick = () => { renderOverlay(); r.raf = requestAnimationFrame(tick); };
  r.raf = requestAnimationFrame(tick);
  RT.produce(style, medium).then(async (view) => {
    if (view.svg) addCombo(view);
    if (!endResolve(r)) return;
    if (!view.svg) {
      const d = (view.diagnostics ?? []).find((x) => x.severity === 'error');
      toast(L(cj('排不出', styleName(style), ' × ', mediumShort(medium)), `Could not lay out ${styleName(style)} × ${mediumShort(medium)}`), d?.message ?? '');
      return;
    }
    if (!ready(key) && S.fig === OVERVIEW && ROOT.combos[key]) { await leaveOverviewFor(key); return; }
    if (!ready(key)) { toast(L('这一层没有这个组合', 'This level has no figure for that combination'), L('回到上一层再换。', 'Go back up a level to change it.')); return; }
    await reproofTo(key);
  }, (err) => {
    if (!endResolve(r)) return;
    if (err?.cancelled) return;
    if (!canSolve()) { showUnavailable(style, medium); if (S.panelOpen) renderPanel(); return; }
    toast(L('重排没有完成', 'The layout did not finish'), String(err?.message ?? err));
  });
}
function cancelResolve(silent = false) {
  const r = S.resolving;
  if (!r) return;
  endResolve(r);
  RT?.cancel('cancelled');
  if (!silent) { announce(L('已取消重排', 'Layout cancelled')); toast(L('已取消重排', 'Layout cancelled'), L('样张保持原来的组合。', 'The sheet keeps its current combination.')); }
}
// The engine reports no progress; the line eases towards the estimate and
// never claims to be done before it is.
function resolveProgress() {
  const r = S.resolving;
  if (!r) return 0;
  const t = (performance.now() - r.t0) / Math.max(400, r.est);
  return clamp(1 - Math.exp(-2.2 * t), 0, 0.96);
}

function confirmBig(n, est) {
  return new Promise((resolve) => {
    const d = $('confirm');
    $('confirm-d').textContent = L(`这张图有 ${n} 个节点，重排${secs(est)}。重排期间可以继续浏览当前的样张。`, `This figure has ${n} nodes; laying it out takes ${secs(est)}. You can keep browsing the current sheet meanwhile.`);
    d.classList.add('open');
    const prev = document.activeElement;
    $('confirm-yes').focus();
    const done = (v) => { d.classList.remove('open'); $('confirm-yes').onclick = $('confirm-no').onclick = null; d.onkeydown = null; prev?.focus?.(); resolve(v); };
    $('confirm-yes').onclick = () => done(true);
    $('confirm-no').onclick = () => done(false);
    d.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
  });
}

// Hovering a proof-book thumbnail for 400 ms previews it without committing.
async function startPreview(key) {
  if (S.resolving || S.anim || !ready(key)) return;
  if (key === keyOf(S.style, S.medium)) return;
  S._committed = keyOf(S.style, S.medium);
  await showCombo(key, { mode: 'fade', preview: true });
  renderOverlay();
}
function adoptPreview() {
  const c = S.combo;
  S.previewing = null; S.style = c.style; S.medium = c.medium;
  renderOverlay();
  afterCommit();
}
async function endPreview(silent = false) {
  if (!S.previewing) return;
  const back = S._committed;
  S.previewing = null;
  await showCombo(back, { mode: silent ? 'none' : 'fade' });
}

// Results the background lane solved ahead of time (proof-book thumbnails).
function onRuntime(snap) {
  for (const k of snap.cached) {
    if (ROOT.combos[k]) continue;
    const [s, m] = splitKey(k);
    const v = RT.cached(s, m);
    if (!v?.svg) continue;
    addCombo(v);
    if (S.panelOpen && m === S.medium) hydrateThumb(s);
    if (S.paletteOpen && PAL.waiting === k) { PAL.waiting = null; selectPal(PAL.sel, false); }
  }
  if (!snap.available && S.panelOpen && !S._noWorkerShown) { S._noWorkerShown = true; renderPanel(); }
}
if (RT) RT.subscribe(onRuntime);

// --------------------------------------------------------------- camera --

// Bottom-centre floats re-centre in the space left of an open side panel.
function syncSide() {
  const wide = layoutMode() === 'wide';
  const w = !wide ? 0 : S.panelOpen ? $('panel').offsetWidth + 24 : S.exportOpen ? $('export').offsetWidth + 24 : S.cardExpanded ? $('card').offsetWidth + 24 : 0;
  document.body.classList.toggle('side-open', w > 0);
  document.body.style.setProperty('--side-w', `${w}px`);
  for (const id of ['viewbar', 'hint']) {
    const el = $(id);
    if (!w) {
      el.style.left = '';
      // With 流光 the bar is wider; when the scale bar is long (fixed formats at
      // 1024 px) keep the bar clear of it, as with a side panel open.
      if (id === 'viewbar' && wide) {
        const min = $('scalebar').getBoundingClientRect().right + 8 + el.offsetWidth / 2;
        if (innerWidth / 2 < min) el.style.left = `${min}px`;
      }
      continue;
    }
    const half = el.offsetWidth / 2;
    const minLeft = $('scalebar').getBoundingClientRect().right + 8 + half;
    el.style.left = `${Math.max((innerWidth - w) / 2, id === 'viewbar' ? minLeft : 0)}px`;
  }
}
// The scale bar changes width with the format (millimetre ruler, page view,
// actual size) and rolls its readout after the camera settles: re-clear the
// view bar whenever it does.
if (typeof ResizeObserver === 'function') {
  new ResizeObserver(() => syncSide()).observe($('scalebar'));
  // The conclusions button hangs under the title block, whose height changes
  // when it turns compact or the readout wraps; follow it, never overlap it.
  new ResizeObserver(() => positionCardsToggle()).observe($('titleblock'));
}
function insets() {
  const mode = layoutMode();
  if (S.presenting) return { t: 32, r: 32, b: 32, l: 32 };
  const pad = mode === 'phone' ? 12 : mode === 'narrow' ? 24 : 48;
  let t = 0; let b = innerHeight;
  for (const id of ['titleblock', 'cmdbar', 'actions', 'cards-toggle']) {
    const el = $(id);
    if (!el || getComputedStyle(el).display === 'none') continue;
    t = Math.max(t, el.getBoundingClientRect().bottom);
  }
  for (const id of ['scalebar', 'viewbar', 'minimap']) {
    const el = $(id);
    if (!el || getComputedStyle(el).display === 'none') continue;
    b = Math.min(b, el.getBoundingClientRect().top);
  }
  let r = pad;
  if (mode === 'wide' && (S.panelOpen || S.exportOpen)) r = pad + (S.panelOpen ? $('panel').offsetWidth : $('export').offsetWidth) + 12;
  if (mode === 'wide' && S.cardExpanded) r = Math.max(r, pad + 452);
  let bottom = innerHeight - b + (mode === 'phone' ? 12 : 24);
  if (mode === 'phone' && (S.panelOpen || S.exportOpen)) bottom = Math.max(bottom, Math.min(innerHeight * 0.72, 620) + 12);
  if (mode === 'phone' && $('card').classList.contains('open')) bottom = Math.max(bottom, $('card').offsetHeight + 12);
  return { t: t + (mode === 'phone' ? 12 : 24), r, b: bottom, l: pad };
}
function contentRect(combo = S.combo) {
  const u = unitScale(combo);
  if (S.pageView && S.page) return { x: S.page.x, y: S.page.y, w: S.page.w, h: S.page.h };
  return { x: 0, y: 0, w: combo.width * u, h: combo.height * u };
}
function fitCam(rect = contentRect(), { cap } = {}) {
  const i = insets();
  const W = innerWidth - i.l - i.r; const H = innerHeight - i.t - i.b;
  // A page opened in a hidden tab or a pane that has no size yet would fit to
  // nothing and show the sheet at the 4 % floor; keep the camera and let the
  // resize that follows do the fitting.
  if (W < 48 || H < 48) return S.cam?.k ? { ...S.cam } : { k: 1, x: 0, y: 0 };
  // Interactive figures may grow to 150 % so small ones fill a wide screen.
  const maxK = cap ?? (S.combo.unit === 'px' && !S.pageView ? 1.5 : 4);
  const k = clamp(Math.min(W / rect.w, H / rect.h), 0.04, maxK);
  return { k, x: i.l + (W - rect.w * k) / 2 - rect.x * k, y: i.t + (H - rect.h * k) / 2 - rect.y * k };
}
// A screen figure that, fitted whole, would show labels under 11 px opens at
// a readable zoom instead: fitted to the width where that is enough, else at
// 11 px, starting at the main line. A note offers the whole figure, and
// "Fit to window" (0) still shows it; big figures open the minimap as before.
const READ_MIN = 11;
function readableCam() {
  const c = S.combo;
  if (!c || c.unit !== 'px' || S.pageView || !c.labelSize) return null;
  const whole = fitCam();
  const label = c.labelSize * unitScale(c);
  if (label * whole.k >= READ_MIN) return null;
  const rect = contentRect(); const i = insets();
  const W = innerWidth - i.l - i.r; const H = innerHeight - i.t - i.b;
  // A drawer or panel that leaves the figure less than half the window (a
  // phone with the adjust sheet open): show it whole, not a zoomed sliver.
  if (W < 48 || H < 48 || W < innerWidth * 0.5 || H < innerHeight * 0.5) return null;
  const k = Math.min(1.5, Math.max(W / rect.w, READ_MIN / label));
  if (k <= whole.k * 1.05) return null;
  const u = unitScale(c);
  const start = (S.fig.mainPath ?? []).map((id) => geomById(id)).find(Boolean);
  const fx = start ? (start.x + start.w / 2) * u : rect.x; const fy = start ? (start.y + start.h / 2) * u : rect.y;
  const x = rect.w * k <= W ? i.l + (W - rect.w * k) / 2 - rect.x * k : clamp(i.l + W * 0.3 - fx * k, i.l + W - (rect.x + rect.w) * k, i.l - rect.x * k);
  const y = rect.h * k <= H ? i.t + (H - rect.h * k) / 2 - rect.y * k : clamp(i.t + H * 0.4 - fy * k, i.t + H - (rect.y + rect.h) * k, i.t - rect.y * k);
  if (!S._readNoted) {
    S._readNoted = true;
    setTimeout(() => toast(L('已放大到可读尺寸', 'Zoomed to a readable size'), L('按 0 看全图', 'Press 0 to see it all'), L('看全图', 'See all'), () => seeAll()), 400);
  }
  return { k, x, y };
}
function seeAll(animate = true) { S.readable = false; fitNow(animate); }
function wholeOrReadable() { return (S.readable && readableCam()) || fitCam(); }
function targetCam() {
  if (S.actual) {
    const r = contentRect(); const i = insets();
    const W = innerWidth - i.l - i.r; const H = innerHeight - i.t - i.b;
    return { k: 1, x: i.l + (W - r.w) / 2 - r.x, y: i.t + Math.max(0, (H - r.h) / 2) - r.y };
  }
  return S.fit ? wholeOrReadable() : { ...S.cam };
}
let camRaf = 0;
function applyCam(render = true) {
  const { k, x, y } = S.cam;
  $('world').style.transform = `translate(${x}px, ${y}px) scale(${k})`;
  if (render) { renderOverlay(); positionCard(); updateReadout(); updateMinimapView(); }
}
function animateCam(to, ms = 260) {
  cancelAnimationFrame(camRaf);
  if (reduced()) ms = 0;
  const from = { ...S.cam }; const t0 = performance.now();
  const step = () => {
    const t = ms ? clamp((performance.now() - t0) / ms, 0, 1) : 1;
    const e = easeOut(t);
    S.cam = { k: lerp(from.k, to.k, e), x: lerp(from.x, to.x, e), y: lerp(from.y, to.y, e) };
    applyCam();
    if (t < 1) camRaf = requestAnimationFrame(step);
  };
  step();
}
function zoomAt(f, cx = innerWidth / 2, cy = innerHeight / 2, animate = false) {
  const k = clamp(S.cam.k * f, 0.04, 8);
  const to = { k, x: cx - (cx - S.cam.x) * (k / S.cam.k), y: cy - (cy - S.cam.y) * (k / S.cam.k) };
  S.fit = false; S.actual = false;
  if (animate) animateCam(to, 180); else { S.cam = to; applyCam(); }
  touchTitle();
}
function fitNow(animate = true) { S.fit = true; S.actual = false; const c = wholeOrReadable(); animate ? animateCam(c) : (S.cam = c, applyCam()); if (S.panelOpen) syncPanelChecks(); }
function actualSize(on = !S.actual) {
  S.actual = on; S.fit = !on;
  animateCam(targetCam());
  if (S.panelOpen) syncPanelChecks();
  updateReadout();
  announce(on ? L('实际尺寸：样张按 1:1 显示', 'Actual size: the sheet is shown at 1:1') : L('已适应窗口', 'Fitted to window'));
}
function zoomToIds(ids, pad = 1.6) {
  const boxes = ids.map((id) => geomById(id)).filter(Boolean);
  if (!boxes.length) return;
  const u = unitScale(S.combo);
  const x0 = Math.min(...boxes.map((b) => b.x)) * u; const y0 = Math.min(...boxes.map((b) => b.y)) * u;
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)) * u; const y1 = Math.max(...boxes.map((b) => b.y + b.h)) * u;
  const w = x1 - x0; const h = y1 - y0;
  const rect = { x: x0 - w * (pad - 1) / 2, y: y0 - h * (pad - 1) / 2, w: w * pad, h: h * pad };
  S.fit = false; S.actual = false;
  animateCam(fitCam(rect, { cap: Math.max(S.cam.k, fitCam().k) * 2.5 }));
}
function ensureVisible(id) {
  const r = nodeScreenRect(id);
  if (!r) return;
  const i = insets();
  let dx = 0; let dy = 0;
  if (r.x < i.l) dx = i.l - r.x; else if (r.x + r.w > innerWidth - i.r) dx = innerWidth - i.r - r.x - r.w;
  if (r.y < i.t) dy = i.t - r.y; else if (r.y + r.h > innerHeight - i.b) dy = innerHeight - i.b - r.y - r.h;
  if (dx || dy) { S.fit = false; animateCam({ ...S.cam, x: S.cam.x + dx, y: S.cam.y + dy }, 220); }
}
function nodeScreenRect(id, combo = S.combo, cam = S.cam) {
  const g = geomById(id, combo);
  if (!g) return null;
  const u = unitScale(combo) * cam.k;
  return { x: cam.x + g.x * u, y: cam.y + g.y * u, w: g.w * u, h: g.h * u };
}

// --------------------------------------------------------- journal page --

// "放进版面看": the sheet set into a page drawn at true size, with grey text
// lines, the caption under it and the journal's columns.
function pageSpec(mid) {
  const m = mediumOf(mid);
  const id = mid.split('.').slice(0, 2).join('.');
  const single = mediumOf(`${id}.single`) ?? mediumOf(`${id}.1col`) ?? m;
  const double = mediumOf(`${id}.double`) ?? mediumOf(`${id}.3col`) ?? mediumOf(`${id}.2col`) ?? m;
  const toMm = (v) => (m.unit === 'pt' ? v * 25.4 / 72 : v / PX_MM);
  const colW = toMm(single.width); const textW = Math.max(toMm(double.width), colW);
  const pageW = id === 'paper.nature' ? 210 : 210; const pageH = id === 'paper.nature' ? 276 : 297;
  return { pageW, pageH, colW, textW, gutter: Math.max(0, textW - colW * 2), spans: toMm(m.width) > colW + 1, name: id };
}
function layoutPage() {
  const world = $('world');
  let page = $('page');
  if (!S.pageView || !isPaper(S.medium)) { page?.remove(); S.page = null; return; }
  const sp = pageSpec(S.medium);
  const mm = PX_MM;
  const u = unitScale(S.combo);
  const figW = S.combo.width * u; const figH = S.combo.height * u;
  const left = ((sp.pageW - sp.textW) / 2) * mm; const top = 24 * mm;
  if (!page) { page = document.createElement('div'); page.id = 'page'; world.prepend(page); }
  S.page = { x: -left, y: -top, w: sp.pageW * mm, h: sp.pageH * mm };
  page.style.cssText = `left:${-left}px;top:${-top}px;width:${sp.pageW * mm}px;height:${sp.pageH * mm}px`;
  const lineH = 3.55 * mm; const barH = 1.45 * mm;
  const parts = [];
  parts.push(`<div class="rule" style="left:${left}px;top:${14 * mm}px;width:${sp.textW * mm}px"></div>`);
  parts.push(`<div class="folio" style="left:${left}px;top:${8.6 * mm}px;font-size:${7 * 96 / 72}px">${esc(S.fig.title)}</div>`);
  parts.push(`<div class="folio" style="left:${left}px;top:${(sp.pageH - 14) * mm}px;width:${sp.textW * mm}px;text-align:center;font-size:${7 * 96 / 72}px">3</div>`);
  // Caption under the figure, at 7 pt like the medium's text.
  const capTop = top + figH + 3 * mm;
  const capW = (sp.spans ? sp.textW : sp.colW) * mm;
  const cap = S.fig.caption || '';
  const capFont = 7 * 96 / 72;
  const capLines = cap ? Math.max(1, Math.ceil((cap.length * capFont * 0.98) / capW)) : 2;
  parts.push(cap
    ? `<div class="cap" style="left:${left}px;top:${capTop}px;width:${capW}px;font-size:${capFont}px;line-height:${capFont * 1.3}px"><b>${L('图 1 | ', 'Fig. 1 | ')}</b>${esc(cap)}</div>`
    : `<div class="cap" style="left:${left}px;top:${capTop}px;width:${capW}px;font-size:${capFont}px"><b>${L('图 1 | ', 'Fig. 1 | ')}</b><span style="color:#5D646E">${L('图注', 'Caption')}</span></div>`);
  const capBottom = capTop + capLines * capFont * 1.3 + 4 * mm;
  // Body text: grey bars in each column, around the figure.
  const cols = [[left, sp.colW * mm], [left + (sp.colW + sp.gutter) * mm, sp.colW * mm]];
  const bottom = (sp.pageH - 20) * mm;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  cols.forEach(([x, w], ci) => {
    const occupied = sp.spans || ci === 0;
    let y = occupied ? capBottom : top;
    let n = 0;
    while (y + barH < bottom) {
      const paraEnd = rnd() < 0.09;
      const lw = paraEnd ? w * (0.35 + rnd() * 0.4) : w;
      const indent = n > 0 && rnd() < 0.08 ? 3 * mm : 0;
      parts.push(`<div class="line" style="left:${x + indent}px;top:${y}px;width:${lw - indent}px;height:${barH}px"></div>`);
      y += lineH; n++;
    }
  });
  page.innerHTML = parts.join('');
}

// ------------------------------------------------------- colour vision --

function applyCvd() {
  const sheet = S.sheetEl; if (!sheet) return;
  sheet.querySelector('.cvd-layer')?.remove();
  S.cvdSvg = null;
  const f = S.cvd === 'none' ? '' : `url(#cvd-${S.cvd})`;
  if (S.cvd !== 'none' && S.split) {
    S.svg.style.filter = '';
    const layer = document.createElement('div');
    layer.className = 'cvd-layer';
    layer.innerHTML = S.combo.svg;
    const s = layer.querySelector('svg');
    if (s) { s.removeAttribute('width'); s.removeAttribute('height'); s.setAttribute('preserveAspectRatio', 'none'); s.style.filter = f; s.setAttribute('aria-hidden', 'true'); }
    layer.style.clipPath = `inset(0 0 0 ${S.splitX * 100}%)`;
    sheet.appendChild(layer);
    S.cvdSvg = s;
  } else {
    S.svg.style.filter = f;
  }
  applyFocus();
  applySteps();
  $('flow').style.filter = S.cvd !== 'none' && !S.split ? f : '';
  renderOverlay();
}
const svgRoots = () => [S.svg, S.cvdSvg].filter(Boolean);

// ----------------------------------------------------- focus and dimming --

function litSet() {
  const g = graph();
  const nodes = new Set(); const edges = new Set();
  const addEdge = (e) => { edges.add(e.id); };
  if (S.probe?.path) { for (const id of S.probe.path.nodes) nodes.add(id); for (const id of S.probe.path.edges) edges.add(id); return { nodes, edges }; }
  if (S.probe?.a && !S.probe.b) { nodes.add(S.probe.a); return { nodes, edges }; }
  if (S.reach) { for (const id of S.reach.nodes) nodes.add(id); for (const id of S.reach.edges) edges.add(id); return { nodes, edges }; }
  if (S.lens) { for (const n of g.nodes) if (n.role === S.lens) nodes.add(n.id); for (const e of g.edges) if (nodes.has(e.from) && nodes.has(e.to)) addEdge(e); return { nodes, edges }; }
  const focusId = S.peek ?? S.sel;
  if (focusId) {
    nodes.add(focusId);
    for (const e of g.edges) if (e.from === focusId || e.to === focusId) { nodes.add(e.from); nodes.add(e.to); addEdge(e); }
    return { nodes, edges };
  }
  if (S.view) {
    const v = g.views.find((x) => x.id === S.view);
    if (v?.focus?.length) { for (const id of v.focus) nodes.add(id); for (const e of g.edges) if (nodes.has(e.from) && nodes.has(e.to)) addEdge(e); return { nodes, edges }; }
  }
  return null;
}
function applyFocus() {
  const lit = litSet();
  for (const root of svgRoots()) {
    root.classList.toggle('has-focus', !!lit);
    for (const el of root.querySelectorAll('.is-lit')) el.classList.remove('is-lit');
    if (!lit) continue;
    for (const id of lit.nodes) {
      root.querySelector(`[id="node-${safeId(id)}"]`)?.classList.add('is-lit');
      for (const n of root.querySelectorAll(`.fig-note[data-at="${CSS.escape(id)}"]`)) n.classList.add('is-lit');
    }
    for (const id of lit.edges) {
      root.querySelector(`[id="edge-${safeId(id)}"]`)?.classList.add('is-lit');
      root.querySelector(`[id="label-${safeId(id)}"]`)?.classList.add('is-lit');
    }
    for (const gEl of root.querySelectorAll('.fig-group')) {
      const gid = gEl.id.replace(/^group-/, '');
      const geo = S.combo.scene.groups.find((x) => safeId(x.id) === gid);
      if (geo && geo.memberIds.some((m) => lit.nodes.has(m))) gEl.classList.add('is-lit');
    }
  }
  renderOverlay();
}
function applySteps() {
  const ord = order();
  const shown = S.steps == null ? null : new Set(ord.slice(0, S.steps));
  for (const root of svgRoots()) {
    for (const el of root.querySelectorAll('.step-off')) el.classList.remove('step-off');
    if (!shown) continue;
    for (const n of S.combo.scene.nodes) if (!shown.has(n.id)) root.querySelector(`[id="node-${safeId(n.id)}"]`)?.classList.add('step-off');
    for (const el of root.querySelectorAll('.fig-note')) if (!shown.has(el.dataset.at)) el.classList.add('step-off');
    for (const e of graph().edges) if (!(shown.has(e.from) && shown.has(e.to))) {
      root.querySelector(`[id="edge-${safeId(e.id)}"]`)?.classList.add('step-off');
      root.querySelector(`[id="label-${safeId(e.id)}"]`)?.classList.add('step-off');
    }
    for (const g of S.combo.scene.groups) if (!g.memberIds.some((m) => shown.has(m))) root.querySelector(`[id="group-${safeId(g.id)}"]`)?.classList.add('step-off');
  }
}

// -------------------------------------------------------------- overlay --

const NS = 'http://www.w3.org/2000/svg';
const CROP_SOFT = 0.4; // crop-mark strength on the interactive medium
function renderOverlay(anim = null) {
  const ov = $('overlay');
  if (!S.combo) return;
  const parts = [];
  const r = anim ? lerpRect(anim.from, anim.to, easeOut(anim.t)) : screenRectOf(S.combo, S.cam);
  // Every medium has crop marks, so they always travel to the new format:
  // full strength on fixed-size media, light on the interactive one.
  const cropOf = (fx) => (fx ? 1 : CROP_SOFT);
  const cropOpacity = anim ? lerp(cropOf(anim.fixedFrom), cropOf(anim.fixedTo), easeOut(anim.t)) : cropOf(isFixed(S.combo.medium));
  if (anim?.flip) parts.push(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="none" stroke="var(--sheet-edge)" stroke-width="1" rx="2"/>`);
  if (!S.pageView) {
    const g = 7; const L = 14;
    const cm = (x, y, sx, sy) => `M${x + sx * g} ${y}h${sx * L}M${x} ${y + sy * g}v${sy * L}`;
    parts.push(`<path class="crop" opacity="${cropOpacity}" d="${cm(r.x, r.y, -1, -1)}${cm(r.x + r.w, r.y, 1, -1)}${cm(r.x, r.y + r.h, -1, 1)}${cm(r.x + r.w, r.y + r.h, 1, 1)}"/>`);
  }
  // Progress line between the top crop marks while re-solving.
  if (S.resolving) {
    const y = r.y - 12; const x0 = r.x; const x1 = r.x + r.w;
    parts.push(`<line class="progress-track" x1="${x0}" y1="${y}" x2="${x1}" y2="${y}"/>`);
    parts.push(`<line class="progress" x1="${x0}" y1="${y}" x2="${x0 + (x1 - x0) * resolveProgress()}" y2="${y}"/>`);
  }
  if (S.previewing && !anim) parts.push(`<text class="preview-tag" x="${r.x}" y="${r.y - 12}">${L(`预览：${esc(styleName(S.combo.style))}，点按换成这种画风`, `Preview: ${esc(styleName(S.combo.style))}. Click to use this style`)}</text>`);
  if (!anim) {
    // Selection / keyboard focus ring: 2 px, outside the node.
    const selId = S.sel;
    if (selId) {
      const nr = nodeScreenRect(selId);
      if (nr) parts.push(`<rect class="sel" x="${nr.x - 4}" y="${nr.y - 4}" width="${nr.w + 8}" height="${nr.h + 8}" rx="6"/>`);
      const leader = S._leader;
      if (leader) parts.push(`<path class="leader" d="M${leader.map((p) => p.join(' ')).join('L')}"/><circle class="leader-dot" cx="${leader[0][0]}" cy="${leader[0][1]}" r="2.5"/>`);
    }
    if (S.probe?.a && !S.probe.path) {
      const nr = nodeScreenRect(S.probe.a);
      if (nr) parts.push(`<rect class="sel" x="${nr.x - 4}" y="${nr.y - 4}" width="${nr.w + 8}" height="${nr.h + 8}" rx="6" stroke-dasharray="4 3"/>`);
    }
    if (S.flowDot) parts.push(`<circle class="probe-ring" cx="${S.flowDot.x}" cy="${S.flowDot.y}" r="9" opacity=".45"/><circle class="probe-dot" cx="${S.flowDot.x}" cy="${S.flowDot.y}" r="4.5"/>`);
    parts.push(proofMarks());
    if (S.split && S.cvd !== 'none') {
      const x = r.x + r.w * S.splitX;
      parts.push(`<line class="split-line" x1="${x}" y1="${r.y - 6}" x2="${x}" y2="${r.y + r.h + 6}"/>`);
    }
  }
  ov.innerHTML = parts.join('');
  // Split handle and tags live outside the SVG so they can take pointers.
  const showSplit = !anim && S.split && S.cvd !== 'none';
  const hd = $('split-handle');
  hd.classList.toggle('on', showSplit);
  $('split-l').classList.toggle('on', showSplit);
  $('split-r').classList.toggle('on', showSplit);
  if (showSplit) {
    const x = r.x + r.w * S.splitX;
    const y = clamp(r.y + r.h / 2, 80, innerHeight - 80);
    hd.style.left = `${x}px`; hd.style.top = `${y}px`;
    const tl = $('split-l'); const tr = $('split-r');
    tl.textContent = L('正常', 'Normal'); tr.textContent = cvdList().find((c) => c[0] === S.cvd)[1];
    tl.style.left = `${Math.max(r.x, 8)}px`; tl.style.top = `${Math.max(r.y - 34, 64)}px`;
    tr.style.left = `${Math.min(r.x + r.w, innerWidth - 8) - tr.offsetWidth}px`; tr.style.top = `${Math.max(r.y - 34, 64)}px`;
  }
}
const lerpRect = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });

// ------------------------------------------------------ quality / proof --

function pairNames(ev) {
  return (ev?.pairs ?? []).map((p) => {
    const names = (p.pair ?? []).map((k) => pick(KIND_PAIR[k]) ?? nodeById(k)?.label ?? k);
    return L(names.join('和'), andList(names));
  }).join(L('，', '; '));
}
// Author-facing wording for each check, with the suggested fix.
function diagText(d, combo) {
  const ev = d.evidence ?? {};
  const unit = combo.unit === 'pt' ? 'pt' : L('像素', 'px');
  const m = mediumOf(combo.medium);
  const mName = mediumName(combo.medium);
  const styleNames = (d.fixes ?? []).filter((f) => f.op === 'style' && f.value).map((f) => styleName(f.value));
  const orStyles = styleNames.length
    ? L(`换成${styleNames.slice(0, 3).join('、')}`, `switch to ${styleNames.slice(0, 3).join(', ').replace(/, ([^,]*)$/, ' or $1')}`)
    : L('换一种画风', 'switch to another style');
  const cap = (t) => t[0].toUpperCase() + t.slice(1);
  switch (d.code) {
    case 'color/cvd-collision': {
      const v = pick(VISION[ev.pairs?.[0]?.vision]) ?? L('色盲', 'color-blind');
      return L(
        { t: `在${v}读者眼里，${pairNames(ev)}几乎是同一种颜色`, f: `形状和标记还能区分它们。要更稳妥，可以给其中一类换一种形状，或者${orStyles}。` },
        { t: `To ${v} readers, ${pairNames(ev)} look almost the same color`, f: `Shapes and marks still tell them apart. To be safe, give one of them another shape, or ${orStyles}.` });
    }
    case 'color/gray-collision':
      return L(
        { t: `印成灰度后，${pairNames(ev)}几乎一样深`, f: `形状和标记还能区分它们。要黑白印刷，可以${orStyles}。` },
        { t: `In grayscale, ${pairNames(ev)} come out almost equally dark`, f: `Shapes and marks still tell them apart. For black-and-white print, ${orStyles}.` });
    case 'color/graphic-contrast':
      return L(
        { t: `分组边框和底色的对比度只有 ${ev.ratio}:1，图形至少要 ${ev.required ?? 3}:1`, f: '加深分组边框，或者换一种画风。' },
        { t: `Group borders reach only ${ev.ratio}:1 against the background; graphics need ${ev.required ?? 3}:1`, f: 'Darken the group borders, or switch to another style.' });
    case 'medium/dark-paper':
      return L(
        { t: cj(styleName(combo.style), '是深色底，', mName, '不印深色底'), f: `${orStyles}。` },
        { t: `${styleName(combo.style)} has a dark background; ${mName} does not print dark backgrounds`, f: `${cap(orStyles)}.` });
    case 'type/font-not-allowed':
      return L(
        { t: cj(mName, `不接受手写字体${m.fontNames?.length ? `，要求 ${m.fontNames.join(' 或 ')}` : ''}`), f: `${orStyles}。` },
        { t: `${mName} does not accept handwritten fonts${m.fontNames?.length ? `; it asks for ${m.fontNames.join(' or ')}` : ''}`, f: `${cap(orStyles)}.` });
    case 'type/too-small':
    case 'type/min-size':
      return L(
        { t: `${mName} 要求字号不小于 ${m.minType} ${unit}，这张图要缩到 ${ev.measured ?? ev.size ?? '更小'} ${unit} 才放得下`, f: '拆成总览和细节两页，或者缩短标签。' },
        { t: `${mName} needs text of at least ${m.minType} ${unit}; this figure only fits at ${ev.measured ?? ev.size ?? 'a smaller size'} ${unit}`, f: 'Split it into an overview and a detail page, or shorten the labels.' });
    case 'type/below-floor':
      return L(
        { t: `${mName} 要求字号不小于 ${ev.floor} ${ev.unit ?? unit}，这张图要缩到 ${ev.finalSize} ${ev.unit ?? unit} 才放得下`, f: '拆成总览和细节两页，或者缩短最长的标签。' },
        { t: `${mName} needs text of at least ${ev.floor} ${ev.unit ?? unit}; this figure only fits at ${ev.finalSize} ${ev.unit ?? unit}`, f: 'Split it into an overview and a detail page, or shorten the longest labels.' });
    case 'medium/physical-capacity':
    case 'medium/overflow': {
      const w = Math.round(ev.naturalWidth ?? ev.width ?? 0); const h = Math.round(ev.naturalHeight ?? ev.height ?? 0);
      const mw = Math.round(ev.allowedWidth ?? ev.maxWidth ?? 0); const mh = Math.round(ev.allowedHeight ?? ev.maxHeight ?? 0);
      const u = ev.unit ?? unit;
      return L(
        { t: `按最小字号排出来是 ${w} × ${h} ${u}，${mName} 只有 ${mw} × ${mh} ${u}`, f: '改成从上往下排，缩短最长的标签，或者拆成总览和细节两张图。' },
        { t: `At the smallest allowed text the figure is ${w} × ${h} ${u}; ${mName} has ${mw} × ${mh} ${u}`, f: 'Lay it out top to bottom, shorten the longest labels, or split it into an overview and a detail figure.' });
    }
    case 'geom/near-miss': {
      const p = ev.pairs?.[0];
      const a = p && nodeById(p.pair[0])?.label; const b = p && nodeById(p.pair[1])?.label;
      return L(
        { t: `${p ? `${a}和${b}` : '两个节点'}只差 ${p?.off ?? 1} ${unit}没有对齐`, f: '让对齐的节点标签长度接近一些。' },
        { t: `${p ? `${a} and ${b}` : 'Two nodes'} miss alignment by ${p?.off ?? 1} ${unit}`, f: 'Make the labels of aligned nodes closer in length.' });
    }
    case 'geom/parallel-overlap':
      return L(
        { t: `两条连线叠在一起走了 ${Math.round(ev.length ?? 0)} ${unit}`, f: '删掉其中一条，或者把它们合并成一条。' },
        { t: `Two edges run on top of each other for ${Math.round(ev.length ?? 0)} ${unit}`, f: 'Remove one of them, or merge them into one.' });
    case 'geom/crossings':
      return L(
        { t: `连线交叉 ${ev.count} 处，这种图建议不超过 ${ev.budget} 处`, f: '按主线顺序排列节点，或者拆成总览和细节两张图。' },
        { t: `Edges cross ${ev.count} times; this kind of figure should stay at ${ev.budget} or fewer`, f: 'Order the nodes along the main path, or split it into an overview and a detail figure.' });
    case 'geom/too-many-bends':
      return L(
        { t: `一条连线拐了 ${ev.bends} 次`, f: '调整节点顺序或连线的出入方向。' },
        { t: `An edge bends ${ev.bends} times`, f: 'Reorder the nodes or change where the edge enters and leaves.' });
    case 'geom/short-segment':
      return L(
        { t: `一条连线上有 ${ev.length} ${unit}长的小折`, f: '调整节点顺序，让连线走直。' },
        { t: `An edge has a ${ev.length} ${unit} jog`, f: 'Reorder the nodes so the edge runs straight.' });
    default:
      return L({ t: `${gateName(d.gate)}检查没有通过`, f: d.message }, { t: `${gateName(d.gate)} check failed`, f: d.message });
  }
}
function qualityItems(combo = S.combo) {
  const folded = new Map();
  for (const d of combo.diagnostics) {
    if (d.severity !== 'error' && d.severity !== 'warn') continue;
    // "Does not fit" is reported twice by the engine (physical capacity and
    // overflow); the author sees it once.
    const k = `${d.severity}|${d.code === 'medium/physical-capacity' ? 'medium/overflow' : d.code}`;
    if (!folded.has(k)) folded.set(k, { ...diagText(d, combo), sev: d.severity, gate: d.gate, code: d.code, list: [] });
    folded.get(k).list.push(d);
  }
  const items = [...folded.values()];
  for (const it of items) if (it.list.length > 1) {
    const n = it.list.length;
    if (it.code === 'geom/too-many-bends') { const most = Math.max(...it.list.map((d) => d.evidence?.bends ?? 0)); it.t = L(`${n} 条连线拐弯太多，最多的拐了 ${most} 次`, `${n} edges bend too often, the worst ${most} times`); }
    else if (it.code === 'geom/parallel-overlap') { it.t = L(`${n} 处连线叠在一起走`, `${n} places where edges run on top of each other`); }
    else if (it.code === 'geom/short-segment') { it.t = L(`${n} 条连线上有很短的小折`, `${n} edges have short jogs`); }
    else it.t = L(`${it.t}（${n} 处）`, `${it.t} (${n} places)`);
  }
  items.sort((a, b) => (a.sev === b.sev ? 0 : a.sev === 'error' ? -1 : 1));
  return items;
}
function targetsOf(d) {
  const ev = d.evidence ?? {};
  const out = [];
  const [kind, id] = String(d.subject ?? '').split(/:(.*)/s);
  if (kind === 'node') out.push(['node', id]);
  else if (kind === 'group') out.push(['group', id]);
  else if (kind === 'edge') out.push(['edge', id]);
  for (const p of ev.pairs ?? []) {
    for (const n of p.nodes ?? []) out.push(['node', n]);
    if (Array.isArray(p.pair) && p.axis) for (const n of p.pair) out.push(['node', n]);
    if (Array.isArray(p) && p.length === 2) for (const e of p) out.push(['edge', e]);
  }
  for (const e of ev.edges ?? []) out.push(['edge', e]);
  if (ev.edge) out.push(['edge', ev.edge]);
  if (!out.length) out.push(['sheet', null]);
  return out;
}
function proofMarks() {
  if (S.qActive == null || !S.svg) return '';
  const it = qualityItems()[S.qActive];
  if (!it) return '';
  const seen = new Set();
  const marks = [];
  for (const d of it.list) for (const t of targetsOf(d)) { const k = t.join(':'); if (!seen.has(k)) { seen.add(k); marks.push(t); } }
  const out = [];
  const sheetR = S.sheetEl.getBoundingClientRect();
  let n = 0;
  for (const [kind, id] of marks.slice(0, 40)) {
    if (kind === 'sheet') {
      // Whole-sheet problem: a bracket down the left margin, as a proofreader would.
      const x = sheetR.left - 14;
      out.push(`<path class="proof" d="M${x + 6} ${sheetR.top}h-6v${sheetR.height}h6"/>`);
      out.push(badge(x - 14, sheetR.top + 10, ++n));
      continue;
    }
    const el = S.svg.querySelector(`[id="${kind}-${safeId(id)}"]`);
    if (!el) continue;
    const b = el.getBoundingClientRect();
    if (!b.width && !b.height) continue;
    const cx = b.left + b.width / 2; const cy = b.top + b.height / 2;
    const rx = b.width / 2 + 9; const ry = Math.max(b.height / 2 + 9, 12);
    // A slightly open loop, like a hand-drawn proof circle.
    out.push(`<path class="proof" d="M${cx + rx * 0.94} ${cy - ry * 0.34}A${rx} ${ry} 0 1 0 ${cx + rx * 0.72} ${cy + ry * 0.7}"/>`);
    if (n < 12) out.push(badge(cx + rx * 0.94 + 4, cy - ry * 0.34 - 10, ++n));
  }
  return out.join('');
}
const badge = (x, y, n) => `<circle class="proof-badge" cx="${x}" cy="${y}" r="8"/><text class="proof-num" x="${x}" y="${y + 4}" text-anchor="middle">${n}</text>`;

// -------------------------------------------------------- detail card --

function selectNode(id, { open = true, center = false } = {}) {
  if (S.tool === 'probe') { probePick(id); return; }
  if (S.sel !== id) S._cardOff = null;
  S.sel = id; S.reach = null;
  applyFocus();
  if (open) openCard(id);
  if (center || (open && layoutMode() !== 'wide')) ensureVisible(id);
  const n = nodeById(id);
  announce(`${n.label}${L('，', ', ')}${roleName(n.role)}`);
}
function clearSelection() {
  S.sel = null; S.reach = null; S._leader = null;
  closeCard();
  applyFocus();
  setHint();
}
function roleLine(n) {
  const bits = [roleName(n.role)];
  if (n.state && STATE[n.state]) bits.push(pick(STATE[n.state]));
  if (n.focal) bits.push(L('重点', 'key'));
  return bits.filter(Boolean).join(L('，', ', '));
}
function noteHtml(note) {
  if (!note) return '';
  if (/\$[^$]+\$/.test(note)) return `<p class="note"><span class="muted">${L('公式', 'Formula')}</span> <code>${esc(note.replace(/^\$|\$$/g, ''))}</code></p>`;
  return `<p class="note">${esc(note)}</p>`;
}
function highlight(code) {
  // Tokenise the raw text first, then escape each piece, so markup never
  // ends up inside a string or comment match.
  const re = /(#.*$|\/\/.*$)|("""|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b(class|def|return|for|in|if|else|elif|while|import|from|with|as|self|None|True|False|lambda|super|const|let|var|function|export|async|await|new|try|except|catch|throw|raise|yield|func|package|type|struct|interface|defer|go|nil|null|true|false|fn|pub|impl|match|public|private|static|void)\b/gm;
  let out = ''; let last = 0; let m;
  while ((m = re.exec(code))) {
    out += esc(code.slice(last, m.index));
    out += `<span class="${m[1] ? 'c' : m[2] ? 's' : 'k'}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(code.slice(last));
}
function codeBlock(src, startLine, maxLines = Infinity) {
  const lines = src.snippet.split('\n').slice(0, maxLines);
  return `<pre class="code" tabindex="0" aria-label="${esc(src.path)} ${L('源码', 'source')}">${lines.map((l, i) => `<span class="ln" data-n="${startLine + i}">${highlight(l) || ' '}</span>`).join('')}</pre>`;
}
function cardHtml(n) {
  const g = graph();
  const ups = (g.rev[n.id] ?? []).map((s) => s.from);
  const downs = (g.adj[n.id] ?? []).map((s) => s.to);
  const parts = [];
  parts.push(`<div class="card-head"><div style="flex:1;min-width:0"><h2 id="card-title">${esc(n.label)}</h2><div class="role">${esc(roleLine(n))}</div></div><button class="btn icon quiet" data-act="close" type="button" aria-label="${L('关闭详情', 'Close details')}">${icon('close')}</button></div>`);
  parts.push(noteHtml(n.note));
  if (n.metrics && Object.keys(n.metrics).length) parts.push(`<div class="section"><h3>${L('关键指标', 'Key metrics')}</h3><dl>${Object.entries(n.metrics).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`);
  if (n.spanInfo) {
    const si = n.spanInfo; const u = si.unit ?? 'ms';
    parts.push(`<div class="section"><h3>${L('耗时', 'Timing')}</h3><dl><dt>${L('开始', 'Start')}</dt><dd>${esc(si.start)} ${esc(u)}</dd><dt>${L('时长', 'Duration')}</dt><dd>${esc(si.duration)} ${esc(u)}</dd>${si.service ? `<dt>${L('服务', 'Service')}</dt><dd>${esc(si.service)}</dd>` : ''}${si.critical ? `<dt>${L('关键路径', 'Critical path')}</dt><dd>${L('在关键路径上', 'On the critical path')}</dd>` : ''}</dl></div>`);
  }
  // Tables and classes: their fields, folded to a few rows on the floating card.
  const rows = Array.isArray(n.columns) && n.columns.length
    ? n.columns.map((c) => [`${Array.isArray(c.keys) && c.keys.length ? `${c.keys.join(' ').toUpperCase()} ` : ''}${c.name ?? c.left ?? c.rawLeft ?? ''}`, c.type ?? c.right ?? c.rawRight ?? ''])
    : Array.isArray(n.members) ? n.members.flatMap((sec) => (sec.rows ?? []).map((r) => [`${r.keyBadge ? `${r.keyBadge} ` : ''}${r.rawLeft ?? ''}`, r.rawRight ?? ''])) : [];
  if (rows.length) {
    const max = S.cardExpanded ? rows.length : 6;
    parts.push(`<div class="section"><h3>${L(`字段（${rows.length}）`, `Fields (${rows.length})`)}</h3><dl class="fields">${rows.slice(0, max).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${rows.length > max ? `<div class="small">${L(`还有 ${rows.length - max} 个，展开查看`, `${rows.length - max} more; expand to see them`)}</div>` : ''}</div>`);
  }
  if (S.fig.expand?.[n.id]) parts.push(`<div class="section"><button class="btn solid" type="button" data-act="drill">${icon('expand', 'sm')}${L(`展开「${esc(n.label)}」`, `Open ${esc(n.label)}`)}</button></div>`);
  if (n.drilldown && SUBS[n.drilldown]) parts.push(`<div class="section"><button class="btn solid" type="button" data-act="drill">${icon('expand', 'sm')}${L(`进入「${esc(SUBS[n.drilldown].title)}」`, `Open ${esc(SUBS[n.drilldown].title)}`)}</button></div>`);
  // The floating card stays short (it has to find room beside the node):
  // neighbours and actions share one row, and the source preview is folded.
  // The expanded panel has room for the neighbour list and the full code.
  if (ups.length || downs.length) {
    if (S.cardExpanded) {
      const chip = (id, dir) => `<button class="chip" type="button" data-go="${esc(id)}"><span class="dir">${dir}</span>${esc(nodeById(id)?.label ?? id)}</button>`;
      parts.push(`<div class="section"><h3>${L('上下游', 'Neighbours')}</h3><div class="chips">${ups.map((id) => chip(id, L('上游', 'In'))).join('')}${downs.map((id) => chip(id, L('下游', 'Out'))).join('')}</div>
        <div class="acts">${ups.length ? `<button class="btn solid" type="button" data-act="up">${L('只看上游', 'Upstream only')}</button>` : ''}${downs.length ? `<button class="btn solid" type="button" data-act="down">${L('只看下游', 'Downstream only')}</button>` : ''}<button class="btn solid" type="button" data-act="probe">${L('从这里探路', 'Probe from here')}</button></div></div>`);
    } else {
      const names = (ids) => ids.map((id) => nodeById(id)?.label ?? id).join(L('、', ', '));
      parts.push(`<div class="section flowrow">${ups.length ? `<button class="btn solid" type="button" data-act="up" title="${L('只看上游：', 'Upstream only: ')}${esc(names(ups))}">${L('上游', 'Upstream')} <span class="num">${ups.length}</span></button>` : ''}${downs.length ? `<button class="btn solid" type="button" data-act="down" title="${L('只看下游：', 'Downstream only: ')}${esc(names(downs))}">${L('下游', 'Downstream')} <span class="num">${downs.length}</span></button>` : ''}<button class="btn solid" type="button" data-act="probe">${L('从这里探路', 'Probe from here')}</button></div>`);
    }
  }
  const src = (n.sources ?? []).find((s) => s.verified && s.snippet);
  if (src) {
    const file = src.path.split('/').pop();
    const l0 = src.lines?.[0] ?? 1; const l1 = src.lines?.[1] ?? l0;
    if (S.cardExpanded) {
      parts.push(`<div class="section"><h3>${L('源码', 'Source')}</h3><div class="src-file"><span class="f">${esc(src.path)}</span><span class="muted">${L(`第 ${l0}–${l1} 行`, `lines ${l0}–${l1}`)}</span></div>${codeBlock(src, l0)}
        <div class="acts"><button class="btn solid" type="button" data-act="repo">${icon('link', 'sm')}${L('在仓库中打开', 'Open in repository')}</button><button class="btn solid" type="button" data-act="copy-src">${icon('copy', 'sm')}${L('复制代码', 'Copy code')}</button></div></div>`);
    } else {
      parts.push(`<details class="section src-peek"${S.srcPeek ? ' open' : ''}><summary class="src-file"><span class="f">${esc(file)}</span><span class="muted">${L(`第 ${l0}–${l1} 行`, `lines ${l0}–${l1}`)}</span>${src.symbol ? `<span class="muted">${esc(src.symbol)}</span>` : ''}</summary>${codeBlock(src, l0, 3)}</details>`);
    }
  }
  return parts.join('');
}
function openCard(id) {
  const n = nodeById(id); if (!n) return;
  const card = $('card');
  $('card-body').innerHTML = cardHtml(n);
  $('card-foot').innerHTML = S.cardExpanded
    ? `<span class="small">${L('按 Esc 收回', 'Esc to collapse')}</span><button class="btn" type="button" data-act="collapse">${icon('collapse', 'sm')}${L('收回', 'Collapse')}</button>`
    : `<span class="small">${(n.sources ?? []).some((s) => s.snippet) ? L('展开看完整源码', 'Full source in the side panel') : L('展开成整高面板', 'More in the side panel')}</span><button class="btn" type="button" data-act="expand" aria-keyshortcuts="Enter">${icon('expand', 'sm')}${L('展开', 'Expand')} <kbd>Enter</kbd></button>`;
  card.setAttribute('aria-labelledby', 'card-title');
  card.classList.add('open');
  card.classList.toggle('expanded', S.cardExpanded);
  positionCard();
}
function closeCard() {
  const card = $('card');
  const was = S.cardExpanded;
  card.classList.remove('open', 'expanded');
  S.cardExpanded = false; S._leader = null;
  syncSide();
  if (was && S.fit) fitNow();
  renderOverlay();
}
function toggleExpand(on = !S.cardExpanded) {
  if (!S.sel) return;
  const card = $('card');
  const from = card.getBoundingClientRect();
  S.cardExpanded = on;
  openCard(S.sel);
  // The card grows along the leader into the full-height panel.
  if (!reduced() && layoutMode() === 'wide') {
    const to = card.getBoundingClientRect();
    card.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: 200, easing: EASE });
  }
  syncSide();
  // The sheet moves over for the full-height panel; animating a fit and then
  // nudging the camera would cancel the fit, so it is one or the other.
  if (S.fit) fitNow();
  else if (on) ensureVisible(S.sel);
}
function positionCard() {
  const card = $('card');
  if (!card.classList.contains('open') || !S.sel) { S._leader = null; return; }
  const nr = nodeScreenRect(S.sel);
  if (!nr) return;
  const mode = layoutMode();
  if (mode !== 'wide' || S.cardExpanded) {
    card.style.left = ''; card.style.top = '';
    const cr = card.getBoundingClientRect();
    // As a full-height panel the card is anchored by the selection ring alone.
    S._leader = null;
    return;
  }
  const cw = card.offsetWidth; const ch = card.offsetHeight;
  const i = { t: 12, b: 12, l: 12, r: 12 + (S.panelOpen ? $('panel').offsetWidth + 12 : 0) };
  const vw = innerWidth; const vh = innerHeight;
  // Other floats are obstacles: the card never covers them.
  const obstacles = ['titleblock', 'cards-toggle', 'cards-sheet', 'cmdbar', 'actions', 'scalebar', 'viewbar', 'minimap', 'hint']
    .map((id) => $(id)).filter((el) => el && getComputedStyle(el).display !== 'none').map((el) => { const b = el.getBoundingClientRect(); return { x: b.left - 8, y: b.top - 8, w: b.width + 16, h: b.height + 16 }; }).filter((b) => b.w > 16);
  // Search the free table for the spot that covers the fewest lit nodes, then
  // the least of the sheet, while staying close to the node.
  const area = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const sheetR = screenRectOf(S.combo, S.cam);
  const lit = [S.sel, ...(graph().adj[S.sel] ?? []).map((s) => s.to), ...(graph().rev[S.sel] ?? []).map((s) => s.from)].map((id) => nodeScreenRect(id)).filter(Boolean).map((b) => ({ x: b.x - 8, y: b.y - 8, w: b.w + 16, h: b.h + 16 }));
  const pad = { x: nr.x - 24, y: nr.y - 24, w: nr.w + 48, h: nr.h + 48 };
  const cost = (x, y) => {
    const r = { x, y, w: cw, h: ch };
    const gx = Math.max(0, x - (nr.x + nr.w), nr.x - (x + cw)); const gy = Math.max(0, y - (nr.y + nr.h), nr.y - (y + ch));
    return area(r, pad) * 1000 + obstacles.reduce((s, b) => s + area(r, b) * 1000, 0) + lit.reduce((s, b) => s + area(r, b) * 40, 0) + area(r, sheetR) + Math.hypot(gx, gy) * 150;
  };
  const xs = [nr.x + nr.w + 40, nr.x - 40 - cw]; const ys = [nr.y + nr.h + 40, nr.y - 40 - ch];
  for (let x = i.l; x <= vw - i.r - cw; x += 32) xs.push(x);
  for (let y = i.t; y <= vh - i.b - ch; y += 32) ys.push(y);
  let pick = null;
  for (const x of xs) for (const y of ys) {
    if (x < i.l || x + cw > vw - i.r || y < i.t || y + ch > vh - i.b) continue;
    const c = cost(x, y);
    if (!pick || c < pick.c) pick = { x, y, c };
  }
  // Keep the card where it was relative to the node unless that got clearly worse.
  const prev = S._cardOff && { x: nr.x + S._cardOff.x, y: nr.y + S._cardOff.y };
  if (prev && prev.x >= i.l && prev.x + cw <= vw - i.r && prev.y >= i.t && prev.y + ch <= vh - i.b && cost(prev.x, prev.y) <= (pick?.c ?? Infinity) * 1.25 + 4000) pick = { ...prev };
  pick ??= { x: clamp(nr.x + nr.w + 40, i.l, vw - i.r - cw), y: clamp(nr.y, i.t, vh - i.b - ch) };
  S._cardOff = { x: pick.x - nr.x, y: pick.y - nr.y };
  pick.side = pick.x >= nr.x + nr.w ? 'right' : pick.x + cw <= nr.x ? 'left' : pick.y >= nr.y + nr.h ? 'below' : 'above';
  card.style.left = `${pick.x}px`; card.style.top = `${pick.y}px`;
  // A drafting leader: an oblique line from the node's corner, then a short
  // horizontal shoulder into the card, so it clears the neighbours.
  const R = pick.side === 'right'; const L = pick.side === 'left';
  if (R || L) {
    const ex = R ? pick.x : pick.x + cw;
    const cardMid = pick.y + ch / 2; const nodeMid = nr.y + nr.h / 2;
    const up = cardMid < nr.y; const down = cardMid > nr.y + nr.h;
    const sx = (R ? nr.x + nr.w : nr.x) + (R ? 3 : -3);
    const sy = up ? nr.y - 3 : down ? nr.y + nr.h + 3 : nodeMid;
    const ey = clamp(up ? nr.y - 40 : down ? nr.y + nr.h + 40 : nodeMid, pick.y + 20, pick.y + ch - 20);
    const kx = ex + (R ? -20 : 20);
    S._leader = [[sx, sy], [kx, ey], [ex, ey]];
  } else {
    const below = pick.side === 'below';
    const sx = nr.x + nr.w / 2; const sy = below ? nr.y + nr.h + 4 : nr.y - 4;
    const ex = clamp(sx, pick.x + 20, pick.x + cw - 20); const ey = below ? pick.y : pick.y + ch;
    S._leader = [[sx, sy], [ex, ey + (below ? -0 : 0)]];
  }
  if (!S.anim) renderOverlay();
}
$('card').addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) { selectNode(go.dataset.go, { center: true }); return; }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  if (act === 'close') clearSelection();
  else if (act === 'expand') toggleExpand(true);
  else if (act === 'collapse') toggleExpand(false);
  else if (act === 'up' || act === 'down') showReach(S.sel, act === 'up' ? 'upstream' : 'downstream');
  else if (act === 'probe') { const a = S.sel; setTool('probe'); probePick(a); }
  else if (act === 'repo') openSource((nodeById(S.sel).sources ?? []).find((x) => x.snippet));
  else if (act === 'drill') drillInto(S.sel);
  else if (act === 'copy-src') { const src = nodeById(S.sel).sources.find((s) => s.snippet); copyText(src.snippet).then((ok) => (ok ? toast(L('已复制代码', 'Code copied'), src.path) : toast(L('没能复制代码', 'Could not copy the code'), L('浏览器没有允许写入剪贴板，可以在源码里选中后手动复制。', 'The browser did not allow clipboard access. Select the code and copy it by hand.')))); }
});

function showReach(id, dir) {
  const g = graph();
  const table = dir === 'upstream' ? g.rev : g.adj;
  const seen = new Set([id]); const edges = new Set(); const q = [id];
  while (q.length) { const cur = q.shift(); for (const s of table[cur] ?? []) { edges.add(s.edgeId); const nx = dir === 'upstream' ? s.from : s.to; if (!seen.has(nx)) { seen.add(nx); q.push(nx); } } }
  S.reach = { nodes: [...seen], edges: [...edges], dir };
  applyFocus();
  setHint(L(`${dir === 'upstream' ? '上游' : '下游'}：${seen.size - 1} 个节点，${edges.size} 条连线`, `${dir === 'upstream' ? 'Upstream' : 'Downstream'}: ${seen.size - 1} nodes, ${edges.size} edges`), L('清除', 'Clear'), () => { S.reach = null; applyFocus(); setHint(); });
}

// ------------------------------------------------------ tip on hover --

let tipTimer = 0;
function nodeIdFromEl(el) {
  const g = el?.closest?.('.fig-node');
  if (!g) return null;
  const sid = g.id.replace(/^node-/, '');
  return graph().nodes.find((n) => safeId(n.id) === sid)?.id ?? null;
}
function showTip(id, x, y) {
  const n = nodeById(id); if (!n) return;
  const tip = $('tip');
  tip.innerHTML = `<b>${esc(n.label)}</b> <span class="muted">${esc(roleLine(n))}</span>`;
  tip.classList.add('on');
  tip.style.left = `${clamp(x + 14, 8, innerWidth - tip.offsetWidth - 8)}px`;
  tip.style.top = `${clamp(y + 18, 8, innerHeight - 40)}px`;
}
const hideTip = () => { clearTimeout(tipTimer); $('tip').classList.remove('on'); };

// ------------------------------------------------- views, probe, lens --

function buildViews() {
  const views = graph().views ?? [];
  const tabs = $('view-tabs');
  const has = views.length > 0;
  tabs.innerHTML = views.map((v) => `<button class="tab" role="tab" type="button" data-view="${esc(v.id)}" aria-selected="${(S.view ?? views[0]?.id) === v.id}" title="${esc(v.note ?? '')}">${esc(v.label)}</button>`).join('');
  $('view-sep').style.display = has ? '' : 'none';
  $('view-tabs').style.display = has ? '' : 'none';
  $('view-select').hidden = !has;
  $('view-select-t').textContent = views.find((v) => v.id === S.view)?.label ?? views[0]?.label ?? '';
}
function setView(id) {
  const views = graph().views ?? [];
  const v = views.find((x) => x.id === id);
  if (!v) return;
  if (S.tool && S.tool !== 'view') setTool(null);
  S.view = v.focus.length ? v.id : null;
  S.sel = null; closeCard();
  S.tool = S.view ? 'view' : null;
  for (const t of $('view-tabs').children) t.setAttribute('aria-selected', String(t.dataset.view === v.id));
  $('view-select-t').textContent = v.label;
  applyFocus();
  if (v.focus.length) zoomToIds(v.focus, 1.4); else fitNow();
  setHint(v.note ? `${v.label}：${v.note}` : null);
  if (S.presenting) $('pr-view').textContent = v.label;
  announce(L(`视角：${v.label}`, `View: ${v.label}`));
}
$('view-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });

function setTool(tool) {
  const was = S.tool;
  S.tool = tool === was ? null : tool;
  S.probe = S.tool === 'probe' ? { a: null, b: null, path: null } : null;
  if (S.tool !== 'lens') { S.lens = null; $('lens-pop').classList.remove('open'); }
  if (S.tool !== 'view') {
    S.view = null;
    const first = graph().views?.[0];
    for (const t of $('view-tabs').children) t.setAttribute('aria-selected', String(t.dataset.view === first?.id));
    if (first) $('view-select-t').textContent = first.label;
  }
  $('tool-probe').classList.toggle('on', S.tool === 'probe');
  $('tool-probe').setAttribute('aria-pressed', String(S.tool === 'probe'));
  $('tool-lens').classList.toggle('on', S.tool === 'lens');
  $('tool-lens').setAttribute('aria-pressed', String(S.tool === 'lens'));
  $('table').classList.toggle('probing', S.tool === 'probe');
  $('viewbar').dataset.tool = S.tool ?? '';
  if (S.tool === 'probe') { S.sel = null; closeCard(); setHint(L('探针：点选起点', 'Probe: pick a start node'), L('退出', 'Exit'), () => setTool(null)); }
  else if (S.tool === 'lens') openLens();
  else setHint();
  applyFocus();
}
function probePick(id) {
  const p = S.probe; if (!p) return;
  if (!p.a || p.path) { S.probe = { a: id, b: null, path: null }; setHint(L(`已选起点「${nodeById(id).label}」，再点选终点`, `Start: ${nodeById(id).label}. Now pick the end node`), L('退出', 'Exit'), () => setTool(null)); applyFocus(); return; }
  p.b = id;
  const path = findPath(p.a, p.b) ?? findPath(p.b, p.a) ?? findPath(p.a, p.b, true);
  if (!path) { setHint(L(`「${nodeById(p.a).label}」和「${nodeById(id).label}」之间没有通路`, `No path between ${nodeById(p.a).label} and ${nodeById(id).label}`), L('重新选', 'Pick again'), () => { S.probe = { a: null, b: null, path: null }; setHint(L('探针：点选起点', 'Probe: pick a start node'), L('退出', 'Exit'), () => setTool(null)); applyFocus(); }); S.probe = { a: null, b: null, path: null }; applyFocus(); return; }
  p.path = path;
  applyFocus();
  setHint(L(`从「${nodeById(path.nodes[0]).label}」到「${nodeById(path.nodes.at(-1)).label}」，经过 ${path.edges.length} 段连线`, `From ${nodeById(path.nodes[0]).label} to ${nodeById(path.nodes.at(-1)).label} over ${path.edges.length} edges`), L('重新选', 'Pick again'), () => { S.probe = { a: null, b: null, path: null }; setHint(L('探针：点选起点', 'Probe: pick a start node'), L('退出', 'Exit'), () => setTool(null)); applyFocus(); });
  playAlong(path.nodes);
}
function findPath(a, b, undirected = false) {
  const g = graph();
  const prev = new Map([[a, null]]); const q = [a];
  while (q.length) {
    const cur = q.shift();
    if (cur === b) break;
    const steps = [...(g.adj[cur] ?? []).map((s) => ({ to: s.to, e: s.edgeId })), ...(undirected ? (g.rev[cur] ?? []).map((s) => ({ to: s.from, e: s.edgeId })) : [])];
    for (const s of steps) if (!prev.has(s.to)) { prev.set(s.to, { from: cur, e: s.e }); q.push(s.to); }
  }
  if (!prev.has(b)) return null;
  const nodes = [b]; const edges = [];
  let cur = b;
  while (prev.get(cur)) { const p = prev.get(cur); edges.unshift(p.e); nodes.unshift(p.from); cur = p.from; }
  return { nodes, edges };
}
function openLens() {
  const pop = $('lens-pop');
  const counts = new Map();
  for (const n of graph().nodes) counts.set(n.role, (counts.get(n.role) ?? 0) + 1);
  const swatch = (role) => {
    const n = graph().nodes.find((x) => x.role === role);
    const el = n && S.svg.querySelector(`[id="node-${safeId(n.id)}"] [fill]:not([fill="none"])`);
    return el?.getAttribute('fill') ?? 'transparent';
  };
  pop.innerHTML = [...counts].map(([r, c]) => `<button class="row" role="menuitemradio" type="button" data-role="${esc(r)}" aria-pressed="${S.lens === r}"><span class="sw" style="background:${esc(swatch(r))}"></span>${esc(roleName(r))}<span class="n">${c}</span></button>`).join('');
  pop.dataset.mode = 'lens';
  placePop(pop, $('tool-lens'));
  pop.classList.add('open');
  setHint(L('透镜：选一种角色，只看这一类', 'Lens: pick a role to see only that kind'), L('退出', 'Exit'), () => setTool(null));
}
function placePop(pop, anchor) {
  const a = anchor.getBoundingClientRect();
  pop.style.left = `${clamp(a.left + a.width / 2 - pop.offsetWidth / 2, 8, innerWidth - 8 - 220)}px`;
}
$('lens-pop').addEventListener('click', (e) => {
  const v = e.target.closest('[data-view]');
  if (v) { $('lens-pop').classList.remove('open'); setView(v.dataset.view); return; }
  const b = e.target.closest('[data-role]'); if (!b) return;
  S.lens = S.lens === b.dataset.role ? null : b.dataset.role;
  for (const r of $('lens-pop').children) r.setAttribute('aria-pressed', String(r.dataset.role === S.lens));
  applyFocus();
  const n = graph().nodes.filter((x) => x.role === S.lens).length;
  setHint(S.lens ? L(`透镜：${roleName(S.lens)}（${n} 个）`, `Lens: ${roleName(S.lens)} (${n})`) : L('透镜：选一种角色，只看这一类', 'Lens: pick a role to see only that kind'), L('退出', 'Exit'), () => setTool(null));
});
$('tool-probe').onclick = () => setTool('probe');

// 连线流光 is on unless the system asks for reduced motion; once the reader
// switches it (button, M, command palette) the choice is remembered.
const FLOW_KEY = 'fs-reader-flow';
const flowDefault = () => !reduced();
function setFlow(on, { remember = true, quiet = false } = {}) {
  S.flow = !!on;
  if (remember) { S.flowChoice = S.flow ? 'on' : 'off'; store.set(FLOW_KEY, S.flowChoice); }
  document.documentElement.dataset.motion = S.flow ? 'live' : 'still';
  const b = $('tool-flow');
  b.classList.toggle('on', S.flow);
  b.setAttribute('aria-checked', String(S.flow));
  flowSync();
  if (!quiet) announce(S.flow ? L('连线流光已开启', 'Edge flow on') : L('连线流光已关闭', 'Edge flow off'));
}
$('tool-flow').onclick = () => setFlow(!S.flow);
// Follow the system setting until the reader has chosen.
matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => { if (!S.flowChoice) setFlow(flowDefault(), { remember: false, quiet: true }); });
$('tool-lens').onclick = () => (S.tool === 'lens' && !$('lens-pop').classList.contains('open') ? openLens() : setTool('lens'));
$('view-select').onclick = () => {
  const pop = $('lens-pop');
  if (pop.classList.contains('open') && pop.dataset.mode === 'views') { pop.classList.remove('open'); return; }
  const views = graph().views ?? [];
  pop.innerHTML = views.map((v) => `<button class="row" role="menuitemradio" type="button" data-view="${esc(v.id)}" aria-pressed="${(S.view ?? views[0]?.id) === v.id}">${esc(v.label)}</button>`).join('');
  pop.dataset.mode = 'views';
  pop.classList.add('open');
  placePop(pop, $('view-select'));
};

// A blue dot travels the path once: the probe result, or the data flow in
// present mode. With reduced motion the nodes light one by one instead.
let flowRaf = 0;
function playAlong(ids) {
  cancelAnimationFrame(flowRaf);
  S.flowDot = null;
  if (reduced()) {
    let i = 0;
    const step = () => { if (i >= ids.length) { S.peek = null; applyFocus(); return; } S.peek = ids[i++]; applyFocus(); setTimeout(step, 420); };
    step();
    return;
  }
  const segs = [];
  for (let i = 0; i < ids.length - 1; i++) {
    const e = graph().edges.find((x) => (x.from === ids[i] && x.to === ids[i + 1]) || (x.to === ids[i] && x.from === ids[i + 1]));
    const p = e && S.svg.querySelector(`[id="edge-${safeId(e.id)}"] path[fill="none"]`);
    if (p) segs.push({ p, L: p.getTotalLength(), rev: e.from !== ids[i] });
  }
  if (!segs.length) return;
  let si = 0; let t0 = performance.now();
  const step = () => {
    const s = segs[si];
    const m = s.p.getScreenCTM();
    const pxLen = s.L * Math.hypot(m.a, m.b);
    const dur = clamp(pxLen / 0.55, 260, 900);
    const t = clamp((performance.now() - t0) / dur, 0, 1);
    const pt = s.p.getPointAtLength((s.rev ? 1 - t : t) * s.L).matrixTransform(m);
    S.flowDot = { x: pt.x, y: pt.y };
    renderOverlay();
    if (t >= 1) { si++; t0 = performance.now(); }
    if (si < segs.length) flowRaf = requestAnimationFrame(step);
    else setTimeout(() => { S.flowDot = null; renderOverlay(); }, 200);
  };
  flowRaf = requestAnimationFrame(step);
}

// ----------------------------------------------------------- title block --

let titleTimer = 0;
function touchTitle() {
  $('titleblock').classList.add('compact');
  clearTimeout(titleTimer);
  titleTimer = setTimeout(() => $('titleblock').classList.remove('compact'), 1400);
  positionCardsToggle();
}
function sizeText(c = S.combo) {
  if (!isFixed(c.medium)) return `${Math.round(c.width)} × ${Math.round(c.height)} px`;
  return `${Math.round(c.widthMm)} × ${Math.round(c.heightMm)} mm`;
}
function updateChrome(animate) {
  const g = graph();
  $('tb-name').textContent = S.fig.title;
  document.title = L(`${S.fig.title}，Figure Studio`, `${S.fig.title}, Figure Studio`);
  // Up goes to the parent figure, or from a large figure to its overview, and
  // from the overview to the full figure.
  const up = S.fig === ROOT && overviewHere() ? OVERVIEW : S.fig.parent;
  $('tb-up').hidden = !up;
  $('tb-up-t').textContent = up?.title ?? '';
  $('tb-up').title = up ? (up === OVERVIEW ? L('看分组概览', 'See the grouped overview') : S.fig === OVERVIEW ? L(`看完整的「${up.title}」`, `See the full ${up.title}`) : L(`回到「${up.title}」`, `Back to ${up.title}`)) : '';
  const rev = (g.repository ?? ROOT.graph.repository)?.revision;
  $('tb-rev').hidden = !rev;
  $('tb-rev').textContent = rev ? rev.slice(0, 7) : '';
  $('tb-rev').title = rev ? L(`已核验源码的提交 ${rev.slice(0, 7)}，点按打开仓库`, `Source verified at commit ${rev.slice(0, 7)}. Click to open the repository`) : '';
  $('tb-medium').textContent = mediumShort(S.combo.medium);
  $('titleblock').title = L(`${g.nodes.length} 个节点，${g.edges.length} 条连线`, `${g.nodes.length} nodes, ${g.edges.length} edges`);
  updateReadout(animate);
  // Quality mark next to the scale bar only when a check fails.
  const items = qualityItems();
  const errs = items.filter((i) => i.sev === 'error').length;
  const qm = $('quality-mark');
  qm.classList.toggle('on', errs > 0);
  qm.classList.toggle('err', errs > 0);
  $('quality-n').textContent = errs ? String(errs) : '';
  qm.setAttribute('aria-label', errs ? L(`质量检查：${errs} 项需要处理`, `Checks: ${errs} to fix`) : L('质量检查', 'Checks'));
  qm.title = errs ? L(`这个版面下有 ${errs} 项需要处理`, `${errs} ${errs === 1 ? 'issue' : 'issues'} to fix for this format`) : '';
  positionCardsToggle();
  $('minimap').style.display = '';
  syncSide();
}
function updateReadout(animate = false) {
  if (!S.combo) return;
  const fixed = isFixed(S.combo.medium);
  const pct = `${Math.round(S.cam.k * 100)}%`;
  const main = fixed ? sizeText() : pct;
  setRoll($('readout-main'), main, animate && !reduced());
  $('readout-zoom').textContent = fixed ? (S.actual ? '1:1' : pct) : '';
  $('tb-scale').textContent = fixed ? sizeText() : pct;
  if (animate && !reduced()) rollCell($('tb-scale'));
  const ruler = $('ruler');
  ruler.classList.toggle('on', fixed);
  if (fixed) {
    const pxPerMm = PX_MM * S.cam.k;
    const L = [1, 2, 5, 10, 20, 50, 100, 200].find((l) => l * pxPerMm >= 28) ?? 200;
    const w = L * pxPerMm;
    ruler.querySelector('svg').setAttribute('width', String(Math.ceil(w) + 1));
    ruler.querySelectorAll('line')[1].setAttribute('x2', String(w));
    ruler.querySelectorAll('line')[2].setAttribute('x1', String(w));
    ruler.querySelectorAll('line')[2].setAttribute('x2', String(w));
    $('ruler-t').textContent = `${L} mm`;
  }
  $('readout').setAttribute('aria-label', fixed ? L(`样张 ${sizeText()}，缩放 ${pct}`, `Sheet ${sizeText()}, zoom ${pct}`) : L(`缩放 ${pct}`, `Zoom ${pct}`));
}
// The scale readout rolls to its new value, digit by digit.
function setRoll(el, text, animate) {
  const prev = el.dataset.v ?? '';
  el.dataset.v = text;
  if (!animate || prev === text) { el.textContent = text; return; }
  el.innerHTML = '';
  const n = Math.max(prev.length, text.length);
  const pa = prev.padStart(n, ' '); const ta = text.padStart(n, ' ');
  for (let i = 0; i < n; i++) {
    const ch = document.createElement('span');
    ch.className = 'ch';
    if (pa[i] === ta[i]) { ch.textContent = ta[i]; el.appendChild(ch); continue; }
    ch.innerHTML = `<span class="o">${esc(pa[i])}</span><span class="n">${esc(ta[i])}</span>`;
    el.appendChild(ch);
    const up = /\d/.test(ta[i]) && /\d/.test(pa[i]) && +ta[i] < +pa[i] ? -1 : 1;
    ch.querySelector('.o').animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: `translateY(${-100 * up}%)`, opacity: 0 }], { duration: 360, delay: i * 18, easing: EASE, fill: 'both' });
    ch.querySelector('.n').animate([{ transform: `translateY(${100 * up}%)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 360, delay: i * 18, easing: EASE, fill: 'both' });
  }
  setTimeout(() => { if (el.dataset.v === text) el.textContent = text; }, 360 + n * 18 + 20);
}
function rollCell(el) { el.animate([{ opacity: 0.2, transform: 'translateY(40%)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: EASE }); }

function buildCards() {
  const cards = graph().cards ?? [];
  const t = $('cards-toggle');
  t.classList.toggle('on', cards.length > 0);
  t.innerHTML = `${icon('page', 'sm')}${L(`这张图的结论（${cards.length}）`, `Takeaways (${cards.length})`)}`;
  t.setAttribute('aria-expanded', 'false');
  $('cards-sheet').classList.remove('open');
  $('cards-sheet').innerHTML = `<h3>${L('这张图的结论', 'Takeaways')}</h3>${cards.map((c) => `<div class="card-item"><b>${esc(c.title)}</b><p>${esc(c.body)}</p></div>`).join('')}`;
  positionCardsToggle();
}
function positionCardsToggle() {
  const tb = $('titleblock').getBoundingClientRect();
  $('cards-toggle').style.top = `${tb.bottom + 6}px`;
  $('cards-sheet').style.top = `${tb.bottom + 40}px`;
}
$('cards-toggle').onclick = () => {
  const open = !$('cards-sheet').classList.contains('open');
  $('cards-sheet').classList.toggle('open', open);
  $('cards-toggle').setAttribute('aria-expanded', String(open));
};
$('tb-rev').onclick = () => { const r = ROOT.graph.repository; const u = repoUrl(r); if (u) window.open(u, '_blank', 'noopener'); else if (r) toast(L(`已核验源码的提交 ${r.revision.slice(0, 7)}`, `Source verified at commit ${r.revision.slice(0, 7)}`), r.url); };
$('tb-up').onclick = () => drillOut();
// A link to the verified revision, when the repository is a public web address.
function repoUrl(r, src = null) {
  if (!r?.url || r.linkMode === 'local-only' || !/^https:\/\//.test(r.url)) return null;
  const base = r.url.replace(/\.git$/, '').replace(/\/$/, '');
  if (!src) return /github\.com|gitlab/.test(base) ? `${base}/tree/${r.revision}` : base;
  const lines = src.lines ? `#L${src.lines[0]}-L${src.lines[1]}` : '';
  return /github\.com/.test(base) ? `${base}/blob/${r.revision}/${src.path}${lines}` : /gitlab/.test(base) ? `${base}/-/blob/${r.revision}/${src.path}${lines.replace('-L', '-')}` : base;
}
function openSource(src) {
  const u = src?.href ?? repoUrl(ROOT.graph.repository, src);
  if (u) window.open(u, '_blank', 'noopener');
  else toast(L('这段源码没有可以打开的仓库地址', 'This source has no repository address to open'), src ? src.path : '');
}

// -------------------------------------------------------------- minimap --

function updateMinimap(rebuild = false) {
  const mm = $('minimap');
  if (!S.combo) return;
  const u = unitScale(S.combo);
  const natural = { w: S.combo.width * u, h: S.combo.height * u };
  if (rebuild) {
    imgUrl('combo', keyOf(S.combo.style, S.combo.medium)).then((url) => { $('mm-img').src = url; });
    const big = natural.w > innerWidth * 2 || natural.h > innerHeight * 2;
    if (S._mmAuto !== S.fig.id) { S._mmAuto = S.fig.id; setMinimap(big && layoutMode() === 'wide'); }
    const w = 200; const h = clamp(w * natural.h / natural.w, 40, 160);
    $('mm-body').style.width = `${Math.min(w, h * natural.w / natural.h)}px`;
    $('mm-body').style.height = `${h}px`;
  }
  updateMinimapView();
}
function setMinimap(on) {
  $('minimap').classList.toggle('expanded', on);
  $('mm-toggle').setAttribute('aria-expanded', String(on));
  $('mm-toggle').setAttribute('aria-label', on ? L('收起小地图', 'Hide minimap') : L('展开小地图', 'Show minimap'));
  updateMinimapView();
}
function updateMinimapView() {
  if (!$('minimap').classList.contains('expanded') || !S.combo) return;
  const body = $('mm-body');
  const bw = body.offsetWidth; const bh = body.offsetHeight;
  const u = unitScale(S.combo);
  const W = S.combo.width * u; const H = S.combo.height * u;
  const s = bw / W;
  const x0 = (-S.cam.x / S.cam.k) * s; const y0 = (-S.cam.y / S.cam.k) * s;
  const vw = (innerWidth / S.cam.k) * s; const vh = (innerHeight / S.cam.k) * s;
  const v = $('mm-view');
  const l = clamp(x0, 0, bw); const t = clamp(y0, 0, bh);
  v.style.left = `${l}px`; v.style.top = `${t}px`;
  v.style.width = `${clamp(x0 + vw, 0, bw) - l}px`; v.style.height = `${clamp(y0 + vh, 0, bh) - t}px`;
  void H;
}
$('mm-toggle').onclick = () => setMinimap(!$('minimap').classList.contains('expanded'));
{
  const body = $('mm-body');
  const go = (e) => {
    const r = body.getBoundingClientRect();
    const u = unitScale(S.combo);
    const s = r.width / (S.combo.width * u);
    const wx = (e.clientX - r.left) / s; const wy = (e.clientY - r.top) / s;
    S.fit = false; S.actual = false;
    S.cam = { ...S.cam, x: innerWidth / 2 - wx * S.cam.k, y: innerHeight / 2 - wy * S.cam.k };
    applyCam();
  };
  body.addEventListener('pointerdown', (e) => { body.setPointerCapture(e.pointerId); go(e); body.onpointermove = go; });
  body.addEventListener('pointerup', () => { body.onpointermove = null; });
}

// ---------------------------------------------------------- proof panel --

function openPanel(on = !S.panelOpen) {
  if (on && S.exportOpen) openExport(false);
  S.panelOpen = on;
  $('panel').classList.toggle('open', on);
  $('btn-adjust').classList.toggle('on', on);
  $('btn-adjust').setAttribute('aria-expanded', String(on));
  syncSide();
  if (on) {
    S._panelReturn = document.activeElement;
    renderPanel(); startThumbs();
    ($('panel-body').querySelector('.thumb[aria-pressed="true"]') ?? $('panel-close')).focus({ preventScroll: true });
  } else if ($('panel').contains(document.activeElement)) (S._panelReturn?.isConnected ? S._panelReturn : $('btn-adjust')).focus();
  else { stopThumbs(); if (S.previewing) endPreview(); }
  // The sheet moves left so the panel never covers it.
  if (S.fit || S.actual) animateCam(targetCam(), 260);
  setTimeout(positionCard, 0);
}
function styleOrder() {
  const m = mediumOf(S.medium);
  const all = Object.keys(DATA.styles);
  const suited = (m.styles ?? []).filter((s) => DATA.styles[s]);
  // The recommended style leads when it suits this medium; after it come the
  // medium's own order and, if it does not suit, the current style.
  const rec = S.fig.recommended.style;
  if (suited.includes(rec)) { suited.splice(suited.indexOf(rec), 1); suited.unshift(rec); }
  if (!suited.includes(S.style)) suited.splice(suited[0] === rec ? 1 : 0, 0, S.style);
  return { suited, more: all.filter((s) => !suited.includes(s)) };
}
function thumbHtml(id) {
  const key = keyOf(id, S.medium);
  const c = S.fig.combos[key];
  const can = !!c || canSolve();
  const cur = id === S.style;
  const fail = c && c.status === 'fail';
  const isRec = id === ROOT.recommended.style;
  const na = L('这个页面只能看已经排好的组合，换画风请用命令行', 'This page only shows combinations made at build time; use the command line for others');
  return `<button class="thumb${can ? '' : ' na'}" type="button" data-style="${esc(id)}" aria-pressed="${cur}" aria-label="${esc(styleName(id))}${isRec ? L('，推荐', ', recommended') : ''}${cur ? L('，当前', ', current') : ''}${fail ? L('，这个版面下有问题需要处理', ', has issues for this format') : ''}"${can ? '' : ` title="${na}"`}>
    <span class="pic${c ? '' : ' placeholder'}"><img alt="" data-src="${c ? `combo:${key}` : `style:${id}`}"></span>
    ${fail ? `<span class="fail" title="${L('这个版面下有问题需要处理', 'Has issues for this format')}"></span>` : ''}
    <span class="cap">${esc(styleName(id))}${isRec ? `<span class="rec">${L('推荐', 'Recommended')}</span>` : ''}<span class="id">${esc(id)}</span></span></button>`;
}
// A thumbnail whose proof just arrived from the background lane.
function hydrateThumb(style) {
  const key = keyOf(style, S.medium);
  const c = S.fig.combos[key];
  const btn = $('panel-body').querySelector(`.thumb[data-style="${CSS.escape(style)}"]`);
  if (!btn || !c) return;
  const pic = btn.querySelector('.pic');
  if (!pic.classList.contains('placeholder')) return;
  pic.classList.remove('placeholder');
  const img = pic.querySelector('img');
  img.dataset.src = `combo:${key}`;
  imgUrl('combo', key).then((u) => { img.src = u; });
  if (c.status === 'fail' && !btn.querySelector('.fail')) {
    btn.insertAdjacentHTML('beforeend', `<span class="fail" title="${L('这个版面下有问题需要处理', 'Has issues for this format')}"></span>`);
    btn.setAttribute('aria-label', `${btn.getAttribute('aria-label')}${L('，这个版面下有问题需要处理', ', has issues for this format')}`);
  }
}
function outlineSvg(mid) {
  const m = mediumOf(mid);
  const box = (w, h, inner) => { const s = Math.min(34 / w, 26 / h); const W = w * s; const H = h * s; return `<svg width="${W.toFixed(1)}" height="${H.toFixed(1)}" viewBox="0 0 ${W} ${H}"><rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="1"/>${inner ? inner(W, H, s) : ''}</svg>`; };
  if (m.group === 'paper') {
    const sp = pageSpec(mid);
    return box(sp.pageW, sp.pageH, (W, H, s) => {
      const x0 = ((sp.pageW - sp.textW) / 2) * s; const w = (sp.spans ? sp.textW : sp.colW) * s;
      return `<rect x="${x0}" y="${4}" width="${w}" height="${Math.min(H * 0.32, w * 0.7)}" style="fill:currentColor;opacity:.35;stroke:none"/>`;
    });
  }
  if (m.page) return box(m.page.w, m.page.h, (W, H, s) => `<rect x="${(m.page.w - m.width) / 2 * s}" y="${H * 0.22}" width="${m.width * s}" height="${(m.maxHeight ?? m.page.h) * s * 0.92}" style="fill:currentColor;opacity:.35;stroke:none"/>`);
  if (m.canvas) return box(m.canvas.w, m.canvas.h);
  if (m.unbounded) { const W = 34; const H = 20; return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><path d="M.5 ${H}V.5h${W - 1}V${H}"/><path d="M.5 ${H - 0.5}h${W - 1}" stroke-dasharray="2 2"/></svg>`; }
  const h = m.maxHeight ?? m.width * 0.75;
  return box(m.width, Math.min(h, m.width * 0.9));
}
function mediumSize(mid) {
  const m = mediumOf(mid);
  const toMm = (v) => Math.round(m.unit === 'pt' ? v * 25.4 / 72 : v);
  const inch = (v) => (v / 72).toFixed(2).replace(/\.?0+$/, '');
  if (m.unbounded) return L(`${m.width} px 宽，不限高`, `${m.width} px wide, any height`);
  if (m.page) return L(`页面 ${inch(m.page.w)} × ${inch(m.page.h)} 英寸`, `Page ${inch(m.page.w)} × ${inch(m.page.h)} in`);
  if (m.canvas) return `${m.canvas.w} × ${m.canvas.h} px`;
  if (m.unit === 'pt') return L(`${toMm(m.width)} mm 宽${m.maxHeight ? `，最高 ${toMm(m.maxHeight)} mm` : ''}`, `${toMm(m.width)} mm wide${m.maxHeight ? `, up to ${toMm(m.maxHeight)} mm tall` : ''}`);
  return L(`${m.width} px 宽${m.maxHeight ? `，最高 ${m.maxHeight} px` : ''}`, `${m.width} px wide${m.maxHeight ? `, up to ${m.maxHeight} px tall` : ''}`);
}
function stepText(i, n) {
  const label = i ? nodeById(order()[i - 1])?.label ?? '' : '';
  return L(`第 ${i} 步，共 ${n} 步${label ? `：${label}` : ''}`, `Step ${i} of ${n}${label ? `: ${label}` : ''}`);
}
function renderPanel() {
  const rec = S.fig.recommended;
  const isRec = rec.style === S.style && rec.medium === S.medium;
  const { suited, more } = styleOrder();
  const items = qualityItems();
  const errs = items.filter((i) => i.sev === 'error').length;
  const warns = items.length - errs;
  const paper = isPaper(S.medium);
  const nSteps = order().length;
  const cvdName = cvdList().find((c) => c[0] === S.cvd)[1];
  if (!S.mOpen._init) { S.mOpen = { _init: true, [mediumOf(S.medium).group]: true }; }
  const groups = mgroups().map(([g, label]) => {
    const ids = Object.keys(DATA.mediums).filter((id) => DATA.mediums[id].group === g);
    if (!ids.length) return '';
    const open = !!S.mOpen[g];
    return `<div class="mgroup" data-group="${g}" data-open="${open}"><button class="gh" type="button" aria-expanded="${open}">${icon('chev', 'sm')}${label}<span class="n">${ids.length}</span></button>
      <div class="mlist">${ids.map((id) => {
        const avail = canMake(S.style, id);
        return `<button class="mrow${avail ? '' : ' na'}" type="button" data-medium="${esc(id)}" aria-pressed="${id === S.medium}"${avail ? '' : ` title="${L('这个页面只能看已经排好的组合', 'This page only shows combinations made at build time')}"`}><span class="outline" aria-hidden="true">${outlineSvg(id)}</span><span class="mtext"><span class="mname">${esc(mediumName(id))}</span><span class="msize">${esc(mediumSize(id))}</span></span></button>`;
      }).join('')}</div></div>`;
  }).join('');
  const noWorker = !canSolve();
  $('panel-body').innerHTML = `
    <div class="psec" id="ps-current">
      <div class="current">
        <span>${esc(styleName(S.style))} <span class="id">${esc(S.style)}</span></span>
        ${isRec ? `<span class="small">${L('推荐', 'Recommended')}</span>` : `<button class="btn solid" type="button" data-act="back" style="height:28px;font-size:12px">${icon('back', 'sm')}${L('回到推荐', 'Back to recommended')}</button>`}
        <span class="k">${esc(mediumName(S.medium))}${L('，', ', ')}${esc(sizeText())}</span>
      </div>
      <div class="status-line" id="status-line"><span class="t" id="status-t"></span><button class="btn solid" type="button" data-act="cancel">${L('取消', 'Cancel')}</button></div>
      ${noWorker ? `<div class="notice">${RT?.reason === 'no-engine' ? L('这个页面是浏览版，没有内嵌排版引擎，这里只有生成时排好的组合。换画风请用命令行：', 'This page is browse-only, with no layout engine, so only the combinations made at build time are here. Change the style on the command line:') : L('这个浏览器不能在后台重排，这里只保留生成时已有的组合。换画风请用命令行：', 'This browser cannot lay out in the background, so only the combinations made at build time are here. Change the style on the command line:')}<div style="margin-top:6px"><button class="btn solid" type="button" data-act="copy" style="height:28px;font-size:12px">${icon('copy', 'sm')}${L('复制参数', 'Copy command')}</button></div></div>` : ''}
    </div>
    <div class="psec">
      <h3>${L('打样册', 'Proof book')}<span class="aside">${esc(L(`${cj('适合', mediumShort(S.medium), '的')} ${suited.length} 种`, `${suited.length} suited to ${mediumShort(S.medium)}`))}</span></h3>
      <div class="book" id="book">${suited.map(thumbHtml).join('')}</div>
      <button class="btn quiet more-toggle" type="button" data-act="more" aria-expanded="${S.moreStyles}">${icon('chev', 'sm')}${L(`更多画风（${more.length}）`, `More styles (${more.length})`)}</button>
      ${S.moreStyles ? `<div class="book" style="margin-top:8px">${more.map(thumbHtml).join('')}</div>` : ''}
    </div>
    <div class="psec"><h3>${L('版面', 'Format')}</h3>${groups}</div>
    <div class="psec" id="ps-checks">
      <h3>${L('检查', 'Inspect')}</h3>
      <div class="ctl"><span class="lbl">${icon('ruler', 'sm')} ${L('实际尺寸', 'Actual size')}</span><button class="switch" role="switch" type="button" data-act="actual" aria-checked="${S.actual}" aria-label="${L('实际尺寸', 'Actual size')}" aria-keyshortcuts="1"></button></div>
      ${S.actual ? `<div class="small" style="margin:-4px 0 4px">${L('按 96 dpi 屏幕换算，屏幕像素密度不同会有偏差', 'Assumes a 96 dpi screen; other pixel densities will differ')}</div>` : ''}
      <div class="ctl" style="margin-top:4px"><span class="lbl">${icon('eye', 'sm')} ${L('色觉', 'Color vision')}</span></div>
      <div class="seg" role="group" aria-label="${L('色觉模拟', 'Color vision simulation')}">${cvdList().map(([id, l]) => `<button type="button" data-cvd="${id}" aria-pressed="${S.cvd === id}">${l}</button>`).join('')}</div>
      <div class="ctl"><span class="lbl">${L('并排对比', 'Side by side')}${S.cvd === 'none' ? `<span class="small">${L('，先选一种色觉', '. Pick a color vision first')}</span>` : `<span class="small">${L(`，左边正常，右边${cvdName}`, `. Normal left, ${cvdName.toLowerCase()} right`)}</span>`}</span><button class="switch" role="switch" type="button" data-act="split" aria-checked="${S.split}" aria-label="${L('并排对比', 'Side by side')}" ${S.cvd === 'none' ? 'disabled' : ''}></button></div>
      <div class="ctl" style="margin-top:4px"><span class="lbl">${icon('steps', 'sm')} ${L('逐步显示', 'Step through')}</span><button class="switch" role="switch" type="button" data-act="steps" aria-checked="${S.steps != null}" aria-label="${L('逐步显示', 'Step through')}"></button></div>
      ${S.steps != null ? `<input type="range" min="1" max="${nSteps}" value="${S.steps}" id="steps-range" aria-label="${L('逐步显示，第几步', 'Step')}"><div class="small" id="steps-t">${stepText(S.steps, nSteps)}</div>` : ''}
      ${paper ? `<div class="ctl" style="margin-top:4px"><span class="lbl">${icon('page', 'sm')} ${L('放进版面看', 'Place on the page')}</span><button class="switch" role="switch" type="button" data-act="page" aria-checked="${S.pageView}" aria-label="${L('放进版面看', 'Place on the page')}"></button></div>${S.pageView ? (() => { const sp = pageSpec(S.medium); const nat = sp.name === 'paper.nature'; return `<div class="small">${L(`按${nat ? ' Nature ' : '期刊'}页面 ${sp.pageW} × ${sp.pageH} mm 绘制，栏宽 ${Math.round(sp.colW)} mm`, `Drawn on a ${nat ? 'Nature' : 'journal'} page of ${sp.pageW} × ${sp.pageH} mm, ${Math.round(sp.colW)} mm columns`)}</div>`; })() : ''}` : ''}
    </div>
    <div class="psec" id="ps-quality">
      <h3>${L('质量检查', 'Checks')}</h3>
      ${items.length ? `<button class="qsum" type="button" data-act="qtoggle" aria-expanded="${S.qOpen}">${icon('chev', 'sm chev')}<span>${errs ? `<span style="color:var(--red)">${L(`${errs} 项需要处理`, `${errs} to fix`)}</span>` : ''}${errs && warns ? L('，', ', ') : ''}${warns ? L(`${warns} 项提醒`, `${warns} ${warns === 1 ? 'note' : 'notes'}`) : ''}</span></button>
        ${S.qOpen ? `<ul class="qlist">${items.map((it, i) => `<li><button class="qitem ${it.sev === 'error' ? 'err' : 'warn'}" type="button" data-q="${i}" aria-pressed="${S.qActive === i}"><svg class="i qm" aria-hidden="true"><use href="#i-${it.sev === 'error' ? 'proofmark' : 'warnmark'}"/></svg><span><span class="qt">${esc(it.t)}</span><span class="qf">${esc(it.f)}</span><span class="qg">${it.sev === 'error' ? L('需要处理', 'To fix') : L('提醒', 'Note')}${L('，', ', ')}${esc(gateName(it.gate))}</span></span></button></li>`).join('')}</ul>` : ''}`
        : `<div class="qnone">${L('这个版面下没有需要处理的问题', 'Nothing to fix for this format')}</div>`}
    </div>
    <div class="psec">
      <h3>${L('复制参数', 'Copy command')}</h3>
      <div class="small" style="margin-bottom:8px">${L('给 Agent 或终端，用同样的参数出投稿用的 PDF 和高 DPI PNG。', 'For an agent or a terminal: the same settings give the submission PDF and high-DPI PNG.')}</div>
      <pre class="code" style="padding:8px 10px;white-space:pre-wrap;word-break:break-all">${esc(paramsText())}</pre>
      <button class="btn solid" type="button" data-act="copy" style="margin-top:8px">${icon('copy', 'sm')}${L('复制参数', 'Copy command')}</button>
    </div>`;
  hydrateImgs($('panel-body'));
  if (S.resolving) setStatus(S.resolving.label);
}
function syncPanelChecks() { if (S.panelOpen) { const sc = $('panel-body').scrollTop; renderPanel(); $('panel-body').scrollTop = sc; } }
function hydrateImgs(root) {
  for (const img of root.querySelectorAll('img[data-src]')) {
    const [kind, ...rest] = img.dataset.src.split(':');
    const id = rest.join(':');
    imgUrl(kind, id).then((u) => { if (img.dataset.src === `${kind}:${id}`) img.src = u; });
  }
}
$('panel-body').addEventListener('click', (e) => {
  const t = e.target;
  const th = t.closest('[data-style]');
  if (th) { clearTimeout(S._hover); commit(th.dataset.style, S.medium); return; }
  const mr = t.closest('[data-medium]');
  if (mr) { commit(S.style, mr.dataset.medium); return; }
  const gh = t.closest('.gh');
  if (gh) { const g = gh.parentElement.dataset.group; S.mOpen[g] = !S.mOpen[g]; gh.parentElement.dataset.open = String(S.mOpen[g]); gh.setAttribute('aria-expanded', String(S.mOpen[g])); return; }
  const cv = t.closest('[data-cvd]');
  if (cv) { S.cvd = cv.dataset.cvd; if (S.cvd === 'none') S.split = false; applyCvd(); syncPanelChecks(); announce(L(`色觉：${cv.textContent}`, `Color vision: ${cv.textContent}`)); return; }
  const q = t.closest('[data-q]');
  if (q) { const i = +q.dataset.q; S.qActive = S.qActive === i ? null : i; syncPanelChecks(); renderOverlay(); return; }
  const act = t.closest('[data-act]')?.dataset.act;
  if (!act) return;
  if (act === 'back') commit(S.fig.recommended.style, S.fig.recommended.medium);
  else if (act === 'cancel') cancelResolve();
  else if (act === 'more') { S.moreStyles = !S.moreStyles; syncPanelChecks(); startThumbs(); }
  else if (act === 'actual') actualSize();
  else if (act === 'split') { S.split = !S.split; applyCvd(); syncPanelChecks(); }
  else if (act === 'steps') { S.steps = S.steps == null ? 1 : null; applySteps(); syncPanelChecks(); }
  // The scale bar grows a millimetre ruler on the page: keep the view bar clear of it.
  else if (act === 'page') { S.pageView = !S.pageView; layoutPage(); fitNow(); syncPanelChecks(); renderOverlay(); syncSide(); }
  else if (act === 'qtoggle') { S.qOpen = !S.qOpen; if (!S.qOpen) S.qActive = null; syncPanelChecks(); renderOverlay(); }
  else if (act === 'copy') copyParams();
});
$('panel-body').addEventListener('input', (e) => {
  if (e.target.id !== 'steps-range') return;
  S.steps = +e.target.value;
  applySteps();
  const n = order().length;
  $('steps-t').textContent = stepText(S.steps, n);
});
// Hover a thumbnail for 400 ms to preview it on the sheet.
$('panel-body').addEventListener('pointerover', (e) => {
  const th = e.target.closest('[data-style]');
  if (!th || e.pointerType === 'touch') return;
  clearTimeout(S._hover);
  const key = keyOf(th.dataset.style, S.medium);
  S._hover = setTimeout(() => startPreview(key), 400);
});
$('panel-body').addEventListener('pointerout', (e) => {
  const th = e.target.closest('[data-style]');
  if (!th || th.contains(e.relatedTarget)) return;
  clearTimeout(S._hover);
  if (S.previewing) endPreview();
});
$('panel-close').onclick = () => openPanel(false);
// The folded source preview remembers whether the reader opened it; the card
// is re-placed because its height changed.
$('card-body').addEventListener('toggle', (e) => {
  if (!e.target.matches?.('.src-peek')) return;
  S.srcPeek = e.target.open; positionCard();
}, true);

// Thumbnails are made in the background in order; until then each shows this
// figure's boxes on the style's paper. Big figures only make the suited ones.
function startThumbs() {
  if (!canSolve() || S.fig !== ROOT) return;
  const { suited, more } = styleOrder();
  const big = ROOT.graph.nodes.length > 60;
  const list = [...suited, ...(S.moreStyles && !big ? more : [])].filter((st) => !ready(keyOf(st, S.medium))).map((st) => [st, S.medium]);
  RT.prefetch(list, { replace: true });
}
function stopThumbs() { RT?.stopPrefetch(); }

function setStatus(text) {
  const line = $('status-line');
  if (line) { line.classList.toggle('on', !!text); if (text) $('status-t').textContent = text; }
  if (!S.panelOpen) {
    if (text) setHint(text, L('取消', 'Cancel'), () => cancelResolve());
    else if (S._hintFromStatus) setHint();
    S._hintFromStatus = !!text;
  }
}

function paramsText(style = S.style, medium = S.medium) {
  const c = S.fig.combos[keyOf(style, medium)];
  const items = c ? qualityItems(c) : [];
  const errs = items.filter((i) => i.sev === 'error').length;
  const q = !c ? L('质量检查还没跑', 'checks not run yet') : errs ? L(`质量检查有 ${errs} 项需要处理`, `${errs} ${errs === 1 ? 'check' : 'checks'} to fix`) : items.length ? L(`质量检查通过，${items.length} 项提醒`, `checks pass with ${items.length} ${items.length === 1 ? 'note' : 'notes'}`) : L('质量检查全部通过', 'all checks pass');
  return `${L(`画风 ${style}，版面 ${medium}，${q}。`, `Style ${style}, format ${medium}, ${q}.`)}\nfig export ${S.fig.file} --style ${style} --medium ${medium} --to pdf,svg,png`;
}
function copyParams(style, medium, silent = false) {
  const text = paramsText(style, medium);
  return copyText(text).then((ok) => {
    if (silent) return ok;
    if (ok) toast(L('已复制参数', 'Command copied'), L('贴给 Agent 或在终端里运行，出投稿用的 PDF 和 PNG。', 'Paste it to an agent or run it in a terminal for the submission PDF and PNG.'));
    else toast(L('没能复制参数', 'Could not copy the command'), L(`浏览器没有允许写入剪贴板，请手动复制这行命令：${text.split('\n').pop()}`, `The browser did not allow clipboard access. Copy this command by hand: ${text.split('\n').pop()}`));
    return ok;
  });
}
// Copies text and resolves to true or false; never throws. The async Clipboard API is
// refused on file:// or when the document is not focused, so fall back to a hidden
// textarea and execCommand('copy'), and keep focus where it was.
function copyText(t) {
  const legacy = () => {
    const back = document.activeElement;
    const ta = document.createElement('textarea');
    ta.value = t; ta.setAttribute('readonly', ''); ta.setAttribute('aria-hidden', 'true'); ta.tabIndex = -1;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    let ok = false;
    try { ta.select(); ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    if (back && back !== document.body && typeof back.focus === 'function') { try { back.focus({ preventScroll: true }); } catch { /* ignore */ } }
    return ok;
  };
  let p;
  try { p = navigator.clipboard && window.isSecureContext ? navigator.clipboard.writeText(t) : null; } catch { p = null; }
  if (!p) return Promise.resolve(legacy());
  return Promise.resolve(p).then(() => true, () => legacy());
}

// --------------------------------------------------------------- export --

function openExport(on = !S.exportOpen) {
  if (on && S.panelOpen) openPanel(false);
  S.exportOpen = on;
  $('export').classList.toggle('open', on);
  $('btn-export').classList.toggle('on', on);
  $('btn-export').setAttribute('aria-expanded', String(on));
  syncSide();
  if (on) { S._exportReturn = document.activeElement; renderExport(); $('export-rows').querySelector('.btn')?.focus({ preventScroll: true }); }
  else if ($('export').contains(document.activeElement)) (S._exportReturn?.isConnected ? S._exportReturn : $('btn-export')).focus();
  if (S.fit || S.actual) animateCam(targetCam(), 260);
}
function exportSizes() {
  const c = S.combo; const m = mediumOf(c.medium);
  const dpi = m.dpi ?? 192;
  const pxScale = c.unit === 'pt' ? dpi / 72 : dpi / 96;
  const pw = Math.round(c.width * pxScale); const ph = Math.round(c.height * pxScale);
  const n = graph().nodes.length; const e = graph().edges.length;
  const pre = DATA.exports && DATA.exports.key === c.key && S.fig === ROOT ? DATA.exports : null;
  const exact = pre ? { pptx: Math.floor(pre.pptxBase64.length * 3 / 4), drawio: new Blob([pre.drawioXml]).size, excal: new Blob([pre.excalidrawJson]).size } : null;
  return { dpi, pw, ph, pxScale, png: pw * ph * 0.09, pptx: exact?.pptx ?? 28000 + n * 1400 + e * 700, drawio: exact?.drawio ?? 3000 + n * 520 + e * 380, excal: exact?.excal ?? 4000 + n * 1600 + e * 900, exact: !!exact };
}
const exported = (file) => L(`已导出 ${file}`, `Exported ${file}`);
// Office files follow the combination on screen: the recommended one is in the
// page, any other is built by the background engine.
function officeState() {
  const k = keyOf(S.combo.style, S.combo.medium);
  if (S.fig !== ROOT) return { ok: false, why: L('Office 文件按整张图生成，回到上一层再导出', 'Office files are made for the whole figure; go back up a level to export them') };
  if (DATA.exports?.key === k) return { ok: true };
  if (canSolve()) return { ok: true };
  return { ok: false, why: L('这个页面只带推荐组合的 Office 文件，其他组合请用命令行导出', 'This page carries Office files for the recommended combination only; export other combinations on the command line') };
}
function renderExport() {
  const c = S.combo; const sz = exportSizes();
  const hasCyl = graph().nodes.some((n) => ['store', 'database', 'cache'].includes(n.kind) || ['store', 'database', 'cache'].includes(n.role));
  const office = officeState();
  $('export-head').textContent = L(cj(styleName(c.style), '，', mediumShort(c.medium), '版面，', sizeText(c)), `${styleName(c.style)}, ${mediumShort(c.medium)}, ${sizeText(c)}`);
  const row = (name, desc, meta, btn, warn = '') => `<div class="xrow"><span class="xn">${name}</span><span class="xd">${desc}</span><span class="xm">${meta}</span>${btn}${warn ? `<span class="xw">${warn}</span>` : ''}</div>`;
  const b = (fmt, label, primary = false, off = false) => `<button class="btn ${primary ? 'primary' : 'solid'}" type="button" data-fmt="${fmt}"${off ? ' disabled' : ''}>${icon(fmt === 'params' ? 'copy' : 'download', 'sm')}${label}</button>`;
  const slide = mediumOf(c.medium).group === 'slide';
  // Files already in the page have an exact size; the rest are estimates.
  const about = (b) => (sz.exact ? fmtBytes(b) : L(`约 ${fmtBytes(b)}`, `about ${fmtBytes(b)}`));
  const offWhy = office.ok ? '' : office.why;
  $('export-rows').innerHTML = [
    row('SVG', L('矢量，和命令行导出的逐字节一致', 'Vector, byte-identical to the command line'), `${sizeText(c)}${L('，', ', ')}${fmtBytes(c.svgBytes)}`, b('svg', L('导出 SVG', 'Export SVG'), true)),
    row('PNG', L(`位图，按版面的 ${sz.dpi} dpi`, `Bitmap at the format's ${sz.dpi} dpi`), L(`${sz.pw} × ${sz.ph} px，约 ${fmtBytes(sz.png)}`, `${sz.pw} × ${sz.ph} px, about ${fmtBytes(sz.png)}`), b('png', L('导出 PNG', 'Export PNG'))),
    row('PPTX', L('形状可编辑，连线吸附', 'Editable shapes, connected edges'), L(`${slide ? '幻灯片版心' : '一页，按版心缩放'}，${about(sz.pptx)}`, `${slide ? 'Slide content area' : 'One slide, scaled to fit'}, ${about(sz.pptx)}`), b('pptx', L('导出 PPTX', 'Export PPTX'), false, !office.ok), offWhy),
    row('draw.io', L('在 diagrams.net 里继续编辑', 'Keep editing in diagrams.net'), about(sz.drawio), b('drawio', L('导出 draw.io', 'Export draw.io'), false, !office.ok)),
    row('Excalidraw', L('手绘白板，可以继续画', 'Hand-drawn whiteboard you can keep drawing on'), about(sz.excal), b('excalidraw', L('导出 Excalidraw', 'Export Excalidraw'), false, !office.ok), office.ok && hasCyl ? L('图里的圆柱形在 Excalidraw 里会变成矩形', 'Cylinders become rectangles in Excalidraw') : ''),
    row('PDF', L('投稿用 PDF 由命令行生成，页面尺寸和内嵌字体按期刊要求', "Submission PDFs come from the command line, with the journal's page size and embedded fonts"), L('浏览器里做不到同样精确', 'A browser cannot match that precisely'), b('params', L('复制参数', 'Copy command'))),
  ].join('');
}
const MAX_CANVAS = 16384; const MAX_AREA = 16384 * 16384 / 4;
async function exportPng(c, base) {
  const sz = exportSizes();
  let w = sz.pw; let h = sz.ph;
  if (w > MAX_CANVAS || h > MAX_CANVAS || w * h > MAX_AREA) {
    toast(L('PNG 没有导出：图太大', 'PNG not exported: the figure is too large'),
      L(`按 ${sz.dpi} dpi 是 ${w} × ${h} px，超过浏览器画布的上限。可以导出 SVG，或者用命令行出 PNG。`, `At ${sz.dpi} dpi it is ${w} × ${h} px, over the browser canvas limit. Export SVG instead, or make the PNG on the command line.`),
      L('复制参数', 'Copy command'), () => copyParams());
    return;
  }
  const img = new Image();
  img.src = await imgUrl('combo', c.key);
  await img.decode();
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = c.paper; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  await new Promise((res) => cv.toBlob((blob) => { if (blob) { download(blob, `${base}.png`); toast(exported(`${base}.png`), `${w} × ${h} px`); announce(exported(`${base}.png`)); } else toast(L('PNG 没有导出', 'PNG not exported'), L('浏览器没能生成位图，可以导出 SVG，或者用命令行出 PNG。', 'The browser could not make the bitmap. Export SVG instead, or make the PNG on the command line.')); res(); }, 'image/png'));
}
async function exportFile(fmt, btn = null) {
  const c = S.combo;
  const base = S.fig.base || 'figure';
  if (fmt === 'params') { copyParams(); return; }
  if (fmt === 'svg') { download(new Blob([c.svg], { type: 'image/svg+xml' }), `${base}.svg`); toast(exported(`${base}.svg`)); announce(exported(`${base}.svg`)); return; }
  if (fmt === 'png') { await exportPng(c, base); return; }
  const office = officeState();
  if (!office.ok) { toast(L('没有导出', 'Not exported'), office.why, L('复制参数', 'Copy command'), () => copyParams()); return; }
  const label = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.textContent = L('正在生成', 'Making it'); }
  try {
    const file = await RT.exportFile(c.style, c.medium, fmt);
    const name = `${base}.${file.ext}`;
    download(file.blob, name);
    const hasCyl = fmt === 'excalidraw' && graph().nodes.some((n) => ['store', 'database', 'cache'].includes(n.kind) || ['store', 'database', 'cache'].includes(n.role));
    toast(exported(name), hasCyl ? L('图里的圆柱形在 Excalidraw 里变成了矩形，已照常导出。', 'Cylinders became rectangles in Excalidraw; exported anyway.') : '');
    announce(exported(name));
  } catch (err) {
    if (err?.cancelled) return;
    toast(L(`${fmt === 'pptx' ? 'PPTX' : fmt === 'drawio' ? 'draw.io' : 'Excalidraw'} 没有导出`, `${fmt === 'pptx' ? 'PPTX' : fmt === 'drawio' ? 'draw.io' : 'Excalidraw'} not exported`), String(err?.message ?? err), L('复制参数', 'Copy command'), () => copyParams());
  } finally {
    if (btn?.isConnected) { btn.disabled = false; btn.innerHTML = label; }
  }
}
$('export-rows').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-fmt]');
  if (btn) exportFile(btn.dataset.fmt, btn);
});
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('export-close').onclick = () => openExport(false);

// -------------------------------------------------------------- palette --

let PAL = { items: [], sel: 0, camBefore: null };
function paletteItems() {
  const g = graph();
  const items = [];
  for (const id of order()) { const n = nodeById(id); items.push({ g: 'node', t: n.label, s: roleLine(n), k: `${n.id} ${n.note ?? ''}`, ic: 'node', run: () => { selectNode(n.id, { center: true }); }, peek: () => peekNode(n.id) }); }
  for (const n of g.nodes) for (const src of n.sources ?? []) if (src.verified) items.push({ g: 'source', t: `${src.path.split('/').pop()}`, s: L(`第 ${src.lines?.[0]}–${src.lines?.[1]} 行，绑定在${n.label}`, `Lines ${src.lines?.[0]}–${src.lines?.[1]}, on ${n.label}`), k: `${src.path} ${src.symbol ?? ''}`, ic: 'source', run: () => { selectNode(n.id, { center: true }); toggleExpand(true); }, peek: () => peekNode(n.id) });
  for (const v of g.views ?? []) items.push({ g: 'view', t: v.label, s: v.note ?? '', k: v.id, ic: 'views', run: () => setView(v.id) });
  for (const id of Object.keys(DATA.styles)) items.push({ g: 'style', t: styleName(id), s: id, k: `${DATA.styles[id].family ?? ''} ${DATA.styles[id].name ?? ''} ${DATA.styles[id].nameEn ?? ''}`, ic: 'adjust', run: () => commit(id, S.medium), prev: { kind: 'style', id } });
  for (const id of Object.keys(DATA.mediums)) items.push({ g: 'medium', t: mediumName(id), s: id, k: `${mediumSize(id)} ${DATA.mediums[id].name ?? ''} ${DATA.mediums[id].nameEn ?? ''}`, ic: 'page', run: () => commit(S.style, id), prev: { kind: 'medium', id } });
  const base = S.fig.base || 'figure';
  const A = (t, s, run, ic = 'cmd', k = '') => items.push({ g: 'action', t, s, run, ic, k });
  A(L('导出 SVG', 'Export SVG'), `${base}.svg`, () => exportFile('svg'), 'export');
  A(L('导出 PNG', 'Export PNG'), `${base}.png`, () => exportFile('png'), 'export');
  A(L('导出 PPTX', 'Export PPTX'), `${base}.pptx`, () => exportFile('pptx'), 'export', 'powerpoint');
  A(L('导出 draw.io', 'Export draw.io'), `${base}.drawio`, () => exportFile('drawio'), 'export');
  A(L('导出 Excalidraw', 'Export Excalidraw'), `${base}.excalidraw`, () => exportFile('excalidraw'), 'export');
  A(L('复制参数', 'Copy command'), L('给 Agent 或终端', 'For an agent or a terminal'), () => copyParams(), 'copy', 'pdf 命令行 cli command params');
  A(L('深色台面', 'Dark tabletop'), S.tabletop === 'dark' ? L('现在是开', 'On') : L('现在是关', 'Off'), () => setTabletop(S.tabletop === 'dark' ? 'light' : 'dark', true), 'lamp', 'dark theme 主题');
  A(L('适应窗口', 'Fit to window'), '0', () => seeAll(), 'fit');
  A(L('实际尺寸', 'Actual size'), '1', () => actualSize(), 'ruler');
  A(L('调整', 'Adjust'), 'A', () => openPanel(true), 'adjust', '画风 版面 打样 style format proof');
  A(L('演示', 'Present'), 'F', () => present(true), 'present');
  A(L('路径探针', 'Path probe'), 'R', () => setTool('probe'), 'probe');
  A(L('角色透镜', 'Role lens'), 'L', () => setTool('lens'), 'lens');
  A(S.flow ? L('关闭连线流光', 'Turn edge flow off') : L('开启连线流光', 'Turn edge flow on'), 'M', () => setFlow(!S.flow), 'flow', '流光 动画 动效 flow animation motion');
  A(L('快捷键一览', 'Keyboard shortcuts'), '?', () => openKeys(true), 'keys');
  if ((S.style !== S.fig.recommended.style && S.style !== twinOf(S.fig.recommended.style)) || S.medium !== S.fig.recommended.medium) A(L('回到推荐', 'Back to recommended'), `${styleName(S.fig.recommended.style)}${L('，', ', ')}${mediumShort(S.fig.recommended.medium)}`, () => commit(S.fig.recommended.style, S.fig.recommended.medium), 'back');
  if (isPaper(S.medium)) A(L('放进版面看', 'Place on the page'), L('期刊页面预览', 'Journal page preview'), () => { S.pageView = true; layoutPage(); fitNow(); syncPanelChecks(); }, 'page');
  for (const [id, l] of cvdList().slice(1)) A(L(`色觉：${l}`, `Color vision: ${l}`), L('模拟', 'Simulate'), () => { S.cvd = id; applyCvd(); syncPanelChecks(); }, 'eye');
  if (S.fig === ROOT && overviewHere()) A(L('分组概览', 'Grouped overview'), OVERVIEW.title, () => openOverview(), 'back');
  else if (S.fig === OVERVIEW) A(L('看完整的图', 'See the full figure'), ROOT.title, () => drillOut(), 'back');
  else if (S.fig.parent) A(L('回到上一层', 'Back up a level'), S.fig.parent.title, () => drillOut(), 'back');
  return items;
}
function openPalette(on = true) {
  S.paletteOpen = on;
  $('palette').classList.toggle('open', on);
  $('palette-scrim').classList.toggle('open', on);
  if (on) {
    PAL.returnTo = document.activeElement;
    PAL.camBefore = { ...S.cam, fit: S.fit };
    PAL.all = paletteItems();
    $('pal-input').value = '';
    renderPalette();
    $('pal-input').focus();
  } else {
    if (S.peek) { S.peek = null; applyFocus(); }
    $('pal-input').blur();
    // Focus goes back where it came from, or to the canvas.
    const back = PAL.returnTo?.isConnected && PAL.returnTo !== document.body ? PAL.returnTo : $('canvas-focus');
    S._quietFocus = true; back.focus({ preventScroll: true }); S._quietFocus = false;
  }
}
function matchScore(it, q) {
  if (!q) return 1;
  const hay = `${it.t} ${it.s} ${it.k ?? ''}`.toLowerCase();
  const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!toks.every((t) => hay.includes(t))) return 0;
  const t0 = it.t.toLowerCase();
  return t0.startsWith(toks[0]) ? 3 : t0.includes(toks[0]) ? 2 : 1;
}
function renderPalette() {
  const q = $('pal-input').value.trim();
  const groups = ['node', 'source', 'view', 'style', 'medium', 'action'];
  const groupName = { node: L('节点', 'Nodes'), source: L('源码', 'Source'), view: L('视角', 'Views'), style: L('画风', 'Styles'), medium: L('版面', 'Formats'), action: L('操作', 'Actions') };
  const limit = q ? { node: 8, source: 4, view: 6, style: 6, medium: 6, action: 6 } : { node: 5, source: 3, view: 6, style: 4, medium: 4, action: 6 };
  const res = [];
  for (const g of groups) {
    const list = PAL.all.filter((it) => it.g === g).map((it) => ({ it, s: matchScore(it, q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, limit[g]).map((x) => x.it);
    if (list.length) res.push([g, list]);
  }
  PAL.items = res.flatMap(([, l]) => l);
  PAL.sel = 0;
  const hl = (t) => { if (!q) return esc(t); const tok = q.split(/\s+/)[0]; const i = t.toLowerCase().indexOf(tok.toLowerCase()); return i < 0 ? esc(t) : `${esc(t.slice(0, i))}<mark>${esc(t.slice(i, i + tok.length))}</mark>${esc(t.slice(i + tok.length))}`; };
  let idx = 0;
  $('pal-list').innerHTML = res.length ? res.map(([g, l]) => `<div class="pg" role="presentation">${groupName[g]}</div>${l.map((it) => `<button class="pr" role="option" type="button" id="pr-${idx}" data-i="${idx++}" aria-selected="false">${icon(it.ic)}<span class="pt">${hl(it.t)}</span><span class="ps">${esc(it.s)}</span></button>`).join('')}`).join('')
    : `<div class="pempty">${L(`没有叫“${esc(q)}”的节点或命令。可以搜节点名、源码文件、画风或版面。`, `No node or command called “${esc(q)}”. Search node names, source files, styles or formats.`)}</div>`;
  selectPal(0, false);
}
function selectPal(i, preview = true) {
  if (!PAL.items.length) { $('pal-prev').classList.remove('on'); return; }
  PAL.sel = (i + PAL.items.length) % PAL.items.length;
  for (const b of $('pal-list').querySelectorAll('.pr')) b.setAttribute('aria-selected', String(+b.dataset.i === PAL.sel));
  const cur = $('pal-list').querySelector(`[data-i="${PAL.sel}"]`);
  cur?.scrollIntoView({ block: 'nearest' });
  $('pal-input').setAttribute('aria-activedescendant', cur?.id ?? '');
  const it = PAL.items[PAL.sel];
  // Live preview: nodes pan and light up on the canvas; styles and mediums
  // show a thumbnail of this very figure.
  if (preview && it.peek) it.peek(); else if (preview && S.peek) { S.peek = null; applyFocus(); }
  const pv = $('pal-prev');
  if (it.prev && layoutMode() !== 'phone') {
    const key = it.prev.kind === 'style' ? keyOf(it.prev.id, S.medium) : keyOf(S.style, it.prev.id);
    const has = ready(key);
    const src = has ? `combo:${key}` : it.prev.kind === 'style' ? `style:${it.prev.id}` : null;
    pv.innerHTML = `<div class="pic">${src ? `<img alt="" data-src="${src}">` : `<span class="outline">${outlineSvg(it.prev.id)}</span>`}</div>
      <div><b>${esc(it.t)}</b><div class="small">${esc(it.prev.kind === 'style' ? L(cj(`${it.prev.id}，`, mediumShort(S.medium), '版面'), `${it.prev.id}, ${mediumShort(S.medium)}`) : mediumSize(it.prev.id))}</div>${has ? '' : `<div class="small">${canSolve() ? L('按 Enter 在后台排出这个组合', 'Enter lays this combination out in the background') : L('这个页面只能看已经排好的组合', 'This page only shows combinations made at build time')}</div>`}</div>`;
    pv.classList.add('on');
    hydrateImgs(pv);
    // Lay the previewed combination out in the background, so the thumbnail is
    // this figure by the time the reader decides.
    if (!has && canSolve() && S.fig === ROOT) { PAL.waiting = key; RT.prefetch([splitKey(key)]); }
  } else pv.classList.remove('on');
}
function peekNode(id) {
  S.peek = id;
  applyFocus();
  const r = nodeScreenRect(id); const i = insets();
  if (r && (r.x < i.l || r.x + r.w > innerWidth - i.r || r.y < i.t || r.y + r.h > innerHeight - i.b)) {
    const g = geomById(id); const u = unitScale(S.combo) * S.cam.k;
    animateCam({ ...S.cam, x: innerWidth / 2 - g.x * u - g.w * u / 2, y: innerHeight * 0.62 - g.y * u - g.h * u / 2 }, 200);
  }
}
$('pal-input').addEventListener('input', renderPalette);
$('pal-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); selectPal(PAL.sel + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); selectPal(PAL.sel - 1); }
  else if (e.key === 'Enter') { e.preventDefault(); runPal(PAL.sel); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePaletteRestore(); }
});
function runPal(i) {
  const it = PAL.items[i]; if (!it) return;
  S.peek = null;
  openPalette(false);
  it.run();
}
function closePaletteRestore() {
  const before = PAL.camBefore;
  openPalette(false);
  if (before) { S.fit = before.fit; animateCam({ k: before.k, x: before.x, y: before.y }, 200); }
}
$('pal-list').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) runPal(+b.dataset.i); });
$('pal-list').addEventListener('pointermove', (e) => { const b = e.target.closest('[data-i]'); if (b && +b.dataset.i !== PAL.sel) selectPal(+b.dataset.i, false); });
$('palette-scrim').onclick = () => closePaletteRestore();
$('cmdbar').onclick = () => openPalette(true);

// ------------------------------------------------------------ present --

function present(on = !S.presenting) {
  S.presenting = on;
  document.body.classList.toggle('presenting', on);
  if (on) {
    S._tabletopBefore = S.tabletop;
    openPanel(false); openExport(false); clearSelection(); setTool(null);
    $('cards-sheet').classList.remove('open');
    document.documentElement.dataset.tabletop = 'dark';
    const v = graph().views ?? [];
    $('pr-view').textContent = v[0]?.label ?? L('全景', 'Overview');
    $('pr-prev').disabled = $('pr-next').disabled = v.length < 2;
    $('present-bar').classList.add('show');
    setTimeout(() => $('present-bar').classList.remove('show'), 1800);
    announce(L('演示模式。左右键切换视角，P 播放数据流向，Esc 退出。', 'Presentation. Left and right switch views, P plays the data flow, Esc exits.'));
  } else {
    document.documentElement.dataset.tabletop = S._tabletopBefore ?? S.tabletop;
    cancelAnimationFrame(flowRaf); S.flowDot = null;
  }
  $('btn-present').classList.toggle('on', on);
  fitNow();
}
function presentStep(d) {
  const v = graph().views ?? [];
  if (v.length < 2) return;
  const cur = Math.max(0, v.findIndex((x) => x.id === (S.view ?? v[0].id)));
  setView(v[(cur + d + v.length) % v.length].id);
  if (!v[(cur + d + v.length) % v.length].focus.length) S.view = null;
}
$('pr-prev').onclick = () => presentStep(-1);
$('pr-next').onclick = () => presentStep(1);
$('pr-play').onclick = () => playFlow();
$('pr-exit').onclick = () => present(false);
function playFlow() { const mp = S.fig.mainPath?.length ? S.fig.mainPath : order().slice(0, 12); playAlong(mp); }
addEventListener('pointermove', (e) => { if (S.presenting) $('present-bar').classList.toggle('show', e.clientY < 64); });

// ---------------------------------------------------- tabletop, toasts --

function setTabletop(t, manual) {
  S.tabletop = t;
  if (manual) { S.tabletopManual = t; store.set('fs-reader-tabletop', t); }
  if (!S.presenting) document.documentElement.dataset.tabletop = t;
  renderOverlay();
  // A figure whose style has a light/dark twin turns with the tabletop.
  if (manual) followScheme(t === 'dark');
}

// Styles that come in a pair (product-light / product-dark): the figure takes
// the twin that matches the tabletop. Only the recommended style and its twin
// follow; a style the reader picked stays as picked.
const twinOf = (styleId) => DATA.styles[styleId]?.pair ?? null;
function schemeKey(key, wantDark, fig = S.fig) {
  const c = fig?.combos[key];
  if (!c || !!c.dark === wantDark) return key;
  const rec = fig.recommended.style;
  if (c.style !== rec && twinOf(rec) !== c.style) return key;
  const twin = twinOf(c.style);
  if (!twin || !DATA.styles[twin] || !!DATA.styles[twin].dark !== wantDark) return key;
  return keyOf(twin, c.medium);
}
function followScheme(wantDark) {
  if (!S.combo || S.previewing || S.resolving) return;
  const key = schemeKey(keyOf(S.style, S.medium), wantDark);
  if (key === keyOf(S.style, S.medium)) return;
  if (ready(key)) reproofTo(key);
  else if (canSolve()) commit(key.split('@')[0], S.medium);
}
function toast(text, sub = '', actLabel = '', act = null) {
  const el = document.createElement('div');
  el.className = 'float toast lifted';
  el.innerHTML = `<span>${esc(text)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}${actLabel ? `<button class="btn solid" type="button">${esc(actLabel)}</button>` : ''}`;
  if (act) el.querySelector('button').onclick = () => { act(); el.remove(); };
  $('toasts').appendChild(el);
  while ($('toasts').children.length > 3) $('toasts').firstChild.remove();
  setTimeout(() => el.remove(), actLabel ? 7000 : 4200);
}
function announce(t) { $('live').textContent = ''; setTimeout(() => { $('live').textContent = t; }, 30); }
function setHint(text = null, actLabel = '', act = null) {
  const h = $('hint');
  if (!text) { h.classList.remove('on'); h.innerHTML = ''; return; }
  h.innerHTML = `<span>${esc(text)}</span>${actLabel ? `<button class="btn solid" type="button">${esc(actLabel)}</button>` : ''}`;
  if (act) h.querySelector('button').onclick = act;
  h.classList.add('on');
  if (document.body.classList.contains('side-open')) syncSide();
}

// ------------------------------------------------------------ keyboard --

const keysList = () => [
  [IS_MAC ? L('⌘K 或 /', '⌘K or /') : L('Ctrl K 或 /', 'Ctrl K or /'), L('命令面板', 'Command palette')], ['Esc', L('退出当前状态', 'Leave the current mode')], ['0', L('适应窗口', 'Fit to window')], ['1', L('实际尺寸', 'Actual size')],
  ['A', L('调整', 'Adjust')], ['F', L('演示', 'Present')], ['R', L('路径探针', 'Path probe')], ['L', L('角色透镜', 'Role lens')], ['M', L('连线流光', 'Edge flow')], ['T', L('深色台面', 'Dark tabletop')], ['?', L('快捷键一览', 'Keyboard shortcuts')],
  [L('+ 和 −', '+ and −'), L('放大和缩小', 'Zoom in and out')], ['Tab', L('进入画布', 'Enter the canvas')], [L('方向键', 'Arrows'), L('沿连线移到相邻节点', 'Move along edges to a neighbour')], ['Enter', L('打开详情，再按展开', 'Open details; again to expand')],
  [L('← 和 →', '← and →'), L('演示中切换视角', 'Switch views while presenting')], ['P', L('演示中播放数据流向', 'Play the data flow while presenting')],
];
function openKeys(on = true) {
  $('keys-list').innerHTML = keysList().map(([k, v]) => `<dt>${k.split(/ (或|和|or|and) /).map((x, i) => (i % 2 ? ` ${x} ` : `<kbd>${esc(x)}</kbd>`)).join('')}</dt><dd>${esc(v)}</dd>`).join('');
  $('keys').classList.toggle('open', on);
  if (on) $('keys-close').focus();
}
$('keys-close').onclick = () => openKeys(false);

function escape() {
  if (S.paletteOpen) return closePaletteRestore();
  if ($('keys').classList.contains('open')) return openKeys(false);
  if (S.cardExpanded) return toggleExpand(false);
  if (S.sel) return clearSelection();
  if ($('lens-pop').classList.contains('open')) { $('lens-pop').classList.remove('open'); if (S.tool === 'lens' && !S.lens) setTool(null); return; }
  if (S.tool) return setTool(null);
  if (S.reach) { S.reach = null; applyFocus(); return setHint(); }
  if (S.panelOpen) return openPanel(false);
  if (S.exportOpen) return openExport(false);
  if (S.presenting) return present(false);
  if ($('cards-sheet').classList.contains('open')) return $('cards-toggle').click();
  if (S.split) { S.split = false; applyCvd(); return syncPanelChecks(); }
}
addEventListener('keydown', (e) => {
  if ($('confirm').classList.contains('open')) return;
  const typing = e.target.matches?.('input, textarea, select') && e.target.type !== 'range';
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(!S.paletteOpen); return; }
  if (e.key === 'Escape') { e.preventDefault(); escape(); return; }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  const inCanvas = document.activeElement === $('canvas-focus');
  if (inCanvas && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) && !S.presenting) { e.preventDefault(); kbdMove(e.key); return; }
  if (S.presenting && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); presentStep(e.key === 'ArrowRight' ? 1 : -1); return; }
  if (e.key === 'Enter' && (inCanvas || (S.sel && !e.target.closest('button, a')))) { e.preventDefault(); if (!S.sel) return; if ($('card').classList.contains('open')) toggleExpand(!S.cardExpanded); else openCard(S.sel); return; }
  if (e.target.closest?.('button') && e.key === ' ') return;
  const k = e.key;
  if (k === '/') { e.preventDefault(); openPalette(true); }
  else if (k === '0') seeAll();
  else if (k === '1') actualSize();
  else if (k === 'a' || k === 'A') openPanel();
  else if (k === 'f' || k === 'F') present();
  else if (k === 'r' || k === 'R') setTool('probe');
  else if (k === 'l' || k === 'L') setTool('lens');
  else if (k === 'm' || k === 'M') setFlow(!S.flow);
  else if (k === 't' || k === 'T') setTabletop(S.tabletop === 'dark' ? 'light' : 'dark', true);
  else if (k === '?') openKeys(!$('keys').classList.contains('open'));
  else if (k === '+' || k === '=') zoomAt(1.25, undefined, undefined, true);
  else if (k === '-' || k === '_') zoomAt(0.8, undefined, undefined, true);
  else if ((k === 'p' || k === 'P') && S.presenting) playFlow();
});
$('canvas-focus').addEventListener('focus', () => {
  if (S._quietFocus) return;
  if (!S.sel) { const first = order()[0]; if (first) selectNode(first, { open: false, center: true }); }
});
function kbdMove(key) {
  const cur = S.sel ?? order()[0];
  const g = graph();
  const c0 = geomById(cur);
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  const cand = [...(g.adj[cur] ?? []).map((s) => s.to), ...(g.rev[cur] ?? []).map((s) => s.from)];
  const pool = cand.length ? cand : g.nodes.map((n) => n.id).filter((id) => id !== cur);
  let best = null; let bestScore = -Infinity;
  const score = (id) => {
    const c = geomById(id); if (!c) return -Infinity;
    const dx = c.x + c.w / 2 - (c0.x + c0.w / 2); const dy = c.y + c.h / 2 - (c0.y + c0.h / 2);
    const d = Math.hypot(dx, dy) || 1;
    const cos = (dx * dir[0] + dy * dir[1]) / d;
    return cos > 0.35 ? cos * 2 - d / 4000 : -Infinity;
  };
  for (const id of pool) { const s = score(id); if (s > bestScore) { bestScore = s; best = id; } }
  if (!best && cand.length) for (const id of g.nodes.map((n) => n.id).filter((x) => x !== cur)) { const s = score(id); if (s > bestScore) { bestScore = s; best = id; } }
  if (best) selectNode(best, { open: $('card').classList.contains('open'), center: true });
}
function buildA11yList() {
  $('a11y-nodes').innerHTML = order().map((id) => { const n = nodeById(id); return `<li><button type="button" tabindex="-1" data-id="${esc(id)}">${esc(n.label)}${L('，', ', ')}${esc(roleLine(n))}</button></li>`; }).join('');
}
$('a11y-nodes').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) selectNode(b.dataset.id, { center: true }); });

// ------------------------------------------------------------ pointers --

{
  const table = $('table');
  const pts = new Map();
  let drag = null; let pinch = null; let inertia = 0; let downTarget = null; let lastTap = 0;
  const vel = [];
  table.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.float, #split-handle')) return;
    cancelAnimationFrame(inertia); cancelAnimationFrame(camRaf);
    table.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    downTarget = e.target;
    if (pts.size === 1) { drag = { x: e.clientX, y: e.clientY, cx: S.cam.x, cy: S.cam.y, moved: false }; vel.length = 0; }
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: S.cam.k, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cx: S.cam.x, cy: S.cam.y };
      drag = null;
    }
    hideTip();
  });
  table.addEventListener('pointermove', (e) => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const k = clamp(pinch.k * d / pinch.d, 0.04, 8);
      const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
      S.cam = { k, x: mx - (pinch.mx - pinch.cx) * (k / pinch.k), y: my - (pinch.my - pinch.cy) * (k / pinch.k) };
      S.fit = false; S.actual = false; applyCam(); touchTitle();
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 4) { drag.moved = true; table.classList.add('panning'); }
      if (drag.moved) {
        S.cam = { ...S.cam, x: drag.cx + dx, y: drag.cy + dy };
        S.fit = false; S.actual = false; applyCam(); touchTitle();
        vel.push({ t: performance.now(), x: e.clientX, y: e.clientY });
        while (vel.length > 6) vel.shift();
      }
      return;
    }
    // Hover tip after 300 ms, without interrupting browsing.
    if (e.pointerType === 'mouse') {
      const id = nodeIdFromEl(e.target);
      if (id !== S.hoverId) { S.hoverId = id; hideTip(); if (id) tipTimer = setTimeout(() => showTip(id, e.clientX, e.clientY), 300); }
    }
  });
  const end = (e) => {
    pts.delete(e.pointerId);
    if (pinch && pts.size < 2) { pinch = null; drag = null; return; }
    if (!drag) return;
    table.classList.remove('panning');
    if (!drag.moved) {
      const id = nodeIdFromEl(downTarget);
      const now = performance.now();
      const dbl = now - lastTap < 300; lastTap = now;
      if (dbl) {
        if (id) { const g = graph(); zoomToIds([id, ...(g.adj[id] ?? []).map((s) => s.to), ...(g.rev[id] ?? []).map((s) => s.from)], 1.5); }
        else seeAll();
      } else if (id) selectNode(id);
      else if (S.sel) clearSelection();
      else if ($('lens-pop').classList.contains('open')) $('lens-pop').classList.remove('open');
    } else if (vel.length >= 2 && !reduced()) {
      const a = vel[0]; const b = vel[vel.length - 1];
      const dt = b.t - a.t;
      if (dt > 0 && performance.now() - b.t < 60) {
        let vx = (b.x - a.x) / dt * 16; let vy = (b.y - a.y) / dt * 16;
        const step = () => {
          vx *= 0.92; vy *= 0.92;
          S.cam = { ...S.cam, x: S.cam.x + vx, y: S.cam.y + vy }; applyCam();
          if (Math.hypot(vx, vy) > 0.4) inertia = requestAnimationFrame(step);
        };
        inertia = requestAnimationFrame(step);
      }
    }
    drag = null;
  };
  table.addEventListener('pointerup', end);
  table.addEventListener('pointercancel', end);
  table.addEventListener('pointerleave', () => { S.hoverId = null; hideTip(); });
  table.addEventListener('wheel', (e) => {
    e.preventDefault();
    cancelAnimationFrame(inertia);
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * (e.ctrlKey && !e.metaKey ? 0.012 : 0.004)), e.clientX, e.clientY);
    else { S.cam = { ...S.cam, x: S.cam.x - e.deltaX, y: S.cam.y - e.deltaY }; S.fit = false; S.actual = false; applyCam(); touchTitle(); }
    hideTip();
  }, { passive: false });
}
{
  // Draggable divider for side-by-side colour vision.
  const hd = $('split-handle');
  hd.addEventListener('pointerdown', (e) => {
    hd.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const r = screenRectOf(S.combo, S.cam);
      S.splitX = clamp((ev.clientX - r.x) / r.w, 0.02, 0.98);
      const layer = S.sheetEl.querySelector('.cvd-layer');
      if (layer) layer.style.clipPath = `inset(0 0 0 ${S.splitX * 100}%)`;
      renderOverlay();
    };
    hd.onpointermove = move;
    hd.onpointerup = () => { hd.onpointermove = null; };
  });
  hd.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { S.splitX = clamp(S.splitX + (e.key === 'ArrowLeft' ? -0.05 : 0.05), 0.02, 0.98); applyCvd(); } });
}

$('btn-adjust').onclick = () => openPanel();
$('btn-present').onclick = () => present();
$('btn-export').onclick = () => openExport();
$('zoom-in').onclick = () => zoomAt(1.25, undefined, undefined, true);
$('zoom-out').onclick = () => zoomAt(0.8, undefined, undefined, true);
$('zoom-fit').onclick = () => seeAll();
$('readout').onclick = () => { if (isFixed(S.combo.medium)) actualSize(); else { const c = innerWidth / 2; const cy = innerHeight / 2; zoomAt(1 / S.cam.k, c, cy, true); } };
$('quality-mark').onclick = () => { openPanel(true); S.qOpen = true; S.qActive = 0; renderPanel(); renderOverlay(); $('ps-quality')?.scrollIntoView({ block: 'start' }); };
$('cmd-kbd').textContent = IS_MAC ? '⌘K' : 'Ctrl K';

let rsTimer = 0;
addEventListener('resize', () => {
  clearTimeout(rsTimer);
  rsTimer = setTimeout(() => { syncSide(); if (S.fit || S.actual) { S.cam = targetCam(); applyCam(); } else applyCam(); positionCardsToggle(); updateMinimap(true); }, 60);
});

// --------------------------------------------------------------- links --

// The link remembers the combination; the recommended one keeps it clean.
function syncUrl() {
  const q = new URLSearchParams(location.search);
  const rec = ROOT.recommended;
  // The recommended style's light/dark twin counts as recommended: the reader's setting picks it.
  if ((S.style === rec.style || S.style === twinOf(rec.style)) && S.medium === rec.medium) { q.delete('style'); q.delete('medium'); } else { q.set('style', S.style); q.set('medium', S.medium); }
  const qs = q.toString();
  try { history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`); } catch { /* srcdoc and some file:// pages */ }
}

// ------------------------------------------------------------- startup --

(async () => {
  const q = new URLSearchParams(location.search);
  LANG = figLang(ROOT);
  applyStaticLang();
  // The view tabs always start with the whole figure: when the author's views
  // have no overview (a view with no focus), one is added in front.
  for (const f of [ROOT, ...Object.values(SUBS)]) {
    const views = (f.graph.views ?? []).filter((v) => v && v.id).map((v) => ({ ...v, label: v.label ?? v.id, focus: Array.isArray(v.focus) ? v.focus : [] }));
    if (views.length && !views.some((v) => !v.focus.length)) views.unshift({ id: '__all', label: L('全景', 'Overview'), focus: [] });
    f.graph = { ...f.graph, views };
  }
  const theme = q.get('theme');
  // ?theme= picks the tabletop for this visit only.
  if (theme === 'dark' || theme === 'light') S.tabletopManual = theme;
  // flow=1 / flow=0 forces the switch for this visit without remembering it.
  S.flowChoice = q.get('flow') === '1' ? 'on' : q.get('flow') === '0' ? 'off' : store.get(FLOW_KEY);
  setFlow(S.flowChoice ? S.flowChoice === 'on' : flowDefault(), { remember: false, quiet: true });
  if (q.get('embed') === '1') document.body.classList.add('embed');
  // A browse-only page may carry the figure in both halves of a light/dark
  // style pair: open on the one ?theme= asks for.
  let start = ROOT.recommended.key;
  if (!canSolve() && (theme === 'dark' || theme === 'light')) {
    const want = theme === 'dark';
    if (!!ROOT.combos[start].dark !== want) start = Object.values(ROOT.combos).find((c) => c.dark === want)?.key ?? start;
  }
  // The reader's light or dark setting (or a tabletop they chose before)
  // picks between a style and its twin, when the twin was drawn with the page.
  const schemeQuery = matchMedia('(prefers-color-scheme: dark)');
  const wantDark = () => (S.tabletopManual ? S.tabletopManual === 'dark' : schemeQuery.matches);
  if (!q.get('style')) { const k = schemeKey(start, wantDark(), ROOT); if (ROOT.combos[k]) start = k; }
  schemeQuery.addEventListener?.('change', () => { if (!S.tabletopManual) followScheme(schemeQuery.matches); });
  S.tabletop = S.tabletopManual ?? (ROOT.combos[start].dark ? 'dark' : 'light');
  document.documentElement.dataset.tabletop = S.tabletop;
  // A large figure opens on its grouped overview, unless the link asks for
  // something in the full figure (a view, a node, a route, ?overview=0).
  // Views the author wrote are their own way through the figure, so it opens
  // whole and the overview is one step up.
  const wantsFull = ['view', 'focus', 'route', 'lens'].some((k) => q.get(k)) || q.get('overview') === '0' || (ROOT.graph.views ?? []).length > 0;
  await loadFrame(overviewFor(start) && !wantsFull ? OVERVIEW : ROOT, { key: start });
  // The only entrance motion on the page: the floats appear once, in order, within 160 ms.
  const order2 = ['titleblock', 'cmdbar', 'actions', 'cards-toggle', 'scalebar', 'viewbar', 'minimap'];
  document.body.classList.remove('boot');
  if (!reduced()) order2.forEach((id, i) => { const el = $(id); el.style.animationDelay = `${Math.min(i * 7, 40)}ms`; el.classList.add('enter'); setTimeout(() => el.classList.remove('enter'), 200); });
  // A shared link with another combination shows the recommended one first,
  // then lays out the linked one in the background and re-proofs into it.
  const ls = q.get('style'); const lm = q.get('medium');
  if (ls || lm) {
    const st = DATA.styles[ls] ? ls : S.style; const md = DATA.mediums[lm] ? lm : S.medium;
    if (keyOf(st, md) !== keyOf(S.style, S.medium)) {
      if (ready(keyOf(st, md))) await reproofTo(keyOf(st, md));
      else if (canSolve()) setTimeout(() => commit(st, md, { fromLink: true }), 300);
    }
  }
  if (q.get('view')) setView(q.get('view'));
  else if (q.get('lens') && graph().nodes.some((n) => n.role === q.get('lens'))) { setTool('lens'); $('lens-pop').classList.remove('open'); S.lens = q.get('lens'); applyFocus(); setHint(L(`透镜：${roleName(S.lens)}`, `Lens: ${roleName(S.lens)}`), L('退出', 'Exit'), () => setTool(null)); }
  else if (q.get('route')?.includes('~')) { const [a, b] = q.get('route').split('~'); if (nodeById(a) && nodeById(b)) { setTool('probe'); probePick(a); probePick(b); } }
  else if (q.get('focus') && nodeById(q.get('focus'))) selectNode(q.get('focus'), { center: true });
  if (q.get('panel') === '1') openPanel(true);
  if (q.get('export') === '1') openExport(true);
  if (q.get('present') === '1') present(true);
  if (q.get('cvd') && cvdList().some((c) => c[0] === q.get('cvd'))) { S.cvd = q.get('cvd'); S.split = q.get('split') === '1'; applyCvd(); syncPanelChecks(); }
  if (q.get('page') === '1' && isPaper(S.medium)) { S.pageView = true; layoutPage(); fitNow(false); syncPanelChecks(); }
  S.firstPaint = S.firstPaint ?? Math.round(performance.now() - T0);
})();

// For tests and anyone driving the page from the console.
window.__figureReader = {
  DATA, runtime: RT, S, ROOT, SUBS,
  get variant() { return keyOf(S.style, S.medium); },
  commit, cancel: () => cancelResolve(), openPanel, openExport, exportFile, paramsText, qualityItems: () => qualityItems(),
  selectNode, clearSelection, setView, setTool, probePick, showReach, fitNow, seeAll, actualSize, present, setTabletop, setFlow, drillInto, drillOut, openOverview, expandGroup, openPalette,
  FLOW, flowSeek: (t, freeze = false) => { FLOW.t0 = performance.now() - t * 1000; FLOW.frozen = freeze ? t : null; return { period: +FLOW.P.toFixed(2), edges: FLOW.edges.length, running: !!FLOW.raf }; },
};
})();
