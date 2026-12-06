# multipanel：论文多子图

一张图里排几幅子图，编号 (a)(b)(c)：整体架构 + 核心模块细化 + 训练流程，或者方法 A 和方法 B 并排。所有子图用同一种画风、同一档字号，编号自动对齐。

每幅子图就是一份普通的结构文件，可以是任何图种。

## 最小写法

```json
{
  "schema": 2,
  "kind": "multipanel",
  "title": "方法总览",
  "panels": [
    { "label": "训练", "figure": {
      "kind": "pipeline",
      "nodes": [
        { "id": "data", "kind": "data", "label": "数据集" },
        { "id": "model", "kind": "module", "label": "模型", "state": "trainable" },
        { "id": "loss", "kind": "operator", "label": "损失" }
      ],
      "edges": [["data", "model"], ["model", "loss"]]
    } },
    { "label": "推理", "figure": {
      "kind": "pipeline",
      "nodes": [
        { "id": "q", "kind": "data", "label": "查询" },
        { "id": "model", "kind": "module", "label": "模型", "state": "frozen" },
        { "id": "ans", "kind": "artifact", "label": "回答" }
      ],
      "edges": [["q", "model"], ["model", "ans"]]
    } }
  ]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `panels` | 数组 | 子图，按顺序编号 (a)(b)(c)…。必填 |
| `panels[].label` | 文本 | 子图标题，自动加编号：`训练` 显示成 `(a) 训练`。自己写了 `(a)` 开头就不再加 |
| `panels[].figure` | 一份结构文件 | 子图内容。`kind` 必写；`schema` 不写当 2 |
| `panels[].id` | 文本 | 可选，默认 `a` `b` `c`。回执里子图的报错以 `panel:<id>/` 开头 |
| `arrange` | `row`（默认）`column` `grid` | 子图横排、竖排或网格 |
| `cols` | 整数 | 网格的列数 |

不同子图里的 id 可以重复：上例两幅子图都有 `model`，互不影响。

## 怎么写更清楚

- 每幅子图本身就要能讲清一件事；子图之间的关系写在图注里，不跨子图连线。
- 两三幅子图横排最好读；四幅用 `"arrange": "grid", "cols": 2`。
- 去处放不下时引擎减少每行的子图数，再不行就把能转向的子图（流程、架构、树等）改成竖排。
- 屏幕上没写 `cols` 和 `arrange` 时，引擎还会试每行放一半、三分之一或一幅，以及把子图转成竖排，按首屏可读性和标签冲突挑一种；换列数要明显更好读才会换。写了 `cols` 或 `arrange` 就照写的排。
- 进论文时照常写 `--medium paper.<期刊>.double`；子图多、栏宽窄时回执会提示装不下，按提示拆图或换通栏。
- `fig diff` 对多子图目前只报「子图有改动」，不逐幅比较。
