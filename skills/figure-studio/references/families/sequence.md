# sequence：时序图

参与者之间按时间先后发消息：API 调用链、缓存回源、鉴权握手、多 Agent 协作。参与者横排，时间从上往下走。

## 最小写法

```json
{
  "schema": 2,
  "kind": "sequence",
  "title": "下单",
  "participants": [
    { "id": "u", "label": "用户", "role": "user" },
    { "id": "w", "label": "网页端", "role": "frontend" },
    { "id": "a", "label": "订单服务" },
    { "id": "p", "label": "支付网关", "role": "external" }
  ],
  "messages": [
    { "from": "u", "to": "w", "label": "提交订单" },
    { "from": "w", "to": "a", "label": "POST /orders", "activate": true },
    { "from": "a", "to": "a", "label": "校验库存" },
    { "from": "a", "to": "p", "label": "charge(card)" },
    { "fragment": "alt", "branches": [
      { "guard": "扣款成功", "events": [
        { "from": "p", "to": "a", "label": "ok", "kind": "return" },
        { "from": "a", "to": "w", "label": "order.created", "kind": "async" }
      ] },
      { "guard": "被拒", "events": [
        { "from": "p", "to": "a", "label": "declined", "kind": "return" },
        { "note": "重试一次", "over": ["a", "p"] }
      ] }
    ] },
    { "from": "a", "to": "w", "label": "201 Created", "kind": "return", "deactivate": true },
    { "from": "w", "to": "u", "label": "下单成功", "kind": "return" }
  ]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `participants` | 数组，元素是字符串或对象 | 参与者，从左到右的顺序就是数组顺序。必填 |
| `participants[].id` `label` `note` | 文本 | 顶部盒子里的名字和说明 |
| `participants[].role` | 见 `README.md` 的角色表 | 默认 `backend` |
| `participants[].brand` `sources` | | 同 `README.md` |
| `messages` 或 `events` | 数组 | 按时间先后写。元素是消息、备注或片段。必填 |

**消息**

| 字段 | 取值 | 说明 |
|---|---|---|
| `from` `to` | 参与者 id | 相同就是自调用，画成回到自己的小环 |
| `label` | 文本 | 消息名、方法名 |
| `kind` | `sync`（默认）`return` `async` `emphasis` `security` | 实线、虚线返回、异步、强调、安全 |
| `activate` | `true` | 这条消息到达时，接收方的激活条开始 |
| `deactivate` | `true` | 这条消息发出后，发送方的激活条结束 |
| `id` | 文本 | 可选。要用 `fig diff` 精确对比改版时写上，见下 |

**备注**：`{ "note": "文本", "over": ["a", "p"] }` 横跨几个参与者，或 `{ "note": "文本", "at": "a" }` 贴着一个参与者。

**片段**：`{ "fragment": "<类型>", "guard": "条件", "events": [...] }`，有多个分支时写 `"branches": [{ "guard": "...", "events": [...] }, ...]`。类型有 `alt`（多选一）`opt`（可选）`loop`（循环）`par`（并行）`break`（中断）`critical`（临界区）`seq`（只是加个框）。片段可以嵌套。

屏幕去处上，紧跟在一条消息后面、只解释这条消息的备注，会并进消息标签的第二行，不再单独占一行。期刊和幻灯片照旧单独画。

## 怎么写更清楚

- 一张时序图讲一次交互。超过 8 个参与者或 30 条消息，拆成两张。
- 返回消息用 `kind: "return"`，读者靠虚线区分请求和响应。
- 激活条要成对：`activate` 写在进来的那条消息上，`deactivate` 写在这个参与者最后发出的那条上。
- 两个参与者之间消息很多、以后会改版时，给消息写 `id`。不写时 `fig diff` 按发送方和接收方对齐，中间插一条会让后面几条显示成「改了」。
