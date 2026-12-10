"""ffmpeg / ffprobe wrappers. Standard library only (tier 0).

Everything that measures a *file* goes through here, so synthesized cues, downloaded clips and
mixes are all judged by the same meter: ffmpeg's EBU R128 implementation.
"""
import array
import json
import math
import os
import re
import shutil
import subprocess
import sys

MEASURE_KEYS = ("duration", "sample_rate", "channels", "lufs", "true_peak_db", "peak_db",
                "onset_s", "tail_s", "noise_floor_db")


SILENCE_DB = -120.0      # reported when a level is minus infinity (digital silence)


class FFError(RuntimeError):
    pass


def which(name):
    return os.environ.get("SOUND_" + name.upper()) or shutil.which(name)


def have():
    return bool(which("ffmpeg") and which("ffprobe"))


def need():
    if not have():
        raise FFError("ffmpeg and ffprobe are required on PATH (macOS: brew install ffmpeg; "
                      "Debian/Ubuntu: apt install ffmpeg; Windows: winget install ffmpeg)")


_ENCODERS = None


def encoders():
    """Names of the audio encoders this ffmpeg build has (builds differ: some lack libvorbis or libmp3lame)."""
    global _ENCODERS
    if _ENCODERS is None:
        out, _ = run(["ffmpeg", "-hide_banner", "-encoders"])
        _ENCODERS = frozenset(re.findall(r"^ A[A-Z.]{5} +(\S+)", out, re.M))
    return _ENCODERS


def quote(args):
    """Shell-readable form of a command, for receipts and --dry-run."""
    out = []
    for a in args:
        a = str(a)
        out.append(a if re.match(r"^[\w@%+=:,./-]+$", a) else "'" + a.replace("'", "'\\''") + "'")
    return " ".join(out)


def run(args, capture=True, binary=False, log=None):
    """Run ffmpeg/ffprobe. Returns (stdout, stderr). Raises FFError with the tail of stderr."""
    need()
    cmd = [which(args[0])] + [str(a) for a in args[1:]]
    if log is not None:
        log.append(quote([args[0]] + cmd[1:]))
    p = subprocess.run(cmd, stdout=subprocess.PIPE if capture else None, stderr=subprocess.PIPE)
    err = p.stderr.decode("utf-8", "replace")
    if p.returncode != 0:
        tail = "\n".join(err.strip().splitlines()[-6:])
        raise FFError("%s failed (%d):\n%s" % (args[0], p.returncode, tail))
    out = p.stdout if binary else (p.stdout.decode("utf-8", "replace") if p.stdout is not None else "")
    return out, err


def _f(v):
    try:
        x = float(v)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def probe(path):
    """Container / stream facts: duration, sample_rate, channels, codec, bits, layout, bitrate."""
    if not os.path.isfile(str(path)):
        raise FFError("no such file: %s" % path)
    out, _ = run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
                  "stream=codec_name,sample_rate,channels,channel_layout,bits_per_sample,"
                  "bits_per_raw_sample,sample_fmt,duration,bit_rate:format=duration,format_name,bit_rate,size",
                  "-of", "json", str(path)])
    d = json.loads(out or "{}")
    streams = d.get("streams") or []
    if not streams:
        raise FFError("no audio stream in %s" % path)
    s, fmt = streams[0], d.get("format", {})
    bits = int(s.get("bits_per_raw_sample") or s.get("bits_per_sample") or 0) or None
    return {
        "path": str(path),
        "duration": _f(s.get("duration")) or _f(fmt.get("duration")),
        "sample_rate": int(s["sample_rate"]) if s.get("sample_rate") else None,
        "channels": s.get("channels"),
        "layout": s.get("channel_layout") or None,
        "codec": s.get("codec_name"),
        "sample_fmt": s.get("sample_fmt"),
        "bits": bits,
        "bitrate": int(_f(s.get("bit_rate")) or _f(fmt.get("bit_rate")) or 0) or None,
        "container": fmt.get("format_name"),
        "size": int(fmt["size"]) if fmt.get("size") else None,
    }


_EBU = {
    "lufs": r"Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+|-?inf|nan) LUFS",
    "threshold": r"Threshold:\s*(-?[\d.]+|-?inf|nan) LUFS",
    "lra": r"LRA:\s*(-?[\d.]+|-?inf|nan) LU",
    "true_peak_db": r"True peak:\s*\n\s*Peak:\s*(-?[\d.]+|-?inf|nan) dBFS",
}
_ASTATS = {
    "peak_db": r"Peak level dB:\s*(-?[\d.]+|-?inf|nan)",
    "rms_db": r"RMS level dB:\s*(-?[\d.]+|-?inf|nan)",
    "dc_offset": r"DC offset:\s*(-?[\d.eE+-]+|nan)",
    "noise_floor_db": r"Noise floor dB:\s*(-?[\d.]+|-?inf|nan)",
    "crest": r"Crest factor:\s*(-?[\d.]+|-?inf|nan)",
}


def loudness(path, log=None):
    """EBU R128 integrated loudness / range / true peak plus sample peak, RMS, DC and noise floor.

    Integrated loudness needs at least one 400 ms block above the absolute gate; shorter or
    silent files report lufs=None (judge those by peak instead).
    """
    _, err = run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-map", "0:a:0",
                  "-af", "astats,ebur128=peak=true:framelog=quiet", "-f", "null", "-"], log=log)
    res = {}
    summary = err[err.rfind("Summary:"):] if "Summary:" in err else err
    for k, pat in _EBU.items():
        m = re.search(pat, summary)
        res[k] = _f(m.group(1)) if m else None
    overall = err[err.rfind("Overall"):] if "Overall" in err else err
    for k, pat in _ASTATS.items():
        m = re.search(pat, overall)
        res[k] = _f(m.group(1)) if m else None
    if res.get("noise_floor_db") is None and re.search(r"Noise floor dB:\s*-inf", overall):
        res["noise_floor_db"] = SILENCE_DB      # the file contains digital silence
    if res.get("lufs") is not None and res["lufs"] <= -69.9:
        res["lufs"] = None          # nothing above the absolute gate
    return res


def envelope(path, window=0.005, rate=16000, limit=900.0):
    """Peak envelope of a mono fold-down: (list of 0..1 values, window seconds). No numpy needed."""
    out, _ = run(["ffmpeg", "-hide_banner", "-nostats", "-v", "error", "-t", str(limit), "-i", str(path),
                  "-map", "0:a:0", "-ac", "1", "-ar", str(rate), "-f", "s16le", "-"], binary=True)
    a = array.array("h")
    a.frombytes(out[: len(out) // 2 * 2])
    if sys.byteorder == "big":
        a.byteswap()
    w = max(1, int(round(window * rate)))
    env = []
    for i in range(0, len(a), w):
        seg = a[i:i + w]
        env.append(max(max(seg), -min(seg)) / 32768.0)
    return env, w / float(rate)


def shape(path, floor_db=-40.0):
    """Where the energy sits: onset (leading silence), time of the peak, tail after the peak,
    and the energy centroid. Thresholds are relative to the clip's own peak."""
    env, w = envelope(path)
    peak = max(env) if env else 0.0
    if peak <= 1e-4:
        return {"onset_s": None, "peak_s": None, "tail_s": None, "centroid_s": None, "active_s": 0.0}
    thr = peak * 10 ** (floor_db / 20.0)
    idx = [i for i, v in enumerate(env) if v >= thr]
    ip = env.index(peak)
    e2 = [v * v for v in env]
    tot = sum(e2) or 1.0
    return {
        "onset_s": round(idx[0] * w, 3),
        "peak_s": round(ip * w, 3),
        "tail_s": round((idx[-1] + 1 - ip) * w, 3),
        "centroid_s": round(sum(i * v for i, v in enumerate(e2)) / tot * w, 3),
        "active_s": round((idx[-1] + 1 - idx[0]) * w, 3),
    }


def measure(path):
    """One-stop measurement of a file. Keys in MEASURE_KEYS are always present (None if unknown)."""
    need()
    info = probe(path)
    res = {"duration": info["duration"], "sample_rate": info["sample_rate"], "channels": info["channels"],
           "codec": info["codec"], "bits": info["bits"]}
    res.update(loudness(path))
    try:
        res.update(shape(path))
    except FFError:
        pass
    for k in MEASURE_KEYS:
        res.setdefault(k, None)
    return res


def describe(m):
    """Compact one-line summary of a measure() dict."""
    def g(k, fmt, unit):
        return (fmt % m[k] + unit) if m.get(k) is not None else None
    parts = [g("duration", "%.2f", "s"), g("peak_db", "peak %.1f", " dBFS"), g("true_peak_db", "TP %.1f", " dBTP"),
             g("lufs", "%.1f", " LUFS"), g("onset_s", "onset %.2f", "s"), g("tail_s", "tail %.2f", "s"),
             g("noise_floor_db", "floor %.0f", " dB")]
    head = "%s Hz/%sch" % (m.get("sample_rate"), m.get("channels")) if m.get("sample_rate") else None
    return "  ".join(p for p in [head] + parts if p)


def prep(src, dst, sample_rate=48000, fade_out=0.02, threshold_db=-60.0, bits=24, log=None):
    """Make a downloaded clip usable: trim leading/trailing silence, short fade-out, 48 kHz WAV.

    The source is left untouched. Returns dst."""
    need()
    info = probe(src)
    thr = "%gdB" % threshold_db
    # Trim the head, reverse, trim the (former) tail, reverse back. A tiny pre-roll keeps the attack.
    chain = ("silenceremove=start_periods=1:start_threshold={t}:start_silence=0.005:detection=peak,"
             "areverse,silenceremove=start_periods=1:start_threshold={t}:start_silence=0.02:detection=peak,"
             "areverse,aresample={sr}").format(t=thr, sr=sample_rate)
    tmp = str(dst) + ".part.wav"
    codec = {16: "pcm_s16le", 24: "pcm_s24le", 32: "pcm_f32le"}[bits]
    os.makedirs(os.path.dirname(os.path.abspath(str(dst))), exist_ok=True)
    run(["ffmpeg", "-hide_banner", "-nostats", "-v", "error", "-y", "-i", str(src), "-map", "0:a:0",
         "-af", chain, "-c:a", codec, tmp], log=log)
    d = probe(tmp)["duration"] or 0.0
    if d <= 0.0:                       # everything was below the threshold: keep the original audio
        run(["ffmpeg", "-hide_banner", "-nostats", "-v", "error", "-y", "-i", str(src), "-map", "0:a:0",
             "-ar", str(sample_rate), "-c:a", codec, tmp], log=log)
        os.replace(tmp, str(dst))
        return str(dst)
    f = min(fade_out, d / 4.0)
    run(["ffmpeg", "-hide_banner", "-nostats", "-v", "error", "-y", "-i", tmp,
         "-af", "afade=t=out:st=%.5f:d=%.5f" % (d - f, f), "-c:a", codec, str(dst)], log=log)
    os.remove(tmp)
    return str(dst)


def decode_raw(path, sample_rate=48000, channels=2, start=None, duration=None):
    """Decode any audio file to interleaved float32 little-endian bytes."""
    args = ["ffmpeg", "-hide_banner", "-nostats", "-v", "error"]
    if start:
        args += ["-ss", "%.6f" % start]
    if duration:
        args += ["-t", "%.6f" % duration]
    args += ["-i", str(path), "-map", "0:a:0", "-ac", str(channels), "-ar", str(sample_rate), "-f", "f32le", "-"]
    out, _ = run(args, binary=True)
    return out


BANDS = [("sub", 20, 60), ("bass", 60, 200), ("low-mid", 200, 500), ("mid", 500, 2000),
         ("presence", 2000, 5000), ("sibilance", 5000, 9000), ("air", 9000, 20000)]


def bands(path, log=None):
    """RMS level per band (dBFS), measured by ffmpeg band-pass branches. Works without numpy."""
    n = len(BANDS)
    graph = ["[0:a:0]aformat=channel_layouts=mono,asplit=%d%s" % (n, "".join("[i%d]" % i for i in range(n)))]
    maps = []
    for i, (_, lo, hi) in enumerate(BANDS):
        graph.append("[i%d]highpass=f=%d:p=2,highpass=f=%d:p=2,lowpass=f=%d:p=2,lowpass=f=%d:p=2,"
                     "astats=measure_perchannel=none:measure_overall=RMS_level[o%d]" % (i, lo, lo, hi, hi, i))
        maps += ["-map", "[o%d]" % i, "-f", "null", "-"]
    _, err = run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-filter_complex", ";".join(graph)] + maps,
                 log=log)
    vals = {}
    for m in re.finditer(r"Parsed_astats_(\d+) @ [^\]]+\] RMS level dB:\s*(-?[\d.]+|-?inf|nan)", err):
        vals[int(m.group(1))] = _f(m.group(2))
    ordered = [vals[k] for k in sorted(vals)]
    out = {}
    for (name, lo, hi), v in zip(BANDS, ordered):
        out[name] = {"lo": lo, "hi": hi, "rms_db": v}
    return out


def silences(path, threshold_db=-50.0, min_s=0.5):
    """Silent stretches as [(start, end)] (silencedetect)."""
    _, err = run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-map", "0:a:0",
                  "-af", "silencedetect=noise=%gdB:d=%g" % (threshold_db, min_s), "-f", "null", "-"])
    starts = [float(x) for x in re.findall(r"silence_start: (-?[\d.]+)", err)]
    ends = [float(x) for x in re.findall(r"silence_end: (-?[\d.]+)", err)]
    dur = probe(path)["duration"] or 0.0
    return [(max(0.0, s), ends[i] if i < len(ends) else dur) for i, s in enumerate(starts)]


def mono_loss(path):
    """How much level is lost when L+R are summed to mono (dB, negative = loss) and L/R correlation
    sign. None for mono files."""
    info = probe(path)
    if (info["channels"] or 1) < 2:
        return None
    _, err = run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-filter_complex",
                  "[0:a:0]aformat=channel_layouts=stereo,asplit=2[s][m];"
                  "[s]astats=measure_perchannel=none:measure_overall=RMS_level[so];"
                  "[m]pan=mono|c0=0.5*c0+0.5*c1,astats=measure_perchannel=none:measure_overall=RMS_level[mo]",
                  "-map", "[so]", "-f", "null", "-", "-map", "[mo]", "-f", "null", "-"])
    raw = {}
    for m in re.finditer(r"Parsed_astats_(\d+) @ [^\]]+\] RMS level dB:\s*(-?[\d.]+|-?inf|nan)", err):
        raw[int(m.group(1))] = m.group(2)
    ks = sorted(raw)
    if len(ks) < 2:
        return None
    stereo, mono = _f(raw[ks[0]]), _f(raw[ks[1]])
    if stereo is None:
        return None                                  # a silent file: nothing to lose
    if mono is None:
        # the sum is digital silence: the channels cancel completely (one side is inverted)
        return round(SILENCE_DB - stereo, 2) if "inf" in raw[ks[1]] else None
    return round(mono - stereo, 2)
