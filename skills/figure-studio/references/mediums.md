# 去处

去处决定三件事：图最宽多宽、字最小多小、接受哪些字体和颜色。画布单位就是最终尺寸：印刷类用 pt，屏幕类用 px。

`fig mediums` 列出全部去处。下表是常用的。

## 论文和申请书

| 去处 | 宽度 | 标签字号 | 最小字号 | 字体 | 核对情况 |
|---|---|---|---|---|---|
| `paper.nature.single` / `.double` | 89 mm / 183 mm，最高 170 mm | 6–7 pt | 5 pt | Arial 或 Helvetica，文字须可编辑 | 已对官方指南 |
| `paper.science.1col` / `.2col` / `.3col` | 57 / 121 / 184 mm | 6–7 pt | 5 pt | Helvetica 优先 | 已对官方说明 |
| `paper.ieee.single` / `.double` | 88.9 mm / 182 mm | 9–10 pt | 8 pt | Helvetica、Times New Roman、Arial | 已对官方说明 |
| `paper.cell.single` / `.double` | 85 mm / 174 mm | 6–8 pt | 6 pt | Arial | 第三方汇总，未核对官方 |
| `paper.neurips` | 5.5 英寸（通栏） | 7–9 pt | 6 pt | 不限 | 宽度取自模板，字号是建议值 |
| `paper.icml.single` / `.double` | 3.25 / 6.75 英寸 | 7–9 pt | 6 pt | 不限 | 同上 |
| `paper.cvpr.single` / `.double` | 3.25 / 6.875 英寸 | 7–9 pt | 6 pt | 不限 | 同上 |
| `paper.acl.single` / `.double` | 7.7 cm / 16 cm | 7–9 pt | 6 pt | 不限 | 宽度已对官方格式说明 |
| `thesis.cn` | 150 mm（估） | 9–10.5 pt | 7.5 pt | 宋体、黑体、Times New Roman | 各校不同，按模板改 |
| `grant.nsfc` | 146 mm（估） | 9–10.5 pt | 7.5 pt | 同上 | 按 Word 默认页边距估 |

论文类去处：

- 要求色盲可分。`thesis.cn` 和 `grant.nsfc` 还要求灰度可分，因为多半黑白打印。
- 不接受手绘画风和深色画风。引擎会拦下来。
- 标题不画进图里。`title` 留给图注，会写进 SVG 的 `<title>`。
- 核对情况不是「已对官方」的，回执里带 `note`，交付时要告诉用户去对照投稿须知或学校模板。

## 幻灯片、文档、社交平台

| 去处 | 尺寸 | 标签字号 | 最小字号 | 说明 |
|---|---|---|---|---|
| `slide.16x9` | 图占 12 × 5.56 英寸，页面 13.33 × 7.5 英寸 | 18–28 pt | 14 pt | 上方留给页标题。PPTX 导出是整页 |
| `slide.4x3` | 页面 10 × 7.5 英寸 | 18–28 pt | 14 pt | |
| `doc.inline` | 720 px 宽 | 13–15 px | 12 px | 文档、博客正文里的图 |
| `doc.wide` | 1080 px 宽 | 14–16 px | 12 px | 通栏图 |
| `doc.readme` | 840 px 宽 | 13–15 px | 12 px | GitHub 正文栏约 846 px |
| `social.xhs` | 1080 × 1440 px，固定画布 | 30–46 px | 26 px | 小红书 3:4 竖图，标题画在图上方 |
| `social.wechat` | 1080 px 宽，高度不限 | 30–40 px | 26 px | 公众号正文配图 |
| `social.wechat-cover` | 900 × 383 px，固定画布 | 22–34 px | 18 px | 公众号封面 2.35:1 |

这几类的数字是这个 Skill 自己定的，没有官方规范。社交平台的字号按「1080 px 宽的图在手机上约 390 pt 宽」换算，26 px 约等于 9.4 pt。

## 别名

用户常说的名字可以直接用：`nature`、`science`、`ieee`、`cell`、`neurips`、`icml`、`cvpr`、`acl`、`thesis`、`nsfc`、`ppt`、`slide`、`readme`、`doc`、`xhs`、`wechat`、`wechat-cover`。期刊别名默认指通栏。

## 模板宽度不在表里

沿用最接近的去处的字号规则，只改宽度：

```bash
fig finalize fig.json --medium thesis.cn --width 160mm
fig finalize fig.json --medium paper.neurips --width 3.25in --max-height 90mm
```

宽度可以带 `mm`、`cm`、`in`、`pt`、`px`。

反复要用的话，写一个自己的去处文件，格式和 `assets/mediums.json` 一样：

```json
{
  "mediums": {
    "thesis.myschool": { "extends": "thesis.cn", "name": "某某大学学位论文", "width": 453.5, "source": "https://example.edu/thesis-template", "verified": "2026-11-22", "status": "verified" }
  }
}
```

```bash
fig finalize fig.json --medium thesis.myschool --mediums my-mediums.json
```

## 怎么选

- 用户说了投哪里，就用哪里。只说「论文」没说投哪里，问一句，因为栏宽和字号差别很大。
- 没说单栏还是通栏：节点六个以内先试单栏，更多用通栏。
- 同一张图既要进论文又要进幻灯片，出两版。结构文件是同一份，换 `--medium` 就行，不要把论文版的图直接贴进幻灯片，字会太小。
- 规范会变。每条都记了来源和核对日期，超过一年 `fig doctor` 会提醒。
