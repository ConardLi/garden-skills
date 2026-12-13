"""Pictures without matplotlib (tier 1): a PNG writer, a waveform and a log-frequency
spectrogram with beat lines and labels. An agent cannot listen, but it can read these.
"""
import struct
import zlib

import numpy as np

from . import SR

_GLYPH = {
    "0": ["111", "101", "101", "101", "111"], "1": ["010", "110", "010", "010", "111"],
    "2": ["111", "001", "111", "100", "111"], "3": ["111", "001", "111", "001", "111"],
    "4": ["101", "101", "111", "001", "001"], "5": ["111", "100", "111", "001", "111"],
    "6": ["111", "100", "111", "101", "111"], "7": ["111", "001", "010", "010", "010"],
    "8": ["111", "101", "111", "101", "111"], "9": ["111", "101", "111", "001", "111"],
    ".": ["000", "000", "000", "000", "010"], "-": ["000", "000", "111", "000", "000"],
    "k": ["100", "101", "110", "101", "101"], "s": ["011", "100", "010", "001", "110"],
    " ": ["000", "000", "000", "000", "000"], "d": ["001", "001", "111", "101", "111"],
    "B": ["110", "101", "110", "101", "110"], "H": ["101", "101", "111", "101", "101"],
    "z": ["000", "111", "010", "100", "111"], ":": ["000", "010", "000", "010", "000"],
}

# magma-like ramp: black -> purple -> red -> orange -> pale yellow
_RAMP = np.array([[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66],
                  [245, 125, 21], [250, 193, 39], [252, 253, 191]], dtype=np.float64)


def write_png(path, rgb):
    """rgb: uint8 array (height, width, 3)."""
    rgb = np.ascontiguousarray(rgb, dtype=np.uint8)
    h, w, _ = rgb.shape
    raw = np.concatenate([np.zeros((h, 1), dtype=np.uint8), rgb.reshape(h, w * 3)], axis=1).tobytes()

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    with open(str(path), "wb") as fh:
        fh.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) +
                 chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))
    return str(path)


def text(img, x, y, s, color=(255, 255, 255), scale=2):
    for ch in str(s):
        g = _GLYPH.get(ch)
        if g is not None:
            for r, row in enumerate(g):
                for c, bit in enumerate(row):
                    if bit == "1":
                        y0, x0 = y + r * scale, x + c * scale
                        if 0 <= y0 < img.shape[0] - scale and 0 <= x0 < img.shape[1] - scale:
                            img[y0:y0 + scale, x0:x0 + scale] = color
        x += 4 * scale
    return img


def colormap(v):
    """v in 0..1 -> uint8 RGB."""
    v = np.clip(v, 0.0, 1.0) * (len(_RAMP) - 1)
    i = np.minimum(v.astype(np.int64), len(_RAMP) - 2)
    f = (v - i)[..., None]
    return (_RAMP[i] * (1.0 - f) + _RAMP[i + 1] * f).astype(np.uint8)


def _nice_step(dur, target=10):
    for s in (0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300):
        if dur / s <= target:
            return s
    return 600


def overview(path, audio, sr=SR, bpm=None, marks=None, width=1200, wave_h=150, spec_h=330,
             fmin=30.0, fmax=16000.0, floor_db=-96.0):
    """Waveform (top) and log-frequency spectrogram (bottom) with a time axis.

    bpm draws beat lines (every 4th brighter); marks = {label_or_index: seconds} draws green lines.
    Returns the path."""
    x = np.asarray(audio, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    n = x.shape[1]
    dur = n / float(sr)
    left, bottom = 44, 16
    W, H = left + width, wave_h + spec_h + bottom + 4
    img = np.full((H, W, 3), 18, dtype=np.uint8)

    # waveform: min / max of the loudest channel per column
    m = x[np.argmax(np.max(np.abs(x), axis=1))] if n else np.zeros(1)
    edges = np.linspace(0, max(n, 1), width + 1).astype(np.int64)
    mid = wave_h // 2
    img[mid, left:] = (60, 60, 60)
    for c in range(width):
        seg = m[edges[c]:max(edges[c] + 1, edges[c + 1])]
        if seg.size == 0:
            continue
        hi, lo = float(seg.max()), float(seg.min())
        y0 = int(round(mid - np.clip(hi, -1, 1) * (mid - 2)))
        y1 = int(round(mid - np.clip(lo, -1, 1) * (mid - 2)))
        img[y0:y1 + 1, left + c] = (235, 90, 90) if max(abs(hi), abs(lo)) >= 0.999 else (120, 200, 255)
    for lvl, lab in ((1.0, "0"), (0.5, "-6")):
        for sgn in (1, -1):
            yy = int(round(mid - sgn * lvl * (mid - 2)))
            img[yy, left:left + width:4] = (70, 70, 70)
        text(img, 2, int(round(mid - lvl * (mid - 2))), lab, (150, 150, 150), 2)

    # spectrogram
    top = wave_h + 4
    mono = x.mean(axis=0)
    nfft = 2048 if n >= 2048 else max(64, 1 << int(np.log2(max(n, 64))))
    hop = max(1, int(np.ceil(max(n - nfft, 1) / float(width))))
    frames = max(1, 1 + int(np.ceil(max(n - nfft, 0) / float(hop))))
    buf = np.zeros(nfft + (frames - 1) * hop)
    buf[:min(n, len(buf))] = mono[:len(buf)]
    idx = np.arange(nfft)[None, :] + hop * np.arange(frames)[:, None]
    win = np.hanning(nfft)
    S = np.abs(np.fft.rfft(buf[idx] * win[None, :], axis=1)) / (np.sum(win) / 2.0)
    freqs = np.fft.rfftfreq(nfft, 1.0 / sr)
    fmax = min(fmax, sr / 2.0)
    rows = fmin * (fmax / fmin) ** (np.arange(spec_h) / float(spec_h - 1))
    bins = np.clip(np.searchsorted(freqs, rows), 1, len(freqs) - 1)
    # take the max over the bins each row covers so thin partials stay visible
    nxt = np.clip(np.concatenate([bins[1:], [bins[-1] + 1]]), bins + 1, len(freqs))
    P = np.stack([S[:, a:b].max(axis=1) for a, b in zip(bins, nxt)], axis=1)       # (frames, rows)
    db = 20.0 * np.log10(P + 1e-9)
    cols = np.clip((np.arange(width) * (frames / float(width))).astype(np.int64), 0, frames - 1)
    pic = colormap((db[cols].T[::-1] - floor_db) / -floor_db)                         # (rows, width, 3)
    img[top:top + spec_h, left:left + width] = pic
    for f, lab in ((100, "100"), (1000, "1k"), (10000, "10k")):
        if fmin < f < fmax:
            yy = top + spec_h - 1 - int(round(np.log(f / fmin) / np.log(fmax / fmin) * (spec_h - 1)))
            img[yy, left:left + width:6] = (90, 90, 90)
            text(img, 2, yy - 5, lab, (170, 170, 170), 2)

    # time axis, beats, marks
    def col(t):
        return left + int(round(t / max(dur, 1e-9) * (width - 1)))
    step = _nice_step(dur)
    t = 0.0
    while t <= dur + 1e-9:
        c = col(t)
        img[top + spec_h:top + spec_h + 4, c] = (200, 200, 200)
        text(img, min(c + 2, W - 40), top + spec_h + 5, ("%g" % t) + "s", (170, 170, 170), 2)
        t += step
    if bpm:
        beat, i = 60.0 / bpm, 0
        while i * beat < dur:
            c = col(i * beat)
            colr = np.array((255, 255, 255) if i % 4 == 0 else (0, 200, 200), dtype=np.float64)
            for a, b in ((0, wave_h), (top, top + spec_h)):
                img[a:b, c] = (img[a:b, c] * 0.55 + colr * 0.45).astype(np.uint8)
            i += 1
    for label, tm in (marks or {}).items():
        if 0 <= tm <= dur:
            c = col(tm)
            img[0:wave_h, c] = (90, 255, 120)
            img[top:top + spec_h, c] = (90, 255, 120)
            text(img, min(c + 3, W - 60), 3, str(label)[:10], (90, 255, 120), 2)
    return write_png(path, img)
