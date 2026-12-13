"""Master to a delivery spec, verify the delivered file, and set up fair A/B listening.
Standard library + ffmpeg (tier 0).

The rule behind all three: the numbers that count are the ones measured on the *decoded
deliverable*, after every conversion. A meter reading taken before the encode proves nothing
about the file the listener gets.
"""
import datetime
import hashlib
import json
import math
import os
import re
import shutil
import tempfile

from . import __version__, ff

ASSETS = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "assets")
NOT_VERIFIED = ("How it sounds. These are meter readings and file facts; no one has listened to this file. "
                "Balance, tone, timing feel and artefacts still need a person's ears.")
WAV_CODECS = {16: "pcm_s16le", 24: "pcm_s24le", 32: "pcm_f32le"}


class DeliverError(ValueError):
    pass


# ---------------------------------------------------------------- presets

def presets():
    with open(os.path.join(ASSETS, "delivery.json"), encoding="utf-8") as f:
        return json.load(f)


def target(preset=None, **over):
    """Resolve a preset name plus explicit overrides into one target dict. Overrides that are
    None are ignored; an explicit lufs / true_peak / rms also sets the mode."""
    data = presets()
    name = preset or data["default"]
    if name not in data["presets"]:
        raise DeliverError("unknown preset '%s'; one of: %s" % (name, ", ".join(sorted(data["presets"]))))
    t = dict(data["presets"][name], preset=name)
    given = dict((k, v) for k, v in over.items() if v is not None)
    if "lufs" in given:
        t["mode"] = "lufs"
        t.pop("lufs_mono", None)
    elif "rms" in given:
        t["mode"] = "rms"
        t.pop("rms_range", None)
    elif given.get("mode"):
        t["mode"] = given["mode"]
    if "true_peak" in given:
        t.pop("peak", None)
    t.update(given)
    if not preset and given:
        t["preset"] = name + " (with overrides)" if set(given) - {"format"} else name
    return t


def _ceiling(t):
    return t.get("true_peak") if t.get("true_peak") is not None else t.get("peak", -1.0)


# ---------------------------------------------------------------- encoding

def codec_args(path, t):
    """ffmpeg output arguments for the container named by the file extension."""
    ext = os.path.splitext(str(path))[1].lower().lstrip(".")
    bits = int(t.get("bits") or 24)
    rate = t.get("bitrate")
    if ext in ("wav", "wave"):
        if bits not in WAV_CODECS:
            raise DeliverError("WAV bit depth must be 16, 24 or 32 (float)")
        return ["-c:a", WAV_CODECS[bits]]
    if ext == "flac":
        return ["-c:a", "flac", "-sample_fmt", "s16" if bits <= 16 else "s32", "-bits_per_raw_sample", str(min(bits, 24))]
    if ext == "mp3":
        return ["-c:a", "libmp3lame", "-b:a", rate or "192k"]
    if ext in ("m4a", "aac", "mp4"):
        return ["-c:a", "aac", "-b:a", rate or "192k"]
    if ext in ("ogg", "oga"):
        return ["-c:a", "libvorbis"] + (["-b:a", rate] if rate else ["-q:a", "6"])
    if ext == "opus":
        return ["-c:a", "libopus", "-b:a", rate or "128k"]
    if ext in ("aif", "aiff"):
        return ["-c:a", {16: "pcm_s16be", 24: "pcm_s24be", 32: "pcm_s32be"}[bits if bits in (16, 24, 32) else 24]]
    raise DeliverError("unsupported output extension '.%s' (wav, flac, mp3, m4a, ogg, opus, aiff)" % ext)


LOSSY_FORMATS = (("mp3", "libmp3lame"), ("m4a", "aac"), ("ogg", "libvorbis"), ("opus", "libopus"))


def writable_formats():
    """Output extensions this machine's ffmpeg can write. WAV, FLAC and AIFF are always there."""
    have = ff.encoders()
    return ["wav", "flac", "aiff"] + [ext for ext, enc in LOSSY_FORMATS if enc in have]


def _need_encoder(dst, t):
    enc = codec_args(dst, t)[1]
    if enc not in ff.encoders():
        ext = os.path.splitext(str(dst))[1].lower().lstrip(".")
        raise DeliverError("this ffmpeg build cannot write .%s (it has no %s encoder). Formats it can write: %s. "
                           "Pick one of those, or install an ffmpeg build that includes %s"
                           % (ext, enc, ", ".join(writable_formats()), enc))


def _lossless(path):
    return os.path.splitext(str(path))[1].lower() in (".wav", ".wave", ".flac", ".aif", ".aiff")


def _loudnorm_json(err):
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", err, re.S)
    if not m:
        raise ff.FFError("loudnorm did not report its measurement")
    d = json.loads(m.group(0))
    return dict((k, (float(v) if re.match(r"^-?(\d+\.?\d*|inf)$", str(v)) else v)) for k, v in d.items())


def _encode(src, dst, t, extra_af, sr, channels, log):
    """One ffmpeg run: processing chain -> explicit sample rate -> container."""
    chain = [a for a in extra_af if a]
    bits = int(t.get("bits") or 24)
    ext = os.path.splitext(str(dst))[1].lower()
    if ext == ".opus":
        sr = 48000                                    # Opus is always 48 kHz inside
    res = "aresample=%d" % sr
    if ext in (".wav", ".wave", ".aif", ".aiff", ".flac") and bits <= 16:
        res += ":osf=s16:dither_method=triangular"    # going to 16 bit: dither once, at the very end
    chain.append(res)
    args = ["ffmpeg", "-hide_banner", "-nostats", "-y", "-i", str(src), "-map", "0:a:0", "-af", ",".join(chain)]
    if channels:
        args += ["-ac", str(channels)]
    args += ["-ar", str(sr), "-map_metadata", "-1"] + codec_args(dst, t) + [str(dst)]
    _, err = ff.run(args, log=log)
    return err


def _limit(ceiling_db):
    # 4x oversampling so the limiter sees inter-sample peaks; the final resample brings it back
    return "aresample=192000,alimiter=limit=%.6f:level=disabled:attack=5:release=60:asc=1" % (10 ** (ceiling_db / 20.0))


def master(src, dst, preset=None, strategy="auto", channels=None, receipt=True, **over):
    """Bring `src` to a delivery target and write `dst` (format from its extension).

    strategy:
      auto      loudnorm when the target is a loudness, otherwise peak / rms as the preset says
      loudnorm  two-pass EBU R128 normalisation; linear (a plain gain) whenever the peaks allow
      limit     plain gain plus a true-peak limiter: keeps the dynamics, shaves only the peaks
      peak      peak-normalise only (short effects)

    The result is re-measured from the decoded file; if a lossy codec pushed the peaks over the
    ceiling the pass is repeated with a lower internal ceiling. Returns a report with the
    commands, the before/after measurements and the verification receipt."""
    ff.need()
    src, dst = str(src), str(dst)
    if os.path.abspath(src) == os.path.abspath(dst):
        raise DeliverError("refusing to overwrite the source: choose a different output path")
    t = target(preset, **over)
    ext = os.path.splitext(dst)[1].lower().lstrip(".")
    ext = {"wave": "wav", "aif": "aiff", "oga": "ogg", "mp4": "m4a", "aac": "m4a"}.get(ext, ext)
    early = []
    if t.get("format") and ext != t["format"]:
        early.append("the '%s' preset suggests .%s; writing .%s because that is the output you named" % (
            t["preset"], t["format"], ext))
        t["format"] = ext
    _need_encoder(dst, t)
    before = ff.measure(src)
    nch = channels or before["channels"] or 2
    if t["mode"] == "lufs" and nch == 1 and t.get("lufs_mono") is not None and "lufs" not in over:
        t["lufs"] = t["lufs_mono"]
        t["note_mono"] = "mono file: target %.0f LUFS plays as loud as %.0f LUFS stereo" % (t["lufs_mono"], presets()["presets"][t["preset"]]["lufs"])
    sr = int(t.get("sample_rate") or before["sample_rate"] or 48000)
    ceiling = _ceiling(t)
    mode = t["mode"]
    notes, log = early, []
    if mode == "lufs" and before.get("lufs") is None:
        mode = "peak"
        notes.append("too short or too quiet for an integrated loudness reading (needs 0.4 s above the gate): "
                     "peak-normalised to %.1f dBTP instead; judge a short sound by its peak and by context" % ceiling)
    if strategy == "peak":
        mode = "peak"
    if strategy == "auto":
        strategy = {"lufs": "loudnorm", "rms": "limit", "peak": "peak"}[mode]
    if strategy == "loudnorm" and mode != "lufs":
        strategy = "limit" if mode == "rms" else "peak"
    if strategy == "loudnorm" and (before["duration"] or 0) < 3.0:
        strategy = "limit"
        notes.append("under 3 s: loudnorm cannot work on so little audio, used gain plus limiter")
    if before.get("peak_db") is None or before["peak_db"] < -90:
        raise DeliverError("the source is silent: nothing to master")

    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    report = {"source": src, "output": dst, "target": t, "strategy": strategy, "before": before, "notes": notes,
              "commands": log, "normalization": None, "passes": 0}
    inner = ceiling                      # the ceiling asked of the processor; lowered if the codec overshoots
    trim = 0.0                           # loudness correction learned from the previous pass
    tol = float(t.get("tolerance", 0.5))
    after = None
    for attempt in range(4):
        report["passes"] = attempt + 1
        if strategy == "loudnorm":
            goal = t["lufs"] + trim
            lra = min(50.0, max(float(t.get("lra", 11.0)), math.ceil(before.get("lra") or 0.0) + 1.0))
            base = "loudnorm=I=%.2f:TP=%.2f:LRA=%.1f" % (goal, max(-9.0, min(0.0, inner)), lra)
            _, err = ff.run(["ffmpeg", "-hide_banner", "-nostats", "-i", src, "-map", "0:a:0",
                             "-af", base + ":print_format=json", "-f", "null", "-"], log=log)
            m1 = _loudnorm_json(err)
            second = base + ":measured_I=%s:measured_TP=%s:measured_LRA=%s:measured_thresh=%s:offset=%s:linear=true:print_format=json" % (
                m1["input_i"], m1["input_tp"], m1["input_lra"], m1["input_thresh"], m1["target_offset"])
            err = _encode(src, dst, t, [second], sr, channels, log)
            m2 = _loudnorm_json(err)
            report["normalization"] = str(m2.get("normalization_type", "")).lower() or None
            report["loudnorm"] = {"pass1": m1, "pass2": m2, "lra_target": lra}
            if report["normalization"] == "dynamic":
                need = goal - float(m1["input_i"])
                why = ("the %+.1f dB it needs would put the peaks at %.1f dBTP, over the %.1f ceiling" % (
                    need, float(m1["input_tp"]) + need, inner)) if float(m1["input_tp"]) + need > inner else \
                    "its loudness range is wider than the target allows"
                msg = ("loudnorm fell back to DYNAMIC mode (%s): gain now changes over time. For a plain gain "
                       "lower the loudness target; to keep the level and shave only the peaks use --strategy limit" % why)
                if msg not in notes:
                    notes.append(msg)
        else:
            if mode == "peak":
                ref = before["true_peak_db"] if before.get("true_peak_db") is not None else before["peak_db"]
                gain = inner - ref
                chain = ["volume=%.4fdB" % gain]
            else:
                have = before["lufs"] if mode == "lufs" else before["rms_db"]
                want = (t["lufs"] if mode == "lufs" else t["rms"]) + trim
                gain = want - have
                chain = ["volume=%.4fdB" % gain]
                ref = before["true_peak_db"] if before.get("true_peak_db") is not None else before["peak_db"]
                if ref + gain > inner - 0.05:
                    chain.append(_limit(inner - 0.1))
                    report["limited_db"] = round(ref + gain - inner, 2)
            report["gain_db"] = round(gain, 2)
            report["normalization"] = "linear" if len(chain) == 1 else "limited"
            _encode(src, dst, t, chain, sr, channels, log)
        after = ff.measure(dst)
        tp = after["true_peak_db"] if after.get("true_peak_db") is not None else after["peak_db"]
        over_by = (tp - ceiling) if tp is not None else 0.0
        off = 0.0
        if mode == "lufs" and after.get("lufs") is not None:
            off = after["lufs"] - t["lufs"]
        elif mode == "rms" and after.get("rms_db") is not None:
            off = after["rms_db"] - t["rms"]
        if over_by > 0.05:
            inner -= over_by + 0.1
            notes.append("pass %d: decoded peaks were %.2f dB over the ceiling%s; repeated with an internal ceiling of %.2f dBTP" % (
                attempt + 1, over_by, "" if _lossless(dst) else " (lossy codecs overshoot)", inner))
            continue
        if mode in ("lufs", "rms") and abs(off) > min(tol, 0.3) and attempt < 3 and report["normalization"] != "dynamic":
            trim -= off
            continue
        break
    report["after"] = after
    if report.get("limited_db", 0) > 3:
        notes.append("the limiter is taking %.1f dB off the peaks: that is audible on transients. Lower the "
                     "loudness target, or tame the peaks in the mix (compress the track that causes them)" % report["limited_db"])
    if mode != t["mode"]:
        t = dict(t, mode=mode)
        report["target"] = t
    report["verify"] = verify(dst, target_dict=t, receipt=receipt, commands=log, source=src)
    return report


# ---------------------------------------------------------------- verify

def _sha256(path):
    h = hashlib.sha256()
    with open(str(path), "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _check(name, ok, measured, want, note=None):
    return {"name": name, "ok": bool(ok), "measured": measured, "target": want, "note": note}


def verify(path, preset=None, target_dict=None, receipt=True, commands=None, source=None, duration=None,
           duration_tolerance=0.05, **over):
    """Re-measure a delivered file (decoded, as a player would) and judge it against a target.
    Writes <file>.receipt.json unless receipt=False. Returns the receipt dict; ["pass"] is the
    verdict and ["checks"] says which line failed and by how much."""
    ff.need()
    path = str(path)
    t = dict(target_dict) if target_dict else target(preset, **over)
    info = ff.probe(path)
    m = ff.measure(path)
    checks = []
    tp = m["true_peak_db"] if m.get("true_peak_db") is not None else m.get("peak_db")
    if m.get("peak_db") is None or m["peak_db"] < -90:
        checks.append(_check("not silent", False, m.get("peak_db"), "> -90 dBFS", "the file is silent"))
    mode = t.get("mode", "lufs")
    if mode == "lufs":
        tol = float(t.get("tolerance", 0.5))
        want = t["lufs"]
        if info["channels"] == 1 and t.get("lufs_mono") is not None:
            want = t["lufs_mono"]
        if m.get("lufs") is None:
            checks.append(_check("integrated loudness", False, None, "%.1f LUFS +-%.1f" % (want, tol),
                                 "too short or too quiet to measure: verify with a peak preset (sfx, ui) instead"))
        else:
            checks.append(_check("integrated loudness", abs(m["lufs"] - want) <= tol + 0.05, round(m["lufs"], 2),
                                 "%.1f LUFS +-%.1f" % (want, tol)))
    elif mode == "rms":
        lo, hi = t.get("rms_range") or (t["rms"] - 1.0, t["rms"] + 1.0)
        v = m.get("rms_db")
        checks.append(_check("RMS level", v is not None and lo - 0.05 <= v <= hi + 0.05, None if v is None else round(v, 2),
                             "%.0f to %.0f dB" % (lo, hi)))
    ceiling = _ceiling(t)
    if ceiling is not None and tp is not None:
        if mode == "peak":
            checks.append(_check("peak level", ceiling - 1.0 <= tp <= ceiling + 0.05, round(tp, 2),
                                 "%.1f dBTP (-1.0 / +0.05)" % ceiling,
                                 None if tp >= ceiling - 1.0 else "quieter than the target: not wrong, but not normalised"))
        else:
            checks.append(_check("true peak", tp <= ceiling + 0.05, round(tp, 2), "<= %.1f dBTP" % ceiling))
    if t.get("noise_floor") is not None:
        v = m.get("noise_floor_db")
        checks.append(_check("noise floor", v is not None and v <= t["noise_floor"], None if v is None else round(v, 1),
                             "<= %.0f dB" % t["noise_floor"]))
    if t.get("sample_rate"):
        want_sr = 48000 if info["codec"] == "opus" else int(t["sample_rate"])
        checks.append(_check("sample rate", info["sample_rate"] == want_sr, info["sample_rate"], want_sr))
    if t.get("channels"):
        checks.append(_check("channels", info["channels"] == int(t["channels"]), info["channels"], int(t["channels"])))
    if t.get("bits") and info["codec"] and info["codec"].startswith("pcm"):
        checks.append(_check("bit depth", info["bits"] == int(t["bits"]), info["bits"], int(t["bits"])))
    if t.get("format"):
        ext = os.path.splitext(path)[1].lower().lstrip(".")
        same = ext == t["format"] or (ext, t["format"]) in (("wave", "wav"), ("aif", "aiff"), ("oga", "ogg"))
        checks.append(_check("format", same, ext, t["format"], None if same else "the spec asks for .%s" % t["format"]))
    if duration is not None:
        checks.append(_check("duration", abs((m["duration"] or 0) - duration) <= duration_tolerance,
                             round(m["duration"] or 0, 3), "%.3f s +-%.2f" % (duration, duration_tolerance)))
    if t.get("max_onset") is not None and m.get("onset_s") is not None:
        checks.append(_check("leading silence", m["onset_s"] <= t["max_onset"] + 1e-9, m["onset_s"],
                             "<= %.3f s" % t["max_onset"], None if m["onset_s"] <= t["max_onset"] else
                             "the sound starts late: trim the head (sound.py get --prep, or dsp.trim)"))
    warnings = []
    if m.get("dc_offset") is not None and abs(m["dc_offset"]) >= 0.005:
        warnings.append("DC offset %.4f: it wastes headroom and can click at edits. High-pass around 20 Hz "
                        "(bus.highpass in the mix, or dsp.highpass)" % m["dc_offset"])
    loss = ff.mono_loss(path)
    if loss is not None and loss < -4.5:         # fully decorrelated stereo loses 3 dB: that is normal
        warnings.append("loses %.1f dB when summed to mono (phase cancellation): phone speakers and some "
                        "venues are mono" % -loss)
    if tp is not None and tp > 0:
        warnings.append("true peak is over full scale (%+.1f dBTP): it will clip on conversion or playback" % tp)
    if t.get("loop"):
        try:
            from . import analyze, wav
            audio, sr0 = wav.read(path)
            seam = analyze.loop_seam(audio, sr0)
            ok = seam["excess_db"] <= 12.0 and seam["dip_db"] <= 3.0
            checks.append(_check("loop seam", ok, {"jump_over_normal_db": round(seam["excess_db"], 1),
                                                    "level_dip_db": round(seam["dip_db"], 1)},
                                 "jump <= 12 dB over ordinary motion, dip <= 3 dB",
                                 None if ok else "the end does not run into the start: crossfade the loop (dsp.crossfade_loop)"))
            if abs(seam["mismatch_db"]) > 9.0:
                warnings.append("the end is %.0f dB %s than the start: fine for a loop that restarts on a beat, a bump "
                                "every time round in a steady bed" % (abs(seam["mismatch_db"]),
                                                                    "louder" if seam["mismatch_db"] > 0 else "quieter"))
            if os.path.splitext(path)[1].lower() in (".mp3", ".m4a", ".aac"):
                warnings.append("this codec pads the start and end: the loop will gap in most players. Use WAV, FLAC or OGG")
        except ImportError:
            warnings.append("loop seam not checked: that check needs numpy (pip install numpy)")
    out = {
        "tool": "sound-studio %s" % __version__,
        "verified_at": datetime.datetime.now().replace(microsecond=0).isoformat(),
        "file": os.path.basename(path), "sha256": _sha256(path), "bytes": os.path.getsize(path),
        "format": dict((k, info[k]) for k in ("container", "codec", "sample_rate", "channels", "layout", "bits", "bitrate", "duration")),
        "measured": dict((k, m.get(k)) for k in ("lufs", "lra", "true_peak_db", "peak_db", "rms_db", "noise_floor_db",
                                                   "dc_offset", "onset_s", "tail_s", "duration")),
        "mono_loss_db": loss,
        "target": dict((k, v) for k, v in t.items() if k not in ("about",)),
        "checks": checks, "warnings": warnings,
        "pass": all(c["ok"] for c in checks),
        "measured_with": "ffmpeg ebur128 (EBU R128 / ITU-R BS.1770, true peak) and astats, on the decoded file",
        "not_verified": NOT_VERIFIED,
    }
    if source:
        out["source"] = os.path.basename(str(source))
    if commands:
        out["commands"] = list(commands)
    if receipt:
        rp = path + ".receipt.json"
        with open(rp + ".part", "w", encoding="utf-8") as f:
            json.dump(out, f, indent=2, ensure_ascii=False)
            f.write("\n")
        os.replace(rp + ".part", rp)
        out["receipt"] = rp
    return out


def format_verify(r):
    lines = ["%s  %s" % ("PASS" if r["pass"] else "FAIL", r["file"])]
    f = r["format"]
    lines.append("  %s %s Hz %sch%s  %.2f s" % (f["codec"], f["sample_rate"], f["channels"],
                                               " %s-bit" % f["bits"] if f.get("bits") else "", f["duration"] or 0))
    for c in r["checks"]:
        lines.append("  %s %-20s %s  (target %s)%s" % ("ok  " if c["ok"] else "FAIL", c["name"], c["measured"], c["target"],
                                                     "  " + c["note"] if c.get("note") else ""))
    for w in r["warnings"]:
        lines.append("  warn " + w)
    if r.get("receipt"):
        lines.append("  receipt: " + r["receipt"])
    lines.append("  not verified: " + r["not_verified"])
    return "\n".join(lines)


# ---------------------------------------------------------------- compare

def _slug(text):
    return re.sub(r"[^\w.-]+", "-", text).strip("-")[:48] or "item"


def compare(paths, out_dir, labels=None, lang="en", title=None):
    """Loudness-matched A/B set: louder always sounds 'better', so every file is brought down to
    the quietest one's loudness (attenuation only, nothing can clip) before anyone listens.
    Writes matched WAVs, compare.json and audition.html to out_dir. Returns the report, with
    the per-band tonal difference of each item against the first."""
    ff.need()
    paths = [str(p) for p in paths]
    if len(paths) < 2:
        raise DeliverError("compare needs at least two files")
    labels = list(labels or [])
    os.makedirs(str(out_dir), exist_ok=True)
    rows = []
    for i, p in enumerate(paths):
        m = ff.measure(p)
        rows.append({"label": labels[i] if i < len(labels) else chr(65 + i) if i < 26 else "#%d" % (i + 1),
                     "source": p, "measure": m, "bands": ff.bands(p)})
    basis = "lufs" if all(r["measure"].get("lufs") is not None for r in rows) else \
        "rms_db" if all(r["measure"].get("rms_db") is not None for r in rows) else "peak_db"
    levels = [r["measure"][basis] for r in rows]
    goal = min(levels)
    for r, lv in zip(rows, levels):
        r["match_gain_db"] = round(goal - lv, 2)
        name = "%s_%s.wav" % (_slug(r["label"]), _slug(os.path.splitext(os.path.basename(r["source"]))[0]))
        dst = os.path.join(str(out_dir), name)
        ff.run(["ffmpeg", "-hide_banner", "-nostats", "-v", "error", "-y", "-i", r["source"], "-map", "0:a:0",
                "-af", "volume=%.4fdB,aresample=48000" % r["match_gain_db"], "-c:a", "pcm_s24le", dst])
        r["file"] = name
        r["matched"] = ff.loudness(dst)
    first = rows[0]
    for r in rows:
        r["tone_vs_first"] = {}
        for band, _, _ in ff.BANDS:
            a, b = first["bands"][band]["rms_db"], r["bands"][band]["rms_db"]
            if a is not None and b is not None and max(a, b) > -70:
                r["tone_vs_first"][band] = round((b + r["match_gain_db"]) - (a + first["match_gain_db"]), 1)
    names = {"lufs": "integrated loudness (LUFS)", "rms_db": "RMS level (files too short for LUFS)",
             "peak_db": "sample peak (nothing better could be measured)"}
    report = {"title": title or "A/B audition", "lang": lang, "matched_on": basis, "matched_on_text": names[basis],
              "matched_level": round(goal, 2), "items": rows, "not_verified": NOT_VERIFIED,
              "tool": "sound-studio %s" % __version__}
    with open(os.path.join(str(out_dir), "compare.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
    report["page"] = audition_page(os.path.join(str(out_dir), "audition.html"), report)
    return report


def audition_page(dst, data):
    """Fill assets/audition.html with data (items: label, file, measure, notes...)."""
    with open(os.path.join(ASSETS, "audition.html"), encoding="utf-8") as f:
        page = f.read()
    blob = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    if "/*__DATA__*/null" not in page:
        raise DeliverError("assets/audition.html has no data slot")
    with open(str(dst), "w", encoding="utf-8") as f:
        f.write(page.replace("/*__DATA__*/null", blob))
    return str(dst)


def audition(paths, out_dir, labels=None, lang="en", title=None, notes=None):
    """An audition page for a set of files as they are (no level matching): a pack of effects,
    candidates from a search, the stems of a mix. Files are copied next to the page."""
    ff.need()
    os.makedirs(str(out_dir), exist_ok=True)
    rows = []
    for i, p in enumerate(paths):
        name = os.path.basename(str(p))
        dst = os.path.join(str(out_dir), name)
        if os.path.abspath(str(p)) != os.path.abspath(dst):
            shutil.copyfile(str(p), dst)
        rows.append({"label": labels[i] if labels and i < len(labels) else os.path.splitext(name)[0], "file": name,
                     "source": str(p), "measure": ff.measure(p), "note": notes[i] if notes and i < len(notes) else None})
    data = {"title": title or "Audition", "lang": lang, "matched_on": None, "items": rows, "not_verified": NOT_VERIFIED,
            "tool": "sound-studio %s" % __version__}
    data["page"] = audition_page(os.path.join(str(out_dir), "audition.html"), data)
    return data


def format_compare(r):
    lines = ["matched on %s at %.1f; files in %s" % (r["matched_on_text"], r["matched_level"], os.path.dirname(r["page"]))]
    for it in r["items"]:
        m = it["measure"]
        tone = ", ".join("%s %+.1f" % (k, v) for k, v in it["tone_vs_first"].items() if abs(v) >= 1.0)
        lines.append("  %-4s %s  gain %+.1f dB  (was %s LUFS, TP %s)%s" % (
            it["label"], it["file"], it["match_gain_db"], m.get("lufs"), m.get("true_peak_db"),
            "\n       tone vs %s after matching: %s dB" % (r["items"][0]["label"], tone) if tone else ""))
    lines.append("  open: " + r["page"])
    lines.append("  not verified: " + r["not_verified"])
    return "\n".join(lines)


def scratch():
    return tempfile.mkdtemp(prefix="sound-studio-")
