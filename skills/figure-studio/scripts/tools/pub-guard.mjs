#!/usr/bin/env node
// Publication-track guard: every v2 example and v1 pattern rendered in the
// fixed-size media (journal column, thesis, slide, social card, document),
// hashed. Screen-track work (web.interactive scoring, legends, the product
// styles) must leave every one of these byte-identical.
//
//   node scripts/tools/pub-guard.mjs           record scripts/test/snapshots-pub.json
//   node scripts/tools/pub-guard.mjs --check   list drift against the record
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { produce } from '../lib/engine.mjs';
import { ASSETS_DIR } from '../lib/store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PUB_FILE = path.join(here, '..', 'test', 'snapshots-pub.json');

// Medium → the two styles it lists first, so each medium is proved in a
// science/engineering style and in a second family.
export const PUB_MEDIA = {
  'paper.nature.double': ['journal-plain', 'ml-paper-pastel'],
  'thesis.cn': ['print-grayscale', 'cn-thesis'],
  'slide.16x9': ['editorial-hairline', 'sketch-marker'],
  'social.xhs': ['sketch-marker', 'notebook'],
  'doc.wide': ['editorial-hairline', 'swiss-grid'],
};

const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

export function renderPub() {
  const out = {};
  const v2dir = path.join(ASSETS_DIR, 'examples', 'v2');
  const v2 = readdirSync(v2dir).filter((f) => f.endsWith('.fig.json')).sort();
  const v1 = ['pipeline', 'layers', 'tree', 'cycle', 'compare'].map((n) => `${n}.fig.json`);
  const files = [...v2.map((f) => ['v2', path.join(v2dir, f)]), ...v1.map((f) => ['v1', path.join(ASSETS_DIR, 'examples', f)])];
  for (const [tag, file] of files) {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const name = `${tag}:${path.basename(file, '.fig.json')}`;
    for (const [medium, styles] of Object.entries(PUB_MEDIA)) {
      for (const style of styles) {
        const key = `${name}/${medium}/${style}`;
        try {
          const p = produce(raw, { style, medium, cjk: false, seed: 1 });
          out[key] = p.rendered ? { svg: hash(p.rendered.svg), status: p.status, size: `${Math.round(p.result.scene.width)}x${Math.round(p.result.scene.height)}` } : { svg: null, status: p.status };
        } catch (err) { out[key] = { svg: null, status: 'error', error: String(err.message).slice(0, 120) }; }
      }
    }
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const now = renderPub();
  if (process.argv.includes('--check')) {
    const rec = JSON.parse(readFileSync(PUB_FILE, 'utf8'));
    const drift = Object.keys(rec).filter((k) => rec[k].svg !== now[k]?.svg);
    for (const k of drift) console.log(`${k}  ${rec[k].size} -> ${now[k]?.size} (${rec[k].status} -> ${now[k]?.status})`);
    console.log(`${drift.length} of ${Object.keys(rec).length} drifted`);
    process.exit(drift.length ? 1 : 0);
  }
  writeFileSync(PUB_FILE, JSON.stringify(now, null, 1) + '\n');
  console.log(`recorded ${Object.keys(now).length} publication renderings`);
}
