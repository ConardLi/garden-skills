# 品牌角标（`brand`）

节点或参与者写 `"brand": "postgresql"`，标签左边会画一个小的技术栈标志。这是可选的：不写就没有，图照样能交付。

## 平时怎么用

只在结构文件里写名字，其余交给 `finalize`：

```json
{ "id": "db", "label": "订单库", "role": "database", "brand": "postgres" }
```

- **名字随便写常见叫法**：`postgres`、`PostgreSQL`、`k8s`、`kafka`、`Node.js`、`node-js` 都认。大小写、空格、点、连字符都不影响。
- **第一次出图时自动取标志**：`finalize` 发现图里有还没有的标志，会从 Simple Icons（固定版本 16.28.0，3000 多个技术和产品标志）取来，存进结构文件同目录的 `fig-brands.json`。之后这个目录里的图都直接用它，不再联网。
- **HTML 只带用到的标志**，页面照样离线打开、在页面里换画风。
- **写错名字会提醒**：回执里有 `brand/not-found`，带上最接近的名字（比如 `postgress` 提示 `postgresql`）。这个框会先显示它的角色图标，不影响交付。

`fig-brands.json` 和结构文件放在一起提交，别人拿到仓库不联网也能出一样的图。

## 命令

```bash
fig brands add postgres kafka redis      # 取到当前目录的 fig-brands.json（--dir 指定目录）
fig brands search mongo                  # 按名字找，返回可用的 id
fig brands list                          # 看这个目录有哪些标志、哪些是内置的
```

- **离线或内网**：先在能联网的机器上 `npm pack simple-icons@16.28.0`，把得到的 `.tgz` 带过来，用 `fig brands add <名字> --from simple-icons-16.28.0.tgz` 或 `finalize ... --brands-from simple-icons-16.28.0.tgz`。
- **不想让 finalize 联网**：加 `--offline`，或设环境变量 `FIG_OFFLINE=1`。缺的标志只报提醒。
- 取标志依次试：本机缓存、jsDelivr、unpkg，最后用你自己的 npm 源执行 `npm pack`（公司镜像也能用）。缓存在 `~/.cache/figure-studio/`，可用 `FIG_CACHE_DIR` 改位置。

## 内置的几个

Simple Icons 里没有、或者取不到时，下面这些名字用本项目画的简化标志（不是官方标志）：`aws` `azure` `openai` `grpc` `java`，以及 `nginx` `kong` `envoy` `etcd` `graphql` `opentelemetry` `milvus` `tidb` `apache-spark` `langchain`。能取到官方标志时优先用官方的。

## 自己加标志

公司内部系统、Simple Icons 没有的产品，直接在 `fig-brands.json` 的 `marks` 里加一项：

```json
{
  "schema": 1,
  "marks": {
    "acme-bus": { "title": "Acme Bus", "hex": "0F766E", "path": "M4 4h16v16H4z", "aliases": ["acmebus"] }
  }
}
```

| 字段 | 说明 |
|---|---|
| 键 | 标志的 id，结构文件里 `brand` 写它、`title` 或 `aliases` 里任一个都行 |
| `title` | 名字 |
| `hex` | 一种颜色，六位十六进制，不带 `#` 也行 |
| `path` | 一条 SVG 路径数据（只要 `d` 的内容，不要整段 SVG），画在 24×24 的方格里 |
| `viewBox` | 可选，方格边长不是 24 时写 |
| `aliases` | 可选，别的叫法 |

只接受路径数据，不接受整段 SVG，所以页面里不会混进脚本或外部引用。格式不对的报 `brand/invalid-mark`，这一项不画。

单张图也可以把标志直接写在结构文件顶层的 `brandMarks` 里（格式同 `marks`），它优先于 `fig-brands.json`。

## 许可

Simple Icons 整体以 CC0 发布，但个别标志另有许可，商标都归各自的所有者。`fig-brands.json` 里每一项都记着来源、许可和使用规范链接（`source`、`license`、`guidelines`）。用在对外材料上之前，看一眼对应品牌的规范。
