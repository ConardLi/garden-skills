// Schema v2 + v1 Unified Normalizer & Zero-Coordinate Guard.
// Dispatches Schema v2 documents (`schema: 2` or explicit `kind`) to the
// registered Diagram Family plugin while delegating pure `schema: 1` figures
// to `ir.mjs` so existing v1 structures & 56 golden snapshots have zero drift.
// Pure JS (Node + Browser).
import { normalizeFig as normalizeFigV1 } from '../lib/ir.mjs';

export const DIAGRAM_KINDS = [
  // Engineering families
  'architecture',
  'workflow',
  'sequence',
  'dataflow',
  'lifecycle',
  'erd',
  'class',
  'tree',
  'timeline',
  'waterfall',
  // 4 Scientific & analytical preserved families
  'pipeline',
  'layers',
  'cycle',
  'compare',
  // 4 Advanced research & conceptual families
  'multipanel',
  'c4',
  'quadrant',
  'mindmap',
];

export const ENGINEERING_KINDS = new Set([
  'architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle',
  'erd', 'class', 'tree', 'timeline', 'waterfall', 'c4',
]);

export const FORBIDDEN_COORDINATE_KEYS = new Set([
  'x', 'y', 'w', 'h', 'px', 'py', 'dx', 'dy', 'pos', 'position',
  'via', 'points', 'viewBox', 'color', 'colour', 'fill', 'stroke',
  'fontSize', 'fontFamily', 'labelAt', 'labelDx', 'labelDy', 'yOffset',
]);

export const ID_RE = /^[A-Za-z_][\w.:/-]*$/;

export const structDiag = (code, severity, subject, message, extra = {}) => ({
  code,
  severity,
  gate: 'struct',
  subject,
  message,
  ...extra,
});

// Map high-level engineering/architecture roles to underlying theme `KINDS`
// (`module`, `data`, `store`, `actor`, `decision`, `event`, `external`, `operator`, `artifact`)
export const ROLE_TO_THEME_KIND = {
  module: 'module',
  backend: 'module',
  service: 'module',
  worker: 'module',
  processor: 'module',
  container: 'module',
  component: 'module',
  system: 'module',
  frontend: 'data',
  client: 'data',
  ui: 'data',
  data: 'data',
  source: 'data',
  store: 'store',
  database: 'store',
  cache: 'store',
  storage: 'store',
  bus: 'event',
  messagebus: 'event',
  queue: 'event',
  stream: 'event',
  event: 'event',
  security: 'control',
  gateway: 'control',
  policy: 'control',
  auth: 'control',
  control: 'control',
  firewall: 'control',
  waf: 'control',
  iam: 'control',
  proxy: 'control',
  decision: 'decision',
  actor: 'actor',
  user: 'actor',
  person: 'actor',
  consumer: 'actor',
  external: 'external',
  cloud: 'external',
  infra: 'external',
  observability: 'artifact',
  artifact: 'artifact',
  ai: 'module',
  model: 'module',
  operator: 'operator',
};

// `semantics: 1` on a figure keeps the 0.1 mapping, where gateways, auth and
// policy were drawn as decision diamonds; everything else draws them as the
// guarded card they are (`control`).
const LEGACY_CONTROL = new Set(['security', 'gateway', 'policy', 'auth']);
export function mapRoleToKind(role, fallback = 'module', { legacy = false } = {}) {
  if (!role) return fallback;
  const key = String(role).toLowerCase();
  if (legacy && LEGACY_CONTROL.has(key)) return 'decision';
  return ROLE_TO_THEME_KIND[key] ?? fallback;
}

export function scanForbiddenCoordinates(obj, pathStr, out, { allowSizeToken = false } = {}) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => scanForbiddenCoordinates(item, `${pathStr}[${idx}]`, out, { allowSizeToken }));
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'sources' || k === 'metrics') continue; // metrics / sources may hold arbitrary user domain keys
    if (k === 'size' && allowSizeToken && typeof v === 'string' && ['sm', 'md', 'lg'].includes(v)) continue;
    if (k === 'size' || k === 'width' || k === 'height' || FORBIDDEN_COORDINATE_KEYS.has(k)) {
      out.push(structDiag(
        'struct/presentational-field',
        'error',
        pathStr,
        `"${k}" is a pixel/visual field and is forbidden in semantic source files. Declare logical roles, groups, mainPath, lanes or grid cells instead.`,
        { evidence: { field: k, path: pathStr }, fixes: [{ op: 'remove-field', target: pathStr, field: k }] },
      ));
      continue;
    }
    if (v && typeof v === 'object') {
      scanForbiddenCoordinates(v, `${pathStr}.${k}`, out, { allowSizeToken: allowSizeToken || k === 'items' });
    }
  }
}

export function normalizeSourcesList(sources, subject, out) {
  if (sources === undefined || sources === null) return [];
  if (!Array.isArray(sources)) {
    out.push(structDiag('struct/sources', 'error', subject, '"sources" must be an array of { path, lines?, symbol? } objects.'));
    return [];
  }
  const clean = [];
  for (const [i, s] of sources.entries()) {
    if (!s || typeof s !== 'object' || typeof s.path !== 'string' || !s.path.trim()) {
      out.push(structDiag('struct/source-path', 'error', `${subject}.sources[${i}]`, 'Each source entry requires a non-empty repo-relative "path".'));
      continue;
    }
    let lines = null;
    if (s.lines !== undefined) {
      if (!Array.isArray(s.lines) || s.lines.length !== 2 || !Number.isInteger(s.lines[0]) || !Number.isInteger(s.lines[1]) || s.lines[0] < 1 || s.lines[1] < s.lines[0]) {
        out.push(structDiag('struct/source-lines', 'error', `${subject}.sources[${i}]`, '"lines" must be [startLine, endLine] with 1 <= startLine <= endLine.', { evidence: { lines: s.lines } }));
        continue;
      }
      lines = [s.lines[0], s.lines[1]];
    }
    clean.push({
      path: s.path.trim(),
      ...(lines ? { lines } : {}),
      ...(typeof s.symbol === 'string' && s.symbol.trim() ? { symbol: s.symbol.trim() } : {}),
      // Code previews and links exist only after repo/verify.mjs checked them
      // against the pinned commit; hand-written ones are dropped.
      ...(s.verified === true && typeof s.snippet === 'string' ? { snippet: s.snippet } : {}),
      ...(s.verified === true && typeof s.href === 'string' && /^https:\/\//.test(s.href) ? { href: s.href } : {}),
      ...(s.verified === true ? { verified: true } : {}),
    });
  }
  return clean;
}

export function normalizeRepositoryField(repo, out) {
  if (!repo) return null;
  if (typeof repo !== 'object' || Array.isArray(repo)) {
    out.push(structDiag('struct/repository', 'error', 'fig.repository', '"repository" must be an object { url, revision, linkMode? }.'));
    return null;
  }
  const url = typeof repo.url === 'string' ? repo.url.trim() : '';
  const revision = typeof repo.revision === 'string' ? repo.revision.trim() : '';
  const linkMode = repo.linkMode ?? repo.link_mode ?? 'web';
  if (!url) {
    out.push(structDiag('repo/invalid-url', 'error', 'fig.repository.url', 'repository.url is required when repository metadata is declared.'));
  } else if (/\/\/[^/@]+@|[?&](?:token|access_token|password|secret|key)=/i.test(url)) {
    out.push(structDiag('repo/credential-leak', 'error', 'fig.repository.url', 'repository.url contains embedded credentials or secret tokens. Strip credentials immediately.', {
      fixes: [{ op: 'sanitize-url', target: 'repository.url' }],
    }));
  } else if (/^(?:\/|~|\.{1,2}\/|[A-Za-z]:\\)/.test(url)) {
    out.push(structDiag('repo/invalid-url', 'error', 'fig.repository.url', 'repository.url looks like a local filesystem path; provide the remote Git URL or https://local.repo/project with linkMode: "local-only".'));
  }
  if (revision && !/^[0-9a-f]{40}$/i.test(revision)) {
    out.push(structDiag('repo/invalid-revision', 'error', 'fig.repository.revision', 'repository.revision must be a full 40-character hexadecimal Git commit SHA.', {
      evidence: { got: revision },
      fixes: [{ op: 'pin-commit-sha', hint: 'run `git rev-parse HEAD` and paste the 40-char SHA' }],
    }));
  } else if (!revision) {
    out.push(structDiag('repo/invalid-revision', 'error', 'fig.repository.revision', 'repository.revision (40-char commit SHA) is required when repository is declared.'));
  }
  if (!['web', 'local-only'].includes(linkMode)) {
    out.push(structDiag('repo/invalid-link-mode', 'error', 'fig.repository.linkMode', 'repository.linkMode must be "web" or "local-only".'));
  }
  return {
    url,
    revision: revision.toLowerCase(),
    provider: repo.provider || null,
    linkMode: ['web', 'local-only'].includes(linkMode) ? linkMode : 'web',
  };
}

export function normalizeViews(rawViews, validIds, out) {
  if (!rawViews) return [];
  if (!Array.isArray(rawViews)) {
    out.push(structDiag('struct/views', 'error', 'fig.views', '"views" must be an array of { id, label, focus }.'));
    return [];
  }
  const views = [];
  const seen = new Set();
  for (const [i, v] of rawViews.entries()) {
    if (!v || typeof v !== 'object' || !v.id || !v.label || !Array.isArray(v.focus)) {
      out.push(structDiag('struct/view-shape', 'error', `fig.views[${i}]`, 'Each view needs "id", "label", and "focus" (array of element ids).'));
      continue;
    }
    if (seen.has(v.id)) {
      out.push(structDiag('struct/duplicate-view', 'warn', `fig.views[${i}]`, `Duplicate view id "${v.id}" ignored.`));
      continue;
    }
    seen.add(v.id);
    const missing = validIds ? v.focus.filter((fid) => !validIds.has(fid)) : [];
    if (missing.length) {
      out.push(structDiag('struct/view-unknown-focus', 'error', `view:${v.id}`, `View "${v.id}" focuses unknown element(s): ${missing.join(', ')}.`, {
        evidence: { missing },
        fixes: missing.map((m) => ({ op: 'remove-focus', target: `views.${v.id}`, id: m })),
      }));
      continue;
    }
    views.push({
      id: String(v.id),
      label: String(v.label).trim(),
      focus: [...v.focus],
      ...(typeof v.note === 'string' && v.note.trim() ? { note: v.note.trim() } : {}),
    });
  }
  return views;
}

export function inferKind(raw) {
  if (typeof raw?.kind === 'string') return raw.kind.trim();
  if (typeof raw?.pattern === 'string') return raw.pattern.trim();
  if (Array.isArray(raw?.participants) || Array.isArray(raw?.messages)) return 'sequence';
  if (Array.isArray(raw?.tables) || Array.isArray(raw?.entities)) return 'erd';
  if (Array.isArray(raw?.types) || Array.isArray(raw?.classes)) return 'class';
  if (Array.isArray(raw?.spans)) return 'waterfall';
  if (Array.isArray(raw?.lanes) && Array.isArray(raw?.events)) return 'timeline';
  if (Array.isArray(raw?.lanes)) return 'workflow';
  if (Array.isArray(raw?.states) && Array.isArray(raw?.transitions)) return 'lifecycle';
  if (Array.isArray(raw?.stages) || Array.isArray(raw?.flows)) return 'dataflow';
  if (Array.isArray(raw?.panels) && raw.panels.some((p) => p && typeof p === 'object' && p.figure)) return 'multipanel';
  if (Array.isArray(raw?.containers) || Array.isArray(raw?.systems)) return 'c4';
  if (raw?.quadrants || (raw?.xAxis && raw?.yAxis)) return 'quadrant';
  if (raw?.root && Array.isArray(raw?.root?.children || raw?.branches)) return 'mindmap';
  if (Array.isArray(raw?.boundaries) || Array.isArray(raw?.components)) return 'architecture';
  return 'pipeline';
}

export function isSchemaV1Only(raw) {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    && raw.schema === 1
    && raw.kind === undefined
    && !raw.boundaries && !raw.participants && !raw.tables && !raw.types
    && !raw.spans && !raw.lanes && !raw.states && !raw.stages
    && !raw.repository && !raw.views;
}

export function normalizeLegacyV1(raw) {
  return normalizeFigV1(raw);
}
