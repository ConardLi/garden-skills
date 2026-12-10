"""Loudness for arrays (tier 1): ITU-R BS.1770 K-weighting, gated integrated loudness, short
spans and true peak. Files are measured by ff.loudness (ffmpeg's ebur128); this module is the
same yardstick for audio that is still in memory, and the tests check the two agree.
"""
import numpy as np

from . import SR
from .dsp import TAU, _fast, to_db, true_peak_db  # noqa: F401  (true_peak_db re-exported)


def _k_coeffs(sr):
    """K-weighting biquads for any sample rate (the BS.1770 48 kHz filters, re-derived)."""
    f0, G, Q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    K = np.tan(np.pi * f0 / sr)
    Vh = 10.0 ** (G / 20.0)
    Vb = Vh ** 0.4996667741545416
    a0 = 1.0 + K / Q + K * K
    b1 = [(Vh + Vb * K / Q + K * K) / a0, 2.0 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0]
    a1 = [1.0, 2.0 * (K * K - 1.0) / a0, (1.0 - K / Q + K * K) / a0]
    f0, Q = 38.13547087602444, 0.5003270373238773
    K = np.tan(np.pi * f0 / sr)
    a0 = 1.0 + K / Q + K * K
    b2 = [1.0, -2.0, 1.0]
    a2 = [1.0, 2.0 * (K * K - 1.0) / a0, (1.0 - K / Q + K * K) / a0]
    return (b1, a1), (b2, a2)


def _k_response(nfft, sr):
    z = np.exp(-1j * TAU * np.arange(nfft // 2 + 1) / nfft)
    H = np.ones(nfft // 2 + 1, dtype=np.complex128)
    for b, a in _k_coeffs(sr):
        H *= (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)
    return H


def kweight(x, sr=SR, chunk=1 << 20):
    """K-weighted copy of (channels, n) audio. Long inputs are filtered in overlapping chunks."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    n = x.shape[1]
    pre = int(sr)                                 # one second of run-in is ample for the 38 Hz stage
    if n <= chunk:
        m = _fast(n + pre)
        return np.fft.irfft(np.fft.rfft(x, m, axis=1) * _k_response(m, sr), m, axis=1)[:, :n]
    out = np.empty_like(x)
    pos = 0
    while pos < n:
        a = max(0, pos - pre)
        seg = x[:, a:pos + chunk]
        m = _fast(seg.shape[1] + pre)
        y = np.fft.irfft(np.fft.rfft(seg, m, axis=1) * _k_response(m, sr), m, axis=1)[:, :seg.shape[1]]
        out[:, pos:pos + chunk] = y[:, pos - a:]
        pos += chunk
    return out


def kweighted_db(x, start=0.0, end=None, sr=SR):
    """Mean K-weighted power (dB, about LUFS + 0.7) of a span. Ungated, so it works on short
    sections. Same meaning as the old kit's kweighted_db."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    seg = x[:, int(start * sr):None if end is None else int(end * sr)]
    if seg.shape[1] == 0:
        return -120.0
    y = kweight(seg, sr)
    return float(10.0 * np.log10(np.sum(np.mean(y ** 2, axis=1)) + 1e-12))


def _blocks(y, sr, block=0.4, hop=0.1):
    b, h = int(round(block * sr)), int(round(hop * sr))
    n = y.shape[1]
    if n < b:
        return np.zeros(0)
    c = np.concatenate([np.zeros((y.shape[0], 1)), np.cumsum(y ** 2, axis=1)], axis=1)
    starts = np.arange(0, n - b + 1, h)
    return np.sum((c[:, starts + b] - c[:, starts]) / float(b), axis=0)


def lufs(x, sr=SR):
    """Integrated loudness (LUFS) with the BS.1770 absolute (-70) and relative (-10 LU) gates.
    Returns None when the audio is shorter than one 400 ms block or entirely below the gate."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    z = _blocks(kweight(x, sr), sr)
    if len(z) == 0:
        return None
    l = -0.691 + 10.0 * np.log10(z + 1e-15)
    keep = z[l > -70.0]
    if len(keep) == 0:
        return None
    rel = -0.691 + 10.0 * np.log10(np.mean(keep)) - 10.0
    keep = z[(l > -70.0) & (l > rel)]
    if len(keep) == 0:
        return None
    return float(-0.691 + 10.0 * np.log10(np.mean(keep)))


def momentary(x, sr=SR, hop=0.1):
    """Momentary loudness curve (400 ms window): (times of window centres, LUFS values)."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    z = _blocks(kweight(x, sr), sr, 0.4, hop)
    t = np.arange(len(z)) * hop + 0.2
    return t, -0.691 + 10.0 * np.log10(z + 1e-15)


def per_step(x, step, sr=SR):
    """K-weighted level of consecutive `step`-second slices: (edges, dB values)."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    y = kweight(x, sr)
    dur = x.shape[1] / float(sr)
    edges = np.arange(0.0, dur, step)
    vals = []
    for s in edges:
        seg = y[:, int(s * sr):int(min(s + step, dur) * sr)]
        vals.append(10.0 * np.log10(np.sum(np.mean(seg ** 2, axis=1)) + 1e-12) if seg.shape[1] else -120.0)
    return edges, np.asarray(vals)


def window_db(x, t0, t1, sr=SR):
    """Plain RMS level (dBFS) of a span, all channels."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    seg = x[:, max(0, int(t0 * sr)):max(0, int(t1 * sr))]
    return float(10.0 * np.log10(np.mean(seg ** 2) + 1e-12)) if seg.size else -120.0


def summary(x, sr=SR):
    """Numbers an agent reads instead of listening."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    pk = float(np.max(np.abs(x))) if x.size else 0.0
    res = {
        "duration": round(x.shape[1] / float(sr), 4),
        "sample_rate": sr,
        "channels": int(x.shape[0]),
        "peak_db": round(float(to_db(pk)), 2),
        "true_peak_db": round(true_peak_db(x), 2),
        "lufs": None,
        "clipped": int(np.sum(np.max(np.abs(x), axis=0) >= 0.999)),
        "dc_offset": round(float(np.max(np.abs(np.mean(x, axis=1)))), 6) if x.size else 0.0,
        "corr": None,
    }
    l = lufs(x, sr)
    res["lufs"] = round(l, 2) if l is not None else None
    if x.shape[0] == 2 and x.shape[1] > 8:
        sa, sb = np.std(x[0]), np.std(x[1])
        if sa > 1e-9 and sb > 1e-9:
            res["corr"] = round(float(np.corrcoef(x[0], x[1])[0, 1]), 3)
    return res
