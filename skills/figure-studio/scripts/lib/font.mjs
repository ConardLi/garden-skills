// Minimal TrueType reader: metrics, character map and glyph outlines.
// Enough to (a) build width tables offline and (b) turn handwriting text into
// outlines, embedding only the glyphs a figure actually uses.
// Supports .ttf and .ttc with `glyf` outlines; CFF-flavoured .otf is reported as unsupported.

class Reader {
  constructor(buf) {
    this.view = buf instanceof DataView ? buf : new DataView(buf.buffer ?? buf, buf.byteOffset ?? 0, buf.byteLength);
  }
  u8(o) { return this.view.getUint8(o); }
  u16(o) { return this.view.getUint16(o); }
  i16(o) { return this.view.getInt16(o); }
  u32(o) { return this.view.getUint32(o); }
  i8(o) { return this.view.getInt8(o); }
  tag(o) { return String.fromCharCode(this.u8(o), this.u8(o + 1), this.u8(o + 2), this.u8(o + 3)); }
}

export function parseFont(buf, index = 0) {
  const r = new Reader(buf);
  let base = 0;
  if (r.tag(0) === 'ttcf') {
    const n = r.u32(8);
    if (index >= n) throw new Error(`Font collection has ${n} faces, asked for #${index}`);
    base = r.u32(12 + 4 * index);
  }
  const sfnt = r.u32(base);
  if (sfnt !== 0x00010000 && sfnt !== 0x74727565) {
    throw new Error(sfnt === 0x4f54544f ? 'CFF-flavoured OpenType has no glyf outlines' : 'Not a TrueType font');
  }
  const tables = {};
  for (let i = 0, n = r.u16(base + 4); i < n; i++) {
    const o = base + 12 + 16 * i;
    tables[r.tag(o)] = { offset: r.u32(o + 8), length: r.u32(o + 12) };
  }
  for (const t of ['head', 'hhea', 'maxp', 'hmtx', 'cmap', 'loca', 'glyf']) {
    if (!tables[t]) throw new Error(`Font is missing the ${t} table`);
  }

  const head = tables.head.offset;
  const unitsPerEm = r.u16(head + 18);
  const longLoca = r.i16(head + 50) === 1;
  const hhea = tables.hhea.offset;
  const numHMetrics = r.u16(hhea + 34);
  const numGlyphs = r.u16(tables.maxp.offset + 4);

  let ascent = r.i16(hhea + 4), descent = r.i16(hhea + 6), capHeight = 0, xHeight = 0;
  if (tables['OS/2']) {
    const os2 = tables['OS/2'].offset;
    if (r.u16(os2) >= 2 && tables['OS/2'].length >= 90) { xHeight = r.i16(os2 + 86); capHeight = r.i16(os2 + 88); }
  }

  // ---- cmap: prefer a full-Unicode subtable ----
  const cmap = tables.cmap.offset;
  let best = null;
  for (let i = 0, n = r.u16(cmap + 2); i < n; i++) {
    const pid = r.u16(cmap + 4 + 8 * i), eid = r.u16(cmap + 6 + 8 * i), off = cmap + r.u32(cmap + 8 + 8 * i);
    const format = r.u16(off);
    const score = format === 12 && ((pid === 3 && eid === 10) || pid === 0) ? 3 : format === 4 && ((pid === 3 && eid === 1) || pid === 0) ? 2 : 0;
    if (score && (!best || score > best.score)) best = { score, off, format };
  }
  if (!best) throw new Error('Font has no usable Unicode character map');

  function glyphIndex(cp) {
    const o = best.off;
    if (best.format === 12) {
      let lo = 0, hi = r.u32(o + 12) - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1, g = o + 16 + 12 * mid;
        if (cp < r.u32(g)) hi = mid - 1; else if (cp > r.u32(g + 4)) lo = mid + 1; else return r.u32(g + 8) + (cp - r.u32(g));
      }
      return 0;
    }
    if (cp > 0xffff) return 0;
    const segs = r.u16(o + 6) / 2, ends = o + 14, starts = ends + 2 * segs + 2, deltas = starts + 2 * segs, ranges = deltas + 2 * segs;
    let lo = 0, hi = segs - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (r.u16(ends + 2 * mid) < cp) lo = mid + 1; else hi = mid; }
    if (r.u16(starts + 2 * lo) > cp) return 0;
    const ro = r.u16(ranges + 2 * lo);
    if (ro === 0) return (cp + r.u16(deltas + 2 * lo)) & 0xffff;
    const g = r.u16(ranges + 2 * lo + ro + 2 * (cp - r.u16(starts + 2 * lo)));
    return g === 0 ? 0 : (g + r.u16(deltas + 2 * lo)) & 0xffff;
  }

  const advance = (gid) => r.u16(tables.hmtx.offset + 4 * Math.min(gid, numHMetrics - 1));

  const glyphOffset = (gid) => {
    const l = tables.loca.offset;
    const a = longLoca ? r.u32(l + 4 * gid) : r.u16(l + 2 * gid) * 2;
    const b = longLoca ? r.u32(l + 4 * gid + 4) : r.u16(l + 2 * gid + 2) * 2;
    return b > a ? tables.glyf.offset + a : -1;
  };

  // Contours as arrays of { x, y, on } in font units, y pointing up.
  function contours(gid, depth = 0) {
    if (gid >= numGlyphs || depth > 6) return [];
    let o = glyphOffset(gid);
    if (o < 0) return [];
    const n = r.i16(o);
    o += 10;
    if (n >= 0) {
      const ends = [];
      for (let i = 0; i < n; i++) ends.push(r.u16(o + 2 * i));
      o += 2 * n;
      o += 2 + r.u16(o); // skip hinting instructions
      const total = n ? ends[n - 1] + 1 : 0;
      const flags = [];
      while (flags.length < total) {
        const f = r.u8(o++);
        flags.push(f);
        if (f & 8) { for (let k = r.u8(o++); k > 0; k--) flags.push(f); }
      }
      const xs = [], ys = [];
      let v = 0;
      for (const f of flags) {
        if (f & 2) { const d = r.u8(o++); v += f & 16 ? d : -d; } else if (!(f & 16)) { v += r.i16(o); o += 2; }
        xs.push(v);
      }
      v = 0;
      for (const f of flags) {
        if (f & 4) { const d = r.u8(o++); v += f & 32 ? d : -d; } else if (!(f & 32)) { v += r.i16(o); o += 2; }
        ys.push(v);
      }
      const out = [];
      let start = 0;
      for (const end of ends) {
        const c = [];
        for (let i = start; i <= end; i++) c.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 });
        if (c.length) out.push(c);
        start = end + 1;
      }
      return out;
    }
    // Composite glyph: place each component, honouring its offset and 2x2 transform.
    const out = [];
    for (;;) {
      const flags = r.u16(o), child = r.u16(o + 2);
      o += 4;
      let dx, dy;
      if (flags & 1) { dx = r.i16(o); dy = r.i16(o + 2); o += 4; } else { dx = r.i8(o); dy = r.i8(o + 1); o += 2; }
      if (!(flags & 2)) { dx = 0; dy = 0; } // point-matching components are rare; treat as unshifted
      let a = 1, b = 0, c = 0, d = 1;
      const f2 = (p) => r.i16(p) / 16384;
      if (flags & 8) { a = d = f2(o); o += 2; }
      else if (flags & 0x40) { a = f2(o); d = f2(o + 2); o += 4; }
      else if (flags & 0x80) { a = f2(o); b = f2(o + 2); c = f2(o + 4); d = f2(o + 6); o += 8; }
      for (const contour of contours(child, depth + 1)) {
        out.push(contour.map((p) => ({ x: a * p.x + c * p.y + dx, y: b * p.x + d * p.y + dy, on: p.on })));
      }
      if (!(flags & 0x20)) break;
    }
    return out;
  }

  // Quadratic outline as path commands in font units (y up): M / L / Q / Z.
  function outline(gid) {
    const cmds = [];
    for (const pts of contours(gid)) {
      const n = pts.length;
      if (n < 2) continue;
      const mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
      let startIdx = pts.findIndex((p) => p.on);
      const start = startIdx >= 0 ? pts[startIdx] : mid(pts[0], pts[1]);
      if (startIdx < 0) startIdx = 0;
      cmds.push(['M', start.x, start.y]);
      let ctrl = null;
      for (let k = 1; k <= n; k++) {
        const p = k === n && startIdx >= 0 && pts[startIdx].on ? start : pts[(startIdx + k) % n];
        if (k === n && !(startIdx >= 0 && pts[startIdx].on)) {
          if (ctrl) cmds.push(['Q', ctrl.x, ctrl.y, start.x, start.y]);
          break;
        }
        if (p.on) {
          if (ctrl) cmds.push(['Q', ctrl.x, ctrl.y, p.x, p.y]); else cmds.push(['L', p.x, p.y]);
          ctrl = null;
        } else {
          if (ctrl) { const m = mid(ctrl, p); cmds.push(['Q', ctrl.x, ctrl.y, m.x, m.y]); }
          ctrl = p;
        }
      }
      cmds.push(['Z']);
    }
    return cmds;
  }

  function nameString(id) {
    if (!tables.name) return '';
    const t = tables.name.offset, count = r.u16(t + 2), strings = t + r.u16(t + 4);
    for (let i = 0; i < count; i++) {
      const rec = t + 6 + 12 * i;
      if (r.u16(rec + 6) !== id || r.u16(rec) !== 3) continue;
      const len = r.u16(rec + 8), off = strings + r.u16(rec + 10);
      let s = '';
      for (let k = 0; k < len; k += 2) s += String.fromCharCode(r.u16(off + k));
      return s;
    }
    return '';
  }

  const font = {
    unitsPerEm, ascent, descent, capHeight, xHeight, numGlyphs,
    family: nameString(1), version: nameString(5),
    glyphIndex, advance, outline,
    has: (cp) => glyphIndex(cp) !== 0,
    advanceOf: (cp) => { const g = glyphIndex(cp); return g ? advance(g) : null; },
    // outline commands of one character, in font units (y up)
    commandsOf: (cp) => { const g = glyphIndex(cp); return g ? outline(g) : null; },
  };
  font.pathData = (cp, x, baseline, size, digits) => placeGlyph(font.commandsOf(cp), font.unitsPerEm, x, baseline, size, digits);
  return font;
}

// Path data for outline commands placed at (x, baseline) and scaled to `size`; flips y for SVG.
export function placeGlyph(cmds, unitsPerEm, x, baseline, size, digits = 2) {
  if (!cmds) return '';
  const k = size / unitsPerEm, m = 10 ** digits;
  const f = (v) => { const s = (Math.round(v * m) / m).toString(); return s === '-0' ? '0' : s; };
  let d = '';
  for (const c of cmds) {
    d += c[0];
    for (let i = 1; i < c.length; i += 2) d += (i > 1 ? ' ' : '') + f(x + c[i] * k) + ' ' + f(baseline - c[i + 1] * k);
  }
  return d;
}

// A font reduced to the characters one figure uses: what the HTML viewer embeds.
export function atlasOf(font, chars) {
  const glyphs = {};
  for (const ch of new Set(chars)) {
    const cp = ch.codePointAt(0);
    if (!font.has(cp)) continue;
    glyphs[cp] = { a: font.advanceOf(cp), c: font.commandsOf(cp).map((cmd) => [cmd[0], ...cmd.slice(1).map((v) => Math.round(v))]) };
  }
  return { unitsPerEm: font.unitsPerEm, glyphs };
}

export function fontFromAtlas(atlas) {
  const font = {
    unitsPerEm: atlas.unitsPerEm,
    has: (cp) => atlas.glyphs[cp] !== undefined,
    advanceOf: (cp) => atlas.glyphs[cp]?.a ?? null,
    commandsOf: (cp) => atlas.glyphs[cp]?.c ?? null,
  };
  font.pathData = (cp, x, baseline, size, digits) => placeGlyph(font.commandsOf(cp), font.unitsPerEm, x, baseline, size, digits);
  return font;
}

