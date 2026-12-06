# workflow：泳道流程

谁在什么时候做哪一步：审批流、CI/CD、上线 Runbook、应急预案。每个角色或系统一条泳道，步骤按列从左往右推进，跨泳道的交接一眼能看出来。

只有一条线、没有「谁来做」的区分，用 v1 的 `pipeline`。

## 最小写法

```json
{
  "schema": 2,
  "kind": "workflow",
  "title": "报销审批",
  "lanes": [
    { "id": "emp", "label": "员工" },
    { "id": "mgr", "label": "经理" },
    { "id": "fin", "label": "财务" }
  ],
  "nodes": [
    { "id": "submit", "lane": "emp", "label": "提交报销", "type": "start" },
    { "id": "review", "lane": "mgr", "label": "审核" },
    { "id": "ok",     "lane": "mgr", "label": "预算内？", "type": "decision" },
    { "id": "fix",    "lane": "emp", "label": "补充票据" },
    { "id": "pay",    "lane": "fin", "label": "打款" },
    { "id": "done",   "lane": "fin", "label": "结束", "type": "end" }
  ],
  "edges": [
    ["submit", "review"], ["review", "ok"],
    { "from": "ok", "to": "pay", "label": "是" },
    { "from": "ok", "to": "fix", "label": "否" },
    { "from": "fix", "to": "review", "kind": "feedback", "label": "重新提交" },
    ["pay", "done"]
  ],
  "mainPath": ["submit", "review", "ok", "pay", "done"]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `lanes` | 数组，元素是字符串或 `{ id, label }` | 泳道，按顺序从上到下（`flow: "down"` 时从左到右）。不写时整张图一条泳道 |
| `nodes` 或 `steps` | 数组 | 步骤。必填 |
| `nodes[].lane` | 泳道 id | 不写放第一条泳道；写了不存在的报 `workflow/unknown-lane` |
| `nodes[].type` | 见下表 | 步骤种类，决定形状 |
| `nodes[].col` | 整数，从 0 起 | 钉在第几列。不写由引擎按连线先后分列 |
| `nodes[].label` `note` `tag` | 文本 | 同 `architecture.md` |
| `nodes[].state` `brand` `focal` `sources` | | 同 `README.md` |
| `edges` | `[from, to, 标签?]` 或对象 | 端点只能是步骤 |
| `edges[].kind` | `flow` `emphasis` `async` `security` `feedback` `skip` | 线型，含义同 `architecture.md`。`feedback` 是退回、重做 |
| `phases` | `[{ "label": "准备", "fromCol": 0, "toCol": 1 }]` | 阶段带，画在泳道上方，跨越第 `fromCol` 到 `toCol` 列。只在横向流程里画 |
| `mainPath` | 步骤 id 数组 | 正常路径，尽量拉直 |
| `flow` | `right` `down` | 默认 `right`：泳道横排，步骤从左往右 |

## 步骤种类 `type`

| `type` | 形状 |
|---|---|
| `step`（默认），或任意 `role` | 圆角矩形 |
| `start` `end` `terminator` | 胶囊。`end` 自动标重点 |
| `decision` `gateway` `condition` | 菱形 |
| `fork` `join` | 窄条，表示并行分叉、合流 |
| `security` | 判断类配色的矩形 |
| `error` | 带错误角标 |

## 引擎怎么排

- **列**：没钉 `col` 的步骤按连线拓扑分列，同一列的步骤上下对齐；有环路时先断开回边再分列。要让两个泳道里的步骤并排，给它们写同一个 `col`。
- **交接**：跨泳道的线走泳道之间的空隙，退回线从外侧绕。
- **退回线走泳道缝**：屏幕上，跨泳道的 `feedback` 线优先沿两条泳道之间的缝横着走，不贴着别的步骤穿过泳道内部；同一条缝要走几条退回线时，引擎把这条缝按条数加宽，线和线之间留出间距。菱形一个角已经有线进出时，另一条线不再挤同一个角。
- 判断节点的出边写上 `是`/`否` 这类标签，读者才知道每条路的条件。
- 横排放不下时，泳道名先移到泳道上方让出宽度，还不够就整张图转成竖排泳道。
- **屏幕上长流程会折段**：步骤列太多、首屏读不清时，引擎会试把流程切成两三段上下堆叠，每段有自己的一组泳道，重复出现的泳道名后加「（续）」，按交叉和首屏可读性挑最好的一种。想固定段数，顶层写 `"layout": { "wrap": 2 }`。写了 `phases` 时不折段。
- **返工步骤放在回流处**：只被退回线连到、又只连回去的步骤（「补充材料」这种），屏幕上放在它退回到的那一列后面，不再排到流程末尾、让回路线横跨整张图。
- **同名退回线并成一条**：屏幕上几条 `feedback` 线退回到同一个步骤、标签也相同（几处的「驳回」）时，从同一侧进入的会在入口前汇成一条。从不同方向回来的线各走各的，不为了合并而绕路。

`end` 会自动标重点，再手动标重点时注意一张图最多两个。
