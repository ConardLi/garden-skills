"""WAV read / write with numpy (tier 1). PCM 8/16/24/32-bit and 32/64-bit float, including
WAVE_FORMAT_EXTENSIBLE. Anything else (mp3, ogg, flac, m4a) is decoded through ffmpeg.

Audio arrays are float32, shape (channels, samples), nominal range -1..1.
"""
import os
import struct

import numpy as np

from . import SR


def _native(path):
    with open(str(path), "rb") as fh:
        data = fh.read()
    if data[:4] not in (b"RIFF", b"RF64") or data[8:12] != b"WAVE":
        raise ValueError("not a RIFF/WAVE file")
    pos, fmt, body = 12, None, None
    while pos + 8 <= len(data):
        cid, size = data[pos:pos + 4], struct.unpack_from("<I", data, pos + 4)[0]
        start = pos + 8
        if cid == b"fmt ":
            fmt = data[start:start + size]
        elif cid == b"data":
            if size == 0xFFFFFFFF or start + size > len(data):
                size = len(data) - start
            body = data[start:start + size]
            break
        pos = start + size + (size & 1)
    if fmt is None or body is None:
        raise ValueError("missing fmt or data chunk")
    tag, ch, sr, _, align, bits = struct.unpack_from("<HHIIHH", fmt)
    if tag == 0xFFFE and len(fmt) >= 26:
        tag = struct.unpack_from("<H", fmt, 24)[0]
    width = bits // 8
    n = len(body) // (width * ch) * ch
    raw = body[:n * width]
    if tag == 3 and bits in (32, 64):
        x = np.frombuffer(raw, dtype="<f4" if bits == 32 else "<f8").astype(np.float32)
    elif tag == 1 and bits == 8:
        x = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif tag == 1 and bits == 16:
        x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif tag == 1 and bits == 24:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
        v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
        v = np.where(v >= 1 << 23, v - (1 << 24), v)
        x = v.astype(np.float32) / 8388608.0
    elif tag == 1 and bits == 32:
        x = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        raise ValueError("unsupported WAV encoding (tag %d, %d bits)" % (tag, bits))
    return np.ascontiguousarray(x.reshape(-1, ch).T), sr


def read(path, sr=None, channels=None):
    """Read an audio file -> (audio (channels, n) float32, sample_rate).

    sr / channels, when given, convert on the way in (mono is duplicated, stereo is averaged)."""
    path = str(path)
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    audio = rate = None
    try:
        audio, rate = _native(path)
    except (ValueError, struct.error):
        from . import ff
        info = ff.probe(path)
        rate = sr or info["sample_rate"] or SR
        ch = channels or min(info["channels"] or 2, 2)
        raw = ff.decode_raw(path, sample_rate=rate, channels=ch)
        audio = np.frombuffer(raw, dtype="<f4").reshape(-1, ch).T.astype(np.float32)
    if channels and audio.shape[0] != channels:
        if channels == 1:
            audio = audio.mean(axis=0, keepdims=True)
        elif audio.shape[0] == 1:
            audio = np.repeat(audio, channels, axis=0)
        else:
            audio = audio[:channels]
    if sr and rate != sr:
        from .dsp import change_sr
        audio, rate = change_sr(audio, rate, sr), sr
    return np.ascontiguousarray(audio, dtype=np.float32), int(rate)


def write(path, audio, sr=SR, bits=24, dither_seed=None):
    """Write (channels, n) or (n,) float audio as WAV. bits: 16, 24 (default) or 32 (float).

    Values are clipped to full scale; check the peak before writing if that matters."""
    x = np.asarray(audio, dtype=np.float64)
    if x.ndim == 1:
        x = x[None, :]
    if x.ndim != 2 or x.shape[0] > 8:
        raise ValueError("audio must be (channels, samples)")
    if not np.isfinite(x).all():
        raise ValueError("audio contains NaN or infinity")
    ch, n = x.shape
    inter = x.T.reshape(-1)
    if bits == 32:
        payload, tag = inter.astype("<f4").tobytes(), 3
    elif bits == 24:
        v = np.round(np.clip(inter, -1.0, 1.0 - 2.0 ** -23) * 8388608.0).astype("<i4")
        payload, tag = v.view(np.uint8).reshape(-1, 4)[:, :3].tobytes(), 1
    elif bits == 16:
        if dither_seed is not None:
            r = np.random.RandomState(dither_seed)
            inter = inter + (r.random_sample(inter.shape) - r.random_sample(inter.shape)) / 32768.0
        payload = np.round(np.clip(inter, -1.0, 1.0 - 2.0 ** -15) * 32768.0).astype("<i2").tobytes()
        tag = 1
    else:
        raise ValueError("bits must be 16, 24 or 32")
    width = bits // 8
    path = str(path)
    d = os.path.dirname(os.path.abspath(path))
    os.makedirs(d, exist_ok=True)
    head = struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + len(payload), b"WAVE", b"fmt ", 16, tag, ch,
                       int(sr), int(sr) * ch * width, ch * width, bits, b"data", len(payload))
    tmp = path + ".part"
    with open(tmp, "wb") as fh:
        fh.write(head)
        fh.write(payload)
        if len(payload) & 1:
            fh.write(b"\0")
    os.replace(tmp, path)
    return path
