# imagineart

Generate and edit images and make talking-avatar videos with the
[ImagineArt API](https://platform.imagine.art/docs), from any agent that
supports skills.

One API key covers ImagineArt's own models (`imagineart-2.0`,
`imagineart-2.0-edit`, `imagineart-1.5-pro`, `imagineart-frame-1.0`) plus
partner models like GPT Image, Nano Banana, Kling and Seedance.

## Setup

Get a key at https://platform.imagine.art and set it:

```bash
export IMAGINE_API_KEY=your-key
```

## Use

Ask your agent for an image, an edit, or a talking avatar. Under the hood it
runs the zero-dependency helper in `scripts/`:

```bash
node scripts/imagineart.mjs models --type image
node scripts/imagineart.mjs image --prompt "a red panda in snow, photo" --aspect-ratio 16:9 --out ./out
node scripts/imagineart.mjs frame --image-url https://example.com/face.jpg --audio-url https://example.com/voice.mp3 --out ./out
```

Generation is async. The helper submits, polls, and downloads the result
before the signed URL expires.

Model inputs and pricing notes live in
[`references/models.md`](./references/models.md). The catalog changes often,
so the `models` command is the source of truth.
