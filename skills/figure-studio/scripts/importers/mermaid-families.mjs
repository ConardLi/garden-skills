// Mermaid importers for the non-flowchart diagram kinds. Each one drafts a
// schema-2 structure file for the matching native family and lists, in
// `notes`, everything it guessed or dropped. Pure JS (Node + Browser).
//
//   sequenceDiagram -> kind "sequence"
//   erDiagram       -> kind "erd"
//   classDiagram    -> kind "class"
//   stateDiagram    -> kind "lifecycle"
//   gantt           -> kind "timeline"

const ID_OK = /^[A-Za-z_][\w.:/-]*$/;

export const cleanText = (s) => String(s ?? '')
  .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')
  .replace(/#(?:quot|amp|lt|gt|nbsp);/g, (m) => ({ '#quot;': '"', '#amp;': '&', '#lt;': '<', '#gt;': '>', '#nbsp;': ' ' }[m]))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/^["'`]|["'`]$/g, '').replace(/\s+/g, ' ').trim();

function idMaker() {
  const used = new Set(), map = new Map();
  return (raw) => {
    const key = String(raw);
    if (map.has(key)) return map.get(key);
    let id = ID_OK.test(key) ? key : key.replace(/[^\w.-]/g, '_').replace(/^(?![A-Za-z_])/, 'n');
    if (!id.replace(/_/g, '')) id = `n${map.size + 1}`;
    while (used.has(id)) id += '_';
    used.add(id);
    map.set(key, id);
    return id;
  };
}

function linesOf(src) {
  return src.replace(/\r/g, '').split('\n')
    .map((l) => l.replace(/%%.*$/, '').trim())
    .filter(Boolean);
}

// Front-matter (`---\ntitle: X\n---`) and the `title` directive both set the title.
function takeTitle(src, lines) {
  const fm = /^---\n([\s\S]*?)\n---/m.exec(src.replace(/\r/g, ''));
  const t = fm && /^\s*title:\s*(.+)$/m.exec(fm[1]);
  const inline = lines.find((l) => /^title\s+/.test(l));
  return cleanText(t?.[1] ?? inline?.replace(/^title\s+/, '') ?? '');
}

function stripFrontMatter(src) {
  return src.replace(/\r/g, '').replace(/^\s*---\n[\s\S]*?\n---\n?/, '');
}

export function mermaidKindOf(src) {
  const first = linesOf(stripFrontMatter(src)).find((l) => !/^(title|accTitle|accDescr)\b/.test(l)) ?? '';
  const word = first.split(/[\s:]/)[0];
  if (/^(graph|flowchart)$/i.test(word)) return 'flowchart';
  if (/^sequenceDiagram$/.test(word)) return 'sequence';
  if (/^erDiagram$/.test(word)) return 'erd';
  if (/^classDiagram(-v2)?$/.test(word)) return 'class';
  if (/^stateDiagram(-v2)?$/.test(word)) return 'state';
  if (/^gantt$/.test(word)) return 'gantt';
  return word || 'empty';
}

// ---------------------------------------------------------------- sequence
const SEQ_ARROW2 = /^(.+?)\s*(<<-->>|<<->>|-->>|->>|--x|-x|--\)|-\)|-->|->)\s*([+-]?)\s*(.+?)\s*:\s*(.*)$/;

export function importMermaidSequence(src) {
  const notes = [];
  const lines = linesOf(stripFrontMatter(src));
  const title = takeTitle(src, lines);
  const id = idMaker();
  const participants = [], byId = new Map();
  const ensure = (name, label = null, role = null) => {
    const pid = id(name.trim());
    if (!byId.has(pid)) { const p = { id: pid, label: cleanText(label ?? name) }; if (role) p.role = role; participants.push(p); byId.set(pid, p); }
    else if (label) byId.get(pid).label = cleanText(label);
    return pid;
  };
  const root = [];
  const stack = [{ events: root }];
  const cur = () => stack[stack.length - 1].events;
  let dropped = 0, boxes = 0;
  for (const line of lines.slice(1)) {
    if (/^(title|accTitle|accDescr)\b/.test(line)) continue;
    let m;
    if ((m = /^(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/.exec(line))) {
      ensure(m[2], m[3] ?? null, m[1] === 'actor' ? 'user' : null);
      continue;
    }
    if (/^(create|destroy)\s+/.test(line)) {
      const mm = /^(?:create|destroy)\s+(?:participant|actor)?\s*(.+?)(?:\s+as\s+(.+))?$/.exec(line);
      if (mm) ensure(mm[1], mm[2] ?? null);
      notes.push(`"${line}" was read as a plain participant: lifelines here run the full height.`);
      continue;
    }
    if (/^(autonumber|links?|properties|details)\b/.test(line)) { dropped++; continue; }
    if (/^box\b/.test(line)) { boxes++; stack.push({ box: true, events: cur() }); continue; }
    if (/^rect\b/.test(line)) { dropped++; stack.push({ rect: true, events: cur() }); continue; }
    if ((m = /^(activate|deactivate)\s+(.+)$/.exec(line))) {
      // Attach to the previous message that touches this participant.
      const pid = ensure(m[2]);
      const list = cur();
      const last = [...list].reverse().find((e) => e.from && (e.to === pid || e.from === pid));
      if (last) last[m[1]] = true;
      continue;
    }
    if ((m = /^note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(line))) {
      const over = m[2].split(',').map((s) => ensure(s));
      cur().push({ note: cleanText(m[3]), over });
      continue;
    }
    if ((m = /^(alt|opt|loop|par|critical|break)\b\s*(.*)$/.exec(line))) {
      const frag = { fragment: m[1], branches: [{ guard: cleanText(m[2]), events: [] }] };
      cur().push(frag);
      stack.push({ frag, events: frag.branches[0].events });
      continue;
    }
    if ((m = /^(else|and|option)\b\s*(.*)$/.exec(line))) {
      const top = stack[stack.length - 1];
      if (top.frag) {
        const br = { guard: cleanText(m[2]), events: [] };
        top.frag.branches.push(br);
        top.events = br.events;
      }
      continue;
    }
    if (line === 'end') { if (stack.length > 1) stack.pop(); continue; }
    if ((m = SEQ_ARROW2.exec(line))) {
      const [, a, arrow, act, b, text] = m;
      const from = ensure(a), to = ensure(b);
      const ev = { from, to, label: cleanText(text) };
      if (arrow.startsWith('--') && arrow !== '--x' && arrow !== '--)') ev.kind = 'return';
      else if (arrow.endsWith(')')) ev.kind = 'async';
      else if (arrow.endsWith('x')) { ev.kind = 'async'; notes.push(`${a.trim()} ${arrow} ${b.trim()} is a lost message in Mermaid; drawn as async.`); }
      if (arrow.startsWith('<<')) notes.push(`${a.trim()} ${arrow} ${b.trim()} is two-way; drawn one way, ${from} → ${to}.`);
      if (act === '+') ev.activate = true;
      if (act === '-') ev.deactivate = true;
      cur().push(ev);
      continue;
    }
    dropped++;
  }
  if (boxes) notes.push(`${boxes} participant box${boxes > 1 ? 'es were' : ' was'} dropped; participants keep their order.`);
  if (dropped) notes.push(`${dropped} line${dropped > 1 ? 's' : ''} (autonumber, rect, links …) dropped.`);
  const fig = { schema: 2, kind: 'sequence', title, participants, messages: root };
  notes.push('Check each participant\'s "role" (user, frontend, backend, store, external) and shorten long message labels.');
  return { fig, notes };
}

// ---------------------------------------------------------------- erDiagram
// Left/right crow's-foot tokens -> 'one' | 'zero-or-one' | 'many' | 'zero-or-many'
const ER_LEFT = { '||': 'one', '|o': 'zero-or-one', 'o|': 'zero-or-one', '}|': 'many', '}o': 'zero-or-many' };
const ER_RIGHT = { '||': 'one', 'o|': 'zero-or-one', '|o': 'zero-or-one', '|{': 'many', 'o{': 'zero-or-many' };

function erCardinality(l, r) {
  const many = (x) => x === 'many' || x === 'zero-or-many';
  if (!many(l) && !many(r)) return r === 'zero-or-one' ? '0..1' : '1..1';
  if (!many(l)) return r === 'zero-or-many' ? '0..*' : '1..*';
  if (!many(r)) return '*..1';
  return '*..*';
}

export function importMermaidEr(src) {
  const notes = [];
  const lines = linesOf(stripFrontMatter(src));
  const title = takeTitle(src, lines);
  const id = idMaker();
  const tables = [], byId = new Map(), relations = [];
  const ensure = (name) => {
    const raw = name.trim().replace(/^"|"$/g, '');
    const alias = /^(.+?)\s*\[\s*"?(.+?)"?\s*\]$/.exec(raw);
    const tid = id(alias ? alias[1] : raw);
    if (!byId.has(tid)) { const t = { id: tid, label: cleanText(alias ? alias[2] : raw), columns: [] }; tables.push(t); byId.set(tid, t); }
    return tid;
  };
  let open = null, softLinks = 0;
  for (const line of lines.slice(1)) {
    if (/^(title|accTitle|accDescr|direction|style|classDef|class)\b/.test(line)) continue;
    if (open) {
      if (line === '}') { open = null; continue; }
      const m = /^(\S+)\s+(\S+)((?:\s+(?:PK|FK|UK)\s*,?)*)\s*(?:"(.*)")?$/.exec(line);
      if (!m) { notes.push(`Attribute line "${line}" in ${open.id} could not be read.`); continue; }
      const col = { name: m[2], type: m[1].replace(/\(.*\)$/, (x) => x) };
      const keys = (m[3] ?? '').toUpperCase().match(/PK|FK|UK/g) ?? [];
      if (keys.includes('PK')) col.pk = true;
      if (keys.includes('UK')) col.unique = true;
      if (keys.includes('FK')) col.keys = ['fk'];
      if (m[4]) col.note = cleanText(m[4]);
      open.columns.push(col);
      continue;
    }
    let m;
    if ((m = /^(.+?)\s*\{$/.exec(line))) { open = byId.get(ensure(m[1])); continue; }
    if ((m = /^(.+?)\s+(\|\||\|o|o\||\}\||\}o)(--|\.\.)(\|\||o\||\|o|\|\{|o\{)\s+(.+?)\s*:\s*(.*)$/.exec(line))) {
      const from = ensure(m[1]), to = ensure(m[5]);
      const l = ER_LEFT[m[2]], r = ER_RIGHT[m[4]];
      const rel = { from, to, cardinality: erCardinality(l, r) };
      const label = cleanText(m[6]);
      if (label) rel.label = label;
      if (m[3] === '..') softLinks++;
      if (l === 'zero-or-one') notes.push(`${from} side of ${from}–${to} is optional in the source; drawn as exactly one.`);
      relations.push(rel);
      continue;
    }
    if ((m = /^([\w-]+)$/.exec(line))) { ensure(m[1]); continue; }
    notes.push(`Line "${line}" could not be read.`);
  }
  if (softLinks) notes.push(`${softLinks} non-identifying relation${softLinks > 1 ? 's' : ''} (..) drawn like identifying ones.`);
  const fig = { schema: 2, kind: 'erd', title, tables, relations };
  const noCols = tables.filter((t) => !t.columns.length).map((t) => t.id);
  if (noCols.length) notes.push(`No columns given for: ${noCols.join(', ')}. Add the keys at least, or the tables read as empty boxes.`);
  notes.push('Add "domain" to tables that belong together; it draws them in one group.');
  return { fig, notes };
}

// ---------------------------------------------------------------- classDiagram
// Order matters: longer tokens first.
const CLASS_REL = [
  ['<|--', 'inheritance', true], ['--|>', 'inheritance', false],
  ['<|..', 'realization', true], ['..|>', 'realization', false],
  ['*--', 'composition', false], ['--*', 'composition', true],
  ['o--', 'aggregation', false], ['--o', 'aggregation', true],
  ['<--', 'association', true], ['-->', 'association', false],
  ['<..', 'dependency', true], ['..>', 'dependency', false],
  ['..', 'dependency', false], ['--', 'association', false],
];

function classMember(text) {
  let t = text.trim().replace(/[$*]$/, '');
  const method = /\(.*\)/.test(t);
  let visibility = null;
  if (/^[+\-#~]/.test(t)) { visibility = t[0]; t = t.slice(1).trim(); }
  if (method) {
    const m = /^(.*?)\((.*)\)\s*(.*)$/.exec(t);
    const out = { name: m[1].trim(), params: m[2].trim() };
    if (m[3]) out.returns = m[3].trim().replace(/~(\w+)~/g, '<$1>');
    if (visibility) out.visibility = visibility;
    return { method: out };
  }
  // "Type name" or "name: Type"
  let name = t, type = null, mm;
  if ((mm = /^(\S+)\s*:\s*(.+)$/.exec(t))) { name = mm[1]; type = mm[2]; }
  else if ((mm = /^(\S+)\s+(\S+)$/.exec(t))) { type = mm[1]; name = mm[2]; }
  const out = { name };
  if (type) out.type = type.replace(/~(\w+)~/g, '<$1>');
  if (visibility) out.visibility = visibility;
  return { attribute: out };
}

export function importMermaidClass(src) {
  const notes = [];
  const lines = linesOf(stripFrontMatter(src));
  const title = takeTitle(src, lines);
  const id = idMaker();
  const types = [], byId = new Map(), relationships = [];
  const ensure = (name) => {
    const raw = name.trim().replace(/^`|`$/g, '');
    const generic = /^(\w+)~(.+)~$/.exec(raw);
    const tid = id(generic ? generic[1] : raw);
    if (!byId.has(tid)) { const t = { id: tid, label: generic ? `${generic[1]}<${generic[2]}>` : raw, attributes: [], methods: [] }; types.push(t); byId.set(tid, t); }
    return byId.get(tid);
  };
  const addMember = (t, text) => {
    const s = text.trim();
    if (!s) return;
    const st = /^<<\s*(\w+)\s*>>$/.exec(s);
    if (st) { t.stereotype = st[1].toLowerCase(); return; }
    const m = classMember(s);
    if (m.method) t.methods.push(m.method); else t.attributes.push(m.attribute);
  };
  let open = null, dropped = 0, namespaces = 0;
  const relRe = new RegExp(`^(\\S+?)\\s*(?:"[^"]*"\\s*)?(${CLASS_REL.map(([tok]) => tok.replace(/[|*.]/g, '\\$&')).join('|')})\\s*(?:"[^"]*"\\s*)?(\\S+?)\\s*(?::\\s*(.*))?$`);
  for (const line of lines.slice(1)) {
    if (/^(title|accTitle|accDescr|direction)\b/.test(line)) continue;
    if (/^(style|classDef|cssClass|click|callback|link|note)\b/.test(line)) { dropped++; continue; }
    if (open) {
      if (line === '}') { open = null; continue; }
      addMember(open, line);
      continue;
    }
    let m;
    if ((m = /^namespace\s+\S+\s*\{$/.exec(line))) { namespaces++; continue; }
    if (line === '}') continue;
    if ((m = /^class\s+(\S+?)(?:\s*\[\s*"(.+?)"\s*\])?\s*(\{)?\s*(?::::\w+)?$/.exec(line))) {
      const t = ensure(m[1]);
      if (m[2]) t.label = cleanText(m[2]);
      if (m[3]) open = t;
      continue;
    }
    if ((m = /^<<\s*(\w+)\s*>>\s+(\S+)$/.exec(line))) { ensure(m[2]).stereotype = m[1].toLowerCase(); continue; }
    if ((m = relRe.exec(line))) {
      const tok = CLASS_REL.find(([t]) => t === m[2]);
      const a = ensure(m[1]).id, b = ensure(m[3]).id;
      const [, kind, reversed] = tok;
      // Our convention: inheritance/realization/association/dependency point from -> to (arrowhead at "to");
      // composition/aggregation put the diamond at "from" (the whole).
      const r = { from: reversed ? b : a, to: reversed ? a : b, kind };
      const label = cleanText(m[4] ?? '');
      if (label) r.label = label;
      relationships.push(r);
      continue;
    }
    if ((m = /^(\S+?)\s*:\s*(.+)$/.exec(line))) { addMember(ensure(m[1]), m[2]); continue; }
    dropped++;
  }
  for (const t of types) {
    if (!t.attributes.length) delete t.attributes;
    if (!t.methods.length) delete t.methods;
  }
  if (namespaces) notes.push(`${namespaces} namespace block${namespaces > 1 ? 's were' : ' was'} flattened; set "package" on types to keep that grouping.`);
  if (dropped) notes.push(`${dropped} line${dropped > 1 ? 's' : ''} (notes, styles, click handlers …) dropped.`);
  notes.push('Multiplicity labels ("1", "*") on relations were dropped; put them in the relation "label" if they matter.');
  return { fig: { schema: 2, kind: 'class', title, types, relationships }, notes };
}

// ---------------------------------------------------------------- stateDiagram
export function importMermaidState(src) {
  const notes = [];
  const lines = linesOf(stripFrontMatter(src));
  const title = takeTitle(src, lines);
  const id = idMaker();
  const states = [], byId = new Map(), transitions = [];
  const ensure = (name, type = null) => {
    const sid = id(name.trim());
    if (!byId.has(sid)) { const s = { id: sid, label: name.trim() }; if (type) s.type = type; states.push(s); byId.set(sid, s); }
    else if (type && !byId.get(sid).type) byId.get(sid).type = type;
    return sid;
  };
  // [*] means start when it is a source and end when it is a target; each scope gets its own pair.
  const scope = [];
  const terminal = (asTarget) => {
    const prefix = scope.length ? `${scope[scope.length - 1]}_` : '';
    const sid = ensure(`${prefix}${asTarget ? 'end' : 'start'}`, asTarget ? 'terminal' : 'start');
    const s = byId.get(sid);
    if (s.label === `${prefix}${asTarget ? 'end' : 'start'}`) s.label = asTarget ? 'End' : 'Start';
    return sid;
  };
  let dropped = 0, composites = 0, concurrency = 0;
  for (const line of lines.slice(1)) {
    if (/^(title|accTitle|accDescr|direction|hide)\b/.test(line)) continue;
    if (/^(classDef|class|style)\b/.test(line) || /:::/.test(line)) { dropped++; continue; }
    let m;
    if ((m = /^state\s+"(.+?)"\s+as\s+(\S+?)(\s*\{)?$/.exec(line))) {
      const sid = ensure(m[2]);
      byId.get(sid).label = cleanText(m[1]);
      if (m[3]) { composites++; scope.push(sid); }
      continue;
    }
    if ((m = /^state\s+(\S+?)\s+<<\s*(choice|fork|join)\s*>>$/.exec(line))) {
      ensure(m[1], m[2] === 'choice' ? 'decision' : 'active');
      if (m[2] !== 'choice') notes.push(`${m[1]} is a ${m[2]} bar in Mermaid; drawn as a plain state.`);
      continue;
    }
    if ((m = /^state\s+(\S+?)\s*\{$/.exec(line))) { composites++; scope.push(ensure(m[1])); continue; }
    if (line === '}') { scope.pop(); continue; }
    if (line === '--') { concurrency++; continue; }
    if ((m = /^note\s+(?:left|right)\s+of\s+(\S+)\s*:\s*(.+)$/.exec(line))) {
      const s = byId.get(id(m[1])) ?? byId.get(ensure(m[1]));
      s.note = cleanText(m[2]);
      continue;
    }
    if (/^note\b/.test(line) || /^end note$/.test(line)) { dropped++; continue; }
    if ((m = /^(\S+)\s*-->\s*(\S+?)\s*(?::\s*(.*))?$/.exec(line))) {
      const from = m[1] === '[*]' ? terminal(false) : ensure(m[1]);
      const to = m[2] === '[*]' ? terminal(true) : ensure(m[2]);
      const t = { from, to };
      const label = cleanText(m[3] ?? '');
      if (label) t.label = label;
      transitions.push(t);
      continue;
    }
    if ((m = /^(\S+?)\s*:\s*(.+)$/.exec(line))) { byId.get(ensure(m[1])).label = cleanText(m[2]); continue; }
    if ((m = /^(\w+)$/.exec(line))) { ensure(m[1]); continue; }
    dropped++;
  }
  // A state with no outgoing transition that is not a declared end reads as a terminal.
  for (const s of states) if (!s.type) s.type = 'active';
  if (composites) notes.push(`${composites} composite state${composites > 1 ? 's were' : ' was'} flattened: inner states sit beside the outer ones. Split the figure if the nesting matters.`);
  if (concurrency) notes.push('Concurrent regions (--) were merged into one region.');
  if (dropped) notes.push(`${dropped} line${dropped > 1 ? 's' : ''} (styles, multi-line notes …) dropped.`);
  notes.push('Mark failure states with "type": "failure" and the happy end with "success"; that is what colours them.');
  return { fig: { schema: 2, kind: 'lifecycle', title, states, transitions }, notes };
}

// ---------------------------------------------------------------- gantt
const DUR = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w|M|y)$/;
const DUR_MS = { ms: 1, s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7, w: 6.048e8, M: 2.592e9, y: 3.1536e10 };

export function importMermaidGantt(src) {
  const notes = [];
  const lines = linesOf(stripFrontMatter(src));
  const title = takeTitle(src, lines);
  const id = idMaker();
  const lanes = [], events = [], endById = new Map();
  let lane = null, prevEnd = null, excludes = false, unresolved = 0;
  const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
  for (const line of lines.slice(1)) {
    if (/^(title|accTitle|accDescr)\b/.test(line)) continue;
    if (/^excludes\b/.test(line)) { excludes = true; continue; }
    if (/^(dateFormat|axisFormat|tickInterval|weekday|todayMarker|includes|inclusiveEndDates|topAxis|displayMode|click)\b/.test(line)) continue;
    let m;
    if ((m = /^section\s+(.+)$/.exec(line))) {
      lane = { id: id(`lane_${m[1]}`), label: cleanText(m[1]) };
      lanes.push(lane);
      continue;
    }
    if (!(m = /^(.+?)\s*:\s*(.+)$/.exec(line))) continue;
    const label = cleanText(m[1]);
    const parts = m[2].split(',').map((s) => s.trim()).filter(Boolean);
    const tags = [];
    while (parts.length && /^(done|active|crit|milestone)$/.test(parts[0])) tags.push(parts.shift());
    let taskId = null;
    if (parts.length >= 2 && !/^after\s/.test(parts[0]) && !Number.isFinite(Date.parse(parts[0])) && !DUR.test(parts[0])) taskId = parts.shift();
    let start = null, end = null, durMs = null;
    const [a, b] = parts.length === 1 ? [null, parts[0]] : parts;
    if (a) {
      const after = /^after\s+(.+)$/.exec(a);
      if (after) {
        const ends = after[1].split(/\s+/).map((x) => endById.get(x)).filter((x) => x != null);
        start = ends.length ? Math.max(...ends) : null;
      } else if (Number.isFinite(Date.parse(a))) start = Date.parse(a);
    } else start = prevEnd;
    if (b) {
      const d = DUR.exec(b);
      if (d) durMs = Number(d[1]) * DUR_MS[d[2]];
      else if (/^until\s+(.+)$/.test(b)) { /* resolved below */ }
      else if (Number.isFinite(Date.parse(b))) end = Date.parse(b);
    }
    if (start != null && durMs != null) end = start + durMs;
    if (start == null) unresolved++;
    const eid = id(taskId ?? `task_${events.length + 1}`);
    if (end != null) endById.set(taskId ?? eid, end);
    prevEnd = end ?? start ?? prevEnd;
    const ev = { id: eid, at: start != null ? toIso(start) : `Step ${events.length + 1}`, title: label };
    if (lane) ev.lane = lane.id;
    ev.kind = tags.includes('milestone') ? 'milestone' : tags.includes('crit') ? 'alert' : tags.includes('done') ? 'resolved' : 'change';
    const span = start != null && end != null ? Math.round((end - start) / DUR_MS.d) : null;
    if (span != null && !tags.includes('milestone')) ev.detail = `${span} day${span === 1 ? '' : 's'} → ${toIso(end)}`;
    events.push(ev);
  }
  if (excludes) notes.push('"excludes" (weekends, holidays) was not applied: durations are calendar days.');
  if (unresolved) notes.push(`${unresolved} task${unresolved > 1 ? 's have' : ' has'} no start date that could be worked out; they are listed by step instead.`);
  notes.push('Each task is drawn as an event at its start date with its length in the detail. If bars matter more than dates, a waterfall (spans with start/duration) fits better.');
  const fig = { schema: 2, kind: 'timeline', title, events };
  if (lanes.length) fig.lanes = lanes;
  return { fig, notes };
}

export const MERMAID_FAMILY_IMPORTERS = {
  sequence: importMermaidSequence,
  erd: importMermaidEr,
  class: importMermaidClass,
  state: importMermaidState,
  gantt: importMermaidGantt,
};
