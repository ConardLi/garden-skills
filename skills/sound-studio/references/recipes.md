# 配方

配方是一个函数：给参数，返回一段立体声、峰值归一的声音。同样的参数每次结果相同；带 `seed` 的配方换一个种子就是同类声音的另一个版本。

```
python3 $S recipes [关键词] [--params]
python3 $S make <配方> out.wav [--set 名=值 ...] [--peak -1] [--png 图.png]
```

在脚本里直接调用：`sk.whoosh(0.8, f1=6000)`。音符参数可以写 MIDI 数字（60）或音名（`"C4"`）。

## 选哪个

| 需求 | 先试 | 备注 |
|---|---|---|
| 按钮按下 | `click` | `tone` 调高低，`seed` 换质感 |
| 计数器、滑块一格一格 | `tick` | 极短，连续触发不糊 |
| 元素出现、气泡 | `pop` | `note` 定音高 |
| 开关 | `toggle` | `on=true` 上行，`false` 下行，成对使用 |
| 通知 | `notification` | `kind`：`soft` 两音、`bright` 三音上行、`low` 单音 |
| 成功、完成 | `success` | 上行大三和弦琶音 |
| 出错、拒绝 | `error` | 两个低音下行 |
| 卡片滑动、翻页 | `swipe` | `up` 决定方向 |
| 转场掠过 | `whoosh` | 最响点在 `peak × seconds` 处，把它对到切点 |
| 蓄力、铺垫 | `riser` | 结尾是最响的，把结尾对到命中点 |
| 命中之后的回落 | `downlifter` | |
| 吸入式的引子 | `reverse_cymbal` | 结尾对到命中点 |
| 命中、落版 | `impact` | `size` 0.5 小到 2 巨大，`bright` 开高频 |
| 预告片式的铜管一声 | `braam` | `note` 定音高 |
| 长低频 | `boom`、`sub_drop` | |
| 爆炸 | `explosion` | |
| 东西落地 | `thud` | |
| 镲片铺开 | `crash` | |
| 故障、数字破碎 | `glitch` | `bits` 越小越粗 |
| 闪光、魔法 | `shimmer` | `count` 是音粒数量 |
| 游戏：跳、拾取、升级、激光 | `jump` `pickup` `powerup` `zap` | 方波，8 位机味道 |
| 背景底噪、环境 | `ambience` | `kind`：`room` `wind` `rain` `tape` `vinyl` |
| 纯音、测试音 | `tone`、`blip` | |
| 自己控制的噪声扫频 | `noise_sweep` | `f1 > f0` 上升，反之下降 |

## 参数表

### interface（界面）

| 配方 | 参数（默认值） |
|---|---|
| `click` | `tone=1.0` `seed=61` |
| `tick` | `tone=1.0` |
| `pop` | `note=84` `decay=0.06` |
| `blip` | `note=88` `seconds=0.07` `wave=sine` |
| `tone` | `note=69` `seconds=0.2` `wave=sine` `attack=0.005` `release=0.03` |
| `toggle` | `on=true` `note=79` |
| `notification` | `kind=soft` `root=76` |
| `success` | `root=72` |
| `error` | `root=52` |
| `glitch` | `seconds=0.25` `seed=81` `bits=4` |
| `shimmer` | `seconds=1.5` `root=88` `seed=91` `count=9` |

`wave` 可选 `sine` `triangle` `saw` `square`。

### movement（运动）

| 配方 | 参数（默认值） |
|---|---|
| `whoosh` | `seconds=0.6` `f0=350` `f1=4500` `peak=0.6` `width_oct=1.0` `sweep=0.8` `seed=41` |
| `swipe` | `seconds=0.22` `up=true` `seed=71` |
| `riser` | `seconds=2.0` `f0=200` `f1=6000` `tone=0.5` `note`（可选）`curve=2.2` `seed=31` |
| `downlifter` | `seconds=1.5` `f0=5000` `f1=120` `seed=33` |
| `reverse_cymbal` | `seconds=1.5` `seed=13` |
| `noise_sweep` | `seconds`（必填）`f0=400` `f1=9000` `width_oct=1.1` `curve=2.2` `seed=0` |

- `whoosh` 的 `sweep` 是左右移动的幅度（-1 到 1，0 居中）。放置位置：`切点 - peak × seconds`。
- `riser` 的 `tone` 是有音高那一层的比例，0 就是纯噪声；给了 `note` 则音高层落在那个音上。
- `curve` 越大，扫频越集中在后段。

### weight（分量）

| 配方 | 参数（默认值） |
|---|---|
| `impact` | `size=1.0` `bright=0.5` `seed=51` `space=0.25` |
| `sub_drop` | `seconds=1.3` `f0=73.42` `f1=36.71` `glide=0.7` `decay=0.45` `drive=1.5` |
| `boom` | `seconds=2.5` `tone=42.0` `seed=57` |
| `explosion` | `seconds=1.8` `seed=59` |
| `braam` | `note=36` `seconds=2.5` `seed=63` |
| `thud` | `seconds=0.35` `tone=70.0` `seed=53` |
| `crash` | `seconds=2.4` `seed=13` |

`impact` 的 `space` 是房间混响的量；要干的命中设 0，再自己决定进哪个混响。

### game（游戏）

| 配方 | 参数（默认值） |
|---|---|
| `jump` | `seconds=0.18` `f0=260` `f1=780` |
| `pickup` | `root=83` |
| `powerup` | `root=60` `count=8` `seconds=0.6` |
| `zap` | `seconds=0.25` `f0=2400` `f1=180` |

### bed（铺底）

`ambience`：`seconds=8.0` `kind=room` `amount=1.0` `seed=131` `loop=false`

`loop=true` 把尾部 0.5 秒折进开头做交叉淡化，输出比 `seconds` 短 0.5 秒，首尾可以无缝衔接。`amount` 控制雨点或爆豆的密度。

## 鼓和乐器

这些也可以直接当函数用，或通过 `builtin/<名字>` 当乐器加载（见 `synthesis.md`）。

| 鼓 | 参数 |
|---|---|
| `kick` | `tone=48` `start=165` `pitch_decay=0.045` `decay=0.42` `click=0.5` `drive=0.35` |
| `snare` | `tone=185` `decay=0.18` `snappy=0.75` `seed=11` |
| `clap` | `decay=0.22` `seed=5` |
| `hat` | `open=false` `decay` `tone=1.0` `seed=9` |
| `tom` | `note=45` `decay=0.35` |
| `rim` | `tone=1.0` `seed=17` |

| 乐器函数 | 参数 |
|---|---|
| `sub(note)` | `dur=0.5` `harm=0.15` `release=0.08` |
| `bass(note)` | `dur=0.5` `wave=saw` `cutoff=600` `env_amt=3.0` `env_decay=0.16` `sub_level=0.6` `drive=0.4` |
| `pad(notes)` | `dur=4.0` `voices=5` `cents=14` `cutoff=1800` `attack=0.5` `release=1.2` `wave=saw` |
| `pluck(note)` | `dur=1.5` `bright=0.6` `damp=0.996` |
| `keys(notes)` | `dur=1.2` `decay=1.4` `index=2.5` `release=0.25` |
| `bell(note)` | `dur=2.0` `ratio=3.5` `index=4.0` `decay=1.2` |
| `mallet(note)` | `dur=1.2` `material=marimba` `bright=0.5`；`material`：`marimba` `xylo` `vibes` `glock` `kalimba` `wood` |
| `lead(note)` | `dur=0.6` `wave=saw` `cutoff=3200` `vibrato=0.12` `rate=5.5` `glide_from` `glide=0.06` |

## 做一包

`pack` 用一份 JSON 做一整套，每个文件按同一个预设做母带并验收：

```json
{"title": "Checkout UI", "preset": "ui", "items": [
  {"name": "tap", "recipe": "click", "about": "主按钮"},
  {"name": "toggle_on", "recipe": "toggle", "params": {"on": true}},
  {"name": "toggle_off", "recipe": "toggle", "params": {"on": false}},
  {"name": "paid", "recipe": "success", "params": {"root": 74}},
  {"name": "chime", "instrument": "builtin/bell", "notes": [[76, 0, 0.4, 100], [83, 0.12, 0.6, 90]], "tail": 1.0},
  {"name": "door", "file": "sfx/fs_125957_door.prep.wav", "preset": "sfx"}
]}
```

```
python3 $S pack pack.json out/ --lang zh
```

每一项三选一：`recipe`（加 `params`）、`instrument` 加 `notes`、或 `file`（已有文件，例如下载的素材）。可选 `fade_out`、`about`（显示在试听页上）、单项 `preset`。输出目录里有成品、每个文件的回执、`pack.json` 清单和 `audition.html`。有一项失败时其余照常产出，命令退出码为 1。

成套的声音要像一家人：同一组用同一个调（`root` 取同一个音阶里的音）、相近的时长和同一个预设。
