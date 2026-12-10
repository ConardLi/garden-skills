"""Tier 0 (stdlib + ffmpeg): measuring files, mixing from a JSON description, aligning takes,
mastering to a preset, the verification receipt and the loudness-matched A/B.

Inputs are generated with ffmpeg itself, so this file runs without numpy."""
import array
import json
import math
import os
import unittest

import _util
from _util import TempCase, need_ffmpeg

from studio import align, deliver, ff, mixdown


def lavfi(path, graph, extra=()):
    """Render an ffmpeg source/filter graph to a 24-bit WAV."""
    ff.run(["ffmpeg", "-hide_banner", "-nostats", "-v", "error", "-y", "-f", "lavfi", "-i", graph] + list(extra)
           + ["-c:a", "pcm_s24le", str(path)])
    return str(path)


def rms_db(path, start, duration):
    """Plain RMS of a span, decoded the way a player would hear it."""
    x = array.array("f")
    x.frombytes(ff.decode_raw(path, sample_rate=8000, channels=1, start=start, duration=duration))
    if not len(x):
        return -120.0
    return 10 * math.log10(sum(v * v for v in x) / len(x) + 1e-12)


class Sources(TempCase):
    """Reusable inputs: a 'voice' that talks for a second and pauses for a second, a steady bed."""

    def voice(self, seconds=6):
        return lavfi(self.path("voice.wav"), "anoisesrc=d=%d:c=pink:a=0.5:s=7:r=48000,"
                     "bandpass=f=1200:t=h:w=1500,volume='if(lt(mod(t,2),1),1,0)':eval=frame,aformat=cl=mono" % seconds)

    def bed(self, seconds=8, freq=220):
        return lavfi(self.path("bed.wav"), "sine=f=%d:d=%d:r=48000,volume=-10dB,aformat=cl=stereo" % (freq, seconds))

    def noise(self, name="noise.wav", seconds=6, seed=1, colour="pink", amp=0.3):
        return lavfi(self.path(name), "anoisesrc=d=%d:c=%s:a=%s:s=%d:r=48000,aformat=cl=stereo" % (seconds, colour, amp, seed))


@need_ffmpeg
class Measure(Sources):
    def test_probe_and_measure(self):
        p = lavfi(self.path("t.wav"), "sine=f=1000:d=2:r=44100,volume=-12dB,aformat=cl=stereo")
        info = ff.probe(p)
        self.assertEqual((info["sample_rate"], info["channels"], info["codec"], info["bits"]), (44100, 2, "pcm_s24le", 24))
        m = ff.measure(p)
        for k in ff.MEASURE_KEYS:
            self.assertIn(k, m)
        self.assertAlmostEqual(m["duration"], 2.0, delta=0.01)
        # ffmpeg's sine source is 1/8 full scale (-18.06 dBFS), -12 dB of gain, and -3.01 dB per
        # channel when it spreads mono over two: -33.07. A 1 kHz tone at that peak in both
        # channels reads the same number in LUFS.
        self.assertAlmostEqual(m["peak_db"], -33.07, delta=0.2)
        self.assertAlmostEqual(m["lufs"], -33.07, delta=0.3)
        self.assertIn("LUFS", ff.describe(m))
        self.assertIn("44100 Hz/2ch", ff.describe(m))

    def test_digital_silence_reads_as_a_number(self):
        p = lavfi(self.path("s.wav"), "anullsrc=r=48000:cl=stereo,atrim=duration=1")
        m = ff.measure(p)
        self.assertIsNone(m["lufs"])
        self.assertIsNone(m["peak_db"])                              # minus infinity: no level to report
        self.assertEqual(m["noise_floor_db"], ff.SILENCE_DB)
        self.assertEqual(ff.silences(p), [(0.0, 1.0)])

    def test_shape_bands_silences_mono(self):
        p = lavfi(self.path("gap.wav"), "sine=f=100:d=3:r=48000,volume='if(between(t,1,2),0,4)':eval=frame,"
                  "afade=t=in:st=0:d=0.01,aformat=cl=stereo")
        s = ff.silences(p)
        self.assertEqual(len(s), 1)
        self.assertAlmostEqual(s[0][0], 1.0, delta=0.05)
        self.assertAlmostEqual(s[0][1], 2.0, delta=0.05)
        b = ff.bands(p)
        self.assertEqual([n for n, _, _ in ff.BANDS], ["sub", "bass", "low-mid", "mid", "presence", "sibilance", "air"])
        self.assertGreater(b["bass"]["rms_db"], b["mid"]["rms_db"] + 20)
        self.assertAlmostEqual(ff.mono_loss(p), 0.0, delta=0.2)
        inv = lavfi(self.path("inv.wav"), "sine=f=300:d=1:r=48000,aformat=cl=mono,asplit[a][b];[b]volume=-1[c];"
                    "[a][c]join=inputs=2:channel_layout=stereo")
        self.assertLess(ff.mono_loss(inv), -20)                      # opposite polarity: gone in mono

    def test_prep_trims_and_converts(self):
        src = lavfi(self.path("raw.wav"), "sine=f=800:d=0.5:r=44100,volume=4,adelay=300:all=1,apad=pad_dur=0.6,aformat=cl=mono")
        self.assertAlmostEqual(ff.measure(src)["onset_s"], 0.3, delta=0.02)
        out = ff.prep(src, self.path("raw.prep.wav"))
        m = ff.measure(out)
        self.assertEqual(m["sample_rate"], 48000)
        self.assertLess(m["onset_s"], 0.02)
        self.assertAlmostEqual(m["duration"], 0.5, delta=0.08)

    def test_errors(self):
        with self.assertRaises(ff.FFError):
            ff.probe(self.path("missing.wav"))
        junk = self.path("junk.wav")
        with open(junk, "w") as fh:
            fh.write("not audio")
        with self.assertRaises(ff.FFError):
            ff.measure(junk)
        self.assertEqual(ff.quote(["ffmpeg", "-i", "my file.wav"]), "ffmpeg -i 'my file.wav'")


class MixSpec(unittest.TestCase):
    """Pure helpers: no ffmpeg needed."""

    def test_pan_law(self):
        l, r = mixdown.pan_gains(0.0, mono=True)
        self.assertAlmostEqual(l, 1.0, places=6)
        self.assertAlmostEqual(r, 1.0, places=6)
        l, r = mixdown.pan_gains(-1.0, mono=True)
        self.assertAlmostEqual(l, math.sqrt(2), places=6)
        self.assertAlmostEqual(r, 0.0, places=6)
        self.assertEqual(mixdown.pan_gains(0.5, mono=False), (0.5, 1.0))          # stereo: balance, never a boost
        self.assertAlmostEqual(mixdown.lin(-6.0206), 0.5, places=4)

    def test_automation_expression(self):
        e = mixdown.automation_expr([[2, -6], [0, 0], [4, -6]])
        self.assertTrue(e.startswith("volume=volume='pow(10,("))
        self.assertIn("eval=frame", e)
        self.assertIn("if(lt(t,2),0+(-6)*(t-0)/2", e)
        for bad in ([], "x", [[0]], [[0, "loud"]], [[0, 99]], [[-1, 0]]):
            with self.assertRaises(mixdown.MixError):
                mixdown.automation_expr(bad)


@need_ffmpeg
class Mix(Sources):
    def spec(self, **over):
        self.voice()
        self.bed()
        spec = {"tracks": [
            {"name": "voice", "file": "voice.wav", "at": 1.0, "highpass": 80,
             "eq": [{"type": "peak", "f": 3000, "gain_db": 2, "q": 1.0}], "comp": {"threshold_db": -20, "ratio": 2.5}},
            {"name": "music", "file": "bed.wav", "at": 0.0, "gain_db": -4, "fade_in": 0.5, "fade_out": 1.0,
             "duck": {"by": "voice", "threshold_db": -40, "ratio": 8, "release_ms": 150}}]}
        spec.update(over)
        return spec

    def test_voice_over_music_with_ducking_and_stems(self):
        out, stems = self.path("out", "mix.wav"), os.path.dirname(self.path("stems", "x"))
        rep = mixdown.render(self.spec(), out, base=self.tmp, stems_dir=stems)
        info = ff.probe(out)
        self.assertEqual((info["codec"], info["sample_rate"], info["channels"]), ("pcm_f32le", 48000, 2))
        self.assertAlmostEqual(rep["duration"], 8.0, delta=0.01)
        self.assertAlmostEqual(info["duration"], 8.0, delta=0.05)
        self.assertIn("amix", rep["command"])
        self.assertIn("normalize=0", rep["command"])                     # explicit gains, no hidden rescaling
        self.assertIn("sidechaincompress", rep["command"])
        self.assertEqual([t["duck_under"] for t in rep["tracks"]], [None, "voice"])
        self.assertGreater(rep["headroom_db"], 0)
        self.assertEqual(sorted(os.listdir(stems)), ["music.wav", "voice.wav"])
        music = os.path.join(stems, "music.wav")
        talking, pause = rms_db(music, 1.3, 0.6), rms_db(music, 2.5, 0.4)   # voice starts at 1 s: on 1-2, off 2-3
        self.assertLess(talking, pause - 6, "the bed must drop while the voice is on")
        self.assertGreater(rms_db(music, 7.2, 0.5), pause - 12)            # the bed plays on after the voice file ends
        self.assertLess(rms_db(music, 7.9, 0.1), pause - 10)               # ...and fades out
        for s in rep["stems"]:
            self.assertIn("true_peak_db", s["measure"])

    def test_dry_run_writes_nothing_and_shows_the_command(self):
        out = self.path("dry.wav")
        rep = mixdown.render(self.spec(), out, base=self.tmp, dry_run=True)
        self.assertFalse(os.path.exists(out))
        self.assertTrue(rep["command"].startswith("ffmpeg "))
        self.assertNotIn("measure", rep)

    def test_trim_loop_mute_pan_and_duration(self):
        self.bed(seconds=2, freq=440)
        spec = {"sample_rate": 44100, "duration": 5.0, "tracks": [
            {"name": "loop", "file": "bed.wav", "loop": True, "length": 4.5, "pan": -1.0},
            {"name": "cut", "file": "bed.wav", "at": 1.0, "start": 0.5, "end": 1.0, "pan": 1.0, "gain_db": 6},
            {"name": "off", "file": "bed.wav", "mute": True, "gain_db": 30}]}
        out = self.path("m.wav")
        rep = mixdown.render(spec, out, base=self.tmp)
        self.assertEqual([t["name"] for t in rep["tracks"]], ["loop", "cut"])
        self.assertAlmostEqual([t["length"] for t in rep["tracks"]][1], 0.5, delta=0.01)
        info = ff.probe(out)
        self.assertEqual(info["sample_rate"], 44100)
        self.assertAlmostEqual(info["duration"], 5.0, delta=0.05)
        self.assertGreater(rms_db(out, 3.5, 0.5), -40)                     # the 2 s file is still playing at 3.5 s
        self.assertLess(rms_db(out, 4.7, 0.2), -80)                        # ...and stops at its length
        self.assertEqual(rep["warnings"], [])

    def test_automation_follows_the_line(self):
        self.bed(seconds=6)
        spec = {"tracks": [{"name": "bed", "file": "bed.wav", "automation": [[0, 0], [2, 0], [3, -12], [6, -12]]}]}
        out = self.path("auto.wav")
        mixdown.render(spec, out, base=self.tmp)
        self.assertAlmostEqual(rms_db(out, 0.5, 1.0) - rms_db(out, 4.0, 1.0), 12.0, delta=0.5)

    def test_overload_is_reported_not_hidden(self):
        lavfi(self.path("hot.wav"), "sine=f=200:d=2:r=48000,volume=7.9,aformat=cl=stereo")
        spec = {"tracks": [{"name": "a", "file": "hot.wav"}, {"name": "b", "file": "hot.wav", "gain_db": 3}]}
        rep = mixdown.render(spec, self.path("hot-mix.wav"), base=self.tmp)
        self.assertLess(rep["headroom_db"], 0)
        self.assertTrue(any("over full scale" in w for w in rep["warnings"]))
        self.assertGreater(ff.measure(self.path("hot-mix.wav"))["peak_db"], 0)   # float WAV: nothing was clipped

    def test_bus_processing(self):
        lavfi(self.path("hot.wav"), "sine=f=200:d=2:r=48000,volume=7.9,aformat=cl=stereo")
        spec = {"tracks": [{"name": "a", "file": "hot.wav"}, {"name": "b", "file": "hot.wav"}],
                "bus": {"gain_db": -3, "highpass": 30, "limiter_db": -2.0}}
        rep = mixdown.render(spec, self.path("bus.wav"), base=self.tmp)
        self.assertLessEqual(rep["measure"]["true_peak_db"], -1.5)

    def test_bad_descriptions_fail_with_a_clear_message(self):
        self.bed()
        cases = [
            ({}, "non-empty"),
            ({"tracks": []}, "non-empty"),
            ({"tracks": [{"name": "a"}]}, "no \"file\""),
            ({"tracks": [{"file": "bed.wav", "gain": -3}]}, "unknown key gain"),
            ({"tracks": [{"file": "bed.wav"}], "master": {}}, "unknown key master"),
            ({"tracks": [{"file": "bed.wav", "gain_db": "loud"}]}, "must be a number"),
            ({"tracks": [{"file": "bed.wav", "pan": 3}]}, "within"),
            ({"tracks": [{"file": "bed.wav", "eq": [{"type": "peak", "f": "1000;rm -rf", "gain_db": 1}]}]}, "must be a number"),
            ({"tracks": [{"file": "bed.wav", "eq": [{"type": "tilt", "f": 100}]}]}, "type must be one of"),
            ({"tracks": [{"file": "bed.wav", "duck": {"by": "narrator"}}]}, "not a track"),
            ({"tracks": [{"name": "a", "file": "bed.wav", "duck": {"by": "a"}}]}, "itself"),
            ({"tracks": [{"name": "a", "file": "bed.wav"}, {"name": "a", "file": "bed.wav"}]}, "unique"),
            ({"tracks": [{"file": "bed.wav", "mute": True}]}, "muted"),
            ({"tracks": [{"file": "bed.wav", "start": 3, "end": 2}]}, "end must be after start"),
            ({"tracks": [{"file": "bed.wav", "start": 99}]}, "nothing left"),
            ({"tracks": [{"file": "bed.wav", "loop": True}]}, "needs \"length\""),
            ({"tracks": [{"file": "bed.wav", "automation": [[0, "x"]]}]}, "automation"),
        ]
        for spec, text in cases:
            with self.assertRaises(mixdown.MixError) as c:
                mixdown.build(spec, self.tmp)
            self.assertIn(text, str(c.exception), spec)
        with self.assertRaises((ff.FFError, mixdown.MixError)):
            mixdown.build({"tracks": [{"file": "nowhere.wav"}]}, self.tmp)
        bad = self.path("bad.json")
        with open(bad, "w") as fh:
            fh.write("{tracks:")
        with self.assertRaises(mixdown.MixError):
            mixdown.load(bad)

    def test_a_filter_value_cannot_inject_into_the_graph(self):
        self.bed()
        for key, value in (("highpass", "80,volume=100"), ("fade_in", "1:st=0[x];amovie=/etc/passwd"), ("at", "0|0")):
            with self.assertRaises(mixdown.MixError):
                mixdown.build({"tracks": [{"file": "bed.wav", key: value}]}, self.tmp)

    def test_inspect_and_masking(self):
        low = lavfi(self.path("low.wav"), "sine=f=100:d=2:r=48000,volume=4,aformat=cl=stereo")
        low2 = lavfi(self.path("low2.wav"), "sine=f=140:d=2:r=48000,volume=3,aformat=cl=stereo")
        high = lavfi(self.path("high.wav"), "sine=f=3000:d=2:r=48000,volume=4,aformat=cl=stereo")
        rows = mixdown.inspect([low, low2, high], bands=True)
        self.assertEqual([os.path.basename(r["path"]) for r in rows], ["low.wav", "low2.wav", "high.wav"])
        for r in rows:
            self.assertIn("mono_loss_db", r)
            self.assertIn("silences", r)
        by = dict((m["band"], m) for m in mixdown.masking(rows))
        self.assertEqual(len(by["bass"]["competing"]), 2)
        self.assertTrue(by["bass"]["hint"])
        self.assertEqual(by["presence"]["competing"], [])
        after = dict((m["band"], m) for m in mixdown.masking(rows, gains=[0, -20, 0]))
        self.assertEqual(after["bass"]["competing"], [])                    # pulled down in the mix: no longer fighting


@need_ffmpeg
class Align(Sources):
    def test_finds_a_delay_to_the_sample(self):
        # bursts of uneven length, like speech: something for the envelope pass to hold on to
        ref = lavfi(self.path("ref.wav"), "anoisesrc=d=6:c=pink:a=0.4:s=3:r=48000,"
                    "volume='if(lt(mod(t,1.7),0.6)+between(t,2.9,3.1),1,0.03)':eval=frame,aformat=cl=stereo")
        late = self.path("late.wav")
        ff.run(["ffmpeg", "-v", "error", "-y", "-i", ref, "-af", "adelay=delays=11400S:all=1,volume=-6dB",
                "-c:a", "pcm_s24le", late])
        r = align.offset(ref, late)
        self.assertAlmostEqual(r["offset_s"], 0.2375, delta=0.0003)
        self.assertEqual(r["offset_samples_48k"], 11400)
        self.assertEqual(r["method"], "waveform")
        self.assertGreater(r["confidence"], 0.5)
        self.assertEqual(r["verdict"], "solid match")
        fixed = self.path("late.aligned.wav")
        align.apply(late, fixed, r["offset_s"])
        self.assertAlmostEqual(align.offset(ref, fixed)["offset_s"], 0.0, delta=0.0003)
        back = align.offset(late, ref)                                       # the other way round: early
        self.assertAlmostEqual(back["offset_s"], -0.2375, delta=0.0003)
        pushed = self.path("ref.pushed.wav")
        align.apply(ref, pushed, back["offset_s"])
        self.assertAlmostEqual(align.offset(late, pushed)["offset_s"], 0.0, delta=0.001)

    @_util.need_numpy
    def test_steady_material_is_placed_by_its_waveform(self):
        ref = self.noise("ref.wav", seconds=5, seed=3)                       # no envelope at all
        late = self.path("late.wav")
        ff.run(["ffmpeg", "-v", "error", "-y", "-i", ref, "-af", "adelay=delays=11400S:all=1,volume=-6dB,highpass=f=200",
                "-c:a", "pcm_s24le", late])
        r = align.offset(ref, late)
        self.assertAlmostEqual(r["offset_s"], 0.2375, delta=0.0003)
        self.assertEqual(r["method"], "waveform")
        self.assertGreaterEqual(r["confidence"], 0.3)

    def test_unrelated_files_are_not_called_a_match(self):
        a, b = self.noise("a.wav", seed=11), self.noise("b.wav", seed=12)
        r = align.offset(a, b)
        self.assertLess(r["confidence"], 0.5)
        self.assertNotEqual(r["verdict"], "solid match")

    def test_too_short(self):
        a = lavfi(self.path("short.wav"), "sine=f=440:d=0.1")
        with self.assertRaises(ff.FFError):
            align.offset(a, a)


class Targets(unittest.TestCase):
    """Preset resolution: pure."""

    def test_presets_are_complete(self):
        data = deliver.presets()
        self.assertEqual(data["default"], "program")
        self.assertEqual(sorted(data["presets"]), sorted(
            ["program", "podcast", "streaming", "social", "broadcast-r128", "broadcast-a85", "audiobook-acx", "sfx",
             "ui", "game-sfx", "loop"]))
        for name, p in data["presets"].items():
            self.assertIn(p["kind"], ("standard", "platform", "practice"), name)
            self.assertIn(p["mode"], ("lufs", "rms", "peak"), name)
            self.assertTrue(p["about"], name)
            self.assertTrue(p.get("true_peak") is not None or p.get("peak") is not None, name)
        self.assertEqual((data["presets"]["broadcast-r128"]["lufs"], data["presets"]["broadcast-r128"]["true_peak"]), (-23, -1.0))
        self.assertEqual((data["presets"]["broadcast-a85"]["lufs"], data["presets"]["broadcast-a85"]["true_peak"]), (-24, -2.0))
        self.assertEqual(data["presets"]["audiobook-acx"]["rms_range"], [-23, -18])

    def test_overrides(self):
        t = deliver.target()
        self.assertEqual((t["preset"], t["lufs"], t["true_peak"]), ("program", -16, -1.0))
        t = deliver.target("sfx", lufs=-18.0, sample_rate=None)
        self.assertEqual((t["mode"], t["lufs"], t["sample_rate"]), ("lufs", -18.0, 48000))
        t = deliver.target(None, true_peak=-2.0)
        self.assertEqual(t["true_peak"], -2.0)
        self.assertIn("overrides", t["preset"])
        self.assertNotIn("lufs_mono", deliver.target("podcast", lufs=-18))
        with self.assertRaises(deliver.DeliverError) as c:
            deliver.target("vinyl")
        self.assertIn("podcast", str(c.exception))

    def test_codec_arguments(self):
        self.assertEqual(deliver.codec_args("a.wav", {"bits": 16}), ["-c:a", "pcm_s16le"])
        self.assertEqual(deliver.codec_args("a.wav", {}), ["-c:a", "pcm_s24le"])
        self.assertEqual(deliver.codec_args("a.mp3", {"bitrate": "128k"}), ["-c:a", "libmp3lame", "-b:a", "128k"])
        self.assertEqual(deliver.codec_args("a.opus", {})[:2], ["-c:a", "libopus"])
        self.assertEqual(deliver.codec_args("a.flac", {"bits": 16})[:4], ["-c:a", "flac", "-sample_fmt", "s16"])
        for bad in (("a.wav", {"bits": 20}), ("a.wma", {})):
            with self.assertRaises(deliver.DeliverError):
                deliver.codec_args(*bad)


@need_ffmpeg
class Deliver(Sources):
    def programme(self, name="mix.wav"):
        """Six seconds with a quiet half and a loud half, like a real mix."""
        return lavfi(self.path(name), "anoisesrc=d=6:c=pink:a=0.25:s=5:r=48000,lowpass=f=6000,"
                     "volume='if(lt(t,3),0.4,1)':eval=frame,aformat=cl=stereo")

    def test_master_to_the_default_and_write_a_receipt(self):
        src, dst = self.programme(), self.path("out", "final.wav")
        rep = deliver.master(src, dst)
        v = rep["verify"]
        self.assertTrue(v["pass"], deliver.format_verify(v))
        self.assertAlmostEqual(rep["after"]["lufs"], -16.0, delta=0.5)
        self.assertLessEqual(rep["after"]["true_peak_db"], -1.0 + 0.05)
        self.assertIn(rep["normalization"], ("linear", "dynamic"))
        self.assertEqual((v["format"]["sample_rate"], v["format"]["bits"], v["format"]["codec"]), (48000, 24, "pcm_s24le"))
        with open(dst + ".receipt.json", encoding="utf-8") as fh:
            saved = json.load(fh)
        self.assertEqual(saved["file"], "final.wav")
        self.assertEqual(saved["source"], "mix.wav")
        self.assertEqual(len(saved["sha256"]), 64)
        self.assertTrue(saved["commands"] and all(c.startswith("ffmpeg ") for c in saved["commands"]))
        self.assertIn("no one has listened", saved["not_verified"])
        self.assertEqual([c["name"] for c in saved["checks"]][:2], ["integrated loudness", "true peak"])
        self.assertFalse(os.path.exists(dst + ".receipt.json.part"))
        text = deliver.format_verify(v)
        self.assertTrue(text.startswith("PASS  final.wav"))
        self.assertIn("not verified:", text)

    def test_lossy_output_is_measured_after_decoding(self):
        _util.need_encoder(self, "libmp3lame")
        src, dst = self.programme(), self.path("ep.mp3")
        rep = deliver.master(src, dst, preset="podcast")
        v = rep["verify"]
        self.assertTrue(v["pass"], deliver.format_verify(v))
        self.assertEqual((v["format"]["codec"], v["format"]["sample_rate"]), ("mp3", 44100))
        self.assertAlmostEqual(v["measured"]["lufs"], -16.0, delta=1.0)
        self.assertLessEqual(v["measured"]["true_peak_db"], -0.95)          # the ceiling holds after the codec

    def test_mono_podcast_targets_minus_19(self):
        _util.need_encoder(self, "libmp3lame")
        src = lavfi(self.path("vo.wav"), "anoisesrc=d=5:c=pink:a=0.2:s=9:r=48000,bandpass=f=1000:t=h:w=1500,aformat=cl=mono")
        rep = deliver.master(src, self.path("vo.mp3"), preset="podcast")
        self.assertTrue(rep["verify"]["pass"], deliver.format_verify(rep["verify"]))
        self.assertAlmostEqual(rep["verify"]["measured"]["lufs"], -19.0, delta=1.0)
        self.assertEqual(rep["verify"]["format"]["channels"], 1)

    def test_strategies(self):
        src = self.programme()
        hot = deliver.master(src, self.path("hot.wav"), lufs=-9.0, strategy="limit")
        self.assertTrue(hot["verify"]["pass"], deliver.format_verify(hot["verify"]))
        self.assertGreater(hot["limited_db"], 0)
        self.assertAlmostEqual(hot["after"]["lufs"], -9.0, delta=0.6)
        self.assertLessEqual(hot["after"]["true_peak_db"], -0.95)
        peak = deliver.master(src, self.path("peak.wav"), preset="sfx")
        self.assertAlmostEqual(peak["after"]["true_peak_db"], -1.0, delta=0.15)
        r128 = deliver.master(src, self.path("r128.wav"), preset="broadcast-r128")
        self.assertAlmostEqual(r128["after"]["lufs"], -23.0, delta=0.5)
        self.assertTrue(r128["verify"]["pass"])

    def test_short_effects_and_format_rules(self):
        src = lavfi(self.path("tap.wav"), "sine=f=1800:d=0.08:r=44100,afade=t=out:st=0.02:d=0.06,volume=3,aformat=cl=mono")
        rep = deliver.master(src, self.path("tap-ui.wav"), preset="ui")
        v = rep["verify"]
        self.assertTrue(v["pass"], deliver.format_verify(v))
        self.assertEqual((v["format"]["bits"], v["format"]["sample_rate"]), (16, 48000))
        self.assertAlmostEqual(v["measured"]["true_peak_db"], -6.0, delta=0.2)
        self.assertIn("leading silence", [c["name"] for c in v["checks"]])
        _util.need_encoder(self, "libopus")
        opus = deliver.master(self.programme("m2.wav"), self.path("x.opus"))  # a WAV preset, an Opus name
        self.assertTrue(opus["verify"]["pass"], deliver.format_verify(opus["verify"]))
        self.assertTrue(any("because that is the output you named" in n for n in opus["notes"]))

    def test_a_missing_encoder_is_named_before_any_work(self):
        from unittest import mock
        src = self.programme()
        with mock.patch.object(ff, "encoders", lambda: frozenset(["flac", "aac", "pcm_s24le"])):
            self.assertEqual(deliver.writable_formats(), ["wav", "flac", "aiff", "m4a"])
            with self.assertRaises(deliver.DeliverError) as c:
                deliver.master(src, self.path("x.ogg"))
            self.assertIn("libvorbis", str(c.exception))
            self.assertIn("wav, flac, aiff, m4a", str(c.exception))
            self.assertFalse(os.path.exists(self.path("x.ogg")))
        self.assertIn("flac", ff.encoders())
        self.assertIn("pcm_s24le", ff.encoders())

    def test_refusals(self):
        src = self.programme()
        with self.assertRaises(deliver.DeliverError):
            deliver.master(src, src)
        silent = lavfi(self.path("silent.wav"), "anullsrc=r=48000:cl=stereo,atrim=duration=2")
        with self.assertRaises(deliver.DeliverError):
            deliver.master(silent, self.path("s-out.wav"))
        with self.assertRaises(deliver.DeliverError):
            deliver.master(src, self.path("out.wma"))
        with self.assertRaises(deliver.DeliverError):
            deliver.master(src, self.path("out.wav"), preset="cassette")
        self.assertFalse(os.path.exists(self.path("out.wav")))

    def test_verify_says_which_line_failed(self):
        src = self.programme()
        v = deliver.verify(src, preset="broadcast-r128", receipt=False)
        self.assertFalse(v["pass"])
        failed = [c["name"] for c in v["checks"] if not c["ok"]]
        self.assertIn("integrated loudness", failed)
        self.assertNotIn("receipt", v)
        self.assertFalse(os.path.exists(src + ".receipt.json"))
        self.assertTrue(deliver.format_verify(v).startswith("FAIL  mix.wav"))
        hot = lavfi(self.path("hot.wav"), "sine=f=1000:d=4:r=44100,volume=8,aformat=cl=stereo")
        v = deliver.verify(hot, preset="ui", receipt=False, duration=3.0)
        failed = dict((c["name"], c) for c in v["checks"] if not c["ok"])
        self.assertEqual(sorted(failed), ["bit depth", "duration", "peak level", "sample rate"])
        self.assertEqual(failed["sample rate"]["measured"], 44100)
        silent = lavfi(self.path("silent.wav"), "anullsrc=r=48000:cl=stereo,atrim=duration=1")
        v = deliver.verify(silent, receipt=False)
        self.assertFalse(v["pass"])
        self.assertEqual(v["checks"][0]["name"], "not silent")

    def test_warnings_do_not_fail_but_are_recorded(self):
        inv = lavfi(self.path("inv.wav"), "anoisesrc=d=4:c=pink:a=0.3:s=2:r=48000,aformat=cl=mono,asplit[a][b];"
                    "[b]volume=-1[c];[a][c]join=inputs=2:channel_layout=stereo")
        rep = deliver.master(inv, self.path("inv-out.wav"))
        v = rep["verify"]
        self.assertTrue(v["pass"])
        self.assertTrue(any("mono" in w for w in v["warnings"]), v["warnings"])

    @_util.need_numpy
    def test_loop_preset_checks_the_seam(self):
        cut = lavfi(self.path("cut.wav"), "sine=f=100:d=2.0025:r=48000,volume=4,aformat=cl=stereo")
        rep = deliver.master(cut, self.path("cut-loop.wav"), preset="loop")
        seam = [c for c in rep["verify"]["checks"] if c["name"] == "loop seam"]
        self.assertTrue(seam and not seam[0]["ok"])
        self.assertFalse(rep["verify"]["pass"])
        whole = lavfi(self.path("whole.wav"), "sine=f=100:d=2:r=48000,volume=4,aformat=cl=stereo")
        rep = deliver.master(whole, self.path("whole-loop.wav"), preset="loop")
        self.assertTrue(rep["verify"]["pass"], deliver.format_verify(rep["verify"]))
        if "libmp3lame" in ff.encoders():
            mp3 = deliver.master(whole, self.path("whole-loop.mp3"), preset="loop")
            self.assertTrue(any("pads the start and end" in w for w in mp3["verify"]["warnings"]))

    def test_compare_matches_loudness_by_turning_down_only(self):
        a = self.programme("a.wav")
        b = self.path("b.wav")
        ff.run(["ffmpeg", "-v", "error", "-y", "-i", a, "-af", "volume=-7dB,highshelf=f=4000:g=6", "-c:a", "pcm_s24le", b])
        out = os.path.dirname(self.path("ab", "x"))
        rep = deliver.compare([a, b], out, labels=["old", "new mix"], title="Round 2")
        self.assertEqual(rep["matched_on"], "lufs")
        gains = [it["match_gain_db"] for it in rep["items"]]
        self.assertTrue(all(g <= 0.0 for g in gains), gains)
        self.assertEqual(max(gains), 0.0)
        levels = [it["matched"]["lufs"] for it in rep["items"]]
        self.assertAlmostEqual(levels[0], levels[1], delta=0.2)
        self.assertGreater(rep["items"][1]["tone_vs_first"]["air"], 2.0)   # the brighter one shows up as brighter
        self.assertEqual([it["label"] for it in rep["items"]], ["old", "new mix"])
        files = sorted(os.listdir(out))
        self.assertEqual(files, ["audition.html", "compare.json", "new-mix_b.wav", "old_a.wav"])
        with open(os.path.join(out, "audition.html"), encoding="utf-8") as fh:
            page = fh.read()
        self.assertNotIn("/*__DATA__*/null", page)
        self.assertIn("Round 2", page)
        self.assertIn("new-mix_b.wav", page)
        self.assertNotIn("http://", page.replace("http://www.w3.org", ""))  # offline page: no remote resources
        self.assertNotIn("https://", page)
        text = deliver.format_compare(rep)
        self.assertIn("matched on integrated loudness", text)
        with self.assertRaises(deliver.DeliverError):
            deliver.compare([a], out)

    def test_compare_falls_back_for_short_files(self):
        a = lavfi(self.path("s1.wav"), "sine=f=900:d=0.15:r=48000,volume=6")
        b = lavfi(self.path("s2.wav"), "sine=f=900:d=0.15:r=48000,volume=2")
        rep = deliver.compare([a, b], os.path.dirname(self.path("ab2", "x")))
        self.assertEqual(rep["matched_on"], "rms_db")
        self.assertEqual(rep["items"][1]["match_gain_db"], 0.0)
        self.assertAlmostEqual(rep["items"][0]["match_gain_db"], -9.54, delta=0.3)

    def test_audition_page_escapes_its_data(self):
        a = self.programme("a.wav")
        out = os.path.dirname(self.path("page", "x"))
        data = deliver.audition([a], out, labels=["</script><script>alert(1)</script>"], lang="zh", title="试听")
        with open(data["page"], encoding="utf-8") as fh:
            page = fh.read()
        self.assertNotIn("</script><script>alert(1)", page)
        self.assertIn("试听", page)
        self.assertTrue(os.path.isfile(os.path.join(out, "a.wav")))


if __name__ == "__main__":
    unittest.main()
