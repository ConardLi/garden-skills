// A synthetic architecture figure of N components with CJK labels, grouped ten
// to a boundary, for timing and size benchmarks of the viewer and the engine.
//   node scripts/tools/gen-synthetic.mjs 100 > big100.fig.json
import { fileURLToPath } from 'node:url';

export function syntheticArchitecture(N = 100) {
  const roles = ['service', 'database', 'queue', 'gateway', 'frontend', 'cache', 'worker', 'external'];
  const words = ['订单', '支付', '库存', '用户', '风控', '结算', '物流', '推荐', '搜索', '消息', '账单', '审计', '报表', '配置', '鉴权', '网关', '特征', '模型', '日志', '监控'];
  const G = Math.ceil(N / 10);
  const components = [], boundaries = [], connections = [];
  for (let g = 0; g < G; g++) boundaries.push({ id: `b${g}`, label: `${words[g % 20]}域`, type: 'namespace', members: [] });
  for (let i = 0; i < N; i++) {
    const g = Math.floor(i / 10);
    components.push({ id: `c${i}`, label: `${words[i % 20]}${['服务', '存储', '队列', '网关', '前端', '缓存', '任务', '外部'][i % 8]}${i}`, role: roles[i % 8], note: i % 3 === 0 ? `v${i % 5}.x` : undefined });
    boundaries[g].members.push(`c${i}`);
  }
  for (let i = 1; i < N; i++) connections.push([`c${i - 1 - ((i * 7) % Math.min(i, 9))}`, `c${i}`]);
  for (let i = 0; i < N / 3; i++) connections.push({ from: `c${(i * 13) % N}`, to: `c${(i * 29 + 5) % N}`, kind: 'async' });
  const seen = new Set();
  const edges = connections.filter((e) => { const [a, b] = Array.isArray(e) ? e : [e.from, e.to]; const k = `${a}>${b}`; if (a === b || seen.has(k)) return false; seen.add(k); return true; });
  return { schema: 2, kind: 'architecture', title: `合成架构 ${N} 组件`, boundaries, components, connections: edges };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(JSON.stringify(syntheticArchitecture(Number(process.argv[2] || 100)), null, 1));
