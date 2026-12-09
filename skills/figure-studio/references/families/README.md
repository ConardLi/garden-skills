# schema 2 图种：共用字段

`schema: 2` 的图用 `kind` 选图种，每种图有自己的一页说明，只读命中的那一页。这一页是各图种都认的外壳字段。

| `kind` | 画什么 | 说明 |
|---|---|---|
| `architecture` | 系统架构、部署拓扑、信任边界 | `architecture.md` |
| `c4` | C4 模型：人、系统、容器，可下钻到组件 | `c4.md` |
| `workflow` | 泳道流程、审批、CI/CD、应急预案 | `workflow.md` |
| `sequence` | 时序图：调用链、握手、回源 | `sequence.md` |
| `dataflow` | 按阶段分列的数据管线、字段血缘 | `dataflow.md` |
| `lifecycle` | 状态机：订单、任务、发布的状态流转 | `lifecycle.md` |
| `erd` | 数据库表结构、主外键、基数 | `erd.md` |
| `class` | UML 类图 | `class.md` |
| `tree` | 目录树、能力拆解、组织架构 | `tree.md` |
| `mindmap` | 思维导图、课程大纲 | `mindmap.md` |
| `timeline` | 故障复盘、版本史、里程碑 | `timeline.md` |
| `waterfall` | 一次请求的调用耗时瀑布（trace） | `waterfall.md` |
| `quadrant` | 2×2 象限：优先级、技术选型 | `quadrant.md` |
| `multipanel` | 论文 (a)(b)(c) 多子图 | `multipanel.md` |

`pipeline` `layers` `tree` `cycle` `compare` 也能写成 `schema: 2`，字段和 `references/patterns/` 里的 v1 写法一样。

## 外壳

```json
{
  "schema": 2,
  "kind": "sequence",
  "title": "下单",
  "subtitle": "生产环境，单区域",
  "caption": "图注，交互阅读器里显示在图下方",
  "lang": "zh-CN"
}
```

- `kind` 不写时引擎按字段猜：有 `participants` 当时序图，有 `tables` 当 ER 图……猜错的代价比写一个词大，**总是写上**。
- `id` 只能用字母、数字、`_ . : / -`，以字母或下划线开头。同一张图里所有 id 不重复。
- `schema: 2` 不写 `--medium` 时默认 `web.interactive`：只出一种画风，直接产交互阅读器 `<名字>.html`。
- 换到固定尺寸的去处时引擎会重新排：状态机、C4 转成竖排或折行，思维导图改成单侧展开，ER 图的业务域分两行，时间轴和耗时轴压缩，泳道标题移到泳道上方，多子图改列数。文档（`doc.inline`）和期刊单栏、通栏上所有图种的样例都能过。
- 幻灯片最难：`slide.16x9` 只有 400 pt 高，最小字号 18 pt。样例里 C4、数据流、思维导图、多子图、象限、树、调用瀑布能放下；架构（11 个组件）、时序（9 条消息）、状态机（7 个状态）、类图、ER、时间线、泳道还放不下，回执报 `medium/physical-capacity`。这时拆成两页，或者换 `doc.canvas`，不要硬缩。

## 不写外观

`x` `y` `w` `h` `width` `height` `size` `position` `points` `via` `color` `fill` `stroke` `fontSize` `fontFamily` `labelDx` `labelDy` 等字段一律报 `struct/presentational-field` 错误。要影响排版，写各页列出的意图字段：泳道、列、阶段、分组、`mainPath`、网格格子。唯一例外是象限图条目的 `size: "sm" | "md" | "lg"`。

## 角色 `role`

节点类字段大多认 `role`，引擎把它映射到画风里的语义类，决定形状和颜色。按含义选：

| 写 `role` | 归到 | 写 `role` | 归到 |
|---|---|---|---|
| `service` `backend` `worker` `processor` `container` `component` `system` `ai` `model` | 模块 | `database` `store` `cache` `storage` | 存储 |
| `frontend` `client` `ui` `data` `source` | 数据/界面 | `queue` `bus` `stream` `event` | 事件 |
| `gateway` `security` `auth` `policy` `proxy` `firewall` `waf` `iam` | 网关/安全（方框，判断色） | `user` `person` `actor` `consumer` | 人 |
| `decision` | 判断（菱形） | `observability` `artifact` | 产物 |
| `external` `cloud` `infra` | 外部系统 | | |

不认识的 `role` 按模块画。网关和鉴权守着一条路，不是分支，所以画成方框；只有 `decision` 画菱形。旧图要保持网关是菱形，顶层写 `"semantics": 1`。

## 各图种都认的可选字段

| 字段 | 写在哪 | 作用 |
|---|---|---|
| `focal: true` | 节点 | 重点。一张图最多两个 |
| `brand` | 节点、参与者 | 技术栈角标，写常见叫法即可：`postgres` `redis` `kafka` `k8s` `aws`。第一次 `finalize` 时从 Simple Icons 取来存进同目录的 `fig-brands.json`；写错名字回执报 `brand/not-found` 并给出最接近的名字。见 `references/brands.md` |
| `sources` | 节点、表、类、事件、span | 源码位置 `[{ "path": "src/a.ts", "lines": [42, 88], "symbol": "dispatch" }]`。必须配 `repository` 和 `--repo-root`，见下 |
| `metrics` | 节点 | 任意键值，只在交互阅读器的详情卡里显示 |
| `views` | 顶层 | 命名视角 `[{ "id": "write", "label": "写路径", "focus": ["api", "pg"] }]`，阅读器里一键切换 |
| `cards` | 顶层 | 阅读器底部的摘要卡 `[{ "title": "结论", "items": ["……", "……"] }]` |
| `assumed: true` | 节点、分组/边界 | 推测补全、用户没说过的元素。画成虚线框，标题后带问号，图例里列「待确认」。不要用它掩盖瞎编：拿不准的东西宁可不画 |
| `near` | 节点、分组 | 屏幕上把它放在另一个元素旁边：`"near": "pay"`。只影响屏幕排版，期刊和幻灯片不动。id 写错报 `struct/unknown-near` 警告 |
| `side` | 架构图的组件、边界 | 屏幕上放在 `left` `right` `above` `below` 哪一侧，比如外部系统 `"side": "below"`。只影响屏幕排版。值写错报 `struct/unknown-side` 警告 |
| `layout` | 顶层 | `{ "wrap": 2 }`：屏幕上把主轴折成 2–4 行。主线太长、首屏读不清时用，见 `screen/first-screen-legibility`。架构图太长时引擎也会自己试折行 |
| `legend` | 顶层 | 自动图例。屏幕去处（`web.*`、`doc.canvas`）默认开，期刊和幻灯片默认关；`false` 关掉，`true` 强制打开。只列这张图用到的类别和线型。导出 PPTX、draw.io、Excalidraw 时图例也一起带上，是可以单独挪动、删除的图形 |
| `requirements` | 顶层 | 需求台账，见下 |

### 需求台账 `requirements`

用户点名要看的东西，逐条写下由哪个元素画出来。回执的 `figure.requirements` 会报 `shown / missing / dropped`，漏掉的报 `struct/dropped-requirement` 警告。

```json
"requirements": [
  { "need": "幂等键", "by": ["idem"] },
  { "need": "超时重试", "by": ["order->pay"] },
  { "need": "审计日志", "dropped": "这张图只画写路径，审计在数据流图里" }
]
```

- `by` 写 id、`from->to`（一条边）或元素上的原样标签。
- 放不下时先用 `layout.wrap`、`near`、`side`、时间轴的 `axis.breaks` 腾地方，不要悄悄删掉。确实要拿掉的写 `dropped` 和理由，交付时告诉用户。
- 不写 `requirements` 时不检查，也不多花 token；用户列了三条以上要求时再写。

## 源码绑定

```json
"repository": { "url": "https://github.com/org/repo", "revision": "<40 位 commit SHA>", "linkMode": "web" }
```

- `revision` 必须是完整的 40 位 SHA，`git rev-parse HEAD` 拿。`url` 里带用户名、密码或 token 直接报错。本地仓库没有远端时写 `"linkMode": "local-only"`。
- 声明了 `sources` 就要带 `--repo-root <仓库目录>`：引擎在那个 commit 下核对文件存在、行号不越界，过了才把代码片段放进阅读器；静态导出（SVG、PDF、PPTX）不带源码标记。
- `sources` 只写你真的打开看过的文件和行号。核对不过整张图不出。

## 回执里常见的结构错误

| 规则码 | 意思 | 怎么改 |
|---|---|---|
| `struct/dangling-edge` | 连线或消息指向不存在的 id | 补上那个元素，或删掉这条线 |
| `struct/duplicate-id` | id 重复 | 改成唯一的 |
| `struct/node-id` | id 缺失或含非法字符 | 按上面的 id 规则改 |
| `struct/no-nodes` | 这类图的主体数组是空的 | 看各页「最小写法」里哪个数组必填 |
| `struct/presentational-field` | 写了坐标或外观字段 | 删掉，改写意图字段 |
| `struct/kind` | `kind` 拼错 | 用上面表里的名字 |
| `struct/dropped-requirement`（警告） | 台账里某条要求没有元素画它 | 补上元素，或用排版意图腾地方，或写 `dropped` 和理由 |
| `struct/unknown-near`（警告） | `near` 指向不存在的 id | 改正 id |

几何、字号、对比度类的规则码和 v1 一样，查 `references/repair.md`。
