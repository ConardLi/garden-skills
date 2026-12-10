---
name: sound-studio
description: 生成、查找、混音和交付音频文件：离线合成音效、UI 提示音、游戏音效包、转场 whoosh/riser/impact、片头 stinger、可无缝循环的环境声和短配乐；从 Pixabay、Freesound、Mixkit、Kenney 搜索免费音效，下载后测量并记录授权与署名；用一份 JSON 做人声与音乐的混音、闪避和对齐；按播客、流媒体、广播 R128、有声书 ACX、游戏、UI 等规格做响度母带，编码后重新测量并出验收回执。用户要做或找音效、提示音、音效包、环境声循环、短配乐，要混音、响度标准化或母带，或给出 wav、mp3、m4a、flac 文件要求检查、对比、按某个平台规格交付时使用；也响应 SFX、sound effect、UI sound、foley、ambience loop、ducking、LUFS、loudness、mastering、true peak。不用于视频时间线里的配音配乐（用 motion-showreel）、语音合成、整首歌曲生成和降噪。
---

# Sound Studio

做一个声音文件，交到它要去的地方：放进 App 的提示音、剪辑师要的转场音效、游戏引擎里的一包音效、能直接上传的播客成品。

**原理**：你听不见。所以这里每一步都换成能读的证据：响度曲线、频段电平、频谱图、命中点前后的起伏、别人听过后留下的点赞和描述。脚本负责合成、搜索、混音、母带和测量；你负责决定这个声音要做什么、读测量结果、按结果改。

**底线**：测量只能证明文件符合规格，不能证明它好听。每次交付都要说清哪些是量出来的、哪些没人听过，并给用户一个试听页。

---

## 适用范围

| 用户想要 | 怎么做 |
|---|---|
| 音效、提示音、转场音、片头 stinger、短配乐 | 造声：`make` 一个配方，或写脚本用 `sound_kit` 编排 |
| 一整套 UI 或游戏音效 | `pack`：一份 JSON 出一包，统一规格，附试听页 |
| 可循环的环境声、背景底噪 | `ambience` 配方加 `loop=true`，用 `verify --preset loop` 验接缝 |
| 真实世界的声音（开门、倒水、雨声）或现成音效 | 找声：`search` 再 `get`，自动测量并记授权 |
| 把几条音轨混到一起、人声压音乐 | 混音：写 `mix.json`，跑 `mix` |
| 响度达标、转格式、交付前检查 | 交付：`master` 再 `verify` |
| 两个版本哪个好 | `compare` 出响度对齐的试听页 |
| 一个音频有什么问题 | `inspect`、`check` |
| 视频里的旁白、配乐、音效，要跟画面时间线对齐 | ❌ 用 `motion-showreel`，它的声音跟着 `timeline.js` 走 |
| 语音合成、AI 生成整首歌、降噪修复、人声分离 | ❌ 不做 |

和 `motion-showreel` 的分工：声音最终住在视频里、时间点由画面决定的，归它；交付物本身是声音文件的，归这里。这里做好的音效可以交给它用。

---

## 三档依赖

第一次使用先跑 `doctor`，它会说明这台机器在哪一档、每一档能做什么、再往上要装什么。

```
S=<skill>/scripts/sound.py
python3 $S doctor            # 加 --net 顺便检查各素材源能否连通
```

| 档 | 需要 | 能做 |
|---|---|---|
| 0 | Python 3.9+ 和 ffmpeg | `inspect` `align` `mix` `master` `verify` `compare` `audition` `search` `get` `libs` |
| 1 | 再加 numpy | `recipes` `make` `note` `pack` `check` `probe` `sfzmap` `find`，SFZ 乐器（内置采样器） |
| 2 | 再加 pedalboard 和 Surge XT、sfizz 插件 | 几千个合成器预设和采样乐器，命令不变 |

缺什么就告诉用户怎么装（`doctor` 会打印命令），不要替用户装系统级软件。第 2 档是可选的，第 0、1 档的任何功能都不依赖它；安装步骤见 `references/setup.md`。

---

## 工作流

```
1 问清 ── 这个声音干什么用、去哪、多长、要不要循环、有没有规格
2 选路 ── 造声 / 找声 / 混音 / 交付（常常连着走）
3 做   ── 跑命令或写脚本
4 读   ── 看测量结果和图，不符合预期就回到 3
5 交付 ── master、verify，给试听页，说明没验证的部分
```

第 1 步要拿到的信息：用途（按钮、通知、转场、片头、背景）、去处（App、网页、游戏引擎、播客平台、视频剪辑）、时长、是否循环、有没有写明的响度或格式要求。用户没说规格时按去处选预设（见「交付」），并在交付时说明用的是哪个。

### 造声

先看有没有现成配方：

```
python3 $S recipes                     # 29 个配方，按用途分组
python3 $S recipes whoosh --params     # 看参数和默认值
python3 $S make whoosh out.wav --set seconds=0.8 --set f1=6000 --png out.png
python3 $S find --kind builtin         # 12 件内置乐器
python3 $S note builtin/keys chord.wav --notes "C4 E4 G4" --chord --length 1.5
```

配方是确定性的：同样的参数每次出同样的文件，改 `seed` 得到同一类声音的另一个版本。配方表和每个参数的作用见 `references/recipes.md`。

一个声音由几层组成（比如 riser 接 impact 再拖一个尾巴）时写脚本，用 `sound_kit` 编排：

```python
import sys; sys.path.insert(0, "<skill>/scripts")
import sound_kit as sk

HIT = 1.5                                            # 同步点：命中的时刻
mix = sk.timeline(HIT + 2.0)
sk.place(mix, sk.riser(HIT - 0.15), 0, -10)          # 在命中前 0.15 秒收住，留一口气
sk.place(mix, sk.impact(), HIT, -3)
sk.write("impact.wav", sk.master(sk.fade(mix, fade_out=0.6)))
sk.check("impact.wav", hit=HIT, dip_db=4, lift_db=6, png="impact.png")
```

- `render()` 和所有配方都返回峰值归一的 `(2, n)` 数组，电平只由 `place(..., gain_db)` 决定。
- 有节拍的东西按拍子写时间（`S = sk.Session(8.0, bpm=120)`，`S.beat(k)`、`S.bar(k)`），不要写零散的秒数。
- 多个声部要分总线处理（鼓保持干、音乐进混响、踩镲时压低铺底）用 `Session`，见 `references/synthesis.md`。
- 需要真实乐器或更厚的合成器音色时再上第 2 档：`find` 找音色，`probe` 先验再用，见 `references/instruments.md`。

转场和命中的动态要刻意设计：前面压低几 dB，往命中点渐强，命中前留一个短空隙（大约一个八分音符），命中是全曲最响的一刻，后面有尾巴。`check --hit` 会量出这三段并判定 PASS 或 FAIL。

### 找声

真实世界的声音不要硬合成，去找：

```
python3 $S search "cork pop" --use foley          # 自动按用途排源；--use ui|sfx|foley|ambience
python3 $S freesound "door creak" --license cc0   # 也可以指定单个源：pixabay freesound mixkit kenney
python3 $S kenney interface-sounds                # 列出一个 UI 包里的文件
python3 $S get sfx/ fs:202230 mk:1133 kn:interface-sounds/Audio/click_001.ogg --prep
```

`get` 并行下载，逐个测量（时长、峰值、响度、起音前的空白、尾巴长度），并在目录里写 `licenses.json` 和 `CREDITS.md`。`--prep` 额外生成一份裁掉首尾空白、统一成 48 kHz WAV 的版本，原文件不动。

你听不见，所以靠听过的人留下的信号：

- 优先选点赞或下载最多、又符合用途的，提案时把数字报给用户。票数多比平均分高更可靠：★4.4(380) 强过 ★4.9(6)。
- Freesound 的上传者描述最接近「听」：写了录音设备和声源的可信；描述里的声源和需求对不上的，再热门也不要。
- 热门不代表合适：一个 ♥3k 的 thud 可能是 3 秒的电影低频。看 `get` 打印的时长和尾巴长度再决定。
- UI 声音先看 Kenney：专门做的 UI 点击强过评分高的真实开关声，同一个包里取一组听起来才成套。
- Mixkit 和 Kenney 只有文件名，信号弱，给用户两三个候选加 `--urls` 让他们自己听。
- 授权：CC0、Pixabay、Mixkit、Kenney 不用署名；BY 必须署名（`CREDITS.md` 里已写好）；BY-NC 不能商用，`get` 会标出来。商用项目用 `--license cc0` 或 `by` 过滤。

某个源连不上时，先诊断这台机器的网络（代理变量、DNS），配好再重试。Pixabay 在 Cloudflare 后面，被拒时命令会明确报错并给出退路。细节见 `references/sourcing.md`。

### 混音

先看素材，再写一份 `mix.json`：

```
python3 $S inspect voice.wav bed.wav --masking --gains 0,-8   # 格式、响度、静音段、各频段谁压着谁
python3 $S align ref.wav other.wav                            # 两条录音差多少时间
python3 $S mix mix.json out/mix.wav --stems out/stems
```

```json
{"sample_rate": 48000, "tracks": [
  {"name": "voice", "file": "voice.wav", "highpass": 80},
  {"name": "music", "file": "bed.wav", "gain_db": -9,
   "duck": {"by": "voice"}, "fade_out": 2}
]}
```

顺序：先用 `gain_db` 和 `pan` 把平衡摆好，留大约 6 dB 余量；再处理打架的频段（先削后提，每次 1 到 3 dB）；动态不均匀才压缩；音乐让人声用 `duck`。各轨不要单独做响度标准化。源文件不会被改动，混音结果是 32 位浮点 WAV，不会提前削波。字段、均衡该看哪些频段、自动化写法见 `references/mixing.md`。

### 交付

```
python3 $S presets                                         # 列出交付预设
python3 $S master out/mix.wav final.mp3 --preset podcast   # 做母带，然后自动验收
python3 $S verify final.mp3 --preset podcast               # 单独验收，FAIL 时退出码为 1
python3 $S compare a.wav b.wav --out ab/                   # 响度对齐后的 A/B 试听页
```

| 去处 | 预设 | 目标 |
|---|---|---|
| 没给规格的成品 | `program` | -16 LUFS，真峰值不超过 -1 dBTP，48 kHz 24 位 WAV |
| 播客 | `podcast` | -16 LUFS（单声道 -19），44.1 kHz MP3 |
| 音乐流媒体 | `streaming` | -14 LUFS |
| 广播 | `broadcast-r128`、`broadcast-a85` | -23 LUFS、-24 LKFS |
| 有声书 | `audiobook-acx` | RMS -23 到 -18 dB，峰值不超过 -3 dB，底噪不高于 -60 dB |
| 单个音效 | `sfx` | 峰值 -1 dBTP，开头无空白 |
| UI 提示音 | `ui` | 峰值 -6 dBFS，16 位 |
| 游戏音效 | `game-sfx` | 峰值 -3 dBFS，16 位 |
| 循环 | `loop` | 峰值 -3 dBFS，首尾相接无咔嗒声 |

客户或平台有写明的规格时以它为准，用 `--lufs`、`--true-peak`、`--sample-rate` 覆盖。短音效不看 LUFS（不到 0.4 秒量不出来），看峰值和它在上下文里的位置。

`master` 写完文件会把成品解码回来重新测量，有损编码把峰值顶过上限时自动重做，最后写一份 `<文件>.receipt.json` 回执。读它的输出：

- `linear` 表示只做了整体增益，动态没变。`dynamic` 表示 loudnorm 改成了随时间变化的增益，输出里会说明原因和两条出路（降低目标，或用 `--strategy limit` 只削峰）。
- 限幅器削掉超过 3 dB 时会警告：回去在混音里处理造成峰值的那一轨，不要在母带里硬压。

各预设的出处、两遍 loudnorm 的原理、回执字段见 `references/delivery.md`。

---

## 读结果

每次做完都要读，不能只看命令没报错。

- `check <文件> [--bpm N] [--hit 秒 --dip 4 --lift 6] [--loop] [--png 图]`：峰值、真峰值、LUFS、每拍（或每 0.25 秒）的响度、各频段电平、静音段。确认响度曲线符合设计：渐强、空隙处下沉、命中处最高。
- 用 `--png` 出波形加频谱图，然后**用 Read 工具看这张图**：能量集中在哪个频段、有没有意外的空白、尾巴是不是被切断。
- `probe <音色> <音符>`：用任何有音高的音色之前先验。它会报出低八度、高八度、和弦预设、音高漂移、非谐波泛音，照着移调或换音色。
- `inspect --masking`：只说明该去哪里听，不能证明真的打架。

怎么读这些数字、常见形状意味着什么，见 `references/listening.md`。

---

## 交付清单

1. 成品文件，以及它的回执（`verify` 通过）。
2. 一个试听页：`pack` 和 `compare` 自动生成，其他情况用 `audition <文件...> --out 目录`。
3. 复现方法：生成脚本、`pack.json` 或 `mix.json`，以及用过的命令。
4. 用了下载素材时，附 `CREDITS.md`，并指出哪些必须署名、哪些不能商用。
5. 同步点在哪（例如「命中在 1.50 秒」），循环文件说明循环长度。
6. 一句实话：数字是量出来的，声音没人听过，请用户听试听页后再定。

分轨、探测文件、中间产物放在临时目录，不要混进交付物。

---

## 常见坑

- **限幅**：求和之后不要狠压限幅器，它压平的正是你想突出的那一下。
- **比较响度**：原始 RMS 被低频主导，段落之间用 K 加权响度比（`check`、`sk.kweighted_db`）。
- **更响听起来更好**：比较两个版本前必须响度对齐，所以用 `compare`，不要让用户直接听两个原文件。
- **反转**：反转单次声音用 `sk.reverse`，它会先裁掉首尾空白，否则渐强会提前到顶。
- **循环**：循环文件用 WAV 或 FLAC（OGG、Opus 也可以，前提是这台机器的 ffmpeg 带对应编码器，`doctor` 的 `output formats` 一行会列出能写的格式）。MP3 和 AAC 会在首尾补空白，循环会断。
- **16 位**：只在最后一步降到 16 位，`master` 会在那一步加抖动。
- **直流偏移**：`verify` 报直流偏移时，在混音的 `bus.highpass` 里加 20 Hz 高通。
- **单声道**：手机扬声器是单声道。`verify` 会在合成单声道损失超过 4.5 dB 时警告。
- **API key**：默认不需要。设了环境变量 `FREESOUND_API_KEY` 会改走官方接口；不要把它写进任何文件或输出。

---

## 参考文档

按需读，不用全读。

| 文件 | 什么时候读 |
|---|---|
| `references/recipes.md` | 选配方、调参数 |
| `references/synthesis.md` | 写编排脚本：时间线、总线、混响、闪避、乐理工具 |
| `references/instruments.md` | 用 Surge XT 预设或 SFZ 采样乐器，`probe` 和 `sfzmap` 的读法 |
| `references/sourcing.md` | 搜索技巧、各源特点、授权规则、连不上时怎么办 |
| `references/mixing.md` | `mix.json` 全部字段、均衡和压缩的起点、对齐 |
| `references/delivery.md` | 预设出处、母带策略、回执字段 |
| `references/listening.md` | 怎么读测量结果和频谱图 |
| `references/setup.md` | 安装各档依赖、环境变量 |

`scripts/studio/` 是给脚本用的，不用读。
