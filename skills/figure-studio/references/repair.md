# 按回执修

回执里每条诊断都有规则码、量到的数值和可选的修法。修法只动内容，不动位置。找到规则码对应的那一段，改 `fig.json`，再跑同一条 `finalize`。

`errors` 必须修完才能交付。`warnings` 不挡交付，看情况处理，交付时如实告诉用户哪些没处理。

最多修两轮。两轮还不过，多半是一张图装了太多东西，建议用户拆图或换去处。

## 目录

- [放不下：type/below-floor、medium/overflow](#放不下)
- [太密：struct/too-dense、struct/too-many-edges](#太密)
- [连线：geom/crossings、geom/edge-through-node、geom/parallel-overlap、geom/too-many-bends、geom/short-segment、geom/edge-unrouted](#连线)
- [标签和批注：geom/label-clearance、geom/label-ownership、geom/note-clearance](#标签和批注)
- [文字：type/long-label、type/ragged-wrap、type/overflow、type/hierarchy-flat](#文字)
- [字体：type/font-not-allowed、type/outlined-text、type/font-fallback](#字体)
- [颜色：color/text-contrast、color/graphic-contrast、color/cvd-collision、color/gray-collision、color/too-many-hues](#颜色)
- [去处：medium/dark-paper、medium/hairline、medium/underfill、screen/first-screen-legibility、screen/first-screen-measured](#去处)
- [结构：struct/* 其余各条](#结构)
- [画风和成套：style/*、set/*](#画风和成套)

修法里的动作：

| `op` | 做什么 |
|---|---|
| `shorten` | 把标签缩短到 `maxUnits` 以内。一个汉字算一个单位，一个英文词约等于两个 |
| `move-to-note` | 把标签里的解释挪到节点的 `note` |
| `move-to-caption` | 把这段文字从图里拿掉，写进图注。告诉用户图注里要补什么 |
| `split-figure` | 拆成两张图：一张总览，一张细节 |
| `merge-nodes` | 总是一起出现的两个节点合成一个 |
| `remove-edge` `remove-label` `remove-node` | 去掉从位置就能看出来的线、多余的标签、不属于这个结论的节点 |
| `reorder` | 调整 `nodes` 的先后，让它和主线走向一致 |
| `set-side` | 用 `side` 指定某个分支放在哪一侧 |
| `set-kind` | 换一个 `kind`，让两类节点形状不同 |
| `flow` `medium` `style` | 换主轴方向、换去处、换画风。换去处和画风要先问用户 |
| `layout-intent` | 写一个排版意图而不是删内容：`"layout": { "wrap": 2 }` 折行、`"near": "<id>"` 放到旁边、`"side": "below"` 放到某一侧（架构图）、时间轴 `"axis": { "breaks": "auto" }` 截掉空闲段 |
| `add-views` | 加 `views`：一个总览，加每个区域一个视角 |
| `add-element` | 补画用户要求过、图里漏掉的元素 |
| `add-brand` | 执行 `command` 里的 `fig brands add <名字>`，把品牌标志取进 `fig-brands.json` |

## 放不下

**`type/below-floor`**：要把图塞进这个去处，字得缩到规范允许的最小字号以下。`evidence.finalSize` 是缩到多小才塞得进，`floor` 是下限，`tried` 是引擎已经试过的办法（收紧、各档字号、折行、转向）。

**`medium/overflow`**：出来的图比去处允许的宽或高。

这两条常一起出现。按这个顺序试：

1. 缩短最长的几个标签。节点宽度由最长的标签决定，改一两个往往就够。
2. 把 `note` 和边标签移到图注。边标签会撑开节点间距。
3. 给分组设 `arrange` 和 `cols`，或者换 `flow`，让图的长宽比接近去处。
4. 换更宽的去处：单栏换通栏。这要问用户。
5. 拆图。

`finalSize` 离 `floor` 很近（差一成以内）时，第 1、2 步通常能解决。差得多就直接考虑第 4、5 步。

## 太密

**`struct/too-dense`**：节点数超过了这种画风的上限。各画风上限在 12 到 16 之间，手绘画风更低，因为笔迹占地方。

- 拆成总览和细节两张图。总览里把一个阶段画成一个节点，细节图展开它。
- 合并总是成对出现的节点。
- 不属于这张图结论的节点，移到图注或正文。

不要为了过这一条去换上限高的画风。

**`struct/too-many-edges`**（警告）：线比节点多出一倍以上。相邻、同组这类关系从位置就能看出来，线可以去掉。

## 连线

**`geom/crossings`**（警告）：线交叉的次数超过预算。

- 按主线经过的顺序重排 `nodes`，并写上 `mainPath`。交叉多半是因为节点出场顺序和连线方向不一致。
- 用 `side` 把一个分支换到另一侧。
- 去掉一条不那么重要的线。
- 图本身就是网状的话，交叉避免不了，拆图。

**`geom/edge-through-node`**：一条线穿过了不相干的节点。引擎已经试过绕行。把被穿过的节点在 `nodes` 里换个位置，让它不在这条线的两个端点之间，或者用 `side` 挪开。

**`geom/parallel-overlap`**：两条线叠在一起。两条线是同一个意思就合并成一条，否则去掉次要的那条。

**`geom/too-many-bends`**（警告）：一条线拐了四次以上。用 `side` 把它的一个端点挪到更近的一侧，或者调整节点顺序。

**`geom/short-segment`**（警告）：线上有一小段很短的折线。通常调整顺序后就没了，不影响交付。

**`geom/edge-unrouted`**：找不到干净的走法，画成了一条直线。去掉这条线，或者调整顺序，或者拆图。

## 标签和批注

**`geom/label-clearance`**：边标签碰到了别的东西，`evidence.touching` 列出碰到了什么。

- 把标签缩短到四个单位以内。
- 这条线一看就懂的话，去掉标签。
- 把标签内容写进图注。

**`geom/label-ownership`**（警告）：一个连线标签离别的线和离自己的线差不多近，读者分不清它说的是哪条线。`evidence` 里有标签、它自己的线、离它近的那条线和两段距离。走同一条总线、标签又相同的线不算。

- 先用排版意图拉开两条线：`near`、`side`、`layout.wrap`，或调 `mainPath`。
- 缩短标签，让它能贴着自己的线放。
- 这条线一看就懂的话，去掉标签，或者把内容写进图注。

**`geom/note-clearance`**（警告）：批注找不到完全空着的地方。缩短批注，或者把它写进图注。

## 文字

**`type/long-label`**（警告）：标签折成了三行。标签应该是一个名字。把解释挪到 `note`，再长就进图注。

**`type/ragged-wrap`**（警告）：标签折行后最后一行太短。增减一两个字让两行差不多长，或者缩短到一行。

**`type/overflow`**：文字比它的框宽。多见于分组标题比分组本身宽，缩短 `label`。

**`type/hierarchy-flat`**（警告）：副标签被抬到了去处的最小字号，和主标签一样大了，层次没了。把 `note` 的内容移到图注，或者换更宽的去处让主标签能大一号。

## 字体

**`type/font-not-allowed`**：这个去处不接受这类字体。最常见的是手绘画风用在期刊上。换成回执 `fixes` 里列出的画风。用户就是想要手绘感的话，说明期刊要求文字可编辑，手绘画风的字是轮廓，过不了审。

**`type/outlined-text`**：去处要求文字可编辑，这个画风把字转成了轮廓。同上，换画风。

**`type/font-fallback`**（警告）：没装中文手写字体，中文用了系统楷体类字体。图能用，只是手写感弱一些。要装的话先问用户：

```bash
node scripts/fig.mjs fonts install xiaolai --yes
```

## 颜色

**`color/text-contrast`**：文字和背景的对比度不到 4.5:1（大字 3:1）。这是画风的问题，换画风。项目里的派生画风出这个错，就去改它的 `style.json`。

**`color/graphic-contrast`**：线条或轮廓和背景的对比度不到 3:1。同上。分组边框只报警告。

**`color/cvd-collision`**：两类节点在色盲读者眼里分不开。`evidence.pairs` 列出是哪几对，`colourOnly` 是其中只靠颜色区分的对数。

- `colourOnly` 为 0 时是警告：形状或角标还能区分，可以不管。
- 否则给其中一类换一个形状不同的 `kind`，或者换 `journal-plain`、`print-grayscale`。

**`color/gray-collision`**：两类节点印成黑白后是同一种灰。学位论文和基金申请书这类去处要求灰度可分，只靠颜色区分时是错误。换 `print-grayscale` 最省事。

**`color/too-many-hues`**（警告）：用到的颜色种类太多。把不需要区分的 `kind` 合并成同一种。

## 去处

**`medium/dark-paper`**：深色底的画风用在了要印刷的去处。换画风。

**`medium/hairline`**：线比去处要求的最细线宽还细。正常不会出现；出现了说明派生画风的线宽设得太小。

**`medium/underfill`**（警告）：固定画布（小红书、公众号封面）上图只占了很小一块。换 `flow` 让图的方向和画布一致，或者内容确实太少，加上 `title` 和 `subtitle`。

**`screen/first-screen-legibility`**（警告，只在屏幕去处）：整张图缩到一屏（约 1500×800）时，标签小于 11 px。查看器会先放大到可读尺寸、停在主线起点，读者按 `0` 看全图，所以不挡交付。想让首屏就看全：

1. 主线是一条长链时写 `"layout": { "wrap": 2 }`，折成两行。
2. 有个方块离它的伙伴很远时，给它写 `"near": "<伙伴 id>"`。
3. 时间轴上有长段空闲时写 `"axis": { "breaks": "auto" }`。
4. 内容确实多：加 `views`（一个总览，每个区域一个视角），或拆图。

不要为了消掉这条警告删掉用户要求过的元素。

**`screen/first-screen-measured`**（警告，只在屏幕去处）：`finalize` 用本机 Chrome 按 1600×1000 真打开页面，量首屏上节点文字的实际像素。小于 11 px，或首屏只看得到不到一半的图，就报这条。`evidence` 有量到的字号、首屏看到的比例。修法同上一条。回执的 `firstScreen` 记着量到的数；没装 Chrome 或加了 `--no-browser-check`（环境变量 `FIG_NO_BROWSER_CHECK=1`）时写 `skipped` 和原因，这时只有上一条按估算报。

## 结构

这些在排版之前就会报，改 `fig.json` 的写法即可。

| 规则码 | 原因 | 修法 |
|---|---|---|
| `struct/presentational-field` | 写了 `x`、`color`、`fontSize` 这类外观字段 | 删掉。外观由画风和去处决定 |
| `struct/dangling-edge` | 边指向了不存在的 id | 改正 id，或删掉这条边 |
| `struct/multi-group` | 一个节点同时在两个分组里 | 只留一个。一个方块只能有一个父容器 |
| `struct/too-many-focal` | 重点节点超过两个 | 只留最重要的一两个 |
| `struct/isolated-node`（警告） | 节点没有连线 | 补上关系，或移到图注 |
| `struct/main-path-gap`（警告） | `mainPath` 上相邻两个节点之间没有边 | 补一条边，或改 `mainPath` |
| `struct/duplicate-id` `struct/node-id` | id 重复或不合法 | id 以字母开头，只用字母、数字、`_`、`-`、`.` |
| `struct/node-kind` `struct/node-state` `struct/node-glyph` `struct/edge-kind` | 取值不在允许范围内 | `evidence.allowed` 里是可选值 |
| `struct/pattern` | 版式不存在或还没实现 | 用五种已有版式之一。时序图、泳道图暂不支持，直接告诉用户 |
| `struct/hint` | `break`、`side` 的写法不对 | `"break": "after:<id>"`，`"side": { "<id>": "below:<id>" }` |
| `struct/empty-label` `struct/empty-group` `struct/no-nodes` | 缺内容 | 补上 |
| `struct/unknown-field`（警告） | 有不认识的字段 | 检查拼写。它会被忽略 |
| `struct/panels`（警告） | 用了 `panels` | 分图还没实现，每个分图单独画 |
| `struct/unknown-near`（警告） | `near` 指向不存在的 id | 改正 id；不改就当没写 |
| `struct/unknown-side`（警告） | `side` 不是 `left` `right` `above` `below` | 改成这四个之一；不改就当没写 |
| `struct/dropped-requirement`（警告） | `requirements` 里某条要求没有元素画它，或 `by` 写的 id 不在图里 | 补上元素；放不下就先用排版意图（见上表 `layout-intent`）；确实要拿掉，写 `"dropped": "理由"` |
| `struct/requirement-dropped`（提示） | 某条要求写了 `dropped` | 不用修。交付时把理由告诉用户；没写理由会升成警告 |
| `brand/not-found`（警告） | `brand` 写的名字没有对应的标志，这个框先显示角色图标 | 有 `suggestions` 时改成其中一个；确实是别的产品，执行 `fig brands add <名字>`（离线时用 `--brands-from`）；Simple Icons 也没有的，在 `fig-brands.json` 里自己加，见 `references/brands.md` |
| `brand/invalid-mark`（警告） | `fig-brands.json` 或 `brandMarks` 里某个标志格式不对 | `path` 只写一条路径数据，`hex` 写六位颜色 |
| `struct/requirements-shape`（警告） | `requirements` 不是数组 | 写成 `[{ "need": "…", "by": ["<id>"] }]` |

## 画风和成套

**`style/displacement`**、**`style/tip-gap`**：手绘笔迹偏离骨架太远，或箭头没落在目标上。内置画风不会出现；派生画风出现时，把它的 `pen.roughness`、`pen.overshoot` 调小。

**`style/lock-drift`**：这张图和 `style.lock.json` 锁定的不一致，比如换了画风，或者锁定时装了手写字体而现在没装。要么按锁文件来，要么和用户确认后重新 `lock`。

**`style/lock-size`**（警告）：这张图排不下，字号比锁定的小了。缩短标签让它在锁定字号下排得下，或者拆图。

**`set/label-size`**：一组图的字号不一样。用字号最小的那张重新 `lock`，其余的图会跟着用同一个字号。

**`set/kind-mismatch`**（警告）：同一个东西在两张图里用了不同的 `kind`，形状或颜色会变。统一成一种。

**`set/no-lock`**：还没有锁文件。先选一张定稿的图跑 `lock`。
