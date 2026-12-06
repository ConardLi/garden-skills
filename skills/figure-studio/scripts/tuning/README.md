# 评测与调优工具

这里的工具回答一个问题：**Agent 读完 `SKILL.md` 之后，能不能一次把图画对？** 渲染器自己的正确性由 `scripts/test/engine.test.mjs` 管；这里量的是 Agent 的真实轨迹：首次 `finalize` 通过率、修复轮数、最常撞的规则码、词元和耗时，并且能在同一批题上对照不同配置。

| 文件 | 作用 |
|---|---|
| `../../evals/evals.json` | 84 道题。每题有 `prompt`、`expected_output`、`assertions`（给人看的断言）、`checks`（机器可判的检查）、`category`、`difficulty`、`lang` |
| `../../evals/files/` | 题目用到的素材：服务清单、Mermaid、draw.io、Excalidraw、Archify JSON、diff 前后两版、故障记录、论文段落 |
| `grade.mjs` | 给一次运行打分，每个运行目录写一份 `grading.json`（skill-creator 格式） |
| `trace.mjs` | 汇总整轮运行，写 `benchmark.json` 和 `benchmark.md` |
| `lib.mjs` | 共用：遍历目录、解析转录、读 PPTX/draw.io/Excalidraw 的连接线绑定 |

全部零依赖，Node 18 以上直接跑。

## 题目分布

| 类别 `category` | 题数 | 内容 |
|---|---|---|
| `arch` | 17 | 微服务、K8s、多区域、零信任、C4；含 60 和 80 组件的全景图 |
| `repo` | 10 | 读本仓库已提交的脚本画图，`sources` 必须经 `--repo-root` 核验；含不存在路径、带凭证 URL 两道负例 |
| `families` | 29 | 时序、泳道、数据血缘、状态机、ER、类图、时间线、调用瀑布（各 3–4 道），加树、思维导图、象限 |
| `diff` | 5 | `fig diff` 变更对比 |
| `research` | 13 | 顶会/期刊方法图、多子图、学位论文、国自然黑白路线图、画风锁 |
| `social-redraw` | 8 | 小红书/公众号手绘图，Mermaid、draw.io、Excalidraw、Archify 旧图重绘 |

中文 42 道、英文 40 道。`difficulty` 分 `easy` `medium` `hard`。

## 跑一轮

### 1. 准备运行目录

一题一个目录，名字用 `eval-<id>`（也认 `eval-<id>-任意后缀`、`<id>-<name>`、`<name>`）。同一题跑多个配置时用 skill-creator 的布局：

```text
runs/2026-11-27/
├── eval-1/
│   ├── with_skill/       ← 装了 figure-studio 的 Agent
│   │   ├── transcript.jsonl
│   │   ├── rag.fig.json
│   │   └── out/…        ← finalize 的产物和回执
│   ├── without_skill/    ← 不装 Skill 的基线
│   └── baseline/         ← 同题的对照配置（可选）
└── eval-2/…
```

只有一个配置时，把文件直接放在 `eval-<id>/` 下即可（配置名记为 `run`）。也可以再套一层 `run-1/`、`run-2/` 做多次重复。

### 2. 让 Agent 做题

每题新开一个会话，工作目录设为该题的运行目录，`files` 里列的素材复制进去，然后把 `prompt` 原样发给 Agent。用 Claude Code 无头模式能直接拿到可解析的转录：

```bash
cd runs/2026-11-27/eval-1/with_skill
claude -p "$(node -e "console.log(require('<skill>/evals/evals.json').evals.find(e=>e.id===1).prompt)")" \
  --output-format stream-json --verbose > transcript.jsonl
```

- `transcript.jsonl`：stream-json 转录，能精确统计每次 `finalize` 的结果、规则码、词元、耗时和费用。
- `transcript.md`：任何纯文本记录也行，`finalize` 的成败按文本模式匹配，汇总里标为近似值。
- `timing.json`：skill-creator 的计时文件（`total_tokens`、`duration_ms`），没有转录时用它。

标了「接 eval N 同一会话」的题（如 5、72）要在上一题的会话里接着问。`repo` 类题目要在本仓库根目录（或其副本）里跑，Agent 需要能 `git rev-parse HEAD`。

也可以用 skill-creator 自带的运行器批量跑：把 `evals/evals.json` 交给它，产物放进上面的目录结构。

### 3. 打分

```bash
node scripts/tuning/grade.mjs runs/2026-11-27            # 全部题
node scripts/tuning/grade.mjs runs/2026-11-27 --eval 12  # 只看一题
node scripts/tuning/grade.mjs runs/2026-11-27 --json --no-write
```

每个运行目录得到一份 `grading.json`：

```json
{
  "eval_id": 1, "eval_name": "rag-method-figure-neurips", "config": "with_skill",
  "expectations": [{ "text": "finalize 用了 paper.neurips 这个去处，回执 status 为 pass", "passed": true, "evidence": "out/rag.receipt.json: pass journal-plain @ paper.neurips" }],
  "manual": [{ "text": "回复里区分了自动检查和看图复查", "reason": "no transcript" }],
  "summary": { "passed": 6, "failed": 0, "total": 6, "pass_rate": 1, "manual": 1 },
  "trace": { "finalizeCalls": 2, "firstFinalize": "fail", "repairRounds": 1, "errorCodes": ["type/below-floor"] }
}
```

- `expectations` 只放机器判定的断言，`passed` 一定是布尔值，可以直接喂给 skill-creator 的查看器。
- `manual` 是需要人或模型判断的断言（审美、措辞、是否忠于素材），以及因为缺转录而判不了的检查。用 skill-creator 的 grader 代理补判即可。

断言和检查的对应关系写在 `checks[].a` 里（断言下标）；一条断言挂多个检查时全部通过才算过。检查类型：

| `type` | 看什么 |
|---|---|
| `no-presentational-fields` | 所有 `*.fig.json` 没有坐标、颜色、字号（与引擎同一份规则） |
| `fig` `figs` `count` `labels` `node` `field` | 结构文件：图种、文件数、数组长度、文字是否出现、某元素的属性、某字段的值 |
| `delta-from` | 相对给定的原文件新增、删除了多少个 id（跟进修改题用） |
| `receipt` `figure` `receipts-same` `no-diagnostic` `diagnostic` | 回执：是否在某去处、某画风下通过；尺寸和字号；一组图是否同一画风；有无某规则码 |
| `output` `html-offline` | 产物是否存在；HTML 是否不加载任何外网资源 |
| `binding` | 直接解包 `.pptx`、读 `.drawio` / `.excalidraw`，数连接线两端都绑定的比例，不信工具自报 |
| `repo-verified` | 回执的 `repository` 块：经 `--repo-root` 核验通过的源码绑定数 |
| `diff` | `*.diff.json`：是否相同、改动数、各类改动数 |
| `transcript` `finalize-calls` | 最后一条回复是否提到某内容；`finalize` 调用次数和修复轮数（需要转录） |
| `any` `not` | 组合 |

### 4. 汇总

```bash
node scripts/tuning/trace.mjs runs/2026-11-27
node scripts/tuning/trace.mjs runs/a runs/b --out runs/compare   # 两轮对比，配置名前加目录名
```

`benchmark.md` 按配置给出：

- **首次 finalize 通过率**：一次运行里第一次 `finalize` 就通过的比例。v2 目标 ≥ 90%。
- **平均修复轮数**：跟在同一文件失败的 `finalize` 后面的那次调用算一轮。v2 目标 ≤ 0.25。
- **最终通过率**：运行结束时至少有一份通过的回执。
- **自动断言通过率**，按类别拆开。
- **Top 10 错误码**：失败的 `finalize` 输出里的 error 码，加上最终回执里的 error 码。这是改 `SKILL.md` 和引擎默认参数的主要依据。
- 平均词元、耗时，总费用（转录里有才统计）。

### 5. 调优闭环

1. 看 Top 10 错误码，挑出现最多的。
2. 打开对应题的 `transcript.jsonl`，看 Agent 为什么写错：`SKILL.md` 没讲清、`references/families/<kind>.md` 的例子有歧义，还是引擎默认值不合理。
3. 改文档或引擎，**只重跑受影响的类别**（例如 `--eval` 逐题跑，或只复制相关题目录）。
4. 前后两轮用 `trace.mjs runs/before runs/after` 对比，首次通过率和修复轮数都不能变差才合入。

## 同题盲评

自动断言只能证明「交付合规」，好不好看要靠盲评。

1. 从 84 题里挑一批：工程场景约 20 题、科研和手绘约 20 题即可。
2. 每题在同一目录结构下加一个配置目录（`baseline/`，或 `compare-<名字>/`），用要对照的做法跑同一 `prompt`。
3. 各家产物统一截图：同一视口宽度（屏幕类 1440 px）、或按去处的终稿尺寸导出 PNG；去掉文件名、水印和工具 UI，随机命名为 A/B。
4. 评审（人为主，视觉模型为辅）对每对图回答：哪张更容易读懂？有没有错连、压字、裁切？在声明的去处（栏宽、幻灯片）里是否可用？
5. 胜率按场景分开报。
6. 几何缺陷用同一把尺：对每份 HTML/SVG 用无头浏览器量重叠、穿线、裁切，不用各自的自检结果。

评审表和截图放在运行目录的 `blind/` 下。运行目录不进仓库。

## 已知限制

- `transcript.md` 的 `finalize` 成败靠文本匹配，结果标为近似值；要精确统计请用 stream-json。
- `repo` 类题目依赖本仓库的提交历史：只引用已提交的文件（`scripts/release/`、`skills/motion-showreel/scripts/`、`skills/gpt-image-2/scripts/`）。在别的克隆里跑时 `revision` 会不同，这是预期的。
- 少量题目的检查引用了正在加入的画风（`cn-thesis`、`pencil-draft` 等），总与现有画风并列，旧画风照样能过。
