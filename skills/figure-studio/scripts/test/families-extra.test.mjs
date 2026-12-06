// Run with: node --test scripts/test/families-extra.test.mjs
// Fields that used to be parsed but not drawn, and the text-over-line gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { produce } from '../lib/engine.mjs';
import { textOverDecor } from '../lib/check.mjs';
import { rectsOverlap } from '../lib/util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const v2 = (k) => JSON.parse(readFileSync(path.join(here, '..', '..', 'assets', 'examples', 'v2', `${k}.fig.json`), 'utf8'));
const errors = (p) => p.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

test('timeline: links are routed between cards, and a labelled link gets room for its label', () => {
  const f = v2('timeline');
  f.links = [{ from: 'deploy', to: 'alert', label: 'causes' }, ['alert', 'page'], ['page', 'rollback', 'decides']];
  for (const [style, medium] of [['editorial-hairline', 'web.interactive'], ['sketch-marker', 'doc.wide'], ['whiteboard', 'doc.wide'], ['console-dark', 'doc.inline']]) {
    const p = produce(f, { style, medium, cjk: false });
    assert.notEqual(p.status, 'fail', `${style} @ ${medium}: ${errors(p)}`);
    const edges = p.result.scene.edges;
    assert.equal(edges.length, 3);
    for (const e of edges) assert.ok(e.points.length >= 2);
    const labelled = edges.filter((e) => e.labelBox);
    assert.equal(labelled.length, 2);
    for (const e of labelled) for (const n of p.result.scene.nodes) assert.ok(!rectsOverlap(e.labelBox.rect, n, 0), `${style}: label of ${e.id} on ${n.id}`);
  }
  const bad = produce({ ...f, links: [['deploy', 'nowhere']] }, { style: 'editorial-hairline', medium: 'web.interactive' });
  assert.ok(errors(bad).includes('struct/dangling-edge'));
  // Without links nothing changes: the snapshot tests cover that byte for byte.
});

test('class: package groups types into frames and keeps the hierarchy reading downwards', () => {
  const f = v2('class');
  const pk = { Animal: 'domain', Duck: 'domain', Fish: 'domain', Swimmer: 'domain', Zoo: 'app', Keeper: 'app' };
  for (const t of f.types) t.package = pk[t.id];
  for (const style of ['editorial-hairline', 'sketch-marker', 'console-dark']) {
    const p = produce(f, { style, medium: 'doc.wide', cjk: false });
    assert.notEqual(p.status, 'fail', `${style}: ${errors(p)}`);
    const groups = p.result.scene.groups;
    assert.deepEqual(groups.map((g) => [g.label, g.boundaryType]), [['domain', 'package'], ['app', 'package']]);
    const at = new Map(p.result.scene.nodes.map((n) => [n.id, n]));
    for (const g of groups) for (const id of g.memberIds) {
      const n = at.get(id);
      assert.ok(n.x >= g.x && n.y >= g.y && n.x + n.w <= g.x + g.w + 0.5 && n.y + n.h <= g.y + g.h + 0.5, `${id} inside ${g.label}`);
    }
    assert.ok(at.get('Animal').y < at.get('Duck').y, 'base class above subclass');
  }
  const loose = v2('class');
  loose.types[0].package = 'core';
  const p = produce(loose, { style: 'editorial-hairline', medium: 'web.interactive', cjk: false });
  assert.equal(p.status === 'fail', false, errors(p).join());
  assert.equal(p.result.scene.groups.length, 1, 'types without a package stay outside any frame');
});

test('gates: text crossed by a drawn rule is an error', () => {
  const scene = {
    decors: [{ kind: 'line', a: [0, 50], b: [200, 50] }, { kind: 'line', a: [150, 0], b: [150, 30], dash: [2, 3] }],
    texts: [{ id: 'axis', rect: { x: 10, y: 40, w: 60, h: 20 } }, { id: 'clear', rect: { x: 10, y: 70, w: 60, h: 20 } }],
    groups: [{ id: 'g', titleRect: { x: 140, y: 5, w: 30, h: 14 } }],
    edges: [], notes: [],
  };
  assert.deepEqual(textOverDecor(scene).map((c) => [c.subject, c.decor]), [['text:axis', 'solid'], ['group:g', 'dashed']]);
  // Touching the edge of a text box is not crossing it.
  assert.deepEqual(textOverDecor({ decors: [{ kind: 'line', a: [0, 40], b: [200, 40] }], texts: [{ id: 't', rect: { x: 10, y: 40, w: 60, h: 20 } }] }), []);
});
