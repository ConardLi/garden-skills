# 标签里的公式

节点的 `label`、`note`，边标签，批注，以及各图种里的文字字段，都可以用 `$...$` 包住一段 LaTeX。引擎自己排版，不需要 MathJax，也不联网。

```json
{ "id": "att", "kind": "module", "label": "Attention", "note": "$\\sigma(QK^\\top/\\sqrt{d_k})V$" }
```

JSON 里反斜杠要写两遍：`\\frac`、`\\mathbf`。

## 支持什么

| 写法 | 例子 |
|---|---|
| 上下标 | `x_i` `x_{t-1}` `W^Q` `Q_k^\top` `x'` |
| 希腊字母 | `\alpha` … `\omega`，`\Gamma` … `\Omega`，`\ell` `\nabla` `\partial` `\infty` |
| 分式、根号 | `\frac{1}{N}` `\sqrt{d_k}` |
| 字体 | `\mathbf{h}` `\mathbb{R}` `\mathcal{L}` `\mathrm{KL}` `\text{Top-}k` `\operatorname{softmax}` |
| 重音 | `\hat{y}` `\tilde{x}` `\bar{h}` `\vec{v}` `\dot{x}` |
| 运算和关系 | `\sum` `\prod` `\int` `\in` `\le` `\ge` `\neq` `\approx` `\times` `\cdot` `\oplus` `\otimes` `\to` `\Rightarrow` |
| 函数名 | `\log` `\exp` `\min` `\max` `\arg\max` `\softmax`，直体 |
| 空白 | `\,` `\;` `\quad` `\qquad` |

不支持：矩阵和多行环境（`\begin{...}`）、`\left`/`\right` 自动伸缩的大括号（会画成普通括号）、颜色和字号命令。需要这些时把公式放进图注。

## 画出来是什么样

- SVG 里是真文字：变量是 Times 类衬线斜体，`\text{}`、数字和函数名用标签自己的字体，分数线和根号是线条。论文画风导出后在 Illustrator 里仍能改字。
- 宽度用标签字体的字宽表量，方块按公式真实宽度撑开；带分式的一行会自动加高，基线下移，不会顶出方块。
- 手绘画风里公式也是真文字，不转轮廓。
- PPTX、draw.io、Excalidraw 不支持排版公式，导出为 Unicode：`hₜ∈ℝᵈ`、`QKᵀ`、`xₜ₋₁`。没有对应 Unicode 上下标的字符写成 `_{CE}` 这样。分式写成 `(1/N)`，根号写成 `√(d)`。

## 写的时候

- 公式要短。一个标签里放一个符号或一个短式子，长推导放图注。
- 同一个量全图写法一致，`\mathbf{h}_t` 不要一会儿写成 `h_t`。
- 字面上的美元符号写 `\$`。
