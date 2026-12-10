"""Mix files with ffmpeg from a JSON description. Standard library only (tier 0).

The description is data, not a shell line: every number is validated, every file is an ffmpeg
input (never spliced into the filter graph), and the exact command is returned so it can be
shown, saved in a receipt and re-run by hand.

    {"sample_rate": 48000, "tracks": [
        {"name": "voice", "file": "voice.wav", "gain_db": 0, "highpass": 80},
        {"name": "music", "file": "bed.wav", "gain_db": -9, "duck": {"by": "voice"}, "fade_out": 2}
    ]}

Sources are never modified. The mix is written as 32-bit float WAV so nothing clips before the
master step; the report says how much headroom the bus really has.
"""
import json
import math
import os

from . import ff

SPEC_KEYS = ("sample_rate", "channels", "duration", "tracks", "bus", "note")
TRACK_KEYS = ("name", "file", "at", "start", "end", "gain_db", "pan", "mute", "highpass", "lowpass", "eq",
              "comp", "fade_in", "fade_out", "loop", "length", "automation", "duck", "note")
BUS_KEYS = ("gain_db", "highpass", "lowpass", "eq", "comp", "limiter_db")
EQ_TYPES = ("peak", "lowshelf", "highshelf", "highpass", "lowpass", "notch")


class MixError(ValueError):
    pass


def lin(db):
    return 10.0 ** (float(db) / 20.0)


def _num(v, what, lo=None, hi=None):
    try:
        x = float(v)
    except (TypeError, ValueError):
        raise MixError("%s must be a number, got %r" % (what, v))
    if not math.isfinite(x) or (lo is not None and x < lo) or (hi is not None and x > hi):
        raise MixError("%s must be within %s..%s, got %r" % (what, "" if lo is None else lo, "" if hi is None else hi, v))
    return x


def _keys(d, allowed, what):
    if not isinstance(d, dict):
        raise MixError("%s must be an object" % what)
    extra = sorted(set(d) - set(allowed))
    if extra:
        raise MixError("%s: unknown key%s %s (allowed: %s)" % (what, "s" if len(extra) > 1 else "", ", ".join(extra),
                                                             ", ".join(allowed)))


def _eq(stage, what):
    _keys(stage, ("type", "f", "gain_db", "q"), what)
    kind = stage.get("type", "peak")
    if kind not in EQ_TYPES:
        raise MixError("%s: type must be one of %s" % (what, ", ".join(EQ_TYPES)))
    f = _num(stage.get("f"), what + ".f", 10, 22000)
    g = _num(stage.get("gain_db", 0), what + ".gain_db", -24, 24)
    q = _num(stage.get("q", 1.0 if kind in ("peak", "notch") else 0.707), what + ".q", 0.1, 30)
    if kind == "peak":
        return "equalizer=f=%g:t=q:w=%g:g=%g" % (f, q, g)
    if kind in ("lowshelf", "highshelf"):
        return "%s=f=%g:t=q:w=%g:g=%g" % (kind, f, q, g)
    if kind == "notch":
        return "bandreject=f=%g:t=q:w=%g" % (f, q)
    return "%s=f=%g:p=2" % (kind, f)


def _comp(c, what, sidechain=False):
    _keys(c, ("by", "threshold_db", "ratio", "attack_ms", "release_ms", "makeup_db", "knee_db"), what)
    th = _num(c.get("threshold_db", -30 if sidechain else -18), what + ".threshold_db", -60, 0)
    ratio = _num(c.get("ratio", 6 if sidechain else 2), what + ".ratio", 1, 20)
    att = _num(c.get("attack_ms", 15 if sidechain else 20), what + ".attack_ms", 0.01, 2000)
    rel = _num(c.get("release_ms", 350 if sidechain else 200), what + ".release_ms", 0.01, 9000)
    makeup = _num(c.get("makeup_db", 0), what + ".makeup_db", 0, 36)
    knee = _num(c.get("knee_db", 9), what + ".knee_db", 0, 18)
    return "%s=threshold=%.6f:ratio=%g:attack=%g:release=%g:makeup=%.6f:knee=%.6f" % (
        "sidechaincompress" if sidechain else "acompressor", lin(th), ratio, att, rel, lin(makeup), lin(knee))


def _tone(d, what):
    """highpass / lowpass / eq / comp shared by tracks and the bus."""
    out = []
    if d.get("highpass"):
        out.append("highpass=f=%g:p=2" % _num(d["highpass"], what + ".highpass", 10, 20000))
    if d.get("lowpass"):
        out.append("lowpass=f=%g:p=2" % _num(d["lowpass"], what + ".lowpass", 20, 22000))
    for k, stage in enumerate(d.get("eq") or []):
        out.append(_eq(stage, "%s.eq[%d]" % (what, k)))
    if d.get("comp"):
        out.append(_comp(d["comp"], what + ".comp"))
    return out


def automation_expr(points, what="automation"):
    """[[t, gain_db], ...] on the mix timeline -> a volume filter that follows the line."""
    try:
        pts = sorted((_num(t, what + " time", 0), _num(g, what + " gain_db", -120, 24)) for t, g in points)
    except (TypeError, ValueError) as e:
        if isinstance(e, MixError):
            raise
        raise MixError("%s must be a list of [seconds, gain_db] pairs" % what)
    if not pts:
        raise MixError("%s is empty" % what)
    expr = "%g" % pts[-1][1]
    for (t0, g0), (t1, g1) in reversed(list(zip(pts, pts[1:]))):
        seg = "%g+(%g)*(t-%g)/%g" % (g0, g1 - g0, t0, t1 - t0) if t1 > t0 else "%g" % g1
        expr = "if(lt(t,%g),%s,%s)" % (t1, seg, expr)
    expr = "if(lt(t,%g),%g,%s)" % (pts[0][0], pts[0][1], expr)
    return "volume=volume='pow(10,(%s)/20)':eval=frame" % expr


def pan_gains(pan, mono):
    """(left, right) linear gains. Centre is unity. A mono source keeps constant power as it
    moves (so +3 dB at a hard side); a stereo source is balanced, never boosted."""
    if mono:
        th = (pan + 1.0) * math.pi / 4.0
        return math.cos(th) * math.sqrt(2.0), math.sin(th) * math.sqrt(2.0)
    return min(1.0, 1.0 - pan), min(1.0, 1.0 + pan)


def load(path):
    with open(str(path), encoding="utf-8") as f:
        try:
            return json.load(f)
        except ValueError as e:
            raise MixError("%s is not valid JSON: %s" % (path, e))


def build(spec, base=".", stems=False):
    """(inputs, graph, labels, tracks): ffmpeg input arguments, the filter graph, the output
    labels ('out' first, then one per stem) and the resolved track list."""
    _keys(spec, SPEC_KEYS, "mix")
    sr = int(_num(spec.get("sample_rate", 48000), "sample_rate", 8000, 192000))
    channels = int(_num(spec.get("channels", 2), "channels", 1, 2))
    raw = spec.get("tracks")
    if not isinstance(raw, list) or not raw:
        raise MixError("mix needs a non-empty \"tracks\" list")
    tracks, names = [], set()
    for i, t in enumerate(raw):
        _keys(t, TRACK_KEYS, "track %d" % (i + 1))
        if t.get("mute"):
            continue
        if not t.get("file"):
            raise MixError("track %d has no \"file\"" % (i + 1))
        name = str(t.get("name") or os.path.splitext(os.path.basename(str(t["file"])))[0])
        if name in names:
            raise MixError("two tracks are called '%s': give each a unique \"name\"" % name)
        names.add(name)
        path = str(t["file"]) if os.path.isabs(str(t["file"])) else os.path.join(str(base), str(t["file"]))
        tracks.append(dict(t, name=name, path=path, info=ff.probe(path)))
    if not tracks:
        raise MixError("every track is muted")
    by_name = dict((t["name"], k) for k, t in enumerate(tracks))

    inputs, graph = [], []
    for k, t in enumerate(tracks):
        what = "track '%s'" % t["name"]
        at = _num(t.get("at", 0), what + ".at", -36000, 36000)
        start = _num(t.get("start", 0), what + ".start", 0)
        if at < 0:                                    # starts before the mix: drop the head instead
            start, at = start - at, 0.0
        dur = t["info"]["duration"] or 0.0
        end = _num(t["end"], what + ".end", 0) if t.get("end") is not None else None
        if end is not None and end <= start:
            raise MixError("%s: end must be after start" % what)
        if t.get("loop"):
            if t.get("length") is None:
                raise MixError("%s: a looped track needs \"length\" (seconds)" % what)
            length = _num(t["length"], what + ".length", 0.01)
            inputs += ["-stream_loop", "-1"]
        else:
            length = (end if end is not None else dur) - start
            if t.get("length") is not None:
                length = min(length, _num(t["length"], what + ".length", 0.01))
        if length <= 0:
            raise MixError("%s: nothing left after start/end" % what)
        inputs += ["-i", t["path"]]
        t["at"], t["length"] = at, length

        chain = ["aresample=%d" % sr, "aformat=sample_fmts=fltp"]
        if start > 0 or end is not None or t.get("loop") or t.get("length") is not None:
            chain += ["atrim=start=%.6f:end=%.6f" % (start, start + length), "asetpts=PTS-STARTPTS"]
        chain += _tone(t, what)
        gain = _num(t.get("gain_db", 0), what + ".gain_db", -120, 36)
        if gain:
            chain.append("volume=%gdB" % gain)
        pan = _num(t.get("pan", 0), what + ".pan", -1, 1)
        nch = t["info"]["channels"] or 1
        gl, gr = pan_gains(pan, nch == 1)
        if nch > 2:
            chain.append("aformat=channel_layouts=stereo")
        chain.append("pan=stereo|c0=%.6f*c0|c1=%.6f*%s" % (gl, gr, "c0" if nch == 1 else "c1"))
        fi = _num(t.get("fade_in", 0), what + ".fade_in", 0)
        fo = _num(t.get("fade_out", 0), what + ".fade_out", 0)
        if fi:
            chain.append("afade=t=in:st=0:d=%.6f" % min(fi, length))
        if fo:
            fo = min(fo, length)
            chain.append("afade=t=out:st=%.6f:d=%.6f" % (length - fo, fo))
        if at > 0:
            chain.append("adelay=delays=%d:all=1" % int(round(at * 1000)))
        if t.get("automation"):
            chain.append(automation_expr(t["automation"], what + ".automation"))
        graph.append("[%d:a:0]%s[p%d]" % (k, ",".join(chain), k))

    # sidechain ducking: the key is the other track as it sits in the mix (after its own chain)
    uses = {}
    for k, t in enumerate(tracks):
        d = t.get("duck")
        if d:
            _keys(d, ("by", "threshold_db", "ratio", "attack_ms", "release_ms", "makeup_db", "knee_db"),
                  "track '%s'.duck" % t["name"])
            key = d.get("by")
            if key not in by_name:
                raise MixError("track '%s' ducks under '%s', which is not a track (tracks: %s)" % (
                    t["name"], key, ", ".join(sorted(by_name))))
            if by_name[key] == k:
                raise MixError("track '%s' cannot duck under itself" % t["name"])
            uses.setdefault(by_name[key], []).append(k)
    total = max(t["at"] + t["length"] for t in tracks)
    for k in range(len(tracks)):
        if k in uses:
            graph.append("[p%d]asplit=%d[q%d]%s" % (k, len(uses[k]) + 1, k,
                                                   "".join("[r%d_%d]" % (k, j) for j in uses[k])))
            for j in uses[k]:
                # the compressor stops when its key ends: pad the key so a short voice cannot cut the music
                graph.append("[r%d_%d]apad=whole_dur=%.6f[k%d_%d]" % (k, j, total + 1.0, k, j))
        else:
            graph.append("[p%d]anull[q%d]" % (k, k))
    for k, t in enumerate(tracks):
        d = t.get("duck")
        if d:
            # ffmpeg's sidechain compressor ends as soon as either input does and drops what it has
            # not paired up yet, so the track would lose a few tens of milliseconds of its tail at
            # random. Both inputs are padded past the end and the track is cut back to its own length.
            graph.append("[q%d]apad=whole_dur=%.6f[w%d]" % (k, total + 1.0, k))
            graph.append("[w%d][k%d_%d]%s,atrim=end=%.6f,asetpts=PTS-STARTPTS[m%d]" % (
                k, by_name[d["by"]], k, _comp(d, "track '%s'.duck" % t["name"], sidechain=True),
                t["at"] + t["length"], k))
        else:
            graph.append("[q%d]anull[m%d]" % (k, k))

    labels = ["out"]
    if stems:
        for k in range(len(tracks)):
            graph.append("[m%d]asplit=2[x%d][s%d]" % (k, k, k))
            labels.append("s%d" % k)
    src = "x" if stems else "m"
    bus = spec.get("bus") or {}
    _keys(bus, BUS_KEYS, "bus")
    tail = []
    if len(tracks) > 1:
        # normalize=0: the gains written above are the gains you get
        tail.append("amix=inputs=%d:normalize=0:duration=longest:dropout_transition=0" % len(tracks))
    tail += _tone(bus, "bus")
    if bus.get("gain_db"):
        tail.append("volume=%gdB" % _num(bus["gain_db"], "bus.gain_db", -60, 36))
    if bus.get("limiter_db") is not None:
        tail.append("alimiter=limit=%.6f:level=disabled:attack=5:release=80" % lin(_num(bus["limiter_db"], "bus.limiter_db", -24, 0)))
    if spec.get("duration") is not None:
        d = _num(spec["duration"], "duration", 0.01)       # exact length: silence is added or the end is cut
        tail += ["apad=whole_dur=%.6f" % d, "atrim=end=%.6f" % d, "asetpts=PTS-STARTPTS"]
    if channels == 1:
        tail.append("pan=mono|c0=0.5*c0+0.5*c1")
    graph.append("%s%s[out]" % ("".join("[%s%d]" % (src, k) for k in range(len(tracks))), ",".join(tail) or "anull"))
    return inputs, ";".join(graph), labels, tracks


def render(spec, out, base=".", stems_dir=None, dry_run=False):
    """Render the mix to `out` (32-bit float WAV). Returns a report: command, measurements,
    headroom and warnings. With stems_dir every track is also written as it sits in the mix."""
    ff.need()
    inputs, graph, labels, tracks = build(spec, base, stems=bool(stems_dir))
    sr = int(spec.get("sample_rate", 48000))
    out = str(out)
    cmd = ["ffmpeg", "-hide_banner", "-nostats", "-v", "error", "-y"] + inputs + ["-filter_complex", graph,
                                                                             "-map", "[out]", "-c:a", "pcm_f32le", "-ar", str(sr), out]
    stems = []
    if stems_dir:
        for lab, t in zip(labels[1:], tracks):
            p = os.path.join(str(stems_dir), "%s.wav" % "".join(c if c.isalnum() or c in "-_." else "_" for c in t["name"]))
            stems.append({"name": t["name"], "path": p})
            cmd += ["-map", "[%s]" % lab, "-c:a", "pcm_f32le", "-ar", str(sr), p]
    report = {"output": out, "command": ff.quote(cmd), "duration": round(float(spec["duration"]) if spec.get(
        "duration") is not None else max(t["at"] + t["length"] for t in tracks), 4), "tracks": [
        {"name": t["name"], "file": t["path"], "at": t["at"], "length": round(t["length"], 4),
         "gain_db": float(t.get("gain_db", 0)), "pan": float(t.get("pan", 0)),
         "duck_under": (t.get("duck") or {}).get("by")} for t in tracks], "stems": stems, "warnings": []}
    if dry_run:
        return report
    for d in set([os.path.dirname(os.path.abspath(out))] + ([str(stems_dir)] if stems_dir else [])):
        os.makedirs(d, exist_ok=True)
    ff.run(cmd)
    m = ff.measure(out)
    report["measure"] = m
    peak = m.get("true_peak_db") if m.get("true_peak_db") is not None else m.get("peak_db")
    if peak is not None:
        report["headroom_db"] = round(-peak, 2)
        if peak > 0:
            report["warnings"].append(
                "bus peaks %.1f dB over full scale: lower track gains or set bus.gain_db to %.1f. The float mix "
                "is not clipped yet, but a fixed-point export would be." % (peak, -math.ceil(peak + 1)))
        elif peak > -3:
            report["warnings"].append("only %.1f dB of headroom: about 6 dB makes the master step easier" % -peak)
    for s in stems:
        s["measure"] = dict((k, v) for k, v in ff.loudness(s["path"]).items() if k in ("lufs", "true_peak_db", "rms_db"))
    return report


def inspect(paths, bands=False):
    """Facts about each file: format, loudness, peaks, shape, silences, mono compatibility and
    (bands=True) level per frequency band."""
    rows = []
    for p in paths:
        m = ff.measure(p)
        m["path"] = str(p)
        m["mono_loss_db"] = ff.mono_loss(p)
        m["silences"] = [(round(a, 2), round(b, 2)) for a, b in ff.silences(p)]
        if bands:
            m["bands"] = ff.bands(p)
        rows.append(m)
    return rows


HINTS = {
    "sub": "rumble: high-pass whatever does not need it (keep fundamentals)",
    "bass": "low end: let one element own it, high-pass or duck the others",
    "low-mid": "mud (200-500 Hz): cut 1-3 dB on the one that does not need its body here",
    "mid": "body: check that the lead still reads; lower the bed before boosting the lead",
    "presence": "intelligibility / harshness (2-5 kHz): carve the bed, not the voice",
    "sibilance": "sibilance (5-9 kHz): tame the brighter one, do not cut blindly",
    "air": "air: usually harmless; watch hiss adding up",
}


def masking(rows, gains=None, window_db=6.0, floor_db=-50.0):
    """Where tracks compete: per band, every track within window_db of the loudest one.
    rows come from inspect(bands=True); gains (dB per row) apply the mix balance first.
    This points at where to listen and measure; it does not prove that masking is audible."""
    gains = gains or [0.0] * len(rows)
    out = []
    for name, lo, hi in ff.BANDS:
        levels = []
        for r, g in zip(rows, gains):
            v = (r.get("bands") or {}).get(name, {}).get("rms_db")
            if v is not None:
                levels.append((v + g, r["path"]))
        levels.sort(reverse=True)
        if not levels:
            continue
        top = levels[0][0]
        fight = [(round(v, 1), p) for v, p in levels if v >= top - window_db and v >= floor_db]
        out.append({"band": name, "lo": lo, "hi": hi, "levels": [(round(v, 1), p) for v, p in levels],
                    "competing": fight if len(fight) > 1 else [], "hint": HINTS[name] if len(fight) > 1 else None})
    return out
