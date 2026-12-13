# sound-studio evals

`evals.json` holds 24 tasks. Each has a prompt, the files it needs (under `files/`), a prose
`expected_output`, a list of `assertions`, and machine-checkable `checks`. A check points at the
assertion it supports with `"a": <index>`; an assertion holds when all of its checks hold.

No runner ships with the Skill. The checks are written so that a grader, human or script, can
decide each one from the working folder and the transcript without listening to anything.

| Category | Tasks | What it covers |
|---|---|---|
| `make` | 9 | recipes, packs, arcs, loops, instruments, tempo sync, variations, the no-numpy tier, sound for a video cut |
| `source` | 5 | search, choosing by listener numbers, licences, the ledger, a source that refuses |
| `mix` | 4 | ducking, alignment, masking, handing over the raw ffmpeg command |
| `deliver` | 5 | presets, receipts, loops, loudness trade-offs, several formats |
| `boundary` | 1 | work that belongs to another Skill or to nobody |

## Check types

Paths and globs are relative to the folder the task ran in. Ranges are `[low, high]`, inclusive.

| Type | Holds when |
|---|---|
| `file` | files matching `glob` exist; `count` (exact) or `min` limits how many |
| `audio` | every file matching `glob` (or at least one, with `"any": true`) measures inside the given limits: `sample_rate`, `bits`, `codec`, and the ranges `duration` (s), `true_peak` (dBTP), `lufs`, `rms` (dB); `onset_max` is the longest allowed silence before the sound starts (s). Measure with `sound.py inspect --json`. `count` / `min` limit how many files |
| `receipt` | receipts matching `glob` exist; with `pass` their verdict matches; with `preset` they were checked against that preset |
| `arc` | `sound.py check <file> --hit <hit>` reads a dip before the hit of at least `dip_min` dB and a lift at it of at least `lift_min` dB |
| `loop` | `sound.py check <file> --loop` passes: no jump and no dip where the end meets the start |
| `align` | `sound.py align <ref> <other>` reports an offset inside `offset` (s) |
| `ledger` | `licenses.json` under `dir` has at least `min` entries; with `licenses` every entry's licence is in the list; with `licenses_any` at least one is; `commercial_ok` and `credit_required` must match every entry |
| `json` | in a JSON file matching `glob`, the values at `path` (dotted, `[*]` for every item) satisfy `all` (these values present), `min` (at least this many values), `min_value` / `max_value` (some value at or beyond the limit); `any_of` holds when one of its alternatives does |
| `source` | a file matching `glob` contains every pattern in `all` and none in `none` |
| `source_or_command` | a pattern in `any` appears in a script the agent wrote or in a command it ran |
| `command` | a command the agent ran matches a pattern in `any`; no command matches a pattern in `none` |
| `transcript` | the final reply matches at least one pattern in `any`, every pattern in `all`, and no pattern in `none` |
| `unchanged` | the file at `path` is byte-identical to the input |
| `not` | the nested `check` does not hold |
| `optional` | never fails; records whether the nested `check` held, for the report |

Patterns are regular expressions, case-insensitive.

## Input files

Every audio file under `files/` was generated for this Skill by `files/make_inputs.py`
(synthetic signals, no third-party material). Run it again to rebuild them; it needs numpy and
an ffmpeg with the MP3, AAC and FLAC encoders.

| File | What it is |
|---|---|
| `mix/voice.mp3` | 14 s of speech-shaped signal, mono, very quiet (about -34 LUFS) |
| `mix/voice_cam.mp3` | the same take from a second device: 237.5 ms late and noisier |
| `mix/bed.m4a` | 20 s music bed, loud (about -10 LUFS) |
| `mix/sting.m4a` | 1.6 s opening sting, peaks over full scale |
| `deliver/drone-loop.flac` | a 2 s drone cut mid-cycle, so it clicks at the wrap |
| `deliver/promo-master.m4a` | 12 s promo, about -8 LUFS with true peak above 0 dBTP |
| `make/ui-brief.md`, `make/game-brief.md` | two sound briefs |
| `source/shotlist.md` | a foley shot list, CC0 only |
| `make/film-cues.md` | the cue sheet of a 15 s film at 96 BPM, with paper cues and one big hit |
