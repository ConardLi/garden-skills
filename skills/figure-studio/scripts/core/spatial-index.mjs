// 2D uniform spatial hash grid for near-linear rectangle overlap, gap,
// segment-vs-rect and segment-vs-segment queries. Pure JS (Node + Browser).
import { rectsOverlap, rectGap, segHitsRect, segsCross, inflate, EPS } from '../lib/util.mjs';

export class SpatialIndex {
  constructor(cellSize = 64) {
    this.cellSize = Math.max(8, cellSize);
    this.rects = [];
    this.segs = [];
    this.rectCells = new Map();
    this.segCells = new Map();
  }

  _range(x0, y0, x1, y1) {
    const cs = this.cellSize;
    return [
      Math.floor((Math.min(x0, x1) - EPS) / cs),
      Math.floor((Math.min(y0, y1) - EPS) / cs),
      Math.floor((Math.max(x0, x1) + EPS) / cs),
      Math.floor((Math.max(y0, y1) + EPS) / cs),
    ];
  }

  _put(map, idx, c0, r0, c1, r1) {
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const key = `${c},${r}`;
        let bucket = map.get(key);
        if (!bucket) { bucket = []; map.set(key, bucket); }
        bucket.push(idx);
      }
    }
  }

  insertRect(id, rect, payload = null) {
    if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) return -1;
    const idx = this.rects.length;
    this.rects.push({ id, rect, payload });
    const [c0, r0, c1, r1] = this._range(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
    this._put(this.rectCells, idx, c0, r0, c1, r1);
    return idx;
  }

  insertSegment(id, a, b, payload = null) {
    if (!a || !b) return -1;
    const idx = this.segs.length;
    this.segs.push({ id, a, b, payload });
    const [c0, r0, c1, r1] = this._range(a[0], a[1], b[0], b[1]);
    this._put(this.segCells, idx, c0, r0, c1, r1);
    return idx;
  }

  queryRectCandidates(rect, pad = 0) {
    const [c0, r0, c1, r1] = this._range(rect.x - pad, rect.y - pad, rect.x + rect.w + pad, rect.y + rect.h + pad);
    const seen = new Set();
    const out = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const bucket = this.rectCells.get(`${c},${r}`);
        if (!bucket) continue;
        for (const idx of bucket) {
          if (seen.has(idx)) continue;
          seen.add(idx);
          out.push(this.rects[idx]);
        }
      }
    }
    return out;
  }

  queryRectsOverlapping(rect, gap = 0) {
    return this.queryRectCandidates(rect, Math.max(0, gap)).filter((item) => rectsOverlap(rect, item.rect, gap));
  }

  findRectOverlapsAndCrowding(minClearance = 0) {
    const overlaps = [];
    const crowding = [];
    const checked = new Set();
    for (let i = 0; i < this.rects.length; i++) {
      const A = this.rects[i];
      const cands = this.queryRectCandidates(A.rect, minClearance);
      for (const B of cands) {
        if (B.id === A.id) continue;
        const pairKey = A.id < B.id ? `${A.id}\u0000${B.id}` : `${B.id}\u0000${A.id}`;
        if (checked.has(pairKey)) continue;
        checked.add(pairKey);
        if (rectsOverlap(A.rect, B.rect, 0)) {
          overlaps.push(A.id < B.id ? [A.id, B.id] : [B.id, A.id]);
        } else if (minClearance > 0) {
          const g = rectGap(A.rect, B.rect);
          if (g < minClearance) crowding.push({ pair: A.id < B.id ? [A.id, B.id] : [B.id, A.id], gap: g });
        }
      }
    }
    return { overlaps, crowding };
  }

  querySegmentRectHits(a, b, pad = 0) {
    const rx = Math.min(a[0], b[0]), ry = Math.min(a[1], b[1]);
    const rw = Math.abs(b[0] - a[0]), rh = Math.abs(b[1] - a[1]);
    const cands = this.queryRectCandidates({ x: rx, y: ry, w: rw, h: rh }, pad);
    return cands.filter((item) => segHitsRect(a, b, pad ? inflate(item.rect, pad) : item.rect));
  }

  querySegmentsNearRect(rect, pad = 0) {
    const [c0, r0, c1, r1] = this._range(rect.x - pad, rect.y - pad, rect.x + rect.w + pad, rect.y + rect.h + pad);
    const seen = new Set();
    const out = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const bucket = this.segCells.get(`${c},${r}`);
        if (!bucket) continue;
        for (const idx of bucket) {
          if (seen.has(idx)) continue;
          seen.add(idx);
          out.push(this.segs[idx]);
        }
      }
    }
    return out;
  }

  findEdgeCrossings(sameGroupFn = null) {
    const edgePairs = new Set();
    const pairs = [];
    const checkedSegs = new Set();
    for (let i = 0; i < this.segs.length; i++) {
      const S = this.segs[i];
      const [c0, r0, c1, r1] = this._range(S.a[0], S.a[1], S.b[0], S.b[1]);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const bucket = this.segCells.get(`${c},${r}`);
          if (!bucket) continue;
          for (const j of bucket) {
            if (j <= i) continue;
            const T = this.segs[j];
            if (S.id === T.id) continue;
            if (sameGroupFn && sameGroupFn(S.payload, T.payload)) continue;
            const eKey = S.id < T.id ? `${S.id}\u0000${T.id}` : `${T.id}\u0000${S.id}`;
            if (edgePairs.has(eKey)) continue;
            const sKey = `${i}:${j}`;
            if (checkedSegs.has(sKey)) continue;
            checkedSegs.add(sKey);
            if (segsCross(S.a, S.b, T.a, T.b)) {
              edgePairs.add(eKey);
              pairs.push([S.id, T.id]);
            }
          }
        }
      }
    }
    return { count: pairs.length, pairs };
  }
}

export function autoCellSize(rects, fallback = 64) {
  if (!rects || !rects.length) return fallback;
  let sumDim = 0;
  for (const r of rects) sumDim += (r.w || 40) + (r.h || 30);
  return Math.max(16, Math.round(sumDim / rects.length));
}
