// Derive a style pack from a reference image. The script measures what pixels
// can tell (paper, ink, accent colours); the model fills in what needs eyes
// (line weight, corner radius, fill, font class) from the checklist it prints.
// Only general traits are taken: never the reference's content or composition.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import path from 'node:path';
import { hexToOklch, toHex, contrast, oklch } from './color.mjs';
import { listStyles, loadStyle } from './store.mjs';

// 8-bit, non-interlaced PNG -> { width, height, at(x, y) => [r, g, b, a] }
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG file. Convert the reference to PNG first (on macOS: sips -s format png in.jpg --out ref.png).');
  let pos = 8, width, height, depth, type, interlace, palette = null, trns = null;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), tag = buf.toString('ascii', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (tag === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (tag === 'PLTE') palette = data;
    else if (tag === 'tRNS') trns = data;
    else if (tag === 'IDAT') idat.push(data);
    else if (tag === 'IEND') break;
    pos += 12 + len;
  }
  if (depth !== 8 || interlace) throw new Error('Only 8-bit, non-interlaced PNG files are read. Re-export the reference as a plain PNG.');
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * ch, px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], row = y * (stride + 1) + 1, out = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? px[out + i - ch] : 0, b = y ? px[out + i - stride] : 0, c = y && i >= ch ? px[out + i - stride - ch] : 0;
      let v = raw[row + i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[out + i] = v & 255;
    }
  }
  const at = (x, y) => {
    const o = y * stride + x * ch;
    if (type === 2) return [px[o], px[o + 1], px[o + 2], 255];
    if (type === 6) return [px[o], px[o + 1], px[o + 2], px[o + 3]];
    if (type === 3) { const i = px[o]; return [palette[i * 3], palette[i * 3 + 1], palette[i * 3 + 2], trns && i < trns.length ? trns[i] : 255]; }
    if (type === 0) return [px[o], px[o], px[o], 255];
    return [px[o], px[o], px[o], px[o + 1]];
  };
  return { width, height, at };
}

export function paletteOf(img) {
  const step = Math.max(1, Math.floor(Math.max(img.width, img.height) / 320));
  const bins = new Map();
  let total = 0;
  for (let y = 0; y < img.height; y += step) for (let x = 0; x < img.width; x += step) {
    const [r, g, b, a] = img.at(x, y);
    if (a < 128) continue;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3); // 15-bit bins
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bin.n++; bin.r += r; bin.g += g; bin.b += b; bins.set(key, bin); total++;
  }
  const colours = [...bins.values()].map((b) => { const hex = toHex([b.r / b.n / 255, b.g / b.n / 255, b.b / b.n / 255]); return { hex, share: b.n / total, ...hexToOklch(hex) }; }).sort((a, b) => b.share - a.share);
  const paper = colours[0];
  const dark = paper.l < 0.5;
  // ink: the most common colour with strong contrast against the paper and little chroma
  const ink = colours.find((c) => contrast(c.hex, paper.hex) >= 7 && c.c < 0.06) ?? colours.find((c) => contrast(c.hex, paper.hex) >= 4.5) ?? { hex: dark ? '#f0f0f0' : '#1f1f1f' };
  // hues: chromatic colours merged into 30-degree families
  const fam = new Map();
  for (const c of colours) {
    if (c.c < 0.045 || c.share < 0.0015) continue;
    const k = Math.round(c.h / 30) % 12;
    const f = fam.get(k) ?? { share: 0, best: c, light: c, strong: c };
    f.share += c.share;
    if (c.share > f.best.share) f.best = c;
    if (c.l > f.light.l) f.light = c;
    if (c.c > f.strong.c) f.strong = c;
    fam.set(k, f);
  }
  const hues = [...fam.entries()].map(([k, f]) => ({ hue: k * 30, share: Number(f.share.toFixed(4)), typical: f.best.hex, lightest: f.light.hex, strongest: f.strong.hex })).sort((a, b) => b.share - a.share).slice(0, 6);
  return { paper: paper.hex, paperShare: Number(paper.share.toFixed(3)), ink: ink.hex, dark, hues, size: [img.width, img.height] };
}

const ROLE_ORDER = ['module', 'data', 'store', 'actor', 'decision', 'event', 'artifact'];

export async function styleCommand(pos, flags) {
  if (pos[0] !== 'extract' || !pos[1]) throw new Error('usage: fig.mjs style extract <reference.png> --name <id> [--base <style>] [--out <dir>]');
  const name = typeof flags.name === 'string' ? flags.name : null;
  if (!name || !/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('--name must be a lower-case id such as my-lab');
  if (listStyles().some((s) => s.id === name)) throw new Error(`"${name}" is a built-in style; choose another name`);
  const pal = paletteOf(decodePng(readFileSync(pos[1])));
  const base = typeof flags.base === 'string' ? flags.base : pal.dark ? 'console-dark' : 'ml-paper-pastel';
  const { style: baseStyle } = loadStyle(base);
  const roles = {};
  ROLE_ORDER.forEach((role, i) => { const h = pal.hues[i % Math.max(1, pal.hues.length)]; roles[role] = h ? `h:${h.hue}` : 'gray'; });
  roles.external = 'gray'; roles.operator = 'gray';
  const accent = pal.hues[0];
  const paperL = hexToOklch(pal.paper).l;
  const muted = pal.dark ? oklch(Math.min(0.78, paperL + 0.5), 0.01, 250) : oklch(0.46, 0.012, 250);
  const style = {
    id: name, name, extends: base, family: baseStyle.family,
    color: {
      paper: pal.paper, ink: pal.ink, muted, line: pal.ink, palette: 'oklch', roles,
      focal: accent ? { anchor: accent.strongest, mode: baseStyle.color.focal.mode } : undefined,
    },
  };
  if (!accent) delete style.color.focal;
  const dir = path.resolve(typeof flags.out === 'string' ? flags.out : 'styles', name);
  if (existsSync(path.join(dir, 'style.json')) && !flags.force) throw new Error(`${dir} already holds a style; pass --force to overwrite`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'style.json'), JSON.stringify(style, null, 2) + '\n');
  const checklist = [
    { trait: 'line weight', look: 'hairline, regular or bold outlines?', set: 'pen.width, edge.width (base: ' + baseStyle.pen.width + ')' },
    { trait: 'corner radius', look: 'sharp, slightly rounded or pill-like boxes?', set: 'metrics.node.radius (base: ' + baseStyle.metrics.node.radius + ')' },
    { trait: 'fill', look: 'solid tint, no fill, hatching?', set: 'fill.mode: solid | none | hachure | pattern; color.node.fill lightness' },
    { trait: 'font class', look: 'sans, serif, mono or handwriting labels?', set: 'type.label.font and the other roles' },
    { trait: 'edge shape', look: 'right-angle, curved or straight connectors? filled or open arrowheads?', set: 'edge.geometry, edge.radius, edge.head' },
    { trait: 'grouping', look: 'tinted zones, dashed frames, rules or none?', set: 'group.fill, group.stroke' },
    { trait: 'spacing', look: 'airy or dense?', set: 'metrics.gap, metrics.rowGap, metrics.node.padX / padY' },
  ];
  writeFileSync(path.join(dir, 'STYLE.md'), `# ${name}\n\n> Derived from a reference image on top of \`${base}\`. Fill in what makes it recognisable once the comparison looks right.\n\n## What was taken\n\n- Paper ${pal.paper}, ink ${pal.ink}${accent ? `, accent ${accent.strongest}` : ''}\n- Colour families (hue°): ${pal.hues.map((h) => h.hue).join(', ') || 'none'}\n\n## What was approximated\n\n- Everything not listed above still comes from \`${base}\`.\n`);
  writeFileSync(path.join(dir, 'extract.json'), JSON.stringify({ reference: path.resolve(pos[1]), base, measured: pal, checklist }, null, 2) + '\n');
  return {
    written: dir, base, measured: pal, checklist,
    next: [
      `Look at the reference and adjust ${path.join(dir, 'style.json')} for each checklist trait. Only write keys that differ from ${base}.`,
      `Compare: node scripts/fig.mjs sheet <fig.json> --styles ${name},${base} --styles-dir ${path.dirname(dir)}`,
      'Put the sheet next to the reference, correct at most twice, then list in STYLE.md what was taken and what was approximated.',
      'Take colour, line, font class and spacing only. Do not copy the reference\'s content, layout or brand marks.',
    ],
  };
}
