// Role classes: what a node *is* to a reader (a client, a service, a store,
// a gateway...), one level above the free-form `role` an author writes and
// independent of the shape a style gives it. Styles that colour by meaning
// (`color.classes`) colour by class; the legend names classes; the role icon
// is chosen by class. Pure data, browser-safe.

export const ROLE_CLASSES = {
  client: {
    zh: '前端/客户端', en: 'Client', icon: 'window',
    roles: ['frontend', 'client', 'ui', 'web', 'mobile', 'app', 'browser', 'desktop', 'spa', 'console', 'portal'],
  },
  service: {
    zh: '服务', en: 'Service', icon: 'code',
    roles: ['service', 'backend', 'worker', 'processor', 'container', 'component', 'system', 'module', 'api', 'function', 'job', 'server', 'microservice', 'compute', 'scheduler', 'orchestrator', 'batch', 'task', 'middleware', 'library', 'router', 'handler', 'process'],
  },
  storage: {
    zh: '存储', en: 'Storage', icon: 'db',
    roles: ['database', 'store', 'storage', 'cache', 'warehouse', 'lake', 'datalake', 'table', 'index', 'search', 'db', 'datastore', 'bucket', 'objectstore', 'kv', 'olap', 'oltp', 'featurestore'],
  },
  messaging: {
    zh: '消息/事件', en: 'Messaging', icon: 'queue',
    roles: ['queue', 'bus', 'messagebus', 'stream', 'event', 'topic', 'broker', 'pubsub', 'mq', 'eventbus', 'log'],
  },
  control: {
    zh: '网关/安全', en: 'Gateway / security', icon: 'shield',
    roles: ['gateway', 'auth', 'security', 'policy', 'control', 'firewall', 'waf', 'iam', 'proxy', 'identity', 'authz', 'authn', 'sso', 'oidc', 'ingress'],
  },
  infra: {
    zh: '云/基础设施', en: 'Cloud / infra', icon: 'cloud',
    roles: ['cloud', 'infra', 'cdn', 'network', 'dns', 'lb', 'loadbalancer', 'edge', 'infrastructure', 'k8s', 'kubernetes', 'platform'],
  },
  ai: {
    zh: '模型/AI', en: 'AI / model', icon: 'spark',
    roles: ['ai', 'model', 'llm', 'ml', 'agent', 'inference', 'embedding', 'reranker'],
  },
  ops: {
    zh: '可观测', en: 'Observability', icon: 'pulse',
    roles: ['observability', 'monitoring', 'logging', 'metrics', 'tracing', 'alerting', 'dashboard', 'bi', 'analytics', 'report'],
  },
  actor: {
    zh: '用户/角色', en: 'People', icon: 'person',
    roles: ['actor', 'user', 'person', 'consumer', 'customer', 'human', 'role', 'team', 'reviewer', 'admin'],
  },
  external: {
    zh: '外部系统', en: 'External', icon: 'external',
    roles: ['external', 'thirdparty', 'third-party', 'saas', 'partner', 'vendor', 'provider', 'upstream', 'downstream'],
  },
  data: {
    zh: '数据', en: 'Data', icon: 'table',
    roles: ['data', 'source', 'dataset', 'file', 'document', 'artifact', 'input', 'output', 'sink', 'record'],
  },
  decision: {
    zh: '判断', en: 'Decision', icon: null,
    roles: ['decision', 'condition', 'choice', 'branch'],
  },
  // Timeline events: classed by their `kind`, never by a free-form role.
  change: { zh: '变更/发布', en: 'Change / release', icon: 'upload', roles: [] },
  incident: { zh: '故障/告警', en: 'Incident / alert', icon: 'alert', roles: [] },
  response: { zh: '处置', en: 'Response', icon: 'person', roles: [] },
  recovery: { zh: '恢复', en: 'Recovery', icon: 'check', roles: [] },
  milestone: { zh: '里程碑', en: 'Milestone', icon: 'flag', roles: [] },
  // Lifecycle states: classed by their `type`.
  'st-terminal': { zh: '起止状态', en: 'Start / end state', icon: null, roles: [] },
  'st-active': { zh: '处理中状态', en: 'State', icon: null, roles: [] },
  'st-waiting': { zh: '等待状态', en: 'Waiting', icon: null, roles: [] },
  'st-failure': { zh: '失败/取消', en: 'Failed / cancelled', icon: null, roles: [] },
};

// Classes named by the figure's own kind of element (events, states), not by
// a system role: the legend names them in every style.
export const FIGURE_CLASSES = new Set(['change', 'incident', 'response', 'recovery', 'milestone', 'st-terminal', 'st-active', 'st-waiting', 'st-failure']);
const STATE_CLASS = { start: 'st-terminal', success: 'st-terminal', completed: 'st-terminal', terminal: 'st-terminal', final: 'st-terminal', end: 'st-terminal', waiting: 'st-waiting', pending: 'st-waiting', failure: 'st-failure', failed: 'st-failure', error: 'st-failure', cancelled: 'st-failure', decision: 'decision' };

const EVENT_CLASS = {
  change: 'change', deploy: 'change', release: 'change', rollback: 'change', config: 'change', rollout: 'change', migration: 'change',
  alert: 'incident', incident: 'incident', error: 'incident', outage: 'incident', failure: 'incident', page: 'incident',
  action: 'response', mitigation: 'response', response: 'response', investigation: 'response', fix: 'response',
  recovery: 'recovery', resolved: 'recovery', recover: 'recovery', restore: 'recovery',
  milestone: 'milestone', meeting: 'milestone', review: 'milestone', postmortem: 'milestone',
};

const BY_ROLE = new Map();
for (const [cls, spec] of Object.entries(ROLE_CLASSES)) for (const r of spec.roles) BY_ROLE.set(r, cls);

// When a node has no recognised role, its theme kind decides.
const BY_KIND = {
  module: 'service', data: 'data', store: 'storage', actor: 'actor', decision: 'decision',
  event: 'messaging', external: 'external', operator: null, artifact: 'data', control: 'control',
};

export function roleClassOf(node) {
  if (!node) return null;
  if (node.colorClass && ROLE_CLASSES[node.colorClass]) return node.colorClass;
  if (node.eventKind) return EVENT_CLASS[node.eventKind] ?? 'change';
  if (node.stateCategory) return STATE_CLASS[node.stateCategory] ?? 'st-active';
  const role = String(node.role ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (role) {
    if (BY_ROLE.has(role)) return BY_ROLE.get(role);
    const flat = role.replace(/-/g, '');
    if (BY_ROLE.has(flat)) return BY_ROLE.get(flat);
  }
  return BY_KIND[node.kind] ?? null;
}

export const roleClassName = (cls, lang = 'en') => (ROLE_CLASSES[cls] ? (lang === 'zh' ? ROLE_CLASSES[cls].zh : ROLE_CLASSES[cls].en) : cls);
export const roleClassIcon = (cls) => ROLE_CLASSES[cls]?.icon ?? null;

// Figure language for generated words (legend, insight cards): Han characters
// in the figure's own text mean Chinese, unless `lang` says otherwise.
export function figLang(fig) {
  const code = String(fig?.lang ?? '').toLowerCase();
  if (code.startsWith('zh')) return 'zh';
  if (code) return 'en';
  const sample = [fig?.title, fig?.subtitle, ...(fig?.nodes ?? []).slice(0, 24).map((n) => `${n.label ?? ''}${n.note ?? ''}`),
    ...(fig?.events ?? []).slice(0, 12).map((e) => e.title ?? e.label ?? ''), ...(fig?.spans ?? []).slice(0, 12).map((s) => s.name ?? s.label ?? '')].join('');
  return /[㐀-鿿]/.test(sample) ? 'zh' : 'en';
}
