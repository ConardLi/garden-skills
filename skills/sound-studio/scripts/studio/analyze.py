"""Reading sound without ears (tier 1): probe an instrument, check a render.

`probe` plays single notes and reports attack, decay and the spectral peaks early and late, then
names what that means (octave offset, drift, chord preset). `check` measures a file of any sample
rate and can assert the dynamic arc around a sync point, so "the hit is the loudest moment and
there is a breath before it" is a PASS/FAIL line instead of a hope.
"""
import json
import os

import numpy as np

from . import SR
from . import dsp, meter

HARMONICS = [12.0, 19.02, 24.0, 27.86, 31.02, 33.69, 36.0, 38.04, 39.86]
BANDS = [("sub", 20, 60), ("bass", 60, 200), ("low-mid", 200, 500), ("mid", 500, 2000),
         ("presence", 2000, 5000), ("sibilance", 5000, 9000), ("air", 9000, 20000)]
NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def note_name(m):
    m = int(round(m))
    return "%s%d" % (NOTE_NAMES[m % 12], m // 12 - 1)


def peaks(a, t0, t1, count=4, sr=SR, floor=0.02):
    """Strongest spectral peaks of a span as MIDI numbers (strongest first)."""
    a = np.asarray(a)
    seg = (a[0] if a.ndim == 2 else a)[int(t0 * sr):int(t1 * sr)]
    if len(seg) < 256 or np.max(np.abs(seg)) < 1e-4:
        return []
    seg = np.pad(seg * np.hanning(len(seg)), (0, 7 * len(seg)))
    spec = np.abs(np.fft.rfft(seg))
    freqs = np.fft.rfftfreq(len(seg), 1.0 / sr)
    # Only local maxima count: a low note's main lobe is several semitones wide and must not be
    # reported as a cluster of neighbouring "pitches".
    top = spec.max()
    is_max = np.zeros(len(spec), dtype=bool)
    is_max[1:-1] = (spec[1:-1] > spec[:-2]) & (spec[1:-1] >= spec[2:])
    lobe = 4.0 * sr / max(1, int(t1 * sr) - int(t0 * sr))            # Hann main-lobe width in Hz
    found = []
    for i in np.argsort(np.where(is_max, spec, 0.0))[::-1][:400]:
        f = freqs[i]
        if spec[i] < top * floor:
            break
        if f < 25 or any(abs(f - g) < lobe or abs(12 * np.log2(f / g)) < 0.6 for g in found):
            continue
        found.append(f)
        if len(found) == count:
            break
    return [round(float(69 + 12 * np.log2(f / 440.0)), 1) for f in found]


def envelope_times(a, sr=SR):
    """(attack seconds to 70 % of peak, seconds until the level stays under -20 dB)."""
    a = np.asarray(a)
    m = np.max(np.abs(a), axis=0) if a.ndim == 2 else np.abs(a)
    w = int(0.01 * sr)
    if len(m) <= w or m.max() < 1e-9:
        return 0.0, 0.0
    env = np.array([m[i:i + w].max() for i in range(0, len(m) - w, w)]) / m.max()
    attack = int(np.argmax(env > 0.7)) * 0.01
    decay = (len(env) - int(np.argmax(env[::-1] > 0.1))) * 0.01
    return attack, decay


def _harmonic(d):
    """True when d semitones above a reference is one of its harmonics (2nd..16th)."""
    return d > 0 and any(abs(d - h) < 0.45 for h in HARMONICS)


def judge(note, early, late, faint=()):
    """Turn peak lists into findings: [(code, message)].

    early / late hold the peaks that clearly sound (strongest first); faint is the fuller early
    list, used to tell a weak fundamental from a transposed instrument. Codes: silent, octave,
    transposed, sub, chord, inharmonic, drift."""
    out = []
    if not early:
        return [("silent", "no pitched energy found")]
    low = min(early)
    ref = low
    if note is not None:
        has_note = any(abs(p - note) < 0.5 for p in early)
        off = int(round(low - note))
        if has_note and off == 0:
            ref = float(note)
        elif has_note and off < 0 and off % 12 == 0:
            # the played note sounds, with a layer below it: a sub oscillator, not a transposition
            ref = float(note)
            if abs(early[0] - note) < 0.5:
                out.append(("sub", "a layer also sounds %d semitones below the played note (sub oscillator): "
                            "the low end sits at %s" % (-off, note_name(low))))
            else:
                out.append(("octave", "strongest energy is %d semitones below the played note (%d octave%s down): "
                            "transpose by %+d if you need the written pitch" % (-off, -off // 12,
                                                                                "" if off == -12 else "s", -off)))
        elif any(abs(p - note) < 0.8 for p in faint) and _harmonic(low - note):
            ref = float(note)            # weak fundamental, harmonics carry the tone: still reads as the note
        elif abs(low - note) >= 0.5:
            ref = low
            if off % 12 == 0:
                out.append(("octave", "sounds %+d semitones (%d octave%s %s): transpose by %+d to compensate"
                            % (off, abs(off) // 12, "" if abs(off) == 12 else "s", "up" if off > 0 else "down", -off)))
            else:
                out.append(("transposed", "lowest strong peak is %+d semitones from the played note" % off))
    extra = []
    for p in early:
        d = p - ref
        if abs(d) < 0.5 or _harmonic(d) or (d < 0 and abs(d % 12) < 0.45 or abs(d % 12 - 12) < 0.45):
            continue
        extra.append(d)
    # a second pitch inside the first octave, on a semitone, is another note (interval / chord preset);
    # partials further up that miss the harmonic series are the colour of a bell, bar or FM tone
    notes_ = [e for e in extra if 0 < e < 11.5 and abs(e - round(e)) < 0.3]
    partials = [e for e in extra if e not in notes_]
    if notes_:
        out.append(("chord", "also sounds %s semitones above %s: an interval or chord preset; voice chords with "
                    "that in mind" % (", ".join("%+.0f" % e for e in sorted(notes_)), note_name(ref))))
    if partials:
        out.append(("inharmonic", "partials at %s semitones from %s are off the harmonic series (bell, bar or FM "
                    "colour): fine for single notes, dense chords will sound clangorous"
                    % (", ".join("%+.1f" % e for e in sorted(partials)), note_name(ref))))
    if late:
        for p in early[:2]:
            q = min(late, key=lambda x: abs(x - p))
            if 0.25 <= abs(q - p) <= 1.5:
                out.append(("drift", "pitch moves %+.1f semitones between early and late: avoid for chords" % (q - p)))
                break
    return out


def probe_audio(a, note=None, length=2.0, sr=SR):
    a = np.asarray(a)
    dur = a.shape[-1] / float(sr)
    attack, decay = envelope_times(a, sr)
    early = peaks(a, 0.03, min(0.28, dur), sr=sr)
    late = peaks(a, max(0.3, length - 0.5), max(0.55, length), sr=sr) if dur > 0.6 else []
    strong = peaks(a, 0.03, min(0.28, dur), sr=sr, floor=0.15)          # only what clearly sounds
    strong_late = peaks(a, max(0.3, length - 0.5), max(0.55, length), sr=sr, floor=0.15) if dur > 0.6 else []
    return {"note": note, "attack_s": round(attack, 2), "decay_s": round(decay, 2), "early": early, "late": late,
            "findings": [list(f) for f in judge(note, strong, strong_late, early)]}


# ------------------------------------------------------------------ check
def band_levels(a, sr=SR):
    """RMS per band (dBFS), from the long-term spectrum."""
    x = dsp.mono(np.asarray(a, dtype=np.float64))
    n = len(x)
    if n < 64:
        return {}
    S = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(n, 1.0 / sr)
    out = {}
    for name, lo, hi in BANDS:
        e = S[(f >= lo) & (f < hi)].sum() * 2.0 / (float(n) * n)
        out[name] = round(float(10 * np.log10(e + 1e-15)), 1)
    return out


def silences(a, sr=SR, threshold_db=-60.0, min_s=0.3):
    m = np.max(np.abs(np.asarray(a)), axis=0) if np.asarray(a).ndim == 2 else np.abs(a)
    w = int(0.02 * sr)
    if len(m) < w:
        return []
    env = m[:len(m) // w * w].reshape(-1, w).max(axis=1)
    quiet = env < 10 ** (threshold_db / 20.0)
    out, start = [], None
    for i, q in enumerate(list(quiet) + [False]):
        if q and start is None:
            start = i
        elif not q and start is not None:
            if (i - start) * 0.02 >= min_s:
                out.append((round(start * 0.02, 2), round(i * 0.02, 2)))
            start = None
    return out


def loop_seam(a, sr=SR, window=0.05):
    """How audible the wrap from the last sample back to the first is.
    step_db: jump across the seam relative to the peak. excess_db: that jump relative to the
    largest ordinary sample-to-sample move in the file (noise jumps all the time; a click is a jump
    the material never makes). dip_db: how far the 50 ms around the wrap sit below the body
    (faded ends leave a hole). mismatch_db: level of the last 100 ms minus the first 100 ms (a
    steady bed should be near 0; a rhythmic loop that restarts on a beat may differ a lot)."""
    a = dsp.stereo(a).astype(np.float64)
    pk = dsp.peak(a) or 1.0
    step = float(np.max(np.abs(a[:, 0] - a[:, -1])))
    d = np.abs(np.diff(a, axis=1))
    typical = float(np.percentile(d, 99.9)) if d.size else 0.0
    k = max(8, int(window * sr))
    edge = np.concatenate([a[:, :k], a[:, -k:]], axis=1)
    body = 10 * np.log10(np.mean(a ** 2) + 1e-12)
    k2 = min(a.shape[1] // 2, max(8, int(0.1 * sr)))
    head, tail = np.mean(a[:, :k2] ** 2), np.mean(a[:, -k2:] ** 2)
    return {"step_db": round(float(20 * np.log10(step / pk + 1e-9)), 1),
            "excess_db": round(float(20 * np.log10((step + 1e-9) / (typical + 1e-9))), 1),
            "dip_db": round(float(body - 10 * np.log10(np.mean(edge ** 2) + 1e-12)), 1),
            "mismatch_db": round(float(10 * np.log10((tail + 1e-10) / (head + 1e-10))), 1)}


def arc(a, hit, sr=SR, bpm=None, gap=None):
    """The shape around a sync point.
    dip_db: how far the last moment before the hit falls below the stretch before it (positive = breath).
    lift_db: how much louder the hit is than that stretch. loudest_s: where the loudest 50 ms sits."""
    a = dsp.stereo(a).astype(np.float64)
    gap = gap if gap is not None else (30.0 / bpm if bpm else 0.15)
    span = max(4 * gap, 0.5)
    y = meter.kweight(a, sr)

    def lvl(t0, t1):
        s = y[:, max(0, int(t0 * sr)):max(0, int(t1 * sr))]
        return float(10 * np.log10(np.sum(np.mean(s ** 2, axis=1)) + 1e-12)) if s.shape[1] else -120.0
    before = lvl(hit - gap - span, hit - gap)
    breath = lvl(hit - gap, hit - 0.005)
    at = lvl(hit, hit + max(gap, 0.2))
    w = int(0.05 * sr)
    p = np.sum(y ** 2, axis=0)
    c = np.concatenate([[0.0], np.cumsum(p)])
    hop = int(0.01 * sr)
    starts = np.arange(0, max(1, len(p) - w), hop)
    e = c[starts + w] - c[starts]
    loudest = float(starts[int(np.argmax(e))] / float(sr))
    return {"hit": hit, "gap_s": round(gap, 3), "before_db": round(before, 1), "breath_db": round(breath, 1),
            "hit_db": round(at, 1), "dip_db": round(before - breath, 1), "lift_db": round(at - before, 1),
            "loudest_s": round(loudest, 3)}


def check_audio(a, sr=SR, bpm=None, hit=None, dip_db=None, lift_db=None, loop=False, gap=None):
    """Measure audio in memory -> (report dict, list of failures)."""
    a = dsp.stereo(a) if np.asarray(a).ndim == 1 or np.asarray(a).shape[0] == 1 else np.asarray(a)
    rep = meter.summary(a, sr)
    step = 60.0 / bpm if bpm else 0.25
    edges, vals = meter.per_step(a, step, sr)
    rep["step_s"] = step
    rep["steps_db"] = [round(float(v), 1) for v in vals]
    rep["bands_db"] = band_levels(a, sr)
    rep["silences"] = silences(a, sr)
    fails, warns = [], []
    if rep["clipped"]:
        warns.append("%d samples at full scale (clipped)" % rep["clipped"])
    if rep["true_peak_db"] > -0.1:
        warns.append("true peak %.2f dBTP: lower the level or master with a ceiling" % rep["true_peak_db"])
    if rep["dc_offset"] > 0.005:
        warns.append("DC offset %.4f: add a high-pass" % rep["dc_offset"])
    if rep["corr"] is not None and rep["corr"] < -0.2:
        warns.append("L/R correlation %.2f: will thin out or vanish in mono" % rep["corr"])
    if hit is not None:
        r = arc(a, hit, sr, bpm, gap)
        rep["arc"] = r
        if not (hit - 0.06 <= r["loudest_s"] <= hit + max(0.4, 2 * r["gap_s"])):
            fails.append("loudest moment is at %.2f s, not at the hit (%.2f s)" % (r["loudest_s"], hit))
        if dip_db is not None and r["dip_db"] < dip_db:
            fails.append("no breath before the hit: dip %.1f dB < %.1f dB (something keeps playing through the gap)"
                         % (r["dip_db"], dip_db))
        if lift_db is not None and r["lift_db"] < lift_db:
            fails.append("hit lifts the level by %.1f dB < %.1f dB" % (r["lift_db"], lift_db))
    if loop:
        s = loop_seam(a, sr)
        rep["loop"] = s
        if s["excess_db"] > 6.0 and s["step_db"] > -40.0:
            fails.append("loop seam: the wrap jumps %.1f dB harder than anything else in the file (will click)" % s["excess_db"])
        if s["dip_db"] > 6.0:
            fails.append("loop seam: level drops %.1f dB at the wrap (faded ends leave a hole; use a crossfaded loop)" % s["dip_db"])
        if abs(s["mismatch_db"]) > 9.0:
            warns.append("loop: the end is %.0f dB %s than the start. Fine for a loop that restarts on a beat; "
                         "in a steady bed it is a bump every time round"
                         % (abs(s["mismatch_db"]), "louder" if s["mismatch_db"] > 0 else "quieter"))
    rep["warnings"], rep["failures"] = warns, fails
    return rep, fails


def format_check(rep):
    lines = []
    lufs = "%.1f LUFS" % rep["lufs"] if rep["lufs"] is not None else "LUFS n/a (shorter than 0.4 s or silent)"
    corr = "  L/R corr %.2f" % rep["corr"] if rep["corr"] is not None else ""
    lines.append("%.2f s  %d Hz  %d ch  peak %.2f dBFS  true peak %.2f dBTP  clipped %d  %s%s"
                 % (rep["duration"], rep["sample_rate"], rep["channels"], rep["peak_db"], rep["true_peak_db"],
                    rep["clipped"], lufs, corr))
    label = "beat" if abs(rep["step_s"] - 0.25) > 1e-9 else "0.25 s"
    lines.append("loudness per %s (K-weighted dB):" % label)
    v = rep["steps_db"]
    for i in range(0, len(v), 8):
        lines.append("  %6.2fs  " % (i * rep["step_s"]) + " ".join("%6.1f" % x for x in v[i:i + 8]))
    if rep.get("bands_db"):
        lines.append("bands (dBFS): " + "  ".join("%s %.0f" % (k, x) for k, x in rep["bands_db"].items()))
    if rep.get("silences"):
        lines.append("silences: " + ", ".join("%.2f-%.2f s" % s for s in rep["silences"][:8]))
    if "arc" in rep:
        r = rep["arc"]
        lines.append("arc at %.2f s: before %.1f dB, breath %.1f dB (dip %.1f), hit %.1f dB (lift %.1f), "
                     "loudest 50 ms at %.2f s" % (r["hit"], r["before_db"], r["breath_db"], r["dip_db"], r["hit_db"],
                                                    r["lift_db"], r["loudest_s"]))
    if "loop" in rep:
        lines.append("loop seam: step %.1f dB (%.1f dB vs ordinary movement), dip %.1f dB, end vs start %+.1f dB"
                     % (rep["loop"]["step_db"], rep["loop"]["excess_db"], rep["loop"]["dip_db"], rep["loop"]["mismatch_db"]))
    for w in rep["warnings"]:
        lines.append("WARN " + w)
    for f in rep["failures"]:
        lines.append("FAIL " + f)
    if ("arc" in rep or "loop" in rep) and not rep["failures"]:
        lines.append("PASS")
    return "\n".join(lines)


def check_file(path, bpm=None, png=None, hit=None, dip_db=None, lift_db=None, loop=False, marks=None, gap=None):
    from . import wav
    a, sr = wav.read(path)
    rep, fails = check_audio(a, sr, bpm, hit, dip_db, lift_db, loop, gap)
    rep["file"] = str(path)
    if png:
        from . import png as pic
        m = dict(marks or {})
        if hit is not None:
            m.setdefault("hit", hit)
        d = os.path.dirname(os.path.abspath(str(png)))
        os.makedirs(d, exist_ok=True)
        pic.overview(png, a, sr, bpm=bpm, marks=m)
        rep["png"] = str(png)
    return rep, fails


def dumps(rep):
    return json.dumps(rep, indent=2, ensure_ascii=False)
