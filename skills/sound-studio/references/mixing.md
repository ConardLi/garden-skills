# 混音

用 ffmpeg 混，只需要第 0 档。你写一份 `mix.json` 描述每条轨道怎么处理，`mix` 把它变成一条 ffmpeg 命令并执行。源文件从不被修改，命令可以用 `--show-command` 或 `--dry-run` 看到，方便复查和手动重跑。

## 步骤

1. **看素材。** `inspect` 每个文件：时长、声道、采样率、响度、真峰值、静音段、合成单声道的损失。
2. **对齐。** 同一段内容的两条录音（摄像机音轨和外录）先用 `align` 求时间差。采样率和声道布局不同没关系，`mix` 会统一。
3. **摆平衡。** 只用 `gain_db` 和 `pan`。留大约 6 dB 余量。各轨不要单独做响度标准化。
4. **处理频段。** 在整体里听（看）问题，不要单独修一条轨。先削后提，每次 1 到 3 dB。
5. **动态。** 只有起伏不均匀才压缩，从 2:1 起，保留瞬态。音乐让人声用 `duck`。
6. **求和。** 增益写多少就是多少（`amix normalize=0`）。看总线峰值，超了就降各轨增益。
7. **交给母带。** `master` 做响度和格式，见 `delivery.md`。

```
python3 $S inspect a.wav b.wav [--bands] [--masking [--gains 0,-8]]
python3 $S align ref.wav other.wav [--max-offset 10] [--out aligned.wav]
python3 $S mix mix.json out/mix.wav [--stems out/stems] [--dry-run] [--show-command]
```

## mix.json

```json
{
  "sample_rate": 48000,
  "tracks": [
    {"name": "voice", "file": "voice.wav", "at": 1.0, "highpass": 80,
     "eq": [{"type": "peak", "f": 3000, "gain_db": 2, "q": 1.2}],
     "comp": {"threshold_db": -20, "ratio": 2}},
    {"name": "music", "file": "bed.wav", "gain_db": -8,
     "eq": [{"type": "peak", "f": 300, "gain_db": -2}],
     "duck": {"by": "voice", "threshold_db": -32, "ratio": 6},
     "fade_in": 0.5, "fade_out": 2.0,
     "automation": [[0, 0], [11, 0], [13, -4]]},
    {"name": "hit", "file": "impact.wav", "at": 0.2, "gain_db": -6, "pan": 0.3}
  ],
  "bus": {"highpass": 20}
}
```

文件路径相对于 `mix.json` 所在目录。写错的键名会直接报错并列出允许的键，不会被悄悄忽略。

顶层：

| 键 | 含义 |
|---|---|
| `sample_rate` | 输出采样率，默认 48000 |
| `channels` | 1 或 2，默认 2 |
| `duration` | 成品的确切时长（秒）：长了截掉，短了补静音；不写则到最长的轨道结束 |
| `tracks` | 轨道列表 |
| `bus` | 总线处理：`gain_db` `highpass` `lowpass` `eq` `comp` `limiter_db` |

轨道：

| 键 | 含义 |
|---|---|
| `file` | 必填 |
| `name` | 唯一的名字，默认取文件名；`duck.by` 用它指认 |
| `at` | 在混音里的起点（秒）。负数表示丢掉开头那么长 |
| `start` `end` | 只用源文件的这一段（秒） |
| `length` | 用多长；循环轨必填 |
| `loop` | `true` 则循环源文件直到 `length` |
| `gain_db` | 增益，默认 0 |
| `pan` | -1 左到 1 右。单声道源按等功率移动，立体声源做平衡 |
| `highpass` `lowpass` | 截止频率（Hz），12 dB 每倍频程 |
| `eq` | 均衡段列表，见下 |
| `comp` | 压缩，见下 |
| `fade_in` `fade_out` | 淡入淡出时长（秒） |
| `automation` | 音量自动化：`[[秒, dB], ...]`，时间是混音时间线上的，点之间线性过渡 |
| `duck` | 侧链闪避：`{"by": "<轨道名>"}` 加压缩参数 |
| `mute` | `true` 则跳过这条轨 |
| `note` | 给自己的备注，不影响结果 |

每条轨的处理顺序：裁剪 → 高通、低通、均衡、压缩 → 增益 → 声像 → 淡入淡出 → 放到时间线上 → 自动化 → 闪避。

均衡段：`{"type": "peak", "f": 3000, "gain_db": 2, "q": 1.2}`。`type` 可选 `peak`（默认）`lowshelf` `highshelf` `notch` `highpass` `lowpass`。

压缩（`comp` 和 `duck` 相同）：`threshold_db` `ratio` `attack_ms` `release_ms` `makeup_db` `knee_db`。`comp` 默认 -18 dB、2:1、起音 20 ms、释放 200 ms；`duck` 默认 -30 dB、6:1、15 ms、350 ms。

## 均衡看哪里

| 频段 | 常见问题 | 起手 |
|---|---|---|
| 20 到 80 Hz | 隆隆声、桌面震动、空调 | 不需要低频的轨（人声、镲、大多数音效）加高通；别切掉基音 |
| 200 到 500 Hz | 发闷、浑 | 给不需要这段厚度的那条轨削 1 到 3 dB |
| 2 到 5 kHz | 刺耳；也是语音清晰度所在 | 人声要清楚时削铺底的这段，不要去提人声 |
| 5 到 9 kHz | 齿音 | 压亮的那条，不要盲切 |
| 9 kHz 以上 | 空气感、嘶声 | 多条轨的嘶声会叠加 |

`inspect --masking` 按七个频段列出每条轨的电平，并标出哪些频段里两条轨相差不到 6 dB（在争同一块地方）。`--gains` 先套上你打算用的混音增益再比。它指出该去哪里听，不能证明真的遮蔽了：把这些频段作为均衡的候选，改完再跑一次对比。

## 闪避

```json
{"name": "music", "file": "bed.wav", "gain_db": -9, "duck": {"by": "voice"}}
```

人声出现时音乐被压低，停顿时回来。参数：`threshold_db` 越低越容易触发；`ratio` 越大压得越深；`release_ms` 是回来的速度，说话的停顿间不想让音乐忽上忽下就调到 500 以上。

验证：加 `--stems` 导出分轨，`check` 音乐那条分轨，它的响度曲线应该在人声段明显下沉。闪避的键信号取自人声在混音里的样子（经过它自己的增益和均衡之后）。

想要的不是「跟着人声自动压」而是在固定时刻手动拉低，用 `automation`。

## 对齐

```
$ python3 $S align voice.wav voice_cam.wav
voice_cam.wav is 0.2375 s (11400 samples at 48 kHz) later than voice.wav
  confidence 1.00 (solid match, waveform pass, +-0.1 ms)
  in mix.json: give it "at": -0.2375 relative to the reference (a negative "at" drops its head)
```

先在响度包络上粗找（不同话筒也稳），再在波形上细找（两者确实是同一个信号时精确到采样）。包络没有可抓的起伏时（稳态噪声、铺底、很密的音乐），装了 numpy 会改用整段波形互相关。输出里写明答案出自哪一遍。

`confidence` 高于 0.5 是可靠匹配。0.2 到 0.5 要核对：出自波形的可以用对齐后的一对文件合成单声道来确认；只凭包络得出的弱匹配不要采用。低于 0.2 说明在分析的窗口里两个文件很可能没有共同内容，命令以退出码 1 结束，也不会写 `--out`。偏移超过 10 秒时加大 `--max-offset`。`--out` 直接写一份对齐好的副本。

## 读 mix 的输出

```
  voice          at   1.00s   12.00s   +0.0 dB  pan +0.00
  music          at   0.00s   14.00s   -8.0 dB  pan +0.00  ducks under voice
out/mix.wav
  48000 Hz/2ch  14.00s  peak -5.4 dBFS  TP -5.4 dBTP  -18.4 LUFS ...
  headroom 5.4 dB (32-bit float, not yet mastered)
```

- 余量小于 3 dB 会提醒；峰值超过 0 dBFS 会警告并给出建议的 `bus.gain_db`。浮点文件此时还没削波，但降各轨增益比事后补救好。
- 混音结果是 32 位浮点 WAV，这是中间产物，不是交付物。下一步是 `master`。
- 两个版本要比较时，用 `compare` 做响度对齐，不要直接听两个文件：更响的那个总是显得更好。

## 做不到的

这里做的是平衡、均衡、动态、声像和响度。降噪、去混响、人声分离、修音高、逐字剪辑不在范围内；遇到这些需求如实告诉用户，并说明测量无法确认音质。
