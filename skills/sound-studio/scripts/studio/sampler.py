"""SFZ instruments without a plugin (tier 1): a parser and a small sample player.

Covers what the free orchestral libraries (VSCO 2 CE, VCSL) actually use: key and velocity
ranges, pitch_keycenter, tune/transpose, volume, pan, offset, default_path, #include/#define,
round robin (seq_length/seq_position), one-shot regions, and an attack/release envelope.
Filters, LFOs and loop points are not implemented; sfizz (tier 2) plays those.

`parse()` and `keymap()` need only the standard library; rendering needs numpy.
"""
import os
import re

_HEADERS = ("control", "global", "master", "group", "region")
_TOKEN = re.compile(r"<(\w+)>|([A-Za-z_]\w*)=(.*?)(?=\s+[A-Za-z_]\w*=|\s*<\w+>|\s*$)")
_NOTE = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}


class SfzError(ValueError):
    pass


def _key(v):
    v = str(v).strip()
    try:
        return int(float(v))
    except ValueError:
        m = re.match(r"^([a-gA-G])([#b]?)(-?\d+)$", v)
        if not m:
            raise SfzError("bad key value %r" % v)
        return 12 * (int(m.group(3)) + 1) + _NOTE[m.group(1).lower()] + {"#": 1, "b": -1, "": 0}[m.group(2)]


def _num(d, k, default):
    try:
        return float(d[k]) if k in d else default
    except ValueError:
        return default


def _read(path, defines, depth=0):
    if depth > 8:
        raise SfzError("#include nesting too deep at %s" % path)
    with open(path, "r", errors="ignore") as fh:
        text = fh.read()
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    lines = []
    for line in text.splitlines():
        line = re.sub(r"//.*$", "", line).strip()
        if not line:
            continue
        m = re.match(r'#define\s+(\$\w+)\s+(\S+)', line)
        if m:
            defines[m.group(1)] = m.group(2)
            continue
        m = re.match(r'#include\s+"([^"]+)"', line)
        if m:
            inc = os.path.normpath(os.path.join(os.path.dirname(path), m.group(1).replace("\\", "/")))
            if os.path.isfile(inc):
                lines += _read(inc, defines, depth + 1)
            continue
        for k in sorted(defines, key=len, reverse=True):
            line = line.replace(k, defines[k])
        lines.append(line)
    return lines


def _find_file(root, rel):
    """Resolve a sample path, tolerating case differences (libraries are authored on Windows)."""
    p = os.path.normpath(os.path.join(root, rel))
    if os.path.isfile(p):
        return p
    cur = root
    for part in rel.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            cur = os.path.dirname(cur)
            continue
        try:
            names = os.listdir(cur)
        except OSError:
            return p
        hit = [x for x in names if x.lower() == part.lower()]
        if not hit:
            return p
        cur = os.path.join(cur, hit[0])
    return cur


def parse(path):
    """Read an .sfz -> list of region dicts (inherited opcodes merged; numeric fields decoded)."""
    path = os.path.abspath(os.path.expanduser(str(path)))
    if not os.path.isfile(path):
        raise SfzError("no such SFZ file: %s" % path)
    scopes = dict((h, {}) for h in _HEADERS)
    current = None
    regions = []

    def flush():
        if current == "region" and "sample" in scopes["region"]:
            r = {}
            for h in ("global", "master", "group", "region"):
                r.update(scopes[h])
            r["_default_path"] = scopes["control"].get("default_path", "")
            regions.append(r)

    for line in _read(path, {}):
        for m in _TOKEN.finditer(line):
            if m.group(1):
                flush()
                current = m.group(1).lower()
                if current in scopes:
                    scopes[current] = {}
                    order = ("global", "master", "group", "region")
                    if current in order:
                        for lower in order[order.index(current) + 1:]:
                            scopes[lower] = {}
                continue
            if current in scopes:
                scopes[current][m.group(2).lower()] = m.group(3).strip()
    flush()

    root = os.path.dirname(path)
    out = []
    for r in regions:
        if r.get("trigger", "attack") != "attack":
            continue                                     # release / legato samples are not played
        rel = (r["_default_path"] + r["sample"]).replace("\\", "/")
        if "key" in r:
            lo = hi = center = _key(r["key"])
        else:
            lo, hi = _key(r.get("lokey", 0)), _key(r.get("hikey", 127))
            center = 60
        if "pitch_keycenter" in r:
            center = _key(r["pitch_keycenter"])
        out.append({
            "sample": _find_file(root, rel), "sample_rel": rel,
            "lokey": lo, "hikey": hi, "center": center,
            "lovel": int(_num(r, "lovel", 0)), "hivel": int(_num(r, "hivel", 127)),
            "volume": _num(r, "volume", 0.0), "pan": _num(r, "pan", 0.0),
            "tune": _num(r, "tune", 0.0) + 100.0 * _num(r, "transpose", 0.0),
            "keytrack": _num(r, "pitch_keytrack", 100.0),
            "offset": int(_num(r, "offset", 0)), "end": int(_num(r, "end", 0)),
            "attack": _num(r, "ampeg_attack", 0.001), "release": max(_num(r, "ampeg_release", 0.05), 0.005),
            "veltrack": _num(r, "amp_veltrack", 100.0),
            "one_shot": r.get("loop_mode", "") == "one_shot",
            "seq_length": int(_num(r, "seq_length", 1)), "seq_position": int(_num(r, "seq_position", 1)),
            "lorand": _num(r, "lorand", 0.0), "hirand": _num(r, "hirand", 1.0),
        })
    if not out:
        raise SfzError("no playable regions in %s" % path)
    return out


def keymap(path):
    """Rows (keys, velocities, sample file name) for every region: which key plays what."""
    rows = []
    for r in parse(path):
        keys = str(r["lokey"]) if r["lokey"] == r["hikey"] else "%d-%d" % (r["lokey"], r["hikey"])
        rows.append((keys, "%d-%d" % (max(1, r["lovel"]), r["hivel"]), os.path.basename(r["sample"]),
                     os.path.isfile(r["sample"])))
    return rows


def key_range(path):
    rs_ = parse(path)
    return min(r["lokey"] for r in rs_), max(r["hikey"] for r in rs_)


class SfzInstrument(object):
    """Plays note lists [(midi, start_s, length_s, velocity)] from an .sfz with numpy."""
    engine = "sampler"

    def __init__(self, path):
        self.path = os.path.abspath(os.path.expanduser(str(path)))
        self.regions = parse(self.path)
        self.spec = self.path
        self._samples = {}
        self._seq = {}

    def _sample(self, file):
        if file not in self._samples:
            from . import wav
            if not os.path.isfile(file):
                raise SfzError("sample file missing: %s (download the samples, not only the .sfz)" % file)
            self._samples[file] = wav.read(file)
        return self._samples[file]

    def _pick(self, pitch, vel):
        hits = [r for r in self.regions if r["lokey"] <= pitch <= r["hikey"] and r["lovel"] <= vel <= r["hivel"]]
        if not hits:
            return []
        length = max(r["seq_length"] for r in hits)
        if length > 1:
            count = self._seq.get(pitch, 0)
            self._seq[pitch] = count + 1
            pos = count % length + 1
            hits = [r for r in hits if r["seq_length"] == 1 or r["seq_position"] == pos]
        if any(r["lorand"] > 0.0 or r["hirand"] < 1.0 for r in hits):
            count = self._seq.get(("rand", pitch), 0)
            self._seq[("rand", pitch)] = count + 1
            x = ((count * 0.6180339887) % 1.0)               # deterministic, evenly spread
            hits = [r for r in hits if r["lorand"] <= x < r["hirand"] or (r["hirand"] >= 1.0 and x >= r["lorand"])]
        return hits

    def render(self, notes, tail=2.0, sr=None):
        import numpy as np
        from . import SR, dsp
        sr = sr or SR
        notes = list(notes)
        if not notes:
            raise ValueError("At least one note is required")
        self._seq = {}
        end = max(s + l for _, s, l, _ in notes)
        out = np.zeros((2, int(round((end + tail) * sr))))
        played = 0
        for pitch, start, length, vel in sorted(notes, key=lambda n: n[1]):
            if not (0 <= pitch <= 127 and 1 <= vel <= 127 and start >= 0 and length > 0):
                raise ValueError("Invalid note; use MIDI pitch 0..127 and velocity 1..127")
            for r in self._pick(int(pitch), int(vel)):
                audio, ssr = self._sample(r["sample"])
                semis = (pitch - r["center"]) * r["keytrack"] / 100.0 + r["tune"] / 100.0
                ratio = 2.0 ** (semis / 12.0) * ssr / float(sr)
                hold = audio.shape[1] / float(ssr) if r["one_shot"] else length
                want = int((hold + r["release"] * 1.2 + 0.05) * sr * ratio) + 8
                stop = r["end"] if r["end"] > r["offset"] else audio.shape[1]
                src = dsp.stereo(audio[:, r["offset"]:min(stop, r["offset"] + want)]).astype(np.float64)
                if src.shape[1] < 2:
                    continue
                v = dsp.resample(src, ratio, sr)
                n = v.shape[1]
                t = np.arange(n) / float(sr)
                env = np.minimum(t / max(r["attack"], 1e-4), 1.0)
                if not r["one_shot"]:
                    env = env * np.where(t < length, 1.0, np.exp(-6.9 * (t - length) / r["release"]))
                gain = 10.0 ** (r["volume"] / 20.0)
                track = r["veltrack"] / 100.0
                gain *= (1.0 - track) + track * (vel / 127.0) ** 2
                v = v * env * gain
                if r["pan"]:
                    v = dsp.pan(v, r["pan"] / 100.0)
                s = int(round(start * sr))
                k = min(n, out.shape[1] - s)
                if k > 0:
                    out[:, s:s + k] += v[:, :k]
                    played += 1
        if not played:
            lo, hi = key_range(self.path)
            raise RuntimeError("Silent render: no region covers these notes (keys %d-%d are mapped; see sfzmap)" % (lo, hi))
        return out
