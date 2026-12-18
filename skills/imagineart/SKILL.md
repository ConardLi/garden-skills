---
name: imagineart
description: Generate and edit images and make talking-avatar videos with the ImagineArt API. Use when the user asks to create an image, edit a photo, enhance an image, or animate a portrait with audio, and an ImagineArt API key is available or the user names ImagineArt.
---

# ImagineArt

One API key covers ImagineArt's own models plus partner models (GPT Image,
Nano Banana, Seedream, Kling, Seedance and more). Generation is async:
submit, then poll until it finishes. The helper script does both.

## Setup

- `IMAGINE_API_KEY` must be set. Keys come from https://platform.imagine.art
- No key and no way to get one? Write the prompt for the user instead and say
  plainly that nothing was generated. Never claim an image exists when it does not.

## Commands

Run from the skill folder. Node 18 or newer, no dependencies.

```bash
# See what models exist right now (public, no key needed)
node scripts/imagineart.mjs models --type image
node scripts/imagineart.mjs models --type video

# Text to image, default model imagineart-2.0
node scripts/imagineart.mjs image --prompt "a red panda in snow, photo" --aspect-ratio 16:9 --out ./out

# Edit an existing image
node scripts/imagineart.mjs image --prompt "make it sunset" --model imagineart-2.0-edit --image-url https://example.com/photo.jpg --out ./out

# Upscale an image (scale 2, 4, 8 or 16; bigger scales cost more)
node scripts/imagineart.mjs enhance --image-url https://example.com/photo.jpg --scale 4 --out ./out

# Talking avatar: portrait image + audio file, both as public URLs
node scripts/imagineart.mjs frame --image-url https://example.com/face.jpg --audio-url https://example.com/voice.mp3 --out ./out
```

Output URLs are signed and temporary. Always pass `--out` when the user wants
the file kept, so the result is downloaded before the link expires.

## Picking a model

Defaults are the current ImagineArt flagships. Check `models` before naming a
partner model, the catalog changes often. See `references/models.md` for the
own-model list, inputs and pricing notes.

- Plain image: `imagineart-2.0`
- Image edit: `imagineart-2.0-edit` (needs `--image-url`)
- Styled image: `imagineart-1.5-pro` or `imagineart-1.5` with `--style`
- Talking avatar: `frame` command (`imagineart-frame-1.0`). It is not
  text-to-video. It needs a portrait and an audio URL.

Send only fields the model accepts. The API rejects unknown fields, so do not
add resolution or seed options unless the catalog lists them for that model.

## Prompts

Say the subject, setting, light and style in plain words. One clear sentence
beats a pile of tags. For edits, describe only what should change and what
must stay the same.

## Errors

- `401`: the key is missing or wrong. Ask the user to check `IMAGINE_API_KEY`.
- `400` with a field name: that model does not accept that field. Drop it.
- Generation `failed`: report the API message as-is. Do not retry silently
  more than once, each submit can cost credits.
