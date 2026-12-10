# Sound Studio Skill

**造声、找声、混音、交付，一个 Skill 做完。Agent 听不见，所以每一步都靠测量，每份成品都带回执和试听页。**

[English](./README.md) · [返回集合首页](../../README.zh-CN.md)

![Sound Studio Skill](../../dist/imgs/covers/sound-studio.webp)

---

## 这是什么？

`sound-studio` 让 Agent 做出产品、视频和游戏真正要用的声音文件：按钮声和通知音、一整套 UI 或游戏音效、转场用的 whoosh、riser 和 impact、片头 stinger、能无缝循环的环境声、一小段配乐，或者一期混好并达到平台响度的播客。

它把通常要三四个工具才能完成的四件事放在一起：

- **造声。** 用 29 个配方和 12 件内置乐器离线合成。可选的 Surge XT 预设和 SFZ 采样库接进同一套命令。
- **找声。** 在 Pixabay、Freesound、Mixkit、Kenney 上搜免费音效，按听过的人留下的信号挑选，下载、测量，并记授权账本。
- **混音。** 用 JSON 描述一个混音（增益、声像、均衡、压缩、侧链闪避、自动化），由 ffmpeg 渲染。附带对齐和各频段的打架报告。
- **交付。** 按预设做母带（播客、流媒体、广播、有声书、游戏、UI、循环），然后把成品解码回来重新测量，写一份回执。

Agent 没有耳朵。这个 Skill 用它读得懂的证据代替听：响度随时间的变化、各频段电平、频谱图、命中点前后的起伏、一件乐器实际发出的音高。它同样清楚这些证据说明不了什么：测量能证明文件符合规格，不能证明它好听。所以每次交付都附一个让人来听的页面。

不做：住在视频里、跟着时间线走的声音（用 `motion-showreel`）、语音合成、生成整首歌、降噪和人声分离。

---

## 能拿到什么

**一份文件出一包音效。** `pack.json` 列出要哪些声音；每个都被合成、按同一个预设做母带、验收，并列在试听页上。

```json
{"title": "App UI sounds", "preset": "ui", "items": [
  {"name": "tap", "recipe": "click"},
  {"name": "toggle_on", "recipe": "toggle", "params": {"on": true}},
  {"name": "success", "recipe": "success"}
]}
```

**形状经过检查的转场。** 先蓄力，留一口气，再命中。`check --hit` 量出这三段并判定 PASS 或 FAIL：

```text
arc at 1.50 s: before -14.4 dB, breath -73.8 dB (dip 59.4), hit -4.5 dB (lift 9.9), loudest 50 ms at 1.51 s
PASS
```

**说得清来历的下载。** `get` 逐个测量，并写出 `licenses.json` 和 `CREDITS.md`：署名行已经写好可以直接贴，不能商用的授权会被标出来。

```text
fs_16064_Cork3-aif.mp3  [credit Traveler]
  48000 Hz/1ch  0.38s  peak 0.0 dBFS  TP 0.1 dBTP  onset 0.00s  tail 0.27s  floor -53 dB
```

**用描述做混音。** 人声压音乐只要六行 JSON。加 `--dry-run` 能看到它实际执行的 ffmpeg 命令。

**每份成品一张回执。** `master` 在编码之后重新测量；有损编码把峰值顶过上限时会自动重做。

```text
PASS  final.mp3
  mp3 44100 Hz 2ch  13.00 s
  ok   integrated loudness  -16.0  (target -16.0 LUFS +-1.0)
  ok   true peak            -4.0  (target <= -1.0 dBTP)
  not verified: How it sounds. These are meter readings and file facts; no one has listened to this file.
```

**公平的 A/B。** 更响的那个听起来总是更好，所以 `compare` 先把响度对齐，再生成一个离线页面：即时切换、盲听、循环。

---

## 用起来是什么样

> 给一个理财 App 做一套 UI 声音：点击、开关、成功、出错。要沉稳，不要俏皮。

Agent 写一份 `pack.json`，跑 `pack`，读测量结果，交给你 WAV 文件、回执和试听页。

> 我要一个 3 秒的 whoosh 接 logo 落版，命中在 1.5 秒。

一个很短的渲染脚本叠一层 riser 和一个 impact；`check --hit 1.5` 确认留白和抬升都到位；你拿到 WAV、脚本和那张图。

> 帮我找一个能商用的开瓶塞声。

跨几个来源搜索，带下载量和评分；一条引用了这些数字的推荐；然后是文件、它的测量结果，需要署名时附上署名行。

> 把这段旁白和这段音乐混在一起，做成能传 Apple Podcasts 的成品。

`inspect`，一份带闪避的 `mix.json`，`master --preset podcast`，以及一张显示 -16 LUFS 的回执。

也可以自己跑：

```bash
python3 scripts/sound.py doctor
python3 scripts/sound.py recipes
python3 scripts/sound.py make whoosh whoosh.wav --set seconds=0.8 --png whoosh.png
python3 scripts/sound.py pack assets/examples/ui-pack.json out/ui
python3 scripts/sound.py search "cork pop" --use foley
python3 scripts/sound.py get sfx/ fs:202230 --prep
python3 scripts/sound.py mix mix.json out/mix.wav --stems out/stems
python3 scripts/sound.py master out/mix.wav final.mp3 --preset podcast
python3 scripts/sound.py verify final.mp3 --preset podcast
python3 scripts/sound.py compare a.wav b.wav --out ab/
```

---

## 依赖

分三档。`doctor` 会报告这台机器在哪一档，以及上一档还缺什么。

| 档 | 需要 | 能用 |
|---|---|---|
| 0 | Python 3.9+ 和 ffmpeg | inspect、align、mix、master、verify、compare、audition、search、get、libs |
| 1 | 再加 numpy | recipes、make、note、pack、check、probe，以及用内置采样器播放 SFZ 乐器 |
| 2 | 再加 pedalboard、Surge XT、sfizz（可选） | 几千个合成器预设和采样乐器，命令不变 |

不需要任何 API key。`FREESOUND_API_KEY` 是可选的，只从环境变量读取。只有搜索、下载和取采样乐器时才联网，不收集任何数据。

---

## 现状和边界

- **没有人听过。** 这个 Skill 报告的全部是测量。它判断不了一个声音好不好听、合不合品牌、和画面搭不搭。试听页就是留给人来决定的。
- **还没有让 Agent 实跑的基准测试。** `evals/` 里有 24 道带检查项的题，脚本也有自己的测试，但这些题还没有被 Agent 从头到尾跑过并打分。
- **内置的声音是合成的。** 适合 UI、游戏、转场和电子类素材。真实乐器和真实世界的声音要靠采样库或找来的素材。
- **Pixabay 时通时不通。** 它在 Cloudflare 后面；被拒时命令会明说并以非零退出，另外三个来源不受影响。
- **Freesound 下载的是高质量 MP3 预览。** 原始文件需要登录账号。
- **内置 SFZ 采样器只支持一部分。** 键位和力度分层、调音、音量、声像、轮换采样和包络；不支持滤波器、LFO 和调制。依赖这些的乐器请用 sfizz。
- **Surge XT 适配器和版本绑定。** 在 Surge XT 1.3.4、sfizz 1.2.3、pedalboard 0.9.26 上验证过。
- **平台的目标值会变。** 标为「平台」的预设跟的是平台公布过的数字；正式投稿前请核对它当前的页面。有书面规格时以规格为准。
- **不在范围内：** 降噪、去混响、分轨分离、修音高、语音合成、歌曲生成。

---

## 文件结构

```text
sound-studio/
├── SKILL.md                 给 Agent 的指令
├── references/              配方、编排、乐器、找声、混音、交付、读结果、安装
├── scripts/sound.py         命令行入口
├── scripts/sound_kit.py     写渲染脚本时导入的工具包
├── scripts/studio/          合成、DSP、计量、采样器、插件适配、混音图、交付、画图
├── scripts/studio/sources/  四个素材源、缓存和授权账本
├── scripts/test/            单元测试（离线）和一个需要手动开启的联网检查
├── assets/                  交付预设、试听页模板、示例
└── evals/                   24 道测试题和它们的输入文件
```

## 致谢

- [ffmpeg](https://ffmpeg.org) 负责混音、编码和 EBU R128 测量。
- [Surge XT](https://surge-synthesizer.github.io)（GPL-3.0）和 [sfizz](https://sfz.tools/sfizz)（BSD-2-Clause）是可选的引擎，由用户自行安装。
- Versilian Studios 的 [VSCO 2 Community Edition](https://versilian-studios.com/vsco-community/) 和 [VCSL](https://versilian-studios.com/vcsl/)，都是 CC0，`libs` 从这两个采样库里取乐器。
- [Kenney](https://kenney.nl)、[Freesound](https://freesound.org)、[Pixabay](https://pixabay.com/sound-effects/) 和 [Mixkit](https://mixkit.co/free-sound-effects/) 托管这些声音；每条素材保留它自己的授权。
- 响度遵循 ITU-R BS.1770 和 EBU R 128。滤波器用的是 Robert Bristow-Johnson 的 Audio EQ Cookbook；拨弦是 Karplus-Strong 算法。
