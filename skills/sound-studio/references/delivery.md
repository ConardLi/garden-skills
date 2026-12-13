# 交付：母带、验收、对比

原则只有一条：算数的是**成品文件解码回来之后**量到的数字。编码之前的读数说明不了听众拿到的那个文件。所以 `master` 写完文件一定重新测量，`verify` 可以对任何文件单独做同样的事。

```
python3 $S presets
python3 $S master <源> <成品> [--preset 名] [--lufs N] [--true-peak N] [--sample-rate N] [--bits 16|24|32]
                              [--bitrate 192k] [--channels 1|2] [--strategy auto|loudnorm|limit|peak]
python3 $S verify <文件>... [--preset 名] [同样的覆盖参数] [--duration 秒] [--no-receipt]
python3 $S compare <文件> <文件>... --out <目录> [--labels a,b] [--lang zh]
python3 $S audition <文件>... --out <目录>
```

成品格式由扩展名决定：`wav` `flac` `mp3` `m4a` `ogg` `opus` `aiff`。有损格式要看这台机器的 ffmpeg 带了哪些编码器（有的构建没有 libvorbis，就写不了 `.ogg`）：`doctor` 的 `output formats` 一行列出能写的格式，写不了时 `master` 会直接报错并给出可选的格式，不会悄悄换编码。`master` 拒绝覆盖源文件。

## 预设

| 预设 | 性质 | 目标 | 格式 |
|---|---|---|---|
| `program`（默认） | 惯例 | -16 LUFS ±0.5，真峰值 ≤ -1 dBTP | 48 kHz 24 位 WAV |
| `podcast` | 平台建议 | -16 LUFS ±1（单声道 -19），≤ -1 dBTP | 44.1 kHz MP3 128k |
| `streaming` | 平台建议 | -14 LUFS ±0.5，≤ -1 dBTP | 44.1 kHz 24 位 WAV |
| `social` | 惯例 | -14 LUFS ±0.5，≤ -1 dBTP | 48 kHz 24 位 WAV |
| `broadcast-r128` | 标准 | -23 LUFS ±0.5，≤ -1 dBTP | 48 kHz 24 位 WAV |
| `broadcast-a85` | 标准 | -24 LKFS ±2，≤ -2 dBTP | 48 kHz 24 位 WAV |
| `audiobook-acx` | 平台要求 | RMS -23 到 -18 dB，峰值 ≤ -3 dB，底噪 ≤ -60 dB | 44.1 kHz MP3 192k |
| `sfx` | 惯例 | 峰值 -1 dBTP，开头空白 ≤ 0.02 秒 | 48 kHz 24 位 WAV |
| `ui` | 惯例 | 峰值 -6 dBFS，开头空白 ≤ 0.01 秒 | 48 kHz 16 位 WAV |
| `game-sfx` | 惯例 | 峰值 -3 dBFS，开头空白 ≤ 0.01 秒 | 48 kHz 16 位 WAV |
| `loop` | 惯例 | 峰值 -3 dBFS，首尾相接 | 48 kHz 24 位 WAV |

「性质」一栏说明这个数字有多硬：

- **标准**：公开发布的规范（EBU R 128、ATSC A/85）。
- **平台建议、平台要求**：平台自己公布的数字，会变。交付前让用户核对平台当前的页面。
- **惯例**：没有规格时常用的起点，不是规定。

客户或平台有书面规格时以它为准，用覆盖参数。预设定义在 `assets/delivery.json`，里面每个预设都有一句说明。向用户报告时说清用的是哪个预设、它属于哪一类。

## 短声音不看 LUFS

综合响度需要至少 0.4 秒高于门限的声音才量得出来。按钮声、提示音这类短声音没有 LUFS 读数，按峰值和它在上下文里的位置判断。所以 `sfx`、`ui`、`game-sfx`、`loop` 是峰值预设。对一个太短的文件用响度预设时，`master` 会自动改成峰值归一并说明。

## 策略

`--strategy auto` 按目标选：

| 策略 | 做什么 | 什么时候 |
|---|---|---|
| `loudnorm` | ffmpeg 两遍 EBU R128 标准化：第一遍测量，第二遍带着测量值处理 | 目标是响度、素材 3 秒以上 |
| `limit` | 整体增益，再用真峰值限幅器只削超出的峰 | 想保留动态；或素材太短 |
| `peak` | 只做峰值归一 | 短音效 |

读 `method` 那一行：

- `loudnorm -> linear`：只做了一个整体增益，动态原样保留。这是想要的结果。
- `loudnorm -> dynamic`：需要的增益会让峰值超过上限，loudnorm 改成了随时间变化的增益（相当于自动压缩）。输出会说明原因。两条路：降低响度目标；或用 `--strategy limit` 保持整体电平、只削峰。
- `limit -> limited`：限幅器动了。削掉超过 3 dB 时会警告，这在瞬态上听得出来：回到混音里处理造成峰值的那一轨。

有损格式（MP3、AAC、Opus）编码后峰值会升高。`master` 发现解码后的峰值超过上限时，会降低内部上限重做，最多四遍，`notes` 里会记下每一遍。降到 16 位时只在最后一步加一次抖动。

## 回执

`master` 和 `verify` 在成品旁边写 `<文件>.receipt.json`：

| 字段 | 内容 |
|---|---|
| `file` `sha256` `bytes` | 是哪个文件；交付后可以核对没被换过 |
| `format` | 容器、编码、采样率、声道、位深、码率、时长 |
| `measured` | 综合响度、响度范围、真峰值、采样峰值、RMS、底噪、直流偏移、起音位置、尾巴 |
| `mono_loss_db` | 合成单声道损失多少 |
| `target` | 用的预设和覆盖后的目标 |
| `checks` | 逐条检查：名称、是否通过、量到的值、目标 |
| `warnings` | 不挡交付但该知道的事 |
| `pass` | 所有检查都通过才是 true |
| `commands` | `master` 实际执行的 ffmpeg 命令 |
| `measured_with` | 用什么量的 |
| `not_verified` | 没验证的部分：没有人听过这个文件 |

`verify` 在 FAIL 时退出码为 1，可以放进脚本或 CI。检查项按目标而定：响度或 RMS 或峰值、真峰值上限、底噪（ACX）、采样率、声道、位深、格式、时长（给了 `--duration`）、开头空白（音效类预设）、循环接缝（`loop`）。

警告不算失败：直流偏移大于 0.005、合成单声道损失超过 4.5 dB（相位抵消）、真峰值超过满刻度、循环文件用了会补空白的编码。

## 对比试听

更响的那个听起来总是更好。所以比较两个版本之前必须把响度拉平：

```
python3 $S compare mix_a.wav mix_b.wav --out ab/ --labels 原版,新版 --lang zh
```

`compare` 把所有文件降到其中最轻那个的响度（只衰减，不会削波），写出对齐后的副本、`compare.json` 和 `audition.html`，并报告每个版本相对第一个在各频段的差异（例如「presence +2.5 dB」）。文件太短量不出 LUFS 时退而按 RMS 对齐，并说明。

试听页是一个离线的 HTML 文件：数字键切换版本并保持播放位置、空格播放暂停、可以开盲听（打乱顺序隐藏名字）、可以循环、按 P 选定。把整个目录交给用户，用浏览器打开即可。

`audition` 生成同样的页面但不改电平，用于展示一组各不相同的声音（一包音效、几个搜索候选、混音的分轨）。

## 交付时要说的话

回执里的 `not_verified` 不是客套：响度、峰值、格式是量出来的，平衡、音色、时间感、有没有杂音，只有人耳能判断。交付时把这点告诉用户，并请他们听过试听页再定稿。
