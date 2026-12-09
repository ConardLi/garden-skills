// Run with: node --test scripts/test/guide.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guide } from '../lib/tools.mjs';

const ALGO = `算法数据平台架构说明
整体架构分为线上业务服务层、算法管理与模型特征服务层、离线&实时数据计算层，配套统一的特征&模型监控体系，依托实时数据总线串联数据流，实现特征生产、模型管理、算法下发、线上推理全链路闭环。
业务消息通过Kafka（通道1）下发到实时数据总线；Redis特征库承接第三方服务实时特征；Spark-模型产出模型存入HDFS模型库。`;

const CASES = [
  [ALGO, { kind: 'architecture', medium: 'web.interactive' }, 'a long system description that mentions a closed loop once'],
  ['画一个数据飞轮：用户反馈 → 标注 → 训练 → 上线 → 反馈，形成闭环', { pattern: 'cycle' }, 'a loop is a loop'],
  ['论文技术路线图，三层：数据、模型、应用', { pattern: 'layers' }, 'a roadmap stays a pattern'],
  ['微服务架构图，网关、订单服务、支付服务、MySQL 和 Kafka', { kind: 'architecture', medium: 'web.interactive' }, 'plain architecture'],
  ['下单接口的时序图，谁先谁后', { kind: 'sequence' }, 'sequence'],
  ['订单的状态机：待支付、已支付、已取消', { kind: 'lifecycle' }, 'state machine'],
  ['RAG 方法图，投 NeurIPS', { pattern: 'pipeline', medium: 'paper.neurips' }, 'a method figure for a venue'],
  ['方案对比：自建 Kafka vs 云消息队列', { pattern: 'compare' }, 'two options side by side'],
];

test('guide routes requests by the weight of their vocabulary, not the first keyword', async () => {
  for (const [text, want, why] of CASES) {
    const got = await guide(text);
    for (const [k, v] of Object.entries(want)) assert.equal(got[k], v, `${why}: ${k} should be ${v}, got ${got[k]} (${text.slice(0, 40)}…)`);
  }
});

test('guide asks for tiers when an architecture is described in layers', async () => {
  assert.ok((await guide(ALGO)).tiers, 'three named layers');
  assert.equal((await guide('微服务架构图，网关、订单服务、支付服务、MySQL 和 Kafka')).tiers, undefined);
});
