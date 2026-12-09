// The requirements ledger: what the person asked to see, and which element of
// the figure shows each item. Optional. When present, every item must point at
// elements that exist, or say why it was left out; anything else is a request
// that silently fell off the figure.
//
//   "requirements": [
//     { "need": "idempotency key", "by": ["idem"] },
//     { "need": "retry on timeout", "by": ["svc->pay"] },
//     { "need": "audit log", "dropped": "out of scope for this view, see the data figure" }
//   ]
//
// `by` names ids (nodes, groups, edges, events, spans, tables …), `from->to`
// pairs for edges, or exact labels. Pure JS (Node + Browser).
import { structDiag } from './schema.mjs';

const asList = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());

// Every id, `from->to` pair and label written anywhere in the structure.
function namesIn(raw) {
  const ids = new Set(), labels = new Set();
  const walk = (v, key) => {
    if (key === 'requirements' || v == null) return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x)); return; }
    if (typeof v !== 'object') return;
    if (typeof v.id === 'string') ids.add(v.id);
    for (const k of ['label', 'title', 'name']) if (typeof v[k] === 'string') labels.add(v[k].trim());
    if (typeof v.from === 'string' && typeof v.to === 'string') { ids.add(`${v.from}->${v.to}`); ids.add(`${v.from}→${v.to}`); }
    for (const [k, x] of Object.entries(v)) if (x && typeof x === 'object') walk(x, k);
  };
  walk(raw);
  return { ids, labels };
}

export function requirementsLedger(raw) {
  const out = [];
  if (raw?.requirements === undefined) return { ledger: null, diagnostics: out };
  if (!Array.isArray(raw.requirements)) {
    out.push(structDiag('struct/requirements-shape', 'warn', 'fig.requirements', '"requirements" must be a list of { need, by } items.', { fixes: [{ op: 'set', target: 'requirements', value: [{ need: '…', by: ['<id>'] }] }] }));
    return { ledger: null, diagnostics: out };
  }
  const { ids, labels } = namesIn(raw);
  const ledger = raw.requirements.map((r, i) => {
    const item = typeof r === 'string' ? { need: r } : r && typeof r === 'object' ? r : {};
    const need = String(item.need ?? item.text ?? item.label ?? `#${i + 1}`).trim();
    const by = asList(item.by ?? item.covers ?? item.shownBy ?? item.ids);
    const dropped = typeof item.dropped === 'string' && item.dropped.trim() ? item.dropped.trim() : item.dropped === true || item.status === 'dropped' ? '' : null;
    const missing = by.filter((x) => !ids.has(x) && !labels.has(x));
    const subject = `requirements[${i}]`;
    let status = 'shown';
    if (dropped !== null) {
      status = 'dropped';
      out.push(structDiag('struct/requirement-dropped', dropped ? 'info' : 'warn', subject, dropped ? `Left out on purpose: "${need}" (${dropped}).` : `"${need}" is marked dropped without a reason.`, {
        evidence: { need, reason: dropped || null },
        fixes: dropped ? [] : [{ op: 'set', target: `${subject}.dropped`, hint: 'say why, so the reader of the receipt knows' }],
      }));
    } else if (!by.length || missing.length === by.length) {
      status = 'missing';
      out.push(structDiag('struct/dropped-requirement', 'warn', subject, by.length
        ? `"${need}" points at ${missing.map((x) => `"${x}"`).join(', ')}, which ${missing.length > 1 ? 'are' : 'is'} not in the figure.`
        : `"${need}" is not shown by any element.`, {
        evidence: { need, by, missing },
        fixes: [
          { op: 'add-element', hint: `draw "${need}" and list its id in ${subject}.by` },
          { op: 'layout-intent', hint: 'if it was cut to make room, keep it and use wrap / side / near / axis.breaks instead' },
          { op: 'set', target: `${subject}.dropped`, hint: 'or record why it is left out' },
        ],
      }));
    } else if (missing.length) {
      status = 'partial';
      out.push(structDiag('struct/dropped-requirement', 'warn', subject, `"${need}": ${missing.map((x) => `"${x}"`).join(', ')} ${missing.length > 1 ? 'are' : 'is'} not in the figure.`, {
        evidence: { need, by, missing },
        fixes: [{ op: 'add-element', hint: `draw ${missing.join(', ')} or drop ${missing.length > 1 ? 'them' : 'it'} from ${subject}.by` }],
      }));
    }
    return { need, by, status, ...(dropped !== null ? { dropped: dropped || null } : {}) };
  });
  return { ledger, diagnostics: out };
}
