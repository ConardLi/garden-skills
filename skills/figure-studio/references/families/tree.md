# tree：层级树（schema 2）

父子关系：代码仓库目录、能力拆解、组织架构。三种排法：自上而下、自左向右、文件夹式缩进。

v1 的 `pattern: "tree"`（`references/patterns/tree.md`）适合论文里的分类树；要源码绑定、技术栈角标、缩进式目录树时用这一页的写法。

## 最小写法

```json
{
  "schema": 2,
  "kind": "tree",
  "title": "仓库结构",
  "mode": "indent",
  "nodes": [
    { "id": "root", "label": "figure-studio/", "role": "container" },
    { "id": "scripts", "label": "scripts/", "parent": "root" },
    { "id": "fig", "label": "fig.mjs", "parent": "scripts", "note": "命令行入口", "brand": "node-js" },
    { "id": "lib", "label": "lib/", "parent": "scripts" },
    { "id": "styles", "label": "styles/", "parent": "root" },
    { "id": "refs", "label": "references/", "parent": "root", "focal": true }
  ]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `nodes` | 数组 | 节点。必填。兄弟节点的先后就是数组里的先后 |
| `nodes[].parent` | 节点 id | 父节点。根节点不写 |
| `nodes[].role` | 见 `README.md` 的角色表 | 默认 `module` |
| `nodes[].label` `note` `brand` `glyph` `focal` `sources` | | 同 `architecture.md` |
| `edges` | `[父, 子, 标签?]` 数组 | 不用 `parent` 时改用连线表达父子；写了 `edges` 就忽略 `parent` |
| `mode` | `down`（默认）`right` `indent` | 自上而下、自左向右、缩进式目录树 |

## 怎么选排法

- `down`：组织架构、能力拆解，层数少、每层节点不多。
- `right`：层数多、标签长时横向更省地方。
- `indent`：文件目录、配置项层级，像编辑器侧栏那样一行一项。
