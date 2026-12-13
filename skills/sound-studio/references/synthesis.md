# 编排脚本

一个声音由几层组成、或者要跟节拍对齐时，写一个 Python 脚本，用 `sound_kit`。需要 numpy（第 1 档）。

```python
import sys; sys.path.insert(0, "<skill>/scripts")
import sound_kit as sk
```

所有声音都是 `(2, n)` 的 float32 数组，采样率 `sk.SR`（48000）。

## 最简单的方式：时间线

```python
HIT = 1.5
mix = sk.timeline(HIT + 2.0)                       # 一段空白
sk.place(mix, sk.riser(HIT - 0.15), 0, -10)        # place(目标, 声音, 起点秒, 增益 dB)
sk.place(mix, sk.impact(), HIT, -3)
sk.write("impact.wav", sk.master(sk.fade(mix, fade_out=0.6)))
sk.check("impact.wav", hit=HIT, dip_db=4, lift_db=6, png="impact.png")
```

- 配方和 `render()` 的输出都是峰值归一的，层与层的平衡只由 `place` 的增益决定。
- `place` 的起点可以是负数（声音的开头被切掉）。
- `sk.fade(x, fade_in, fade_out)`、`sk.reverse(x)`、`sk.trim(x)` 处理单个声音。

## 乐器和音符

```python
keys = sk.load("builtin/keys")
notes = [(m, 0.0, 1.5, 96) for m in sk.chord("A3", "min7")]     # (MIDI 音高, 起点秒, 时长秒, 力度 1-127)
stem = sk.render(keys, notes, tail=2.0)
```

`sk.find("", "builtin")` 列出内置乐器：`sub` `bass` `pad` `pluck` `keys` `bell` `marimba` `vibes` `glock` `kalimba` `lead` 和 `drumkit`。

`builtin/drumkit` 的键位：35 软底鼓、36 底鼓、37 边击、38 军鼓、39 拍手、40 紧军鼓、41 低嗵、42 闭镲、45 中嗵、46 开镲、48 高嗵、49 镲片。

`render(..., normalize=False)` 保留乐器自己的电平（需要力度差别跨多次渲染保持一致时用）。

乐理工具：

- `sk.midi("C#4")` → 61，`sk.hz("A4")` → 440.0。
- `sk.chord("A3", "min7")` → `[57, 60, 64, 67]`，第三个参数是转位。和弦类型：`maj` `min` `dim` `aug` `sus2` `sus4` `5` `6` `m6` `7` `maj7` `min7` `m7b5` `dim7` `9` `maj9` `m9` `add9` `madd9` `maj7#11` `quartal` `quartal4` `cluster`。
- `s = sk.scale("D4", "dorian")`；`s(0)` 是 D4，`s(7)` 是 D5，`s(-1)` 是 C4。音阶：`major` `minor` `dorian` `phrygian` `lydian` `mixolydian` `locrian` `harmonic` `melodic` `penta` `minpenta` `blues` `wholetone` `hijaz` `hirajoshi` `insen`。
- `sk.steps("x..x..x.", step=0.25)` → 命中所在的拍位列表（`step` 是每个字符占几拍）。

## Session：总线、混响、闪避

各声部需要不同处理时用 `Session`：

```python
S = sk.Session(8.0, bpm=120)                 # 时长秒；有 bpm 才能用 beat / bar
S.space(seconds=1.6, damp=0.5)               # 所有混响发送共用的一个房间

drums = S.bus("drums")                                              # 干
bass = S.bus("bass", gain_db=-4, duck_db=5)                         # 底鼓响时让 5 dB
music = S.bus("music", gain_db=-7, reverb=0.3, highpass=160, duck_db=3, width=1.2)

kit = sk.load("builtin/drumkit")
for beat in sk.steps("x...x...x...x...", step=0.25):
    drums.add(sk.render(kit, [(36, 0, 0.2, 120)], tail=0.3), S.beat(beat))
    S.duck(S.beat(beat))                                            # 登记一个闪避触发点
for beat in sk.steps("..x...x...x...x.", step=0.25):
    drums.add(sk.hat(), S.beat(beat), -8, pan=0.2)

music.add(sk.pad(sk.chord("A3", "min7"), dur=S.bar(2)), 0)
S.cue("hit", S.bar(1))                                              # 给一个时刻起名

mix = S.render(stems="scratch/stems")        # 未做母带的总和；stems 给目录则每条总线各写一个 WAV
sk.write("loop.wav", sk.master(mix, lufs=-16))
S.write_cues("loop.cues.json")
```

总线选项：`gain_db` `pan` `reverb`（发送量 0 到 1）`delay`（发送量）`delay_time`（秒，默认附点八分）`duck_db` `duck_release` `highpass` `lowpass` `drive` `width`（0 单声道，1 不变，大于 1 更宽）。

用法上的规矩：鼓保持干或少量混响，混响和延迟留给音乐；低频（底鼓、贝斯）不进混响；所有发送用同一个房间，声音才像在一个地方。

## 效果

对数组直接用：`sk.lowpass(x, f)` `sk.highpass(x, f)` `sk.bandpass(x, f, q)` `sk.filt(x, kind, f, q, gain_db)` `sk.reverb(x, seconds, damp, wet)` `sk.delay(x, time, feedback, wet)` `sk.drive(x, amount)` `sk.crush(x, bits, rate)` `sk.pan(x, p)` `sk.width(x, w)` `sk.resample(x, ratio)`（变速变调）`sk.crossfade_loop(x, 0.5)`（做无缝循环）。

自己造声源：`sk.osc(频率或频率数组, 样本数, wave)`（`sine` `triangle` `saw` `square`，频率可以是逐样本的数组，用来做滑音）、`sk.noise(秒, seed, color)`（`white` `pink` `brown`）。

## 收尾

- `sk.master(mix)`：把最响的瞬态推进限幅器 2 dB，峰值停在 -1 dBTP。适合音效和 stinger。
- `sk.master(mix, lufs=-16)`：增益到指定响度，只在超过上限的地方限幅。适合 3 秒以上的铺底和配乐。太短量不出响度时会报错，改用默认方式。
- `sk.master(mix, peak_db=-3)` 改上限；`true_peak=False` 改回只看采样峰值。
- 文件级的交付（转格式、转采样率、按平台规格）交给 `sound.py master`，它会在编码后重新测量。

## 设计动态

你听不见，所以动态要按计划做，再用 `check` 验证：

1. 先定同步点（命中时刻）和时长，有节拍的按拍子算时间。
2. 命中之前压低几 dB，向命中渐强。
3. 命中前留一个短空隙，大约一个八分音符（120 BPM 时 0.25 秒）。让 riser 在命中前 0.1 到 0.2 秒结束即可。
4. 命中是全曲最响的一刻。不要在总和上狠压限幅器，它压平的正是这一下。
5. 命中后要有尾巴，结尾淡出。

`sk.check(path, hit=HIT, dip_db=4, lift_db=6)` 量出命中前、空隙、命中三段的响度：空隙要比前面低 `dip_db` 以上，命中要比前面高 `lift_db` 以上，否则 FAIL。

## 交付这类脚本的成品

48 kHz 24 位 WAV，加上生成脚本（方便重渲染和微调），并告诉用户同步点在哪。分轨和探测文件放临时目录。
