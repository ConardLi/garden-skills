// A minimal ZIP writer: enough for OOXML packages. Entries are stored, or
// deflated when the caller supplies a raw-deflate function (zlib in Node,
// CompressionStream in a browser).
const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const utf8 = (s) => new TextEncoder().encode(s);

// files: [{ name, data: string | Uint8Array }]; returns Uint8Array.
export function zip(files, deflateRaw = null) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const u16 = (v) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
  // Fixed timestamp: the same input gives the same bytes.
  const time = u16(0), date = u16(((2026 - 1980) << 9) | (1 << 5) | 1);
  for (const f of files) {
    const name = utf8(f.name);
    const raw = typeof f.data === 'string' ? utf8(f.data) : f.data;
    const packed = deflateRaw && raw.length > 64 ? deflateRaw(raw) : null;
    const useDeflate = packed && packed.length < raw.length;
    const body = useDeflate ? packed : raw;
    const crc = crc32(raw);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(useDeflate ? 8 : 0), ...time, ...date, ...u32(crc), ...u32(body.length), ...u32(raw.length), ...u16(name.length), ...u16(0)];
    chunks.push(Uint8Array.from(head), name, body);
    central.push({ name, crc, packed: body.length, size: raw.length, method: useDeflate ? 8 : 0, offset });
    offset += head.length + name.length + body.length;
  }
  const start = offset;
  for (const c of central) {
    const rec = [...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(c.method), ...time, ...date, ...u32(c.crc), ...u32(c.packed), ...u32(c.size), ...u16(c.name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(c.offset)];
    chunks.push(Uint8Array.from(rec), c.name);
    offset += rec.length + c.name.length;
  }
  chunks.push(Uint8Array.from([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(central.length), ...u16(central.length), ...u32(offset - start), ...u32(start), ...u16(0)]));
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}
