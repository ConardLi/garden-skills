"""Signal processing with numpy only (tier 1): filters, envelopes, space, dynamics.

No scipy: filters are applied in the frequency domain (exact biquad responses on FFT bins) and
time-varying shapes go through a small STFT. Everything is offline, so look-ahead is free.
Arrays are float, time on the last axis; stereo is (2, n).
"""
import numpy as np

from . import SR

TAU = 2.0 * np.pi


# ------------------------------------------------------------------ basics
def db(x):
    """Decibels -> linear gain."""
    return 10.0 ** (np.asarray(x, dtype=np.float64) / 20.0) if not np.isscalar(x) else 10.0 ** (x / 20.0)


def to_db(a):
    """Linear amplitude -> decibels (floored at -240)."""
    return 20.0 * np.log10(np.maximum(np.abs(a), 1e-12))


def rs(seed):
    """Seeded generator whose stream never changes between numpy versions."""
    return np.random.RandomState(int(seed) & 0x7FFFFFFF)


def n_of(seconds, sr=SR):
    return max(0, int(round(seconds * sr)))


def stereo(x):
    """Coerce mono (n,) / (1, n) or stereo (2, n) to a float32 (2, n) array (always a copy)."""
    x = np.asarray(x)
    if x.ndim == 1:
        return np.vstack([x, x]).astype(np.float32)
    if x.ndim == 2 and x.shape[0] == 1:
        return np.vstack([x[0], x[0]]).astype(np.float32)
    if x.ndim == 2 and x.shape[0] == 2:
        return x.astype(np.float32)
    raise ValueError("expected mono (n,) or stereo (2, n) audio, got shape %r" % (x.shape,))


def mono(x):
    x = np.asarray(x)
    return x if x.ndim == 1 else x.mean(axis=0)


def peak(x):
    x = np.asarray(x)
    return float(np.max(np.abs(x))) if x.size else 0.0


def normalize(x, peak_db=0.0):
    """Scale so the sample peak sits at peak_db. Silence is returned unchanged."""
    p = peak(x)
    return np.asarray(x) * (db(peak_db) / p) if p > 1e-9 else np.asarray(x)


def pad_to(x, n):
    x = np.asarray(x)
    if x.shape[-1] >= n:
        return x[..., :n]
    w = [(0, 0)] * (x.ndim - 1) + [(0, n - x.shape[-1])]
    return np.pad(x, w)


def _fast(n):
    return 1 << max(1, int(n - 1).bit_length())


# ------------------------------------------------------------------ filters
def rbj(kind, f, q=0.7071, gain_db=0.0, sr=SR):
    """Audio-EQ-cookbook biquad -> (b, a) with a[0] == 1."""
    f = float(min(max(f, 1.0), 0.49 * sr))
    q = max(float(q), 1e-3)
    A = 10.0 ** (gain_db / 40.0)
    w = TAU * f / sr
    cs, sn = np.cos(w), np.sin(w)
    al = sn / (2.0 * q)
    if kind == "lowpass":
        b, a = [(1 - cs) / 2, 1 - cs, (1 - cs) / 2], [1 + al, -2 * cs, 1 - al]
    elif kind == "highpass":
        b, a = [(1 + cs) / 2, -(1 + cs), (1 + cs) / 2], [1 + al, -2 * cs, 1 - al]
    elif kind == "bandpass":
        b, a = [al, 0.0, -al], [1 + al, -2 * cs, 1 - al]
    elif kind == "notch":
        b, a = [1.0, -2 * cs, 1.0], [1 + al, -2 * cs, 1 - al]
    elif kind == "peak":
        b, a = [1 + al * A, -2 * cs, 1 - al * A], [1 + al / A, -2 * cs, 1 - al / A]
    elif kind in ("lowshelf", "highshelf"):
        sq = 2.0 * np.sqrt(A) * al
        s = 1.0 if kind == "lowshelf" else -1.0
        b = [A * ((A + 1) - s * (A - 1) * cs + sq), s * 2 * A * ((A - 1) - s * (A + 1) * cs),
             A * ((A + 1) - s * (A - 1) * cs - sq)]
        a = [(A + 1) + s * (A - 1) * cs + sq, -s * 2 * ((A - 1) + s * (A + 1) * cs),
             (A + 1) + s * (A - 1) * cs - sq]
    else:
        raise ValueError("unknown filter kind %r" % kind)
    b, a = np.asarray(b, dtype=np.float64), np.asarray(a, dtype=np.float64)
    return b / a[0], a / a[0]


def response(b, a, nfft):
    """Complex response of a biquad on the rfft bins of an nfft-point transform."""
    z = np.exp(-1j * TAU * np.arange(nfft // 2 + 1) / nfft)
    return (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)


def apply_filters(x, stages, sr=SR, tail=0.0):
    """Run a list of (kind, f, q, gain_db) biquads. tail (seconds) keeps that much ring-out."""
    x = np.asarray(x, dtype=np.float64)
    n = x.shape[-1]
    if n == 0 or not stages:
        return x
    keep = n + n_of(tail, sr)
    m = _fast(keep + sr // 2)
    H = np.ones(m // 2 + 1, dtype=np.complex128)
    for st in stages:
        kind, f = st[0], st[1]
        q = st[2] if len(st) > 2 and st[2] is not None else 0.7071
        g = st[3] if len(st) > 3 and st[3] is not None else 0.0
        H *= response(*rbj(kind, f, q, g, sr), nfft=m)
    return np.fft.irfft(np.fft.rfft(x, m, axis=-1) * H, m, axis=-1)[..., :keep]


def filt(x, kind, f, q=0.7071, gain_db=0.0, sr=SR, order=1, tail=0.0):
    """One biquad (12 dB/oct for low/high-pass); order=2 cascades it for 24 dB/oct."""
    return apply_filters(x, [(kind, f, q, gain_db)] * int(order), sr, tail)


def lowpass(x, f, q=0.7071, sr=SR, order=1):
    return filt(x, "lowpass", f, q, 0.0, sr, order)


def highpass(x, f, q=0.7071, sr=SR, order=1):
    return filt(x, "highpass", f, q, 0.0, sr, order)


def bandpass(x, f, q=1.0, sr=SR, order=1):
    return filt(x, "bandpass", f, q, 0.0, sr, order)


# ------------------------------------------------------------------ STFT
def _win(nfft):
    return np.sqrt(0.5 - 0.5 * np.cos(TAU * np.arange(nfft) / nfft))


def stft(x, nfft=2048, hop=None):
    """Short-time transform of a 1-D signal -> complex (frames, nfft // 2 + 1)."""
    hop = hop or nfft // 4
    x = np.asarray(x, dtype=np.float64)
    frames = 1 + int(np.ceil(len(x) / float(hop))) + nfft // hop
    buf = np.zeros(nfft + (frames - 1) * hop)
    buf[nfft:nfft + len(x)] = x
    idx = np.arange(nfft)[None, :] + hop * np.arange(frames)[:, None]
    return np.fft.rfft(buf[idx] * _win(nfft)[None, :], axis=1)


def istft(Z, n, nfft=2048, hop=None):
    hop = hop or nfft // 4
    frames = Z.shape[0]
    w = _win(nfft)
    y = np.fft.irfft(Z, nfft, axis=1) * w[None, :]
    out = np.zeros(nfft + (frames - 1) * hop)
    norm = np.zeros_like(out)
    w2 = w * w
    for i in range(frames):
        s = i * hop
        out[s:s + nfft] += y[i]
        norm[s:s + nfft] += w2
    out /= np.maximum(norm, 1e-9)
    return out[nfft:nfft + n]


def spectral_shape(x, gain_fn, sr=SR, nfft=2048):
    """Time-varying spectral gain. gain_fn(freqs (bins,), times (frames,)) -> (frames, bins)."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 2:
        return np.vstack([spectral_shape(c, gain_fn, sr, nfft)[None, :] for c in x])
    hop = nfft // 4
    Z = stft(x, nfft, hop)
    freqs = np.fft.rfftfreq(nfft, 1.0 / sr)
    times = (np.arange(Z.shape[0]) * hop - nfft / 2.0) / sr
    return istft(Z * gain_fn(freqs, times), len(x), nfft, hop)


def sweep_lowpass(x, cutoff, sr=SR, order=2, nfft=1024):
    """Low-pass whose cutoff moves. cutoff: callable t(seconds array) -> Hz, or an array over time."""
    n = np.asarray(x).shape[-1]

    def gain(freqs, times):
        if callable(cutoff):
            fc = np.asarray(cutoff(np.clip(times, 0, None)), dtype=np.float64)
        else:
            c = np.asarray(cutoff, dtype=np.float64)
            fc = np.interp(np.clip(times, 0, None) * sr, np.linspace(0, n, len(c)), c)
        fc = np.clip(fc, 20.0, 0.49 * sr)
        return 1.0 / np.sqrt(1.0 + (freqs[None, :] / fc[:, None]) ** (2 * order))
    return spectral_shape(x, gain, sr, nfft)


# ------------------------------------------------------------------ envelopes
def fade(x, fade_in=0.0, fade_out=0.0, sr=SR):
    """Linear fade-in, squared fade-out (as the old kit did). Returns a copy."""
    a = np.array(x, dtype=np.float64)
    n = a.shape[-1]
    i, o = min(n, n_of(fade_in, sr)), min(n, n_of(fade_out, sr))
    if i:
        a[..., :i] *= np.linspace(0.0, 1.0, i)
    if o:
        a[..., n - o:] *= np.linspace(1.0, 0.0, o) ** 2
    return a


def declick(x, ms=2.0, sr=SR):
    """Tiny fades at both ends so a clip never starts or stops on a step."""
    a = np.array(x, dtype=np.float64)
    k = min(a.shape[-1] // 2, n_of(ms / 1000.0, sr))
    if k > 1:
        r = np.linspace(0.0, 1.0, k)
        a[..., :k] *= r
        a[..., -k:] *= r[::-1]
    return a


def adsr(n, attack=0.005, decay=0.1, sustain=0.7, release=0.1, gate=None, sr=SR):
    """n-sample ADSR. gate = seconds the note is held (default: until release has to start)."""
    a, d, r = n_of(attack, sr), n_of(decay, sr), n_of(release, sr)
    g = n - r if gate is None else min(n, n_of(gate, sr))
    g = max(g, 1)
    t = np.arange(g, dtype=np.float64)
    env = np.where(t < a, t / max(a, 1), sustain + (1.0 - sustain) * np.exp(-(t - a) / max(d / 4.0, 1.0)))
    out = np.zeros(n)
    out[:g] = env
    if n > g:
        last = env[-1]
        k = np.arange(n - g, dtype=np.float64)
        out[g:] = last * np.exp(-k / max(r / 5.0, 1.0)) * np.clip(1.0 - k / max(n - g, 1), 0.0, 1.0) ** 0.5
    return out


def exp_env(n, decay, sr=SR, attack=0.0):
    """Exponential decay with time constant `decay` seconds and an optional linear attack."""
    t = np.arange(n, dtype=np.float64) / sr
    e = np.exp(-t / max(decay, 1e-5))
    if attack > 0:
        e *= np.minimum(t / attack, 1.0)
    return e


def trim(x, threshold=1e-3):
    """Cut leading and trailing samples below `threshold`. All-silent input comes back empty
    (the old kit raised IndexError here)."""
    x = np.asarray(x)
    m = np.abs(x) if x.ndim == 1 else np.max(np.abs(x), axis=0)
    idx = np.nonzero(m > threshold)[0]
    if len(idx) == 0:
        return x[..., :0]
    return x[..., idx[0]:idx[-1] + 1]


def reverse(x, threshold=1e-3):
    """Reverse a one-shot after trimming silence, so the swell ends where you place its end."""
    return trim(x, threshold)[..., ::-1].copy()


# ------------------------------------------------------------------ pitch / rate
def resample(x, ratio, sr=SR):
    """Play back `ratio` times faster (pitch up for ratio > 1). Cubic interpolation, with a
    low-pass first when pitching up so the fold-over stays out."""
    x = np.asarray(x, dtype=np.float64)
    if abs(ratio - 1.0) < 1e-9 or x.shape[-1] < 4:
        return x.copy()
    if ratio > 1.02:
        x = apply_filters(x, [("lowpass", 0.45 * sr / ratio, 0.7071, 0.0)] * 2, sr)
    n = x.shape[-1]
    m = max(1, int(np.floor((n - 1) / ratio)) + 1)
    pos = np.arange(m) * ratio
    i = np.floor(pos).astype(np.int64)
    f = pos - i
    i0, i1 = np.clip(i - 1, 0, n - 1), np.clip(i, 0, n - 1)
    i2, i3 = np.clip(i + 1, 0, n - 1), np.clip(i + 2, 0, n - 1)
    p0, p1, p2, p3 = x[..., i0], x[..., i1], x[..., i2], x[..., i3]
    return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)))


def change_sr(x, sr_in, sr_out):
    """Sample-rate conversion by spectrum truncation / zero-padding (band-limited)."""
    x = np.asarray(x, dtype=np.float64)
    if sr_in == sr_out or x.shape[-1] == 0:
        return x.astype(np.float32)
    n = x.shape[-1]
    m = int(round(n * float(sr_out) / sr_in))
    X = np.fft.rfft(x, axis=-1)
    k = m // 2 + 1
    Y = np.zeros(x.shape[:-1] + (k,), dtype=np.complex128)
    c = min(k, X.shape[-1])
    Y[..., :c] = X[..., :c]
    return (np.fft.irfft(Y, m, axis=-1) * (m / float(n))).astype(np.float32)


# ------------------------------------------------------------------ colour
def drive(x, amount=0.5):
    """tanh saturation; amount 0..1, level-compensated."""
    k = 1.0 + 8.0 * max(0.0, amount)
    return np.tanh(k * np.asarray(x, dtype=np.float64)) / np.tanh(k)


def crush(x, bits=8, rate=None, sr=SR):
    """Bit-depth and (optionally) sample-rate reduction."""
    x = np.asarray(x, dtype=np.float64)
    q = 2.0 ** (bits - 1)
    y = np.round(x * q) / q
    if rate and rate < sr:
        step = max(1, int(round(sr / float(rate))))
        idx = (np.arange(y.shape[-1]) // step) * step
        y = y[..., idx]
    return y


def pan(x, p=0.0):
    """Constant-power pan of a mono signal, or balance of a stereo one. p in -1..1."""
    p = float(np.clip(p, -1.0, 1.0))
    ang = (p + 1.0) * np.pi / 4.0
    l, r = np.cos(ang), np.sin(ang)
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        return np.vstack([x * l, x * r])
    k = np.sqrt(2.0)
    return np.vstack([x[0] * min(1.0, l * k), x[1] * min(1.0, r * k)])


def width(x, w=1.0):
    """Mid/side width: 0 = mono, 1 = unchanged, > 1 = wider."""
    x = stereo(x).astype(np.float64)
    m, s = (x[0] + x[1]) / 2.0, (x[0] - x[1]) / 2.0 * w
    return np.vstack([m + s, m - s])


# ------------------------------------------------------------------ space
def convolve(x, ir):
    """FFT convolution along time; output length n + len(ir) - 1."""
    x, ir = np.asarray(x, dtype=np.float64), np.asarray(ir, dtype=np.float64)
    m = x.shape[-1] + ir.shape[-1] - 1
    f = _fast(m)
    return np.fft.irfft(np.fft.rfft(x, f, axis=-1) * np.fft.rfft(ir, f, axis=-1), f, axis=-1)[..., :m]


def reverb_ir(seconds=1.8, damp=0.5, predelay=0.012, seed=1, sr=SR):
    """Synthetic stereo room: decorrelated noise with a 60 dB decay of `seconds`, highs dying
    faster as `damp` goes 0 -> 1."""
    n = n_of(seconds * 1.15, sr)
    t = np.arange(n) / float(sr)
    noise = rs(seed).standard_normal((2, n))
    split = 3200.0 - 2000.0 * damp
    lo = apply_filters(noise, [("lowpass", split, 0.7071, 0.0)], sr)
    hi = noise - lo
    ir = lo * 10.0 ** (-3.0 * t / seconds) + hi * 10.0 ** (-3.0 * t / (seconds * (1.0 - 0.8 * damp) + 1e-3))
    ir *= np.minimum(t / 0.004, 1.0)
    ir = apply_filters(ir, [("highpass", 120.0, 0.7071, 0.0)], sr)
    ir /= np.sqrt(np.sum(ir ** 2, axis=1, keepdims=True)) + 1e-12
    pre = n_of(predelay, sr)
    return np.pad(ir, ((0, 0), (pre, 0)))


def reverb(x, seconds=1.8, damp=0.5, wet=0.25, predelay=0.012, seed=1, sr=SR, tail=True, ir=None):
    """Convolution reverb. wet = level of the reverb relative to the dry signal (dry stays at 1;
    wet=1 with dry removed is `reverb(...)-x` if you need a pure send). tail=False crops to len(x)."""
    x = stereo(x).astype(np.float64)
    ir = reverb_ir(seconds, damp, predelay, seed, sr) if ir is None else ir
    w = convolve(x, ir) * 0.35
    out = wet * w
    out[:, :x.shape[1]] += x
    return out if tail else out[:, :x.shape[1]]


def delay(x, time=0.25, feedback=0.35, wet=0.3, tone=4500.0, pingpong=True, sr=SR, tail=True):
    """Feedback delay; each repeat is darker. pingpong alternates sides."""
    x = stereo(x).astype(np.float64)
    d = max(1, n_of(time, sr))
    taps = []
    g, k = 1.0, 1
    while g * feedback ** 0 > 1e-3 and k <= 48:
        g = feedback ** (k - 1)
        if g < 1e-3:
            break
        taps.append((k * d, g, k))
        k += 1
    total = x.shape[1] + (taps[-1][0] if taps else 0)
    out = np.zeros((2, total))
    rep = x
    for off, g, k in taps:
        rep = apply_filters(rep, [("lowpass", tone, 0.7071, 0.0)], sr) if tone else rep
        r = rep[::-1] if (pingpong and k % 2 == 0) else rep
        if pingpong:
            r = np.vstack([r[0] * (1.0 if k % 2 else 0.35), r[1] * (0.35 if k % 2 else 1.0)])
        out[:, off:off + x.shape[1]] += wet * g * r
    out[:, :x.shape[1]] += x
    return out if tail else out[:, :x.shape[1]]


# ------------------------------------------------------------------ dynamics
def duck_env(n, triggers, depth_db=-6.0, attack=0.004, release=0.22, sr=SR):
    """Gain curve (n,) that dips by depth_db at each trigger time and recovers over `release`."""
    g = np.ones(n)
    t = np.arange(n) / float(sr)
    lo = db(depth_db)
    for tr in triggers:
        dt = t - tr
        dip = np.where(dt >= 0, np.exp(-dt / max(release / 3.0, 1e-4)),
                       np.clip(1.0 + dt / max(attack, 1e-4), 0.0, 1.0))
        g = np.minimum(g, 1.0 - (1.0 - lo) * dip)
    return g


def oversample(x, factor=4, chunk=1 << 17, guard=256):
    """Exact band-limited interpolation (zero-padded spectrum), done in overlapping chunks.
    (channels, n) -> (channels, factor * n)."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    ch, n = x.shape
    out = np.empty((ch, n * factor))
    pos = 0
    while pos < n:
        a, b = max(0, pos - guard), min(n, pos + chunk + guard)
        seg = x[:, a:b]
        m = _fast(seg.shape[1] + 2 * guard)
        buf = np.zeros((ch, m))
        buf[:, guard:guard + seg.shape[1]] = seg
        X = np.fft.rfft(buf, axis=1)
        Y = np.zeros((ch, m * factor // 2 + 1), dtype=np.complex128)
        Y[:, :X.shape[1]] = X
        Y[:, X.shape[1] - 1] *= 0.5                       # the old Nyquist bin is shared
        y = np.fft.irfft(Y, m * factor, axis=1) * factor
        s0 = (guard + pos - a) * factor
        k = min(chunk, n - pos) * factor
        out[:, pos * factor:pos * factor + k] = y[:, s0:s0 + k]
        pos += chunk
    return out


def peak_envelope(x, true=True):
    """Per-sample peak across channels; with true=True it covers the 4x-oversampled (inter-sample)
    values on both sides of each sample."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    env = np.max(np.abs(x), axis=0)
    if true and x.shape[1] > 16:
        e = np.max(np.abs(oversample(x, 4)), axis=0).reshape(-1, 4).max(axis=1)
        prev = np.concatenate([e[:1], e[:-1]])
        env = np.maximum(env, np.maximum(e, prev))
    return env


def true_peak_db(x):
    """Inter-sample peak in dBTP (4x oversampling, as BS.1770 asks)."""
    x = np.asarray(x)
    if x.size == 0:
        return -240.0
    return float(to_db(np.max(peak_envelope(x, True))))


def limiter(x, ceiling_db=-1.0, lookahead=0.005, release=0.12, sr=SR, true_peak=True, margin_db=0.1):
    """Look-ahead brickwall limiter. Gain reduction ramps in (linear in dB) over `lookahead` before
    each over and recovers over `release`. Changing gain can create new inter-sample peaks, so the
    result is measured again and corrected; the (true) peak ends at or below ceiling - margin."""
    x = np.asarray(x, dtype=np.float64)
    shape1 = x.ndim == 1
    if shape1:
        x = x[None, :]
    n = x.shape[1]
    if n == 0:
        return x[0] if shape1 else x
    target = ceiling_db - margin_db
    idx = np.arange(n, dtype=np.float64)
    r_step = 12.0 / max(1.0, release * sr)
    for _ in range(3):
        need = np.maximum(to_db(peak_envelope(x, true_peak)) - target, 0.0)   # dB of reduction wanted
        if need.max() <= 0.0:
            break
        a_step = float(need.max()) / max(1.0, lookahead * sr) if lookahead > 0 else 1e9
        rel = np.maximum.accumulate(need + r_step * idx) - r_step * idx
        att = np.maximum.accumulate((need - a_step * idx)[::-1])[::-1] + a_step * idx
        x = x * db(-np.maximum(np.maximum(rel, att), 0.0))[None, :]
    over = (true_peak_db(x) if true_peak else float(to_db(peak(x)))) - target
    if over > 0.0:
        x = x * db(-over)
    return x[0] if shape1 else x


def crossfade_loop(x, xfade=0.25, sr=SR):
    """Make a seamless loop: the last `xfade` seconds are folded into the head with an
    equal-power crossfade. Output is shorter by xfade."""
    x = np.asarray(x, dtype=np.float64)
    k = min(x.shape[-1] // 2, n_of(xfade, sr))
    if k < 2:
        return x.copy()
    a = np.sqrt(np.linspace(0.0, 1.0, k))
    body = x[..., :x.shape[-1] - k].copy()
    body[..., :k] = body[..., :k] * a + x[..., -k:] * a[::-1]
    return body
