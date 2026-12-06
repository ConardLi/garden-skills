# waterfall：调用耗时瀑布

一次请求或一次 Agent 运行里，每个调用从什么时候开始、花了多久、谁是谁的子调用。共用一条时间标尺，父子缩进，并发的调用条重叠显示，关键路径自动标出。

数字照 trace 里的原样抄，不要估。

## 最小写法

```json
{
  "schema": 2,
  "kind": "waterfall",
  "title": "GET /checkout",
  "unit": "ms",
  "spans": [
    { "id": "root",  "name": "GET /checkout", "service": "gateway", "start": 0, "duration": 420 },
    { "id": "auth",  "name": "auth.verify", "service": "auth", "start": 5, "duration": 40, "parent": "root" },
    { "id": "cart",  "name": "cart.load", "service": "cart", "start": 50, "duration": 120, "parent": "root" },
    { "id": "db1",   "name": "SELECT cart", "service": "postgres", "start": 60, "duration": 90, "parent": "cart" },
    { "id": "price", "name": "pricing.quote", "service": "pricing", "start": 175, "duration": 230, "parent": "root" },
    { "id": "tax",   "name": "tax.calc", "service": "tax", "start": 190, "duration": 180, "parent": "price", "error": true }
  ]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `unit` | `ms`（默认）`s` `us` 等 | 时间单位，印在标尺和每条耗时后面 |
| `spans` | 数组 | 调用。必填。顺序不限：引擎按父子关系排成树，兄弟按开始时间排 |
| `spans[].id` | 文本 | 必填 |
| `spans[].name`（或 `label`） | 文本 | 调用名，如方法名、SQL、工具名 |
| `spans[].service` | 文本 | 所属服务，显示在名字旁边 |
| `spans[].start` | 非负数 | 相对整条 trace 起点的开始时间 |
| `spans[].duration` 或 `end` | 非负数 | 耗时，或结束时间。二选一 |
| `spans[].parent` | span id | 父调用。不写是根 |
| `spans[].status` | `error` `timeout` `retry` `cancelled` | 状态，印在耗时后面（「· 超时」）。`error` 和 `timeout` 标红。`"error": true` 等于 `"status": "error"` |
| `spans[].detail`（或 `note`） | 文本 | 补充说明，如缓存未命中、重试次数。图上不画（行里放不下），只在交互阅读器的详情卡里显示 |
| `spans[].critical` | `true` | 手动指定关键路径。写了任何一个，就不再自动推断 |
| `spans[].sources` | | 同 `README.md` |

## 关键路径

没有任何 span 写 `critical` 时，引擎从结束最晚的根调用开始往回找：每一层取结束最晚的子调用，再沿着它之前首尾相接、不重叠的兄弟调用往前走。这条链上的 span 都标成关键路径，读者看它就知道总耗时是谁拖的。

推断出的不是你要讲的那条，就自己写 `critical: true`。

关键路径上占总耗时两成以上的 span 在耗时后面加 `★`。图例下方自动印两行摘要：「总耗时」和「时间去向」——关键路径上**自身耗时**（减掉子调用之后）最多的前三个 span 和各自的占比。读者不用自己减。

按类着色的画风（`product-light` 等）里，每个 `service` 一种颜色，同一服务的调用颜色一致。

## 屏幕上

屏幕上引擎会多试一种把时间轴拉宽、铺满一屏的排法，和紧凑排法按同一套打分比较。短的 span 挤在一起、标签放不下时，拉宽的那种通常胜出。期刊、幻灯片不受影响。

## 常见规则码

| 规则码 | 意思 | 怎么改 |
|---|---|---|
| `waterfall/invalid-timing` | `start` 或 `duration` 不是非负数，或 `end` 早于 `start` | 照 trace 改数字 |
| `waterfall/unknown-parent` | `parent` 指向不存在的 span | 改拼写，或删掉 `parent` |
