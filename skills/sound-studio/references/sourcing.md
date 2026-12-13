# 找声：搜索、下载、授权

真实世界的声音（开门、倒水、人群、雨）去找现成的，比合成更像。四个免费来源，都不需要账号或 API key。

## 来源

| 来源 | 特点 | 信号 | 授权 | 下载格式 |
|---|---|---|---|---|
| Pixabay | 目录很大 | ♥ 点赞、↓ 下载 | Pixabay 授权，不用署名 | MP3 |
| Freesound | 真实录音、拟音 | ↓ 下载、★ 评分（票数）、上传者描述 | 每条不同：CC0、BY、BY-NC | MP3 预览（高质量） |
| Mixkit | 精选的少量音效 | 只有名字 | Mixkit 授权，不用署名 | WAV |
| Kenney | UI 和游戏音效包 | 只有文件名 | CC0 | OGG |

顺序：一般音效先 Pixabay 再 Freesound；拟音和环境声先 Freesound；UI 声音先 Kenney。`search --use` 会按这个顺序问：

```
python3 $S search "<英文查询>" [--use ui|sfx|foley|ambience] [--license cc0|by|any] [-n 8] [--urls] [--json]
```

某个源失败时其余照常返回，失败的源写在标准错误里。也可以单独问一个源：

```
python3 $S pixabay "<查询>" [-n 8] [--pages 3]
python3 $S freesound "<查询>" [--license cc0|by|any] [--sort relevance|downloads|rating|short] [--pages 3]
python3 $S mixkit <一个英文单词>
python3 $S kenney                 # 列出所有音频包
python3 $S kenney <包名>          # 列出包里的文件
```

输出是制表符分隔的一行一条：键、标题、时长、信号、授权、描述。加 `--urls` 附上预览链接，给用户自己听。

## 查询怎么写

- 用英文，写声源和动作：`cork pop`、`door creak wooden`、`rain window`。
- Freesound 要求每个词都匹配，所以去掉虚词。`rain on window` 几乎搜不到，`rain window` 有几百条。脚本在结果不够时会自动去掉虚词重搜，并在标准错误里说明。
- Mixkit 的页面是标签，不是全文搜索，用一个词：`click`、`whoosh`、`rain`。
- 结果为空就放宽：去掉形容词，换近义词（`thud` 换 `impact`、`hit`）。

## 读信号

你听不见这些文件，所以依赖听过的人留下的东西。

- **数量比平均分可靠。** ★4.4(380) 强过 ★4.9(6)。优先选点赞或下载最多又符合用途的，向用户提案时把数字写出来。
- **Freesound 的描述最接近「听」。** 「内置麦克风」「用嘴模拟的」说明是低保真；写了录音机型号（Zoom、Sound Devices）和明确声源（「红酒瓶的软木塞」）说明可预期。描述里的声源和需求对不上的，再热门也不要。
- **热门不等于合适。** 一个 ♥3k 的 thud 可能是 3 秒的电影低频轰鸣。看时长；下载后看 `get` 打印的测量。
- **只有名字的来源信号弱。** Mixkit 和 Kenney 给两三个候选，加 `--urls` 让用户挑。
- **UI 声音要成套。** 专门做的 UI 点击强过评分高的真实开关声；从同一个 Kenney 包里取一组，听起来才是一家的。`kenney <包名>` 会把 `click_001` 到 `click_005` 折叠成 `click_{001..005}` 显示。

## 下载

```
python3 $S get <目录> <键>... [--prep] [--no-measure] [--json]
```

键的形式：`px:<编号>`、`fs:<编号>`、`mk:<编号>`、`kn:<包名>/<文件路径>`。`px:` 和 `fs:` 的键要先搜索过（下载地址来自搜索结果）。

- 所有键放在一次 `get` 里：并行下载，而 Freesound 每个连接限速约 80 KB/s。
- 每个文件下载后都会测量，并打印一行：采样率、声道、时长、峰值、响度、起音前的空白（onset）、峰值后的尾巴（tail）、底噪。
- `--prep` 另存一份 `<名字>.prep.wav`：裁掉首尾静音、加很短的淡出、转成 48 kHz WAV。原文件保留。直接进混音或 `pack` 的素材用 prep 版本。
- 一个键失败不影响其他键，失败的会标 `FAIL`，命令退出码为 1。

拿到测量后要看的：`onset` 大于 0.02 秒的 UI 声音会有延迟感（用 prep 版本）；`tail` 比预期长得多说明它带混响或有后续内容；峰值是 0 dBFS 的文件可能已经削波。

## 授权账本

每次 `get` 在目标目录里维护两个文件：

- `licenses.json`：每个文件的来源、作者、授权、页面地址、是否必须署名、能否商用、下载时间和测量结果。多次 `get` 到同一目录会合并。
- `CREDITS.md`：由上面的文件生成，分「必须署名」和「不用署名」两段，必须署名的条目已经写成可以直接贴的署名行。

| 授权 | 署名 | 商用 |
|---|---|---|
| CC0（Freesound 部分、Kenney 全部） | 不需要 | 可以 |
| Pixabay 授权 | 不需要 | 可以；不能把文件原样当素材库转售 |
| Mixkit 授权 | 不需要 | 可以；不能原样转售或重新分发 |
| CC BY | 必须 | 可以 |
| CC BY-NC | 必须 | 不可以 |
| Sampling+ | 必须 | 受限，避免使用 |

商用项目搜索时就加 `--license cc0` 或 `--license by`。交付时把 `CREDITS.md` 一起给用户，并指出必须署名和不能商用的条目。授权以来源页面为准；账本记录的是下载当时页面上写的内容，不是法律意见。

## 连不上时

- 先诊断这台机器的网络：代理环境变量（`HTTPS_PROXY`）、DNS、VPN。配好再重试。`doctor --net` 会逐个源测试。
- **Pixabay** 在 Cloudflare 后面，普通请求会被拒。脚本首次使用时在缓存目录里建一个带 `curl_cffi` 的私有虚拟环境（一次性，约半分钟）。它时通时不通：被拒时命令报 `HTTP 403` 并以非零退出，这不是「没有结果」。只有一部分声音页被拒时，脚本会逐个再问一次；仍打不开的不列出，并在标准错误里说明少了几条，这时重搜一次通常就全了。退路是用宿主的网页读取工具打开 `https://pixabay.com/sound-effects/search/<查询>/` 看标题，或改用 Freesound、Mixkit。
- **Freesound** 默认解析公开搜索页。设了环境变量 `FREESOUND_API_KEY` 会改用官方 APIv2（更稳定）。key 只从环境变量读，不会写进任何文件、日志或输出。
- **Kenney** 整包下载一次后缓存。包页面改版导致找不到下载链接时会明确报错。

缓存位置：`~/.cache/sound-studio/`（用 `SOUND_STUDIO_CACHE` 改）。里面是搜索索引、Kenney 的包和 Pixabay 用的虚拟环境，可以随时删除。
