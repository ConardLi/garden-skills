// Diagram Family Plugins: `erd` (Physical database schema with domain bands &
// Crow's Foot cardinality) AND `class` (UML class/interface 3-compartment boxes
// with 6 standard UML relationship markers).
// Pure JS (Node + Browser).
import {
  ID_RE, structDiag, scanForbiddenCoordinates,
  normalizeSourcesList, normalizeRepositoryField, normalizeViews,
} from '../core/schema.mjs';
import { maxOf, sum, snap } from '../lib/util.mjs';
import { measureCompartmentNode, finishNode, edgeLabelBlock, groupTitleBlock } from '../lib/measure.mjs';
import { baselineOf } from '../lib/text.mjs';
import { removeCyclesGreedy, assignRanks, minimizeCrossingsBarycenter } from '../layout/sugiyama.mjs';
import { expandHighDegreeNodes } from '../layout/ports.mjs';

const CARDINALITY_MARKERS = {
  '1..1': ['one', 'one'],
  '1:1': ['one', 'one'],
  '1..*': ['one', 'one-or-many'],
  '1:n': ['one', 'one-or-many'],
  '1:N': ['one', 'one-or-many'],
  '1..n': ['one', 'one-or-many'],
  '0..*': ['one', 'zero-or-many'],
  '1..0..*': ['one', 'zero-or-many'],
  '0..1': ['one', 'zero-or-one'],
  '*..1': ['one-or-many', 'one'],
  'n:1': ['one-or-many', 'one'],
  '*..*': ['one-or-many', 'one-or-many'],
  'm:n': ['one-or-many', 'one-or-many'],
};

export function normalizeErdFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);

  const rawTables = raw.tables ?? raw.entities ?? [];
  if (!Array.isArray(rawTables) || !rawTables.length) {
    out.push(structDiag('struct/no-nodes', 'error', 'fig.tables', 'An ERD diagram needs at least one table in "tables".'));
  }

  const tables = [];
  const nodeById = new Map();
  const inferredRelations = [];
  // One group id per distinct domain name. ASCII names keep a readable slug; names
  // the slug would erase or merge (e.g. Chinese) get a numbered id instead.
  const domainIds = new Map();
  const usedDomainIds = new Set();
  const domainGroupId = (name) => {
    if (domainIds.has(name)) return domainIds.get(name);
    const slug = name.replace(/\W+/g, '_');
    let id = /[A-Za-z0-9]/.test(slug) ? `domain_${slug}` : `domain_${domainIds.size + 1}`;
    while (usedDomainIds.has(id)) id = `domain_${domainIds.size + 1}_${usedDomainIds.size}`;
    domainIds.set(name, id);
    usedDomainIds.add(id);
    return id;
  };

  for (const [i, t] of (Array.isArray(rawTables) ? rawTables : []).entries()) {
    const tid = t?.id ?? t?.name;
    const subject = `table:${tid ?? `#${i}`}`;
    if (!tid || !ID_RE.test(tid)) {
      out.push(structDiag('struct/node-id', 'error', subject, 'Each table needs a valid "id".'));
      continue;
    }
    if (nodeById.has(tid)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate table "${tid}".`)); continue; }
    const colsRaw = Array.isArray(t.columns) ? t.columns : Array.isArray(t.attributes) ? t.attributes : [];
    const columns = [];
    for (const [ci, c] of colsRaw.entries()) {
      if (!c || typeof c.name !== 'string' || !c.name.trim()) {
        out.push(structDiag('erd/column-name', 'error', `${subject}.columns[${ci}]`, 'Every column requires a "name".'));
        continue;
      }
      const rawKeys = Array.isArray(c.keys) ? c.keys : c.key ? (Array.isArray(c.key) ? c.key : [c.key]) : [];
      const keys = rawKeys.map((k) => String(k).toLowerCase());
      // Boolean shorthands authors commonly write: { pk: true }, { unique: true }, and a ref implies FK.
      if (c.pk === true && !keys.includes('pk')) keys.push('pk');
      if ((c.unique === true || c.uk === true) && !keys.includes('uk')) keys.push('uk');
      const ref = c.ref ?? c.references ?? null;
      if (ref && typeof ref === 'string' && !keys.includes('fk')) keys.push('fk');
      if (ref && typeof ref === 'string') {
        const targetTable = ref.split('.')[0];
        if (targetTable && targetTable !== tid) {
          inferredRelations.push({
            from: targetTable,
            to: tid,
            cardinality: keys.includes('uk') || keys.includes('pk') && colsRaw.filter((x) => x && (x.pk === true || (x.keys ?? [x.key]).includes('pk'))).length === 1 ? '1..1' : '1..*',
            label: null,
            fromCol: ref.split('.')[1] || 'id',
            toCol: c.name.trim(),
          });
        }
      }
      columns.push({
        name: c.name.trim(),
        type: typeof c.type === 'string' && c.type.trim() ? c.type.trim() : 'varchar',
        keys,
        nullable: c.nullable === true,
        ref: typeof ref === 'string' ? ref : null,
        note: typeof (c.note ?? c.comment) === 'string' ? (c.note ?? c.comment).trim() : null,
      });
    }

    const domain = typeof (t.domain ?? t.tag) === 'string' && (t.domain ?? t.tag).trim() ? (t.domain ?? t.tag).trim() : null;
    const label = typeof t.label === 'string' && t.label.trim() ? t.label.trim() : tid;
    const note = typeof t.note === 'string' && t.note.trim() ? t.note.trim() : null;
    const hasPk = columns.some((c) => c.keys.includes('pk'));
    const tbl = {
      id: tid,
      index: tables.length,
      schema: 2,
      kind: hasPk ? 'store' : 'module',
      role: 'table',
      domain,
      label,
      rawLabel: label,
      note,
      rawNote: note,
      columns,
      focal: t.focal === true,
      sources: normalizeSourcesList(t.sources, subject, out),
      parent: domain ? domainGroupId(domain) : null,
    };
    tables.push(tbl);
    nodeById.set(tid, tbl);
  }

  // Domain groups
  const domainMap = new Map();
  for (const t of tables) {
    if (!t.domain) continue;
    const gid = t.parent;
    if (!domainMap.has(gid)) {
      domainMap.set(gid, { id: gid, index: domainMap.size, label: t.domain, boundaryType: 'domain', collapsible: true, members: [], parent: null });
    }
    domainMap.get(gid).members.push(t.id);
  }
  const groups = [...domainMap.values()];
  const groupById = new Map(groups.map((g) => [g.id, g]));

  // Relations (explicit override inferred)
  const rawRels = Array.isArray(raw.relations ?? raw.relationships) ? (raw.relations ?? raw.relationships) : [];
  const edges = [];
  const seenPair = new Set();
  const addRel = (r, idx, explicit) => {
    const from = String(r.from ?? ''), to = String(r.to ?? '');
    if (!nodeById.has(from) || !nodeById.has(to)) {
      if (explicit) out.push(structDiag('struct/dangling-edge', 'error', `relation:${from}->${to}`, `ERD relation references unknown table.`));
      return;
    }
    const pk = `${from}->${to}:${r.label ?? ''}`;
    if (seenPair.has(`${from}->${to}`) && !explicit) return;
    seenPair.add(`${from}->${to}`);
    seenPair.add(`${to}->${from}`);
    const card = String(r.cardinality ?? '1..*');
    const [startMarker, endMarker] = CARDINALITY_MARKERS[card] ?? ['one', 'one-or-many'];
    const optional = card.startsWith('0') || card.includes('0..');
    const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim() : null;
    edges.push({
      id: r.id ?? `${from}--${to}-${idx}`,
      index: edges.length,
      from,
      to,
      kind: optional ? 'async' : 'flow',
      cardinality: card,
      startMarker,
      endMarker,
      dashOverride: optional ? [5, 3.5] : null,
      label,
      rawLabel: label,
      // The rows the relation joins: the key it references and the foreign key.
      fromRow: typeof (r.fromCol ?? r.fromColumn) === 'string' ? (r.fromCol ?? r.fromColumn) : null,
      toRow: typeof (r.toCol ?? r.toColumn ?? r.fk) === 'string' ? (r.toCol ?? r.toColumn ?? r.fk) : null,
    });
  };
  rawRels.forEach((r, i) => addRel(r, i, true));
  inferredRelations.forEach((r, i) => addRel(r, rawRels.length + i, false));

  const validIds = new Set([...nodeById.keys(), ...groupById.keys()]);
  return {
    fig: {
      schema: 2,
      kind: 'erd',
      pattern: 'erd',
      flow: 'right',
      flowGiven: true,
      showComments: raw.comments === true ? true : raw.comments === false ? false : null,
      title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
      subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views ?? raw.meta?.views, validIds, out),
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      tables,
      nodes: tables,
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

export function layoutErdFamily(fig, theme, variant = {}) {
  const m = theme.m;
  const measured = new Map();
  for (const t of fig.tables) {
    const rows = t.columns.map((c) => ({
      id: c.name,
      keyBadge: c.keys.length ? c.keys.map((k) => k.toUpperCase()).join(',') : null,
      left: c.name + (c.nullable ? '?' : ''),
      right: c.type,
      note: c.note,
    }));
    const mn = measureCompartmentNode({
      id: t.id,
      kind: t.kind,
      role: 'table',
      focal: t.focal,
      sources: t.sources,
      stereotype: t.domain ? `«${t.domain}»` : null,
      label: t.label,
      note: t.note,
      sections: [{ id: 'columns', rows }],
      // Column comments: on by default on screen, `comments: true|false` decides.
      showNotes: fig.showComments ?? !!variant.screen,
    }, theme);
    measured.set(t.id, mn);
  }
  expandHighDegreeNodes(measured, fig.edges, theme, { flow: 'right' });
  const edgeLabels = new Map(fig.edges.filter((e) => e.label).map((e) => [e.id, edgeLabelBlock(theme, e.label)]));

  const outNodes = new Map();
  const outGroups = [];

  if (fig.groups.length > 0) {
    // Domain-first column layout (each domain is one crisp vertical column band, ordered by FK flow!)
    const domEdges = [];
    for (const e of fig.edges) {
      const ga = fig.nodeById.get(e.from)?.parent, gb = fig.nodeById.get(e.to)?.parent;
      if (ga && gb && ga !== gb) domEdges.push({ id: e.id, from: ga, to: gb, kind: 'flow' });
    }
    const domIds = fig.groups.map((g) => g.id);
    const { order: orderedDoms } = removeCyclesGreedy(domIds, domEdges, []);
    const loose = fig.tables.filter((t) => !t.parent).map((t) => t.id);

    const pad = m.group.pad * 1.25;
    const colGap = Math.max(m.gap * 1.65, 64 * theme.k);
    // `variant.domainCols`: at most that many domains side by side, then a new row of
    // domains below (narrow media). Unset: one row, as before.
    const perRow = Math.max(1, variant.domainCols ?? orderedDoms.length);
    const domRowGap = Math.max(m.rowGap * 1.6, 40 * theme.k);
    let cx = 0;
    let cy = 0;
    let maxH = 0;
    let maxW = 0;
    let rowH = 0;

    for (const [di, gid] of orderedDoms.entries()) {
      if (di > 0 && di % perRow === 0) {
        maxW = Math.max(maxW, cx - colGap);
        cx = 0;
        cy += rowH + domRowGap;
        rowH = 0;
      }
      const grp = fig.groupById.get(gid);
      const tIds = grp.members;
      const innerW = maxOf(tIds, (id) => measured.get(id).w, m.node.minW * 1.5);
      for (const id of tIds) measured.get(id).w = innerW;
      const title = groupTitleBlock(theme, grp.label, innerW + 2 * pad);
      const topPad = pad * 0.8 + title.height + m.group.titleGap * 1.2;
      const innerH = sum(tIds, (id) => measured.get(id).h) + Math.max(0, tIds.length - 1) * (m.rowGap * 1.35);
      const gw = Math.max(innerW + 2 * pad, title.width + 2 * pad);
      const gh = topPad + innerH + pad;

      title.x = cx + pad;
      title.top = cy + pad * 0.72;
      title.align = 'left';
      title.lines.forEach((ln, li) => { ln.x = title.x; ln.y = title.top + baselineOf(title, theme.type.group.face, li); });

      outGroups.push({
        id: gid,
        x: snap(cx, m.grid),
        y: snap(cy, m.grid),
        w: snap(gw, m.grid),
        h: snap(gh, m.grid),
        depth: 1,
        index: di,
        label: grp.label,
        boundaryType: 'domain',
        collapsible: true,
        memberIds: [...tIds],
        title,
        titleSide: 'top',
        titleRect: { x: title.x, y: title.top, w: title.width, h: title.height },
      });

      let ty = cy + topPad;
      for (const id of tIds) {
        const mn = measured.get(id);
        mn.x = snap(cx + (gw - mn.w) / 2, m.grid);
        mn.y = snap(ty, m.grid);
        outNodes.set(id, finishNode(mn, theme));
        ty += mn.h + m.rowGap * 1.35;
      }
      cx += gw + colGap;
      rowH = Math.max(rowH, gh);
      maxH = Math.max(maxH, cy + gh);
    }
    if (perRow < orderedDoms.length) cx = Math.max(maxW + colGap, cx);

    if (loose.length) {
      const lw = maxOf(loose, (id) => measured.get(id).w, m.node.minW);
      let ty = 0;
      for (const id of loose) {
        const mn = measured.get(id);
        mn.x = snap(cx + (lw - mn.w) / 2, m.grid);
        mn.y = snap(ty, m.grid);
        outNodes.set(id, finishNode(mn, theme));
        ty += mn.h + m.rowGap * 1.35;
      }
      cx += lw;
      maxH = Math.max(maxH, ty);
    } else if (cx > colGap) {
      cx -= colGap;
    }

    return {
      flow: 'right',
      bands: 1,
      nodes: outNodes,
      groups: outGroups,
      texts: [],
      edgeLabels,
      rowPorts: !!variant.screen,
      box: { x: 0, y: 0, w: cx, h: maxH },
    };
  }

  // Domain-free ERD: multi-column Sugiyama grid
  const ids = fig.tables.map((t) => t.id);
  const { order, dagEdges } = removeCyclesGreedy(ids, fig.edges, []);
  const ranks = assignRanks(order, dagEdges);
  const nRanks = maxOf(ids, (id) => ranks.get(id) ?? 0, 0) + 1;
  let layers = Array.from({ length: nRanks }, () => []);
  for (const id of order) layers[ranks.get(id) ?? 0].push(id);
  // Balance overly tall single column into multi-columns when > 4 unlinked tables
  const balanced = [];
  for (const l of layers) {
    for (let i = 0; i < l.length; i += 4) balanced.push(l.slice(i, i + 4));
  }
  layers = minimizeCrossingsBarycenter(balanced, dagEdges, { sweeps: 8 });

  const colW = layers.map((l) => maxOf(l, (id) => measured.get(id).w, m.node.minW));
  const colGap = Math.max(m.gap * 1.65, 64 * theme.k);
  let cx = 0, maxH = 0;
  for (let c = 0; c < layers.length; c++) {
    let ty = 0;
    for (const id of layers[c]) {
      const mn = measured.get(id);
      mn.w = colW[c];
      mn.x = snap(cx, m.grid);
      mn.y = snap(ty, m.grid);
      outNodes.set(id, finishNode(mn, theme));
      ty += mn.h + m.rowGap * 1.35;
    }
    maxH = Math.max(maxH, Math.max(0, ty - m.rowGap * 1.35));
    cx += colW[c] + (c + 1 < layers.length ? colGap : 0);
  }
  return {
    flow: 'right',
    bands: 1,
    nodes: outNodes,
    groups: [],
    texts: [],
    edgeLabels,
    rowPorts: !!variant.screen,
    box: { x: 0, y: 0, w: cx, h: maxH },
  };
}

// ==================== UML CLASS DIAGRAM ====================

const VISIBILITY_SYMBOL = { public: '+', private: '-', protected: '#', package: '~', '+': '+', '-': '-', '#': '#', '~': '~' };
const UML_REL_STYLE = {
  inheritance: { startMarker: 'none', endMarker: 'hollow-triangle', dash: null, kind: 'flow' },
  extends: { startMarker: 'none', endMarker: 'hollow-triangle', dash: null, kind: 'flow' },
  realization: { startMarker: 'none', endMarker: 'hollow-triangle', dash: [5, 3.5], kind: 'async' },
  implements: { startMarker: 'none', endMarker: 'hollow-triangle', dash: [5, 3.5], kind: 'async' },
  composition: { startMarker: 'filled-diamond', endMarker: 'none', dash: null, kind: 'flow' },
  aggregation: { startMarker: 'hollow-diamond', endMarker: 'none', dash: null, kind: 'flow' },
  association: { startMarker: 'none', endMarker: 'open', dash: null, kind: 'flow' },
  dependency: { startMarker: 'none', endMarker: 'open', dash: [4.5, 3.5], kind: 'async' },
};

export function normalizeClassFamily(raw) {
  const out = [];
  scanForbiddenCoordinates(raw, 'fig', out);
  const repository = normalizeRepositoryField(raw.repository ?? raw.meta?.repository, out);

  const rawTypes = raw.types ?? raw.classes ?? [];
  if (!Array.isArray(rawTypes) || !rawTypes.length) {
    out.push(structDiag('struct/no-nodes', 'error', 'fig.types', 'A class diagram needs at least one type in "types" or "classes".'));
  }

  const types = [];
  const nodeById = new Map();
  for (const [i, t] of (Array.isArray(rawTypes) ? rawTypes : []).entries()) {
    const tid = t?.id ?? t?.name;
    const subject = `type:${tid ?? `#${i}`}`;
    if (!tid || !ID_RE.test(tid)) {
      out.push(structDiag('struct/node-id', 'error', subject, 'Each class/type needs a valid "id".'));
      continue;
    }
    if (nodeById.has(tid)) { out.push(structDiag('struct/duplicate-id', 'error', subject, `Duplicate type "${tid}".`)); continue; }
    const typeKind = String(t.stereotype ?? t.kind ?? 'class').toLowerCase();
    const attrs = (Array.isArray(t.attributes ?? t.fields) ? (t.attributes ?? t.fields) : []).map((a) => {
      if (typeof a === 'string') return { left: a, right: null };
      const vis = VISIBILITY_SYMBOL[a.visibility] ?? '+';
      return { left: `${vis} ${a.name}`, right: a.type ?? null };
    });
    const methods = (Array.isArray(t.methods) ? t.methods : []).map((mth) => {
      if (typeof mth === 'string') return { left: mth, right: null };
      const vis = VISIBILITY_SYMBOL[mth.visibility] ?? '+';
      const params = mth.parameters ?? mth.params ?? '';
      return { left: `${vis} ${mth.name}(${params})`, right: mth.returns ?? mth.returnType ?? null };
    });

    const themeKind = typeKind === 'interface' ? 'decision' : typeKind === 'enum' ? 'data' : typeKind === 'abstract' ? 'actor' : 'module';
    const label = typeof t.label === 'string' && t.label.trim() ? t.label.trim() : tid;
    const note = typeof (t.note ?? t.sublabel) === 'string' ? (t.note ?? t.sublabel).trim() : null;
    const item = {
      id: tid,
      index: types.length,
      schema: 2,
      typeKind,
      kind: themeKind,
      role: typeKind,
      package: typeof t.package === 'string' ? t.package.trim() : null,
      label,
      rawLabel: label,
      note,
      rawNote: note,
      attrs,
      methods,
      focal: t.focal === true,
      sources: normalizeSourcesList(t.sources, subject, out),
      parent: null,
    };
    types.push(item);
    nodeById.set(tid, item);
  }

  const edges = [];
  const rawRels = raw.relationships ?? raw.relations ?? raw.edges ?? [];
  for (const [i, r] of (Array.isArray(rawRels) ? rawRels : []).entries()) {
    if (!r || !nodeById.has(r.from) || !nodeById.has(r.to)) {
      out.push(structDiag('struct/dangling-edge', 'error', `relationship:#${i}`, 'Class relationship references unknown type.'));
      continue;
    }
    const relKind = String(r.kind ?? r.type ?? 'dependency').toLowerCase();
    const spec = UML_REL_STYLE[relKind] ?? UML_REL_STYLE.dependency;
    const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim() : null;
    edges.push({
      id: r.id ?? `${r.from}--${r.to}-${i}`,
      index: edges.length,
      from: r.from,
      to: r.to,
      umlKind: relKind,
      kind: spec.kind,
      startMarker: spec.startMarker,
      endMarker: spec.endMarker,
      dashOverride: spec.dash,
      label,
      rawLabel: label,
      // UML multiplicity at each end: ["1", "*"] or "1..*" (target end only).
      multiplicity: multiplicityOf(r.multiplicity ?? r.cardinality),
    });
  }

  // Packages become boundary groups. Ids follow the same rule as ER domains.
  const pkgIds = new Map();
  const groups = [];
  for (const t of types) {
    if (!t.package) continue;
    if (!pkgIds.has(t.package)) {
      const slug = t.package.replace(/\W+/g, '_');
      let id = /[A-Za-z0-9]/.test(slug) ? `pkg_${slug}` : `pkg_${pkgIds.size + 1}`;
      while (nodeById.has(id) || groups.some((g) => g.id === id)) id = `${id}_`;
      pkgIds.set(t.package, id);
      groups.push({ id, index: groups.length, label: t.package, boundaryType: 'package', collapsible: true, members: [], parent: null });
    }
    const gid = pkgIds.get(t.package);
    t.parent = gid;
    groups.find((g) => g.id === gid).members.push(t.id);
  }
  const groupById = new Map(groups.map((g) => [g.id, g]));

  const validIds = new Set([...nodeById.keys(), ...groupById.keys()]);
  return {
    fig: {
      schema: 2,
      kind: 'class',
      pattern: 'class',
      flow: 'down',
      flowGiven: true,
      title: typeof (raw.title ?? raw.meta?.title) === 'string' ? (raw.title ?? raw.meta?.title).trim() : '',
      subtitle: typeof (raw.subtitle ?? raw.meta?.subtitle) === 'string' ? (raw.subtitle ?? raw.meta?.subtitle).trim() : '',
      caption: raw.caption ?? '',
      lang: raw.lang ?? null,
      repository,
      views: normalizeViews(raw.views ?? raw.meta?.views, validIds, out),
      cards: Array.isArray(raw.cards) ? raw.cards : [],
      types,
      nodes: types,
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

export function layoutClassFamily(fig, theme, variant = {}) {
  const m = theme.m;
  const measured = new Map();
  for (const t of fig.types) {
    const stereo = t.typeKind !== 'class' ? `«${t.typeKind}»` : null;
    const sections = [];
    if (t.attrs.length) sections.push({ id: 'attrs', rows: t.attrs });
    if (t.methods.length) sections.push({ id: 'methods', rows: t.methods });
    if (!sections.length && t.note) sections.push({ id: 'empty', rows: [{ left: t.note, right: null }] });
    const mn = measureCompartmentNode({
      id: t.id,
      kind: t.kind,
      role: t.typeKind,
      focal: t.focal,
      sources: t.sources,
      stereotype: stereo,
      label: t.label,
      note: sections.length && t.note ? t.note : null,
      sections,
    }, theme);
    measured.set(t.id, mn);
  }
  expandHighDegreeNodes(measured, fig.edges, theme, { flow: 'down' });
  const edgeLabels = new Map(fig.edges.filter((e) => e.label).map((e) => [e.id, edgeLabelBlock(theme, e.label)]));

  // Orient hierarchy so base classes / interfaces sit in upper rows and subtypes sit below!
  const hierEdges = fig.edges.map((e) => {
    const subToSuper = ['inheritance', 'extends', 'realization', 'implements'].includes(e.umlKind);
    return subToSuper ? { id: e.id, from: e.to, to: e.from, kind: 'flow' } : { id: e.id, from: e.from, to: e.to, kind: 'flow' };
  });
  const ids = fig.types.map((t) => t.id);
  const { order, dagEdges } = removeCyclesGreedy(ids, hierEdges, []);
  const ranks = assignRanks(order, dagEdges);
  const nRows = maxOf(ids, (id) => ranks.get(id) ?? 0, 0) + 1;
  let rows = Array.from({ length: nRows }, () => []);
  for (const id of order) rows[ranks.get(id) ?? 0].push(id);
  rows = minimizeCrossingsBarycenter(rows, dagEdges, { sweeps: 8 });

  const rowH = rows.map((r) => maxOf(r, (id) => measured.get(id).h, m.node.minH));
  const colGap = Math.max(m.rowGap * 1.6, 44 * theme.k);
  const rowGap = Math.max(m.gap * 1.55, 56 * theme.k);
  if (fig.groups.length) return layoutClassPackages(fig, theme, measured, rows, rowH, colGap, rowGap, edgeLabels);
  const rowW = rows.map((r) => sum(r, (id) => measured.get(id).w) + Math.max(0, r.length - 1) * colGap);
  const maxW = maxOf(rowW, (v) => v, m.node.minW);

  const outNodes = new Map();
  let ry = 0;
  for (let r = 0; r < rows.length; r++) {
    let rx = (maxW - rowW[r]) / 2;
    for (const id of rows[r]) {
      const mn = measured.get(id);
      mn.x = snap(rx, m.grid);
      mn.y = snap(ry + (rowH[r] - mn.h) / 2, m.grid);
      outNodes.set(id, finishNode(mn, theme));
      rx += mn.w + colGap;
    }
    ry += rowH[r] + (r + 1 < rows.length ? rowGap : 0);
  }

  return {
    flow: 'down',
    bands: 1,
    nodes: outNodes,
    groups: [],
    texts: [],
    edgeLabels,
    bus: variant.screen ? inheritanceTrunks(fig) : undefined,
    box: { x: 0, y: 0, w: maxW, h: ry },
  };
}

// UML draws subclasses of one parent as a tree: their lines rise from below,
// join, and enter the parent through one hollow triangle. Each set of two or
// more same-kind generalisations into one parent shares a trunk at its end.
function inheritanceTrunks(fig) {
  const byTarget = new Map();
  for (const e of fig.edges) {
    if (!['inheritance', 'extends', 'realization', 'implements'].includes(e.umlKind)) continue;
    const key = `in:${e.to}:${e.umlKind === 'extends' ? 'inheritance' : e.umlKind === 'implements' ? 'realization' : e.umlKind}`;
    (byTarget.get(key) ?? byTarget.set(key, []).get(key)).push(e.id);
  }
  const bus = new Map();
  for (const [key, ids] of byTarget) if (ids.length >= 2) for (const id of ids) bus.set(id, key);
  return bus.size ? bus : undefined;
}

// Packages side by side, in the order written; classes without a package in a last
// column. Rows are shared across packages, so a base class and its subclasses in
// another package still read top to bottom.
function layoutClassPackages(fig, theme, measured, rows, rowH, colGap, rowGap0, edgeLabels) {
  const m = theme.m;
  const pad = m.group.pad * 1.2;
  const cols = fig.groups.map((g) => ({ g, ids: new Set(g.members) }));
  const loose = fig.types.filter((t) => !t.parent).map((t) => t.id);
  if (loose.length) cols.push({ g: null, ids: new Set(loose) });
  for (const c of cols) {
    c.title = c.g ? groupTitleBlock(theme, c.g.label, m.node.maxTextW * 1.6) : null;
    c.topPad = c.title ? pad * 0.8 + c.title.height + m.group.titleGap * 1.2 : 0;
    c.rows = rows.map((r) => r.filter((id) => c.ids.has(id)));
    c.innerW = maxOf(c.rows, (r) => sum(r, (id) => measured.get(id).w) + Math.max(0, r.length - 1) * colGap, 0);
    c.w = c.g ? Math.max(c.innerW + 2 * pad, (c.title?.width ?? 0) + 2 * pad) : c.innerW;
    c.used = c.rows.map((r, i) => (r.length ? i : -1)).filter((i) => i >= 0);
  }
  const topPad = maxOf(cols, (c) => c.topPad, 0);
  // A frame that starts on a lower row needs its title and padding inside the row gap.
  const rowGap = Math.max(rowGap0, topPad + pad + 10 * theme.k);
  const rowY = [];
  let ry = topPad;
  for (let r = 0; r < rows.length; r++) { rowY.push(ry); ry += rowH[r] + (r + 1 < rows.length ? rowGap : 0); }
  const bottom = ry + pad;

  const outNodes = new Map();
  const outGroups = [];
  let cx = 0;
  for (const [ci, c] of cols.entries()) {
    if (!c.used.length) continue;
    const innerX = c.g ? cx + (c.w - c.innerW) / 2 : cx;
    for (const [r, ids] of c.rows.entries()) {
      const w = sum(ids, (id) => measured.get(id).w) + Math.max(0, ids.length - 1) * colGap;
      let rx = innerX + (c.innerW - w) / 2;
      for (const id of ids) {
        const mn = measured.get(id);
        mn.x = snap(rx, m.grid);
        mn.y = snap(rowY[r] + (rowH[r] - mn.h) / 2, m.grid);
        outNodes.set(id, finishNode(mn, theme));
        rx += mn.w + colGap;
      }
    }
    if (c.g) {
      const first = c.used[0], last = c.used[c.used.length - 1];
      const gy = rowY[first] - c.topPad;
      const gh = rowY[last] + rowH[last] + pad - gy;
      const title = c.title;
      title.x = cx + pad;
      title.top = gy + pad * 0.72;
      title.align = 'left';
      title.lines.forEach((ln, li) => { ln.x = title.x; ln.y = title.top + baselineOf(title, theme.type.group.face, li); });
      outGroups.push({
        id: c.g.id, x: snap(cx, m.grid), y: snap(gy, m.grid), w: snap(c.w, m.grid), h: snap(gh, m.grid), depth: 1, index: ci,
        label: c.g.label, boundaryType: 'package', collapsible: true, memberIds: [...c.ids],
        title, titleSide: 'top', titleRect: { x: title.x, y: title.top, w: title.width, h: title.height },
      });
    }
    cx += c.w + colGap * 1.4;
  }
  return {
    flow: 'down',
    bands: 1,
    nodes: outNodes,
    groups: outGroups,
    texts: [],
    edgeLabels,
    box: { x: 0, y: 0, w: Math.max(0, cx - colGap * 1.4), h: bottom },
  };
}

function multiplicityOf(v) {
  const clean = (x) => (x == null || x === '' ? null : String(x).trim().slice(0, 8));
  if (Array.isArray(v)) { const [a, b] = [clean(v[0]), clean(v[1])]; return a || b ? [a, b] : null; }
  if (typeof v === 'string' && v.trim()) return [null, clean(v)];
  return null;
}
