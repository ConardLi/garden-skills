// Git Repository Evidence Verifier (`--repo-root`).
// 1. Blocks credential leaks in repository URLs (`repo/credential-leak`)
// 2. Verifies 40-char commit SHA exists locally (`repo/commit-not-found`)
// 3. Verifies repo-relative POSIX paths without traversal or `.git/` (`repo/invalid-path`)
// 4. Verifies file blob exists at that commit & line intervals are in bounds (`repo/file-not-found`, `repo/lines-out-of-range`)
// 5. Optionally checks symbol presence (`repo/symbol-mismatch`) and extracts a safe code preview + GitHub/GitLab/Gitee web link!
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const FULL_SHA_RE = /^[0-9a-f]{40}$/i;
const CTRL_RE = /[\u0000-\u001f\u007f]/;
const MAX_BLOB_BYTES = 8 * 1024 * 1024;

const diag = (code, severity, subject, message, evidence = {}, fixes = []) => ({
  code,
  gate: 'struct',
  severity,
  subject,
  message,
  evidence,
  fixes,
});

export function parseRepoWebBase(rawUrl, explicitProvider = null) {
  const s = String(rawUrl ?? '').trim();
  if (!s) return null;
  if (/\/\/[^/@]+@|[?&](?:token|access_token|password|secret|key)=/i.test(s)) {
    return { credentialLeak: true };
  }
  // Support HTTPS or SSH (`git@github.com:org/repo.git`)
  let host = '', repoPath = '';
  const sshMatch = /^git@([^:]+):(.+?)(?:\.git)?\/?$/.exec(s);
  if (sshMatch) {
    host = sshMatch[1].toLowerCase();
    repoPath = sshMatch[2];
  } else {
    try {
      const u = new URL(s);
      if (u.username || u.password) return { credentialLeak: true };
      if (!['https:', 'http:'].includes(u.protocol)) return null;
      host = u.hostname.toLowerCase();
      repoPath = u.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
    } catch {
      return null;
    }
  }
  if (!host || !repoPath || repoPath.includes('..')) return null;
  let provider = explicitProvider;
  if (!provider) {
    if (host === 'github.com') provider = 'github';
    else if (host === 'gitlab.com' || host.includes('gitlab')) provider = 'gitlab';
    else if (host === 'gitee.com') provider = 'gitee';
  }
  return { host, repoPath, provider, baseHttps: `https://${host}/${repoPath}` };
}

export function buildSourceWebHref(parsedRepo, revision, filePath, lines = null) {
  if (!parsedRepo || parsedRepo.credentialLeak || !parsedRepo.provider) return null;
  const encPath = filePath.split('/').map(encodeURIComponent).join('/');
  const [s, e] = Array.isArray(lines) ? lines : [null, null];
  if (parsedRepo.provider === 'github') {
    const anchor = s ? (e && e !== s ? `#L${s}-L${e}` : `#L${s}`) : '';
    return `${parsedRepo.baseHttps}/blob/${revision}/${encPath}${anchor}`;
  }
  if (parsedRepo.provider === 'gitlab') {
    const anchor = s ? (e && e !== s ? `#L${s}-${e}` : `#L${s}`) : '';
    return `${parsedRepo.baseHttps}/-/blob/${revision}/${encPath}${anchor}`;
  }
  if (parsedRepo.provider === 'gitee') {
    const anchor = s ? (e && e !== s ? `#L${s}-${e}` : `#L${s}`) : '';
    return `${parsedRepo.baseHttps}/blob/${revision}/${encPath}${anchor}`;
  }
  return null;
}

function collectSourceOwners(raw) {
  if (!raw || typeof raw !== 'object') return [];
  const collections = ['nodes', 'components', 'participants', 'tables', 'entities', 'types', 'classes', 'states', 'events', 'spans', 'items', 'persons', 'systems', 'containers'];
  const owners = [];
  for (const col of collections) {
    if (!Array.isArray(raw[col])) continue;
    for (const item of raw[col]) {
      if (item && Array.isArray(item.sources) && item.sources.length) {
        owners.push({ id: item.id ?? 'unknown', collection: col, sources: item.sources });
      }
    }
  }
  return owners;
}

export function hasDeclaredEvidence(raw) {
  if (!raw || typeof raw !== 'object') return false;
  if (raw.repository || raw.meta?.repository) return true;
  return collectSourceOwners(raw).length > 0;
}

function runGit(repoRoot, args, input = undefined) {
  return spawnSync('git', ['--no-replace-objects', '-C', repoRoot, ...args], {
    input,
    encoding: 'utf8',
    maxBuffer: MAX_BLOB_BYTES * 2,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
  });
}

export function verifyRepositorySources(raw, repoRootInput) {
  const diagnostics = [];
  const enrichedByNode = new Map();
  if (!hasDeclaredEvidence(raw)) return { ok: true, diagnostics, enrichedByNode, repository: null };

  const repo = raw.repository ?? raw.meta?.repository ?? null;
  const owners = collectSourceOwners(raw);

  if (!repo) {
    diagnostics.push(diag('repo/repository-required', 'error', 'fig.repository', 'Element "sources" are declared, so top-level "repository" { url, revision } is required.', {}, [{ op: 'add-repository' }]));
    return { ok: false, diagnostics, enrichedByNode, repository: null };
  }

  const parsedUrl = parseRepoWebBase(repo.url, repo.provider);
  if (parsedUrl?.credentialLeak) {
    diagnostics.push(diag('repo/credential-leak', 'error', 'fig.repository.url', 'repository.url contains embedded credentials or secret query tokens. Remove all secrets before rendering.', {}, [{ op: 'sanitize-url', target: 'repository.url' }]));
    return { ok: false, diagnostics, enrichedByNode, repository: null };
  }
  const linkMode = repo.linkMode ?? repo.link_mode ?? 'web';
  if (!parsedUrl && linkMode === 'web') {
    diagnostics.push(diag('repo/invalid-url', 'error', 'fig.repository.url', 'repository.url must be a clean HTTPS or SSH Git remote URL (or set linkMode: "local-only").', { url: repo.url }, [{ op: 'set', target: 'repository.linkMode', value: 'local-only' }]));
    return { ok: false, diagnostics, enrichedByNode, repository: null };
  }

  const revision = String(repo.revision ?? '').trim().toLowerCase();
  if (!FULL_SHA_RE.test(revision)) {
    diagnostics.push(diag('repo/invalid-revision', 'error', 'fig.repository.revision', 'repository.revision must be a full 40-character commit SHA.', { revision: repo.revision }, [{ op: 'pin-commit-sha' }]));
    return { ok: false, diagnostics, enrichedByNode, repository: null };
  }

  if (!repoRootInput) {
    diagnostics.push(diag('repo/root-required', 'error', 'fig.repository', 'Source evidence is declared; pass --repo-root <dir> so Figure Studio can verify commit SHA, file paths and line ranges.', {}, [{ op: 'pass-flag', flag: '--repo-root .' }]));
    return { ok: false, diagnostics, enrichedByNode, repository: null };
  }

  const repoRoot = path.resolve(repoRootInput);
  if (!fs.existsSync(repoRoot)) {
    diagnostics.push(diag('repo/root-not-found', 'error', '--repo-root', `Repository directory "${repoRoot}" does not exist.`));
    return { ok: false, diagnostics, enrichedByNode, repository: null };
  }

  const commitCheck = runGit(repoRoot, ['cat-file', '-t', `${revision}^{commit}`]);
  if (commitCheck.error || commitCheck.status !== 0 || commitCheck.stdout.trim() !== 'commit') {
    diagnostics.push(diag('repo/commit-not-found', 'error', 'fig.repository.revision', `Commit "${revision}" was not found in repository "${repoRoot}".`, { revision }, [{ op: 'pin-commit-sha', hint: 'run `git rev-parse HEAD` inside --repo-root' }]));
    return { ok: false, diagnostics, enrichedByNode, repository: null };
  }

  const blobCache = new Map();
  const readBlobAtRevision = (relPath) => {
    if (blobCache.has(relPath)) return blobCache.get(relPath);
    const typeRes = runGit(repoRoot, ['cat-file', '-t', `${revision}:${relPath}`]);
    if (typeRes.status !== 0 || typeRes.stdout.trim() !== 'blob') {
      blobCache.set(relPath, { exists: false, type: typeRes.status === 0 ? typeRes.stdout.trim() : null });
      return blobCache.get(relPath);
    }
    const contentRes = runGit(repoRoot, ['cat-file', 'blob', `${revision}:${relPath}`]);
    if (contentRes.status !== 0) {
      blobCache.set(relPath, { exists: false });
      return blobCache.get(relPath);
    }
    const text = contentRes.stdout;
    const rawLines = text.length ? text.split(/\r\n|\n|\r/) : [];
    if (rawLines.length && /(?:$\r\n|\n|\r)$/.test(text) && rawLines[rawLines.length - 1] === '') rawLines.pop();
    const entry = { exists: true, lines: rawLines };
    blobCache.set(relPath, entry);
    return entry;
  };

  for (const owner of owners) {
    const verifiedList = [];
    for (const [si, src] of owner.sources.entries()) {
      const subject = `node:${owner.id}.sources[${si}]`;
      const p = String(src?.path ?? '').trim();
      if (!p || p.startsWith('/') || p.includes('\\') || CTRL_RE.test(p)) {
        diagnostics.push(diag('repo/invalid-path', 'error', subject, `Source path "${p}" must be a repo-relative POSIX path with forward slashes.`, { path: p }));
        continue;
      }
      const segs = p.split('/');
      if (segs.some((seg) => !seg || seg === '.' || seg === '..') || segs[0] === '.git') {
        diagnostics.push(diag('repo/invalid-path', 'error', subject, `Source path "${p}" cannot escape the repository or reference .git.`, { path: p }));
        continue;
      }
      const normPath = segs.join('/');
      const blob = readBlobAtRevision(normPath);
      if (!blob.exists) {
        diagnostics.push(diag('repo/file-not-found', 'error', subject, `"${normPath}" does not exist as a file at commit ${revision.slice(0, 8)}.`, { path: normPath, revision }, [{ op: 'fix-source-path', target: subject }]));
        continue;
      }

      let lines = null;
      let snippet = null;
      if (src.lines !== undefined) {
        if (!Array.isArray(src.lines) || src.lines.length !== 2 || !Number.isInteger(src.lines[0]) || !Number.isInteger(src.lines[1]) || src.lines[0] < 1 || src.lines[1] < src.lines[0]) {
          diagnostics.push(diag('repo/lines-out-of-range', 'error', subject, `"lines" must be [start, end] with 1 <= start <= end.`, { lines: src.lines }));
          continue;
        }
        const [startL, endL] = src.lines;
        if (endL > blob.lines.length) {
          diagnostics.push(diag('repo/lines-out-of-range', 'error', subject, `${normPath} has ${blob.lines.length} lines at ${revision.slice(0, 8)}, but source cites lines ${startL}–${endL}.`, { path: normPath, totalLines: blob.lines.length, cited: [startL, endL] }, [{ op: 'clamp-lines', maxLine: blob.lines.length }]));
          continue;
        }
        lines = [startL, endL];
        const sliceEnd = Math.min(endL, startL + 15);
        snippet = blob.lines.slice(startL - 1, sliceEnd).map((ln, idx) => `${String(startL + idx).padStart(4)} | ${ln.slice(0, 120)}`).join('\n')
          + (endL > sliceEnd ? `\n  ... (${endL - sliceEnd} more lines)` : '');
        if (src.symbol && typeof src.symbol === 'string') {
          const windowText = blob.lines.slice(Math.max(0, startL - 3), Math.min(blob.lines.length, endL + 2)).join('\n');
          if (!windowText.includes(src.symbol.trim())) {
            diagnostics.push(diag('repo/symbol-mismatch', 'warn', subject, `Symbol "${src.symbol}" was not found near ${normPath}:${startL}-${endL}.`, { symbol: src.symbol, path: normPath, lines }));
          }
        }
      } else {
        snippet = blob.lines.slice(0, 10).map((ln, idx) => `${String(1 + idx).padStart(4)} | ${ln.slice(0, 120)}`).join('\n');
      }

      const href = linkMode === 'web' ? buildSourceWebHref(parsedUrl, revision, normPath, lines) : null;
      verifiedList.push({
        path: normPath,
        ...(lines ? { lines } : {}),
        ...(src.symbol ? { symbol: src.symbol } : {}),
        ...(href ? { href } : {}),
        snippet,
        verified: true,
      });
    }
    enrichedByNode.set(owner.id, verifiedList);
  }

  const hasError = diagnostics.some((d) => d.severity === 'error');
  return {
    ok: !hasError,
    diagnostics,
    enrichedByNode,
    repository: {
      url: parsedUrl?.baseHttps ?? repo.url,
      revision,
      shortRevision: revision.slice(0, 8),
      provider: parsedUrl?.provider ?? null,
      linkMode,
    },
  };
}

export function attachVerifiedEvidenceToRaw(raw, verification) {
  if (!verification?.enrichedByNode?.size) return raw;
  const clone = JSON.parse(JSON.stringify(raw));
  if (verification.repository) clone.repository = verification.repository;
  const collections = ['nodes', 'components', 'participants', 'tables', 'entities', 'types', 'classes', 'states', 'events', 'spans', 'items', 'persons', 'systems', 'containers'];
  for (const col of collections) {
    if (!Array.isArray(clone[col])) continue;
    for (const item of clone[col]) {
      if (item?.id && verification.enrichedByNode.has(item.id)) {
        item.sources = verification.enrichedByNode.get(item.id);
      }
    }
  }
  return clone;
}
