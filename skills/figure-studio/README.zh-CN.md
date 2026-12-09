# Figure Studio Skill

**用代码画图。一份结构文件交出三样东西：一个能点开探索的交互式 HTML 页面，一张按去处尺寸出的发表用图，一份拿回去还能改的 PPTX 或 draw.io 文件。**

[English](./README.md) · [返回集合首页](../../README.zh-CN.md)

![Figure Studio Skill](../../dist/imgs/covers/figure-studio.webp)

---

## 这是什么？

`figure-studio` 让 Agent 画工程师和研究者真正要用的图：系统架构、C4、泳道流程、时序图、数据流、状态机、ER 图和 UML 类图、树、思维导图、故障时间线、调用瀑布、四象限、带 (a)(b)(c) 分图的论文方法图、技术路线图和手绘讲解图。

Agent 只写一份结构文件：有哪些东西、谁连着谁、谁和谁一组、先后顺序。里面没有坐标、颜色和字号。引擎按所选画风自己的字宽量出每个标签，排版、走线，按去处检查一遍，然后才画出来。所以同一份文件换任何画风、任何去处都会重新求解，改一行只变一处。

适合：

- 读一个代码仓库，画出它的架构，每个方块都链到核对过的源码行
- 设计评审和故障复盘，用一个 HTML 文件分享
- 方法图和路线图，按期刊栏宽、学位论文或基金申请书的尺寸出图，黑白打印也分得清
- 幻灯片和文档，另给一份能改的 PPTX 或 draw.io
- 公众号、小红书上的手绘讲解图
- 展示一张图两个版本之间改了什么
- 把旧的 Mermaid、draw.io、Excalidraw 或 Archify 图重画一遍

不做：数据统计图（柱状、折线、散点）和照片级插画。

---

## 示例

十二张图，每种图种或版式一张，各用最合适的画风和去处。文件里都没有坐标：点开图就是它的结构文件，都在 [`assets/examples/showcase`](./assets/examples/showcase)。`node scripts/tools/build-gallery.mjs` 能重新画出这些图。

<table>
<tr>
<td align="center" width="25%"><a href="./assets/examples/showcase/ai-support.fig.json"><img src="../../dist/imgs/figure-studio/gallery/ai-support.webp" alt="AI 客服平台" /></a><br /><sub><code>architecture</code> · product-light<br />AI 客服平台</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/rag-method.fig.json"><img src="../../dist/imgs/figure-studio/gallery/rag-method.webp" alt="RAG 方法图" /></a><br /><sub><code>pipeline</code> · ml-paper-pastel<br />RAG 方法图</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/oauth-pkce.fig.json"><img src="../../dist/imgs/figure-studio/gallery/oauth-pkce.webp" alt="OAuth PKCE 登录" /></a><br /><sub><code>sequence</code> · product-dark<br />OAuth PKCE 登录</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/order-lifecycle.fig.json"><img src="../../dist/imgs/figure-studio/gallery/order-lifecycle.webp" alt="订单状态机" /></a><br /><sub><code>lifecycle</code> · swiss-grid<br />订单状态机</sub></td>
</tr>
<tr>
<td align="center" width="25%"><a href="./assets/examples/showcase/commerce-erd.fig.json"><img src="../../dist/imgs/figure-studio/gallery/commerce-erd.webp" alt="电商数据模型" /></a><br /><sub><code>erd</code> · blueprint<br />电商数据模型</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/release-workflow.fig.json"><img src="../../dist/imgs/figure-studio/gallery/release-workflow.webp" alt="发布流程" /></a><br /><sub><code>workflow</code> · console-dark<br />发布流程</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/payment-incident.fig.json"><img src="../../dist/imgs/figure-studio/gallery/payment-incident.webp" alt="支付事故时间线" /></a><br /><sub><code>timeline</code> · editorial-hairline<br />支付事故时间线</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/checkout-trace.fig.json"><img src="../../dist/imgs/figure-studio/gallery/checkout-trace.webp" alt="下单链路追踪" /></a><br /><sub><code>waterfall</code> · product-light<br />下单链路追踪</sub></td>
</tr>
<tr>
<td align="center" width="25%"><a href="./assets/examples/showcase/system-design.fig.json"><img src="../../dist/imgs/figure-studio/gallery/system-design.webp" alt="系统设计脑图" /></a><br /><sub><code>mindmap</code> · sticky-notes<br />系统设计脑图</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/nsfc-roadmap.fig.json"><img src="../../dist/imgs/figure-studio/gallery/nsfc-roadmap.webp" alt="国自然技术路线图" /></a><br /><sub><code>layers</code> · cn-thesis<br />国自然技术路线图</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/paper-panels.fig.json"><img src="../../dist/imgs/figure-studio/gallery/paper-panels.webp" alt="论文多分图" /></a><br /><sub><code>multipanel</code> · journal-plain<br />论文多分图</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/data-flywheel.fig.json"><img src="../../dist/imgs/figure-studio/gallery/data-flywheel.webp" alt="数据飞轮" /></a><br /><sub><code>cycle</code> · chalkboard<br />数据飞轮</sub></td>
</tr>
</table>

---

## 一份结构，三种交付

**一个交互式查看器。** 不管是屏幕上看的图还是要印刷的图，`finalize` 都写出一个自包含的 HTML 文件，不发任何外部请求。图像看样台上的样张一样铺满页面，四角有裁切标记，左下是比例尺；界面浮在上面，只有调整、演示、导出三个按钮。读者可以缩放拖动，在一个命令面板里（`/` 或 `⌘K`）搜节点、源码文件、画风和版面，点方块看带关键指标和核验源码的详情卡，追上游和下游，探查两个节点之间的路径，按角色筛选，切换视角，进入 C4 容器的下一层。超过 30 个组件的架构图先打开分组概览，每个边界一个框，点开回到完整的图里那一块。「调整」里是打样册：这张图本身在每种画风下的缩略图，适合当前版面的排在前面；挑一种画风或换个版面，浏览器后台重新排版，排好后样张被重新打样，节点移到新位置。同一个面板能并排模拟灰度和三种色盲，把论文图放进按真实尺寸画的期刊页面，并在图上圈出每一条没过的质量检查。导出的 SVG、PNG、PPTX、draw.io、Excalidraw 跟随页面上看到的样子，「复制参数」给出一行命令，在命令行出同一张图的投稿用 PDF。

![打开了节点详情卡的交互式查看器](../../dist/imgs/figure-studio/reader.webp)

**发表用图。** 印刷、幻灯片和社交平台用的图，画布就是最终尺寸：Nature 单栏图宽 89 mm，6 pt 的字印出来就是 6 pt。交付前检查几何、字号、对比度、色盲和灰度。没过的回执会写明哪条规则、量到多少、内容上可以怎么改，不会让你把哪个框挪 12 px。尺寸固定的去处会重新排版：状态机改成竖排，ER 的分域折行，时间线压缩，多分图改列数。

**能改的办公文件。** PPTX 里是原生形状，连接线粘在形状上，拖动方块线跟着走。draw.io 的边带 `source` 和 `target`，Excalidraw 的箭头带绑定，ER 表、UML 类和生命线都保留各自的结构。

---

## 还能做什么

**核对过的源码证据。** 节点引用了文件和行号时，`--repo-root` 会在钉住的提交上核对：文件存在，行号在范围内，URL 里没有凭据。有一项不过，整张图都不出。只有核对过的代码片段会进查看器；静态导出不带源码角标。上游、下游和路径的结果只沿声明过的边走，页面上也写明了这一点。

**按 id 对齐的对比。** `fig diff old.fig.json new.fig.json` 写出一个「改前 / 改动 / 改后」（Before / Changes / After）页面。元素按 `id` 匹配，不按位置，所以改了名的方块显示为改动，而不是删掉一个再加一个。多分图逐个分图比较。

![对比页](../../dist/imgs/figure-studio/diff.webp)

**标签里的公式。** 任何标签里都可以写 `$\sigma(QK^\top/\sqrt{d_k})V$`。它会先量出尺寸，再排成真正的 SVG 文字，支持上下标、分式和根号；导出到办公格式时转成 Unicode。

**一整套图一个样。** 一篇论文的几张图共用一份锁文件，画风、字号、笔迹种子都一致，`set check` 检查整套。也可以给一张参考图，派生一个画风包。

---

## 十七种画风

![同一份结构文件的十二种画风](../../dist/imgs/figure-studio/styles.webp)

| 组 | 画风 |
|---|---|
| 科研 | `ml-paper-pastel` `journal-plain` `print-grayscale` `textbook-line` `cn-thesis` |
| 手绘 | `sketch-marker` `whiteboard` `notebook` `chalkboard` `pencil-draft` `sticky-notes` |
| 工程 | `product-light` `product-dark` `console-dark` `editorial-hairline` `blueprint` `swiss-grid` |

画风做到几何这一层：线条、填充、字体、节点形状、连线走法。手绘线条由种子生成，离骨架的距离不能超过设定值，所以检查过的排版画出来也不会走样。质量门守住显而易见的规矩：期刊不收描边手写字，印刷不收深色底。

## 去处

内置 29 个去处：不限尺寸的屏幕画布；Nature、Science、IEEE、Cell 的单栏和通栏；NeurIPS、ICML、CVPR、ACL；中文学位论文和国自然申请书；16:9 和 4:3 幻灯片；文档和 GitHub README；小红书和公众号。每条都记了来源和核对日期。其他宽度用 `--width 120mm`。

---

## 用起来是什么样

> 读一下这个仓库，画出一个结账请求是怎么流过去的。我想点一个方块就看到代码。

Agent 读代码，写一份带 `sources` 的 `architecture` 结构文件，跑 `finalize --repo-root .`，交给你一个 HTML 文件。

> 帮我画一张 RAG 方法总览图，要投 NeurIPS，通栏宽。

你会先拿到三种画风的对照图，选定后拿到 PDF、SVG 和一份能改的 PPTX。之后你说「把重排器标成重点」「加一个缓存」，只改结构文件里对应的那几行。

也可以自己跑：

```bash
node scripts/fig.mjs finalize arch.fig.json --repo-root . --to html,pptx
node scripts/fig.mjs finalize method.fig.json --medium paper.neurips --styles auto3
node scripts/fig.mjs preview  arch.fig.json                 # 在 127.0.0.1 上实时刷新
node scripts/fig.mjs diff     old.fig.json new.fig.json
node scripts/fig.mjs import   mermaid legacy.mmd --out x.fig.json
node scripts/fig.mjs doctor
```

---

## 依赖

核心路径没有任何依赖，Node 18 以上直接跑：校验、排版、质量门、SVG、HTML、PPTX、draw.io、Excalidraw、对比。

| 能力 | 需要 | 说明 |
|---|---|---|
| PDF、PNG | 本机的 Chrome、Edge 或 Chromium | 自动发现，不下载 |
| 中文手写字体 | 小赖字体，22 MB，OFL | 征得同意后才下载，并校验哈希。不装时中文用系统的毛笔类字体 |
| 源码核对 | `git` | 只在图里引用了源码时需要 |

除了下载字体这一条命令，Skill 不联网，不收集数据。

---

## 现状和边界

如实说明几件事：

- **还没有让 Agent 实跑的基准测试，也没有盲评。** `evals/` 里有六类共 84 道题，`scripts/tuning/` 能给每次运行打分，汇总一次通过率、修复轮数和最常见的错误码。但还没有人用 Agent 从头到尾跑过一遍，也没有和同类 Skill 对比打分。
- **很大的随机图**：80 个节点以上的随机 DAG 偶尔会留下一小段共线重叠，质量门会报出来。真实的架构稀疏得多，都能过。
- **幻灯片很紧**：有些元素多的图种在 16:9、18 pt 下放不下，会直接说明（`medium/physical-capacity`）。拆成几张，或者交付交互式页面。
- **公式**支持常见的行内子集（上下标、希腊字母、分式、根号、字体、重音符号）。矩阵和多行环境不支持。
- **PPTX 的连线绑定**是通过解析文件核对的。用于正式场合前，请在 PowerPoint、Keynote 或 WPS 里拖一下方块试试。
- **期刊规范**：Nature 对过官方指南，Science 和 IEEE 对过官方说明，Cell 来自第三方汇总。会议的字号是建议值，以投稿须知为准。
- 纯代码画的图没有图像模型的插画感。它保证的是字准、可改、事实可核对、合规。

---

## 文件结构

```text
figure-studio/
├── SKILL.md                 给 Agent 的指令
├── references/families/     每个图种一页说明
├── references/              版式、画风、去处、按回执修、导出、对比、公式、导入、品牌标志 …
├── styles/<画风>/           STYLE.md、style.json、metrics.json、preview.svg
├── scripts/fig.mjs          命令行入口
├── scripts/families/        每个图种一个编译器
├── scripts/layout/          分层排版、复合网格、端口、总线
├── scripts/lib/             量字、走线、质量门、笔、渲染、导出、对比、取品牌标志
├── scripts/core/            结构定义、Scene v2、公式、品牌标识、原子写入
├── scripts/exporters/       查看器和对比页
├── scripts/repo/            源码证据核对
├── scripts/tuning/          测试题打分和基准汇总
├── assets/                  页面模板、去处、示例、随包字体
└── evals/                   84 道测试题和它们的输入文件
```

## 致谢

- [rough.js](https://github.com/rough-stuff/rough)（MIT）：手绘线条和排线填充的思路。
- [Excalidraw](https://github.com/excalidraw/excalidraw)：手绘图解的视觉语言。
- [Patrick Hand](https://fonts.google.com/specimen/Patrick+Hand)（OFL-1.1，随包）和[小赖字体](https://github.com/lxgw/kose-font)（OFL-1.1，按需下载）。
- Okabe 和 Ito、Paul Tol 的色盲安全配色；Machado 等人 2009 年的色觉模拟矩阵；Ottosson 的 OKLab。
- [PaperBanana](https://github.com/dwzhu-pku/PaperBanana) 归纳的 NeurIPS 方法图风格指南。
- Sugiyama、Tagawa、Toda 1981 年关于分层排版的论文；Wybrow、Marriott、Stuckey 2009 年关于正交连接线布线的论文。
