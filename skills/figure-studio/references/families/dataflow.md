# dataflow：按阶段分列的数据管线

数据从源头经过哪些处理落到哪里：ETL、特征工程、日志管线、字段级血缘、敏感数据走向。每个阶段一列，列头写阶段名，敏感数据单独标出来。

要表达的是调用关系而不是数据流向，用 `architecture`。

## 最小写法

```json
{
  "schema": 2,
  "kind": "dataflow",
  "title": "用户行为数仓",
  "stages": ["采集", "清洗", "建模", "服务"],
  "nodes": [
    { "id": "app",   "label": "App 埋点", "role": "source", "stage": 0, "outputs": ["user_id", "event", "ts"] },
    { "id": "kafka", "label": "原始日志", "role": "queue", "stage": 0, "brand": "apache-kafka" },
    { "id": "clean", "label": "去重脱敏", "stage": 1, "inputs": ["user_id", "event", "ts"], "outputs": ["uid_hash", "event", "ts"] },
    { "id": "dwd",   "label": "明细表", "role": "database", "stage": 2, "pii": true },
    { "id": "agg",   "label": "日活汇总", "stage": 2, "inputs": ["uid_hash", "ts"] },
    { "id": "bi",    "label": "报表", "role": "frontend", "stage": 3 }
  ],
  "flows": [
    ["app", "kafka"],
    ["kafka", "clean", "JSON"],
    { "from": "clean", "to": "dwd", "classification": "PII" },
    ["clean", "agg"],
    ["agg", "bi", "每小时"]
  ],
  "mainPath": ["app", "kafka", "clean", "agg", "bi"]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `stages` | 数组，元素是字符串或 `{ id, label }` | 阶段，一个阶段一列，从左到右 |
| `nodes` | 数组 | 处理节点。必填 |
| `nodes[].stage` | 阶段序号（从 0 起）、阶段 id 或阶段名 | 放在哪一列。不写由引擎按连线先后分列 |
| `nodes[].row` | 整数 | 同一列里的上下顺序，小的在上。不写由引擎按减少交叉排 |
| `nodes[].role` | 见 `README.md` 的角色表 | 默认 `processor` |
| `nodes[].pii` | `true` | 含个人敏感信息：加 `PII` 标记并换状态色 |
| `nodes[].inputs` `outputs` | 字段名数组 | 声明字段血缘，见下 |
| `nodes[].label` `note` `tag` `brand` `state` `focal` `sources` | | 同 `architecture.md` |
| `flows` 或 `edges` | `[from, to, 标签?]` 或对象 | 数据流 |
| `flows[].classification` | 文本 | 数据分级，如 `PII` `内部`，接在标签后面显示成 `[PII]` |
| `flows[].kind` | `flow` `emphasis` `async` `security` `feedback` | 线型，含义同 `architecture.md` |
| `flows[].channel` | 短文本，如 `实时` `离线` | 这条流属于哪条管线。有两种及以上时，每种管线的线用一种颜色，图例按管线列出条数。主线（`mainPath`）上的边仍用重点色 |
| `mainPath` | id 数组 | 主管线，尽量拉直 |

## 字段血缘检查

节点写了 `inputs`，并且它的上游节点写了 `outputs` 时，引擎核对每个输入字段都能在上游的输出里找到。找不到报 `dataflow/lineage-mismatch` 警告，列出缺的字段和上游实际有的字段。上游没写 `outputs` 就不检查，不会冒报。

上例里 `agg` 要 `uid_hash` 和 `ts`，上游 `clean` 的输出里都有，通过。

## 怎么写更清楚

- 阶段名用动词或名词短语，四到六个阶段最好读。
- 敏感数据用 `pii` 标节点、用 `classification` 标线，比在标签里写「（敏感）」更醒目，也能进回执。
- 实时和离线两条链路并存时，给每条流写 `channel`，比在标签里写「实时」「离线」更好读：颜色一眼分开，图例自动解释。
