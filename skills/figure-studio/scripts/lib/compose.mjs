// Contact sheets: several renderings of one figure on one page.
// Used for style comparison ("same figure, eight styles") and for review
// (final size, zoom, greyscale, colour-vision simulations).
import { esc, fmt } from './util.mjs';

const inner = (svg) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
// Ids must stay unique when several figures share a document.
const scoped = (svg, prefix) => inner(svg).replace(/\bid="([^"]+)"/g, (_, id) => `id="${prefix}-${id}"`).replace(/<title>[\s\S]*?<\/title>|<desc>[\s\S]*?<\/desc>/g, '');

// tiles: [{ svg, width, height, label, sub, status }], sizes in px.
export function sheetSvg(tiles, { columns = null, title = '', gap = 28, pad = 32, maxTileWidth = 760, background = '#f3f1ec', ink = '#22242a', muted = '#6d7078' } = {}) {
  const n = tiles.length;
  const cols = columns ?? (n <= 3 ? 1 : n <= 8 ? 2 : 3);
  const scaled = tiles.map((t) => { const k = Math.min(1, maxTileWidth / t.width); return { ...t, k, w: t.width * k, h: t.height * k }; });
  const colW = Math.max(...scaled.map((t) => t.w));
  const rows = [];
  for (let i = 0; i < n; i += cols) rows.push(scaled.slice(i, i + cols));
  // Captions sit on one line when there is room, on two when the tile is narrow.
  const stacked = scaled.some((t) => (t.label.length * 8 + (t.sub?.length ?? 0) * 6.8 + 40) > colW);
  const caption = stacked ? 48 : 34;
  let y = pad + (title ? 40 : 0);
  let body = '';
  if (title) body += `<text x="${pad}" y="${pad + 20}" font-family="Georgia, 'Songti SC', serif" font-size="22" fill="${ink}">${esc(title)}</text>`;
  rows.forEach((row, ri) => {
    const rowH = Math.max(...row.map((t) => t.h));
    row.forEach((t, ci) => {
      const x = pad + ci * (colW + gap);
      const tx = x + (colW - t.w) / 2, ty = y + caption + (rowH - t.h) / 2;
      const mark = t.status === 'fail' ? '#c2410c' : t.status === 'warn' ? '#a16207' : '#3f7d58';
      body += `<circle cx="${fmt(x + 5)}" cy="${fmt(y + 12)}" r="4" fill="${mark}"/>`;
      body += `<text x="${fmt(x + 16)}" y="${fmt(y + 16)}" font-family="Menlo, Consolas, monospace" font-size="13" fill="${ink}">${esc(t.label)}</text>`;
      if (t.sub) body += stacked
        ? `<text x="${fmt(x + 16)}" y="${fmt(y + 32)}" font-family="Menlo, Consolas, monospace" font-size="11" fill="${muted}">${esc(t.sub)}</text>`
        : `<text x="${fmt(x + colW)}" y="${fmt(y + 16)}" text-anchor="end" font-family="Menlo, Consolas, monospace" font-size="11" fill="${muted}">${esc(t.sub)}</text>`;
      body += `<rect x="${fmt(tx - 1)}" y="${fmt(ty - 1)}" width="${fmt(t.w + 2)}" height="${fmt(t.h + 2)}" fill="none" stroke="#d9d5cc" stroke-width="1"/>`;
      body += `<svg x="${fmt(tx)}" y="${fmt(ty)}" width="${fmt(t.w)}" height="${fmt(t.h)}" viewBox="0 0 ${fmt(t.vbW ?? t.width)} ${fmt(t.vbH ?? t.height)}"${t.filter ? ` filter="url(#${t.filter})"` : ''}>${scoped(t.svg, `t${ri}-${ci}`)}</svg>`;
    });
    y += caption + rowH + gap;
  });
  const W = pad * 2 + cols * colW + (cols - 1) * gap, H = y - gap + pad;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(W)}" height="${fmt(H)}" viewBox="0 0 ${fmt(W)} ${fmt(H)}"><defs>${FILTERS}</defs><rect width="100%" height="100%" fill="${background}"/>${body}</svg>`, width: W, height: H };
}

// Colour-vision and greyscale views as SVG filters, computed in linear RGB like
// the gate does (Machado et al. 2009, severity 1.0; Rec. 709 luminance).
const cm = (id, m) => `<filter id="${id}" color-interpolation-filters="linearRGB" x="0" y="0" width="100%" height="100%"><feColorMatrix type="matrix" values="${m.join(' ')}"/></filter>`;
export const FILTERS = [
  cm('fig-gray', [0.2126, 0.7152, 0.0722, 0, 0, 0.2126, 0.7152, 0.0722, 0, 0, 0.2126, 0.7152, 0.0722, 0, 0, 0, 0, 0, 1, 0]),
  cm('fig-protan', [0.152286, 1.052583, -0.204868, 0, 0, 0.114503, 0.786281, 0.099216, 0, 0, -0.003882, -0.048116, 1.051998, 0, 0, 0, 0, 0, 1, 0]),
  cm('fig-deutan', [0.367322, 0.860646, -0.227968, 0, 0, 0.280085, 0.672501, 0.047413, 0, 0, -0.01182, 0.04294, 0.968881, 0, 0, 0, 0, 0, 1, 0]),
  cm('fig-tritan', [1.255528, -0.076749, -0.178779, 0, 0, -0.078411, 0.930809, 0.147602, 0, 0, 0.004733, 0.691367, 0.3039, 0, 0, 0, 0, 0, 1, 0]),
].join('');

// The review sheet for one rendered figure. `px` converts figure units to CSS px.
export function reviewSvg({ svg, width, height, unit, dense, name, medium, style, status }) {
  const px = unit === 'pt' ? 96 / 72 : 1;
  const w = width * px, h = height * px;
  const base = { svg, width: w, height: h, vbW: width, vbH: height };
  // Zoom: the densest region at 3x, cropped by a nested viewBox.
  const zw = Math.min(width, Math.max(width / 3, 80 / px)), zh = Math.min(height, zw * 0.62);
  const zx = Math.min(Math.max(0, (dense?.x ?? width / 2) - zw / 2), width - zw), zy = Math.min(Math.max(0, (dense?.y ?? height / 2) - zh / 2), height - zh);
  const zoom = Math.min(3, 760 / (zw * px));
  const tiles = [
    { ...base, label: `final size · ${fmt(width / (unit === 'pt' ? 2.8346 : 3.7795), 1)} mm wide`, sub: `${medium} · ${style}`, status },
    { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(zx)} ${fmt(zy)} ${fmt(zw)} ${fmt(zh)}">${inner(svg)}</svg>`, width: zw * px * zoom, height: zh * px * zoom, vbW: zw * px * zoom, vbH: zh * px * zoom, label: `densest area · ${fmt(zoom, 1)}×`, sub: 'check small text and line joins', status, nested: true },
    { ...base, label: 'greyscale print', sub: 'categories must still differ', filter: 'fig-gray', status },
    { ...base, label: 'protanopia', sub: 'red-blind simulation', filter: 'fig-protan', status },
    { ...base, label: 'deuteranopia', sub: 'green-blind simulation', filter: 'fig-deutan', status },
    { ...base, label: 'tritanopia', sub: 'blue-blind simulation', filter: 'fig-tritan', status },
  ];
  // the zoom tile carries its own nested <svg>, so wrap it to survive scoping
  tiles[1].svg = `<svg xmlns="http://www.w3.org/2000/svg"><svg x="0" y="0" width="${fmt(tiles[1].width)}" height="${fmt(tiles[1].height)}" viewBox="${fmt(zx)} ${fmt(zy)} ${fmt(zw)} ${fmt(zh)}">${inner(svg)}</svg></svg>`;
  return sheetSvg(tiles, { columns: w > 520 ? 1 : 2, title: `Review · ${name}`, maxTileWidth: 900 });
}
