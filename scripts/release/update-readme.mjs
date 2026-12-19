#!/usr/bin/env node
// Rewrites the <!-- DOWNLOAD:<skill>:start --> ... <!-- DOWNLOAD:<skill>:end -->
// blocks in README.md, README.zh-CN.md, and README.ja-JP.md so they always advertise the
// most recently published version of each skill.
//
// IMPORTANT: the version source is the latest *git tag* for that skill
// (`<skill>-v<semver>`), NOT skills/<name>/manifest.json. The manifest is
// the "version under development"; the README must point at what users
// can actually download right now. Otherwise bumping a manifest before
// cutting a release would produce a 404 download link in the README.
//
// Idempotent: running it twice in a row produces no diff.
//
// Usage:
//   node scripts/release/update-readme.mjs           # rewrite localized READMEs
//   node scripts/release/update-readme.mjs --check   # exit 1 if anything would change
//   node scripts/release/update-readme.mjs --repo ConardLi/garden-skills

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {
  REPO_ROOT,
  loadAllManifests,
  buildTag,
  zipName,
  lastTagFor,
  releaseTagsPointingAt,
  parseTag,
} from "./lib/skills.mjs";

const DEFAULT_REPO = "ConardLi/garden-skills";

const FILES = [
  { path: path.join(REPO_ROOT, "README.md"), lang: "en" },
  { path: path.join(REPO_ROOT, "README.zh-CN.md"), lang: "zh" },
  { path: path.join(REPO_ROOT, "README.ja-JP.md"), lang: "ja" },
];

const COPY = {
  en: { label: "Download v%V .zip", unreleased: "_(no release yet — coming soon)_" },
  zh: { label: "下载 v%V .zip", unreleased: "_（暂未发布）_" },
  ja: { label: "Download v%V .zip", unreleased: "_（まだリリースされていません）_" },
};

// Per-skill block is intentionally a single inline link — appended to the
// existing "Links:" / "链接：" row of each skill section. All other install
// flavours (npx, marketplace, manual copy, submodule) live in the unified
// Install section below.
//
// The URL points at the pinned zip for the latest published version (read
// from the latest git tag for this skill). Skills that have never been
// released get a placeholder so the marker still round-trips cleanly.
function buildBlock(skill, version, repo, lang) {
  if (!version) return COPY[lang].unreleased;
  const tag = buildTag(skill, version);
  const zip = zipName(skill, version);
  const url = `https://github.com/${repo}/releases/download/${tag}/${zip}`;
  const label = COPY[lang].label.replace("%V", version);
  return `[${label}](${url})`;
}

// Resolves the version a README should advertise for a given skill.
// Returns the semver string from the latest `<skill>-v<semver>` tag, or
// null if the skill has never been tagged.
function publishedVersionFor(skillName) {
  const tag = lastTagFor(skillName);
  if (!tag) return null;
  const parsed = parseTag(tag);
  return parsed?.version ?? null;
}

// The inner body of a skill's DOWNLOAD block in existing content, or null
// when the marker is absent.
function currentBlock(content, skill) {
  const re = new RegExp(
    `<!--\\s*DOWNLOAD:${escapeRe(skill)}:start\\s*-->([\\s\\S]*?)<!--\\s*DOWNLOAD:${escapeRe(skill)}:end\\s*-->`,
  );
  const m = re.exec(content);
  return m ? m[1] : null;
}

// Versions a README block is allowed to advertise in --check mode.
//
// A release commit freezes its README before its `<skill>-v*` tags are
// created and pushed, so the tag set CI resolves depends on when the
// checkout fetched. To keep the check deterministic, the block may point at
// the latest published tag, the previously published one (newest tag that
// does not point at HEAD), a release tag pointing at HEAD (in flight — its
// assets are not up yet, so the previous link is equally correct), or the
// manifest version (covers the window where the tag push has not landed yet
// but the README already advertises the in-flight release). null is only
// acceptable while the skill has no visible release tag at all.
function acceptedVersionsFor(skillName, manifestVersion, inFlight) {
  const atHead = inFlight.get(skillName) ?? new Set();
  const versions = new Set();
  const latest = lastTagFor(skillName);
  const previous = lastTagFor(skillName, { exclude: atHead });
  // No previously published version (never tagged, or only an in-flight
  // first release): the "coming soon" placeholder is also correct.
  if (previous === null) versions.add(null);
  for (const tag of [latest, previous, ...atHead]) {
    if (!tag) continue;
    const v = parseTag(tag)?.version;
    if (v !== undefined) versions.add(v);
  }
  versions.add(manifestVersion);
  return versions;
}

function rewrite(content, blocks) {
  let out = content;
  for (const [skill, body] of Object.entries(blocks)) {
    const re = new RegExp(
      `(<!--\\s*DOWNLOAD:${escapeRe(skill)}:start\\s*-->)([\\s\\S]*?)(<!--\\s*DOWNLOAD:${escapeRe(skill)}:end\\s*-->)`,
      "g",
    );
    if (!re.test(out)) {
      console.warn(`[readme] WARNING: no DOWNLOAD marker found for "${skill}"`);
      continue;
    }
    out = out.replace(
      new RegExp(
        `(<!--\\s*DOWNLOAD:${escapeRe(skill)}:start\\s*-->)([\\s\\S]*?)(<!--\\s*DOWNLOAD:${escapeRe(skill)}:end\\s*-->)`,
        "g",
      ),
      (_m, start, _mid, end) => `${start}${body}${end}`,
    );
  }
  return out;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseArgs(argv) {
  const args = { check: false, repo: process.env.GITHUB_REPOSITORY || DEFAULT_REPO };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") args.check = true;
    else if (a === "--repo") args.repo = argv[++i];
    else if (a === "--help" || a === "-h") args.help = true;
    else throw new Error(`Unknown arg: ${a}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log("Usage: update-readme.mjs [--check] [--repo owner/repo]");
    return;
  }

  const manifests = await loadAllManifests();
  // Release tags pointing at HEAD mark versions whose release is in flight;
  // resolved once, like the published versions below.
  const inFlight = args.check ? releaseTagsPointingAt("HEAD") : new Map();
  // Resolve the published version for each skill ONCE here, so we don't
  // shell out to git per-file.
  const published = manifests.map((m) => ({
    name: m.name,
    manifestVersion: m.manifest.version,
    publishedVersion: publishedVersionFor(m.name),
    acceptedVersions: args.check
      ? acceptedVersionsFor(m.name, m.manifest.version, inFlight)
      : null,
  }));
  console.log(`[readme] repo=${args.repo}  skills=${manifests.length}`);
  for (const p of published) {
    const note =
      p.publishedVersion === null
        ? "no tag yet"
        : p.publishedVersion === p.manifestVersion
          ? `v${p.publishedVersion}`
          : `v${p.publishedVersion} (manifest=${p.manifestVersion}, awaiting release)`;
    console.log(`[readme]   ${p.name}: ${note}`);
  }

  let drift = false;
  for (const file of FILES) {
    const original = await readFile(file.path, "utf8");
    const blocks = Object.fromEntries(
      published.map((p) => {
        let version = p.publishedVersion;
        if (args.check) {
          // Keep the advertised version when it already names an accepted
          // one (published, previously published, or in flight); otherwise
          // rewrite to the published version so the drift report still
          // shows the intended fix.
          const current = currentBlock(original, p.name);
          if (current !== null) {
            for (const v of p.acceptedVersions) {
              if (buildBlock(p.name, v, args.repo, file.lang) === current) {
                version = v;
                break;
              }
            }
          }
        }
        return [
          p.name,
          buildBlock(p.name, version, args.repo, file.lang),
        ];
      }),
    );
    const updated = rewrite(original, blocks);

    if (updated === original) {
      console.log(`[readme] ${path.relative(REPO_ROOT, file.path)}: up-to-date`);
      continue;
    }
    drift = true;
    if (args.check) {
      console.error(
        `[readme] ${path.relative(REPO_ROOT, file.path)}: OUT OF DATE (run \`node scripts/release/update-readme.mjs\`)`,
      );
    } else {
      await writeFile(file.path, updated, "utf8");
      console.log(`[readme] ${path.relative(REPO_ROOT, file.path)}: rewritten`);
    }
  }

  if (args.check && drift) process.exit(1);
}

main().catch((err) => {
  console.error(`[readme] ERROR: ${err.message}`);
  process.exit(1);
});
