# quadrant：2×2 象限

用两个维度把一组事物分成四类：需求优先级（投入 × 价值）、技术选型、风险评估。每个条目按它在两个维度上的高低落进一个象限。

## 最小写法

```json
{
  "schema": 2,
  "kind": "quadrant",
  "title": "路线图取舍",
  "xAxis": { "label": "投入", "low": "低", "high": "高" },
  "yAxis": { "label": "价值", "low": "低", "high": "高" },
  "quadrants": { "topLeft": "先做", "topRight": "规划", "bottomLeft": "放一放", "bottomRight": "重新评估" },
  "items": [
    { "id": "sso",     "label": "单点登录", "effort": 30, "impact": 80, "focal": true },
    { "id": "search",  "label": "搜索 v2", "effort": 70, "impact": 85 },
    { "id": "dark",    "label": "深色模式", "effort": "low", "impact": "low" },
    { "id": "billing", "label": "重写计费", "quadrant": "bottom-right", "note": "等合规结论" }
  ]
}
```

## 字段

| 字段 | 取值 | 说明 |
|---|---|---|
| `xAxis` `yAxis` | 字符串，或 `{ label, low, high }` | 横轴和纵轴：名字，以及两端的读法 |
| `quadrants` | `{ topLeft, topRight, bottomLeft, bottomRight }` | 四个象限的名字。不写时是英文的默认名 |
| `items` | 数组 | 条目。必填 |
| `items[].xScore`（或 `effort`、`cost`） | 数字或 `low` `medium` `high` | 横向的位置 |
| `items[].yScore`（或 `impact`、`value`） | 数字或 `low` `medium` `high` | 纵向的位置 |
| `items[].quadrant` | `top-left` `top-right` `bottom-left` `bottom-right` | 只知道落在哪个象限、不知道具体高低时用 |
| `items[].size` | `sm` `md`（默认）`lg` | 条目大小，可以表达第三个维度 |
| `items[].label` `note` `focal` `sources` | | 同 `README.md` |

## 分数怎么读

- 数字按 0 到 100 读，50 是中线。整张图所有数字分数都在 0 到 1 之间时，按比例读（0.3 等于 30）。0 到 1 和 0 到 100 不要混着写。
- `low` `medium` `high` 分别是 25、50、78。
- 分数是相对位置，不是坐标：引擎把条目放进分数所在的象限，离中线和边界留出空隙，几个条目挤在一起时自动错开。所以图上的位置是近似的，精确数值放 `note` 或图注。
- 两个分数都没写、也没写 `quadrant` 的条目按 50、50 算，会落进右上象限，位置没有意义，别这样写。

## 怎么写更清楚

- 象限名写结论（「先做」「放一放」），比只写「高价值低投入」更好读。
- 条目十个以内。再多就按类别拆图，或者换成表格。
- 固定尺寸的去处上，象限板按可用的宽高拉伸，不一定是正方形。
- 屏幕上引擎会多试一块更宽的象限板（约 1.6 : 1），和方板按同一套打分比较；只有标签挤得明显少时才用宽板。
