# 导入旧图

用户贴来 Mermaid，或者给了 draw.io、Excalidraw、Archify 文件，想重画成像样的图。导入只保留结构：节点、连线、分组。位置、颜色、字体都丢掉，由排版引擎和画风重新决定。

导入的结果是草稿。它替你省掉抄写，判断还得你来做。

## Mermaid

```bash
fig import mermaid old.mmd --out method.fig.json
```

按第一行判断图种，转成对应的原生图种：

| Mermaid | 结构文件 | 说明 |
|---|---|---|
| `graph` / `flowchart` | schema 1 流程图 | 形状猜 `kind`，`-.->` 是 `async`，指回前面的边是 `feedback`，`subgraph` 是分组 |
| `sequenceDiagram` | `kind: sequence` | `actor` 读成 `role: user`；`-->>` 是 `return`，`-)` 是 `async`；`+`/`-` 和 `activate` 读成激活条；`alt/opt/loop/par/critical/break` 读成片段；`Note over A,B` 读成注释 |
| `erDiagram` | `kind: erd` | 实体块里的 `PK` `UK` `FK` 和注释保留；`||--o{` 这类鸦脚符号换算成 `cardinality` |
| `classDiagram` | `kind: class` | `<|--` 继承、`..|>` 实现、`*--` 组合、`o--` 聚合、`-->` 关联、`..>` 依赖；`<<interface>>` 读成 `stereotype` |
| `stateDiagram` / `-v2` | `kind: lifecycle` | `[*]` 读成开始和结束；`<<choice>>` 是 `decision`；复合状态摊平 |
| `gantt` | `kind: timeline` | `section` 是泳道；任务按开始日期成为事件，时长写进 `detail`；`after x` 会推算日期；`milestone`、`crit`、`done` 换成事件类型 |

不读的：`style` `classDef` `linkStyle`、序列图的 `box` 和 `rect`、类图的多重性标注、状态图的并发分区、甘特图的 `excludes`。丢掉了什么，`notes` 里都会写明。饼图、象限图、git 图等其他 Mermaid 图种会直接报错，照着写结构文件。

用户把 Mermaid 贴在对话里时，存成文件再导入；内容很短的话，直接照着写结构文件更快。

## draw.io

```bash
fig import drawio old.drawio --out method.fig.json
```

- 有文字的形状成为节点，圆柱、菱形、椭圆、平行四边形等按形状猜 `kind`。HTML 标签里用换行隔开的第二行起读成 `note`。
- 两端都接在形状上的连接线成为边。没接上的线读不出来，报告里会说有几条，需要在 draw.io 里重新接好，或者手工补边。
- 里面放了其他形状的形状成为分组。
- 节点顺序按它们在页面上的位置：横向展开的图从左到右，纵向的从上到下。
- 只读第一页。

## Excalidraw

```bash
fig import excalidraw old.excalidraw --out method.fig.json
```

- 带文字的矩形、椭圆、菱形成为节点；文字里手动换的行，第一行是标签，其余是 `note`。
- 空图形下方紧挨着的文字（或和它编在一组的文字）算它的标签，图标式节点就是这样画的。
- 两端绑定在图形上的箭头成为边；没绑定的端点按落在哪个图形上去猜，报告里会写猜了几处。
- Frame 和包住其他图形的大框成为分组，可以嵌套。
- 虚线框是 `external`，虚线箭头是 `async`。手绘线条和图片丢弃。

## Archify

```bash
fig import archify old-system.architecture.json --out old-system.fig.json
```

Archify 的语义字段（`components`/`boundaries`/`connections`、`participants`/`messages`、`entities`/`relationships` 等）本来就能直接读，迁移只做四件事：

1. 去掉手写的几何：`pos` `size` `width` `via` `y` `fromSide` `labelDy` `pad` `viewBox` 等，坐标交给排版引擎。
2. `diagram_type` 换成 `kind`，`meta.title` 提到顶层，输出 `schema: 2`。
3. 时序图的激活条是像素区间，先换算成消息上的 `activate` / `deactivate`；阶段色带（`segments`）丢弃并在 `notes` 里点名。
4. ER 图的 `fromCardinality` / `toCardinality` 换算成 `cardinality`。

边界的 `wraps` 原样保留：一个边界的成员是另一个的子集（或完全相同、写在后面）时，自动嵌套进去。Archify 的 `explainer` 页面不支持导入，把每个面板里的图单独导入。

## 图片

用户给的是一张图片（截图、扫描件）时，看图读出节点和关系，写成结构文件，并请用户核对一遍内容。箭头方向和文字最容易读错。

## 导入之后

1. 读一遍 `notes`，它列出了猜的地方和丢掉的东西。
2. 补 `title`。
3. 逐个检查 `kind`。导入只能按形状猜，含义要你来定。
4. 主线明确的话写上 `mainPath`。
5. 标签太长的缩短，解释挪到 `note`。
6. 节点太多就拆图。旧图往往什么都往里放。
7. 照常 `finalize`。

导入过来的旧图常常超过画风的节点上限，或者线很乱。这时别照搬，先问用户这张图最想说明什么，再决定留哪些。
