# architecture：系统架构与部署边界

画组件、组件之间的调用，以及它们所在的区域、VPC、集群、信任边界。边界可以层层嵌套，屏幕去处上可以画到上百个组件。

## 最小写法

```json
{
  "schema": 2,
  "kind": "architecture",
  "title": "下单平台",
  "boundaries": [
    { "id": "prod", "label": "生产环境", "type": "region" },
    { "id": "svc",  "label": "服务", "parent": "prod", "members": ["api", "auth", "pay"] },
    { "id": "data", "label": "数据", "parent": "prod", "members": ["pg", "bus"] }
  ],
  "components": [
    { "id": "user", "label": "用户", "role": "user" },
    { "id": "api",  "label": "API 网关", "role": "gateway", "note": "REST", "focal": true },
    { "id": "auth", "label": "鉴权", "role": "security" },
    { "id": "pay",  "label": "支付", "role": "backend", "brand": "go" },
    { "id": "pg",   "label": "订单库", "role": "database", "brand": "postgresql" },
    { "id": "bus",  "label": "事件总线", "role": "queue", "brand": "apache-kafka" },
    { "id": "psp",  "label": "卡组织", "role": "external" }
  ],
  "connections": [
    { "from": "user", "to": "api", "label": "HTTPS", "kind": "emphasis" },
    { "from": "api", "to": "auth", "label": "校验", "kind": "security" },
    ["api", "pay"],
    ["pay", "pg", "SQL"],
    { "from": "pay", "to": "bus", "kind": "async" },
    ["pay", "psp", "扣款"]
  ],
  "mainPath": ["user", "api", "pay", "psp"]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `components` 或 `nodes` | 数组 | 组件。必填 |
| `components[].role` | 见 `README.md` 的角色表 | 决定形状和颜色。也可以直接写 v1 的 `kind`（`module` `store` …） |
| `components[].label` `note` | 文本 | 主标签和小一号的副标签 |
| `components[].tag` | 短文本 | 接在副标签后面的小标记，如 `v2` `beta` |
| `components[].brand` | 品牌名 | 技术栈角标，如 `postgres` `kafka`，见 `references/brands.md` |
| `components[].glyph` `state` | 同 v1 | 零件和状态角标，见 `references/parts.md` |
| `components[].parent` 或 `boundary` | 边界 id | 归属哪个边界，和在边界上写 `members` 二选一 |
| `components[].cell` | `[行, 列]`，从 1 起 | 钉在所属边界网格的某一格。边界内有一个钉了格子就按网格排 |
| `components[].near` | 组件或边界 id | 屏幕上放在它旁边，比如第三方支付挨着支付服务。期刊、幻灯片不受影响 |
| `components[].side` | `left` `right` `above` `below` | 屏幕上放在哪一侧。顺着主方向的两侧（`flow: right` 时是左、右）单独占一列，排在最前或最后；横着主方向的两侧（上、下）和调用它的框同一列，排在那一列的最上或最下。写错值报 `struct/unknown-side` 警告。期刊、幻灯片不受影响 |
| `components[].assumed` | `true` | 推测补全的组件：虚线框加问号，图例列「待确认」 |
| `boundaries` | 数组 | 边界框。可嵌套 |
| `boundaries[].type` | `region` `vpc` `subnet` `public-subnet` `private-subnet` `security-group` `cluster` `namespace` `trust-zone` `account` `zone` `group` | 边界种类，进查看器详情和回执。除 `zone` `group` 外，标题前会加种类前缀，如「VPC · 生产网络」 |
| `boundaries[].members` 或 `wraps` | id 数组 | 成员，可以是组件或别的边界。不写时收集 `parent` 指向它的元素 |
| `boundaries[].parent` | 边界 id | 嵌进另一个边界 |
| `boundaries[].arrange` `cols` | `row` `column` `grid`，整数 | 边界内部排成一行、一列或网格 |
| `boundaries[].flow` | `right` `down` | 只改这个边界内部的方向 |
| `boundaries[].collapsible` | `true` | 阅读器里可以折叠 |
| `boundaries[].assumed` | `true` | 用户没说过、推测出来的边界（比如猜的 VPC）：虚线框，标题后带问号 |
| `boundaries[].near` | 组件或边界 id | 屏幕上把整个边界放在它旁边 |
| `boundaries[].side` | `left` `right` `above` `below` | 屏幕上把整个边界放在那一侧，规则同 `components[].side` |
| `groups` | 数组 | 和 `boundaries` 一样的框，不带边界语义 |
| `connections` 或 `edges` | `[from, to, 标签?]` 或对象 | 端点可以是边界 id |
| `connections[].kind` | 见下表 | 线型 |
| `mainPath` | id 数组 | 主链路，排版时尽量拉直 |
| `tiers` | 数组的数组，从上到下 | 分层架构的层：每层列出顶层边界或组件，同层从左到右。见下面「分层」 |
| `flow` | `right` `down` | 全图主方向，默认 `right` |
| `profile` | `"deployment-ownership"` | 开启部署归属门禁：存储、服务、worker 类组件不在任何边界里就报错 |
| `layout` | `{ "wrap": 2 }` | 屏幕上把主轴折成 2–4 行（S 形，第二行反向走），主链路太长、首屏读不清时用。折的是排得最长的那一段：顶层一字排开时折顶层，长链在某个边界里时折那个边界。写了 `tiers` 时不折。期刊、幻灯片不受影响 |
| `semantics` | `1` | 网关、鉴权、策略按旧版画成菱形。不写时画成方框（`control`） |

## 连线种类

| `kind` | 画法 | 用在哪里 |
|---|---|---|
| `flow` | 实线箭头（默认） | 同步调用 |
| `emphasis` | 加粗，用重点色 | 主链路上要读者先看的那条 |
| `async` | 点线 | 消息、事件、异步写入 |
| `security` | 警示色实线 | 鉴权、校验、加密通道 |
| `return` | 灰色细虚线，开口箭头 | 响应、回调 |
| `feedback` `skip` | 虚线，从外侧绕 | 回路、跨层直连 |
| `contains` | 无箭头 | 包含关系 |

## 分层

需求里写着「整体分为 A 层、B 层、C 层」时，用 `tiers` 把这几层告诉引擎，每层一行，从上往下排：

```json
"tiers": [
  ["online"],
  ["ctrl", "store"],
  ["realtime", "compute", "offline"],
  ["bus"]
]
```

- 只能列顶层的边界或组件（没有 `parent` 的）。列了某个边界里面的东西会报 `arch/tier-member`，改成列它所在的顶层边界。
- 没列进任何一层的顶层元素，引擎放进和它连线最多的那一层。
- 同层的先后是你写的顺序；引擎还会试「按连线把同层重新排序」的方案，按交叉和走线打分，挑最好的。
- 不写 `tiers` 时，顶层边界按连线方向从左往右一字排开。几个区域之间来回连线很多时，结果会又宽又扁（比如 6:1），读的时候要来回拖。这种情况用 `tiers` 通常好读得多。

## 引擎怎么排

- **边界从外往里排**：每个边界内部按 `mainPath` 先拉直主链路，其余成员挂在旁边；写了 `arrange` 或钉了 `cell` 就按网格。
- **边界可以只列叶子**：两个边界的 `members` 一个是另一个的子集，小的自动嵌进大的；成员完全相同时后写的嵌进先写的。所以从别的工具导入的平铺 `wraps` 不用手动改成树。
- **一个元素只能属于一条嵌套链**。两个互不包含的边界都列了它，报 `struct/multi-group`。
- **扇出多的节点自动加端口**，共用一段走线的同向边合成总线。屏幕去处只把**标签相同**的边合成一条总线，标签不同的边各走各的，读得出哪条线说了什么；期刊和幻灯片照旧合并，省地方。
- **屏幕上主链路拉成一条直线**：`mainPath` 跨过边界时，引擎会把两边的框上下挪齐，让主线不拐弯。只被少数组件调用的外部系统（第三方支付、短信）放到调用方旁边，不再甩到图的最右端。
- **屏幕去处会试几种排法再挑**：作者顺序、按两区之间的连线条数决定谁在前、同层顺序反过来（写了 `tiers` 时换成同层重排），按交叉、拐弯、标签冲突打分，挑最好的一种。小改动时上次通过的排法记在 `<名字>.layout.json` 里，会优先沿用，所以改一行不会让整张图大挪。
- **太长的图会自动折行**：最好的排法仍是长条（宽高比超过约 2.2 : 1），而且整图缩进一屏后明显缩小时，引擎会再试折成 2 行（S 形、Z 形）、3 行和换方向，和原排法按同一套打分比较。所以一般不用手写 `layout.wrap`；想固定折几行时再写。
- **大图先开分组概览**（屏幕去处）：组件超过 30 个、有两个以上顶层边界、没写 `subfigures` 时，查看器先打开一张分组概览：每个边界收成一个框（副标签写「12 个组件」，形状随框里多数成员的角色），两个框之间的多条线并成一条，标签写「×3」或「5 条连线」，不在边界里的组件照原样画。某个边界装了大半张图时，概览会把它展开一层，画成外框，里面是它的子边界。点框上的「展开」或双击，打开完整的图并停在这个边界；工具栏左上角的返回键回到概览。链接里带 `?overview=0`（或 `view` `focus` 等定位参数）时直接打开完整的图。概览里的名字、角色和连线全部来自这张图，不另加内容；期刊、幻灯片不受影响。
- **一列里上下叠放的边界等宽**（屏幕去处）：每层只有一个边界时，宽度相近的几个框会拉成一样宽，读起来是一摞分层。窄很多的框不拉。

## 常见规则码

| 规则码 | 意思 | 怎么改 |
|---|---|---|
| `struct/multi-group` | 一个元素同时在两个不嵌套的边界里 | 删掉其中一处，或让一个边界包含另一个 |
| `struct/empty-group` | 边界没有成员 | 补 `members`，或让组件写 `parent` |
| `struct/unknown-member` | 成员 id 不存在 | 改拼写或补组件 |
| `struct/self-loop` | 组件连自己 | 架构图不画自环，改用 `sequence` 或 `lifecycle` |
| `arch/deployment-ownership` | 开了部署门禁，有组件不在边界里 | 给它找个边界 |
| `medium/physical-capacity` | 去处装不下这么多组件 | 换 `web.interactive`，或拆成总览加细节 |
| `arch/tier-member` | `tiers` 里列了非顶层的元素 | 改成列它所在的顶层边界 |
| `struct/unknown-near`（警告） | `near` 指向不存在的 id | 改正 id |
| `screen/first-screen-legibility`（警告） | 屏幕上整张图缩到一屏时字太小 | 写 `layout.wrap`、`near`，或加 `views`，见 `references/repair.md` |
| `screen/first-screen-measured`（警告） | 真浏览器 1600×1000 打开时首屏字太小或看不全 | 同上 |
| `geom/label-ownership`（警告） | 一个连线标签离别的线和离自己的线差不多近，读者分不清它属于哪条 | 先用排版意图，再缩短或挪进图注，见 `references/repair.md` |
