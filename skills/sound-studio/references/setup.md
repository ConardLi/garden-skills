# 安装

分三档，按需要装。先跑 `doctor` 看现状：

```
python3 <skill>/scripts/sound.py doctor
```

它列出每一项是否就绪、缺的那项怎么装，并说明当前在第几档。`--net` 顺便测试各素材源能否连通，`--json` 给机器读。

不要替用户安装系统级软件。把 `doctor` 打印的命令告诉用户，由他们决定。Python 包装进虚拟环境，不要装到系统 Python 里。

## 第 0 档：Python 和 ffmpeg

- Python 3.9 或更新。
- ffmpeg 和 ffprobe 在 PATH 上。

| 系统 | 命令 |
|---|---|
| macOS | `brew install ffmpeg` |
| Debian、Ubuntu | `sudo apt install ffmpeg` |
| Windows | `winget install ffmpeg` |

ffmpeg 不在 PATH 上时，用环境变量 `SOUND_FFMPEG` 和 `SOUND_FFPROBE` 指向可执行文件。

到这里可以用：`inspect` `align` `mix` `master` `verify` `compare` `audition` `search` `get` `libs`。

## 第 1 档：numpy

```sh
python3 -m venv .venv
source .venv/bin/activate          # Windows PowerShell：.venv\Scripts\Activate.ps1
python -m pip install numpy
```

之后用这个虚拟环境的 `python` 跑所有命令和脚本。到这里可以用全部合成功能（配方、内置乐器、`pack`）、内置 SFZ 采样器、`check`、`probe`。

不需要 scipy、soundfile、matplotlib：滤波、读写 WAV、响度计量、画图都是自带的实现。

## 第 2 档：插件（可选）

只在任务需要 Surge XT 预设或想用 sfizz 播放 SFZ 时安装。第 0、1 档的任何功能都不依赖这一档。

1. Python 3.10 或更新（pedalboard 的要求；系统自带的 3.9 不行，用 3.11 或 3.12 建虚拟环境）。
2. `python -m pip install numpy "pedalboard==0.9.26"`
3. 按用途从官方渠道下载：

| 要什么 | 官方来源 | 装什么 |
|---|---|---|
| 合成器预设、电子鼓 | https://surge-synthesizer.github.io/downloads/ | 对应系统和处理器架构的 **VST3** 插件，以及出厂预设数据。适配器针对 1.3.4 |
| 用 sfizz 播放 SFZ | https://sfz.tools/sfizz/downloads | **VST3** 插件。适配器针对 1.2.3 |
| 管弦乐采样 | `sound.py libs fetch vsco2ce <乐器>` | 只下载一件乐器用到的采样 |
| 键盘、世界乐器、打击乐采样 | `sound.py libs fetch vcsl <乐器>` | 同上 |

`libs list` 给出每个库的授权、大小和来源。VSCO 2 CE 和 VCSL 都是 CC0。本仓库不镜像插件和采样文件。

只装了独立版、AU 或 CLAP 不行，适配器要的是 VST3。Python 和插件的处理器架构要一致。

## 路径

插件和数据会在各系统的常见位置自动查找。找不到，或者装在别处，就在启动 Python **之前**设环境变量：

```sh
export SOUND_SURGE_PLUGIN="<你的路径>/Surge XT.vst3"
export SOUND_SURGE_DATA="<你的路径>/Surge XT 出厂数据目录"
export SOUND_SFIZZ_PLUGIN="<你的路径>/sfizz.vst3"
export SOUND_SAMPLE_DIR="<你的路径>/audio-assets"
```

PowerShell 的写法是 `$env:SOUND_SAMPLE_DIR = "<你的路径>"`。

| 变量 | 指向 | 默认 |
|---|---|---|
| `SOUND_SURGE_PLUGIN` | 具体的 `.vst3` 文件或插件包目录，不是它的上级目录 | 系统的 VST3 目录 |
| `SOUND_SFIZZ_PLUGIN` | 同上 | 系统的 VST3 目录 |
| `SOUND_SURGE_DATA` | 含 `.fxp` 出厂预设的目录或其上层，递归搜索 | 系统的 Surge XT 数据目录 |
| `SOUND_SAMPLE_DIR` | 采样库所在目录，递归搜索其中的 `.sfz` | 当前目录下的 `audio-assets/` |
| `SOUND_FFMPEG` `SOUND_FFPROBE` | ffmpeg、ffprobe 可执行文件 | PATH |
| `SOUND_STUDIO_CACHE` | 缓存目录（搜索索引、Kenney 包、Pixabay 用的虚拟环境） | `~/.cache/sound-studio` |
| `FREESOUND_API_KEY` | 可选。设了之后 Freesound 走官方 API | 不设，解析公开搜索页 |
| `GITHUB_TOKEN` | 可选。`libs` 访问 GitHub 时提高限额 | 不设 |

两个密钥类变量只从环境读取，不会被写进任何文件、回执、日志或命令输出。不要把它们写进脚本或提交到仓库。

## 检查

```sh
python sound.py doctor
python sound.py find kick --kind surge
python sound.py find harp --kind sfz
python sound.py probe "<find 打印的规格>" 60
```

从 `find` 的真实输出里选音色，`probe` 成功才算这个引擎可用。安装和下载需要网络；装好之后的合成、混音、母带都离线运行，不需要声卡，也不会弹出插件界面。

## 联网的部分

只有三处会访问网络，都是用户明确要求时才发生：

- `search`、`get` 和各源命令：访问 Pixabay、Freesound、Mixkit、Kenney。
- `libs search`、`libs fetch`：访问 GitHub 上的采样库仓库。
- Pixabay 首次使用：在缓存目录里建一个虚拟环境并安装 `curl_cffi`。

没有遥测，不上传任何文件。
