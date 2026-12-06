# erd：数据库表结构

画物理表、全部字段、键和表之间的基数。连线用标准鸦足符号，表按业务域分栏。字段上写了 `ref`，关系线会自动画出来，不用另写。

## 最小写法

```json
{
  "schema": 2,
  "kind": "erd",
  "title": "商城库表",
  "tables": [
    { "id": "users", "domain": "账户", "columns": [
      { "name": "id", "type": "uuid", "pk": true },
      { "name": "email", "type": "text", "unique": true }
    ] },
    { "id": "orders", "domain": "交易", "columns": [
      { "name": "id", "type": "uuid", "pk": true },
      { "name": "user_id", "type": "uuid", "ref": "users.id" },
      { "name": "total", "type": "numeric", "note": "含税" }
    ] },
    { "id": "order_items", "domain": "交易", "columns": [
      { "name": "order_id", "type": "uuid", "ref": "orders.id" },
      { "name": "sku", "type": "text", "ref": "products.sku" },
      { "name": "qty", "type": "int" }
    ] },
    { "id": "products", "domain": "商品", "columns": [
      { "name": "sku", "type": "text", "pk": true },
      { "name": "name", "type": "text" },
      { "name": "discontinued_at", "type": "timestamptz", "nullable": true }
    ] }
  ]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `tables` 或 `entities` | 数组 | 表。必填 |
| `tables[].id`（或 `name`） | 文本 | 表名就写在这里，必须符合 id 规则 |
| `tables[].label` | 文本 | 表头显示的名字，不写用 `id` |
| `tables[].domain` | 文本 | 业务域。同一个域的表竖排成一栏，外面画域框，表头标 `«域名»`；各栏按外键方向从左到右排 |
| `tables[].note` `focal` `sources` | | 同 `README.md` |
| `tables[].columns` 或 `attributes` | 数组 | 字段，按顺序列出 |
| `columns[].name` | 文本 | 必填 |
| `columns[].type` | 文本 | SQL 类型，不写当 `varchar` |
| `columns[].pk` | `true` | 主键 |
| `columns[].unique` | `true` | 唯一键 |
| `columns[].ref` | `"表.字段"` | 外键，引用另一张表的字段。会自动标 `fk` 并画关系线 |
| `columns[].keys` | `["pk", "fk", "uk", "idx"]` 的子集 | 一次写多个键，和上面的简写等价 |
| `columns[].nullable` | `true` | 可空，字段名后加 `?` |
| `columns[].note` 或 `comment` | 文本 | 字段注释 |
| `relations` 或 `relationships` | 数组 | 显式关系，见下 |
| `comments` | `true` `false` | 字段注释（`note`/`comment`）是否印在表里。不写时屏幕去处印、期刊和幻灯片不印 |

## 关系和基数

`ref` 推出来的关系从被引用的表指向引用它的表。外键字段本身是唯一键（或是这张表唯一的主键）时基数是 `1..1`，否则是 `1..*`。

推断不对、或者没有外键字段也要画关系时，显式写：

```json
"relations": [
  { "from": "users", "to": "orders", "cardinality": "1..*", "label": "下单" }
]
```

| `cardinality` | 读法 | 线型 |
|---|---|---|
| `1..1` 或 `1:1` | 一对一 | 实线 |
| `1..*` 或 `1:n` | 一对多（默认） | 实线 |
| `0..1` | 一对零或一 | 虚线 |
| `0..*` | 一对零或多 | 虚线 |
| `*..1` 或 `n:1` | 多对一 | 实线 |
| `*..*` 或 `m:n` | 多对多 | 实线 |

`from` 是基数左边那一侧。同一对表上，显式关系会替代推断出的那一条。

屏幕去处上，关系线从**具体的字段行**出入：`ref` 推出来的关系自动连到被引用的键和外键那一行。显式关系想连到字段行，写 `fromCol`（`from` 表里被引用的键）和 `toCol`（`to` 表里的外键，也可以写 `fk`）：

```json
{ "from": "users", "to": "orders", "fromCol": "id", "toCol": "user_id", "cardinality": "1..*" }
```

期刊和幻灯片上关系线仍然从表的侧边中点出入，省地方。

## 怎么写更清楚

- 表名、字段名照数据库里的原样写，不翻译。中文解释放 `note`。
- 字段很多的大表，只列主键、外键和这张图要讲的字段，其余在图注里说明。
- 屏幕去处能装下二十多张表；要进论文或幻灯片，按业务域拆图。
- 业务域横排放不下时，引擎把域分成两行或一列排，域内的表仍然竖排。
