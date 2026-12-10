"""Find the time offset between two recordings of the same thing. Tier 0 (numpy only speeds it up).

Two passes: a coarse search on the loudness envelope (robust to different microphones), then a
fine search on the waveform around that answer (sample-accurate when the two really share a
signal). The confidence says which of the two you got.
"""
import array
import sys

from . import ff

try:
    import numpy as _np
except ImportError:                                   # tier 0: pure Python
    _np = None

ENV_RATE = 200           # envelope points per second (5 ms)
FINE_RATE = 8000


def _mono(path, rate, start, window):
    raw = ff.decode_raw(path, sample_rate=rate, channels=1, start=start or None, duration=window)
    a = array.array("f")
    a.frombytes(raw[: len(raw) // 4 * 4])
    if sys.byteorder == "big":
        a.byteswap()
    return a


def _envelope(x, rate):
    hop = rate // ENV_RATE
    env = [max(max(x[i:i + hop]), -min(x[i:i + hop])) for i in range(0, len(x) - hop + 1, hop)]
    mean = sum(env) / len(env) if env else 0.0
    return [v - mean for v in env]


def _best_lag(a, b, max_lag, min_overlap=16):
    """Lag (in samples of the given series) at which b best matches a, and the correlation
    there. Positive lag: the same event happens later in b. Each lag is scored on the part the
    two series share, with the mean of that part removed; lags that leave less than min_overlap
    in common are skipped, because a few points always correlate with something."""
    best, best_c = 0, -2.0
    if _np is not None:
        a, b = _np.asarray(a, dtype=_np.float64), _np.asarray(b, dtype=_np.float64)
    for lag in range(-max_lag, max_lag + 1):
        if lag >= 0:
            x, y = a[:len(a) - lag] if lag else a, b[lag:]
        else:
            x, y = a[-lag:], b[:len(b) + lag]
        n = min(len(x), len(y))
        if n < max(16, min_overlap):
            continue
        x, y = x[:n], y[:n]
        if _np is not None:
            x, y = x - x.mean(), y - y.mean()
            den = float(_np.sqrt(_np.dot(x, x) * _np.dot(y, y)))
            c = float(_np.dot(x, y)) / den if den > 0 else 0.0
        else:
            mx, my = sum(x) / n, sum(y) / n
            sxy = sum((p - mx) * (q - my) for p, q in zip(x, y))
            den = (sum((p - mx) ** 2 for p in x) * sum((q - my) ** 2 for q in y)) ** 0.5
            c = sxy / den if den > 0 else 0.0
        if c > best_c:
            best, best_c = lag, c
    return best, best_c


def _wave_lag(a, b, max_lag):
    """Whole-window waveform cross-correlation (numpy only): the lag in samples and the
    normalised correlation there. Finds material that has no envelope to hold on to (steady
    noise, drones, dense music), which the envelope pass cannot place."""
    va = _np.asarray(a, dtype=_np.float64)
    vb = _np.asarray(b, dtype=_np.float64)
    va, vb = va - va.mean(), vb - vb.mean()
    n = 1
    while n < len(va) + len(vb):
        n *= 2
    cc = _np.fft.irfft(_np.conj(_np.fft.rfft(va, n)) * _np.fft.rfft(vb, n), n)   # cc[k] = sum a[i] * b[i + k]
    max_lag = max(1, min(max_lag, n // 2 - 1))
    lag = int(_np.argmax(_np.concatenate([cc[-max_lag:], cc[:max_lag + 1]]))) - max_lag
    x, y = (va[:len(va) - lag] if lag else va, vb[lag:]) if lag >= 0 else (va[-lag:], vb[:len(vb) + lag])
    k = min(len(x), len(y))
    if k < 16:
        return 0, 0.0
    den = float(_np.sqrt(_np.dot(x[:k], x[:k]) * _np.dot(y[:k], y[:k])))
    return lag, (float(_np.dot(x[:k], y[:k])) / den if den > 0 else 0.0)


def offset(ref, other, max_offset=10.0, window=30.0, start=0.0):
    """How late `other` is relative to `ref`, in seconds (negative: early).

    To line them up in a mix, give `other` an "at" that is offset_s smaller than ref's (or trim
    offset_s from its head). confidence is the normalised correlation of the pass that produced
    the answer: above about 0.5 is a solid match, below 0.2 means the files probably do not
    share material in the analysed window."""
    a = _mono(ref, FINE_RATE, start, window)
    b = _mono(other, FINE_RATE, start, window + max_offset)
    if len(a) < FINE_RATE // 4 or len(b) < FINE_RATE // 4:
        raise ff.FFError("need at least 0.25 s of audio in both files to align")
    ea, eb = _envelope(a, FINE_RATE), _envelope(b, FINE_RATE)
    max_lag = min(int(max_offset * ENV_RATE), max(len(ea), len(eb)) - 16)
    # at least half a second, and a quarter of the shorter file, must overlap for a lag to count
    coarse, c_env = _best_lag(ea, eb, max(1, max_lag), max(ENV_RATE // 2, min(len(ea), len(eb)) // 4))
    res = {"ref": str(ref), "other": str(other), "offset_s": round(coarse / float(ENV_RATE), 4),
           "confidence": round(c_env, 3), "method": "envelope", "precision_s": 1.0 / ENV_RATE,
           "envelope_confidence": round(c_env, 3)}

    # fine pass: 2 s of waveform around the loudest part of the overlap, +-10 ms around coarse
    hop = FINE_RATE // ENV_RATE
    shift = coarse * hop
    lo = max(0, -shift)
    hi = min(len(a), len(b) - shift)
    seg = 2 * FINE_RATE
    if hi - lo >= FINE_RATE // 2:
        if hi - lo > seg:
            step = FINE_RATE // 4
            cands = range(lo, hi - seg, step)
            lo = max(cands, key=lambda s: sum(abs(v) for v in a[s:s + seg:16])) if len(cands) else lo
            hi = lo + seg
        span = int(0.010 * FINE_RATE)
        xa = a[lo:hi]
        b0 = lo + shift - span
        pad = max(0, -b0)
        xb = b[max(0, b0):hi + shift + span]
        if pad:
            xb = array.array("f", [0.0] * pad) + xb
        best, best_c = 0, -2.0
        na = len(xa)
        if _np is not None:
            va = _np.asarray(xa, dtype=_np.float64)
            vb = _np.asarray(xb, dtype=_np.float64)
            ea2 = float(_np.dot(va, va))
        else:
            ea2 = sum(v * v for v in xa)
        for d in range(0, 2 * span + 1):
            w = xb[d:d + na] if _np is None else vb[d:d + na]
            if len(w) < na:
                break
            if _np is not None:
                den = (ea2 * float(_np.dot(w, w))) ** 0.5
                c = float(_np.dot(va, w)) / den if den > 0 else 0.0
            else:
                den = (ea2 * sum(v * v for v in w)) ** 0.5
                c = sum(p * q for p, q in zip(xa, w)) / den if den > 0 else 0.0
            if c > best_c:
                best, best_c = d, c
        res["waveform_confidence"] = round(best_c, 3)
        if best_c >= 0.3:
            res.update(offset_s=round((shift + best - span) / float(FINE_RATE), 5), confidence=round(best_c, 3),
                       method="waveform", precision_s=1.0 / FINE_RATE)
    if _np is not None and res["confidence"] < 0.5:
        lag, c = _wave_lag(a, b, int(max_offset * FINE_RATE))
        if c >= 0.3 and c > res["confidence"]:
            res.update(offset_s=round(lag / float(FINE_RATE), 5), confidence=round(c, 3), method="waveform",
                       precision_s=1.0 / FINE_RATE, waveform_confidence=round(c, 3))
    res["offset_samples_48k"] = int(round(res["offset_s"] * 48000))
    if res["confidence"] >= 0.5:
        res["verdict"] = "solid match"
    elif res["confidence"] < 0.2:
        res["verdict"] = "no reliable match in the analysed window"
    elif res["method"] == "envelope":
        res["verdict"] = ("weak: only the level contour was compared and it barely agrees; do not trust the offset"
                          + ("" if _np is not None else " (with numpy installed the waveform itself is searched)"))
    else:
        res["verdict"] = "plausible: confirm with a mono sum of the aligned pair"
    return res


def apply(other, dst, offset_s, sample_rate=48000):
    """Write a copy of `other` shifted so it lines up with the reference: a late file loses its
    head, an early one gets silence in front. The source is left untouched."""
    if offset_s >= 0:
        af = "atrim=start=%.6f,asetpts=PTS-STARTPTS" % offset_s
    else:
        af = "adelay=delays=%d:all=1" % int(round(-offset_s * 1000))
    ff.run(["ffmpeg", "-hide_banner", "-nostats", "-v", "error", "-y", "-i", str(other), "-map", "0:a:0",
            "-af", af + ",aresample=%d" % sample_rate, "-c:a", "pcm_f32le", str(dst)])
    return str(dst)
