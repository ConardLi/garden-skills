// The grouped overview of a large figure, for the screen viewer: each top-level
// boundary becomes one box ("12 components"), lines between two boxes become
// one line that says how many it stands for, and components outside every
// boundary stay as they are. Everything in it comes from the figure itself:
// the names, the roles (a box takes the role most of its members have) and
// the lines. The viewer opens a large figure on it; a box opens the full
// figure at that boundary.
// Pure JS (Node + browser).

export const OVERVIEW_ID = '__overview';
const MIN_NODES = 31;
const KINDS = new Set(['architecture']);

export function overviewOf(fig) {
  if (!fig || !KINDS.has(fig.kind) || (fig.nodes?.length ?? 0) < MIN_NODES) return null;
  if (fig.subfigures && Object.keys(fig.subfigures).length) return null;
  const groupById = fig.groupById ?? new Map((fig.groups ?? []).map((g) => [g.id, g]));
  const nodeById = fig.nodeById ?? new Map(fig.nodes.map((n) => [n.id, n]));
  const tops = (fig.groups ?? []).filter((g) => !g.parent);
  if (tops.length < 2 && !tops.some((g) => (fig.groups ?? []).some((c) => c.parent === g.id))) return null;
  const kids = new Map((fig.groups ?? []).map((g) => [g.id, []]));
  for (const g of fig.groups ?? []) if (g.parent && kids.has(g.parent)) kids.get(g.parent).push(g);
  const leafCount = new Map();
  const count = (gid) => {
    if (leafCount.has(gid)) return leafCount.get(gid);
    const n = fig.nodes.filter((x) => { for (let p = x.parent; p; p = groupById.get(p)?.parent) if (p === gid) return true; return false; }).length;
    leafCount.set(gid, n);
    return n;
  };
  // Boxes are the top-level boundaries; one that holds most of the figure
  // opens one level (it stays as a frame round its own boundaries), until no
  // box is that big or the overview would grow past 24 boxes.
  const collapsed = new Set(tops.map((g) => g.id));
  const frames = new Set();
  const N = fig.nodes.length;
  const boxCount = () => collapsed.size + fig.nodes.filter((n) => boxOfRaw(n.id) === n.id).length;
  function boxOfRaw(id) {
    let best = null;
    for (let p = (nodeById.get(id) ?? groupById.get(id))?.parent; p; p = groupById.get(p)?.parent) if (collapsed.has(p)) best = p;
    return best ?? (collapsed.has(id) ? id : id);
  }
  for (let guard = 0; guard < 8; guard++) {
    const big = [...collapsed].find((gid) => count(gid) > Math.max(8, 0.4 * N) && kids.get(gid)?.length);
    if (!big) break;
    collapsed.delete(big);
    frames.add(big);
    for (const c of kids.get(big)) collapsed.add(c.id);
    if (boxCount() > 24) { for (const c of kids.get(big)) collapsed.delete(c.id); frames.delete(big); collapsed.add(big); break; }
  }
  if (collapsed.size + frames.size < 2) return null;
  const boxes = boxCount();
  // An overview as big as the figure, or one box for nearly everything, says nothing.
  if (boxes > 24 || boxes > N / 2 || boxes < 2) return null;

  const zh = String(fig.lang ?? '').startsWith('zh') || /[一-鿿]/.test(`${fig.title ?? ''}${fig.nodes.slice(0, 6).map((n) => n.label).join('')}`);
  const used = new Set([...nodeById.keys(), ...groupById.keys()]);
  const boxId = new Map();
  for (const gid of collapsed) {
    let id = `ov_${gid}`;
    while (used.has(id)) id = `${id}_`;
    used.add(id);
    boxId.set(gid, id);
  }
  const idOf = (id) => { const b = boxOfRaw(id); return boxId.get(b) ?? b; };
  const frameOf = (x) => { for (let p = x?.parent; p; p = groupById.get(p)?.parent) if (frames.has(p)) return p; return null; };

  const components = [];
  const expand = {};
  for (const gid of collapsed) {
    const g = groupById.get(gid);
    const members = fig.nodes.filter((n) => boxOfRaw(n.id) === gid);
    if (!members.length) continue;
    const roles = new Map();
    for (const n of members) roles.set(n.role ?? n.kind, (roles.get(n.role ?? n.kind) ?? 0) + 1);
    const role = [...roles].sort((a, b) => b[1] - a[1])[0][0];
    const parent = frameOf(g);
    components.push({
      id: boxId.get(gid), label: g.label || gid, role,
      note: zh ? `${members.length} 个组件` : `${members.length} component${members.length > 1 ? 's' : ''}`,
      ...(parent ? { parent } : {}), ...(g.assumed ? { assumed: true } : {}),
    });
    expand[boxId.get(gid)] = { group: gid, members: members.map((n) => n.id) };
  }
  for (const n of fig.nodes.filter((x) => boxOfRaw(x.id) === x.id)) {
    const parent = frameOf(n);
    components.push({ id: n.id, label: n.rawLabel ?? n.label, role: n.role ?? n.kind, ...(n.rawNote ?? n.note ? { note: n.rawNote ?? n.note } : {}), ...(n.brand ? { brand: n.brand } : {}), ...(n.assumed ? { assumed: true } : {}), ...(n.focal ? { focal: true } : {}), ...(parent ? { parent } : {}) });
  }
  const boundaries = [...frames].map((gid) => { const g = groupById.get(gid); const parent = frameOf(g); return { id: gid, label: g.label || gid, ...(g.boundaryType ? { type: g.boundaryType } : {}), ...(parent ? { parent } : {}), ...(g.assumed ? { assumed: true } : {}) }; });
  const shown = new Set([...components.map((c) => c.id), ...frames]);

  // One line per ordered pair of boxes, saying how many lines it stands for.
  const pairs = new Map();
  for (const e of fig.edges ?? []) {
    if (e.pseudo) continue;
    const a = idOf(e.from), b = idOf(e.to);
    if (a === b || !shown.has(a) || !shown.has(b)) continue;
    const key = `${a}>${b}`;
    const p = pairs.get(key) ?? pairs.set(key, { from: a, to: b, n: 0, labels: new Set(), kinds: new Set() }).get(key);
    p.n++;
    p.labels.add(e.rawLabel ?? e.label ?? '');
    p.kinds.add(e.kind ?? 'flow');
  }
  const connections = [...pairs.values()].map((p) => {
    const one = p.labels.size === 1 ? [...p.labels][0] : '';
    const label = p.n === 1 ? one : one ? `${one} ×${p.n}` : (zh ? `${p.n} 条连线` : `${p.n} links`);
    return { from: p.from, to: p.to, ...(label ? { label } : {}), kind: p.kinds.size === 1 ? [...p.kinds][0] : 'flow' };
  });

  const mainPath = [];
  for (const id of fig.mainPath ?? []) { const b = idOf(id); if (shown.has(b) && !frames.has(b) && mainPath[mainPath.length - 1] !== b) mainPath.push(b); }

  const title = `${fig.title || (zh ? '架构' : 'Architecture')}${zh ? '（分组概览）' : ' (overview)'}`;
  return {
    raw: {
      schema: 2, kind: 'architecture', title, lang: fig.lang ?? (zh ? 'zh' : 'en'), flow: fig.flow ?? 'right',
      ...(boundaries.length ? { boundaries } : {}), components, connections, ...(mainPath.length >= 2 && new Set(mainPath).size === mainPath.length ? { mainPath } : {}),
    },
    title, expand,
  };
}
