// Entry point of the viewer's background engine (a Web Worker). The page never
// lays out on its own thread: it asks this worker for a style × medium and gets
// back plain data (SVG, element boxes, graph, checks) or an Office file.
//
// Messages in:  { id, op: 'produce', style, medium }
//               { id, op: 'export', style, medium, format: 'pptx' | 'drawio' | 'excalidraw' }
// Messages out: { id, ok: true, view, ms } | { id, ok: true, file: { ext, mime, data }, ms }
//               { id, ok: false, error }
// Pure JS: no document, window or storage.
import { createStudio } from './studio.mjs';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// The browser has a raw-deflate stream; PPTX entries are compressed with it when
// present and stored otherwise.
async function deflateAll(p, studio) {
  if (typeof CompressionStream !== 'function') return studio.exportFile(p, 'pptx');
  // exportPptx wants a synchronous deflate: collect entries first, compress them, then zip again.
  const raw = new Map();
  studio.exportFile(p, 'pptx', { deflate: (bytes) => { raw.set(raw.size, bytes); return null; } });
  const packed = [];
  for (const bytes of raw.values()) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    packed.push(new Uint8Array(await new Response(stream).arrayBuffer()));
  }
  let i = 0;
  return studio.exportFile(p, 'pptx', { deflate: () => packed[i++] });
}

export function serve(scope, data) {
  const studio = createStudio(data);
  scope.onmessage = async ({ data: m }) => {
    const t0 = now();
    try {
      const p = studio.produce(m.style, m.medium);
      if (m.op === 'produce') {
        scope.postMessage({ id: m.id, ok: true, view: studio.view(p), ms: Math.round(now() - t0) });
      } else if (m.op === 'export') {
        if (p.stage !== 'done') throw new Error(p.diagnostics.map((d) => d.message).join('\n'));
        const file = m.format === 'pptx' ? await deflateAll(p, studio) : studio.exportFile(p, m.format);
        const transfer = file.data instanceof Uint8Array ? [file.data.buffer] : [];
        scope.postMessage({ id: m.id, ok: true, file, ms: Math.round(now() - t0) }, transfer);
      } else throw new Error(`unknown op "${m.op}"`);
    } catch (err) {
      scope.postMessage({ id: m.id, ok: false, error: String(err?.message ?? err) });
    }
  };
}
