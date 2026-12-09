// Brand marks: carried by the figure, fetched into a project file, never bundled.
// Run with: node --test scripts/test/brands.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { produce } from '../lib/engine.mjs';
import { pickBrandMarks, resolveBrandMark, BUILTIN_MARKS } from '../core/brand-marks.mjs';

const MARK = { title: 'Acme Bus', hex: '0F766E', path: 'M4 4h16v16H4z', aliases: ['acmebus'] };
const arch = (brands, extra = {}) => ({
  schema: 2, kind: 'architecture', title: 'Brands', lang: 'en',
  components: brands.map((b, i) => ({ id: `c${i}`, label: `Part ${i}`, role: 'service', brand: b })),
  connections: brands.slice(1).map((_, i) => [`c${i}`, `c${i + 1}`]),
  ...extra,
});
const codes = (p) => p.diagnostics.filter((d) => d.code.startsWith('brand/'));

test('a mark the figure carries is drawn; one it names but lacks is reported, not silently dropped', () => {
  const p = produce(arch(['acme-bus', 'aws', 'nosuchbrand'], { brandMarks: { 'acme-bus': MARK } }), { medium: 'web.interactive', style: 'product-light' });
  assert.equal(p.status, 'pass');
  const node = (id) => p.result.scene.nodes.find((n) => n.id === id);
  assert.equal(node('c0').brandMark?.id, 'acme-bus');
  assert.equal(node('c1').brandMark?.id, 'aws', 'built-in drawing');
  assert.equal(node('c2').brandMark, null);
  assert.ok(node('c2').roleIcon, 'the box keeps its role icon');
  assert.match(p.rendered.svg, /data-brand="acme-bus"/);
  const miss = codes(p);
  assert.equal(miss.length, 1);
  assert.equal(miss[0].code, 'brand/not-found');
  assert.equal(miss[0].severity, 'warn');
  assert.deepEqual(miss[0].fixes[0], { op: 'add-brand', command: 'fig brands add nosuchbrand' });
});

test('a mark that is not plain path data is refused, so no markup reaches the page', () => {
  const bad = { title: 'x', hex: '000000', path: 'M0 0"/><script>alert(1)</script><path d="' };
  const p = produce(arch(['evil'], { brandMarks: { evil: bad, pale: { title: 'p', hex: 'zz', path: 'M0 0z' } } }), { medium: 'web.interactive', style: 'product-light' });
  assert.ok(!/<script>/.test(p.rendered.svg));
  assert.deepEqual(codes(p).map((d) => d.code).sort(), ['brand/invalid-mark', 'brand/invalid-mark', 'brand/not-found']);
});

test('panels and drill-down figures draw with the parent figure\'s marks, reported once', () => {
  const panel = (id) => ({ id, title: id, figure: { kind: 'architecture', components: [{ id: 'a', label: 'Alpha', brand: 'acmebus' }, { id: 'b', label: 'Beta' }], connections: [['a', 'b']] } });
  const mp = produce({ schema: 2, kind: 'multipanel', title: 'P', lang: 'en', panels: [panel('p1'), panel('p2')], brandMarks: { 'acme-bus': MARK } }, { medium: 'web.interactive', style: 'product-light' });
  assert.equal(mp.status, 'pass');
  assert.equal((mp.rendered.svg.match(/class="fig-brand" data-brand="acme-bus"/g) ?? []).length, 2);
  assert.equal(codes(mp).length, 0);
  const lost = produce({ schema: 2, kind: 'multipanel', title: 'P', lang: 'en', panels: [panel('p1'), panel('p2')] }, { medium: 'web.interactive', style: 'product-light' });
  assert.equal(codes(lost).length, 1, 'one warning for the name, not one per panel');
  const c4 = produce({ schema: 2, kind: 'c4', title: 'C', lang: 'en', brandMarks: { 'acme-bus': MARK },
    components: [{ id: 'sys', label: 'System', drilldown: 'inner' }, { id: 'u', label: 'User', role: 'user' }], connections: [['u', 'sys']],
    subfigures: { inner: { kind: 'architecture', title: 'Inner', components: [{ id: 'x', label: 'Bus', brand: 'acme-bus' }, { id: 'y', label: 'Y' }], connections: [['x', 'y']] } } },
  { medium: 'web.interactive', style: 'product-light' });
  if (c4.subruns?.inner) assert.match(c4.subruns.inner.svg, /data-brand="acme-bus"/);
});

test('only the marks a figure names travel with it', () => {
  const raw = arch(['postgres']);
  const out = pickBrandMarks(raw, { postgresql: { title: 'PostgreSQL', hex: '4169E1', path: 'M0 0h24v24z', aliases: ['postgres'] }, redis: { title: 'Redis', hex: 'FF4438', path: 'M0 0h24z' } });
  assert.deepEqual(Object.keys(out.brandMarks), ['postgresql']);
  assert.equal(pickBrandMarks(arch([]), { redis: {} }).brandMarks, undefined);
  assert.equal(resolveBrandMark('Amazon-Web-Services')?.id, 'aws');
  assert.ok(BUILTIN_MARKS.length <= 20, 'only our own drawings are built in');
});

// A tiny stand-in for the simple-icons package, so the command line is tested offline.
function fakeSimpleIcons(root) {
  mkdirSync(path.join(root, 'data'), { recursive: true });
  mkdirSync(path.join(root, 'icons'), { recursive: true });
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'simple-icons', version: '16.28.0' }));
  const icons = [
    { title: 'PostgreSQL', slug: 'postgresql', hex: '4169E1', source: 'https://wiki.postgresql.org' },
    { title: 'Apache Kafka', slug: 'apachekafka', hex: '231F20', source: 'https://kafka.apache.org', license: { type: 'Apache-2.0' } },
    { title: 'Redis', slug: 'redis', hex: 'FF4438', source: 'https://redis.io' },
  ];
  writeFileSync(path.join(root, 'data', 'simple-icons.json'), JSON.stringify(icons));
  for (const i of icons) writeFileSync(path.join(root, 'icons', `${i.slug}.svg`), `<svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>${i.title}</title><path d="M0 0h24v24H0z"/></svg>`);
}

test('cli: brands are fetched once into the project file, typos get suggestions, offline still delivers', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fs-brands-'));
  const prev = process.env.FIG_CACHE_DIR;
  process.env.FIG_CACHE_DIR = path.join(dir, 'cache');
  try {
    const pkg = path.join(dir, 'pkg');
    fakeSimpleIcons(pkg);
    const bs = await import('../lib/brand-source.mjs');
    const r = await bs.addBrands(['postgres', 'kafka', 'aws', 'postgress'], { dir, from: pkg, offline: true });
    assert.deepEqual(r.added.map((a) => a.id), ['postgresql', 'apachekafka']);
    assert.deepEqual(r.drawn.map((a) => a.id), ['aws']);
    assert.deepEqual(r.missing, [{ name: 'postgress', suggestions: ['postgresql'] }]);
    const file = JSON.parse(readFileSync(path.join(dir, 'fig-brands.json'), 'utf8'));
    assert.equal(file.marks.apachekafka.license, 'Apache-2.0');
    assert.deepEqual(file.marks.postgresql.aliases.includes('postgres'), true);
    // From now on the cache answers; the figure gets only what it names.
    const { raw, report } = await bs.attachBrands(arch(['PostgreSQL', 'redis']), dir, { offline: true });
    assert.deepEqual(Object.keys(raw.brandMarks).sort(), ['postgresql', 'redis']);
    assert.deepEqual(report.fetched, ['redis']);
    assert.equal(produce(raw, { medium: 'web.interactive', style: 'product-light' }).diagnostics.filter((d) => d.code === 'brand/not-found').length, 0);
    // No cache, no network (a fresh process, so nothing is remembered): still delivered, with a warning.
    const other = mkdtempSync(path.join(tmpdir(), 'fs-brands-off-'));
    const script = `const bs = await import(${JSON.stringify(new URL('../lib/brand-source.mjs', import.meta.url).href)});
      const off = await bs.attachBrands({ components: [{ id: 'a', brand: 'mysql' }] }, ${JSON.stringify(other)}, { offline: true });
      console.log(JSON.stringify(off.report));`;
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, FIG_CACHE_DIR: path.join(dir, 'empty') }, encoding: 'utf8' });
    const offReport = JSON.parse(out.stdout);
    assert.match(offReport.note, /not reachable/);
    assert.equal(offReport.missing[0].name, 'mysql');
    assert.ok(!existsSync(path.join(other, 'fig-brands.json')), 'nothing written when nothing was found');
    rmSync(other, { recursive: true, force: true });
  } finally {
    if (prev === undefined) delete process.env.FIG_CACHE_DIR; else process.env.FIG_CACHE_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});
