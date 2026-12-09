// Dynamic Port Spreading & High-Degree Node Auto-Expansion.
// Ensures hub nodes (API Gateway, Order Table, LLM Router) with k incident edges
// automatically expand their box dimension when needed so ports never collide!
// Pure JS (Node + Browser).

export function expandHighDegreeNodes(boxes, edges, theme, { flow = 'right' } = {}) {
  const m = theme.m;
  const minSlotGap = Math.max(m.lineGap * 1.15, 9 * theme.k);
  const cornerPad = Math.max(m.node.radius * 1.5, 8 * theme.k);

  const outCount = new Map();
  const inCount = new Map();
  const sideCount = new Map(); // id -> { N, S, E, W }

  const bump = (id, side) => {
    if (!sideCount.has(id)) sideCount.set(id, { N: 0, S: 0, E: 0, W: 0 });
    sideCount.get(id)[side]++;
  };

  for (const e of edges) {
    outCount.set(e.from, (outCount.get(e.from) ?? 0) + 1);
    inCount.set(e.to, (inCount.get(e.to) ?? 0) + 1);
    const horiz = flow === 'right';
    if (e.kind === 'feedback' || e.kind === 'skip') {
      bump(e.from, horiz ? 'S' : 'E');
      bump(e.to, horiz ? 'S' : 'E');
    } else {
      bump(e.from, horiz ? 'E' : 'S');
      bump(e.to, horiz ? 'W' : 'N');
    }
  }

  for (const [id, sc] of sideCount) {
    const b = boxes.get(id);
    if (!b || b.shape === 'icon' || b.shape === 'circle') continue;
    const needH = Math.max(sc.E, sc.W) > 1 ? (Math.max(sc.E, sc.W) - 1) * minSlotGap + 2 * cornerPad : 0;
    const needW = Math.max(sc.N, sc.S) > 1 ? (Math.max(sc.N, sc.S) - 1) * minSlotGap + 2 * cornerPad : 0;
    if (needH > b.h) b.h = Math.ceil(needH);
    if (needW > b.w) b.w = Math.ceil(needW);
  }
}

// Compute exact Y coordinate of a named column row inside a compartmentTable node.
export function tableColumnPortY(tableNode, columnName) {
  if (!tableNode?.compartment?.rowY || !columnName) return null;
  const yRel = tableNode.compartment.rowY[columnName];
  return yRel !== undefined ? tableNode.y + yRel : null;
}
