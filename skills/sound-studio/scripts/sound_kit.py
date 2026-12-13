"""sound_kit: the importable half of sound-studio (needs numpy).

    import sys; sys.path.insert(0, "<skill>/scripts")
    import sound_kit as sk

    HIT = 1.5
    mix = sk.timeline(HIT + 2.0)
    sk.place(mix, sk.riser(HIT - 0.15), 0, -10)                 # ends just before the hit: a breath
    sk.place(mix, sk.impact(), HIT, -3)
    sk.write("impact.wav", sk.master(sk.fade(mix, fade_out=0.6)))
    sk.check("impact.wav", hit=HIT, dip_db=4, png="impact.png")

A sound spec is one of:
    "builtin/<name>"      a built-in instrument (no plugin, no samples): see `sound.py find --kind builtin`
    "Category/Name"       a Surge XT factory preset                     (needs pedalboard + Surge XT)
    "<query or path>.sfz" an SFZ instrument; played by sfizz when it is installed, otherwise by the
                          built-in sampler (force one with engine="sfizz" | "sampler")
"""
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import numpy as np  # noqa: E402

from studio import SR, analyze, dsp, meter, sampler, score, synth, vst  # noqa: E402
from studio import wav as _wav  # noqa: E402
from studio.dsp import (db, to_db, trim, reverse, stereo, mono, normalize, pan, width, drive, crush,  # noqa: E402,F401
                        lowpass, highpass, bandpass, filt, reverb, delay, limiter, declick, resample,
                        crossfade_loop, duck_env, true_peak_db, peak)
from studio.meter import kweighted_db, lufs  # noqa: E402,F401
from studio.score import Session, timeline, place  # noqa: E402,F401
from studio.synth import (midi, hz, chord, scale, steps, osc, noise,  # noqa: E402,F401
                          noise_sweep, sub_drop, whoosh, swipe, riser, downlifter, reverse_cymbal,
                          thud, impact, boom, explosion, braam, crash,
                          click, tick, pop, blip, tone, toggle, notification, success, error, glitch, shimmer,
                          zap, jump, pickup, powerup, ambience,
                          kick, snare, clap, hat, tom, rim, sub, bass, pad, pluck, keys, bell, mallet, lead)

LEAD = vst.LEAD


# ---------------------------------------------------------------- sounds
def find(query="", kind="all"):
    """Specs that `load()` accepts. kind: all, builtin, surge or sfz."""
    out = []
    q = query.casefold()
    if kind in ("all", "builtin"):
        out += ["builtin/" + n for n in synth.builtin_names() if q in ("builtin/" + n).casefold()]
    if kind in ("all", "surge", "sfz"):
        out += [spec_of(p) for p in vst.find_sounds(query, "all" if kind == "all" else kind)]
    return out


def spec_of(path):
    path = vst.Path(str(path))
    if path.suffix.lower() == ".sfz":
        root = vst.paths()["SOUND_SAMPLE_DIR"]
        for a, b in ((path, root), (path.resolve(), root.resolve())):   # the sample dir may be reached by a symlink
            try:
                return str(a.relative_to(b))
            except ValueError:
                pass
        return str(path.resolve())
    return "%s/%s" % (path.parent.name, path.stem.strip())


def load(spec, engine="auto"):
    """Return an instrument for a spec (see the module docstring). It has .render(notes, tail)."""
    spec = str(spec)
    if spec.startswith("builtin/"):
        return synth.Builtin(spec.split("/", 1)[1])
    if spec.lower().endswith(".sfz"):
        path = vst.resolve_sound(spec, "sfz")
        use = engine
        if engine == "auto":
            ready = vst.have_pedalboard() and vst.paths()["SOUND_SFIZZ_PLUGIN"].exists()
            use = "sfizz" if ready else "sampler"
        if use == "sfizz":
            with vst.Quiet():
                return vst.PluginInstrument(vst.sfizz(path), spec, "sfizz")
        if use != "sampler":
            raise ValueError("engine must be auto, sfizz or sampler")
        return sampler.SfzInstrument(path)
    if "/" not in spec:
        raise LookupError("%r is not a spec; use builtin/<name>, Category/Name or *.sfz (try: sound.py find %s)"
                          % (spec, spec))
    category, name = spec.split("/", 1)
    for p in vst.find_sounds(name, "surge"):
        if p.stem.strip() == name and p.parent.name == category:
            with vst.Quiet():
                return vst.PluginInstrument(vst.surge(p), spec, "surge")
    raise LookupError("No Surge preset %r; try: sound.py find %r" % (spec, name))


def render(instrument, notes, tail=2.0, normalize=True):
    """Render [(midi, start_s, length_s, velocity)] -> (2, n) float32.

    Peak-normalised by default, so levels are set only by place(..., gain_db). Pass
    normalize=False to keep the instrument's own level (velocity differences between renders)."""
    if not hasattr(instrument, "render"):                       # a raw pedalboard plugin
        instrument = vst.PluginInstrument(instrument, "plugin", "plugin")
    audio = np.asarray(instrument.render(list(notes), tail=tail), dtype=np.float32)
    top = float(np.max(np.abs(audio))) if audio.size else 0.0
    if top < 1e-7:
        raise RuntimeError("Silent render: check the instrument and the note range (sfzmap / probe)")
    return audio / top if normalize else audio


def fade(audio, fade_in=0.0, fade_out=0.0):
    return dsp.fade(audio, fade_in, fade_out).astype(np.float32)


# ---------------------------------------------------------------- output
def master(mix, peak_db=-1.0, limiter_drive_db=2.0, lufs=None, true_peak=True):
    """Finish a mix.

    Default (as the old kit): push the loudest transient `limiter_drive_db` into a limiter, then
    sit the peak at `peak_db`. The ceiling is a true peak (inter-sample) unless true_peak=False.
    With lufs=<target> the mix is instead gained to that integrated loudness and only limited
    where it would pass the ceiling."""
    x = np.asarray(mix, dtype=np.float64)
    top = dsp.peak(x)
    if top < 1e-9:
        return x.astype(np.float32)
    if lufs is not None:
        now = meter.lufs(x)
        if now is None:
            raise ValueError("too short or too quiet for a loudness target; master by peak instead")
        x = dsp.limiter(x * db(lufs - now), ceiling_db=peak_db, true_peak=true_peak, margin_db=0.05)
        return x.astype(np.float32)
    x = dsp.limiter(x * db(peak_db + limiter_drive_db) / top, ceiling_db=peak_db, release=0.1,
                    true_peak=true_peak, margin_db=0.0)
    now = dsp.true_peak_db(x) if true_peak else float(to_db(dsp.peak(x)))
    return (x * db(peak_db - 0.02 - now)).astype(np.float32)


def write(path, audio, sr=SR, bits=24):
    """Write a 24-bit WAV (48 kHz unless sr says otherwise)."""
    return _wav.write(path, audio, sr, bits)


def read(path, sr=SR):
    """Any audio file -> (2, n) float32 at `sr`."""
    return _wav.read(path, sr=sr, channels=2)[0]


# ---------------------------------------------------------------- reading without ears
def check(path, bpm=None, png=None, hit=None, dip_db=None, lift_db=None, loop=False, quiet=False):
    """Print peak, true peak, LUFS, loudness per beat (or per 0.25 s), band levels and silences.
    hit=<seconds> adds the arc around a sync point; dip_db / lift_db turn it into PASS / FAIL.
    loop=True checks the wrap. png=<file> draws waveform + spectrogram. Returns the report dict."""
    rep, _ = analyze.check_file(path, bpm=bpm, png=png, hit=hit, dip_db=dip_db, lift_db=lift_db, loop=loop)
    if not quiet:
        print(analyze.format_check(rep))
        if png:
            print("picture -> %s" % png)
    return rep


def probe(spec, notes=(60,), length=2.0, velocity=110, quiet=False):
    """Attack, decay and spectral peaks (as MIDI numbers) per note, early vs late, plus what they
    mean (octave offset, chord preset, drift). `spec` may also be an audio file."""
    results = []
    if os.path.isfile(str(spec)) and not str(spec).lower().endswith(".sfz"):
        a = read(spec)
        dur = a.shape[1] / float(SR)
        results.append(analyze.probe_audio(a, None, min(length, dur)))
        results[-1]["spec"] = str(spec)
    else:
        inst = load(spec)
        for note in notes:
            a = render(inst, [(note, 0.0, length, velocity)], tail=2.0)
            r = analyze.probe_audio(a, note, length)
            r["spec"] = str(spec)
            results.append(r)
    if not quiet:
        for r in results:
            head = "%s note %s" % (r["spec"], r["note"]) if r["note"] is not None else r["spec"]
            print("%s: attack %.2fs  above -20dB until %.2fs  peaks early %s  late %s"
                  % (head, r["attack_s"], r["decay_s"], r["early"], r["late"]))
            for code, msg in r["findings"]:
                print("  ! %s: %s" % (code, msg))
    return results


def sfzmap(spec, quiet=False):
    """Key range, velocity range and sample of every region of an SFZ."""
    path = vst.resolve_sound(spec, "sfz")
    rows = sampler.keymap(path)
    if not quiet:
        print(path)
        for keys_, vel, sample, present in rows:
            print("  key %8s  vel %7s  %s%s" % (keys_, vel, sample, "" if present else "   (file missing)"))
    return rows
