# Sound Studio Skill

**Make, find, mix and deliver sound files. The agent cannot listen, so every step is measured, and every deliverable ships with a receipt and an audition page.**

[简体中文](./README.zh-CN.md) · [Back to the collection](../../README.md)

![Sound Studio Skill](../../dist/imgs/covers/sound-studio.webp)

---

## What is it?

`sound-studio` lets an agent produce the sound files a product, a video or a game actually needs: button and notification sounds, a whole UI or game sound pack, whooshes, risers and impacts for a transition, an intro stinger, a seamless ambience loop, a short music bed, a podcast mixed and brought to the platform's loudness.

It covers four jobs that usually need three or four separate tools:

- **Make.** Synthesize offline from 29 recipes and 12 built-in instruments. Optional Surge XT presets and SFZ sample libraries plug into the same commands.
- **Find.** Search Pixabay, Freesound, Mixkit and Kenney for free clips, pick by the signals listeners left behind, download, measure, and keep a licence ledger.
- **Mix.** Describe a mix in JSON (gain, pan, EQ, compression, sidechain ducking, automation); ffmpeg renders it. Alignment and a per-band masking report come with it.
- **Deliver.** Master to a preset (podcast, streaming, broadcast, audiobook, game, UI, loop), then re-measure the decoded file and write a receipt.

An agent has no ears. The skill replaces listening with evidence it can read: loudness over time, band levels, a spectrogram, the arc around a hit, the pitches an instrument really plays. It is equally clear about what that evidence cannot show: meters prove a file meets a spec, not that it sounds good. So every delivery includes a page where a person can listen.

Not for: sound that lives inside a video and follows its timeline (use `motion-showreel`), text to speech, generating full songs, noise removal or stem separation.

---

## What you get

**A sound pack from one file.** `pack.json` lists the sounds; each is synthesized, mastered to the same preset, verified, and listed on an audition page.

```json
{"title": "App UI sounds", "preset": "ui", "items": [
  {"name": "tap", "recipe": "click"},
  {"name": "toggle_on", "recipe": "toggle", "params": {"on": true}},
  {"name": "success", "recipe": "success"}
]}
```

**A transition whose shape is checked.** A riser, a breath, then the hit. `check --hit` measures the three parts and says PASS or FAIL:

```text
arc at 1.50 s: before -14.4 dB, breath -73.8 dB (dip 59.4), hit -4.5 dB (lift 9.9), loudest 50 ms at 1.51 s
PASS
```

**Downloads you can account for.** `get` measures each clip and writes `licenses.json` and `CREDITS.md`, with the credit lines ready to paste and non-commercial licences flagged.

```text
fs_16064_Cork3-aif.mp3  [credit Traveler]
  48000 Hz/1ch  0.38s  peak 0.0 dBFS  TP 0.1 dBTP  onset 0.00s  tail 0.27s  floor -53 dB
```

**A mix from a description.** Voice over music with ducking is six lines of JSON. The exact ffmpeg command is available with `--dry-run`.

**A receipt for every deliverable.** `master` re-measures the file after encoding; lossy codecs that overshoot the peak ceiling are redone automatically.

```text
PASS  final.mp3
  mp3 44100 Hz 2ch  13.00 s
  ok   integrated loudness  -16.0  (target -16.0 LUFS +-1.0)
  ok   true peak            -4.0  (target <= -1.0 dBTP)
  not verified: How it sounds. These are meter readings and file facts; no one has listened to this file.
```

**A fair A/B.** Louder always sounds better, so `compare` matches loudness first and builds an offline page with instant switching, blind mode and loop.

---

## What using it looks like

> Make me a set of UI sounds for a finance app: tap, toggle, success, error. Calm, not playful.

The agent writes a `pack.json`, runs `pack`, reads the measurements, and hands over the WAVs, the receipts and an audition page.

> I need a 3 second whoosh into a logo hit, hit at 1.5 s.

A short render script layers a riser and an impact; `check --hit 1.5` confirms the breath and the lift; you get the WAV, the script and the picture.

> Find me a cork pop I can use commercially.

A search across the sources with download counts and ratings, a recommendation with the numbers quoted, then the file, its measurement and the credit line if one is needed.

> Mix this voice-over with this music and make it ready for Apple Podcasts.

`inspect`, a `mix.json` with ducking, `master --preset podcast`, and a receipt showing -16 LUFS.

You can also run it yourself:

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

## Dependencies

Three tiers. `doctor` reports which one a machine is on and what the next one needs.

| Tier | Needs | Unlocks |
|---|---|---|
| 0 | Python 3.9+ and ffmpeg | inspect, align, mix, master, verify, compare, audition, search, get, libs |
| 1 | + numpy | recipes, make, note, pack, check, probe, SFZ instruments through the built-in sampler |
| 2 | + pedalboard, Surge XT, sfizz (optional) | thousands of synth presets and sampled instruments through the same commands |

No API key is required. `FREESOUND_API_KEY` is optional and read only from the environment. The skill goes online only for searches, downloads and fetching a sample instrument, and collects nothing.

---

## Status and limits

- **Nobody has listened.** Everything the skill reports is a measurement. It cannot tell whether a sound is pleasant, fits a brand, or sits well with picture. The audition page exists so a person can decide.
- **No agent-run benchmark yet.** `evals/` holds 24 tasks with checks, and the scripts have their own tests, but the tasks have not been run end to end by agents and scored.
- **Built-in sounds are synthesized.** They suit UI, game, transition and electronic material. Real instruments and real-world sounds need sample libraries or sourced clips.
- **Pixabay comes and goes.** It sits behind Cloudflare; when it refuses, the command says so and exits non-zero, and the other three sources still work.
- **Freesound downloads are the high-quality MP3 previews.** Original files need a logged-in account.
- **The built-in SFZ sampler is a subset.** Key and velocity layers, tuning, volume, pan, round robin and envelopes; no filters, LFOs or modulation. Use sfizz for instruments that rely on those.
- **The Surge XT adapter is version-specific.** Verified with Surge XT 1.3.4, sfizz 1.2.3 and pedalboard 0.9.26.
- **Platform targets change.** Presets marked "platform" follow what the platform published; check the current page before a real submission. A written spec always wins.
- **Out of scope:** noise reduction, de-reverb, stem separation, pitch correction, text to speech, song generation.

---

## Layout

```text
sound-studio/
├── SKILL.md                 instructions for the agent
├── references/              recipes, synthesis, instruments, sourcing, mixing, delivery, listening, setup
├── scripts/sound.py         the command line
├── scripts/sound_kit.py     the importable kit for render scripts
├── scripts/studio/          synthesis, DSP, metering, sampler, plugin adapter, mix graph, delivery, pictures
├── scripts/studio/sources/  the four sound sources, cache and licence ledger
├── scripts/test/            unit tests (offline) and an opt-in live check
├── assets/                  delivery presets, audition page, examples
└── evals/                   24 tasks and their input files
```

## Credits

- [ffmpeg](https://ffmpeg.org) does the mixing, encoding and the EBU R128 measurements.
- [Surge XT](https://surge-synthesizer.github.io) (GPL-3.0) and [sfizz](https://sfz.tools/sfizz) (BSD-2-Clause) are optional engines, installed by the user.
- [VSCO 2 Community Edition](https://versilian-studios.com/vsco-community/) and [VCSL](https://versilian-studios.com/vcsl/) by Versilian Studios, both CC0, are the sample libraries `libs` can fetch from.
- [Kenney](https://kenney.nl), [Freesound](https://freesound.org), [Pixabay](https://pixabay.com/sound-effects/) and [Mixkit](https://mixkit.co/free-sound-effects/) host the sounds; each clip keeps its own licence.
- Loudness follows ITU-R BS.1770 and EBU R 128. Filters use Robert Bristow-Johnson's Audio EQ Cookbook; the plucked string is Karplus-Strong.
