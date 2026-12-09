#!/usr/bin/env node
// Maintainer tool: redraw styles/<id>/preview.svg and the snapshot hashes the
// tests compare against. Previews use Latin text only, so they are identical
// on every machine (the Chinese handwriting font is optional and not bundled).
// Schema 1 patterns go to test/snapshots.json; one schema 2 example per diagram
// kind (assets/examples/v2) goes to test/snapshots-v2.json, every style, on the
// web.interactive medium that schema 2 figures default to.
//
//   node scripts/tools/build-previews.mjs          # rewrite previews and hashes
//   node scripts/tools/build-previews.mjs --check  # exit 1 if anything would change
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { produce } from '../lib/engine.mjs';
import { listStyles, STYLES_DIR, ASSETS_DIR } from '../lib/store.mjs';

export const PREVIEW_MEDIUM = 'doc.wide';
export const PATTERN_FILES = ['pipeline', 'layers', 'tree', 'cycle', 'compare', 'agent', 'preview'];
const snapFile = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'test', 'snapshots.json');
const snapFileV2 = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'test', 'snapshots-v2.json');
export const V2_MEDIUM = 'web.interactive';
export const V2_DIR = path.join(ASSETS_DIR, 'examples', 'v2');
export const v2Kinds = () => readdirSync(V2_DIR).filter((f) => f.endsWith('.fig.json')).map((f) => f.slice(0, -'.fig.json'.length)).sort();
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

export function renderAll() {
  const out = { previews: {}, hashes: {} };
  for (const s of listStyles()) {
    for (const name of PATTERN_FILES) {
      const raw = JSON.parse(readFileSync(path.join(ASSETS_DIR, 'examples', `${name}.fig.json`), 'utf8'));
      const p = produce(raw, { style: s.id, medium: PREVIEW_MEDIUM, cjk: false, seed: 1 });
      out.hashes[`${s.id}/${name}`] = { svg: hash(p.rendered.svg), status: p.status };
      if (name === 'preview') out.previews[s.id] = p.rendered.svg;
    }
  }
  return out;
}

// Keyed kind/style so a layout change in one family reads as one block in the diff.
export function renderV2() {
  const hashes = {};
  for (const kind of v2Kinds()) {
    const raw = JSON.parse(readFileSync(path.join(V2_DIR, `${kind}.fig.json`), 'utf8'));
    for (const s of listStyles()) {
      const p = produce(raw, { style: s.id, medium: V2_MEDIUM, cjk: false, seed: 1 });
      const sc = p.result?.scene;
      hashes[`${kind}/${s.id}`] = {
        svg: p.rendered ? hash(p.rendered.svg) : null,
        status: p.status,
        size: sc ? `${Math.round(sc.width)}x${Math.round(sc.height)}` : null,
      };
    }
  }
  return hashes;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const check = process.argv.includes('--check');
  const { previews, hashes } = renderAll();
  const hashesV2 = renderV2();
  let changed = 0;
  for (const [id, svg] of Object.entries(previews)) {
    const file = path.join(STYLES_DIR, id, 'preview.svg');
    if (!existsSync(file) || readFileSync(file, 'utf8') !== svg) { changed++; if (!check) writeFileSync(file, svg); }
  }
  const next = JSON.stringify(hashes, null, 1) + '\n';
  if (!existsSync(snapFile) || readFileSync(snapFile, 'utf8') !== next) { changed++; if (!check) writeFileSync(snapFile, next); }
  const nextV2 = JSON.stringify(hashesV2, null, 1) + '\n';
  if (!existsSync(snapFileV2) || readFileSync(snapFileV2, 'utf8') !== nextV2) { changed++; if (!check) writeFileSync(snapFileV2, nextV2); }
  const failing = Object.entries({ ...hashes, ...hashesV2 }).filter(([, v]) => v.status !== 'pass').map(([k]) => k);
  console.log(`${Object.keys(previews).length} previews, ${Object.keys(hashes).length} + ${Object.keys(hashesV2).length} (schema 2) snapshots, ${changed} ${check ? 'would change' : 'written'}${failing.length ? `; not passing: ${failing.join(', ')}` : ''}`);
  if (check && changed) process.exit(1);
}
