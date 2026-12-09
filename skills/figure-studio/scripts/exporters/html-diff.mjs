// Builds the single-file review page for `fig diff`: Before / Changes / After on
// tabs, a change list that points into the Changes view, and a legend whose marks
// differ by glyph as well as colour. No external requests. Pure JS.
import { DELTA_MARKS } from '../lib/diff.mjs';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Three SVGs share one document: give each its own id namespace.
export function prefixSvgIds(svg, prefix) {
  return svg
    .replace(/\bid="([^"]+)"/g, (_, id) => `id="${prefix}${id}"`)
    .replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${prefix}${id})`)
    .replace(/(xlink:href|href)="#([^"]+)"/g, (_, attr, id) => `${attr}="#${prefix}${id}"`);
}

// SVGs scale to the column; the intrinsic size stays as the cap.
const fluid = (svg) => svg.replace(/^<svg\b([^>]*)>/, (m, attrs) => `<svg${attrs.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '')} preserveAspectRatio="xMidYMid meet">`);

export function buildDiffHtml({ title, baseName, headName, before, delta, after, rows, summary, dark = false, notShown = [] }) {
  const count = (status) => ['elements', 'edges', 'groups'].reduce((n, k) => n + (summary[k]?.[status] ?? 0), 0);
  const chips = ['added', 'removed', 'changed', 'moved', 'rerouted']
    .map((s) => [s, count(s)]).filter(([, n]) => n)
    .map(([s, n]) => `<span class="chip" style="--c:${DELTA_MARKS[s].color}"><b>${esc(DELTA_MARKS[s].glyph)}</b>${n} ${esc(DELTA_MARKS[s].word)}</span>`).join('');
  const list = rows.map((r) => {
    const mark = DELTA_MARKS[r.status] ?? DELTA_MARKS.changed;
    return `<li><button type="button" class="row" data-target="${esc(r.target ?? '')}"${r.target ? '' : ' disabled'} data-type="${esc(r.type)}" style="--c:${mark.color}"><span class="glyph">${esc(mark.glyph)}</span><span class="txt">${esc(r.text)}</span>${r.target || r.type === 'meta' ? '' : '<span class="muted">not drawn</span>'}</button></li>`;
  }).join('');
  const legend = ['added', 'removed', 'changed', 'moved'].map((s) => `<span style="--c:${DELTA_MARKS[s].color}"><b>${esc(DELTA_MARKS[s].glyph)}</b>${esc(DELTA_MARKS[s].word)}</span>`).join('');
  const views = [
    ['before', 'Before', before ? fluid(prefixSvgIds(before, 'b-')) : '<p class="muted">The base figure did not render.</p>'],
    ['delta', 'Changes', fluid(prefixSvgIds(delta, 'd-'))],
    ['after', 'After', after ? fluid(prefixSvgIds(after, 'a-')) : '<p class="muted">The head figure did not render.</p>'],
  ];
  return `<!doctype html>
<html lang="en" data-theme="${dark ? 'dark' : 'light'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · diff · Figure Studio</title>
<style>
:root{--bg:#f6f5f1;--panel:#fffefb;--ink:#1f2228;--muted:#6a6d74;--rule:#dedbd3;--focus:#0072B2}
[data-theme=dark]{--bg:#0e1116;--panel:#151a21;--ink:#e7e9ee;--muted:#9aa1ad;--rule:#2a313b;--focus:#56B4E9}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
header{padding:18px 24px 10px;border-bottom:1px solid var(--rule)}
h1{font-size:18px;margin:0 0 4px}
.files{color:var(--muted);font-size:13px}
.files code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.chip{display:inline-flex;align-items:center;gap:6px;padding:2px 10px 2px 4px;border:1px solid var(--rule);border-radius:999px;background:var(--panel);font-size:12.5px}
.chip b,.legend b,.glyph{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;background:var(--c);color:#fff;font-size:12px;line-height:1}
main{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:0;min-height:calc(100vh - 110px)}
@media (max-width:900px){main{grid-template-columns:1fr}}
.stage{padding:14px 20px;min-width:0}
[role=tablist]{display:flex;gap:4px;margin-bottom:12px}
[role=tab]{font:inherit;padding:6px 14px;border:1px solid var(--rule);background:var(--panel);color:var(--ink);border-radius:8px;cursor:pointer}
[role=tab][aria-selected=true]{border-color:var(--ink);font-weight:600}
[role=tab]:focus-visible,.row:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.kbd{color:var(--muted);font-size:12px;margin-left:auto;align-self:center}
[role=tabpanel]{background:var(--panel);border:1px solid var(--rule);border-radius:10px;padding:12px;overflow:auto}
[role=tabpanel] svg{display:block;width:100%;height:auto;max-height:78vh}
[hidden]{display:none!important}
aside{border-left:1px solid var(--rule);padding:14px 16px;overflow:auto;max-height:calc(100vh - 110px)}
@media (max-width:900px){aside{border-left:0;border-top:1px solid var(--rule);max-height:none}}
aside h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:0 0 8px}
ul{list-style:none;margin:0;padding:0}
.row{display:flex;gap:8px;align-items:flex-start;width:100%;text-align:left;font:inherit;color:inherit;background:none;border:0;border-radius:6px;padding:6px;cursor:pointer}
.row:hover:not([disabled]){background:color-mix(in srgb,var(--c) 12%,transparent)}
.row[disabled]{cursor:default}
.row .glyph{flex:none;margin-top:1px}
.muted{color:var(--muted);font-size:12px;margin-left:auto}
.legend{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0 0;color:var(--muted);font-size:12.5px}
.legend span{display:inline-flex;gap:5px;align-items:center}
.empty{color:var(--muted)}
.fs-hit{animation:fs-hit 1.6s ease-out 1}
@keyframes fs-hit{0%,40%{filter:drop-shadow(0 0 6px var(--focus)) drop-shadow(0 0 2px var(--focus))}100%{filter:none}}
</style>
</head>
<body>
<header>
<h1>${esc(title)}</h1>
<div class="files"><code>${esc(baseName)}</code> → <code>${esc(headName)}</code></div>
<div class="chips">${chips || '<span class="empty">No structural changes.</span>'}</div>
</header>
<main>
<section class="stage">
<div role="tablist" aria-label="View">
${views.map(([id, label], i) => `<button role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="${id === 'delta'}" tabindex="${id === 'delta' ? 0 : -1}">${label}</button>`).join('')}
<span class="kbd">1 · 2 · 3 to switch</span>
</div>
${views.map(([id, label, svg]) => `<div role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}"${id === 'delta' ? '' : ' hidden'}>${svg}</div>`).join('\n')}
<div class="legend">${legend}<span>Removed items are drawn faded and dashed where they were.</span></div>
</section>
<aside>
<h2>Changes</h2>
<ul>${list || '<li class="empty">The two structure files describe the same figure.</li>'}</ul>
${notShown.length ? `<p class="muted" style="margin-top:12px">${notShown.length} change${notShown.length > 1 ? 's are' : ' is'} listed but not drawn in the Changes view.</p>` : ''}
</aside>
</main>
<script>
(() => {
  const tabs = [...document.querySelectorAll('[role=tab]')];
  const show = (tab) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    }
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => show(t));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      show(next); next.focus();
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input,textarea')) return;
    const n = { 1: 0, 2: 1, 3: 2 }[e.key];
    if (n !== undefined) show(tabs[n]);
  });
  for (const b of document.querySelectorAll('.row[data-target]')) {
    b.addEventListener('click', () => {
      const id = b.dataset.target;
      if (!id) return;
      show(document.getElementById('tab-delta'));
      const el = document.getElementById('d-' + id);
      if (!el) return;
      el.classList.remove('fs-hit');
      void el.getBoundingClientRect();
      el.classList.add('fs-hit');
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    });
  }
})();
</script>
</body>
</html>
`;
}
