# class：UML 类图

画类型、它们的属性和方法，以及继承、实现、组合、聚合、关联、依赖六种关系。每个类型是标准三段式：类型头、属性、方法。

## 最小写法

```json
{
  "schema": 2,
  "kind": "class",
  "title": "动物园",
  "types": [
    { "id": "Animal", "stereotype": "abstract",
      "attributes": [{ "name": "name", "type": "string" }],
      "methods": [{ "name": "speak", "returns": "string" }] },
    { "id": "Swimmer", "stereotype": "interface",
      "methods": ["swim()"] },
    { "id": "Duck",
      "methods": [{ "name": "speak", "returns": "string" }, { "name": "swim" }] },
    { "id": "Zoo",
      "attributes": [{ "name": "animals", "type": "Animal[]", "visibility": "private" }],
      "methods": [{ "name": "add", "parameters": "a: Animal", "returns": "void" }] },
    { "id": "Diet", "stereotype": "enum", "attributes": ["HERBIVORE", "CARNIVORE"] }
  ],
  "relationships": [
    { "from": "Duck", "to": "Animal", "kind": "inheritance" },
    { "from": "Duck", "to": "Swimmer", "kind": "realization" },
    { "from": "Zoo", "to": "Animal", "kind": "composition", "label": "饲养" },
    { "from": "Animal", "to": "Diet", "kind": "dependency" }
  ]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `types` 或 `classes` | 数组 | 类型。必填 |
| `types[].id`（或 `name`） | 文本 | 类型名，必须符合 id 规则 |
| `types[].label` | 文本 | 显示的名字，不写用 `id`（泛型 `Repo<T>` 写在这里） |
| `types[].stereotype` | `class`（默认）`interface` `abstract` `enum` | 类型种类，进类型头并换配色 |
| `types[].attributes` 或 `fields` | 数组 | 属性。元素是字符串（原样显示），或 `{ name, type, visibility }` |
| `types[].methods` | 数组 | 方法。元素是字符串，或 `{ name, parameters, returns, visibility }` |
| `visibility` | `public`（默认）`private` `protected` `package` | 显示成 `+` `-` `#` `~` |
| `types[].package` | 文本 | 所属包或模块。写了的类型按包框起来，包按第一次出现的顺序左右排开，没写包的放最右一列。继承层级跨包对齐：基类在上、子类在下 |
| `types[].note` `focal` `sources` | | 同 `README.md` |
| `relationships` 或 `relations` | 数组 | 关系，见下 |

方法 `{ "name": "add", "parameters": "a: Animal", "returns": "void" }` 显示成 `+ add(a: Animal)`，返回类型靠右对齐。

## 关系 `kind`

| `kind` | 画法 | `from` → `to` 的读法 |
|---|---|---|
| `inheritance`（或 `extends`） | 实线，空心三角指向 `to` | `from` 继承 `to` |
| `realization`（或 `implements`） | 虚线，空心三角指向 `to` | `from` 实现接口 `to` |
| `composition` | 实线，实心菱形在 `from` 端 | `from` 由 `to` 组成，同生共死 |
| `aggregation` | 实线，空心菱形在 `from` 端 | `from` 包含 `to`，`to` 可独立存在 |
| `association` | 实线，开口箭头 | `from` 持有 `to` 的引用 |
| `dependency`（默认） | 虚线，开口箭头 | `from` 用到 `to` |

关系上可以写多重性 `multiplicity`，印在线的两端：`["1", "*"]` 是 `from` 端 1、`to` 端多个；只写一个字符串（`"0..1"`）只印在 `to` 端。

```json
{ "from": "Order", "to": "LineItem", "kind": "composition", "multiplicity": ["1", "1..*"] }
```

屏幕去处上，同一个父类（或接口）的几条继承线合成一棵树：先汇到一条主干，再接到父类，不再各画一条斜线。

## 怎么写更清楚

- 一张类图讲一个设计点，十个类型以内最好读。只列和这个设计点有关的属性和方法。
- 不用排顺序：引擎按继承和实现关系分层，父类和接口在上，子类在下，继承箭头朝上。
