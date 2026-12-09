# 画风目录

一种画风是一个文件夹：`styles/<画风>/`，里面有给你读的 `STYLE.md`、给引擎读的 `style.json` 和 `metrics.json`、一张标准样图 `preview.svg`。

画风管到几何这一层：线条怎么画、填充用什么、字体、每种 `kind` 画成什么形状、连线走直角还是曲线、间距多大。换画风时排版会重算，所以手写字体下方块会变宽，直线连线的画风里箭头会走对角。

## 十七种画风

| 组 | 画风 | 一句话 | 适合 | 不适合 |
|---|---|---|---|---|
| 科研 | `ml-paper-pastel` | 浅色分区，圆角模块，暖色标可训练、冷色标冻结 | 机器学习方法图，NeurIPS、ICML、CVPR、ACL | 要求黑白可印的场合 |
| 科研 | `journal-plain` | 黑色细线，色盲安全的浅色填充，直角连线 | Nature、Science、Cell、IEEE 这类期刊 | 想要活泼观感的讲解图 |
| 科研 | `print-grayscale` | 纯黑白，靠形状、线型和填充图案区分 | 学位论文、基金申请书、要黑白打印的材料 | 屏幕上看的图 |
| 手绘 | `sketch-marker` | 抖动的双线轮廓，彩色排线填充，手写字 | 公众号、小红书、课件、讲解图 | 期刊投稿 |
| 手绘 | `whiteboard` | 粗记号笔，不填色，一两种强调色，直线箭头 | 讲思路、白板推演、幻灯片 | 节点多、关系密的图 |
| 手绘 | `notebook` | 方格纸，铅笔线，荧光笔涂重点 | 学习笔记、知识卡片 | 正式汇报 |
| 工程 | `console-dark` | 深色底，等宽字，彩色描边 | 开发者文档、技术分享的深色幻灯片 | 任何要印刷的去处 |
| 工程 | `editorial-hairline` | 暖色纸底，细线，只有重点用强调色；分组画成一条栏线，屏幕上分组归属可能看错时画成闭合框 | 文档、README、汇报、论文里偏克制的图 | 需要用颜色区分很多类别的图 |
| 科研 | `textbook-line` | 藏青单色线描，衬线字，斜体注释，朱红批注式重点 | 教材、讲义、期刊、学位论文 | 要靠颜色区分多类的图 |
| 科研 | `cn-thesis` | 宋体标签、黑体标题，纯黑白，灰底和纹理分类 | 学位论文、国自然申请书、黑白打印的中文材料 | 屏幕讲解图、社交平台 |
| 手绘 | `chalkboard` | 墨绿黑板，颗粒粉笔线，每类一种彩色粉笔描边 | 课件、讲解视频、深色幻灯片 | 任何要印刷的去处 |
| 手绘 | `pencil-draft` | 米白纸，石墨铅笔线和灰色排线，红铅笔圈重点 | 方案草图、讨论稿、博客 | 期刊；要用颜色分很多类的图 |
| 手绘 | `sticky-notes` | 墙面上的实色便利贴，稳的马克笔线 | 工作坊总结、用户旅程、看板、小红书 | 期刊；线很多的图 |
| 工程 | `blueprint` | 晒图蓝底加方格，白色细线框不填色，等宽注释 | 深色幻灯片、技术分享、白皮书、交互阅读器 | 任何要印刷的去处 |
| 工程 | `swiss-grid` | 纯白、粗黑线、粗体字、一块实心红，分组是栏线（屏幕上分组不是整行、或旁边还有组外的框时画成闭合框） | 幻灯片、README、汇报、海报 | 窄栏期刊；轻松的讲解场合 |
| 工程 | `product-light` | 白底浅色卡片，按含义着色加类别图标，靛蓝主线标 ①②③，自动图例 | 交互阅读器（默认）、产品和技术文档、讲解页 | 期刊和黑白印刷 |
| 工程 | `product-dark` | `product-light` 的深色孪生，查看器随读者系统的深浅色自动切换 | 深色页面、深色幻灯片、阅读器夜间 | 任何要印刷的去处 |

`fig styles` 列出全部画风（含项目里派生的），带组别、笔和字体。

## 怎么挑

**先看去处**。去处会排除一部分画风：

- 期刊和会议：只能用科研组（`journal-plain`、`ml-paper-pastel`、`print-grayscale`、`textbook-line`、`cn-thesis`），`paper.neurips` 这类会议也接受 `editorial-hairline`。手绘画风的字是轮廓，过不了「文字可编辑」的要求；深色底（`console-dark`、`blueprint`、`chalkboard`）不能印。
- 学位论文、基金申请书：首选 `print-grayscale` 或 `cn-thesis`（宋体加黑体，更贴国内模板）。彩色画风在灰度下可能分不开类别。
- 屏幕（`web.interactive`、`doc.canvas`）：默认 `product-light`，读者系统是深色时查看器自动换成 `product-dark`。用户说「深色」「暗色」才直接用 `product-dark`；说「终端」「控制台」才用 `console-dark`。
- 幻灯片、文档：浅色和深色都可以；深色会场用 `console-dark`、`blueprint`、`chalkboard`。
- 社交平台：手绘组（`sketch-marker`、`whiteboard`、`notebook`、`chalkboard`、`pencil-draft`、`sticky-notes`）最合适，`editorial-hairline` 也行。

**再看内容**：

- 有可训练、冻结这类状态，或者用了张量、词元这些零件 → `ml-paper-pastel`。
- 要靠颜色区分五六种类别 → `ml-paper-pastel` 或 `sketch-marker`。
- 只想突出一两个重点，其余都安静 → `editorial-hairline` 或 `whiteboard`。
- 想要强烈、海报式的一个重点 → `swiss-grid`。
- 讲课、教材、讲义 → `textbook-line`（印刷）或 `chalkboard`（屏幕）。
- 还在讨论、想让人知道「这是草稿」→ `pencil-draft`。
- 归类、头脑风暴、用户旅程 → `sticky-notes`。
- 关系密、线多 → 直角连线的画风（科研和工程两组）。手绘画风的曲线在线多时容易乱。

**用户没指定时**，`finalize` 不带画风会按去处适合的画风依次试，用第一种通过的出查看器 HTML。用户在页面「调整」的打样册里看这张图在各画风下的缩略图，悬停预览，自己挑。不要替用户做这个决定。用户看不了 HTML 时用 `--styles auto3` 出三种（尽量来自不同的组）拼成的对照图。

## 用画风的三种方式

1. **直接用**。读它的 `STYLE.md`，知道它适合什么、忌讳什么。
2. **改造**。在结构文件旁边建 `styles/<新名字>/style.json`，用 `"extends": "<画风>"` 继承，只写要改的键。比如把强调色换成品牌色：

   ```json
   { "id": "acme-hairline", "extends": "editorial-hairline", "color": { "focal": { "anchor": "#0b63f6", "fill": "#e8f0fe", "stroke": "#0b63f6", "text": "#0845ad" } } }
   ```

   改造后的画风过同样的质量门，对比度不够会报错。
3. **从参考图派生**。见 `references/style-extract.md`。

## 一套图用一个画风

一篇论文、一份申请书、一组推文里的图，定下第一张后用 `fig lock` 锁住画风、去处、字号和笔迹种子，后面的图自动沿用。`fig set check` 检查整套是否一致。

## 新增画风

复制一个最接近的画风文件夹，改 `style.json`，写 `STYLE.md`，然后：

```bash
node scripts/tools/build-metrics.mjs     # 用到新字体时重建字宽表
node scripts/tools/build-previews.mjs    # 重画样图和回归快照（schema 1 七种版式 + schema 2 每个图种）
node --test scripts/test/engine.test.mjs
```

新画风会自动进入 schema 2 快照：`assets/examples/v2/` 里每个图种各一张，在新画风下也必须全部过质量门。快照记在 `scripts/test/snapshots-v2.json`，按「图种/画风」记 SVG 哈希和尺寸，排版有变化时测试会列出是哪个图种、尺寸从多少变成多少。改动是有意的，就重跑 `build-previews.mjs`；不是，就去查那个图种。新增图种时在 `assets/examples/v2/` 放一个 `<kind>.fig.json`（只用拉丁字母，保证各机器一致），测试会检查每个图种都有样例。

一个画风要同时满足两条才算能发布：在所有版式上都过质量门；放进对照图里，一眼看得出和别的画风不一样。写 `STYLE.md` 时问自己：换三个完全不同的主题，这些规则还成立吗？
