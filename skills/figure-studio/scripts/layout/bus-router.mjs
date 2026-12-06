// Shared Orthogonal Trunk Bus Detector.
// Groups 1-to-N fan-out and N-to-1 fan-in edges of the same semantic kind so the
// orthogonal router shares a single clean trunk instead of drawing parallel spaghetti.
// Pure JS (Node + Browser).
//
// labelAware (screen media): a trunk only joins edges that say the same thing.
// Unlabeled edges share one trunk; edges with different labels each keep their
// own line, so a reader can tell which label belongs to which target.

const labelKey = (e) => String(e.label ?? '').trim().toLowerCase();

export function detectSharedBuses(edges, nodes, { flow = 'right', minFan = 3, labelAware = false } = {}) {
  const bus = new Map();
  const bySource = new Map();
  const byTarget = new Map();
  const horiz = flow === 'right';

  for (const e of edges) {
    if (e.kind !== 'flow' && e.kind !== 'async' && e.kind !== 'contains') continue;
    const a = nodes.get(e.from), b = nodes.get(e.to);
    if (!a || !b) continue;
    const forward = horiz ? b.x > a.x + a.w * 0.5 : b.y > a.y + a.h * 0.5;
    if (!forward) continue;

    const lk = labelAware ? `|${labelKey(e)}` : '';
    const sk = `${e.from}|${e.kind}${lk}`;
    if (!bySource.has(sk)) bySource.set(sk, []);
    bySource.get(sk).push(e);

    const tk = `${e.to}|${e.kind}${lk}`;
    if (!byTarget.has(tk)) byTarget.set(tk, []);
    byTarget.get(tk).push(e);
  }

  for (const [sk, list] of bySource) {
    if (list.length >= minFan) {
      const busId = `fanout:${sk}`;
      for (const e of list) bus.set(e.id, busId);
    }
  }
  for (const [tk, list] of byTarget) {
    if (list.length >= minFan) {
      const busId = `fanin:${tk}`;
      for (const e of list) if (!bus.has(e.id)) bus.set(e.id, busId);
    }
  }
  return bus;
}
