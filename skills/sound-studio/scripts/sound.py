#!/usr/bin/env python3
"""sound-studio: make, find, mix and deliver sound files.

    python3 sound.py doctor                      what works on this machine, and what to install for more
    python3 sound.py recipes                     built-in sound recipes
    python3 sound.py make impact hit.wav         synthesize one
    python3 sound.py search "cork pop"           free sound effects, with what listeners left behind
    python3 sound.py get sfx/ fs:202230 --prep   download, measure, write the licence ledger
    python3 sound.py mix mix.json out/mix.wav    mix from a JSON description
    python3 sound.py master out/mix.wav final.wav --preset podcast
    python3 sound.py verify final.wav --preset podcast

Three tiers. Tier 0 (Python standard library + ffmpeg): inspect, align, mix, master, verify,
compare, audition, search, get, libs. Tier 1 (+ numpy): recipes, make, note, pack, check, probe.
Tier 2 (+ pedalboard and the Surge XT / sfizz plugins): thousands of presets and sampled
instruments through the same commands. `doctor` says which tier this machine is on.
"""
import argparse
import inspect
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from studio import __version__, ff  # noqa: E402

NUMPY_HINT = ("this command needs numpy (tier 1): python3 -m pip install numpy\n"
              "without it you can still inspect, align, mix, master, verify, compare, search and get")


class Fail(Exception):
    pass


def kit():
    try:
        import sound_kit
    except ImportError as e:
        if "numpy" in str(e):
            raise Fail(NUMPY_HINT)
        raise
    return sound_kit


def out_json(a, data):
    if getattr(a, "json", False):
        print(json.dumps(data, indent=2, ensure_ascii=False, default=str))
        return True
    return False


# ---------------------------------------------------------------- doctor

def _version(mod):
    try:
        m = __import__(mod)
        return getattr(m, "__version__", "installed")
    except Exception:
        return None


def cmd_doctor(a):
    from studio import vst
    from studio.sources import cache
    rows, tier = [], -1
    py_ok = sys.version_info >= (3, 9)
    rows.append(("python", "%d.%d.%d" % sys.version_info[:3], py_ok, "Python 3.9 or newer is required"))
    ffm = ff.which("ffmpeg")
    ffp = ff.which("ffprobe")
    ver = None
    if ffm and ffp:
        try:
            out, _ = ff.run(["ffmpeg", "-version"])
            ver = out.split("\n", 1)[0].replace("ffmpeg version ", "").split(" ")[0]
        except ff.FFError:
            ver = None
    rows.append(("ffmpeg + ffprobe", ver or "missing", bool(ver),
                 "macOS: brew install ffmpeg | Debian/Ubuntu: sudo apt install ffmpeg | Windows: winget install ffmpeg"))
    if py_ok and ver:
        tier = 0
        from studio import deliver
        can_write = deliver.writable_formats()
        missing = [e for e, _ in deliver.LOSSY_FORMATS if e not in can_write]
        rows.append(("output formats", " ".join(can_write), not missing,
                     "this ffmpeg build cannot write: %s. Everything else works; use another format or a fuller ffmpeg build"
                     % " ".join(missing)))
    np_v = _version("numpy")
    rows.append(("numpy", np_v or "missing", bool(np_v), "python3 -m pip install numpy"))
    if tier == 0 and np_v:
        tier = 1
    pb_v = _version("pedalboard") if np_v else None
    rows.append(("pedalboard", pb_v or "missing", bool(pb_v),
                 "optional (plugins). Needs Python 3.10+: python3 -m pip install pedalboard"))
    plug = {}
    for name, path, ready in vst.status():
        plug[name] = ready
        hint = {"SOUND_SURGE_PLUGIN": "optional: install Surge XT (https://surge-synthesizer.github.io) or set SOUND_SURGE_PLUGIN",
                "SOUND_SFIZZ_PLUGIN": "optional: install sfizz (https://sfz.tools/sfizz) or set SOUND_SFIZZ_PLUGIN; "
                                      "SFZ instruments also play through the built-in sampler",
                "SOUND_SURGE_DATA": "optional: Surge XT factory data, or set SOUND_SURGE_DATA",
                "SOUND_SAMPLE_DIR": "optional: `sound.py libs fetch vsco2ce Harp` downloads a free instrument here"}[name]
        rows.append((name, str(path), ready, hint))
    surge = bool(pb_v) and plug.get("SOUND_SURGE_PLUGIN") and plug.get("SOUND_SURGE_DATA")
    sfizz = bool(pb_v) and plug.get("SOUND_SFIZZ_PLUGIN")
    if tier == 1 and (surge or sfizz):
        tier = 2
    key = bool(os.environ.get("FREESOUND_API_KEY"))
    net = None
    if a.net:
        from studio.sources import net as _net
        net = []
        for name, url in (("freesound", "https://freesound.org/search/?q=click"),
                          ("mixkit", "https://mixkit.co/free-sound-effects/click/"),
                          ("kenney", "https://kenney.nl/assets/interface-sounds"),
                          ("pixabay", "https://pixabay.com/sound-effects/search/click/"),
                          ("github (libs)", "https://api.github.com/rate_limit")):
            try:
                _net.fetch(url, timeout=25, tries=1)
                net.append((name, True, None))
            except Exception as e:
                net.append((name, False, _net.redact(str(e) or type(e).__name__)))
    can = {
        -1: [],
        0: ["inspect", "align", "mix", "master", "verify", "compare", "audition", "search", "get", "libs"],
        1: ["+ recipes", "make", "note", "pack", "check", "probe", "sfzmap", "find", "SFZ instruments (built-in sampler)"],
        2: ["+ " + " and ".join(x for x, ok in (("Surge XT presets", surge), ("sfizz", sfizz)) if ok)],
    }
    data = {"version": __version__, "tier": tier, "checks": [
        {"name": n, "value": v, "ok": ok, "hint": None if ok else h} for n, v, ok, h in rows],
        "surge_ready": bool(surge), "sfizz_ready": bool(sfizz), "freesound_api_key": "set" if key else "not set",
        "cache": str(cache.root()), "network": None if net is None else [
            {"source": n, "ok": ok, "error": err} for n, ok, err in net]}
    if out_json(a, data):
        return 0 if tier >= 0 else 1
    print("sound-studio %s" % __version__)
    for n, v, ok, h in rows:
        print("  %-4s %-20s %s" % ("ok" if ok else "--", n, v))
        if not ok:
            print("       %s" % h)
    print("  %-4s %-20s %s" % ("ok" if key else "--", "FREESOUND_API_KEY", "set (official API search)" if key else
                               "not set (optional: public search page is used)"))
    print("  cache: %s" % cache.root())
    if net is not None:
        print("network:")
        for n, ok, err in net:
            print("  %-4s %-20s %s" % ("ok" if ok else "FAIL", n, "" if ok else err))
        if not all(ok for _, ok, _ in net):
            from studio.sources import net as _net
            print("  " + _net.HINT)
    if tier < 0:
        print("\nTIER: none. Install ffmpeg first; every command needs it.")
        return 1
    words = []
    for t in range(tier + 1):
        words += can[t]
    print("\nTIER %d of 2. Ready: %s" % (tier, ", ".join(words)))
    if tier == 0:
        print("Next: `python3 -m pip install numpy` unlocks synthesis (recipes, make, pack) and the listening checks.")
    elif tier == 1:
        print("Optional: pedalboard + Surge XT / sfizz add thousands of presets (see references/setup.md). "
              "Nothing in tier 0 or 1 depends on them.")
    return 0


# ---------------------------------------------------------------- sounds: find / recipes / make / note / pack

def cmd_find(a):
    sk = kit()
    rows = sk.find(a.query, a.kind)
    if out_json(a, rows):
        return 0
    for r in rows:
        print(r)
    if not rows:
        print("(none) try a shorter query, `--kind builtin`, or `sound.py libs search vsco2ce <name>`")
    return 0


REQUIRED = "<required>"


def _params(fn):
    """[(name, default)]; a parameter without a default has REQUIRED (None is a real default)."""
    out = []
    for name, p in inspect.signature(fn).parameters.items():
        out.append((name, REQUIRED if p.default is inspect.Parameter.empty else p.default))
    return out


def cmd_recipes(a):
    sk = kit()
    from studio import synth
    rows = []
    for name, (fn, cat, desc) in synth.RECIPES.items():
        if a.query and a.query.lower() not in (name + " " + cat + " " + desc).lower():
            continue
        rows.append({"name": name, "category": cat, "about": desc,
                     "params": dict((k, v) for k, v in _params(fn))})
    if out_json(a, rows):
        return 0
    last = None
    for r in sorted(rows, key=lambda r: (r["category"], r["name"])):
        if r["category"] != last:
            last = r["category"]
            print("\n%s" % last)
        print("  %-15s %s" % (r["name"], r["about"]))
        if a.params:
            print("  %-15s %s" % ("", "  ".join("%s=%s" % (k, v) for k, v in r["params"].items())))
    print("\nmake one: sound.py make <recipe> out.wav [--set name=value ...]   (instruments: sound.py find --kind builtin)")
    del sk
    return 0


def _value(text):
    try:
        return json.loads(text)
    except ValueError:
        return text


def _sets(pairs):
    out = {}
    for p in pairs or []:
        if "=" not in p:
            raise Fail("--set takes name=value, got %r" % p)
        k, v = p.split("=", 1)
        out[k.strip()] = _value(v.strip())
    return out


def _recipe(name, params):
    from studio import synth
    if name not in synth.RECIPES:
        import difflib
        near = difflib.get_close_matches(name, list(synth.RECIPES), 3)
        raise Fail("no recipe '%s'%s. List them: sound.py recipes" % (name, " (did you mean %s?)" % ", ".join(near) if near else ""))
    fn = synth.RECIPES[name][0]
    known = [k for k, _ in _params(fn)]
    extra = sorted(set(params) - set(known))
    if extra:
        raise Fail("recipe '%s' has no parameter %s (it takes: %s)" % (name, ", ".join(extra), ", ".join(known)))
    missing = [k for k, v in _params(fn) if v is REQUIRED and k not in params]
    if missing:
        raise Fail("recipe '%s' needs %s: add --set %s=<value>" % (name, ", ".join(missing), missing[0]))
    return fn(**params)


def _finish(sk, audio, a_peak, a_lufs):
    if a_lufs is not None:
        return sk.master(audio, peak_db=a_peak, lufs=a_lufs)
    # true peak, not sample peak: noisy material reads up to 1-2 dB higher between samples
    return audio * sk.db(a_peak - sk.true_peak_db(audio))


def _report_file(path, a, extra=None):
    m = ff.measure(path)
    data = {"output": path, "measure": m}
    data.update(extra or {})
    if not out_json(a, data):
        print("%s\n  %s" % (path, ff.describe(m)))
    return data


def cmd_make(a):
    sk = kit()
    audio = _recipe(a.recipe, _sets(a.set))
    audio = _finish(sk, audio, a.peak, a.lufs)
    sk.write(a.out, audio, sr=sk.SR, bits=a.bits)
    extra = {"recipe": a.recipe, "params": _sets(a.set)}
    if a.png:
        from studio import png
        png.overview(a.png, audio, sk.SR)
        extra["picture"] = a.png
    _report_file(a.out, a, extra)
    return 0


def _notes(sk, text):
    out = []
    for tok in str(text).replace(",", " ").split():
        out.append(int(sk.midi(tok)) if not tok.lstrip("-").isdigit() else int(tok))
    if not out:
        raise Fail("--notes needs at least one note (MIDI numbers or names such as C4)")
    return out


def cmd_note(a):
    sk = kit()
    inst = sk.load(a.spec, engine=a.engine)
    pitches = _notes(sk, a.notes)
    if a.chord:
        notes = [(p, 0.0, a.length, a.velocity) for p in pitches]
    else:
        notes = [(p, i * (a.length + a.gap), a.length, a.velocity) for i, p in enumerate(pitches)]
    audio = sk.render(inst, notes, tail=a.tail)
    sk.write(a.out, _finish(sk, audio, a.peak, None), bits=a.bits)
    _report_file(a.out, a, {"spec": a.spec, "engine": getattr(inst, "engine", None), "notes": pitches})
    return 0


def cmd_pack(a):
    """Build a set of sound files from one JSON description, each mastered to the same preset."""
    sk = kit()
    from studio import deliver
    with open(a.spec, encoding="utf-8") as f:
        spec = json.load(f)
    items = spec.get("items")
    if not isinstance(items, list) or not items:
        raise Fail("pack needs a non-empty \"items\" list")
    base = os.path.dirname(os.path.abspath(a.spec))
    preset = a.preset or spec.get("preset") or "sfx"
    fmt = spec.get("format") or deliver.target(preset).get("format") or "wav"
    os.makedirs(a.out_dir, exist_ok=True)
    tmp = os.path.join(a.out_dir, ".build")
    os.makedirs(tmp, exist_ok=True)
    done, failed, seen = [], [], set()
    for i, it in enumerate(items):
        name = str(it.get("name") or it.get("recipe") or "item%d" % (i + 1))
        if name in seen or not all(c.isalnum() or c in "-_." for c in name):
            raise Fail("item %d: \"name\" must be unique and use only letters, digits, - _ . (got %r)" % (i + 1, name))
        seen.add(name)
        try:
            if it.get("file"):
                src = it["file"] if os.path.isabs(it["file"]) else os.path.join(base, it["file"])
            else:
                if it.get("recipe"):
                    audio = _recipe(it["recipe"], dict(it.get("params") or {}))
                elif it.get("instrument"):
                    inst = sk.load(it["instrument"])
                    audio = sk.render(inst, [tuple(n) for n in it["notes"]], tail=float(it.get("tail", 1.5)))
                else:
                    raise Fail("item '%s' needs \"recipe\", \"instrument\" + \"notes\", or \"file\"" % name)
                if it.get("fade_out"):
                    audio = sk.fade(audio, fade_out=float(it["fade_out"]))
                src = os.path.join(tmp, name + ".wav")
                sk.write(src, audio, bits=32)
            dst = os.path.join(a.out_dir, "%s.%s" % (name, fmt))
            r = deliver.master(src, dst, preset=it.get("preset") or preset)
            done.append({"name": name, "file": os.path.basename(dst), "from": it.get("recipe") or it.get("instrument") or it.get("file"),
                         "about": it.get("about"), "pass": r["verify"]["pass"], "measure": r["after"],
                         "failed_checks": [c["name"] for c in r["verify"]["checks"] if not c["ok"]]})
        except (Fail, ValueError, LookupError, OSError, ff.FFError) as e:
            failed.append({"name": name, "error": str(e).splitlines()[0]})
    import shutil
    shutil.rmtree(tmp, ignore_errors=True)
    page = None
    if done:
        page = deliver.audition([os.path.join(a.out_dir, d["file"]) for d in done], a.out_dir,
                                labels=[d["name"] for d in done], lang=a.lang, title=spec.get("title") or "Sound pack",
                                notes=[d.get("about") for d in done])["page"]
    manifest = {"title": spec.get("title"), "preset": preset, "items": done, "failed": failed, "audition": page,
                "tool": "sound-studio %s" % __version__, "not_verified": deliver.NOT_VERIFIED}
    with open(os.path.join(a.out_dir, "pack.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
    ok = not failed and all(d["pass"] for d in done)
    if not out_json(a, manifest):
        for d in done:
            print("%s %-24s %s%s" % ("ok  " if d["pass"] else "FAIL", d["file"], ff.describe(d["measure"]),
                                    "  failed: " + ", ".join(d["failed_checks"]) if d["failed_checks"] else ""))
        for d in failed:
            print("FAIL %-24s %s" % (d["name"], d["error"]))
        print("%d file%s in %s, preset '%s'%s" % (len(done), "" if len(done) == 1 else "s", a.out_dir, preset,
                                                 "\naudition: %s" % page if page else ""))
        print("not verified: " + deliver.NOT_VERIFIED)
    return 0 if ok else 1


# ---------------------------------------------------------------- reading without ears

def cmd_probe(a):
    sk = kit()
    notes = _notes(sk, " ".join(a.notes)) if a.notes else [60]
    res = sk.probe(a.spec, notes, a.length, a.velocity, quiet=a.json)
    out_json(a, res)
    return 0


def cmd_sfzmap(a):
    sk = kit()
    rows = sk.sfzmap(a.spec, quiet=a.json)
    out_json(a, [{"keys": k, "velocity": v, "sample": s, "present": p} for k, v, s, p in rows])
    return 0 if all(r[3] for r in rows) else 1


def cmd_check(a):
    kit()
    from studio import analyze
    rep, failures = analyze.check_file(a.file, bpm=a.bpm, png=a.png, hit=a.hit, dip_db=a.dip, lift_db=a.lift, loop=a.loop)
    if not out_json(a, rep):
        print(analyze.format_check(rep))
        if a.png:
            print("picture -> %s" % a.png)
    return 1 if failures else 0


def cmd_inspect(a):
    from studio import mixdown
    rows = mixdown.inspect(a.files, bands=a.bands or a.masking)
    mask = None
    if a.masking:
        if len(rows) < 2:
            raise Fail("--masking compares tracks: give at least two files")
        gains = [float(g) for g in a.gains.split(",")] if a.gains else None
        if gains and len(gains) != len(rows):
            raise Fail("--gains needs one value per file (%d)" % len(rows))
        mask = mixdown.masking(rows, gains)
    if out_json(a, {"files": rows, "masking": mask}):
        return 0
    for r in rows:
        print(r["path"])
        print("  %s %s  %s" % (r.get("codec"), "%s-bit" % r["bits"] if r.get("bits") else "", ff.describe(r)))
        extra = []
        if r.get("lra") is not None and r.get("lufs") is not None:
            extra.append("LRA %.1f LU" % r["lra"])
        if r.get("dc_offset") is not None and abs(r["dc_offset"]) >= 0.005:
            extra.append("DC offset %.4f" % r["dc_offset"])
        if r.get("mono_loss_db") is not None:
            extra.append("mono sum %+.1f dB" % r["mono_loss_db"])
        if r["silences"]:
            extra.append("silent: " + ", ".join("%.2f-%.2fs" % s for s in r["silences"][:6]))
        if extra:
            print("  " + "  ".join(extra))
        if r.get("bands"):
            print("  bands: " + "  ".join("%s %s" % (k, "-" if v["rms_db"] is None else "%.0f" % v["rms_db"])
                                         for k, v in r["bands"].items()))
    if mask:
        print("\nwhere the tracks compete (within 6 dB of each other%s):" % (", after --gains" if a.gains else ""))
        any_ = False
        for b in mask:
            if b["competing"]:
                any_ = True
                print("  %-9s %5d-%-5d Hz  %s" % (b["band"], b["lo"], b["hi"], "  vs  ".join(
                    "%s %.0f dB" % (os.path.basename(p), v) for v, p in b["competing"])))
                print("            %s" % b["hint"])
        if not any_:
            print("  none: each band has a clear owner")
        print("  (levels show where to listen; they do not prove that masking is audible)")
    return 0


def cmd_align(a):
    from studio import align
    r = align.offset(a.ref, a.other, max_offset=a.max_offset, window=a.window, start=a.start)
    if a.out and r["confidence"] >= 0.2:             # no match: an "aligned" copy would only mislead
        r["output"] = align.apply(a.other, a.out, r["offset_s"])
    if out_json(a, r):
        return 0 if r["confidence"] >= 0.2 else 1
    late = r["offset_s"]
    print("%s is %.4f s (%d samples at 48 kHz) %s than %s" % (os.path.basename(a.other), abs(late), abs(r["offset_samples_48k"]),
                                                             "later" if late >= 0 else "earlier", os.path.basename(a.ref)))
    print("  confidence %.2f (%s, %s pass, +-%.1f ms)" % (r["confidence"], r["verdict"], r["method"], r["precision_s"] * 1000))
    print("  in mix.json: give it \"at\": %.4f relative to the reference%s" % (-late, "" if late < 0 else
                                                                               " (a negative \"at\" drops its head)"))
    if a.out:
        print("  aligned copy -> %s" % a.out if r.get("output") else "  no aligned copy written: the match is not reliable")
    return 0 if r["confidence"] >= 0.2 else 1


def cmd_mix(a):
    from studio import mixdown
    spec = mixdown.load(a.spec)
    base = os.path.dirname(os.path.abspath(a.spec))
    r = mixdown.render(spec, a.out, base=base, stems_dir=a.stems, dry_run=a.dry_run)
    if out_json(a, r):
        return 0
    if a.dry_run or a.show_command:
        print(r["command"])
        if a.dry_run:
            return 0
    for t in r["tracks"]:
        print("  %-14s at %6.2fs  %6.2fs  %+5.1f dB  pan %+.2f%s" % (t["name"], t["at"], t["length"], t["gain_db"], t["pan"],
                                                                    "  ducks under " + t["duck_under"] if t["duck_under"] else ""))
    print("%s\n  %s" % (r["output"], ff.describe(r["measure"])))
    print("  headroom %.1f dB (32-bit float, not yet mastered)" % r.get("headroom_db", float("nan")))
    for s in r["stems"]:
        m = s["measure"]
        print("  stem %-14s %s LUFS  TP %s  -> %s" % (s["name"], m.get("lufs"), m.get("true_peak_db"), s["path"]))
    for w in r["warnings"]:
        print("  warn " + w)
    print("next: sound.py master %s <final file> --preset <name>" % r["output"])
    return 0


def _over(a):
    return {"lufs": a.lufs, "true_peak": a.true_peak, "sample_rate": a.sample_rate, "bits": a.bits,
            "bitrate": getattr(a, "bitrate", None), "channels": getattr(a, "channels", None)}


def cmd_master(a):
    from studio import deliver
    over = _over(a)
    ch = over.pop("channels")
    r = deliver.master(a.src, a.out, preset=a.preset, strategy=a.strategy, channels=ch, receipt=not a.no_receipt, **over)
    if out_json(a, r):
        return 0 if r["verify"]["pass"] else 1
    b = r["before"]
    print("before  %s" % ff.describe(b))
    print("target  %s: %s" % (r["target"]["preset"], r["target"].get("about", "")))
    print("method  %s -> %s%s" % (r["strategy"], r["normalization"],
                                  " (gain %+.1f dB)" % r["gain_db"] if r.get("gain_db") is not None else ""))
    for n in r["notes"]:
        print("  note: " + n)
    print(deliver.format_verify(r["verify"]))
    if a.show_command:
        for c in r["commands"]:
            print("$ " + c)
    return 0 if r["verify"]["pass"] else 1


def cmd_verify(a):
    from studio import deliver
    over = _over(a)
    over.pop("bitrate", None)
    code, all_ = 0, []
    for f in a.files:
        r = deliver.verify(f, preset=a.preset, receipt=not a.no_receipt, duration=a.duration, **over)
        all_.append(r)
        if not r["pass"]:
            code = 1
        if not a.json:
            print(deliver.format_verify(r))
    out_json(a, all_ if len(all_) > 1 else all_[0])
    return code


def cmd_presets(a):
    from studio import deliver
    data = deliver.presets()
    if out_json(a, data):
        return 0
    for name, p in data["presets"].items():
        if p["mode"] == "lufs":
            goal = "%s LUFS +-%s, TP <= %s" % (p["lufs"], p.get("tolerance", 0.5), p["true_peak"])
        elif p["mode"] == "rms":
            goal = "RMS %s..%s dB, peak <= %s" % (p["rms_range"][0], p["rms_range"][1], p["peak"])
        else:
            goal = "peak %s dBTP" % p["true_peak"]
        print("%-15s %-9s %-32s %s Hz %s" % (name + ("*" if name == data["default"] else ""), p["kind"], goal,
                                            p["sample_rate"], p["format"] + (" %s-bit" % p["bits"] if p.get("bits") else "")))
        print("    %s" % p["about"])
    print("\n* default. standard = published spec; platform = platform recommendation (confirm the current page); "
          "practice = a starting point.\nA written spec from the client always wins: --lufs / --true-peak / --sample-rate override.")
    return 0


def cmd_compare(a):
    from studio import deliver
    r = deliver.compare(a.files, a.out, labels=a.labels.split(",") if a.labels else None, lang=a.lang, title=a.title)
    if not out_json(a, r):
        print(deliver.format_compare(r))
    return 0


def cmd_audition(a):
    from studio import deliver
    r = deliver.audition(a.files, a.out, labels=a.labels.split(",") if a.labels else None, lang=a.lang, title=a.title)
    if not out_json(a, r):
        for it in r["items"]:
            print("  %-28s %s" % (it["file"], ff.describe(it["measure"])))
        print("open: %s\nnot verified: %s" % (r["page"], r["not_verified"]))
    return 0


# ---------------------------------------------------------------- parser

def build():
    ap = argparse.ArgumentParser(prog="sound.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", action="version", version="sound-studio " + __version__)
    sub = ap.add_subparsers(dest="cmd", metavar="<command>")

    def add(name, fn, help_, js=True):
        p = sub.add_parser(name, help=help_, description=help_)
        p.set_defaults(fn=fn)
        if js:
            p.add_argument("--json", action="store_true", help="machine-readable output")
        return p

    p = add("doctor", cmd_doctor, "what works on this machine (tiers), and what to install for more")
    p.add_argument("--net", action="store_true", help="also check that each sound source is reachable")

    p = add("recipes", cmd_recipes, "list built-in sound recipes (needs numpy)")
    p.add_argument("query", nargs="?", default="")
    p.add_argument("--params", action="store_true", help="show each recipe's parameters and defaults")

    p = add("make", cmd_make, "synthesize one recipe to a file (needs numpy)")
    p.add_argument("recipe")
    p.add_argument("out")
    p.add_argument("--set", action="append", metavar="NAME=VALUE", help="recipe parameter; repeat as needed")
    p.add_argument("--peak", type=float, default=-1.0, help="true-peak level in dBTP (default -1)")
    p.add_argument("--lufs", type=float, help="also aim for this loudness (long sounds only)")
    p.add_argument("--bits", type=int, choices=(16, 24, 32), default=24)
    p.add_argument("--png", help="also draw waveform + spectrogram")

    p = add("note", cmd_note, "play notes on an instrument to a file: builtin/<name>, a Surge preset, or an .sfz")
    p.add_argument("spec")
    p.add_argument("out")
    p.add_argument("--notes", default="60", help="MIDI numbers or names, e.g. \"C3 E3 G3\" or 48,52,55")
    p.add_argument("--length", type=float, default=1.0)
    p.add_argument("--gap", type=float, default=0.1, help="silence between notes when played in sequence")
    p.add_argument("--chord", action="store_true", help="play the notes together")
    p.add_argument("--velocity", type=int, default=100)
    p.add_argument("--tail", type=float, default=2.0)
    p.add_argument("--peak", type=float, default=-1.0)
    p.add_argument("--bits", type=int, choices=(16, 24, 32), default=24)
    p.add_argument("--engine", choices=("auto", "sfizz", "sampler"), default="auto")

    p = add("pack", cmd_pack, "build a set of sounds from pack.json, each mastered and verified to one preset")
    p.add_argument("spec")
    p.add_argument("out_dir")
    p.add_argument("--preset", help="override the preset named in the file (default sfx)")
    p.add_argument("--lang", default="en", help="language of the audition page (en, zh)")

    p = add("find", cmd_find, "list sounds you can load: built-in instruments, Surge presets, SFZ instruments")
    p.add_argument("query", nargs="?", default="")
    p.add_argument("--kind", choices=("all", "builtin", "surge", "sfz"), default="all")

    p = add("probe", cmd_probe, "measure an instrument (or a file): attack, decay, and the pitches it really plays")
    p.add_argument("spec")
    p.add_argument("notes", nargs="*", help="MIDI numbers or names (default 60)")
    p.add_argument("--length", type=float, default=2.0)
    p.add_argument("--velocity", type=int, default=110)

    p = add("sfzmap", cmd_sfzmap, "key / velocity map of an SFZ instrument, and whether its samples are present")
    p.add_argument("spec")

    p = add("check", cmd_check, "read a file without ears: loudness over time, bands, silences, the arc around a hit")
    p.add_argument("file")
    p.add_argument("--bpm", type=float)
    p.add_argument("--hit", type=float, help="time of the sync point (seconds)")
    p.add_argument("--dip", type=float, help="require this many dB of breath before the hit")
    p.add_argument("--lift", type=float, help="require the hit to be this many dB above what came before")
    p.add_argument("--loop", action="store_true", help="check that the end runs into the start")
    p.add_argument("--png", help="draw waveform + spectrogram")

    p = add("inspect", cmd_inspect, "facts about files: format, loudness, peaks, silences, mono sum, bands")
    p.add_argument("files", nargs="+")
    p.add_argument("--bands", action="store_true", help="level per frequency band")
    p.add_argument("--masking", action="store_true", help="where two or more tracks compete, band by band")
    p.add_argument("--gains", help="mix gains in dB, one per file, applied before --masking (e.g. 0,-8)")

    p = add("align", cmd_align, "time offset between two recordings of the same thing")
    p.add_argument("ref")
    p.add_argument("other")
    p.add_argument("--max-offset", type=float, default=10.0)
    p.add_argument("--window", type=float, default=30.0, help="seconds analysed")
    p.add_argument("--start", type=float, default=0.0)
    p.add_argument("--out", help="write an aligned copy of <other>")

    p = add("mix", cmd_mix, "mix files from a JSON description (see references/mixing.md)")
    p.add_argument("spec")
    p.add_argument("out")
    p.add_argument("--stems", metavar="DIR", help="also write every track as it sits in the mix")
    p.add_argument("--dry-run", action="store_true", help="print the ffmpeg command and stop")
    p.add_argument("--show-command", action="store_true")

    def target_args(p, bitrate=True):
        p.add_argument("--preset", help="delivery preset (list them: sound.py presets)")
        p.add_argument("--lufs", type=float, help="integrated loudness target")
        p.add_argument("--true-peak", type=float, dest="true_peak", help="true-peak ceiling in dBTP")
        p.add_argument("--sample-rate", type=int, dest="sample_rate")
        p.add_argument("--bits", type=int, choices=(16, 24, 32))
        p.add_argument("--no-receipt", action="store_true", help="do not write <file>.receipt.json")
        if bitrate:
            p.add_argument("--bitrate", help="for lossy formats, e.g. 192k")
            p.add_argument("--channels", type=int, choices=(1, 2))

    p = add("master", cmd_master, "bring a file to a delivery spec, then re-measure the decoded result")
    p.add_argument("src")
    p.add_argument("out")
    target_args(p)
    p.add_argument("--strategy", choices=("auto", "loudnorm", "limit", "peak"), default="auto")
    p.add_argument("--show-command", action="store_true")

    p = add("verify", cmd_verify, "re-measure delivered files against a spec; writes a receipt, exit 1 on FAIL")
    p.add_argument("files", nargs="+")
    target_args(p, bitrate=False)
    p.add_argument("--duration", type=float, help="required duration in seconds")

    add("presets", cmd_presets, "list delivery presets")

    p = add("compare", cmd_compare, "loudness-matched A/B: matched copies, tonal differences, an audition page")
    p.add_argument("files", nargs="+")
    p.add_argument("--out", required=True, metavar="DIR")
    p.add_argument("--labels", help="comma-separated, one per file")
    p.add_argument("--title")
    p.add_argument("--lang", default="en")

    p = add("audition", cmd_audition, "an audition page for a set of files as they are (no level matching)")
    p.add_argument("files", nargs="+")
    p.add_argument("--out", required=True, metavar="DIR")
    p.add_argument("--labels")
    p.add_argument("--title")
    p.add_argument("--lang", default="en")

    from studio import libs, sources
    sources.add_cli(sub)
    libs.add_cli(sub)
    return ap


def main(argv=None):
    ap = build()
    a = ap.parse_args(argv)
    if not getattr(a, "fn", None):
        ap.print_help()
        return 2
    try:
        return int(a.fn(a) or 0)
    except Fail as e:
        sys.stderr.write("%s\n" % e)
        return 2
    except ff.FFError as e:
        sys.stderr.write("%s\n" % e)
        return 1
    except (ValueError, LookupError) as e:           # bad specs, unknown sounds, bad JSON descriptions
        sys.stderr.write("%s: %s\n" % (type(e).__name__, e))
        return 2
    except FileNotFoundError as e:
        sys.stderr.write("no such file: %s\n" % (e.filename or e))
        return 2
    except BrokenPipeError:
        return 0
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
