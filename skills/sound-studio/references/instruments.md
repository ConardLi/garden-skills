# 乐器：内置、SFZ 采样、Surge XT 预设

三类音色用同一套接口：`sk.load(规格)` 得到乐器，`sk.render(乐器, 音符)` 得到声音。

| 规格写法 | 是什么 | 需要 |
|---|---|---|
| `builtin/<名字>` | 内置合成乐器 | numpy |
| `<查询或路径>.sfz` | SFZ 采样乐器 | numpy 加采样文件；装了 sfizz 就用它，否则用内置采样器 |
| `类别/预设名` | Surge XT 出厂预设 | pedalboard 加 Surge XT 插件 |

```
python3 $S find kick                  # 列出能加载的规格；--kind builtin|surge|sfz
python3 $S probe "Pads/Film" 57 69    # 用之前先验
python3 $S sfzmap "Mark Trees.sfz"    # 哪个键、哪个力度播哪个采样
python3 $S note "Harp.sfz" harp.wav --notes "C3 G3 C4" --length 1.2
```

不要假设用户机器上装了什么。`find` 的输出才是这台机器真有的音色，文档里出现的预设名只是例子。

## 取一件免费的采样乐器

```
python3 $S libs list                          # 可用的库：VSCO 2 CE、VCSL（都是 CC0）
python3 $S libs search vsco2ce harp
python3 $S libs fetch vsco2ce Harp.sfz        # 只下这件乐器用到的采样，几 MB 到几十 MB
```

下载到 `$SOUND_SAMPLE_DIR`（没设就是当前目录下的 `audio-assets/`）。一次超过 200 个文件或 500 MB 需要加 `--yes`。先用 `--dry-run` 看会下什么。

没有 sfizz 也能播：内置采样器支持键位和力度分层、移调、音量、声像、轮换采样、单次触发、起音和释音。SFZ 里的滤波器、LFO、调制它不支持；乐器依赖这些时装 sfizz，或用 `sk.load(spec, engine="sfizz")` 强制指定。

## probe：先验再用

有音高的音色，用之前逐个 `probe`。它渲染一个音，比较开头（0.03 到 0.28 秒）和结尾（最后 0.5 秒）的频谱峰，以 MIDI 音高报出来，并给出判断：

```
Pads/Film note 57: attack 0.31s  above -20dB until 3.80s  peaks early [57.0, 64.0, 69.0]  late [57.0, 64.0]
  ! chord: also sounds +7 semitones above A3: an interval or chord preset; voice chords with that in mind
```

健康的音色是：弹的那个音，加它的泛音（+12、+19、+24、+28），开头和结尾一致。

| 判断 | 含义 | 怎么办 |
|---|---|---|
| `octave` | 实际音高差了整八度 | 按提示移调补偿 |
| `transposed` | 最低的强峰不是弹的音 | 换音色，或确认它本来就是移调乐器 |
| `sub` | 弹的音在，下方还有一层（副振荡器） | 正常；安排低频时把这一层算进去 |
| `chord` | 一个键出了别的音（音程或和弦预设） | 只弹单音，或按它自带的音程来配和弦 |
| `inharmonic` | 泛音不在谐波列上（钟、音条、FM 音色） | 单音没问题，密集和弦会发浑 |
| `drift` | 开头和结尾音高不一样 | 不要用来弹和弦 |
| `silent` | 没有可辨的音高 | 检查音域（`sfzmap`）和预设 |

`attack` 长的音色（铺底）要提前进；`above -20dB until` 说明尾巴多长，决定音符之间会不会糊。铺底类音色 `--length` 给长一点，漂移才看得出来。

`probe` 也接受一个音频文件，用来看一段下载素材的音高。

## SFZ 的坑

- **无音高乐器把奏法映射到键上。** 例如 VCSL 的 Suspended Cymbal：一段键是弓拉，一段是渐强滚奏，一个键是带力度分层的敲击。一个「镲」音符可能出来的是滚奏。写音符前先看 `sfzmap`。
- **音域有限。** 超出 `sfzmap` 列出的键范围会无声，`render` 会报 `Silent render`。
- **只复制 `.sfz` 不会响。** 采样文件要和它保持相对目录关系。`sfzmap` 会标出缺失的文件，并以退出码 1 结束。
- **八度偏移。** 有的采样乐器实际音高和键位差一个八度（钟琴类常见高八度），`probe` 会报 `octave`。

## Surge XT 的坑

- **预设名在不同类别里重复。** 始终用 `类别/名字` 加载，`find` 打印的就是这种形式。
- **t=0 的音符。** Surge 在预设载入的瞬间会丢掉 t=0 的音符。`sk.render` 已经自动加 0.5 秒引导再裁掉；直接用底层接口时要自己偏移。
- **自带节奏的预设。** Sequences、Rhythms、Arps 类预设会自己跑内部的节奏。时间要锁到 BPM 时，自己写音符。
- **鼓预设跟随音高。** 弹不同的键音高不同，先 `probe`。
- **每次渲染略有不同。** 有些预设里有随机成分，重渲染会差 1 到 2 dB。需要完全可复现时用内置乐器。
- **版本。** 预设适配器针对 Surge XT 1.3.4、sfizz 1.2.3、pedalboard 0.9.26 验证过。其他版本先跑 `probe`；报「不支持的状态格式」时换回这些版本，不要忽略。

## 什么时候上第 2 档

先用内置乐器。只有这些情况值得让用户装插件：需要真实乐器的音色（竖琴、弦乐、打击乐）、需要内置 12 件覆盖不了的合成器质感、用户已经装了并想用自己的音色库。安装步骤见 `setup.md`。
