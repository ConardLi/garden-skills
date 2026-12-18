# ImagineArt models

Checked against the live catalog (`GET https://api.imagine.art/v1/models`)
and cost endpoint (`GET https://api.imagine.art/v1/cost`) on 2026-12-17.
The catalog moves fast, so run `node scripts/imagineart.mjs models` for the
current list instead of trusting this file.

## ImagineArt's own models

| Model | Type | Inputs | Cost |
|---|---|---|---|
| `imagineart-2.0` | image | `prompt`, optional `aspect_ratio` (10 ratios) | 15 credits, about $0.045 per image |
| `imagineart-2.0-edit` | image | `prompt`, `image_urls`, optional `aspect_ratio` | 25 credits, about $0.075 per image |
| `imagineart-1.5-pro` | image | `prompt`, optional `aspect_ratio`, `style` (20 styles) | 18 credits, about $0.054 per image |
| `imagineart-1.5` | image | `prompt`, optional `aspect_ratio`, `style` (20 styles) | 10 credits, about $0.03 per image |
| `imagineart-image-enhance` | image | `image_url`, optional `scale` 2/4/8/16 | from 10 credits |
| `imagineart-frame-1.0` | video | `image_url`, `audio_url`, `resolution` 480p/720p, optional `prompt` | about $0.035 per second |
| `imagineart-video-upscale` | video | `video_url` | depends on the input video |
| `z-image-turbo` | image | `prompt`, optional `aspect_ratio` | 5 credits, about $0.015 per image |

Credit pricing is roughly $0.003 per credit. Trust the live `/cost` endpoint
over marketing pages when they disagree.

## Partner models on the same key

The same key also reaches partner models such as GPT Image, Nano Banana,
Seedream, Grok Imagine, Kling, Seedance and MiniMax. Their ids and inputs
change often. List them with the `models` command and send only the fields
each model declares. The API rejects unknown fields.

## API shape

- Base: `https://api.imagine.art/v1`, header `Authorization: Bearer $IMAGINE_API_KEY`
- Submit: `POST /image/generate` or `POST /video/generate`, returns 202 with a generation id
- Poll: `GET /generations/{id}/status` until `completed` or `failed`
- Output URLs are signed and temporary, download them promptly
- Docs: https://platform.imagine.art/docs
