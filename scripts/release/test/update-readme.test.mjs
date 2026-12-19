import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const scripts = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.com',
  GIT_COMMITTER_NAME: 'fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.com',
};

// DOWNLOAD block bodies mirror COPY in update-readme.mjs: en/ja share the
// English label, zh uses the localized one.
function readme(lang, inner) {
  return `# fixture (${lang})\n\n<!-- DOWNLOAD:demo-skill:start -->${inner}<!-- DOWNLOAD:demo-skill:end -->\n`;
}

function link(version) {
  return `[Download v${version} .zip](https://github.com/ConardLi/garden-skills/releases/download/demo-skill-v${version}/demo-skill-${version}.zip)`;
}

function writeReadmes(root, bodies) {
  writeFileSync(path.join(root, 'README.md'), readme('en', bodies.en));
  writeFileSync(path.join(root, 'README.zh-CN.md'), readme('zh', bodies.zh));
  writeFileSync(path.join(root, 'README.ja-JP.md'), readme('ja', bodies.ja));
}

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'garden-readme-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const release = path.join(root, 'scripts/release');
  mkdirSync(release, { recursive: true });
  cpSync(path.join(scripts, 'lib'), path.join(release, 'lib'), { recursive: true });
  cpSync(path.join(scripts, 'update-readme.mjs'), path.join(release, 'update-readme.mjs'));
  const skill = path.join(root, 'skills/demo-skill');
  mkdirSync(skill, { recursive: true });
  writeFileSync(path.join(skill, 'manifest.json'), JSON.stringify({
    name: 'demo-skill', version: '1.0.0', category: 'Testing',
    description: 'A fixture used to verify the README check.', compat: ['codex-cli'],
  }));
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: root, env: GIT_ENV, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('init', '-q', '-b', 'main');
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'fixture');
  };
  return {
    root,
    git,
    commit,
    setManifestVersion(version) {
      const p = path.join(skill, 'manifest.json');
      const m = JSON.parse(readFileSync(p, 'utf8'));
      m.version = version;
      writeFileSync(p, JSON.stringify(m));
    },
    check() {
      return spawnSync(process.execPath, ['scripts/release/update-readme.mjs', '--check'], { cwd: root, encoding: 'utf8' });
    },
    writeReadmes: (bodies) => writeReadmes(root, bodies),
    link,
  };
}

// A release commit freezes its README before the new <skill>-v* tag is
// pushed, so the block may still advertise the previously published version
// while the tag pointing at HEAD names the in-flight release.
test('check accepts the previous version while a release tag points at HEAD', t => {
  const f = fixture(t);
  f.writeReadmes({ en: f.link('1.0.0'), zh: `[下载 v1.0.0 .zip](https://github.com/ConardLi/garden-skills/releases/download/demo-skill-v1.0.0/demo-skill-1.0.0.zip)`, ja: f.link('1.0.0') });
  f.commit();
  f.git('tag', 'demo-skill-v1.0.0');
  f.setManifestVersion('1.1.0');
  f.commit();
  f.git('tag', 'demo-skill-v1.1.0');
  const result = f.check();
  assert.equal(result.status, 0, result.stderr);
});

// With no release in flight, a block advertising a version that is neither
// the latest tag nor the manifest version is still drift.
test('check still fails when the README is genuinely stale', t => {
  const f = fixture(t);
  f.writeReadmes({ en: f.link('0.9.0'), zh: `[下载 v0.9.0 .zip](https://github.com/ConardLi/garden-skills/releases/download/demo-skill-v0.9.0/demo-skill-0.9.0.zip)`, ja: f.link('0.9.0') });
  f.commit();
  f.git('tag', 'demo-skill-v1.0.0');
  const result = f.check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /README\.md: OUT OF DATE/);
});
