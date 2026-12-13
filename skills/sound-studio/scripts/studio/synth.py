"""Built-in synthesis (tier 1, numpy only): oscillators, sound-effect recipes, a small set of
instruments and a few music-theory helpers. Nothing here needs a plugin or a sample library.

Every recipe and instrument returns stereo float32 (2, n), peak-normalised to 1.0, so levels are
set only where the sound is placed (`place(..., gain_db)`), exactly like the old kit's `render()`.
Everything is deterministic: the same arguments and seed give the same samples.

These are raw material, not finished sounds. Change the parameters, the seed, layer two of them,
or build your own from `osc`, `noise` and the `dsp` module.
"""
import re

import numpy as np

from . import SR
from . import dsp
from .dsp import TAU, n_of, rs

# ------------------------------------------------------------------ theory
_NOTE = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
CHORDS = {
    "maj": [0, 4, 7], "min": [0, 3, 7], "dim": [0, 3, 6], "aug": [0, 4, 8], "5": [0, 7],
    "sus2": [0, 2, 7], "sus4": [0, 5, 7], "6": [0, 4, 7, 9], "m6": [0, 3, 7, 9],
    "7": [0, 4, 7, 10], "maj7": [0, 4, 7, 11], "min7": [0, 3, 7, 10], "m7b5": [0, 3, 6, 10],
    "dim7": [0, 3, 6, 9], "9": [0, 4, 7, 10, 14], "maj9": [0, 4, 7, 11, 14], "m9": [0, 3, 7, 10, 14],
    "add9": [0, 4, 7, 14], "madd9": [0, 3, 7, 14], "maj7#11": [0, 4, 7, 11, 18],
    "quartal": [0, 5, 10], "quartal4": [0, 5, 10, 15], "cluster": [0, 1, 2],
}
SCALES = {
    "major": [0, 2, 4, 5, 7, 9, 11], "minor": [0, 2, 3, 5, 7, 8, 10], "dorian": [0, 2, 3, 5, 7, 9, 10],
    "phrygian": [0, 1, 3, 5, 7, 8, 10], "lydian": [0, 2, 4, 6, 7, 9, 11],
    "mixolydian": [0, 2, 4, 5, 7, 9, 10], "locrian": [0, 1, 3, 5, 6, 8, 10],
    "harmonic": [0, 2, 3, 5, 7, 8, 11], "melodic": [0, 2, 3, 5, 7, 9, 11],
    "penta": [0, 2, 4, 7, 9], "minpenta": [0, 3, 5, 7, 10], "blues": [0, 3, 5, 6, 7, 10],
    "wholetone": [0, 2, 4, 6, 8, 10], "hirajoshi": [0, 2, 3, 7, 8], "insen": [0, 1, 5, 7, 10],
    "hijaz": [0, 1, 4, 5, 7, 8, 10],
}


def midi(note):
    """'C4' -> 60, 'F#3' -> 54, 'Bb2' -> 46; numbers pass through."""
    if isinstance(note, (int, float, np.integer, np.floating)):
        return float(note)
    m = re.match(r"^\s*([a-gA-G])([#b]?)(-?\d+)\s*$", str(note))
    if not m:
        raise ValueError("not a note: %r (use a MIDI number or a name like 'C4', 'F#3', 'Bb2')" % (note,))
    acc = {"#": 1, "b": -1, "": 0}[m.group(2)]
    return float(12 * (int(m.group(3)) + 1) + _NOTE[m.group(1).lower()] + acc)


def hz(note):
    return 440.0 * 2.0 ** ((midi(note) - 69.0) / 12.0)


def chord(root, quality="maj", inversion=0):
    """MIDI numbers of a chord: chord('A3', 'min7') -> [57, 60, 64, 67]."""
    if quality not in CHORDS:
        raise ValueError("unknown chord %r; one of: %s" % (quality, ", ".join(sorted(CHORDS))))
    r = midi(root)
    notes = [r + i for i in CHORDS[quality]]
    for _ in range(int(inversion)):
        notes = notes[1:] + [notes[0] + 12]
    return notes


def scale(root, name="minor"):
    """Degree -> MIDI number: s = scale('D4', 'dorian'); s(0) is D4, s(7) is D5, s(-1) is C4."""
    if name not in SCALES:
        raise ValueError("unknown scale %r; one of: %s" % (name, ", ".join(sorted(SCALES))))
    r, steps = midi(root), SCALES[name]

    def at(degree):
        o, i = divmod(int(degree), len(steps))
        return r + 12 * o + steps[i]
    return at


def steps(pattern, step=0.25, start=0.0):
    """'x..x..x.' -> beat positions of the hits (step = beats per character; spaces and | ignored)."""
    out, i = [], 0
    for c in pattern:
        if c in " |":
            continue
        if c in "xX":
            out.append(start + i * step)
        i += 1
    return out


# ------------------------------------------------------------------ sources
def _blep(t, dt):
    out = np.zeros_like(t)
    a = t < dt
    x = t[a] / dt[a]
    out[a] = x + x - x * x - 1.0
    b = t > 1.0 - dt
    x = (t[b] - 1.0) / dt[b]
    out[b] = x * x + x + x + 1.0
    return out


def osc(freq, n, wave="sine", phase=0.0, sr=SR):
    """Oscillator. freq is Hz: a number, or an array of length n for glides and vibrato.
    Saw and square are band-limited (polyBLEP), so high notes do not fold over."""
    n = int(n)
    f = np.broadcast_to(np.asarray(freq, dtype=np.float64), (n,)) if np.ndim(freq) == 0 else \
        np.asarray(freq, dtype=np.float64)[:n]
    if len(f) < n:
        f = np.pad(f, (0, n - len(f)), mode="edge")
    dt = np.clip(f / sr, 1e-9, 0.49)
    t = (np.cumsum(dt) - dt + phase) % 1.0
    if wave == "sine":
        return np.sin(TAU * t)
    if wave == "saw":
        return 2.0 * t - 1.0 - _blep(t, dt)
    if wave == "square":
        t2 = (t + 0.5) % 1.0
        return (2.0 * t - 1.0 - _blep(t, dt)) - (2.0 * t2 - 1.0 - _blep(t2, dt))
    if wave == "tri":
        return 2.0 * np.abs(2.0 * t - 1.0) - 1.0
    raise ValueError("wave must be sine, saw, square or tri")


def noise(seconds, seed=0, color="white", channels=1, sr=SR):
    """White, pink (-3 dB/oct) or brown (-6 dB/oct) noise, peak-normalised. channels=2 gives
    decorrelated left and right."""
    n = n_of(seconds, sr)
    x = rs(seed).standard_normal((channels, n))
    if color != "white" and n > 2:
        X = np.fft.rfft(x, axis=1)
        f = np.fft.rfftfreq(n, 1.0 / sr)
        f[0] = f[1]
        X *= (1.0 / np.sqrt(f) if color == "pink" else 1.0 / f) * np.minimum(f / 20.0, 1.0)
        x = np.fft.irfft(X, n, axis=1)
    x = x / (np.max(np.abs(x)) + 1e-12)
    return x[0] if channels == 1 else x


DC_CUT = 16.0      # Hz; below every musical fundamental the recipes use


def _out(x, peak_db=0.0):
    """Finish a recipe: stereo float32, de-clicked, peak-normalised."""
    x = dsp.stereo(x).astype(np.float64)
    x = dsp.highpass(x, DC_CUT)          # saturation and gated noise leave DC: it eats headroom later
    x = dsp.declick(x, 1.0)
    return dsp.normalize(x, peak_db).astype(np.float32)


def _mix(*parts):
    """Sum arrays of different lengths (mono or stereo) into one stereo array."""
    n = max(np.asarray(p).shape[-1] for p in parts)
    out = np.zeros((2, n))
    for p in parts:
        p = dsp.stereo(p)
        out[:, :p.shape[1]] += p
    return out


# ------------------------------------------------------------------ recipes: movement
def noise_sweep(seconds, f0=400, f1=9000, width_oct=1.1, curve=2.2, seed=0):
    """Band-passed noise whose centre glides f0 -> f1 (riser if f1 > f0, falling whoosh if
    f1 < f0); level rises with (t/T)**curve (0 = flat). Same call as the old kit."""
    n = n_of(seconds)
    r = rs(seed)

    def gain(freqs, times):
        x = np.clip(times / float(seconds), 0.0, 1.0)
        centre = f0 * (float(f1) / f0) ** x
        dist = np.log2(np.maximum(freqs[None, :], 20.0) / centre[:, None])
        return np.exp(-0.5 * (dist / width_oct) ** 2) * (x ** curve)[:, None]
    a = np.vstack([dsp.spectral_shape(r.standard_normal(n), gain)[None, :] for _ in range(2)])
    return dsp.normalize(a).astype(np.float32)


def sub_drop(seconds=1.3, f0=73.42, f1=36.71, glide=0.7, decay=0.45, drive=1.5):
    """Sine falling f0 -> f1 over `glide` s with exponential decay (the low end of a boom or
    impact). Same call as the old kit."""
    t = np.arange(n_of(seconds)) / float(SR)
    freq = f0 * (float(f1) / f0) ** np.minimum(t / glide, 1.0)
    m = np.tanh(drive * np.sin(TAU * np.cumsum(freq) / SR))
    m *= np.exp(-t / decay) * np.minimum(t / 0.004, 1.0)
    return (np.vstack([m, m]) / np.tanh(drive)).astype(np.float32)


def whoosh(seconds=0.6, f0=350, f1=4500, peak=0.6, width_oct=1.0, sweep=0.8, seed=41):
    """Pass-by: filtered noise that swells to its loudest point at `peak` x seconds, then falls
    away, moving across the stereo field (`sweep` -1..1, 0 = centred). Place it at
    cut_time - peak * seconds so the loudest point lands on the cut."""
    n = n_of(seconds)
    r = rs(seed)

    def gain(freqs, times):
        x = np.clip(times / float(seconds), 0.0, 1.0)
        up = np.clip(x / max(peak, 1e-3), 0.0, 1.0)
        down = np.clip((1.0 - x) / max(1.0 - peak, 1e-3), 0.0, 1.0)
        env = np.minimum(up, down)
        centre = f0 * (float(f1) / f0) ** (env ** 0.7)
        dist = np.log2(np.maximum(freqs[None, :], 20.0) / centre[:, None])
        return np.exp(-0.5 * (dist / width_oct) ** 2) * (env ** 1.8)[:, None]
    m = dsp.spectral_shape(r.standard_normal(n), gain, nfft=1024)
    side = dsp.spectral_shape(r.standard_normal(n), gain, nfft=1024) * 0.35
    p = np.linspace(-sweep, sweep, n)
    ang = (p + 1.0) * np.pi / 4.0
    return _out(np.vstack([m * np.cos(ang) + side, m * np.sin(ang) - side]))


def swipe(seconds=0.22, up=True, seed=71):
    """Short UI swipe / card slide."""
    a, b = (900, 5200) if up else (5200, 900)
    x = noise_sweep(seconds, a, b, width_oct=0.9, curve=0.6, seed=seed).astype(np.float64)
    return _out(dsp.fade(x, 0.02, seconds * 0.6))


def riser(seconds=2.0, f0=200, f1=6000, tone=0.5, note=None, curve=2.2, seed=31):
    """Build-up: rising noise band plus (tone > 0) a rising pitched layer with quickening
    tremolo. It ends at full level; put its end on the hit."""
    n = n_of(seconds)
    x = noise_sweep(seconds, f0, f1, 1.1, curve, seed).astype(np.float64)
    if tone > 0:
        t = np.arange(n) / float(SR)
        k = t / seconds
        base = hz(note) if note is not None else 110.0
        f = base * 2.0 ** (2.0 * k ** 1.5)
        v = osc(f, n, "saw") * 0.6 + osc(f * 1.005, n, "saw") * 0.4
        v = dsp.sweep_lowpass(v, lambda tt: 400.0 + 7000.0 * np.clip(tt / seconds, 0, 1) ** 2, nfft=1024)
        trem = 0.75 + 0.25 * np.sin(TAU * np.cumsum(4.0 + 12.0 * k ** 2) / SR)
        x = x + tone * dsp.stereo(v * trem * k ** curve)
    return _out(x)


def downlifter(seconds=1.5, f0=5000, f1=120, seed=33):
    """Release after a hit: a band of noise falling in pitch and level."""
    n = n_of(seconds)
    r = rs(seed)

    def gain(freqs, times):
        x = np.clip(times / float(seconds), 0.0, 1.0)
        centre = f0 * (float(f1) / f0) ** x
        dist = np.log2(np.maximum(freqs[None, :], 20.0) / centre[:, None])
        return np.exp(-0.5 * (dist / 1.0) ** 2) * ((1.0 - x) ** 1.6)[:, None]
    a = np.vstack([dsp.spectral_shape(r.standard_normal(n), gain)[None, :] for _ in range(2)])
    return _out(dsp.fade(a, 0.005, 0.0))


# ------------------------------------------------------------------ recipes: weight
def thud(seconds=0.35, tone=70.0, seed=53):
    """Soft low knock: a short sine drop with a little filtered noise. Things landing."""
    n = n_of(seconds)
    t = np.arange(n) / float(SR)
    body = np.sin(TAU * np.cumsum(tone * (1.0 + 1.5 * np.exp(-t / 0.012))) / SR) * np.exp(-t / (seconds * 0.22))
    nz = dsp.lowpass(rs(seed).standard_normal(n), 900.0) * np.exp(-t / 0.03) * 0.5
    return _out(body + nz)


def impact(size=1.0, bright=0.5, seed=51, space=0.25):
    """Cinematic hit: sub drop + noise burst + click, with a short room. size scales length and
    low end (0.5 small ... 2 huge); bright 0..1 opens the top."""
    low = sub_drop(1.0 * size + 0.3, 95.0 / size ** 0.5, 38.0 / size ** 0.5, 0.25 * size, 0.28 * size, 1.8)
    n = n_of(0.5 * size + 0.2)
    t = np.arange(n) / float(SR)
    r = rs(seed)
    burst = dsp.apply_filters(r.standard_normal((2, n)), [("lowpass", 1200.0 + 9000.0 * bright, 0.7, 0.0),
                                                           ("highpass", 90.0, 0.7, 0.0)])
    burst *= np.exp(-t / (0.09 * size))
    click = dsp.highpass(r.standard_normal(n_of(0.01)), 2500.0) * np.exp(-np.arange(n_of(0.01)) / (0.0015 * SR))
    x = _mix(low.astype(np.float64) * 1.0, dsp.normalize(burst) * 0.7, dsp.normalize(click) * 0.5 * (0.4 + bright))
    x = dsp.drive(dsp.normalize(x) * 0.8, 0.25)
    if space > 0:
        x = dsp.reverb(x, seconds=1.2 + 0.8 * size, damp=0.6, wet=space, seed=seed)
    return _out(x)


def boom(seconds=2.5, tone=42.0, seed=57):
    """Long low boom with a dark tail. Trailers, big reveals."""
    low = sub_drop(seconds, tone * 2.2, tone, 0.35, seconds * 0.3, 2.2).astype(np.float64)
    n = low.shape[1]
    t = np.arange(n) / float(SR)
    rumble = dsp.lowpass(rs(seed).standard_normal((2, n)), 180.0, order=2) * np.exp(-t / (seconds * 0.35))
    x = low + dsp.normalize(rumble) * 0.5
    return _out(dsp.reverb(x, seconds=2.6, damp=0.8, wet=0.3, seed=seed))


def explosion(seconds=1.8, seed=59):
    """Noise blast whose top closes as it decays, over a sub drop."""
    n = n_of(seconds)
    t = np.arange(n) / float(SR)
    nz = rs(seed).standard_normal((2, n))
    nz = dsp.sweep_lowpass(nz, lambda tt: 180.0 + 9000.0 * np.exp(-tt / (seconds * 0.12)), order=2, nfft=1024)
    nz *= np.exp(-t / (seconds * 0.3))
    x = _mix(dsp.normalize(nz), sub_drop(seconds, 110.0, 32.0, 0.4, seconds * 0.3, 2.5).astype(np.float64) * 0.9)
    return _out(dsp.drive(dsp.normalize(x) * 0.9, 0.35))


def braam(note=36, seconds=2.5, seed=63):
    """Brass-like trailer blast: stacked detuned saws through a filter that opens then closes."""
    n = n_of(seconds)
    t = np.arange(n) / float(SR)
    f = hz(note)
    r = rs(seed)
    v = np.zeros((2, n))
    for mult, level in ((1.0, 1.0), (0.5, 0.8), (2.0, 0.45), (1.5, 0.3)):
        for k in range(3):
            det = 1.0 + (r.uniform(-1, 1) * 0.006)
            s = osc(f * mult * det, n, "saw", phase=r.uniform()) * level
            v += np.vstack([s * (0.5 + 0.25 * (k - 1)), s * (0.5 - 0.25 * (k - 1))])
    env = np.minimum(t / 0.08, 1.0) * np.exp(-np.maximum(t - seconds * 0.45, 0.0) / (seconds * 0.22))
    v = dsp.sweep_lowpass(v, lambda tt: 250.0 + 3800.0 * np.interp(tt, t, env) ** 1.5, order=2, nfft=1024)
    v = dsp.drive(dsp.normalize(v * env) * 0.9, 0.45)
    return _out(dsp.reverb(v, seconds=2.4, damp=0.65, wet=0.3, seed=seed))


def crash(seconds=2.4, seed=13):
    """Cymbal-like wash: metallic partials plus high noise."""
    n = n_of(seconds)
    t = np.arange(n) / float(SR)
    r = rs(seed)
    metal = sum(osc(fq * (1.0 + r.uniform(-0.01, 0.01)), n, "square", phase=r.uniform())
                for fq in (3120.0, 4270.0, 5430.0, 6790.0, 8210.0, 9870.0))
    nz = r.standard_normal((2, n))
    x = dsp.apply_filters(dsp.stereo(metal) * 0.12 + nz, [("highpass", 3200.0, 0.7, 0.0)] * 2)
    x *= np.exp(-t / (seconds * 0.28)) * np.minimum(t / 0.002, 1.0)
    return _out(x)


def reverse_cymbal(seconds=1.5, seed=13):
    """Swell into a hit. It ends at full level; place it at hit_time - seconds."""
    c = crash(seconds * 1.4, seed).astype(np.float64)[:, :n_of(seconds)]
    return _out(dsp.fade(c[:, ::-1], seconds * 0.3, 0.004))


# ------------------------------------------------------------------ recipes: interface
def click(tone=1.0, seed=61):
    """Button press: a few milliseconds of bright noise over a short tonal body."""
    n = n_of(0.03)
    t = np.arange(n) / float(SR)
    body = np.sin(TAU * 2300.0 * tone * t) * np.exp(-t / 0.004)
    nz = dsp.highpass(rs(seed).standard_normal(n), 1800.0 * tone) * np.exp(-t / 0.0015)
    return _out(body * 0.6 + dsp.normalize(nz) * 0.7)


def tick(tone=1.0):
    """Lighter than click: counters, sliders, scroll steps."""
    n = n_of(0.018)
    t = np.arange(n) / float(SR)
    return _out(np.sin(TAU * 4400.0 * tone * t) * np.exp(-t / 0.0022))


def pop(note=84, decay=0.06):
    """Bubble pop / element appears. Lower notes read as bigger things."""
    n = n_of(decay * 4 + 0.02)
    t = np.arange(n) / float(SR)
    f = hz(note) * (1.0 + 0.9 * np.exp(-t / 0.012))
    return _out(np.sin(TAU * np.cumsum(f) / SR) * np.exp(-t / decay) * np.minimum(t / 0.001, 1.0))


def blip(note=88, seconds=0.07, wave="sine"):
    """Short pitched beep."""
    n = n_of(seconds + 0.02)
    t = np.arange(n) / float(SR)
    x = osc(hz(note), n, wave)
    if wave != "sine":
        x = dsp.lowpass(x, min(hz(note) * 6.0, 16000.0))
    return _out(x * np.exp(-t / (seconds * 0.5)) * np.minimum(t / 0.002, 1.0))


def tone(note=69, seconds=0.2, wave="sine", attack=0.005, release=0.03):
    """Plain test or alert tone with clean edges."""
    n = n_of(seconds)
    return _out(osc(hz(note), n, wave) * dsp.adsr(n, attack, 0.01, 1.0, release))


def _seq(notes, gap, voice, tail=0.4):
    n = n_of(gap * len(notes) + tail)
    out = np.zeros((2, n))
    for i, nt in enumerate(notes):
        v = voice(nt).astype(np.float64)
        s = n_of(gap * i)
        k = min(v.shape[1], n - s)
        out[:, s:s + k] += v[:, :k]
    return out


def toggle(on=True, note=79):
    """Switch: two quick blips, rising for on, falling for off."""
    a, b = (note, note + 5) if on else (note + 5, note)
    return _out(_seq([a, b], 0.06, lambda nt: blip(nt, 0.05), 0.12))


def notification(kind="soft", root=76):
    """Short chime. kind: 'soft' (two bell notes), 'bright' (three, rising), 'low' (one, round)."""
    if kind == "low":
        return _out(dsp.reverb(mallet(root - 12, 1.0, "vibes").astype(np.float64), 1.0, 0.5, 0.2))
    notes = [root, root + 4] if kind == "soft" else [root, root + 4, root + 7]
    x = _seq(notes, 0.11, lambda nt: bell(nt, 0.9, ratio=2.0, index=1.6, decay=0.35), 0.9)
    return _out(dsp.reverb(x, 1.1, 0.4, 0.18))


def success(root=72):
    """Positive confirmation: a quick rising major arpeggio."""
    x = _seq([root, root + 4, root + 7, root + 12], 0.075,
             lambda nt: mallet(nt, 0.7, "glock"), 0.8)
    return _out(dsp.reverb(x, 1.0, 0.35, 0.2))


def error(root=52):
    """Negative feedback: two low, slightly sour notes falling."""
    def voice(nt):
        n = n_of(0.16)
        v = osc(hz(nt), n, "square") * 0.6 + osc(hz(nt + 1), n, "square") * 0.25
        return dsp.stereo(dsp.lowpass(v, 1400.0) * dsp.adsr(n, 0.003, 0.05, 0.6, 0.05))
    return _out(_seq([root + 3, root], 0.15, voice, 0.1))


def glitch(seconds=0.25, seed=81, bits=4):
    """Digital break-up: chopped, bit-crushed fragments."""
    n = n_of(seconds)
    r = rs(seed)
    x = np.zeros(n)
    pos = 0
    while pos < n:
        k = int(r.uniform(0.006, 0.04) * SR)
        seg = np.arange(min(k, n - pos)) / float(SR)
        if r.uniform() < 0.25:
            pos += k
            continue
        if r.uniform() < 0.5:
            x[pos:pos + len(seg)] = np.sign(np.sin(TAU * r.choice([220, 440, 880, 1760, 3520]) * seg))
        else:
            x[pos:pos + len(seg)] = r.uniform(-1, 1, len(seg))
        pos += k
    x = dsp.crush(x, bits, 11025)
    p = np.sign(np.sin(TAU * 17.0 * np.arange(n) / SR))
    return _out(np.vstack([x * (0.6 + 0.4 * p), x * (0.6 - 0.4 * p)]))


def shimmer(seconds=1.5, root=88, seed=91, count=9):
    """Sparkle: a scatter of small high pings. Success, magic, particles settling."""
    n = n_of(seconds)
    r = rs(seed)
    out = np.zeros((2, n))
    sc = scale(root, "penta")
    for _ in range(count):
        v = bell(sc(int(r.randint(0, 8))), 0.6, ratio=3.01, index=1.2, decay=0.25).astype(np.float64)
        s = int(r.uniform(0, 0.7) * n)
        k = min(v.shape[1], n - s)
        out[:, s:s + k] += dsp.pan(v[0, :k], r.uniform(-0.8, 0.8)) * r.uniform(0.4, 1.0)
    return _out(dsp.reverb(out, 1.4, 0.3, 0.3, seed=seed, tail=False))


# ------------------------------------------------------------------ recipes: game
def zap(seconds=0.25, f0=2400, f1=180):
    """Laser / zap: a fast downward pitch sweep."""
    n = n_of(seconds)
    t = np.arange(n) / float(SR)
    f = f0 * (float(f1) / f0) ** (t / seconds) ** 0.6
    x = dsp.lowpass(osc(f, n, "saw") * 0.7 + osc(f * 2.0, n, "square") * 0.3, 7000.0)
    return _out(x * np.exp(-t / (seconds * 0.45)))


def jump(seconds=0.18, f0=260, f1=780):
    """Upward pitch sweep."""
    n = n_of(seconds)
    t = np.arange(n) / float(SR)
    f = f0 * (float(f1) / f0) ** (t / seconds)
    return _out(dsp.lowpass(osc(f, n, "square"), 5000.0) * dsp.adsr(n, 0.003, 0.05, 0.7, 0.04))


def pickup(root=83):
    """Collect an item: two bright notes a major third apart."""
    return _out(_seq([root, root + 4], 0.07, lambda nt: blip(nt, 0.12, "square"), 0.25))


def powerup(root=60, count=8, seconds=0.6):
    """Rising run of short square notes."""
    sc = scale(root, "major")
    gap = seconds / float(count)
    return _out(_seq([sc(i) for i in range(count)], gap, lambda nt: blip(nt, gap * 1.4, "square"), 0.15))


# ------------------------------------------------------------------ recipes: beds
def ambience(seconds=8.0, kind="room", amount=1.0, seed=131, loop=False):
    """Background bed. kind: room, wind, rain, tape, vinyl. loop=True folds the tail into the
    head so the file repeats without a seam (the result is 0.5 s shorter)."""
    n = n_of(seconds)
    t = np.arange(n) / float(SR)
    r = rs(seed)
    if kind == "room":
        x = dsp.lowpass(noise(seconds, seed, "brown", 2), 320.0)
    elif kind == "wind":
        nz = r.standard_normal((2, n))
        ctl = np.cumsum(r.standard_normal(max(4, int(seconds * 3))))
        ctl = (ctl - ctl.min()) / (np.ptp(ctl) + 1e-9)
        c = np.interp(t, np.linspace(0, seconds, len(ctl)), ctl)

        def gain(freqs, times):
            cc = np.interp(np.clip(times, 0, seconds), t, c)
            centre = 250.0 * 2.0 ** (2.2 * cc)
            dist = np.log2(np.maximum(freqs[None, :], 20.0) / centre[:, None])
            return np.exp(-0.5 * (dist / 0.9) ** 2) * (0.35 + 0.65 * cc)[:, None]
        x = dsp.spectral_shape(nz, gain)
    elif kind == "rain":
        hiss = dsp.apply_filters(noise(seconds, seed, "pink", 2), [("highpass", 1500.0, 0.7, 0.0)])
        drops = np.zeros((2, n))
        count = int(seconds * 260 * amount)
        pos = r.randint(0, max(1, n - 64), count)
        amp = r.uniform(0.1, 1.0, count) ** 3
        side = r.randint(0, 2, count)
        np.add.at(drops, (side, pos), amp)
        drops = dsp.apply_filters(drops, [("bandpass", 4200.0, 0.8, 0.0)])
        x = dsp.normalize(hiss) * 0.5 + dsp.normalize(drops) * 0.8
    elif kind == "tape":
        hum = np.sin(TAU * 50.0 * t) * 0.05 + np.sin(TAU * 100.0 * t) * 0.02
        x = dsp.apply_filters(r.standard_normal((2, n)), [("highpass", 2500.0, 0.7, 0.0)]) * 0.5 + hum
    elif kind == "vinyl":
        crackle = np.zeros((2, n))
        count = int(seconds * 14 * amount)
        np.add.at(crackle, (r.randint(0, 2, count), r.randint(0, max(1, n - 8), count)),
                  r.uniform(-1, 1, count) * r.uniform(0.2, 1.0, count) ** 2)
        crackle = dsp.apply_filters(crackle, [("highpass", 900.0, 0.7, 0.0), ("lowpass", 9000.0, 0.7, 0.0)])
        rumble = dsp.lowpass(noise(seconds, seed + 1, "brown", 2), 90.0) * 0.3
        x = dsp.normalize(crackle) + rumble + dsp.highpass(r.standard_normal((2, n)), 4000.0) * 0.03
    else:
        raise ValueError("kind must be room, wind, rain, tape or vinyl")
    x = dsp.highpass(np.asarray(x, dtype=np.float64), DC_CUT)
    if loop:
        x = dsp.crossfade_loop(x, 0.5)
        return dsp.normalize(dsp.stereo(x)).astype(np.float32)        # no end fades: it must wrap
    return _out(dsp.fade(x, 0.05, 0.05))


# ------------------------------------------------------------------ instruments: drums
def kick(tone=48.0, start=165.0, pitch_decay=0.045, decay=0.42, click=0.5, drive=0.35):
    n = n_of(decay * 2.2 + 0.05)
    t = np.arange(n) / float(SR)
    f = tone + (start - tone) * np.exp(-t / pitch_decay)
    x = np.sin(TAU * np.cumsum(f) / SR) * np.exp(-t / (decay * 0.4))
    c = dsp.highpass(rs(7).standard_normal(n_of(0.006)), 1500.0)
    x[:len(c)] += dsp.normalize(c) * click * 0.5 * np.exp(-np.arange(len(c)) / (0.001 * SR))
    return _out(dsp.drive(x, drive))


def snare(tone=185.0, decay=0.18, snappy=0.75, seed=11):
    n = n_of(decay * 2.5 + 0.05)
    t = np.arange(n) / float(SR)
    body = (np.sin(TAU * np.cumsum(tone * (1.0 + 0.5 * np.exp(-t / 0.02))) / SR) * 0.7 +
            np.sin(TAU * tone * 1.78 * t) * 0.3) * np.exp(-t / (decay * 0.35))
    nz = dsp.apply_filters(rs(seed).standard_normal(n), [("highpass", 1400.0, 0.7, 0.0),
                                                          ("peak", 4800.0, 0.8, 4.0)]) * np.exp(-t / (decay * 0.5))
    return _out(body * (1.0 - 0.5 * snappy) + dsp.normalize(nz) * snappy)


def clap(decay=0.22, seed=5):
    n = n_of(decay * 2.5 + 0.06)
    t = np.arange(n) / float(SR)
    nz = dsp.apply_filters(rs(seed).standard_normal((2, n)), [("bandpass", 1300.0, 1.2, 0.0),
                                                               ("highpass", 600.0, 0.7, 0.0)])
    env = np.zeros(n)
    for off in (0.0, 0.011, 0.022):
        d = t - off
        env += np.where(d >= 0, np.exp(-d / 0.006), 0.0)
    d = t - 0.03
    env += np.where(d >= 0, np.exp(-d / (decay * 0.4)), 0.0) * 0.9
    return _out(nz * env)


def hat(open=False, decay=None, tone=1.0, seed=9):
    decay = decay if decay is not None else (0.32 if open else 0.045)
    n = n_of(decay * 3.0 + 0.02)
    t = np.arange(n) / float(SR)
    r = rs(seed)
    metal = sum(osc(fq * tone, n, "square", phase=r.uniform())
                for fq in (2050.0, 3070.0, 4160.0, 5430.0, 6790.0, 8210.0))
    x = dsp.apply_filters(metal * 0.2 + r.standard_normal(n), [("highpass", 7000.0 * tone, 0.7, 0.0)] * 2)
    return _out(x * np.exp(-t / (decay * 0.5)) * np.minimum(t / 0.0005, 1.0))


def tom(note=45, decay=0.35):
    n = n_of(decay * 2.2 + 0.05)
    t = np.arange(n) / float(SR)
    f = hz(note) * (1.0 + 0.8 * np.exp(-t / 0.03))
    return _out(dsp.drive(np.sin(TAU * np.cumsum(f) / SR) * np.exp(-t / (decay * 0.4)), 0.15))


def rim(tone=1.0, seed=17):
    n = n_of(0.06)
    t = np.arange(n) / float(SR)
    x = np.sin(TAU * 1720.0 * tone * t) * np.exp(-t / 0.012) + \
        dsp.normalize(dsp.highpass(rs(seed).standard_normal(n), 2500.0)) * np.exp(-t / 0.002) * 0.6
    return _out(x)


# ------------------------------------------------------------------ instruments: pitched
def _notes(notes):
    return [notes] if isinstance(notes, (str, int, float, np.integer, np.floating)) else list(notes)


def sub(note, dur=0.5, harm=0.15, release=0.08):
    """Sine bass. harm adds 2nd/3rd harmonics so it survives small speakers."""
    n = n_of(dur + release)
    f = hz(note)
    x = osc(f, n) + harm * osc(2 * f, n) + harm * 0.5 * osc(3 * f, n)
    return _out(x * dsp.adsr(n, 0.006, 0.05, 0.9, release, gate=dur))


def bass(note, dur=0.5, wave="saw", cutoff=600.0, env_amt=3.0, env_decay=0.16, sub_level=0.6, drive=0.4):
    """Synth bass: saw or square through a filter that snaps shut, over a sine an octave down."""
    n = n_of(dur + 0.08)
    f = hz(note)
    x = osc(f, n, wave) * 0.7 + osc(f * 1.004, n, wave) * 0.3
    x = dsp.sweep_lowpass(x, lambda t: cutoff * (1.0 + env_amt * np.exp(-t / env_decay)), order=2, nfft=512)
    x = dsp.drive(x * 0.8, drive) + sub_level * osc(f / 2.0, n)
    return _out(x * dsp.adsr(n, 0.004, 0.08, 0.8, 0.07, gate=dur))


def pad(notes, dur=4.0, voices=5, cents=14.0, cutoff=1800.0, attack=0.5, release=1.2, wave="saw", seed=21):
    """Slow chord pad: detuned voices spread across the stereo field."""
    n = n_of(dur + release)
    r = rs(seed)
    out = np.zeros((2, n))
    for nt in _notes(notes):
        f = hz(nt)
        for v in range(voices):
            p = (v / max(1, voices - 1)) * 2.0 - 1.0 if voices > 1 else 0.0
            det = 2.0 ** (p * cents / 1200.0)
            out += dsp.pan(osc(f * det, n, wave, phase=r.uniform()), p * 0.8)
    out = dsp.apply_filters(out, [("lowpass", cutoff, 0.6, 0.0)] * 2)
    return _out(out * dsp.adsr(n, attack, 0.3, 0.85, release, gate=dur))


def pluck(note, dur=1.5, bright=0.6, damp=0.996, seed=3):
    """Plucked string (Karplus-Strong). bright low + damp high approaches nylon; bright high is steel."""
    f = hz(note)
    period = max(2, int(round(SR / f - 0.5)))
    n = n_of(dur)
    # Excitation with a fixed spectral slope and random phases: the seed changes the character of
    # the pluck, never whether the fundamental is there (raw noise can leave it 20 dB down).
    k = np.arange(1, period // 2 + 1, dtype=np.float64)
    spec = np.zeros(period // 2 + 1, dtype=np.complex128)
    spec[1:] = k ** -(1.3 - bright) * np.exp(1j * rs(seed).uniform(0.0, TAU, len(k)))
    buf = np.fft.irfft(spec, period)
    buf /= np.max(np.abs(buf)) + 1e-12
    chunks, last = [buf], 0.0
    for _ in range(n // period + 1):
        prev = chunks[-1]
        shifted = np.concatenate([[last], prev[:-1]])
        last = prev[-1]
        chunks.append(damp * 0.5 * (prev + shifted))
    y = np.concatenate(chunks)
    y = dsp.resample(y, f / (SR / (period + 0.5)))[:n]
    y = dsp.highpass(y, max(30.0, f * 0.5))
    return _out(dsp.fade(y, 0.0, min(0.08, dur / 4.0)))


def keys(notes, dur=1.2, decay=1.4, index=2.5, release=0.25):
    """FM electric piano."""
    n = n_of(dur + release)
    t = np.arange(n) / float(SR)
    out = np.zeros(n)
    for nt in _notes(notes):
        f = hz(nt)
        mod = np.sin(TAU * f * t) * index * np.exp(-t / (decay * 0.35))
        tine = np.sin(TAU * f * 14.0 * t) * 0.35 * np.exp(-t / 0.03)
        out += np.sin(TAU * f * t + mod + tine) * np.exp(-t / decay)
    env = dsp.adsr(n, 0.003, 0.05, 1.0, release, gate=dur)
    trem = 1.0 + 0.12 * np.sin(TAU * 4.6 * t)
    return _out(np.vstack([out * env * trem, out * env * (2.0 - trem)]))


def bell(note, dur=2.0, ratio=3.5, index=4.0, decay=1.2):
    """FM bell / glass."""
    n = n_of(dur)
    t = np.arange(n) / float(SR)
    f = hz(note)
    x = np.sin(TAU * f * t + index * np.exp(-t / (decay * 0.6)) * np.sin(TAU * f * ratio * t))
    hum = np.sin(TAU * f * t) * 0.9          # the strike tone: keeps the played pitch readable under the partials
    return _out((x + hum) * np.exp(-t / decay) * np.minimum(t / 0.002, 1.0))


_MODES = {
    "marimba": ([1.0, 3.93, 9.2], [1.0, 0.35, 0.12], [0.45, 0.12, 0.05]),
    "xylo": ([1.0, 3.0, 6.1], [1.0, 0.5, 0.25], [0.18, 0.08, 0.04]),
    "vibes": ([1.0, 4.0, 10.0], [1.0, 0.3, 0.1], [2.2, 0.8, 0.3]),
    "glock": ([1.0, 2.76, 5.4, 8.93], [1.0, 0.45, 0.25, 0.1], [1.4, 0.7, 0.35, 0.2]),
    "kalimba": ([1.0, 5.8, 12.3], [1.0, 0.25, 0.08], [0.9, 0.12, 0.05]),
    "wood": ([1.0, 2.57, 4.9], [1.0, 0.5, 0.3], [0.07, 0.04, 0.02]),
}


def mallet(note, dur=1.2, material="marimba", bright=0.5, seed=101):
    """Struck bar: marimba, xylo, vibes, glock, kalimba or wood."""
    if material not in _MODES:
        raise ValueError("material must be one of: %s" % ", ".join(sorted(_MODES)))
    ratios, amps, decays = _MODES[material]
    n = n_of(dur)
    t = np.arange(n) / float(SR)
    f = hz(note)
    x = np.zeros(n)
    for i, (ra, am, de) in enumerate(zip(ratios, amps, decays)):
        if f * ra < 0.45 * SR:
            x += np.sin(TAU * f * ra * t) * am * (1.0 if i == 0 else 0.4 + 1.2 * bright) * np.exp(-t / de)
    k = n_of(0.012)
    strike = dsp.lowpass(rs(seed).standard_normal(k), 2000.0 + 6000.0 * bright) * np.exp(-np.arange(k) / (0.002 * SR))
    x[:k] += dsp.normalize(strike) * 0.25
    return _out(x * np.minimum(t / 0.0008, 1.0))


def lead(note, dur=0.6, wave="saw", cutoff=3200.0, vibrato=0.12, rate=5.5, glide_from=None, glide=0.06):
    """Mono lead with delayed vibrato and optional glide from another note."""
    n = n_of(dur + 0.1)
    t = np.arange(n) / float(SR)
    f = np.full(n, hz(note))
    if glide_from is not None:
        f = hz(note) * (hz(glide_from) / hz(note)) ** np.exp(-t / max(glide, 1e-3))
    f = f * 2.0 ** (vibrato / 12.0 * np.sin(TAU * rate * t) * np.minimum(t / 0.25, 1.0))
    x = dsp.apply_filters(osc(f, n, wave) * 0.6 + osc(f * 1.006, n, wave) * 0.4, [("lowpass", cutoff, 0.9, 0.0)] * 2)
    return _out(x * dsp.adsr(n, 0.01, 0.1, 0.8, 0.09, gate=dur))


# ------------------------------------------------------------------ registries
RECIPES = {
    "noise_sweep": (noise_sweep, "movement", "band of noise gliding f0 -> f1; riser or falling whoosh"),
    "whoosh": (whoosh, "movement", "pass-by with its loudest point at peak x seconds"),
    "swipe": (swipe, "movement", "short UI swipe / card slide"),
    "riser": (riser, "movement", "build-up ending at full level on the hit"),
    "downlifter": (downlifter, "movement", "falling release after a hit"),
    "reverse_cymbal": (reverse_cymbal, "movement", "cymbal swell into a hit"),
    "sub_drop": (sub_drop, "weight", "falling sine boom, the low end of an impact"),
    "impact": (impact, "weight", "cinematic hit: sub + burst + click + room"),
    "boom": (boom, "weight", "long low boom with a dark tail"),
    "thud": (thud, "weight", "soft low knock, things landing"),
    "explosion": (explosion, "weight", "noise blast that closes down as it decays"),
    "braam": (braam, "weight", "brass-like trailer blast"),
    "crash": (crash, "weight", "cymbal-like wash"),
    "click": (click, "interface", "button press"),
    "tick": (tick, "interface", "counter / slider step"),
    "pop": (pop, "interface", "bubble pop, element appears"),
    "blip": (blip, "interface", "short pitched beep"),
    "tone": (tone, "interface", "plain tone with clean edges"),
    "toggle": (toggle, "interface", "switch on / off"),
    "notification": (notification, "interface", "short chime: soft, bright or low"),
    "success": (success, "interface", "rising major arpeggio"),
    "error": (error, "interface", "two low sour notes falling"),
    "glitch": (glitch, "interface", "chopped bit-crushed fragments"),
    "shimmer": (shimmer, "interface", "scatter of small high pings"),
    "zap": (zap, "game", "laser: fast downward sweep"),
    "jump": (jump, "game", "upward sweep"),
    "pickup": (pickup, "game", "two bright notes, item collected"),
    "powerup": (powerup, "game", "rising run of square notes"),
    "ambience": (ambience, "bed", "room, wind, rain, tape or vinyl background; loopable"),
}

INSTRUMENTS = {
    "sub": (sub, "sine bass with harmonics"),
    "bass": (bass, "saw/square bass with a filter envelope"),
    "pad": (pad, "detuned chord pad"),
    "pluck": (pluck, "plucked string (Karplus-Strong)"),
    "keys": (keys, "FM electric piano"),
    "bell": (bell, "FM bell / glass"),
    "marimba": (lambda note, dur=1.2, **k: mallet(note, dur, "marimba", **k), "struck wooden bar"),
    "vibes": (lambda note, dur=2.5, **k: mallet(note, dur, "vibes", **k), "struck metal bar, long"),
    "glock": (lambda note, dur=1.5, **k: mallet(note, dur, "glock", **k), "small bright metal bar"),
    "kalimba": (lambda note, dur=1.2, **k: mallet(note, dur, "kalimba", **k), "thumb piano"),
    "lead": (lead, "mono lead with vibrato"),
}

# General MIDI style keys for the built-in drum kit.
DRUMKIT = {
    36: ("kick", lambda: kick()), 35: ("kick (soft)", lambda: kick(click=0.2, drive=0.15)),
    37: ("rim", lambda: rim()), 38: ("snare", lambda: snare()), 39: ("clap", lambda: clap()),
    40: ("snare (tight)", lambda: snare(decay=0.12, snappy=0.9)),
    41: ("tom low", lambda: tom(41)), 45: ("tom mid", lambda: tom(45)), 48: ("tom high", lambda: tom(50)),
    42: ("hat closed", lambda: hat()), 46: ("hat open", lambda: hat(open=True)),
    49: ("crash", lambda: crash()),
}


class Builtin(object):
    """A built-in instrument that plays the same note lists as a plugin or an SFZ:
    [(midi, start_s, length_s, velocity)]."""
    engine = "builtin"

    def __init__(self, name, **params):
        if name != "drumkit" and name not in INSTRUMENTS:
            raise LookupError("no built-in instrument %r; one of: drumkit, %s" % (name, ", ".join(sorted(INSTRUMENTS))))
        self.name, self.params = name, params
        self.spec = "builtin/" + name
        self._cache = {}

    def _voice(self, pitch, length):
        key = (int(pitch), round(float(length), 4))
        if key not in self._cache:
            if self.name == "drumkit":
                if int(pitch) not in DRUMKIT:
                    raise ValueError("builtin/drumkit has no key %d; keys: %s" % (
                        pitch, ", ".join("%d %s" % (k, v[0]) for k, v in sorted(DRUMKIT.items()))))
                self._cache[key] = DRUMKIT[int(pitch)][1]().astype(np.float64)
            else:
                self._cache[key] = INSTRUMENTS[self.name][0](pitch, length, **self.params).astype(np.float64)
        return self._cache[key]

    def render(self, notes, tail=2.0, sr=SR):
        """Raw (un-normalised) stereo render; velocity scales amplitude as (v / 127) ** 1.6."""
        notes = list(notes)
        if not notes:
            raise ValueError("At least one note is required")
        end = max(s + l for _, s, l, _ in notes)
        out = np.zeros((2, n_of(end + tail)))
        for pitch, start, length, vel in notes:
            if not (0 <= pitch <= 127 and 1 <= vel <= 127 and start >= 0 and length > 0):
                raise ValueError("Invalid note; use MIDI pitch 0..127 and velocity 1..127")
            v = self._voice(pitch, length)
            s = n_of(start)
            k = min(v.shape[1], out.shape[1] - s)
            if k > 0:
                out[:, s:s + k] += v[:, :k] * (vel / 127.0) ** 1.6
        return out


def builtin_names():
    return ["drumkit"] + sorted(INSTRUMENTS)
