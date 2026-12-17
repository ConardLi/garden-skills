# imagineart

通过 [ImagineArt API](https://platform.imagine.art/docs) 生成和编辑图片，
也可以制作会说话的头像视频。适用于支持 Skill 的各类 Agent。

一个 API Key 即可使用 ImagineArt 自有模型（`imagineart-2.0`、
`imagineart-2.0-edit`、`imagineart-1.5-pro`、`imagineart-frame-1.0`），
以及 GPT Image、Nano Banana、Kling、Seedance 等合作模型。

## 配置

在 https://platform.imagine.art 获取 Key 并设置环境变量：

```bash
export IMAGINE_API_KEY=your-key
```

## 使用

直接让 Agent 生成图片、编辑图片或制作头像视频即可。底层运行的是
`scripts/` 里零依赖的辅助脚本：

```bash
node scripts/imagineart.mjs models --type image
node scripts/imagineart.mjs image --prompt "雪地里的小熊猫，照片" --aspect-ratio 16:9 --out ./out
node scripts/imagineart.mjs frame --image-url https://example.com/face.jpg --audio-url https://example.com/voice.mp3 --out ./out
```

生成是异步的。脚本会提交任务、轮询状态，并在签名链接过期前下载结果。

模型参数和价格说明见 [`references/models.md`](./references/models.md)。
模型目录更新较快，以 `models` 命令的输出为准。
