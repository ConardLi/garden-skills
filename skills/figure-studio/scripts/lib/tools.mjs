// Small commands: doctor, guide, listings, fonts.
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { listStyles, loadStyle, loadMediums, loadMedium, FONT_DOWNLOADS, downloadedFontPath, installFont, fontCacheDir, ASSETS_DIR, STYLES_DIR } from './store.mjs';
import { findBrowser, browserHint } from './browser.mjs';
import { PATTERNS } from './ir.mjs';
import { DIAGRAM_KINDS } from '../core/schema.mjs';
import { VERSION } from './engine.mjs';

const pad = (s, n) => String(s).padEnd(n);

export async function doctor() {
  const rows = [];
  const add = (name, ok, detail, optional = false) => rows.push({ name, ok, detail, optional });
  const major = Number(process.versions.node.split('.')[0]);
  add('node', major >= 18, `v${process.versions.node}${major >= 18 ? '' : ' (need 18 or newer)'}`);
  const styles = listStyles();
  const broken = [];
  for (const s of styles) {
    try {
      const r = loadStyle(s.id);
      for (const t of Object.values(r.style.type)) { const f = r.style.fonts[t.font]; if (!r.faces[f.metrics]) throw new Error(`no width table for ${f.metrics}`); }
      if (!existsSync(path.join(STYLES_DIR, s.id, 'STYLE.md'))) throw new Error('STYLE.md missing');
    } catch (err) { broken.push(`${s.id}: ${err.message}`); }
  }
  add('styles', broken.length === 0, broken.length ? broken.join('; ') : `${styles.length} packs load (${styles.map((s) => s.id).join(', ')})`);
  const table = loadMediums();
  const ids = Object.keys(table.mediums);
  const today = Date.now();
  const stale = ids.filter((id) => { const m = loadMedium(id); return m.verified && today - Date.parse(m.verified) > 365 * 864e5; });
  const unverified = ids.filter((id) => loadMedium(id).status === 'unverified');
  add('mediums', true, `${ids.length} mediums${unverified.length ? `; not checked against the publisher: ${unverified.join(', ')}` : ''}${stale.length ? `; older than a year, re-check: ${stale.join(', ')}` : ''}`);
  const bundled = path.join(ASSETS_DIR, 'fonts', 'PatrickHand-Regular.ttf');
  add('handwriting font (Latin)', existsSync(bundled), existsSync(bundled) ? 'Patrick Hand, bundled' : 'assets/fonts/PatrickHand-Regular.ttf is missing');
  const cjk = downloadedFontPath('xiaolai');
  add('handwriting font (Chinese)', !!cjk, cjk ? `Xiaolai ${FONT_DOWNLOADS.xiaolai.version} at ${cjk}` : `not installed; Chinese in hand-drawn styles falls back to a system brush font as live text. Install (22 MB, OFL): node scripts/fig.mjs fonts install xiaolai --yes`, true);
  const browser = findBrowser();
  add('browser for PDF and PNG', !!browser, browser ?? browserHint(), true);
  // The viewer is assembled from its markup, styles, script and the worker runtime.
  const viewerParts = ['reader.html', 'reader.css', 'reader.js', 'viewer-runtime.js'].map((f) => path.join(ASSETS_DIR, f));
  const viewerMissing = viewerParts.filter((f) => !existsSync(f)).map((f) => `assets/${path.basename(f)}`);
  const viewerOk = viewerMissing.length === 0;
  add('viewer template (html)', viewerOk, viewerOk ? `${Math.round(viewerParts.reduce((n, f) => n + statSync(f).size, 0) / 1024)} KB in 4 files` : `${viewerMissing.join(', ')} missing`);
  const can = (ok) => (ok ? 'yes' : 'no');
  const formats = { svg: true, html: viewerOk, pptx: true, drawio: true, excalidraw: true, pdf: !!browser, png: !!browser };
  const ok = rows.every((r) => r.ok || r.optional);
  const text = [
    `Figure Studio ${VERSION}`,
    ...rows.map((r) => `  ${r.ok ? 'ok  ' : r.optional ? 'opt ' : 'FAIL'} ${pad(r.name, 28)} ${r.detail}`),
    '',
    `  formats  ${Object.entries(formats).map(([k, v]) => `${k}:${can(v)}`).join('  ')}`,
    `  kinds    ${DIAGRAM_KINDS.filter((k) => !['pipeline', 'layers', 'cycle', 'compare'].includes(k)).join(', ')} (schema 2)`,
    `  patterns ${PATTERNS.join(', ')}`,
    '  network  never used unless you run "fonts install"; nothing is collected',
  ].join('\n');
  return { ok, version: VERSION, checks: rows, formats, text };
}

// Keyword routing for "which pattern, medium and style fits this request".
const RULES = {
  // Schema 2 kinds win over the generic patterns: a sequence diagram is never a pipeline.
  kind: [
    ['sequence', /时序|序列图|调用链|握手|sequence|请求.*顺序|谁先谁后|交互顺序/i, 'who calls whom, in order'],
    ['erd', /\bER\b|ER ?图|实体关系|表结构|数据库设计|schema 设计|erd|entity.?relation|主外键/i, 'tables, columns and keys'],
    ['class', /类图|uml|class diagram|继承关系|接口.*实现/i, 'types, members and their relations'],
    ['lifecycle', /状态机|状态流转|生命周期|state ?machine|lifecycle|状态图/i, 'states and the transitions between them'],
    ['workflow', /泳道|审批流|swim ?lane|ci\/?cd|runbook|应急预案|业务流程|workflow/i, 'steps in lanes by who does them'],
    ['waterfall', /瀑布|耗时|trace|span|火焰|调用耗时|latency breakdown|waterfall/i, 'where the time of one request went'],
    ['timeline', /时间线|时间轴|复盘|故障时间|里程碑|版本史|timeline|incident|postmortem|发展历程/i, 'events on a real time axis'],
    ['dataflow', /数据流|数据血缘|etl|血缘|lineage|data ?flow|数据管道|特征工程/i, 'data moving through stages'],
    ['c4', /\bc4\b|系统上下文|容器图|component view|下钻/i, 'people, systems, containers, components'],
    ['quadrant', /象限|四象限|优先级矩阵|quadrant|2x2|选型定位/i, 'items placed on two axes'],
    ['mindmap', /思维导图|脑图|mind ?map|知识图谱|课程大纲/i, 'ideas branching from a centre'],
    ['multipanel', /多子图|\(a\)|（a）|子图|subfigure|multi.?panel/i, 'a figure with (a)(b)(c) panels'],
    ['architecture', /架构|微服务|部署|拓扑|基础设施|architecture|infra|vpc|k8s|kubernetes|服务.*依赖|仓库.*结构|代码库|repo|中间件|服务层|存储层|网关|kafka|redis|hbase|hive|spark|flink|storm|mysql|postgres|mongodb|elasticsearch|nginx|消息队列|数据总线/i, 'systems, services and their boundaries'],
  ],
  screen: /交互|可点击|点开|点击|探索|html|网页|链接|wiki|评审|review|源码|代码仓库|仓库|repo|codebase/i,
  pattern: [
    ['layers', /技术路线|路线图|分层|层次|架构层|layer|stack|roadmap|体系结构|总体框架/i, 'stacked bands read top to bottom'],
    ['cycle', /循环|闭环|飞轮|迭代|loop|cycle|flywheel|反馈回路/i, 'the last step feeds the first'],
    ['compare', /对比|比较|\bvs\b|versus|优劣|前后|差异|compar/i, 'two or more options side by side'],
    ['tree', /思维导图|分类|层级|树|taxonomy|mind ?map|tree|组织结构|拆解|分解/i, 'parents and children'],
    ['pipeline', /流程|方法图|框架图|管线|pipeline|workflow|方法总览|overview|method|步骤|流水线|系统图|数据流/i, 'a main line from input to output'],
  ],
  medium: [
    ['paper.nature.double', /nature/i], ['paper.science.2col', /\bscience\b/i], ['paper.ieee.double', /ieee|trans\b/i], ['paper.cell.double', /\bcell\b/i],
    ['paper.neurips', /neurips|nips|iclr/i], ['paper.icml.double', /icml/i], ['paper.cvpr.double', /cvpr|iccv|eccv/i], ['paper.acl.double', /\bacl\b|emnlp|naacl/i],
    ['grant.nsfc', /国自然|基金|申请书|nsfc|标书/i], ['thesis.cn', /学位论文|毕业论文|硕士论文|博士论文|thesis/i],
    ['slide.16x9', /ppt|幻灯|slide|keynote|汇报|答辩|演讲|deck/i], ['social.xhs', /小红书|xhs|rednote/i], ['social.wechat', /公众号|推文|微信/i],
    ['doc.readme', /readme|github/i], ['doc.inline', /文档|博客|blog|doc|notion|飞书|语雀/i],
  ],
  style: [
    ['sketch-marker', /手绘|sketch|hand.?drawn|excalidraw|草图/i], ['whiteboard', /白板|whiteboard|记号笔/i], ['notebook', /笔记|手账|notebook|方格/i],
    ['print-grayscale', /黑白|灰度|打印|grayscale|black.?and.?white/i], ['console-dark', /终端|terminal|控制台|console|黑客|hacker/i], ['product-dark', /深色|暗色|dark ?mode|\bdark\b/i], ['product-light', /浅色|亮色|light ?mode|产品风/i],
    ['editorial-hairline', /简洁|极简|杂志|editorial|minimal|细线/i], ['journal-plain', /期刊|journal|朴素/i], ['ml-paper-pastel', /论文|paper|顶会|柔和|pastel/i],
  ],
};

export async function guide(text) {
  const { pickStyles } = await import('./engine.mjs');
  const q = String(text ?? '');
  const hit = (rules) => rules.find(([, re]) => re.test(q));
  // How strongly a rule speaks for the request: distinct places it matches.
  // A long system description says "架构" and names its middleware many times
  // and "闭环" once; the first hit alone would route it to a loop diagram.
  const strength = (re) => (re ? (q.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)) ?? []).length : 0);
  const strongest = (rules) => rules.map((r, i) => ({ r, n: strength(r[1]), i })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.i - b.i)[0]?.r;
  const pat = hit(RULES.pattern), med = hit(RULES.medium), sty = hit(RULES.style);
  // Method figures and roadmaps stay patterns even when they mention a system,
  // unless the system vocabulary clearly outweighs the pattern word.
  const kindHit = strongest(RULES.kind);
  const generic = kindHit && !/sequence|erd|class|lifecycle|workflow|waterfall|timeline/.test(kindHit[0]);
  const patternWins = pat && ['layers', 'cycle', 'compare'].includes(pat[0]) && generic && strength(pat[1]) >= strength(kindHit[1]);
  const kind = kindHit && !patternWins ? kindHit : null;
  const screen = RULES.screen.test(q);
  const paperNoColumn = med && /^paper\./.test(med[0]) && !/单栏|双栏|通栏|single|double|column|栏/i.test(q);
  const widthSaid = /单栏|single.?col/i.test(q);
  let mediumId = med?.[0] ?? null;
  if (mediumId && widthSaid) mediumId = mediumId.replace(/\.double$/, '.single').replace(/\.2col$/, '.1col');
  // Engineering kinds with no stated destination, or any request to click and explore, go to the screen.
  const toScreen = !mediumId && (screen || (kind && kind[0] !== 'multipanel'));
  if (toScreen) mediumId = 'web.interactive';
  const medium = loadMedium(mediumId ?? 'doc.inline');
  const styles = sty ? [sty[0], ...pickStyles(medium).filter((s) => s !== sty[0])].slice(0, 3) : pickStyles(medium);
  const ask = [];
  if (!mediumId) ask.push('Where will the figure go? (screen / interactive HTML, journal and column width, slide, README, 小红书, 公众号 …)');
  else if (paperNoColumn) ask.push(`Single column or full width? Defaulting to ${medium.name}.`);
  if (/论文|paper/i.test(q) && !med) ask.push('Which venue? Column width and font limits differ between them.');
  const sourcesWanted = /源码|代码|仓库|repo|codebase|行号/i.test(q);
  // "分为线上服务层、管控层、计算层": a layered description wants tiers.
  const layered = kind?.[0] === 'architecture' && /分为.{0,60}层|[一二三四五六七八九十两\d]\s*层|分层|tiers?\b|layered/i.test(q);
  const out = kind
    ? { schema: 2, kind: kind[0], kindWhy: kind[2], readNext: ['references/families/README.md', `references/families/${kind[0]}.md`] }
    : { schema: 1, pattern: pat?.[0] ?? 'pipeline', patternWhy: pat?.[2] ?? 'default: a main line from input to output', readNext: [`references/patterns/${pat?.[0] ?? 'pipeline'}.md`] };
  const track = medium.unbounded ? 'screen' : 'publish';
  return {
    ...out,
    track, trackWhy: track === 'screen' ? 'one viewer file (<name>.html); the reader can change style and format inside the page' : 'the viewer (<name>.html) plus SVG in the first suitable style that passes; the user picks style and format in the page and copies the command for the PDF/PNG',
    medium: medium.id, mediumName: medium.name, mediumGuessed: !med, mediumStatus: medium.status, mediumCaveat: medium.caveat ?? null,
    limits: medium.unbounded ? { width: 'grows with the content', label: `${medium.type.label.join('–')} ${medium.unit}` } : { width: `${medium.width} ${medium.unit}`, label: `${medium.type.label.join('–')} ${medium.unit}`, smallestText: `${medium.type.min} ${medium.unit}`, fonts: medium.fonts?.names ?? 'any', greyscale: medium.color?.gray ?? 'off' },
    styles, styleNamed: sty?.[0] ?? null,
    ...(layered ? { tiers: 'The request names layers. List the top-level boundaries of each layer under "tiers", top to bottom (references/families/architecture.md, 分层).' } : {}),
    ...(sourcesWanted ? { sources: 'Read the code first; bind nodes with "sources" and a "repository" revision, then pass --repo-root <repo>.' } : {}),
    ask: ask.length ? ask : null,
    command: track === 'screen'
      ? `node scripts/fig.mjs finalize <fig.json>${medium.id === 'web.interactive' ? '' : ` --medium ${medium.id}`}${sty ? ` --style ${sty[0]}` : ''}${sourcesWanted ? ' --repo-root <repo>' : ''} --json`
      : `node scripts/fig.mjs finalize <fig.json> --medium ${medium.id}${sty ? ` --style ${sty[0]}` : ''} --json`,
  };
}

export async function stylesTable() {
  const rows = listStyles().map((s) => ({ id: s.id, name: s.name, family: s.family, pen: s.pen, fonts: s.fonts, dark: s.dark || undefined }));
  const text = ['style                 family        pen       fonts', ...rows.map((r) => `${pad(r.id, 21)} ${pad(r.family, 13)} ${pad(r.pen, 9)} ${pad(r.fonts.join('+'), 12)} ${r.name}`), '', 'Read styles/<id>/STYLE.md before using or adapting a style. references/styles/INDEX.md says how to choose.'].join('\n');
  return { rows, text };
}

export async function mediumsTable({ mediums } = {}) {
  const table = loadMediums(typeof mediums === 'string' ? mediums : undefined);
  const rows = Object.keys(table.mediums).map((id) => {
    const m = loadMedium(id, { extraFile: typeof mediums === 'string' ? mediums : undefined });
    return { id, name: m.name, unit: m.unit, width: m.width, maxHeight: m.maxHeight ?? null, canvas: m.canvas ?? null, label: m.type.label, min: m.type.min, fonts: m.fonts?.names ?? null, gray: m.color?.gray, status: m.status, verified: m.verified };
  });
  const text = ['medium                  width        labels      floor  status      name', ...rows.map((r) => `${pad(r.id, 23)} ${pad(`${r.width} ${r.unit}`, 12)} ${pad(r.label.join('–'), 11)} ${pad(r.min, 6)} ${pad(r.status, 11)} ${r.name}`),
    '', `aliases: ${Object.entries(table.aliases).map(([k, v]) => `${k}→${v}`).join(', ')}`, 'Any width: --medium <id> --width 120mm. Your own mediums: --mediums my-mediums.json (same shape as assets/mediums.json).'].join('\n');
  return { rows, text };
}

export async function fontsCommand(pos, flags) {
  if (pos[0] === 'install') {
    const id = pos[1] ?? 'xiaolai';
    const spec = FONT_DOWNLOADS[id];
    if (!spec) throw new Error(`Unknown font "${id}". Known: ${Object.keys(FONT_DOWNLOADS).join(', ')}`);
    if (downloadedFontPath(id)) return { installed: true, already: true, id, path: downloadedFontPath(id), version: spec.version };
    if (!flags.yes && !flags.from) {
      return { installed: false, needsConsent: true, id, about: `${spec.label} (${spec.name}) ${spec.version}, ${spec.license}, ${(spec.size / 1048576).toFixed(1)} MB`, from: spec.url, to: fontCacheDir(), sha256: spec.sha256, ask: 'Ask the user before downloading. Then run this command again with --yes. Offline: download the file yourself and pass --from <file>; the hash is checked either way.' };
    }
    return { installed: true, ...(await installFont(id, { from: typeof flags.from === 'string' ? flags.from : undefined })) };
  }
  return {
    cache: fontCacheDir(),
    bundled: [{ name: 'Patrick Hand', file: 'assets/fonts/PatrickHand-Regular.ttf', license: 'OFL-1.1', use: 'Latin text in hand-drawn styles, drawn as outlines' }],
    onDemand: Object.entries(FONT_DOWNLOADS).map(([id, f]) => ({ id, name: f.name, version: f.version, license: f.license, sizeMB: Number((f.size / 1048576).toFixed(1)), installed: !!downloadedFontPath(id), homepage: f.homepage })),
    note: 'With Xiaolai installed, hand-drawn styles draw Chinese and Latin text from that one font, as outlines. Without it, Latin uses Patrick Hand and Chinese stays live text in a system brush font; the receipt says so.',
  };
}

export { readFileSync };
