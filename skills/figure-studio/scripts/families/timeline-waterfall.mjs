// Diagram Family Plugins: `timeline` (Multi-lane proportional or illustrative
// clock with timezone support) AND `waterfall` (Request trace / Agent execution
// flame waterfall with automatic Critical Path analysis).
// Pure JS (Node + Browser).
import {
  ID_RE, structDiag, scanForbiddenCoordinates,
  normalizeSourcesList, normalizeRepositoryField, normalizeViews,
} from '../core/schema.mjs';
import { maxOf, minOf, snap, round } from '../lib/util.mjs';
import { measureNode, finishNode, block, groupTitleBlock, edgeLabelBlock } from '../lib/measure.mjs';
import { routeEdges } from '../lib/route.mjs';
import { placeEdgeLabels } from '../lib/labels.mjs';
import { baselineOf } from '../lib/text.mjs';
import { figLang } from '../core/roles.mjs';

// ==================== TIMELINE ====================

const EVENT_KIND_MAP = {
  change: 'module',
  deploy: 'module',
  release: 'module',
  alert: 'decision',
  incident: 'decision',
  error: 'decision',
  action: 'actor',
  mitigation: 'actor',
  recovery: 'store',
  resolved: 'store',
  milestone: 'data',
};

// Ticks are printed in the author's zone, never the machine's: an explicit IANA `timezone`,
// else the offset written in the timestamps (`offsetMin`), else local wall-clock time
// (only for timestamps written without an offset, which read back the same on any machine).
const zoned = (ms, timezone, offsetMin) => (timezone || offsetMin == null
  ? { date: new Date(ms), zone: timezone ? { timeZone: timezone } : {} }
  : { date: new Date(ms + offsetMin * 60000), zone: { timeZone: 'UTC' } });

// Offset carried by a timestamp string: 'Z' and date-only values are UTC; none means local time.
export function timestampOffsetMin(at) {
  const t = String(at ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t) || /Z$/i.test(t)) return 0;
  const m = /([+-])(\d{2}):?(\d{2})$/.exec(t);
  if (m && /T|\s\d/.test(t)) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  return null;
}

function formatClockTick(ms, timezone, offsetMin = null, seconds = false) {
  try {
    const { date, zone } = zoned(ms, timezone, offsetMin);
    const opts = { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hour12: false, ...zone };
    return new Intl.DateTimeFormat('en-GB', opts).format(date);
  } catch {
    const d = new Date(ms);
    const pad = (v) => String(v).padStart(2, '0');
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds ? `:${pad(d.getUTCSeconds())}` : ''}`;
  }
}

// How far the author's wall clock is ahead of UTC at an instant, so ticks land
// on whole minutes there rather than on the machine's.
function zoneOffsetMs(ms, timezone, offsetMin) {
  if (!timezone) return offsetMin != null ? offsetMin * 60000 : -new Date(ms).getTimezoneOffset() * 60000;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
    const get = (t) => Number(parts.find((x) => x.type === t)?.value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second')) - Math.floor(ms / 1000) * 1000;
  } catch { return 0; }
}

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
// Tick steps a reader counts in: whole seconds, minutes, hours, days.
const NICE_STEPS = [SEC, 2 * SEC, 5 * SEC, 10 * SEC, 15 * SEC, 30 * SEC, MIN, 2 * MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN,
  HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 91 * DAY, 182 * DAY, 365 * DAY];

// "≈ 50 分钟" for the length of a cut in the axis.
export function humanDuration(ms, lang = 'en') {
  const zh = lang === 'zh';
  const r = (v) => (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10);
  if (ms >= 2 * DAY) return zh ? `${r(ms / DAY)} 天` : `${r(ms / DAY)} d`;
  if (ms >= 90 * MIN) return zh ? `${r(ms / HOUR)} 小时` : `${r(ms / HOUR)} h`;
  if (ms >= 90 * SEC) return zh ? `${Math.round(ms / MIN)} 分钟` : `${Math.round(ms / MIN)} min`;
  return zh ? `${Math.round(ms / SEC)} 秒` : `${Math.round(ms / SEC)} s`;
}

// "20 分 20 秒" / "20 min 20 s": an exact span between two events.
export function exactDuration(ms, lang = 'en') {
  const zh = lang === 'zh';
  const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / HOUR), m = Math.floor((ms % HOUR) / MIN), sec = Math.round((ms % MIN) / SEC);
  const bits = zh
    ? [d && `${d} 天`, h && `${h} 小时`, m && `${m} 分`, sec && `${sec} 秒`]
    : [d && `${d} d`, h && `${h} h`, m && `${m} min`, sec && `${sec} s`];
  return bits.filter(Boolean).join(' ') || (zh ? '0 秒' : '0 s');
}

// The time axis as pieces: real time, with long quiet stretches between events
// cut out (`axis.breaks`: "auto", "none" or [[from, to], ...]). A cut keeps a
// little time on both sides and is drawn as a short gap marked with its length.
export function axisPieces(epochs, spec = 'auto') {
  const ts = [...new Set(epochs.filter(Number.isFinite))].sort((a, b) => a - b);
  if (ts.length < 2) return { pieces: [{ t0: ts[0] ?? 0, t1: (ts[0] ?? 0) + 1, w: 1 }], cuts: [] };
  const range = ts[ts.length - 1] - ts[0];
  const gaps = ts.slice(1).map((t, i) => t - ts[i]);
  const sorted = gaps.filter((g) => g > 0).sort((a, b) => a - b);
  const median = sorted[Math.floor((sorted.length - 1) / 2)] ?? range;
  let cuts = [];
  if (Array.isArray(spec)) {
    for (const c of spec) {
      const a = Date.parse(Array.isArray(c) ? c[0] : c?.from), b = Date.parse(Array.isArray(c) ? c[1] : c?.to);
      if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue;
      // A cut never hides an event: it is trimmed to the quiet stretch it sits in.
      const before = ts.filter((t) => t <= a).pop(), after = ts.find((t) => t >= b);
      if (before == null || after == null || ts.some((t) => t > a && t < b)) continue;
      cuts.push([Math.max(a, before), Math.min(b, after)]);
    }
  } else if (spec !== 'none' && ts.length >= 4) {
    for (let i = 0; i < gaps.length; i++) if (gaps[i] >= 6 * median && gaps[i] >= 0.25 * range) cuts.push([ts[i], ts[i + 1]]);
  }
  cuts = cuts.sort((a, b) => a[0] - b[0]);
  const pieces = [];
  let cur = ts[0];
  const out = [];
  for (const [a, b] of cuts) {
    const keep = Math.min(median * 0.6, (b - a) * 0.12);
    const c0 = a + keep, c1 = b - keep;
    if (c1 - c0 <= 0) continue;
    if (c0 > cur) pieces.push({ t0: cur, t1: c0, w: c0 - cur });
    pieces.push({ t0: c0, t1: c1, w: Math.max(median * 1.1, range * 0.035), cut: true });
    out.push({ t0: c0, t1: c1, a, b });
    cur = c1;
  }
  pieces.push({ t0: cur, t1: ts[ts.length - 1], w: Math.max(0, ts[ts.length - 1] - cur) });
  return { pieces: pieces.filter((p) => p.w > 0 || p.cut), cuts: out };
}

function formatDateTick(ms, timezone, offsetMin = null) {
  try {
    const { date, zone } = zoned(ms, timezone, offsetMin);
    const opts = { year: 'numeric', month: '2-digit', day: '2-digit', ...zone };
    return new Intl.DateTimeFormat('sv-SE', opts).format(date);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

export function normalizeTimelineFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);

  const lanes = [];
  const laneById = new Map();
  for (const [i, l] of (Array.isArray(raw.lanes) ? raw.lanes : []).entries()) {
    const lid = typeof l === 'string' ? `lane_${i + 1}` : (l?.id ?? `lane_${i + 1}`);
    const label = typeof l === 'string' ? l.trim() : String(l?.label ?? lid).trim();
    if (!laneById.has(lid)) {
      const item = { id: lid, index: lanes.length, label };
      lanes.push(item);
      laneById.set(lid, item);
    }
  }
  if (!lanes.length) {
    const def = { id: 'timeline', index: 0, label: 'Timeline' };
    lanes.push(def);
    laneById.set(def.id, def);
  }

  const events = [];
  const nodeById = new Map();
  let allValidTimestamps = true;

  for (const [i, ev] of (Array.isArray(raw.events) ? raw.events : []).entries()) {
    const eid = ev?.id ?? `ev_${i + 1}`;
    const subject = `event:${eid}`;
    if (!ev || typeof ev !== 'object' || !ID_RE.test(eid)) {
      out.push(structDiag('struct/node-id', 'error', subject, 'Each timeline event needs a valid "id".'));
      continue;
    }
    if (nodeById.has(eid)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate event "${eid}".`)); continue; }
    const atStr = String(ev.at ?? ev.time ?? `Step ${i + 1}`).trim();
    const parsedMs = Date.parse(atStr);
    if (!Number.isFinite(parsedMs)) allValidTimestamps = false;
    const laneId = ev.lane && laneById.has(ev.lane) ? ev.lane : lanes[0].id;
    const evKind = String(ev.kind ?? 'change').toLowerCase();
    const label = typeof (ev.title ?? ev.label) === 'string' ? (ev.title ?? ev.label).trim() : eid;
    const detail = typeof (ev.detail ?? ev.note) === 'string' ? (ev.detail ?? ev.note).trim() : null;

    const item = {
      id: eid,
      index: events.length,
      schema: 2,
      lane: laneId,
      at: atStr,
      epochMs: Number.isFinite(parsedMs) ? parsedMs : null,
      eventKind: evKind,
      kind: EVENT_KIND_MAP[evKind] ?? 'module',
      role: evKind,
      iconable: true,
      assumed: ev.assumed === true,
      state: null,
      focal: ev.focal === true || evKind === 'alert',
      label,
      rawLabel: label,
      note: detail,
      rawNote: detail,
      sources: normalizeSourcesList(ev.sources, subject, out),
      parent: laneId,
    };
    events.push(item);
    nodeById.set(eid, item);
  }
  if (!events.length) out.push(structDiag('struct/no-nodes', 'error', 'fig.events', 'A timeline needs at least one event.'));

  const requestedMode = raw.mode ?? (raw.meta?.evidence === 'illustrative' && !allValidTimestamps ? 'illustrative' : null);
  const axisMode = requestedMode === 'illustrative' || !allValidTimestamps || events.length < 2 ? 'illustrative' : 'proportional';
  const timezone = raw.timezone ?? raw.meta?.timezone ?? null;
  const offsetMin = timezone ? null : timestampOffsetMin(events[0]?.at);
  // Seconds are printed when the log has them.
  const withSeconds = events.some((e) => { const m = /T\d{1,2}:\d{2}:(\d{2})/.exec(e.at); return m && m[1] !== '00'; });
  const axisSpec = raw.axis?.breaks ?? raw.breaks ?? 'auto';

  // Optional causal links between timeline events
  const edges = [];
  if (Array.isArray(raw.edges ?? raw.links)) {
    for (const [i, e] of (raw.edges ?? raw.links).entries()) {
      const f = Array.isArray(e) ? e[0] : e.from, t = Array.isArray(e) ? e[1] : e.to;
      if (nodeById.has(f) && nodeById.has(t)) {
        const kind = ['flow', 'async', 'feedback', 'skip'].includes(e.kind) ? e.kind : 'flow';
        edges.push({ id: e.id ?? `${f}--${t}-${i}`, index: edges.length, from: f, to: t, kind, label: Array.isArray(e) ? (e[2] ?? null) : e.label ?? null, rawLabel: Array.isArray(e) ? (e[2] ?? null) : e.label ?? null });
      } else {
        out.push(structDiag('struct/dangling-edge', 'error', `fig.links[${i}]`, `Link ${JSON.stringify(f)} → ${JSON.stringify(t)} names an event that does not exist.`, { evidence: { from: f, to: t }, fixes: [{ op: 'remove', target: `links[${i}]` }] }));
      }
    }
  }

  const groups = lanes.map((l) => ({
    id: l.id,
    index: l.index,
    label: l.label,
    boundaryType: 'lane',
    members: events.filter((ev) => ev.lane === l.id).map((ev) => ev.id),
    parent: null,
  }));
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const validIds = new Set([...nodeById.keys(), ...groupById.keys()]);

  return {
    fig: {
      schema: 2,
      kind: 'timeline',
      pattern: 'timeline',
      flow: 'right',
      flowGiven: true,
      axisMode,
      timezone,
      offsetMin,
      withSeconds,
      axisBreaks: axisSpec,
      title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
      subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views ?? raw.meta?.views, validIds, out),
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      lanes,
      events,
      nodes: events,
      edges,
      groups,
      mainPath: [],
      notes: [],
      hints: { break: [], side: {}, align: [] },
      nodeById,
      groupById,
    },
    diagnostics: out,
  };
}

export function compileTimelineScene(fig, theme, medium, room = { w: Infinity, h: Infinity }) {
  const m = theme.m;
  const evCount = fig.events.length;
  const measured = new Map();
  for (const ev of fig.events) {
    const timeTag = fig.axisMode === 'proportional' && ev.epochMs !== null
      ? (ev.at.includes('T') ? formatClockTick(ev.epochMs, fig.timezone, fig.offsetMin, fig.withSeconds) : ev.at)
      : ev.at;
    const mn = measureNode({
      ...ev,
      // A style that colours by meaning draws every event as a card: its kind
      // shows in colour, icon and legend, not in a flowchart shape (a recovery
      // is not a database). Other styles keep the shape as a second cue.
      ...(theme.colors.classes ? { shapeOverride: 'rect' } : {}),
      label: ev.label,
      note: ev.note ? `${timeTag} · ${ev.note}` : timeTag,
    }, theme, 'right');
    measured.set(ev.id, mn);
  }

  const laneTitles = new Map(fig.lanes.map((l) => [l.id, groupTitleBlock(theme, l.label, m.node.maxTextW * 0.95)]));
  const sideHeaderW = maxOf([...laneTitles.values()], (t) => t.width, 64 * theme.k) + m.group.pad * 2.2;
  const avgCardW = maxOf(fig.events, (ev) => measured.get(ev.id).w, m.node.minW);
  // Too narrow for a column of lane titles beside the axis: put each title above its lane.
  const titlesAbove = sideHeaderW + avgCardW * (0.55 + 1.1 + 0.6) + 2 * m.group.pad > room.w;
  const headerW = titlesAbove ? 0 : sideHeaderW;
  const trackLeft = headerW + avgCardW * 0.55 + m.group.pad;
  // Labelled links need their label, padding and arrowhead between two cards.
  const linkLabelW = maxOf(fig.edges.filter((e) => e.label), (e) => edgeLabelBlock(theme, e.label).width, 0);
  const labelGap = new Map();
  for (const e of fig.edges) if (e.label) { const w = edgeLabelBlock(theme, e.label).width + 2 * m.labelPad + m.arrow.len * 1.5; labelGap.set(`${e.from}>${e.to}`, w); labelGap.set(`${e.to}>${e.from}`, w); }
  const minStep = avgCardW + m.rowGap * 0.85 + (linkLabelW ? linkLabelW + 2 * m.labelPad + m.arrow.len : 0) * 0.75;
  // On a finite medium the axis takes the width that is left; cards that then collide
  // drop into sub-rows below, so the axis can shrink down to about two cards wide.
  const roomSpan = room.w - trackLeft - avgCardW * 0.6 - m.group.pad;
  const trackSpan = Math.max(Math.min(Math.max(evCount * minStep * 0.92, 420 * theme.k), roomSpan), avgCardW * 1.1);

  // Where each event sits on the axis. Proportional axes keep real time, with
  // long quiet stretches cut out; illustrative axes space events evenly.
  const sortedEvents = [...fig.events];
  if (fig.axisMode === 'proportional') sortedEvents.sort((a, b) => a.epochMs - b.epochMs);
  const proportional = fig.axisMode === 'proportional';
  const { pieces, cuts } = proportional ? axisPieces(sortedEvents.map((e) => e.epochMs), fig.axisBreaks) : { pieces: [], cuts: [] };
  const totalW = proportional ? pieces.reduce((a, p) => a + p.w, 0) || 1 : 1;
  const minEpoch = proportional ? minOf(sortedEvents, (e) => e.epochMs) : 0;
  const maxEpoch = proportional ? maxOf(sortedEvents, (e) => e.epochMs) : Math.max(1, evCount - 1);
  const spanDays = Math.max(1, maxEpoch - minEpoch) / 86400000;
  const fracOf = (t) => {
    let acc = 0;
    for (const p of pieces) {
      if (t <= p.t1 || p === pieces[pieces.length - 1]) return Math.min(1, (acc + (p.t1 > p.t0 ? Math.max(0, Math.min(1, (t - p.t0) / (p.t1 - p.t0))) : 0) * p.w) / totalW);
      acc += p.w;
    }
    return 1;
  };
  const xAt = (t) => trackLeft + fracOf(t) * trackSpan;

  const eventAnchorX = new Map();
  sortedEvents.forEach((ev, idx) => {
    const frac = proportional ? fracOf(ev.epochMs) : (evCount <= 1 ? 0.5 : idx / (evCount - 1));
    eventAnchorX.set(ev.id, trackLeft + frac * trackSpan);
  });

  // Ruler: ticks on whole seconds, minutes, hours or days of the author's clock,
  // as close together as their labels allow; none inside a cut.
  const axisY = 26 * theme.k;
  const ticks = [];
  const pushTick = (tx, tLabel) => {
    const lb = block(theme, 'edge', tLabel, { maxLines: 1 });
    lb.x = tx - lb.width / 2;
    lb.top = axisY - lb.height - 7 * theme.k;
    lb.align = 'center';
    lb.lines.forEach((ln, li) => { ln.x = tx - ln.width / 2; ln.y = lb.top + baselineOf(lb, theme.type.edge.face, li); });
    ticks.push({ x: round(tx, 2), label: tLabel, labelBlock: lb });
  };
  if (proportional) {
    const fmtTick = (ms, step) => (step >= DAY || spanDays >= 1.5 && step >= 6 * HOUR
      ? formatDateTick(ms, fig.timezone, fig.offsetMin)
      : formatClockTick(ms, fig.timezone, fig.offsetMin, step < MIN));
    const pxPerMs = trackSpan / totalW;
    const step = NICE_STEPS.find((st) => {
      const w = block(theme, 'edge', fmtTick(minEpoch, st), { maxLines: 1 }).width;
      return st * pxPerMs >= w + 14 * theme.k;
    }) ?? NICE_STEPS[NICE_STEPS.length - 1];
    const cutRects = cuts.map((c) => [xAt(c.t0), xAt(c.t1)]);
    for (const p of pieces) {
      if (p.cut) continue;
      const off = zoneOffsetMs(p.t0, fig.timezone, fig.offsetMin);
      for (let t = Math.ceil((p.t0 + off) / step) * step - off; t <= p.t1 + 1e-6; t += step) {
        const tx = xAt(t);
        const label = fmtTick(t, step);
        const half = block(theme, 'edge', label, { maxLines: 1 }).width / 2 + 4 * theme.k;
        if (cutRects.some(([a, b]) => tx + half > a && tx - half < b)) continue;
        if (ticks.some((tk) => Math.abs(tk.x - tx) < half * 2)) continue;
        pushTick(tx, label);
      }
    }
  } else {
    const tickLabelAt = (i, n) => sortedEvents[Math.min(sortedEvents.length - 1, Math.round((n === 1 ? 0.5 : i / (n - 1)) * (sortedEvents.length - 1)))]?.at ?? `T${i + 1}`;
    // As many ticks as the axis holds without their labels touching (at most 8).
    let tickCount = Math.min(8, Math.max(2, evCount));
    while (tickCount > 2) {
      const widest = maxOf(Array.from({ length: tickCount }, (_, i) => i), (i) => block(theme, 'edge', tickLabelAt(i, tickCount), { maxLines: 1 }).width, 0);
      if (trackSpan / (tickCount - 1) >= widest + 8 * theme.k) break;
      tickCount--;
    }
    for (let i = 0; i < tickCount; i++) pushTick(trackLeft + (tickCount === 1 ? 0.5 : i / (tickCount - 1)) * trackSpan, tickLabelAt(i, tickCount));
  }
  // Each cut is marked on the axis with the time it leaves out.
  const lang = /[\u3400-\u9fff]/.test(`${fig.title}${fig.events.map((e) => e.label).join('')}`) || String(fig.lang ?? '').startsWith('zh') ? 'zh' : 'en';
  const axisBreaks = cuts.map((c) => {
    const x0 = xAt(c.t0), x1 = xAt(c.t1);
    const lb = block(theme, 'edge', `≈ ${humanDuration(c.b - c.a, lang)}`, { maxLines: 1 });
    const cx = (x0 + x1) / 2;
    lb.x = cx - lb.width / 2; lb.top = axisY + 6 * theme.k; lb.align = 'center';
    lb.lines.forEach((ln, li) => { ln.x = cx - ln.width / 2; ln.y = lb.top + baselineOf(lb, theme.type.edge.face, li); });
    return { x0: round(x0, 2), x1: round(x1, 2), ms: c.b - c.a, label: lb.lines.map((l) => l.text).join(''), labelBlock: lb };
  });

  // Place events inside lanes, staggering vertically into sub-tracks when two proportional cards overlap horizontally!
  const outNodes = new Map();
  const outGroups = [];
  const decors = [];
  const lanePad = m.group.pad * 1.15;
  let yCursor = axisY + 18 * theme.k;
  const connectors = [];
  let maxRight = trackLeft + trackSpan + avgCardW * 0.6 + m.group.pad;

  for (const l of fig.lanes) {
    const lEvents = sortedEvents.filter((ev) => ev.lane === l.id);
    const subRightEdge = []; // track rightmost X in each sub-row
    const subLast = []; // last event placed in each sub-row
    const evSubRow = new Map();
    for (const ev of lEvents) {
      const mn = measured.get(ev.id);
      const ax = eventAnchorX.get(ev.id);
      const leftX = ax - mn.w / 2;
      // A labelled link to the card just before it needs room for its label too.
      const need = (sr) => 10 * theme.k + (labelGap.get(`${subLast[sr]}>${ev.id}`) ?? 0);
      let chosen = subRightEdge.findIndex((rEdge, sr) => leftX >= rEdge + need(sr));
      if (chosen < 0) { chosen = subRightEdge.length; subRightEdge.push(-Infinity); }
      subRightEdge[chosen] = leftX + mn.w;
      subLast[chosen] = ev.id;
      evSubRow.set(ev.id, chosen);
    }
    const nSub = Math.max(1, subRightEdge.length);
    const subH = Array.from({ length: nSub }, (_, sr) =>
      maxOf(lEvents.filter((ev) => evSubRow.get(ev.id) === sr), (ev) => measured.get(ev.id).h, m.node.minH),
    );
    const innerH = subH.reduce((a, b) => a + b, 0) + Math.max(0, nSub - 1) * (12 * theme.k);
    const title = laneTitles.get(l.id);
    const titleGap = m.group.titleGap ?? 6 * theme.k;
    const gh = titlesAbove
      ? lanePad * 0.6 + title.height + titleGap + innerH + lanePad
      : Math.max(innerH + 2 * lanePad, title.height + 2 * lanePad);

    title.x = m.group.pad;
    title.top = titlesAbove ? yCursor + lanePad * 0.6 : yCursor + (gh - title.height) / 2;
    title.align = 'left';
    title.lines.forEach((ln, li) => { ln.x = title.x; ln.y = title.top + baselineOf(title, theme.type.group.face, li); });

    let sy = titlesAbove ? title.top + title.height + titleGap : yCursor + (gh - innerH) / 2;
    const subTop = [];
    for (let sr = 0; sr < nSub; sr++) { subTop.push(sy); sy += subH[sr] + 12 * theme.k; }

    for (const ev of lEvents) {
      const mn = measured.get(ev.id);
      const ax = eventAnchorX.get(ev.id);
      const sr = evSubRow.get(ev.id) ?? 0;
      mn.x = snap(ax - mn.w / 2, m.grid);
      mn.y = snap(subTop[sr] + (subH[sr] - mn.h) / 2, m.grid);
      outNodes.set(ev.id, finishNode(mn, theme));
      maxRight = Math.max(maxRight, mn.x + mn.w + m.group.pad);
    }
    connectors.push(...lEvents.map((ev) => ({ id: ev.id, ax: eventAnchorX.get(ev.id) })));

    outGroups.push({
      id: l.id,
      x: 0,
      y: snap(yCursor, m.grid),
      w: snap(maxRight, m.grid),
      h: snap(gh, m.grid),
      depth: 1,
      index: l.index,
      label: l.label,
      boundaryType: 'lane',
      memberIds: lEvents.map((ev) => ev.id),
      title,
      titleSide: titlesAbove ? 'top' : 'left',
      titleRect: { x: title.x, y: title.top, w: title.width, h: title.height },
    });

    yCursor += gh + m.rowGap * 0.35;
  }

  for (const g of outGroups) g.w = snap(maxRight, m.grid);
  const totalH = yCursor;
  const timeAxis = {
    x: trackLeft - 12 * theme.k,
    y: axisY,
    w: maxRight - trackLeft + 4 * theme.k,
    h: 1,
    gridH: totalH - axisY - 6 * theme.k,
    mode: fig.axisMode,
    unit: fig.timezone || 'clock',
    ticks,
    breaks: axisBreaks,
  };

  // Causal links between cards are routed like any other edge, around the cards and lane titles.
  let edges = [];
  const edgeLabels = new Map(fig.edges.filter((e) => e.label).map((e) => [e.id, edgeLabelBlock(theme, e.label)]));
  if (fig.edges.length) edges = routeEdges(fig, { nodes: outNodes, groups: outGroups, flow: 'right', edgeLabels }, theme);

  // Impact window, from the events' own kinds: the first incident or alert to
  // the first recovery after it.
  const insights = [];
  if (proportional) {
    const cls = (ev) => ({ alert: 'i', incident: 'i', error: 'i', outage: 'i', failure: 'i', recovery: 'r', resolved: 'r', recover: 'r', restore: 'r' }[ev.eventKind]);
    const first = sortedEvents.find((ev) => cls(ev) === 'i');
    const back = first && sortedEvents.find((ev) => cls(ev) === 'r' && ev.epochMs >= first.epochMs);
    if (first && back) {
      const clock = (ev) => formatClockTick(ev.epochMs, fig.timezone, fig.offsetMin, fig.withSeconds);
      insights.push({ label: lang === 'zh' ? '影响时长' : 'Impact', value: `${exactDuration(back.epochMs - first.epochMs, lang)}（${clock(first)} → ${clock(back)}）`.replace(/（/, lang === 'zh' ? '（' : ' (').replace(/）$/, lang === 'zh' ? '）' : ')') });
    }
  }

  const scene = {
    insights,
    schema: 2,
    schemaVersion: 2,
    kind: 'timeline',
    pattern: 'timeline',
    flow: 'right',
    bands: 1,
    unit: medium.unit,
    nodes: [...outNodes.values()],
    groups: outGroups,
    edges,
    notes: [],
    texts: [],
    decors,
    timeAxis,
    content: { x: 0, y: 0, w: maxRight, h: totalH },
  };
  if (edgeLabels.size) placeEdgeLabels(scene, theme, edgeLabels);
  // A dotted connector runs from the axis down to each card, starting below any other
  // card or link label it would otherwise cross.
  const placedCards = [...outNodes.values()];
  const labelRects = scene.edges.map((e) => e.labelBox?.rect).filter(Boolean);
  for (const { id, ax } of connectors) {
    const card = outNodes.get(id);
    const top = [...placedCards.filter((o) => o !== card), ...labelRects]
      .filter((o) => o.y + o.h <= card.y + 0.01 && ax >= o.x - 2 * theme.k && ax <= o.x + o.w + 2 * theme.k)
      .reduce((y, o) => Math.max(y, o.y + o.h + 3 * theme.k), axisY);
    if (top < card.y) scene.decors.push({ kind: 'line', a: [ax, top], b: [ax, card.y], width: Math.max(0.6, theme.minStroke), dash: [2 * theme.k, 3 * theme.k] });
  }
  return scene;
}

const STATUS_WORDS = { error: ['出错', 'error'], timeout: ['超时', 'timeout'], retry: ['重试', 'retry'], cancelled: ['已取消', 'cancelled'] };

// ==================== WATERFALL (TRACE FLAME / SPAN TIMING) ====================

export function normalizeWaterfallFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);
  const unit = raw.unit ?? raw.meta?.unit ?? 'ms';

  const spans = [];
  const spanById = new Map();
  for (const [i, s] of (Array.isArray(raw.spans) ? raw.spans : []).entries()) {
    const sid = s?.id ?? `span_${i + 1}`;
    const subject = `span:${sid}`;
    if (!s || typeof s !== 'object' || !ID_RE.test(sid)) {
      out.push(structDiag('struct/node-id', 'error', subject, 'Each waterfall span needs a valid "id".'));
      continue;
    }
    if (spanById.has(sid)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate span "${sid}".`)); continue; }
    const start = Number(s.start ?? 0);
    const duration = s.duration !== undefined ? Number(s.duration) : Math.max(0, Number(s.end ?? start) - start);
    const end = s.end !== undefined ? Number(s.end) : start + duration;
    if (!Number.isFinite(start) || !Number.isFinite(duration) || duration < 0 || start < 0) {
      out.push(structDiag('waterfall/invalid-timing', 'error', subject, `Span "${sid}" requires non-negative numeric start and duration.`));
      continue;
    }
    const name = typeof (s.name ?? s.label) === 'string' && (s.name ?? s.label).trim() ? (s.name ?? s.label).trim() : sid;
    const service = typeof s.service === 'string' && s.service.trim() ? s.service.trim() : null;
    const status = ['error', 'timeout', 'retry', 'cancelled'].includes(String(s.status ?? '').toLowerCase()) ? String(s.status).toLowerCase() : (s.error === true ? 'error' : null);
    const error = status === 'error' || status === 'timeout';

    const item = {
      id: sid,
      index: spans.length,
      name,
      label: name,
      rawLabel: name,
      service,
      start,
      duration,
      end,
      unit,
      parent: typeof s.parent === 'string' ? s.parent : null,
      error,
      status,
      critical: s.critical === true,
      focal: s.focal === true,
      detail: typeof (s.detail ?? s.note) === 'string' ? (s.detail ?? s.note).trim() : null,
      sources: normalizeSourcesList(s.sources, subject, out),
    };
    spans.push(item);
    spanById.set(sid, item);
  }
  if (!spans.length) out.push(structDiag('struct/no-nodes', 'error', 'fig.spans', 'A waterfall diagram needs at least one span in "spans".'));

  for (const s of spans) {
    if (s.parent && !spanById.has(s.parent)) {
      out.push(structDiag('waterfall/unknown-parent', 'error', `span:${s.id}`, `Span "${s.id}" references unknown parent "${s.parent}".`));
      s.parent = null;
    }
  }

  // Critical path: the chain of spans that sets the end-to-end time. Walking
  // back from the last child to finish, each span before it that ended by the
  // time it started is on the path too. Only the spans that carry a large share
  // of the total (and are not just wrappers around everything) get the ★, so
  // the mark points at where the time went instead of at most of the trace.
  if (spans.length && !spans.some((s) => s.critical)) {
    const kidsOf = new Map(spans.map((s) => [s.id, []]));
    for (const s of spans) if (s.parent) kidsOf.get(s.parent)?.push(s);
    const onPath = new Set();
    const walk = (span) => {
      onPath.add(span.id);
      const ks = kidsOf.get(span.id) || [];
      let cur = [...ks].sort((a, b) => b.end - a.end || b.duration - a.duration)[0];
      while (cur) {
        walk(cur);
        const c = cur;
        cur = ks.filter((x) => x.id !== c.id && !onPath.has(x.id) && x.end <= c.start + 1e-6).sort((a, b) => b.end - a.end || b.duration - a.duration)[0] ?? null;
      }
    };
    const roots = spans.filter((s) => !s.parent).sort((a, b) => b.end - a.end);
    if (roots[0]) {
      walk(roots[0]);
      const total = Math.max(1e-9, roots[0].end - Math.min(...spans.map((s) => s.start)));
      for (const s of spans) {
        s.onPath = onPath.has(s.id);
        if (s.onPath && s.duration >= 0.2 * total && s.duration < 0.95 * total) s.critical = true;
      }
    }
  }
  // Self time: a span's duration less the time its children cover.
  for (const s of spans) {
    const ivs = spans.filter((c) => c.parent === s.id).map((c) => [Math.max(c.start, s.start), Math.min(c.end, s.end)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
    let covered = 0, cs = null, ce = null;
    for (const [a, b] of ivs) { if (ce == null || a > ce) { if (ce != null) covered += ce - cs; cs = a; ce = b; } else ce = Math.max(ce, b); }
    if (ce != null) covered += ce - cs;
    s.self = Math.max(0, s.duration - covered);
  }

  const validIds = new Set(spanById.keys());
  return {
    fig: {
      schema: 2,
      kind: 'waterfall',
      pattern: 'waterfall',
      flow: 'right',
      flowGiven: true,
      unitName: unit,
      title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
      subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views ?? raw.meta?.views, validIds, out),
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      spans,
      nodes: spans,
      edges: [],
      groups: [],
      mainPath: [],
      notes: [],
      hints: { break: [], side: {}, align: [] },
      nodeById: spanById,
      groupById: new Map(),
    },
    diagnostics: out,
  };
}

export function compileWaterfallScene(fig, theme, medium, room = { w: Infinity, h: Infinity }, variant = {}) {
  const m = theme.m;
  // DFS tree order with depth
  const kids = new Map(fig.spans.map((s) => [s.id, []]));
  for (const s of fig.spans) if (s.parent) kids.get(s.parent)?.push(s);
  for (const list of kids.values()) list.sort((a, b) => a.start - b.start || a.index - b.index);

  const ordered = [];
  const depthOf = new Map();
  const visit = (s, d) => {
    depthOf.set(s.id, d);
    ordered.push(s);
    for (const ch of kids.get(s.id) || []) visit(ch, d + 1);
  };
  for (const s of fig.spans.filter((x) => !x.parent)) visit(s, 0);
  for (const s of fig.spans) if (!depthOf.has(s.id)) visit(s, 0);

  // Assign consistent semantic role colors per service
  const rolePalette = ['module', 'store', 'data', 'actor', 'artifact', 'decision'];
  // Styles that colour by meaning have more hues to give: one per service
  // where they last, never the red kept for errors.
  const classPalette = theme.colors.classes ? ['service', 'data', 'storage', 'messaging', 'client', 'ai', 'infra', 'ops'].filter((c) => theme.colors.classes[c]) : [];
  const serviceMap = new Map();
  const serviceClass = new Map();
  for (const s of ordered) {
    const key = s.service || s.id;
    if (!serviceMap.has(key)) {
      if (classPalette.length) serviceClass.set(key, classPalette[serviceMap.size % classPalette.length]);
      serviceMap.set(key, rolePalette[serviceMap.size % rolePalette.length]);
    }
  }

  const lang = figLang(fig);
  const indentPx = 14 * theme.k;
  let rowH = Math.max(28 * theme.k, theme.type.label.size * 2.15);

  // Measure left label column
  const rowItems = ordered.map((s) => {
    const depth = depthOf.get(s.id) ?? 0;
    const nb = block(theme, 'note', s.name, { maxLines: 1, maxWidth: m.node.maxTextW * 2.0 });
    const sb = s.service ? block(theme, 'edge', s.service, { maxLines: 1, maxWidth: m.node.maxTextW }) : null;
    // Status in words as well as colour: it survives greyscale and colour blindness.
    const statusWord = s.status ? (STATUS_WORDS[s.status] ?? [s.status, s.status])[lang === 'zh' ? 0 : 1] : '';
    const db = block(theme, 'edge', `${round(s.duration, 1)}${s.unit}${s.critical ? ' ★' : ''}${statusWord ? ` · ${statusWord}` : ''}`, { maxLines: 1 });
    return { s, depth, nb, sb, db };
  });

  const sideColW = maxOf(rowItems, (it) =>
    10 * theme.k + it.depth * indentPx + it.nb.width + (it.sb ? 8 * theme.k + it.sb.width : 0) + 18 * theme.k,
  160 * theme.k);
  const stackColW = maxOf(rowItems, (it) =>
    10 * theme.k + it.depth * indentPx + Math.max(it.nb.width, it.sb?.width ?? 0) + 18 * theme.k,
  160 * theme.k);
  const maxDurW = maxOf(rowItems, (it) => it.db.width, 40 * theme.k) + 16 * theme.k;
  const totalEnd = Math.max(1, maxOf(ordered, (s) => s.end, 1));
  // The track is a scale: on a finite medium it takes the width that is left, but never
  // so little that the six tick labels collide.
  const tickText = (i, n) => `${round((i / n) * totalEnd, totalEnd < 10 ? 2 : 0)}${fig.unitName}`;
  const minTrackFor = (n) => Math.max(120 * theme.k, n * (maxOf(Array.from({ length: n + 1 }, (_, i) => i), (i) => block(theme, 'edge', tickText(i, n), { maxLines: 1 }).width, 0) + 8 * theme.k));
  // Too narrow for name and service side by side: put the service under the name.
  const stacked = sideColW + minTrackFor(5) + maxDurW > room.w && stackColW < sideColW;
  // Fewer tick intervals when even that leaves too little track.
  const nTicks = [5, 4, 2].find((n) => (stacked ? stackColW : sideColW) + minTrackFor(n) + maxDurW <= room.w) ?? 2;
  const minTrackW = minTrackFor(nTicks);
  const labelColW = stacked ? stackColW : sideColW;
  const nameGap = 3 * theme.k;
  if (stacked) rowH = Math.max(rowH, maxOf(rowItems, (it) => it.nb.height + (it.sb ? nameGap + it.sb.height : 0), 0) + 10 * theme.k);
  const barH = Math.round(Math.min(rowH, Math.max(28 * theme.k, theme.type.label.size * 2.15)) * 0.56);
  const roomTrackW = room.w - labelColW - maxDurW;
  let trackW = Math.max(minTrackW, Math.min(Math.max(380 * theme.k, ordered.length * 46 * theme.k), roomTrackW));
  // A screen candidate may run the scale across the window, so short spans read as bars.
  if (variant.fillW) trackW = Math.max(trackW, variant.fillW - labelColW - maxDurW);

  // Time axis ticks on a 1-2-5 step (0, 200, 400 ms), as close as their labels allow.
  const axisY = 24 * theme.k;
  const ticks = [];
  const niceLabel = (v, step) => `${round(v, step < 1 ? 2 : step < 10 ? 1 : 0)}${fig.unitName}`;
  const widest = block(theme, 'edge', niceLabel(totalEnd, 1), { maxLines: 1 }).width + 14 * theme.k;
  const steps = [];
  for (let e = Math.floor(Math.log10(totalEnd / 50)) - 1; steps.length < 40; e++) for (const f of [1, 2, 5]) steps.push(f * 10 ** e);
  const step = steps.find((st) => st > 0 && (st / totalEnd) * trackW >= widest && totalEnd / st <= 12) ?? totalEnd;
  for (let v = 0, i = 0; v <= totalEnd + step * 1e-6 && i < 40; v = round(step * ++i, 6)) {
    const tx = labelColW + (v / totalEnd) * trackW;
    const label = niceLabel(v, step);
    const lb = block(theme, 'edge', label, { maxLines: 1 });
    lb.x = tx - lb.width / 2;
    lb.top = axisY - lb.height - 6 * theme.k;
    lb.align = 'center';
    lb.lines.forEach((ln, li) => { ln.x = tx - ln.width / 2; ln.y = lb.top + baselineOf(lb, theme.type.edge.face, li); });
    ticks.push({ x: round(tx, 2), label, labelBlock: lb });
  }

  const spanBars = [];
  let yCursor = axisY + 8 * theme.k;
  const totalW = labelColW + trackW + maxDurW;

  rowItems.forEach((it, idx) => {
    const { s, depth, nb, sb, db } = it;
    const ry = yCursor;
    const lx = 10 * theme.k + depth * indentPx;
    const textTop = stacked && sb ? ry + (rowH - nb.height - nameGap - sb.height) / 2 : ry + (rowH - nb.height) / 2;
    nb.x = lx; nb.top = textTop; nb.align = 'left';
    nb.lines.forEach((ln, li) => { ln.x = lx; ln.y = textTop + baselineOf(nb, theme.type.note.face, li); });

    if (sb) {
      const sx = stacked ? lx : lx + nb.width + 7 * theme.k;
      const st = stacked ? textTop + nb.height + nameGap : ry + (rowH - sb.height) / 2;
      sb.x = sx; sb.top = st; sb.align = 'left';
      sb.lines.forEach((ln, li) => { ln.x = sx; ln.y = st + baselineOf(sb, theme.type.edge.face, li); });
    }

    const bx = labelColW + (s.start / totalEnd) * trackW;
    const bw = Math.max(4 * theme.k, (s.duration / totalEnd) * trackW);
    const by = ry + (rowH - barH) / 2;

    const dx = bx + bw + 6 * theme.k;
    const dt = ry + (rowH - db.height) / 2;
    db.x = dx; db.top = dt; db.align = 'left';
    db.lines.forEach((ln, li) => { ln.x = dx; ln.y = dt + baselineOf(db, theme.type.edge.face, li); });

    const treeGuide = depth > 0
      ? [['M', lx - indentPx * 0.65, ry], ['L', lx - indentPx * 0.65, ry + rowH / 2], ['L', lx - 3 * theme.k, ry + rowH / 2]]
      : null;

    spanBars.push({
      id: s.id,
      name: s.name,
      service: s.service,
      kind: serviceMap.get(s.service || s.id),
      ...(serviceClass.size ? { colorClass: serviceClass.get(s.service || s.id) } : {}),
      start: s.start,
      duration: s.duration,
      end: s.end,
      unit: s.unit,
      parent: s.parent,
      isParent: (kids.get(s.id) || []).length > 0,
      error: s.error,
      status: s.status ?? null,
      critical: s.critical,
      focal: s.focal === true,
      detail: s.detail,
      sources: s.sources,
      x: round(bx, 2),
      y: round(by, 2),
      w: round(bw, 2),
      h: barH,
      rowBg: idx % 2 === 1 ? { x: 0, y: ry, w: totalW, h: rowH } : null,
      treeGuide,
      nameBlock: nb,
      serviceBlock: sb,
      durBlock: db,
    });

    yCursor += rowH;
  });

  const timeAxis = {
    x: labelColW,
    y: axisY,
    w: trackW,
    h: 1,
    gridH: yCursor - axisY,
    mode: 'proportional',
    unit: fig.unitName,
    ticks,
  };

  // Where the time went, computed from the spans: the end-to-end total and the
  // spans on the critical path that spend the most time themselves.
  const t0 = minOf(fig.spans, (s) => s.start);
  const total = Math.max(0, totalEnd - t0);
  const path = fig.spans.filter((s) => s.onPath ?? s.critical);
  const top = path.filter((s) => total > 0 && s.self / total >= 0.05).sort((a, b) => b.self - a.self).slice(0, 3);
  const num = (v) => `${round(v, v < 10 ? 2 : 0)}`;
  const insights = total > 0 ? [{ label: lang === 'zh' ? '总耗时' : 'Total', value: `${num(total)} ${fig.unitName}` }] : [];
  if (top.length) insights.push({ label: lang === 'zh' ? '时间去向' : 'Where the time went', value: top.map((s) => `${s.name} ${num(s.self)} ${fig.unitName}（${Math.round((100 * s.self) / total)}%）`).join(lang === 'zh' ? '；' : '; ').replace(/（/g, lang === 'zh' ? '（' : ' (').replace(/）/g, lang === 'zh' ? '）' : ')') });

  return {
    insights,
    schema: 2,
    schemaVersion: 2,
    kind: 'waterfall',
    pattern: 'waterfall',
    flow: 'right',
    bands: 1,
    unit: medium.unit,
    nodes: [],
    groups: [],
    edges: [],
    notes: [],
    texts: [],
    timeAxis,
    spanBars,
    content: { x: 0, y: 0, w: totalW, h: yCursor + 4 * theme.k },
  };
}
