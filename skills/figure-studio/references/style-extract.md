# 从参考图取画风

用户给一张喜欢的图，说「照这个风格来」。做法是在最接近的内置画风上派生一个新画风包，只覆盖从参考图里读出来的那几项。

取的是通用特征：配色、线条粗细、圆角、填充方式、字体类别、连线形态、留白松紧。**不复制参考图的内容、构图和品牌标识。**

## 步骤

**1. 量颜色**

```bash
fig style extract ref.png --name my-lab --out styles
```

脚本读 PNG 的像素，量出底色、墨色和用到的几个色相，在 `styles/my-lab/` 下写出 `style.json`、`STYLE.md` 和 `extract.json`，并打印一份待读清单。参考图是 JPG 或网页截图时先转成 PNG（macOS 上 `sips -s format png in.jpg --out ref.png`）。

底色深就以 `console-dark` 为底，否则以 `ml-paper-pastel` 为底。想换别的底，加 `--base editorial-hairline`。

**2. 看图，填清单**

像素量不出来的要靠你看。对照参考图，逐项判断，然后只把和底画风不同的键写进 `styles/my-lab/style.json`：

| 特征 | 看什么 | 改哪个键 |
|---|---|---|
| 线条粗细 | 细线、常规还是粗线 | `pen.width`、`edge.width` |
| 圆角 | 直角、小圆角还是胶囊形 | `metrics.node.radius` |
| 填充 | 浅色实底、无填充还是排线 | `fill.mode`；`color.node.fill` 的明度 |
| 字体类别 | 无衬线、衬线、等宽还是手写 | `type.label.font` 等各文字角色 |
| 连线 | 直角、曲线还是直线；箭头实心还是开口 | `edge.geometry`、`edge.radius`、`edge.head` |
| 分组 | 浅色分区、虚线框、一条横线还是没有 | `group.fill`、`group.stroke` |
| 留白 | 松还是紧 | `metrics.gap`、`metrics.rowGap`、`metrics.node.padX`、`padY` |

键的含义可以对照底画风的 `style.json`。派生包用 `extends` 继承，没写的键都沿用底画风。

**3. 并排对照**

```bash
fig sheet method.fig.json --styles my-lab,ml-paper-pastel --styles-dir styles --medium doc.wide
```

把对照图和参考图放在一起看。差别明显的地方回到第 2 步改，**最多改两轮**。目标是一眼看上去是一家的，不是逐像素一样。

**4. 写清楚取了什么**

在 `styles/my-lab/STYLE.md` 里列出哪些特征取到了、哪些用了近似值，再把这份说明给用户。

## 之后怎么用

派生包放在结构文件旁边的 `styles/` 目录下时会被自动找到：

```bash
fig finalize method.fig.json --style my-lab --medium paper.neurips
```

放在别处用 `--styles-dir <目录>`。

派生画风和内置画风过同样的质量门。配色读出来以后对比度不够、色盲下分不开，回执会照常报错，这时调 `style.json` 里的颜色，不要绕过门禁。

## 分寸

- 参考图是别人的论文图或品牌图时，只学它的视觉语言。把别人的图原样重画一遍不在这个流程里。
- 参考图用了收费字体，换成同类别的常见字体，并在说明里写明。
- 一张参考图只够定一个大致方向。用户有两三张时，以共同的特征为准。
