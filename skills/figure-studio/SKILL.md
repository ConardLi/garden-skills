---
name: figure-studio
description: 用代码画图，一份结构文件出三种交付物：可点击探索的单文件交互 HTML、按期刊栏宽/幻灯片/小红书排好版的出版图（SVG、PDF、PNG），以及连线吸附在形状上、能直接改的 PPTX、draw.io、Excalidraw。覆盖系统架构图、C4、泳道流程、时序图、数据流、状态机、ER 图、UML 类图、目录树、思维导图、故障时间线、调用耗时瀑布、四象限、论文方法图与 (a)(b)(c) 多子图、技术路线图、手绘讲解图；读代码仓库画架构时把节点绑定到核验过的源码行号；还能出改动对比页（改前、改动、改后）。十七种画风（科研、手绘、工程）换画风自动重排，检查字号、对比度、色盲和灰度，公式用 $...$ 直接写。用户说「画个图」「架构图」「时序图」「ER 图」「流程图」「方法图」「技术路线图」「手绘风」「论文配图」「要能在 PPT 里改」「画一下这个仓库的结构」「这次改了什么画出来」「换个画风」，或贴来 Mermaid、draw.io、Excalidraw、Archify 想重画时使用。不用于柱状图、折线图这类数据统计图和照片级插画。
---

# Figure Studio

把一件事画成图，交到它要去的地方：发给同事点开就能探索的 HTML，塞进论文和幻灯片的矢量图，或者别人还要接着改的 PPTX。

**原理**：你只写结构文件 `fig.json`：有哪些东西、它们怎么连、怎么分组、先后顺序。没有坐标、颜色和字号。引擎按选定的画风量字、排版、走线，再按去处检查。所以同一份文件换画风不用重画，换去处会重新排，改一行只动那一处。

**你的分工**：读懂内容，决定这张图要说明哪一句话，选图种，写结构，看图，按回执改结构。位置和配色交给引擎。回执不会要你挪某个方块，你也不要写坐标。

---

## 适用范围

| 用户想要 | 怎么做 |
|---|---|
| 系统架构、部署拓扑、信任边界、C4、泳道流程、时序、数据流、状态机、ER、类图、目录树、思维导图、时间线、调用瀑布、四象限、多子图 | `schema: 2` 加对应 `kind`，见 `references/families/` |
| 论文方法图、框架图、技术路线图、分类树、循环图、方案对比 | `pattern` 版式（`schema: 1` 或 `2` 都行），见 `references/patterns/` |
| 读一个代码仓库，画出它的结构，点节点能看到源码 | `architecture` / `c4` 等图种 + `sources` + `--repo-root`，见「源码绑定」 |
| 手绘风讲解图、知识卡片，发公众号、小红书、放课件 | 任意图种 + 手绘画风 + `social.*` 去处 |
| 要一份能改的 PPTX、draw.io、Excalidraw | `--to pptx,drawio,excalidraw` |
| 同一张图改了一版，要让人看出改了什么 | `fig diff` |
| 已有 Mermaid（流程/时序/ER/类/状态/甘特）、draw.io、Excalidraw、Archify 图 | 先 `fig import`，再照常出图 |
| 柱状图、折线图、散点图 | ❌ 用 matplotlib、ECharts |
| 照片级插画、封面图 | ❌ 用 `gpt-image-2` |
| 图文混排的说明页、复盘文档 | ❌ 这里只出图：`fig finalize` 出好图，再放进文档或幻灯片 |
| 分子结构、电路、机械制图 | ❌ 有专业制图规范 |

图的规模不设上限：屏幕去处（交互 HTML）一百多个节点也能排。只有印刷和幻灯片这类固定尺寸的去处会算面积，装不下时报 `medium/physical-capacity`，那就拆成总览加细节，或者改交付交互 HTML。

---

## 工作流

```
1 读需求 ── 一句话、去处、读者 → 决定交付轨道
2 写结构 ── 选图种，只读那一页说明，写 fig.json
3 出图 ──── finalize 一条命令
4 按回执修 ─ 最多两轮，只改 fig.json
5 定画风 ── 用户在页面里换画风和版面挑；看不了 HTML 时给对照图
6 交付 ──── 文件路径、怎么读、做过哪些检查
```

脚本在 Skill 目录的 `scripts/` 下，下面写作 `fig`，即 `node <skill>/scripts/fig.mjs`。不需要装任何依赖，Node 18 以上直接跑。

### 第 1 步：读需求，选交付轨道

先确定三件事：

- **一句话**：读者看完记住什么。说不出这句话，图就画不清楚。
- **去处**：屏幕上看（发链接、贴 Wiki、技术评审）、印刷（哪个期刊、单栏还是通栏、学位论文、基金书）、幻灯片、README、公众号、小红书。
- **读者**：同行、评审、新人还是大众，决定标签用术语还是白话。

去处决定交付轨道：

| 轨道 | 什么时候 | 去处 | 默认产物 |
|---|---|---|---|
| **屏幕** | 工程评审、读代码、排查报告、文档里的大图、没说去处的工程类图 | `web.interactive`（不写 `--medium` 时 `schema: 2` 的默认） | 查看器 `<名字>.html`：缩放、搜索、节点详情、上下游、路径探针、核验过的源码；页面里能换画风和版面，导出跟随当前选择 |
| **出版** | 论文、学位论文、基金书、幻灯片、README、社交平台 | `paper.*` `thesis.cn` `grant.nsfc` `slide.*` `doc.*` `social.*` | 同一个查看器 `<名字>.html`（推荐画风 × 指定版面）加 `<名字>.svg`。用户在页面右上角「调整」里换画风和版面、看质量检查结果，挑定后点「复制参数」发回来，你按参数出投稿用的 PDF/PNG |

两条轨道可以同一份文件都走。从用户的话里推得出去处就直接用；推不出、猜错代价又大时才问，比如只说「论文配图」没说投哪里。拿不准先跑：

```bash
fig guide "梳理订单服务的下单和清结算链路，要能点开看源码"
```

它返回推荐的图种（`kind`）或版式、去处、画风，要读哪一页说明，以及要不要向用户确认（`ask`）。

排版和出图很快：**先出图，再让用户对着图做选择**，不要在动手前问一长串问题。

### 第 2 步：写结构

先选图种，然后**只读命中的那一页**：

| 要画的东西 | 写法 | 说明 |
|---|---|---|
| 系统、服务、部署、信任边界 | `"kind": "architecture"` | `references/families/architecture.md` |
| 人、系统、容器，能下钻到组件 | `"kind": "c4"` | `c4.md` |
| 带泳道的流程、审批、CI/CD | `"kind": "workflow"` | `workflow.md` |
| 一次调用里谁先谁后 | `"kind": "sequence"` | `sequence.md` |
| 按阶段分列的数据管线、血缘 | `"kind": "dataflow"` | `dataflow.md` |
| 状态和状态之间的迁移 | `"kind": "lifecycle"` | `lifecycle.md` |
| 表、字段、主外键 | `"kind": "erd"` | `erd.md` |
| 类、接口、继承和组合 | `"kind": "class"` | `class.md` |
| 目录树、能力拆解、组织架构 | `"kind": "tree"` | `tree.md` |
| 中心发散的知识图、大纲 | `"kind": "mindmap"` | `mindmap.md` |
| 按真实时间排开的事件 | `"kind": "timeline"` | `timeline.md` |
| 一次请求的耗时拆解 | `"kind": "waterfall"` | `waterfall.md` |
| 2×2 优先级、选型 | `"kind": "quadrant"` | `quadrant.md` |
| 论文的 (a)(b)(c) 分图 | `"kind": "multipanel"` | `multipanel.md` |
| 方法图、框架图、从输入到输出的主线 | `"pattern": "pipeline"` | `references/patterns/pipeline.md` |
| 技术路线图、分层架构 | `"pattern": "layers"` | `references/patterns/layers.md` |
| 分类、拆解 | `"pattern": "tree"` | `references/patterns/tree.md` |
| 飞轮、迭代闭环 | `"pattern": "cycle"` | `references/patterns/cycle.md` |
| 方案并排比较 | `"pattern": "compare"` | `references/patterns/compare.md` |

`schema: 2` 的各图种还共用一套外壳字段（`role`、`focal`、`brand`、`sources`、`metrics`、`views`、`cards`），`brand` 写常见叫法就行，标志在第一次 `finalize` 时取到同目录的 `fig-brands.json`（`references/brands.md`），在 `references/families/README.md`，第一次写 `schema: 2` 时读一遍。别把时序、状态机、ER 硬凑成流程图，专门的图种画得对、查得严。

一个最小的例子：

```json
{
  "schema": 2,
  "kind": "architecture",
  "title": "下单链路",
  "nodes": [
    { "id": "web",   "role": "frontend", "label": "Web / App" },
    { "id": "gw",    "role": "gateway",  "label": "API Gateway", "note": "JWT + 限流" },
    { "id": "order", "role": "service",  "label": "Order Service", "focal": true },
    { "id": "pg",    "role": "database", "label": "Orders DB", "brand": "postgresql" },
    { "id": "mq",    "role": "queue",    "label": "order.events", "brand": "apache-kafka" }
  ],
  "boundaries": [{ "id": "vpc", "type": "vpc", "label": "Production VPC", "members": ["gw", "order", "pg", "mq"] }],
  "edges": [
    { "from": "web", "to": "gw", "label": "HTTPS" },
    { "from": "gw", "to": "order", "label": "gRPC" },
    { "from": "order", "to": "pg", "label": "写订单" },
    { "from": "order", "to": "mq", "label": "Outbox", "kind": "async" }
  ],
  "mainPath": ["web", "gw", "order", "pg"]
}
```

写结构时守这几条，图的好坏大半取决于它们：

- **一张图一个结论**。两个结论就画两张，或者用 `views` 给同一张大图定几个命名视角。
- **数组的先后就是阅读顺序**。引擎照这个顺序摆，不替你重排。主线上的东西按出场顺序写。
- **标签写短**。一个名字，最好不超过八个字或三个英文词。解释放 `note`，再长放图注或 `metrics`。
- **角色按含义选**（`role`、`kind`），不要为了某个形状去选。
- **重点只标一两个**。
- **只画真有的东西**。模块名、表名、调用关系以用户材料或你读过的代码为准，缺了就问，不要补全想象中的组件。
- **补出来的要标出来**。为了让图读得通、你推测补上的节点或边界（材料没提，但「应该有个网关」），写 `"assumed": true`：画成虚线框加问号，图例里列「待确认」。交付时逐个告诉用户。不标就等于声称它真的存在。
- **用户点名要看到的，记进 `requirements`**。「要体现幂等」「标出重试」「把第三方支付画出来」这类要求，逐条写 `{ "need": "幂等键", "by": ["idem"] }`（`by` 写 id、`from->to` 或标签）。确实不画的写 `"dropped": "原因"`。引擎核对每条都落在图上，漏了报 `struct/dropped-requirement`，回执里列出画了几条、漏了哪条、放弃了哪条。
- **需求按层描述时写 `tiers`**。「整体分为 A 层、B 层、C 层」这种说法，用 `tiers` 把各层的顶层边界从上到下列出来（见 `architecture.md`「分层」）；不写的话区域会一字横排，连线多时又宽又难读。
- **不写任何外观**。`x`、`color`、`fontSize` 这类字段会被拒绝。要影响排版，写各页列出的意图：分组、泳道、`mainPath`、`flow`、`break`、`side`、网格格子，以及三个通用意图：`"near": "<id>"`（架构图里让一个节点或边界挨着某个元素所在的框摆）、顶层 `"layout": { "wrap": 2 }`（长链分成几段折行）、时间线的 `"axis": { "breaks": "auto" }`（剪掉长时间的空白，默认就是 auto）。

标签里可以写公式：`"$\\mathcal{L}_{\\text{CE}}$"`、`"$\\sigma(QK^\\top/\\sqrt{d_k})V$"`，支持的写法见 `references/math.md`。

### 第 3 步：出图

```bash
fig finalize arch.fig.json --json                                    # 屏幕轨道：查看器
fig finalize method.fig.json --medium paper.nature.double --json      # 出版轨道：查看器 + SVG
```

一条命令跑完校验、排版、全部质量门和渲染：

- **两条轨道都产同一种 HTML**：`out/<名字>.html` 是单文件查看器，断网能开。打开就是排好的图，界面只有三个常驻按钮：调整、演示、导出。「调整」面板里的打样册是这张图在各画风下的缩略图（适合当前版面的在前，推荐的有标记），版面按网页、文档、论文、幻灯片、社交分组；换了以后在浏览器后台重排，不卡页面，样张会被「重新打样」过去。没过质量检查时，比例尺旁有一个红色记号和条数，点开能在图上看到圈注。导出 SVG、PNG、PPTX、draw.io、Excalidraw 都跟随当前选择，「调整」和「导出」面板里都有「复制参数」。
- **屏幕轨道**：不写 `--medium` 的 `schema: 2` 图默认 `web.interactive`，只出 `<名字>.html`。默认画风 `product-light`（按含义着色、类别图标、靛蓝主线标 ①②③、图下自动图例），读者系统是深色时页面自动换成孪生的 `product-dark`，位置不变。图例只列这张图用到的类别和线型；不要图例写顶层 `"legend": false`。整张图缩到窗口里字小于 11 px 时，页面先按可读尺寸从主线起点打开，提示可按 0 看全图，回执有 `screen/first-screen-legibility` 提醒，考虑拆图或折行。本机有 Chrome 时，`finalize` 还会按 1600×1000 真打开页面量首屏字号，回执的 `firstScreen` 记着量到的数，不够读报 `screen/first-screen-measured` 警告；不想开浏览器加 `--no-browser-check`（或环境变量 `FIG_NO_BROWSER_CHECK=1`）。超过 30 个组件、有多个顶层边界的架构图，页面先开分组概览（每个边界一个框），点框展开到完整的图，链接带 `?overview=0` 直接看全图。
- **出版轨道**：不写 `--style` 时，引擎按版面适合的画风依次试，用第一种通过的（回执里 `styleChoice` 写着试了哪些），产 `<名字>.html` 和 `<名字>.svg`。用户挑定后从页面「复制参数」拿到一行 `fig export` 命令。用户说了画风就 `--style <画风>`，先读 `styles/<画风>/STYLE.md`。
- **对照图**：`--styles auto3` 出三种画风拼成的 `out/<名字>.sheet.png`。只在用户看不了 HTML（比如只能在对话里看图），或你自己要并排看几种画风时用。
- **要几种格式**：`--to html,svg,pdf,png,pptx,drawio,excalidraw`。`--to studio` 是旧名字，现在等于 `html`，下个版本去掉。
- **体积**：查看器带着排版引擎，示例图约 630 KB，40 节点的图约 880 KB。只要浏览、不用换画风时加 `--no-engine`，体积约减半（示例图约 290 KB），页面里只能看推荐的那一版，换画风要复制参数回命令行。
- 模板宽度不在表里时加 `--width 120mm`；全部去处 `fig mediums`，常用的见 `references/mediums.md`。

产物在结构文件旁边的 `out/`：`<名字>.html` 或 `.svg`、`<名字>.receipt.json`（回执）、`<名字>.scene.json`（排好的骨架）。退出码 0 表示至少一种画风通过；`--json` 的输出就是精简回执，直接读它。

边改边看用 `fig preview arch.fig.json`：只监听 `127.0.0.1`，保存后自动重编；没过门禁时页面保留上一份好图，角落浮层给出规则码和修法。

### 第 4 步：按回执修

回执里的 `errors` 必须修完，`warnings` 看情况。每条带规则码、量到的数值和可选修法：

```json
{ "code": "medium/physical-capacity", "subject": "fig",
  "message": "Natural layout needs 970.7 × 587.6 pt at 18 pt minimum font floor, exceeding 幻灯片 16:9's physical width (864 pt).",
  "fixes": [{ "op": "flow", "value": "down" }, { "op": "shorten", "maxUnits": 6 }, { "op": "move-to-caption" }, { "op": "split-figure" }, { "op": "medium", "value": "web.interactive" }] }
```

修法都在内容层面：缩短标签、细节移到 `note` 或图注、拆图、换去处、调顺序、换角色。**先用排版意图，最后才删内容**：太宽太挤先试 `layout.wrap`、`near`、`axis.breaks`（回执的 `fixes` 里 `op: "layout-intent"` 就是这个意思）；要删东西前看一眼 `requirements`，用户点名要的不能删，真放不下就记成 `dropped` 并告诉用户。读 `references/repair.md` 里对应规则码的一段，改 `fig.json`，再跑同一条命令。

精简回执里的 `layoutNote` 是一句「已自动尝试 X，还差 Y」：引擎已经试过的排法（转向、折行、换列数、截轴……）和还没解决的几条。上面列过的排法不用再手写一遍；`fixes` 已按「排版意图在前、拆图在后」排好，从第一条往下试。

最多修两轮。还过不了，通常是这张图装得太多，把情况告诉用户，建议拆图、换去处或改交互 HTML，不要硬调。没过的产物不会覆盖上一次通过的文件，只留 `<名字>.failed.svg` 供你查看。

### 第 5 步：定画风

十七种画风分科研、手绘、工程三组，怎么挑见 `references/styles/INDEX.md`。去处会排除一部分：期刊只接受科研组（手绘的字是轮廓，过不了「文字可编辑」）；深色画风不能印刷。引擎会拦下不合规的组合。

让用户打开 HTML，点右上角「调整」（或按 `A`），在打样册里挑：每种画风都是这张图本身排出来的缩略图，适合当前版面的排在前面，推荐的那种带「推荐」标记，悬停能在样张上预览，点击才换上；换上后比例尺旁会标出没过的质量检查。用户把「复制参数」的内容发回来，就按里面的画风和版面出终稿。用户看不了 HTML 时才出对照图，每种画风一句话说气质和适合场合。同一项目后面还有图，就锁定，让整套图一个样：

```bash
fig lock method.fig.json --style ml-paper-pastel --medium paper.nature.double
fig set check figures/*.fig.json        # 检查一组图的字号、配色、形状是否一致
```

用户给了一张喜欢的参考图，想要同样的画风：读 `references/style-extract.md`。

### 第 6 步：交付

```bash
fig export method.fig.json --style ml-paper-pastel --medium paper.nature.double --to pdf,pptx,drawio
```

| 格式 | 能改到什么程度 |
|---|---|
| `html` | 单文件查看器，断网能开，没有外链。能浏览，也能换画风和版面再导出。流光动效只是叠加层，导出的图里没有 |
| `svg` | 真文字、按语义分层、id 稳定。手绘画风的字是轮廓，另有一份看不见的真文字供搜索和读屏 |
| `pdf` `png` | 矢量 PDF，页面等于画布；PNG 按去处分辨率。需要本机有 Chrome、Edge 或 Chromium |
| `pptx` | 原生形状和文本框，连接线粘在连接点上，拖动方块连线跟着走 |
| `drawio` `excalidraw` | 边带 `source`/`target` 或绑定，分组是容器 |

细节见 `references/export.md`。回复用户时写三件事，用用户的语言，尽量短：

1. 文件路径。
2. 一句话说明这张图怎么读，再加一句怎么用页面：点节点看详情，`/` 或 `⌘K` 搜索；右上角「调整」可以换画风和版面，「导出」出 PPTX、draw.io 等。出版轨道还要说：挑定后点「复制参数」把内容发回来，你按它出投稿用的 PDF 和 PNG（浏览器里不出 PDF）。
3. 做过哪些检查。**自动检查通过和你亲眼看过图是两回事，要分开说**。想看终稿效果时出一张复查图 `fig review <fig.json> --style S --medium M`（原大、局部放大、灰度、三种色盲模拟），看完有问题仍然只改 `fig.json`。

去处的数字不是出自官方页面时，回执里有 `note`，原样转告用户，比如学位论文版心宽度是估的。

---

## 源码绑定：读仓库画架构

画一个真实仓库时，节点可以带 `sources`，查看器里点节点就能看到对应代码：

```json
"repository": { "url": "https://github.com/org/repo", "revision": "<git rev-parse HEAD 的 40 位>" },
"nodes": [{ "id": "auth", "role": "security", "label": "Auth", "sources": [{ "path": "src/auth/jwt.ts", "lines": [12, 58], "symbol": "verify" }] }]
```

```bash
fig finalize arch.fig.json --repo-root . --json
```

- 先读代码再画。`sources` 只写你真的打开看过的文件和行号；关系只画你在代码里看到的调用、引用、读写。
- 引擎在那个 commit 下核对文件存在、行号不越界、URL 里没有凭证，**有一处不过整张图不出**（`stage: "repo"`）。改对路径和行号，不要删掉 `sources` 来绕过。
- 只有核验过的路径和片段进查看器；SVG、PDF、PPTX 里没有源码标记。
- 查看器里的上下游和路径只沿你声明的边走，是图上的可达关系，不是线上真实调用链，向用户转述时别说成后者。

---

## 改图和对比

**小改**：用户说「加一个缓存」「把重排器标成重点」，只改 `fig.json` 对应的几行，再跑 `finalize`。上次通过的排版记在 `<名字>.layout.json`，小改动会沿用；想让引擎重挑方案加 `--relayout`。

**给人审改动**：

```bash
fig diff old.fig.json new.fig.json      # → <新名>.diff.html（Before / Changes / After）、.diff.svg、.diff.json
```

元素按 `id` 对齐，所以改动前后 `id` 不要变。说改了什么以回执为准，不要自己数。CI 里加 `--exit-code`。细节见 `references/diff.md`。

**旧图**：`fig import mermaid|drawio|excalidraw|archify <文件> --out x.fig.json`，导入后补上 `title` 再出图。见 `references/import.md`。

---

## 什么时候读什么

| 时机 | 读什么 |
|---|---|
| 写 `schema: 2` 图种 | `references/families/README.md`，再加命中的 `references/families/<kind>.md` 一页 |
| 用版式画方法图、路线图 | `references/patterns/<版式>.md`，只读这一个 |
| 标签里要写公式 | `references/math.md` |
| 用户点名画风，或要改造画风 | `styles/<画风>/STYLE.md`，最多两个 |
| 没定画风，想知道怎么挑 | `references/styles/INDEX.md` |
| 回执有错误 | `references/repair.md` 里对应规则码的一段 |
| 去处拿不准，或要自定义宽度 | `references/mediums.md` |
| 要用张量、矩阵、词元、文档、用户这些零件 | `references/parts.md` |
| 要导出可编辑格式，或者查看器的细节 | `references/export.md` |
| 对比两个版本 | `references/diff.md` |
| 用户给了参考图要同样画风 | `references/style-extract.md` |
| 用户给了旧图 | `references/import.md` |
| 要画技术栈标志（`brand`），或离线、内网出图 | `references/brands.md` |

`style.json`、`metrics.json`、`scripts/` 是给引擎的，不用读。

---

## 中文和手写字体

- 中文换行遵守避头尾，中西文之间自动留空，`模型 A` 和 `模型A` 效果一样。
- 手绘画风的拉丁字母用随包的 Patrick Hand。中文手写字体「小赖」有 22 MB，不随包；没装时中文用系统楷体类字体、以真文字输出，回执有 `type/font-fallback` 提醒。
- 用户要正宗手写中文，先征得同意再下载（OFL 许可，校验哈希，放用户缓存目录）：`fig fonts install xiaolai` 看说明，用户同意后加 `--yes`。

除了这一条命令，Skill 不联网，也不收集任何数据。

---

## 底线

- **不交付没过质量门的图。** 退出码非 0、回执 `status` 是 `fail`，都不算完成。用户坚持要，可以 `export --force`，并明说哪条没过。
- **不编内容。** 组件、表、调用、数字、流程以用户材料或你读过的代码为准；源码位置只写看过的。
- **手绘画风不用于要求文字可编辑的期刊，深色画风不用于印刷。** 引擎会拦。
- **不把图说成「已核对符合某期刊规范」。** 可以说按 `fig mediums` 记录的规范检查过，并说明核对情况。
- **环境有问题先自检。** `fig doctor` 列出能出哪些格式、缺什么。
