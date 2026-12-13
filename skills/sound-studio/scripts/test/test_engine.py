"""Tier 1 (numpy): WAV I/O, DSP, metering, recipes, instruments, the arrangement session, the
SFZ sampler, the measurements an agent reads instead of listening, and the kit's old names."""
import json
import os
import struct
import unittest

import _util
from _util import TempCase, need_both, need_numpy

if _util.HAVE_NUMPY:
    import numpy as np
    import sound_kit as sk
    from studio import SR, analyze, dsp, meter, png, sampler, score, synth, wav


def sine(freq=440.0, seconds=1.0, level_db=0.0, sr=48000, phase=0.0):
    t = np.arange(int(seconds * sr)) / float(sr)
    return np.sin(2 * np.pi * freq * t + phase) * 10 ** (level_db / 20.0)


def level(x):
    return float(20 * np.log10(np.sqrt(np.mean(np.asarray(x, dtype=np.float64) ** 2)) + 1e-12))


@need_numpy
class Wav(TempCase):
    def test_roundtrip_every_depth(self):
        x = np.vstack([sine(440, 0.25, -6), sine(660, 0.25, -12)])
        for bits, tol in ((16, 2.0 ** -15), (24, 2.0 ** -23), (32, 1e-7)):
            p = self.path("t%d.wav" % bits)
            wav.write(p, x, bits=bits)
            y, sr = wav.read(p)
            self.assertEqual(sr, 48000)
            self.assertEqual(y.shape, x.shape)
            self.assertEqual(y.dtype, np.float32)
            self.assertLess(float(np.max(np.abs(y - x))), tol * 1.01, bits)

    def test_shapes_rates_and_conversion_on_read(self):
        p = self.path("mono.wav")
        wav.write(p, sine(1000, 0.5, -6, sr=22050), sr=22050)
        y, sr = wav.read(p)
        self.assertEqual((y.shape[0], sr), (1, 22050))
        y, sr = wav.read(p, sr=48000, channels=2)
        self.assertEqual((y.shape, sr), ((2, 24000), 48000))
        self.assertTrue(np.array_equal(y[0], y[1]))
        self.assertAlmostEqual(float(np.max(np.abs(y))), 0.5, delta=0.02)

    def test_write_refuses_bad_audio(self):
        with self.assertRaises(ValueError):
            wav.write(self.path("nan.wav"), np.array([0.0, np.nan]))
        with self.assertRaises(ValueError):
            wav.write(self.path("bits.wav"), np.zeros(8), bits=12)
        with self.assertRaises(FileNotFoundError):
            wav.read(self.path("missing.wav"))

    def test_full_scale_is_clipped_not_wrapped(self):
        p = self.path("hot.wav")
        wav.write(p, np.array([[2.0, -2.0, 1.0, -1.0]]), bits=16)
        y, _ = wav.read(p)
        self.assertTrue(np.all(y[0, [0, 2]] > 0.999))
        self.assertTrue(np.all(y[0, [1, 3]] <= -1.0 + 1e-6))

    def test_reads_extensible_and_8_bit(self):
        body = struct.pack("<4B", 128, 255, 0, 128)
        fmt = struct.pack("<HHIIHH", 1, 1, 8000, 8000, 1, 8)
        data = b"RIFF" + struct.pack("<I", 36 + len(body)) + b"WAVE" + b"fmt " + struct.pack("<I", 16) + fmt \
            + b"data" + struct.pack("<I", len(body)) + body
        p = self.path("u8.wav")
        with open(p, "wb") as fh:
            fh.write(data)
        y, sr = wav.read(p)
        self.assertEqual(sr, 8000)
        self.assertEqual([round(float(v), 2) for v in y[0]], [0.0, 0.99, -1.0, 0.0])


@need_numpy
class Dsp(unittest.TestCase):
    def test_db_helpers(self):
        self.assertAlmostEqual(float(dsp.db(-6.0206)), 0.5, places=4)
        self.assertAlmostEqual(float(dsp.to_db(0.5)), -6.0206, places=3)
        self.assertEqual(dsp.stereo(np.zeros(10)).shape, (2, 10))
        self.assertEqual(dsp.mono(np.ones((2, 10))).shape[-1], 10)

    def test_filters_pass_and_stop(self):
        low, high = sine(100, 1.0, -6), sine(8000, 1.0, -6)
        self.assertAlmostEqual(level(dsp.lowpass(low, 1000)), level(low), delta=0.3)
        self.assertLess(level(dsp.lowpass(high, 1000, order=2)), level(high) - 40)
        self.assertLess(level(dsp.highpass(low, 1000, order=2)), level(low) - 40)
        self.assertAlmostEqual(level(dsp.highpass(high, 1000)), level(high), delta=0.3)
        boosted = dsp.filt(sine(1000, 1.0, -20), "peak", 1000, q=1.0, gain_db=6.0)
        self.assertAlmostEqual(level(boosted), level(sine(1000, 1.0, -20)) + 6.0, delta=0.3)

    def test_fade_and_declick(self):
        x = np.ones((2, 4800))
        y = dsp.fade(x, 0.01, 0.02)
        self.assertEqual(float(y[0, 0]), 0.0)
        self.assertAlmostEqual(float(y[0, -1]), 0.0, places=2)
        self.assertEqual(float(y[0, 2400]), 1.0)
        z = dsp.declick(np.ones(4800))
        self.assertLess(abs(float(z[0])), 0.01)
        self.assertLess(abs(float(z[-1])), 0.01)

    def test_trim_and_reverse(self):
        x = np.zeros((2, 1000))
        x[:, 100:200] = np.linspace(0.1, 1.0, 100)
        t = dsp.trim(x)
        self.assertEqual(t.shape, (2, 100))
        r = dsp.reverse(x)
        self.assertAlmostEqual(float(r[0, 0]), 1.0)
        self.assertAlmostEqual(float(r[0, -1]), 0.1)
        self.assertEqual(dsp.trim(np.zeros((2, 500))).shape, (2, 0))        # the old kit raised IndexError
        self.assertEqual(dsp.trim(np.zeros(500)).shape, (0,))

    def test_true_peak_sees_between_the_samples(self):
        # a quarter-rate sine sampled 45 degrees off its crest: samples reach 0.707, the wave reaches 1.0
        x = sine(12000, 0.5, 0.0, phase=np.pi / 4)
        self.assertAlmostEqual(float(dsp.to_db(dsp.peak(x))), -3.01, delta=0.05)
        self.assertAlmostEqual(dsp.true_peak_db(x), 0.0, delta=0.1)
        self.assertEqual(dsp.true_peak_db(np.zeros(0)), -240.0)

    def test_limiter_holds_the_true_peak(self):
        rng = np.random.RandomState(1)
        x = np.vstack([sine(60, 1.0, 6.0) + rng.randn(48000) * 0.2, sine(61, 1.0, 6.0)])
        y = dsp.limiter(x, ceiling_db=-1.0)
        self.assertLessEqual(dsp.true_peak_db(y), -1.0)
        self.assertGreater(dsp.true_peak_db(y), -2.0)
        quiet = sine(440, 0.2, -20)
        self.assertTrue(np.allclose(dsp.limiter(quiet, -1.0), quiet))        # nothing over: untouched
        self.assertEqual(dsp.limiter(np.zeros((2, 0))).shape, (2, 0))

    def test_resample_and_rate_change(self):
        x = sine(440, 0.5)
        up = dsp.resample(x, 2.0)
        self.assertAlmostEqual(len(up), len(x) / 2, delta=2)
        f = np.fft.rfftfreq(len(up), 1 / 48000.0)[int(np.argmax(np.abs(np.fft.rfft(up))))]
        self.assertAlmostEqual(f, 880, delta=4)
        y = dsp.change_sr(np.vstack([x, x]), 48000, 44100)
        self.assertEqual(y.shape, (2, 22050))
        f = np.fft.rfftfreq(y.shape[1], 1 / 44100.0)[int(np.argmax(np.abs(np.fft.rfft(y[0]))))]
        self.assertAlmostEqual(f, 440, delta=3)

    def test_pan_width_and_loop(self):
        x = dsp.stereo(sine(440, 0.2, -6))
        left = dsp.pan(x, -1.0)
        self.assertLess(level(left[1]), level(left[0]) - 60)
        self.assertLess(level(dsp.width(x, 0.0)[0] - dsp.width(x, 0.0)[1]), -100)
        rng = np.random.RandomState(3)
        noise = dsp.lowpass(rng.randn(2, 48000), 2000)
        loop = dsp.crossfade_loop(noise, 0.25)
        self.assertEqual(loop.shape[1], 48000 - 12000)
        hard = analyze.loop_seam(noise)
        soft = analyze.loop_seam(loop)
        self.assertLess(soft["excess_db"], hard["excess_db"])

    def test_effects_are_finite_and_keep_shape(self):
        x = dsp.stereo(sine(440, 0.3, -6))
        for y in (dsp.reverb(x, 0.6, tail=False), dsp.delay(x, 0.1, tail=False), dsp.drive(x, 0.7),
                  dsp.crush(x, 6), dsp.normalize(x, -3.0)):
            self.assertEqual(y.shape, x.shape)
            self.assertTrue(np.isfinite(y).all())
        self.assertAlmostEqual(float(dsp.to_db(dsp.peak(dsp.normalize(x, -3.0)))), -3.0, places=3)
        self.assertGreater(dsp.reverb(x, 0.6).shape[1], x.shape[1])
        env = dsp.duck_env(48000, [0.5], depth_db=-9.0)
        self.assertAlmostEqual(float(20 * np.log10(env.min())), -9.0, delta=0.5)
        self.assertAlmostEqual(float(env[0]), 1.0, places=3)


@need_numpy
class Meter(TempCase):
    def test_lufs_of_a_stereo_1k_sine(self):
        # BS.1770: a 0 dBFS 1 kHz sine in one channel reads -3.01 LKFS; in both channels 0.0
        x = np.vstack([sine(997, 3.0, -20.0)] * 2)
        self.assertAlmostEqual(meter.lufs(x), -20.0, delta=0.15)
        self.assertAlmostEqual(meter.lufs(x[:1]), -23.0, delta=0.15)

    def test_gating_ignores_silence(self):
        x = np.vstack([sine(997, 3.0, -20.0)] * 2)
        padded = np.concatenate([x, np.zeros((2, 48000 * 6))], axis=1)
        # ungated, six seconds of silence would pull the reading down by 4.8 LU; gated, only the
        # three half-filled blocks at the edge count (0.22 LU)
        self.assertAlmostEqual(meter.lufs(padded), meter.lufs(x), delta=0.3)

    def test_too_short_or_silent_has_no_loudness(self):
        self.assertIsNone(meter.lufs(np.zeros((2, 48000))))
        self.assertIsNone(meter.lufs(np.vstack([sine(997, 0.2)] * 2)))
        s = meter.summary(np.zeros((2, 4800)))
        self.assertIsNone(s["lufs"])
        self.assertEqual(s["clipped"], 0)

    def test_summary(self):
        x = np.vstack([sine(440, 1.0, -6), -sine(440, 1.0, -6)])
        s = meter.summary(x)
        self.assertEqual((s["duration"], s["sample_rate"], s["channels"]), (1.0, 48000, 2))
        self.assertAlmostEqual(s["peak_db"], -6.0, delta=0.05)
        self.assertAlmostEqual(s["corr"], -1.0, delta=0.01)
        self.assertEqual(meter.summary(np.ones((2, 100)))["clipped"], 100)
        self.assertAlmostEqual(meter.summary(np.vstack([x[0] + 0.1, x[1]]))["dc_offset"], 0.1, delta=0.005)

    @need_both
    def test_agrees_with_ffmpeg(self):
        rng = np.random.RandomState(7)
        x = dsp.lowpass(rng.randn(2, 48000 * 4), 3000) * 0.1
        x[:, :48000] *= 0.2
        p = self.path("noise.wav")
        wav.write(p, x, bits=32)
        from studio import ff
        m = ff.loudness(p)
        self.assertAlmostEqual(meter.lufs(x), m["lufs"], delta=0.3)
        self.assertAlmostEqual(dsp.true_peak_db(x), m["true_peak_db"], delta=0.5)


@need_numpy
class Synth(unittest.TestCase):
    def test_note_names_chords_scales_patterns(self):
        self.assertEqual(synth.midi("C4"), 60.0)
        self.assertEqual(synth.midi("F#3"), 54.0)
        self.assertEqual(synth.midi("Bb2"), 46.0)
        self.assertEqual(synth.midi(61), 61.0)
        self.assertAlmostEqual(synth.hz("A4"), 440.0)
        self.assertEqual(synth.chord("A3", "min7"), [57, 60, 64, 67])
        self.assertEqual(synth.chord("C4", "maj", inversion=1), [64, 67, 72])
        s = synth.scale("D4", "dorian")
        self.assertEqual((s(0), s(7), s(-1)), (62, 74, 60))
        self.assertEqual(synth.steps("x..x|..x.", 0.25), [0.0, 0.75, 1.5])
        for bad in (lambda: synth.midi("H2"), lambda: synth.chord("C4", "jazz"), lambda: synth.scale("C4", "nope")):
            with self.assertRaises(ValueError):
                bad()

    def test_every_recipe_renders_clean_stereo(self):
        self.assertEqual(len(synth.RECIPES), 29)
        for name, (fn, group, about) in sorted(synth.RECIPES.items()):
            a = fn(seconds=1.0) if name in ("noise_sweep",) else fn()
            self.assertEqual(a.ndim, 2, name)
            self.assertEqual(a.shape[0], 2, name)
            self.assertGreater(a.shape[1], 480, name)
            self.assertTrue(np.isfinite(a).all(), name)
            self.assertLessEqual(float(np.max(np.abs(a))), 1.0 + 1e-6, name)
            self.assertGreater(float(np.max(np.abs(a))), 0.05, name)
            self.assertLess(float(np.max(np.abs(np.mean(a, axis=1)))), 0.005, "%s has a DC offset" % name)
            self.assertTrue(group and about)

    def test_recipes_are_deterministic_and_seeded(self):
        self.assertTrue(np.array_equal(synth.whoosh(), synth.whoosh()))
        self.assertFalse(np.array_equal(synth.whoosh(seed=1), synth.whoosh(seed=2)))
        self.assertTrue(np.array_equal(synth.impact(), synth.impact()))

    def test_shapes_do_what_they_say(self):
        r = synth.riser(2.0)
        self.assertGreater(level(r[:, -24000:]), level(r[:, :24000]) + 6)          # builds up
        w = synth.whoosh(1.0, peak=0.6)
        loud = int(np.argmax(np.convolve(np.mean(w ** 2, axis=0), np.ones(2400), "same"))) / 48000.0
        self.assertAlmostEqual(loud, 0.6, delta=0.15)                                # peaks where asked
        hit = synth.impact()
        self.assertLess(int(np.argmax(np.max(np.abs(hit), axis=0))), 2400)          # transient at the start
        bands = analyze.band_levels(hit)
        self.assertGreater(max(bands["sub"], bands["bass"]), bands["presence"])      # weight sits low
        click = analyze.band_levels(synth.click())
        self.assertGreater(max(click["mid"], click["presence"]), click["sub"] + 12)  # audible on a phone
        self.assertLess(synth.click().shape[1], 0.3 * 48000)

    def test_loopable_ambience(self):
        for kind in ("room", "wind", "rain"):
            a = synth.ambience(3.0, kind=kind, loop=True)
            rep, fails = analyze.check_audio(a, loop=True)
            self.assertEqual(fails, [], kind)
        with self.assertRaises(ValueError):
            synth.ambience(2.0, kind="jungle")

    def test_instruments_play_the_asked_pitch(self):
        self.assertEqual(synth.builtin_names()[0], "drumkit")
        self.assertEqual(len(synth.builtin_names()), 12)
        for name in sorted(synth.INSTRUMENTS):
            a = synth.Builtin(name).render([(69, 0.0, 0.6, 100)], tail=0.5)
            self.assertEqual(a.shape[0], 2, name)
            self.assertTrue(np.isfinite(a).all(), name)
            r = analyze.probe_audio(a / np.max(np.abs(a)), 69, 0.6)
            codes = [c for c, _ in r["findings"]]
            self.assertFalse(set(codes) & set(["silent", "octave", "transposed", "chord"]), "%s: %s" % (name, r))

    def test_builtin_errors_and_velocity(self):
        with self.assertRaises(LookupError):
            synth.Builtin("theremin")
        kit = synth.Builtin("drumkit")
        with self.assertRaises(ValueError):
            kit.render([(1, 0.0, 0.2, 100)])
        with self.assertRaises(ValueError):
            kit.render([])
        with self.assertRaises(ValueError):
            kit.render([(36, 0.0, 0.2, 0)])
        loud = synth.Builtin("keys").render([(60, 0.0, 0.3, 127)], tail=0.2)
        soft = synth.Builtin("keys").render([(60, 0.0, 0.3, 40)], tail=0.2)
        self.assertGreater(dsp.peak(loud), dsp.peak(soft) * 3)
        two = kit.render([(36, 0.0, 0.2, 110), (38, 0.5, 0.2, 110)], tail=0.5)
        self.assertGreater(level(two[:, 24000:26400]), -40)                          # the snare lands at 0.5 s


@need_numpy
class Reading(unittest.TestCase):
    """analyze: what an agent reads instead of listening."""

    def test_judge(self):
        def codes(*a, **k):
            return [c for c, _ in analyze.judge(*a, **k)]
        self.assertEqual(codes(60, [], []), ["silent"])
        self.assertEqual(codes(60, [60.0, 72.0, 79.02], [60.0]), [])
        self.assertEqual(codes(60, [48.0, 60.0], []), ["octave"])                    # strongest an octave down
        self.assertEqual(codes(60, [60.0, 48.0], []), ["sub"])                       # sub layer under the note
        self.assertEqual(codes(60, [72.0], []), ["octave"])
        self.assertEqual(codes(60, [63.0], []), ["transposed"])
        self.assertEqual(codes(60, [60.0, 64.0, 67.0], []), ["chord"])
        self.assertEqual(codes(60, [60.0, 77.4], []), ["inharmonic"])
        self.assertEqual(codes(60, [60.0], [60.6]), ["drift"])
        self.assertEqual(codes(36, [48.0, 55.02], [], faint=[36.1, 48.0]), [])       # weak fundamental
        self.assertEqual(codes(None, [57.0, 69.0], []), [])                          # a file: nothing to compare with

    def test_probe_of_plain_tones(self):
        a = dsp.stereo(dsp.fade(sine(440, 1.0, -3), 0.01, 0.05))
        r = analyze.probe_audio(a, 69, 1.0)
        self.assertEqual(r["findings"], [])
        self.assertAlmostEqual(r["early"][0], 69.0, delta=0.1)
        both = dsp.stereo(sine(440, 1.0, -6) + sine(554.37, 1.0, -6))
        self.assertEqual([c for c, _ in analyze.probe_audio(both, 69, 1.0)["findings"]], ["chord"])
        self.assertEqual(analyze.probe_audio(np.zeros((2, 48000)), 69, 1.0)["findings"][0][0], "silent")
        self.assertEqual(analyze.note_name(69), "A4")

    def _arc(self, breath):
        mix = score.timeline(3.5)
        swell = synth.riser(1.5 - (0.15 if breath else 0.0))
        score.place(mix, swell, 0.0, -10)
        if not breath:
            score.place(mix, synth.noise(0.4, channels=2) * 0.3, 1.3, -6)
        score.place(mix, synth.impact(), 1.5, -3)
        return mix

    def test_arc_pass_and_fail(self):
        rep, fails = analyze.check_audio(self._arc(True), hit=1.5, dip_db=4, lift_db=3)
        self.assertEqual(fails, [])
        self.assertGreater(rep["arc"]["dip_db"], 20)
        self.assertAlmostEqual(rep["arc"]["loudest_s"], 1.5, delta=0.1)
        self.assertIn("PASS", analyze.format_check(rep))
        rep, fails = analyze.check_audio(self._arc(False), hit=1.5, dip_db=4)
        self.assertEqual(len(fails), 1)
        self.assertIn("no breath", fails[0])
        self.assertIn("FAIL", analyze.format_check(rep))
        rep, fails = analyze.check_audio(self._arc(True), hit=2.5, dip_db=4)       # wrong sync point
        self.assertTrue(any("loudest moment" in f for f in fails))

    def test_loop_seam(self):
        tone_ = dsp.stereo(sine(100, 1.0025, -6))                                   # ends on a crest: a click
        _, fails = analyze.check_audio(tone_, loop=True)
        self.assertTrue(any("will click" in f for f in fails), fails)
        rng = np.random.RandomState(5)
        bed = dsp.lowpass(rng.randn(2, 96000), 1500) * 0.2
        _, fails = analyze.check_audio(dsp.fade(bed, 0.3, 0.3), loop=True)
        self.assertTrue(any("level drops" in f for f in fails), fails)
        _, fails = analyze.check_audio(dsp.crossfade_loop(bed, 0.25), loop=True)
        self.assertEqual(fails, [])

    def test_warnings_bands_silences_and_steps(self):
        x = np.zeros((2, 96000))
        x[:, :24000] = dsp.fade(sine(80, 0.5, -1), 0.02, 0.05)
        x[:, 72000:] = dsp.fade(sine(6000, 0.5, -20), 0.02, 0.05)
        rep, fails = analyze.check_audio(x, bpm=120)
        self.assertEqual(fails, [])
        self.assertEqual(rep["step_s"], 0.5)
        self.assertEqual(len(rep["steps_db"]), 4)
        self.assertGreater(rep["steps_db"][0], rep["steps_db"][3])
        self.assertLess(rep["steps_db"][1], -70)
        self.assertEqual([(round(a, 1), round(b, 1)) for a, b in rep["silences"]], [(0.5, 1.5)])
        self.assertGreater(rep["bands_db"]["bass"], rep["bands_db"]["mid"] + 20)
        hot = np.vstack([sine(440, 1.0, 0.0) * 1.2, -sine(440, 1.0, 0.0) * 1.2]).clip(-1, 1) + 0.0
        rep, _ = analyze.check_audio(hot)
        text = " ".join(rep["warnings"])
        self.assertIn("clipped", text)
        self.assertIn("true peak", text)
        self.assertIn("correlation", text)
        json.loads(analyze.dumps(rep))

    def test_picture(self):
        import tempfile
        d = tempfile.mkdtemp()
        try:
            p = png.overview(os.path.join(d, "o.png"), synth.impact(), bpm=120, marks={"hit": 0.0}, width=400)
            with open(p, "rb") as fh:
                head = fh.read(24)
            self.assertEqual(head[:8], b"\x89PNG\r\n\x1a\n")
            w, h = struct.unpack(">II", head[16:24])
            self.assertGreaterEqual(w, 400)
            self.assertGreater(h, 200)
        finally:
            import shutil
            shutil.rmtree(d, True)


@need_numpy
class Arrangement(TempCase):
    def test_place(self):
        mix = score.timeline(1.0)
        self.assertEqual((mix.shape, mix.dtype), ((2, 48000), np.float32))
        one = np.ones((2, 4800))
        score.place(mix, one, 0.5, -6.0206)
        self.assertAlmostEqual(float(mix[0, 24000]), 0.5, places=3)
        self.assertEqual(float(mix[0, 23999]), 0.0)
        score.place(mix, one, -0.05)                       # negative start: only the part inside lands
        self.assertEqual(float(mix[0, 0]), 1.0)
        self.assertEqual(float(mix[0, 2400]), 0.0)
        score.place(mix, one, 0.95)                        # runs past the end: cut, no error
        self.assertEqual(float(mix[0, -1]), 1.0)
        score.place(mix, np.ones(100), 0.25)               # mono in
        self.assertEqual(float(mix[1, 12000]), 1.0)

    def test_session_buses_ducking_cues_and_stems(self):
        S = score.Session(4.0, bpm=120)
        self.assertEqual((S.beat(2), S.bar(1)), (1.0, 2.0))
        drums = S.bus("drums")
        music = S.bus("music", gain_db=-6, duck_db=9, highpass=120, reverb=0.2)
        music.add(dsp.stereo(sine(440, 4.0, -12)), 0.0)
        for b in range(0, 8, 2):
            drums.add(synth.kick(), S.beat(b))
            S.duck(S.beat(b))
        S.cue("drop", S.bar(1))
        stems = self.path("stems", "x")
        stems = os.path.dirname(stems)
        mix = S.render(stems=stems)
        self.assertEqual((mix.shape, mix.dtype), ((2, 192000), np.float32))
        self.assertEqual(sorted(os.listdir(stems)), ["drums.wav", "music.wav"])
        m, _ = wav.read(os.path.join(stems, "music.wav"))
        on_kick, between = level(m[:, 480:2400]), level(m[:, 43200:47520])
        self.assertLess(on_kick, between - 4)              # the pad ducks under each kick
        sheet = S.cue_sheet()
        self.assertEqual((sheet["bpm"], sheet["cues"]), (120, [{"name": "drop", "t": 2.0}]))
        with open(S.write_cues(self.path("cues.json"))) as fh:
            self.assertEqual(json.load(fh)["duration"], 4.0)
        with self.assertRaises(ValueError):
            S.bus("drums")
        with self.assertRaises(ValueError):
            score.Session(1.0).beat(1)


@need_numpy
class Sampler(TempCase):
    def _instrument(self):
        d = os.path.dirname(self.path("lib", "Samples", "x"))
        wav.write(os.path.join(d, "a3.wav"), dsp.fade(sine(220, 1.5, -6), 0.005, 0.1))
        wav.write(os.path.join(d, "a4.wav"), dsp.fade(sine(440, 1.5, -6, sr=44100), 0.005, 0.1, sr=44100), sr=44100)
        wav.write(os.path.join(d, "hit.wav"), dsp.fade(sine(1000, 0.2, -6), 0.001, 0.05))
        sfz = self.path("lib", "Test Keys.sfz")
        with open(sfz, "w") as fh:
            fh.write("// test instrument\n"
                     "<control> default_path=Samples/\n"
                     "<global> ampeg_release=0.2\n"
                     "<group> lovel=1 hivel=127\n"
                     "<region> sample=a3.wav lokey=48 hikey=62 pitch_keycenter=57\n"
                     "<region> sample=A4.WAV lokey=63 hikey=81 pitch_keycenter=a4 volume=-6\n"
                     "<group> loop_mode=one_shot\n"
                     "<region> sample=hit.wav key=c6 pan=-100\n"
                     "<region> sample=gone.wav key=97\n"
                     "<region> sample=a3.wav key=98 trigger=release\n")
        return sfz

    def test_parse_and_keymap(self):
        sfz = self._instrument()
        rows = sampler.keymap(sfz)
        self.assertEqual([r[0] for r in rows], ["48-62", "63-81", "84", "97"])       # release region dropped
        self.assertEqual([r[3] for r in rows], [True, True, True, False])
        self.assertEqual(rows[1][2].lower(), "a4.wav")                                 # found whatever its case
        self.assertEqual(sampler.key_range(sfz), (48, 97))
        regs = sampler.parse(sfz)
        self.assertEqual(regs[1]["center"], 69)
        self.assertEqual(regs[0]["release"], 0.2)
        self.assertTrue(regs[2]["one_shot"])
        with self.assertRaises(sampler.SfzError):
            sampler.parse(self.path("nope.sfz"))
        empty = self.path("empty.sfz")
        open(empty, "w").close()
        with self.assertRaises(sampler.SfzError):
            sampler.parse(empty)

    def test_plays_the_written_pitch_from_any_zone(self):
        inst = sampler.SfzInstrument(self._instrument())
        for note in (52, 57, 62, 64, 69, 76):
            a = inst.render([(note, 0.0, 0.8, 100)], tail=0.5)
            r = analyze.probe_audio(a / np.max(np.abs(a)), note, 0.8)
            self.assertAlmostEqual(r["early"][0], note, delta=0.15, msg=str(note))
            self.assertEqual(r["findings"], [], note)

    def test_levels_pan_one_shot_and_errors(self):
        inst = sampler.SfzInstrument(self._instrument())
        low = inst.render([(57, 0.0, 0.5, 127)], tail=0.5)
        high = inst.render([(69, 0.0, 0.5, 127)], tail=0.5)
        self.assertAlmostEqual(float(dsp.to_db(dsp.peak(high))), float(dsp.to_db(dsp.peak(low))) - 6.0, delta=0.6)
        soft = inst.render([(57, 0.0, 0.5, 40)], tail=0.5)
        self.assertLess(dsp.peak(soft), dsp.peak(low) * 0.2)
        hit = inst.render([(84, 0.0, 0.01, 100)], tail=0.5)                           # one-shot ignores length
        self.assertGreater(level(hit[:, 4800:7200]), -40)
        self.assertLess(level(hit[1]), level(hit[0]) - 40)                            # pan=-100: left only
        self.assertLess(level(low[:, 38400:]), level(low[:, :19200]) - 30)            # released after note-off
        with self.assertRaises(RuntimeError):
            inst.render([(20, 0.0, 0.5, 100)])
        with self.assertRaises(sampler.SfzError):
            inst.render([(97, 0.0, 0.5, 100)])
        with self.assertRaises(ValueError):
            inst.render([(60, -1.0, 0.5, 100)])

    def test_through_the_kit(self):
        sfz = self._instrument()
        os.environ["SOUND_SAMPLE_DIR"] = os.path.dirname(sfz)
        self.assertEqual(sk.find("test keys", "sfz"), ["Test Keys.sfz"])
        self.assertEqual(sk.spec_of(sfz), "Test Keys.sfz")
        inst = sk.load("Test Keys.sfz", engine="sampler")
        a = sk.render(inst, [(57, 0.0, 0.5, 100), (64, 0.5, 0.5, 100)], tail=0.5)
        self.assertAlmostEqual(float(np.max(np.abs(a))), 1.0, places=5)
        self.assertEqual(a.dtype, np.float32)
        rows = sk.sfzmap("Test Keys.sfz", quiet=True)
        self.assertEqual(len(rows), 4)
        with self.assertRaises(ValueError):
            sk.load("Test Keys.sfz", engine="kontakt")


@need_numpy
class Kit(TempCase):
    API = ("load", "render", "timeline", "place", "db", "trim", "reverse", "fade", "noise_sweep", "sub_drop",
                 "kweighted_db", "master", "write", "check", "probe", "sfzmap", "spec_of", "SR", "LEAD")

    def test_public_names(self):
        for name in self.API:
            self.assertTrue(hasattr(sk, name), name)
        self.assertEqual(sk.SR, 48000)
        self.assertEqual(sk.LEAD, 0.5)

    def test_a_render_script_runs(self):
        HIT = 1.5
        mix = sk.timeline(HIT + 2.0)
        sk.place(mix, sk.noise_sweep(HIT - 0.15, 300, 7000), 0, -9)
        swell = sk.reverse(sk.render(sk.load("builtin/bell"), [(81, 0.0, 0.6, 100)], tail=0.6))
        sk.place(mix, sk.fade(swell, fade_in=0.05), HIT - 0.15 - swell.shape[1] / float(sk.SR), -14)
        sk.place(mix, sk.sub_drop(), HIT, -2)
        out = sk.master(sk.fade(mix, fade_out=0.6), peak_db=-1.0)
        p = sk.write(self.path("impact.wav"), out)
        rep = sk.check(p, hit=HIT, dip_db=4, quiet=True)
        self.assertEqual(rep["failures"], [])
        self.assertLessEqual(rep["true_peak_db"], -0.95)
        self.assertGreater(sk.kweighted_db(out, HIT, HIT + 0.3), sk.kweighted_db(out, HIT - 0.12, HIT - 0.01) + 10)

    def test_master_ceilings_and_loudness(self):
        rng = np.random.RandomState(2)
        mix = dsp.lowpass(rng.randn(2, 48000 * 3), 4000) * 0.3
        out = sk.master(mix)
        self.assertEqual(out.dtype, np.float32)
        self.assertLessEqual(dsp.true_peak_db(out), -0.99)
        self.assertGreater(dsp.true_peak_db(out), -1.3)
        sample = sk.master(mix, true_peak=False)                                 # sample-peak ceiling instead
        self.assertAlmostEqual(float(dsp.to_db(dsp.peak(sample))), -1.02, delta=0.05)
        loud = sk.master(mix, lufs=-16.0)
        self.assertAlmostEqual(meter.lufs(loud), -16.0, delta=0.3)
        self.assertLessEqual(dsp.true_peak_db(loud), -1.0)
        self.assertEqual(float(np.max(np.abs(sk.master(np.zeros((2, 1000)))))), 0.0)
        with self.assertRaises(ValueError):
            sk.master(mix[:, :4800], lufs=-16.0)

    def test_load_find_render(self):
        self.assertEqual(len(sk.find("", "builtin")), 12)
        self.assertEqual(sk.find("marim", "builtin"), ["builtin/marimba"])
        inst = sk.load("builtin/keys")
        a = sk.render(inst, [(n, i * 0.25, 0.4, 100) for i, n in enumerate(sk.chord("A3", "min7"))], tail=0.5)
        self.assertEqual(a.shape[0], 2)
        self.assertAlmostEqual(float(np.max(np.abs(a))), 1.0, places=5)
        raw = sk.render(inst, [(60, 0.0, 0.3, 40)], tail=0.2, normalize=False)
        self.assertLess(float(np.max(np.abs(raw))), 0.5)
        for bad in ("marimba", "builtin/theremin", "No Such/Preset Name"):
            with self.assertRaises(LookupError):
                sk.load(bad)

        class Mute(object):
            def render(self, notes, tail=2.0):
                return np.zeros((2, 4800))
        with self.assertRaises(RuntimeError):
            sk.render(Mute(), [(60, 0.0, 0.1, 100)])

    def test_probe_and_read(self):
        got = sk.probe("builtin/marimba", notes=(60, 72), length=0.8, quiet=True)
        self.assertEqual([r["note"] for r in got], [60, 72])
        self.assertAlmostEqual(got[0]["early"][0], 60.0, delta=0.2)
        p = sk.write(self.path("a.wav"), dsp.stereo(sine(880, 1.0, -6, sr=44100)), sr=44100, bits=16)
        r = sk.probe(p, quiet=True)[0]
        self.assertIsNone(r["note"])
        self.assertAlmostEqual(r["early"][0], 81.0, delta=0.1)
        a = sk.read(p)
        self.assertEqual(a.shape, (2, 48000))                                    # converted to the session rate

    def test_check_on_other_rates(self):
        p = sk.write(self.path("r.wav"), dsp.stereo(sine(440, 1.0, -6, sr=44100)), sr=44100)
        rep = sk.check(p, quiet=True)
        self.assertEqual(rep["sample_rate"], 44100)                              # the old kit refused anything but 48 kHz
        self.assertAlmostEqual(rep["peak_db"], -6.0, delta=0.1)
        pic = self.path("r.png")
        sk.check(p, png=pic, quiet=True)
        self.assertGreater(os.path.getsize(pic), 1000)


if __name__ == "__main__":
    unittest.main()
