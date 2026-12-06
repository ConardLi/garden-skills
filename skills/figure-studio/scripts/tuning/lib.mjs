// Shared helpers for the evaluation tools: walking run directories, reading
// the files an agent left behind, unzipping PPTX, and parsing transcripts.
// Zero dependencies; Node 18+.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EVALS_FILE = path.join(SKILL_DIR, 'evals', 'evals.json');

const SKIP_DIRS = new Set(['node_modules', '.git', '.cache']);
// Sub-directories that hold separate runs of the same eval (skill-creator layout).
const RUN_DIR_RE = /^(with_skill|without_skill|old_skill|new_skill|baseline|compare-[\w.-]+|run-\d+)$/;

export function walk(dir, out = []) {
  let entries = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

export function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

export function loadEvals(file = EVALS_FILE) {
  const doc = readJson(file);
  if (!doc || !Array.isArray(doc.evals)) throw new Error(`${file} has no "evals" array`);
  return doc;
}

const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Which directory under runRoot holds this eval? Accepts eval-<id>, eval-<id>-<anything>,
// <id>-<name>, <name>.
export function findEvalDir(runRoot, ev) {
  let names = [];
  try { names = readdirSync(runRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return null; }
  const id = String(ev.id);
  const want = [
    (n) => n === `eval-${id}`,
    (n) => n.startsWith(`eval-${id}-`),
    (n) => n === `${id}-${ev.name}` || n === `${id}_${ev.name}`,
    (n) => n === ev.name || slug(n) === slug(ev.name),
  ];
  for (const w of want) { const hit = names.find(w); if (hit) return path.join(runRoot, hit); }
  return null;
}

// Leaf runs under an eval dir: with_skill/run-1 etc., or the dir itself.
export function runLeaves(dir, config = null) {
  let subs = [];
  try { subs = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && RUN_DIR_RE.test(d.name)).map((d) => d.name); } catch { return []; }
  if (!subs.length) return [{ dir, config: config ?? 'run' }];
  return subs.flatMap((s) => runLeaves(path.join(dir, s), /^run-\d+$/.test(s) ? (config ?? 'run') : s));
}

// Everything the grader needs from one run.
export function collectRun(dir) {
  const files = walk(dir);
  const rel = (f) => path.relative(dir, f);
  const figFiles = files.filter((f) => /(^|[\\/])(fig|[^\\/]+\.fig)\.json$/.test(f) && !/\.layout\.json$/.test(f));
  const figs = figFiles.map((f) => ({ file: rel(f), raw: readJson(f) })).filter((x) => x.raw && typeof x.raw === 'object');
  const receipts = files.filter((f) => /\.receipt\.json$/.test(f)).map((f) => ({ file: rel(f), r: readJson(f) })).filter((x) => x.r && (x.r.tool === 'figure-studio' || x.r.status));
  const diffs = files.filter((f) => /\.diff\.json$/.test(f)).map((f) => ({ file: rel(f), r: readJson(f) })).filter((x) => x.r);
  const transcriptFile = files.find((f) => /(^|[\\/])transcript\.jsonl$/.test(f)) ?? files.find((f) => /(^|[\\/])transcript\.(md|txt)$/.test(f)) ?? null;
  const transcript = transcriptFile ? parseTranscript(readFileSync(transcriptFile, 'utf8'), transcriptFile.endsWith('.jsonl') ? 'jsonl' : 'md') : null;
  const timingFile = files.find((f) => /(^|[\\/])timing\.json$/.test(f));
  return { dir, files: files.map(rel), abs: files, figs, receipts, diffs, transcript, timing: timingFile ? readJson(timingFile) : null };
}

// ---------- zip (PPTX) ----------
export function unzip(buf) {
  const out = new Map();
  // End of central directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(local + 26), lExtraLen = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lNameLen + lExtraLen, local + 30 + lNameLen + lExtraLen + csize);
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// Connector binding measured from the file itself, not from what a tool reported.
export function bindingOf(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.pptx') {
    const parts = unzip(readFileSync(file));
    let total = 0, bound = 0;
    for (const [name, data] of parts) {
      if (!/^ppt\/slides\/slide\d+\.xml$/.test(name)) continue;
      for (const m of data.toString('utf8').matchAll(/<p:cxnSp\b[\s\S]*?<\/p:cxnSp>/g)) {
        total++;
        if (/<a:stCxn\b/.test(m[0]) && /<a:endCxn\b/.test(m[0])) bound++;
      }
    }
    return { format: 'pptx', connectors: total, bound, rate: total ? bound / total : null };
  }
  if (ext === '.drawio') {
    const xml = readFileSync(file, 'utf8');
    let total = 0, bound = 0;
    for (const m of xml.matchAll(/<mxCell\b([^>]*)>/g)) {
      if (!/\bedge="1"/.test(m[1])) continue;
      total++;
      if (/\bsource="[^"]+"/.test(m[1]) && /\btarget="[^"]+"/.test(m[1])) bound++;
    }
    return { format: 'drawio', connectors: total, bound, rate: total ? bound / total : null };
  }
  if (ext === '.excalidraw') {
    const doc = readJson(file);
    const arrows = (doc?.elements ?? []).filter((e) => e && !e.isDeleted && e.type === 'arrow');
    const bound = arrows.filter((a) => a.startBinding?.elementId && a.endBinding?.elementId).length;
    return { format: 'excalidraw', connectors: arrows.length, bound, rate: arrows.length ? bound / arrows.length : null };
  }
  return null;
}

// ---------- transcripts ----------
// jsonl: Claude Code stream-json (`claude -p --output-format stream-json --verbose`).
// md: any plain-text log; finalize outcomes are then found by pattern, which is
// approximate and marked as such.
const FINALIZE_RE = /(?:fig(?:\.mjs)?|scripts\/fig\.mjs)\s+finalize\s+("[^"]+"|'[^']+'|\S+)/;

function toolResultText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x) => (typeof x === 'string' ? x : x?.text ?? '')).join('\n');
  return '';
}

export function finalizeOutcome(text, isError = false) {
  const t = String(text ?? '');
  const firstJson = t.split('\n').find((l) => l.trim().startsWith('{'));
  if (firstJson) {
    try { const j = JSON.parse(firstJson); if (j.status === 'pass' || j.status === 'fail') return j.status; } catch { /* fall through */ }
  }
  const m = t.match(/"status"\s*:\s*"(pass|fail)"/);
  if (m) return m[1];
  const h = t.match(/^(PASS|FAIL)\s/m);
  if (h) return h[1].toLowerCase();
  if (isError) return 'fail';
  return 'unknown';
}

// Error codes in a finalize output: from JSON "errors" arrays when it parses,
// otherwise from the human "error  <code>" lines.
export function errorCodesIn(text) {
  const t = String(text ?? '');
  const codes = [];
  const collect = (v) => {
    if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (k === 'errors' && Array.isArray(x)) for (const e of x) { if (e?.code) codes.push(e.code); }
        else if (k === 'diagnostics' && Array.isArray(x)) for (const e of x) { if (e?.code && e.severity === 'error') codes.push(e.code); }
        else collect(x);
      }
    }
  };
  let parsed = false;
  for (const line of t.split('\n')) {
    const s = line.trim();
    if (!s.startsWith('{')) continue;
    try { collect(JSON.parse(s)); parsed = true; } catch { /* not json */ }
  }
  if (!parsed) for (const m of t.matchAll(/^\s+error\s+([a-z]+\/[a-z0-9-]+)/gm)) codes.push(m[1]);
  return codes;
}

export function parseTranscript(src, format) {
  const calls = []; // { tool, command, output, isError }
  const texts = [];
  let usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, durationMs = null, costUsd = null, turns = null, approximate = false;
  if (format === 'jsonl') {
    const byId = new Map();
    for (const line of src.split('\n')) {
      const s = line.trim();
      if (!s) continue;
      let ev; try { ev = JSON.parse(s); } catch { continue; }
      const msg = ev.message;
      if (ev.type === 'assistant' && msg) {
        for (const c of msg.content ?? []) {
          if (c.type === 'tool_use') {
            const call = { id: c.id, tool: c.name, command: c.input?.command ?? JSON.stringify(c.input ?? {}), output: '', isError: false };
            calls.push(call); byId.set(c.id, call);
          } else if (c.type === 'text' && c.text) texts.push(c.text);
        }
      } else if (ev.type === 'user' && msg && Array.isArray(msg.content)) {
        for (const c of msg.content) if (c.type === 'tool_result' && byId.has(c.tool_use_id)) {
          const call = byId.get(c.tool_use_id);
          call.output = toolResultText(c.content);
          call.isError = !!c.is_error;
        }
      } else if (ev.type === 'result') {
        if (typeof ev.duration_ms === 'number') durationMs = ev.duration_ms;
        if (typeof ev.total_cost_usd === 'number') costUsd = ev.total_cost_usd;
        if (typeof ev.num_turns === 'number') turns = ev.num_turns;
        if (typeof ev.result === 'string' && ev.result) texts.push(ev.result);
        if (ev.usage) usage = { input: ev.usage.input_tokens ?? 0, output: ev.usage.output_tokens ?? 0, cacheRead: ev.usage.cache_read_input_tokens ?? 0, cacheWrite: ev.usage.cache_creation_input_tokens ?? 0, final: true };
      }
    }
  } else {
    approximate = true;
    const hits = [...src.matchAll(new RegExp(FINALIZE_RE.source, 'g'))];
    hits.forEach((m, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].index : src.length;
      calls.push({ tool: 'Bash', command: m[0], output: src.slice(m.index + m[0].length, end), isError: false });
    });
    texts.push(src);
  }
  const finalize = calls
    .filter((c) => FINALIZE_RE.test(c.command))
    .map((c) => ({ file: c.command.match(FINALIZE_RE)[1].replace(/^["']|["']$/g, ''), status: finalizeOutcome(c.output, c.isError), codes: errorCodesIn(c.output) }));
  const finalText = texts.length ? texts[texts.length - 1] : '';
  return { format, approximate, calls: calls.length, finalize, finalText, allText: texts.join('\n\n'), usage, durationMs, costUsd, turns };
}

// Repair rounds: finalize calls that follow a failing finalize of the same file.
export function repairRounds(finalize) {
  const last = new Map();
  let rounds = 0;
  for (const f of finalize) {
    if (last.get(f.file) === 'fail') rounds++;
    last.set(f.file, f.status);
  }
  return rounds;
}

export { existsSync, statSync, readFileSync };
