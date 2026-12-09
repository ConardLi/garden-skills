# lifecycle：状态机

一个对象在哪些状态之间流转：订单、工单、发布、任务重试。正常路径拉成一条主线，等待、失败、重试这些分支挂在主线上下，回退的转移从外侧绕回去。

## 最小写法

```json
{
  "schema": 2,
  "kind": "lifecycle",
  "title": "文档审阅",
  "states": [
    { "id": "start",     "label": "开始", "type": "start" },
    { "id": "draft",     "label": "草稿" },
    { "id": "review",    "label": "审阅中", "note": "两位审阅人" },
    { "id": "check",     "label": "通过？", "type": "decision" },
    { "id": "published", "label": "已发布", "type": "success" },
    { "id": "rejected",  "label": "被退回", "type": "failure" },
    { "id": "archived",  "label": "已归档", "type": "terminal" }
  ],
  "transitions": [
    ["start", "draft"],
    ["draft", "review", "提交"],
    ["review", "check"],
    ["check", "published", "是"],
    ["check", "rejected", "否"],
    ["rejected", "draft", "修改"],
    ["published", "archived", "过期"]
  ]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `states` 或 `nodes` | 数组 | 状态。必填 |
| `states[].type` | 见下表 | 状态种类，决定形状、颜色和能不能上主线 |
| `states[].label` `note` `tag` `focal` `sources` | | 同 `architecture.md` |
| `transitions` 或 `edges` | `[from, to, 事件?]` 或对象 | 转移。标签写触发它的事件 |
| `transitions[].kind` | `flow` `emphasis` `async` `security` `feedback` `skip` | 线型。`dashed` 当 `feedback` |
| `mainPath` | 状态 id 数组 | 主线。不写时引擎推断，见下 |

## 状态种类 `type`

| `type` | 画法 | 上主线 |
|---|---|---|
| `active`（默认） | 矩形 | 可以 |
| `start` | 胶囊 | 是起点 |
| `decision` | 菱形 | 可以 |
| `success` | 胶囊，自动标重点 | 可以 |
| `completed` `terminal` | 胶囊 | 可以 |
| `waiting` | 数据类配色 | 不上 |
| `failure` | 外部类配色，带错误角标 | 不上 |

颜色按状态类别走：起止和成功一色、进行中一色、等待一色、失败一色，图例里按这几类列出。错误角标只画在 `failure` 上。`pending` 当 `waiting`，`failed` `error` `cancelled` 当 `failure`，`final` `end` 当 `terminal`。

## 引擎怎么排

- **主线推断**：没写 `mainPath`（或少于两个状态）时，从 `start` 状态出发，沿转移找最长的一条链；回边不算，`waiting` 和 `failure` 不上主线。没有 `start` 状态时，从第一个没有转移进来的状态出发，再没有就从第一个状态出发。
- **回边**：沿主线往回走的普通转移自动当作 `feedback`，从主线外侧绕回，不和正向的线挤在一起。
- **分支**：不在主线上的状态排在主线的上方或下方，和它相连的主线状态对齐。
- 推断的主线不是你想要的，就显式写 `mainPath`。
- **屏幕上画起点实心圆**：主线从 `start` 状态出发时，屏幕去处在它前面加一个 UML 式的实心小圆点，连一条线进 `start`，读者一眼知道从哪开始。这个圆点不进图例、不算主线编号，期刊、幻灯片不画。
- **窄的去处**（文档、期刊单栏、小红书）横排放不下时，整张图转成竖排：主线从上往下，等待状态在左，失败、终态在右。

`success` 会自动标重点，再手动标重点时注意一张图最多两个。
