"""The command line as an agent uses it: every command, its output, its exit code.

Exit codes: 0 done, 1 the audio or the network said no (FAIL, no match, source down),
2 the request was wrong (bad arguments, unknown names, missing files)."""
import json
import os
import subprocess
import sys
import unittest

import _util
from _util import TempCase, cli, need_both, need_ffmpeg, need_numpy

from studio import ff

SOUND = os.path.join(_util.SCRIPTS, "sound.py")


def jcli(*args):
    code, out, err = cli(*(args + ("--json",)))
    try:
        return code, json.loads(out), err
    except ValueError:
        raise AssertionError("not JSON (exit %s): %r %r" % (code, out[:300], err[:300]))


class Basics(TempCase):
    def test_runs_as_a_script(self):
        p = subprocess.run([sys.executable, SOUND, "--version"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertEqual(p.returncode, 0)
        self.assertTrue(p.stdout.decode().startswith("sound-studio 0.1.0"))
        p = subprocess.run([sys.executable, SOUND, "presets"], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           cwd=self.tmp)                                     # from any working directory
        self.assertEqual(p.returncode, 0)
        self.assertIn("podcast", p.stdout.decode())

    def test_no_command_and_unknown_command(self):
        code, out, _ = cli()
        self.assertEqual(code, 2)
        self.assertIn("doctor", out)
        self.assertEqual(cli("remix")[0], 2)
        self.assertEqual(cli("make")[0], 2)

    def test_every_command_has_help(self):
        import sound
        ap = sound.build()
        sub = [a for a in ap._actions if a.__class__.__name__ == "_SubParsersAction"][0]
        want = set("doctor recipes make note pack find probe sfzmap check inspect align mix master verify presets "
                   "compare audition search pixabay freesound mixkit kenney get libs".split())
        self.assertEqual(set(sub.choices), want)
        for name in sorted(want):
            code, out, _ = cli(name, "--help")
            self.assertEqual(code, 0, name)
            self.assertIn("usage: sound.py " + name, out)

    def test_doctor_reports_tiers(self):
        code, d, _ = jcli("doctor")
        self.assertEqual(code, 0)
        self.assertIn(d["tier"], (0, 1, 2))
        expect = 0 if not _util.HAVE_NUMPY else 1
        self.assertGreaterEqual(d["tier"], expect if _util.HAVE_FFMPEG else 0)
        code, out, _ = cli("doctor")
        self.assertIn("ffmpeg", out)
        self.assertIn("numpy", out)
        if _util.HAVE_FFMPEG:
            self.assertIn("output formats", out)
            self.assertIn("wav flac aiff", out)
        self.assertNotIn(os.path.expanduser("~") + "/.", out.replace(os.environ["SOUND_STUDIO_CACHE"], ""))

    def test_presets(self):
        code, out, _ = cli("presets")
        self.assertEqual(code, 0)
        for name in ("program", "podcast", "broadcast-r128", "audiobook-acx", "ui", "game-sfx", "loop"):
            self.assertIn(name, out)
        code, d, _ = jcli("presets")
        self.assertEqual(d["default"], "program")

    def test_missing_files_are_exit_2(self):
        for args in (("inspect", self.path("nope.wav")), ("master", self.path("nope.wav"), self.path("o.wav")),
                     ("mix", self.path("nope.json"), self.path("o.wav")), ("pack", self.path("nope.json"), self.tmp)):
            code, _, err = cli(*args)
            self.assertIn(code, (1, 2), args)
            self.assertTrue(err.strip(), args)
            self.assertNotIn("Traceback", err)

    def test_libs_list_is_offline(self):
        code, out, _ = cli("libs", "list")
        self.assertEqual(code, 0)
        self.assertIn("vsco2ce", out)
        self.assertIn("vcsl", out)
        self.assertIn("CC0", out)


@need_numpy
class Synthesis(TempCase):
    def test_recipes(self):
        code, d, _ = jcli("recipes")
        self.assertEqual(code, 0)
        self.assertEqual(len(d), 29)
        self.assertEqual(sorted(set(r["category"] for r in d)), ["bed", "game", "interface", "movement", "weight"])
        code, out, _ = cli("recipes", "impact", "--params")
        self.assertIn("size=1.0", out)
        params = dict((r["name"], r["params"]) for r in d)
        self.assertEqual(params["noise_sweep"]["seconds"], "<required>")
        self.assertIsNone(params["riser"]["note"])                           # optional: None is its default
        self.assertEqual([n for n, p in params.items() if "<required>" in p.values()], ["noise_sweep"])
        code, d, _ = jcli("recipes", "game")
        self.assertEqual(sorted(r["name"] for r in d), ["jump", "pickup", "powerup", "zap"])

    def test_find_builtin(self):
        code, out, _ = cli("find", "--kind", "builtin")
        self.assertEqual(code, 0)
        self.assertEqual(len(out.split()), 12)
        self.assertIn("builtin/drumkit", out.split())
        code, out, _ = cli("find", "zzz-no-such", "--kind", "builtin")
        self.assertEqual(out.strip().splitlines()[0][:1] in ("(", "n", "N"), True, out)

    def test_bad_requests_are_exit_2_with_advice(self):
        code, _, err = cli("make", "woosh", self.path("x.wav"))
        self.assertEqual(code, 2)
        self.assertIn("did you mean whoosh", err)
        code, _, err = cli("make", "whoosh", self.path("x.wav"), "--set", "length=2")
        self.assertEqual(code, 2)
        self.assertIn("it takes: seconds", err)
        code, _, err = cli("make", "noise_sweep", self.path("x.wav"))
        self.assertEqual(code, 2)
        self.assertIn("--set seconds=", err)
        code, _, err = cli("make", "whoosh", self.path("x.wav"), "--set", "seconds")
        self.assertEqual(code, 2)
        code, _, err = cli("note", "builtin/theremin", self.path("x.wav"))
        self.assertEqual(code, 2)
        self.assertIn("drumkit", err)
        code, _, err = cli("note", "builtin/keys", self.path("x.wav"), "--notes", "H9")
        self.assertEqual(code, 2)
        self.assertFalse(os.path.exists(self.path("x.wav")))

    def test_probe_names_what_it_found(self):
        code, d, _ = jcli("probe", "builtin/bass", "36")
        self.assertEqual(code, 0)
        self.assertEqual(d[0]["note"], 36)
        self.assertIn("sub", [f[0] for f in d[0]["findings"]])                 # it has a sub oscillator, and says so
        code, out, _ = cli("probe", "builtin/marimba", "C4", "C5")
        self.assertEqual(len([l for l in out.splitlines() if l.startswith("builtin/marimba note")]), 2)

    def test_sfzmap_flags_missing_samples(self):
        import numpy as np
        from studio import wav
        d = os.path.dirname(self.path("lib", "x"))
        wav.write(os.path.join(d, "a.wav"), np.sin(np.arange(4800) / 10.0) * 0.5)
        sfz = os.path.join(d, "t.sfz")
        with open(sfz, "w") as fh:
            fh.write("<region> sample=a.wav lokey=40 hikey=60 pitch_keycenter=50\n<region> sample=b.wav key=61\n")
        code, out, _ = cli("sfzmap", sfz)
        self.assertEqual(code, 1)
        self.assertIn("(file missing)", out)
        self.assertIn("40-60", out)


@need_both
class MakeAndRead(TempCase):
    def test_make_measures_what_it_wrote(self):
        out = self.path("w.wav")
        code, d, _ = jcli("make", "whoosh", out, "--set", "seconds=0.8", "--peak", "-3", "--png", self.path("w.png"))
        self.assertEqual(code, 0)
        self.assertAlmostEqual(d["measure"]["true_peak_db"], -3.0, delta=0.15)
        self.assertAlmostEqual(d["measure"]["duration"], 0.8, delta=0.02)
        self.assertEqual(d["params"], {"seconds": 0.8})
        self.assertEqual((d["measure"]["sample_rate"], d["measure"]["bits"]), (48000, 24))
        with open(self.path("w.png"), "rb") as fh:
            self.assertEqual(fh.read(4), b"\x89PNG")
        code, text, _ = cli("make", "ambience", self.path("a.wav"), "--set", "seconds=4", "--set", "kind=rain",
                            "--set", "loop=true", "--lufs", "-20", "--bits", "16")
        self.assertEqual(code, 0)
        self.assertIn("-20.", text)
        self.assertEqual(ff.probe(self.path("a.wav"))["bits"], 16)

    def test_note(self):
        out = self.path("n.wav")
        code, d, _ = jcli("note", "builtin/keys", out, "--notes", "A3 C4 E4", "--chord", "--length", "0.8", "--tail", "0.6")
        self.assertEqual(code, 0)
        self.assertEqual((d["notes"], d["engine"]), ([57, 60, 64], "builtin"))
        self.assertAlmostEqual(d["measure"]["duration"], 1.4, delta=0.05)
        code, d, _ = jcli("note", "builtin/drumkit", self.path("d.wav"), "--notes", "36,38,42", "--length", "0.2",
                          "--gap", "0.3", "--tail", "0.3")
        self.assertAlmostEqual(d["measure"]["duration"], 1.5, delta=0.05)

    def _impact(self, breath):
        import sound_kit as sk
        mix = sk.timeline(3.5)
        sk.place(mix, sk.riser(1.35 if breath else 1.6), 0, -10)
        sk.place(mix, sk.impact(), 1.5, -3)
        return sk.write(self.path("hit-%s.wav" % breath), sk.master(sk.fade(mix, fade_out=0.6)))

    def test_check_passes_and_fails_on_the_arc(self):
        code, out, _ = cli("check", self._impact(True), "--hit", "1.5", "--dip", "4", "--lift", "3", "--png", self.path("c.png"))
        self.assertEqual(code, 0, out)
        self.assertIn("arc at 1.50 s", out)
        self.assertEqual(out.strip().splitlines()[-2], "PASS")
        self.assertTrue(os.path.getsize(self.path("c.png")) > 1000)
        code, out, _ = cli("check", self._impact(False), "--hit", "1.5", "--dip", "4")
        self.assertEqual(code, 1)
        self.assertIn("FAIL no breath before the hit", out)
        code, d, _ = jcli("check", self._impact(True), "--bpm", "120")
        self.assertEqual(code, 0)
        self.assertEqual(d["step_s"], 0.5)
        self.assertEqual(len(d["steps_db"]), 7)

    def test_check_loop(self):
        cli("make", "ambience", self.path("loop.wav"), "--set", "seconds=3", "--set", "loop=true")
        code, out, _ = cli("check", self.path("loop.wav"), "--loop")
        self.assertEqual(code, 0, out)
        self.assertIn("loop seam", out)
        cli("make", "riser", self.path("riser.wav"))                         # loud end, quiet start: no click,
        code, out, _ = cli("check", self.path("riser.wav"), "--loop")         # but a bump every time round
        self.assertEqual(code, 0)
        self.assertIn("WARN loop: the end is", out)
        import numpy as np
        import sound_kit as sk
        t = np.arange(int(1.0025 * 48000)) / 48000.0                          # 100.25 cycles: ends on a crest
        sk.write(self.path("cut.wav"), np.sin(2 * np.pi * 100 * t) * 0.5)
        code, out, _ = cli("check", self.path("cut.wav"), "--loop")
        self.assertEqual(code, 1)
        self.assertIn("FAIL loop seam: the wrap jumps", out)

    def test_probe_a_file(self):
        cli("make", "tone", self.path("t.wav"), "--set", "note=69", "--set", "seconds=1.0")
        code, d, _ = jcli("probe", self.path("t.wav"))
        self.assertEqual(code, 0)
        self.assertAlmostEqual(d[0]["early"][0], 69.0, delta=0.1)

    def test_pack_builds_masters_verifies_and_lists(self):
        cli("make", "pop", self.path("src", "own.wav"))
        spec = self.path("src", "pack.json")
        with open(spec, "w") as fh:
            json.dump({"title": "Test pack", "preset": "ui", "items": [
                {"name": "tap", "recipe": "click", "about": "primary button"},
                {"name": "on", "recipe": "toggle", "params": {"on": True}},
                {"name": "chime", "instrument": "builtin/bell", "notes": [[84, 0, 0.4, 100], [88, 0.1, 0.4, 90]], "tail": 0.8},
                {"name": "mine", "file": "own.wav"},
                {"name": "boom", "recipe": "boom", "preset": "game-sfx"}]}, fh)
        out = os.path.dirname(self.path("out", "x"))
        code, text, _ = cli("pack", spec, out, "--lang", "zh")
        self.assertEqual(code, 0, text)
        self.assertEqual(text.count("ok  "), 5)
        self.assertIn("not verified:", text)
        files = sorted(os.listdir(out))
        self.assertEqual(files, sorted(["audition.html", "pack.json"] + [n + e for n in ("tap", "on", "chime", "mine", "boom")
                                                                       for e in (".wav", ".wav.receipt.json")]))
        with open(os.path.join(out, "pack.json"), encoding="utf-8") as fh:
            man = json.load(fh)
        self.assertEqual([i["name"] for i in man["items"]], ["tap", "on", "chime", "mine", "boom"])
        self.assertTrue(all(i["pass"] for i in man["items"]))
        self.assertEqual(man["failed"], [])
        self.assertAlmostEqual(man["items"][0]["measure"]["true_peak_db"], -6.0, delta=0.2)   # ui preset
        self.assertAlmostEqual(man["items"][4]["measure"]["true_peak_db"], -3.0, delta=0.2)   # its own preset
        self.assertEqual(ff.probe(os.path.join(out, "tap.wav"))["bits"], 16)
        with open(os.path.join(out, "audition.html"), encoding="utf-8") as fh:
            page = fh.read()
        self.assertIn("Test pack", page)
        self.assertIn("primary button", page)

    def test_pack_reports_the_item_that_failed(self):
        spec = self.path("p.json")
        with open(spec, "w") as fh:
            json.dump({"items": [{"name": "ok", "recipe": "tick"}, {"name": "bad", "recipe": "kaboom"},
                                 {"name": "worse", "recipe": "click", "params": {"loudness": 11}}]}, fh)
        out = os.path.dirname(self.path("o2", "x"))
        code, text, _ = cli("pack", spec, out)
        self.assertEqual(code, 1)
        self.assertIn("FAIL bad", text)
        self.assertIn("no recipe 'kaboom'", text)
        self.assertIn("FAIL worse", text)
        self.assertTrue(os.path.isfile(os.path.join(out, "ok.wav")))
        with open(spec, "w") as fh:
            json.dump({"items": [{"name": "a", "recipe": "tick"}, {"name": "a", "recipe": "pop"}]}, fh)
        self.assertEqual(cli("pack", spec, out)[0], 2)
        with open(spec, "w") as fh:
            json.dump({"items": [{"name": "../escape", "recipe": "tick"}]}, fh)
        self.assertEqual(cli("pack", spec, out)[0], 2)
        with open(spec, "w") as fh:
            json.dump({"items": []}, fh)
        self.assertEqual(cli("pack", spec, out)[0], 2)

    def test_the_shipped_examples_build(self):
        ex = os.path.join(_util.SKILL, "assets", "examples")
        for name, count in (("ui-pack.json", 9), ("game-pack.json", 8)):
            out = os.path.dirname(self.path(name + "-out", "x"))
            code, text, _ = cli("pack", os.path.join(ex, name), out)
            self.assertEqual(code, 0, text)
            self.assertEqual(text.count("ok  "), count, name)
        for script, hit in (("impact.py", True), ("loop.py", False)):
            out = os.path.dirname(self.path(script + "-out", "x"))
            p = subprocess.run([sys.executable, os.path.join(ex, script), out],
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=self.tmp)
            self.assertEqual(p.returncode, 0, p.stderr.decode()[-400:])
            self.assertIn("PASS", p.stdout.decode())
            self.assertTrue(os.path.isfile(os.path.join(out, script.replace(".py", ".wav"))))


@need_ffmpeg
class MixAndDeliver(TempCase):
    def setUp(self):
        TempCase.setUp(self)
        from test_mix_deliver import lavfi
        self.voice = lavfi(self.path("voice.wav"), "anoisesrc=d=6:c=pink:a=0.5:s=7:r=48000,bandpass=f=1200:t=h:w=1500,"
                           "volume='if(lt(mod(t,1.7),0.9),1,0.02)':eval=frame,aformat=cl=mono")
        self.bed = lavfi(self.path("bed.wav"), "anoisesrc=d=8:c=brown:a=0.4:s=4:r=44100,lowpass=f=5000,aformat=cl=stereo")
        self.spec = self.path("mix.json")
        with open(self.spec, "w") as fh:
            json.dump({"tracks": [{"name": "voice", "file": "voice.wav", "at": 0.5, "highpass": 80},
                                  {"name": "music", "file": "bed.wav", "gain_db": -8, "fade_out": 1.0,
                                   "duck": {"by": "voice", "threshold_db": -35, "ratio": 6}}]}, fh)

    def test_inspect(self):
        code, out, _ = cli("inspect", self.voice, self.bed, "--bands")
        self.assertEqual(code, 0)
        self.assertIn("48000 Hz/1ch", out)
        self.assertIn("44100 Hz/2ch", out)
        self.assertIn("bands: sub", out)
        self.assertIn("LUFS", out)
        code, out, _ = cli("inspect", self.voice, self.bed, "--masking", "--gains", "0,-8")
        self.assertEqual(code, 0)
        self.assertIn("where the tracks compete", out)
        self.assertIn("do not prove", out)
        code, d, _ = jcli("inspect", self.voice)
        self.assertEqual(d["files"][0]["channels"], 1)
        self.assertIsNone(d["masking"])
        self.assertEqual(cli("inspect", self.voice, "--masking")[0], 2)
        self.assertEqual(cli("inspect", self.voice, self.bed, "--masking", "--gains", "0")[0], 2)

    def test_mix_master_verify_compare(self):
        out, stems = self.path("out", "mix.wav"), os.path.dirname(self.path("stems", "x"))
        code, text, _ = cli("mix", self.spec, out, "--dry-run")
        self.assertEqual(code, 0)
        self.assertIn("ffmpeg ", text)
        self.assertFalse(os.path.exists(out))
        code, text, _ = cli("mix", self.spec, out, "--stems", stems)
        self.assertEqual(code, 0, text)
        self.assertIn("headroom", text)
        self.assertEqual(sorted(os.listdir(stems)), ["music.wav", "voice.wav"])

        _util.need_encoder(self, "libmp3lame")
        final = self.path("out", "final.mp3")
        code, text, _ = cli("master", out, final, "--preset", "podcast")
        self.assertEqual(code, 0, text)
        self.assertIn("PASS  final.mp3", text)
        self.assertIn("not verified:", text)
        self.assertTrue(os.path.isfile(final + ".receipt.json"))
        self.assertEqual(cli("master", out, out)[0], 2)                       # never overwrites its source

        code, text, _ = cli("verify", final, "--preset", "podcast", "--no-receipt")
        self.assertEqual(code, 0, text)
        code, text, _ = cli("verify", final, out, "--preset", "broadcast-r128", "--no-receipt")
        self.assertEqual(code, 1)
        self.assertEqual(text.count("FAIL  "), 2)
        self.assertIn("FAIL integrated loudness", text)
        code, d, _ = jcli("verify", final, "--preset", "podcast", "--no-receipt", "--duration", "8")
        self.assertEqual(code, 0)
        self.assertTrue(d[0]["pass"] if isinstance(d, list) else d["pass"])
        self.assertEqual(cli("verify", final, "--preset", "cassette")[0], 2)

        ab = os.path.dirname(self.path("ab", "x"))
        code, text, _ = cli("compare", out, final, "--out", ab, "--labels", "mix,master", "--lang", "zh")
        self.assertEqual(code, 0, text)
        self.assertIn("matched on integrated loudness", text)
        self.assertTrue(os.path.isfile(os.path.join(ab, "audition.html")))
        self.assertEqual(cli("compare", out, "--out", ab)[0], 2)
        page = os.path.dirname(self.path("page", "x"))
        code, text, _ = cli("audition", out, final, "--out", page, "--title", "Round 1")
        self.assertEqual(code, 0)
        self.assertEqual(sorted(os.listdir(page)), ["audition.html", "final.mp3", "mix.wav"])

    def test_master_overrides(self):
        out = self.path("o.flac")
        code, d, _ = jcli("master", self.bed, out, "--lufs", "-18", "--true-peak", "-2", "--sample-rate", "48000",
                          "--bits", "16", "--channels", "1", "--no-receipt")
        self.assertEqual(code, 0)
        v = d["verify"]
        self.assertTrue(v["pass"])
        self.assertEqual((v["format"]["codec"], v["format"]["sample_rate"], v["format"]["channels"]), ("flac", 48000, 1))
        self.assertAlmostEqual(v["measured"]["lufs"], -18.0, delta=0.6)
        self.assertLessEqual(v["measured"]["true_peak_db"], -1.95)
        self.assertFalse(os.path.exists(out + ".receipt.json"))

    def test_bad_mix_description_is_exit_2(self):
        with open(self.spec, "w") as fh:
            json.dump({"tracks": [{"file": "voice.wav", "volume": -3}]}, fh)
        code, _, err = cli("mix", self.spec, self.path("x.wav"))
        self.assertEqual(code, 2)
        self.assertIn("unknown key volume", err)
        self.assertNotIn("Traceback", err)
        with open(self.spec, "w") as fh:
            fh.write("{")
        self.assertEqual(cli("mix", self.spec, self.path("x.wav"))[0], 2)

    def test_align(self):
        late = self.path("late.wav")
        ff.run(["ffmpeg", "-v", "error", "-y", "-i", self.voice, "-af", "adelay=delays=120:all=1", "-c:a", "pcm_s24le", late])
        fixed = self.path("fixed.wav")
        code, out, _ = cli("align", self.voice, late, "--out", fixed)
        self.assertEqual(code, 0, out)
        self.assertIn("late.wav is 0.1200 s (5760 samples at 48 kHz) later than voice.wav", out)
        self.assertIn('"at": -0.1200', out)
        self.assertTrue(os.path.isfile(fixed))
        code, d, _ = jcli("align", late, self.voice)
        self.assertAlmostEqual(d["offset_s"], -0.12, delta=0.0005)
        other = self.path("other.wav")
        code, out, _ = cli("align", self.voice, self.bed, "--out", other)
        if code == 1:                                                         # no match: say so, write nothing
            self.assertIn("no aligned copy written", out)
            self.assertFalse(os.path.exists(other))
        else:
            self.assertNotIn("solid match", out)


if __name__ == "__main__":
    unittest.main()
