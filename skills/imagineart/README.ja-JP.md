# imagineart

[ImagineArt API](https://platform.imagine.art/docs) で画像の生成と編集、
そして話すアバター動画の作成ができます。Skill 対応エージェントで使えます。

API キーひとつで、ImagineArt の自社モデル（`imagineart-2.0`、
`imagineart-2.0-edit`、`imagineart-1.5-pro`、`imagineart-frame-1.0`）と、
GPT Image、Nano Banana、Kling、Seedance などのパートナーモデルが使えます。

## セットアップ

https://platform.imagine.art でキーを取得し、環境変数に設定します。

```bash
export IMAGINE_API_KEY=your-key
```

## 使い方

エージェントに画像生成、画像編集、アバター動画を頼むだけです。内部では
`scripts/` の依存ゼロのヘルパーが動きます。

```bash
node scripts/imagineart.mjs models --type image
node scripts/imagineart.mjs image --prompt "雪の中のレッサーパンダ、写真" --aspect-ratio 16:9 --out ./out
node scripts/imagineart.mjs frame --image-url https://example.com/face.jpg --audio-url https://example.com/voice.mp3 --out ./out
```

生成は非同期です。ヘルパーが送信、ポーリング、署名付き URL の期限切れ前の
ダウンロードまで行います。

モデルの入力と料金は [`references/models.md`](./references/models.md) を
参照してください。カタログはよく変わるので、`models` コマンドが正です。
