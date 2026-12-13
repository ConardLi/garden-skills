"""Regenerate the audio inputs of the evals. Run: python3 make_inputs.py   (needs numpy + ffmpeg)

Everything here is synthetic and made by this Skill, so the files carry no third-party rights.
The "voice" is a stand-in: pitched, formant-filtered bursts with the rhythm and pauses of speech.
It is there so ducking, alignment and loudness have something speech-shaped to work on; it is not
speech and says nothing.
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "scripts"))
import numpy as np  # noqa: E402
import sound_kit as sk  # noqa: E402

SR = sk.SR


def encode(src, dst, *args):
    subprocess.check_call(["ffmpeg", "-hide_banner", "-v", "error", "-y", "-i", src] + list(args) + [dst])
    os.remove(src)


def voice(seconds=14.0, seed=7):
    """Speech-shaped stand-in, mono: syllables of 90-260 ms, phrases of 1.5-3 s, pauses between."""
    r = np.random.RandomState(seed)
    out = np.zeros(int(seconds * SR))
    t = 0.6                                              # leading silence, as a raw take has
    while t < seconds - 1.2:
        phrase_end = min(seconds - 0.8, t + r.uniform(1.5, 3.0))
        pitch = r.uniform(105, 135)
        while t < phrase_end:
            dur = r.uniform(0.09, 0.26)
            n = int(dur * SR)
            f0 = pitch * (1 + 0.04 * np.sin(np.linspace(0, r.uniform(2, 6), n))) * np.linspace(1.03, 0.94, n)
            ph = 2 * np.pi * np.cumsum(f0) / SR
            src = sum(np.sin(k * ph) / k for k in range(1, 28))            # a buzzy, voice-like source
            f1, f2 = r.uniform(300, 800), r.uniform(1000, 2300)            # a random vowel
            syl = (sk.bandpass(src, f1, q=5) + 0.5 * sk.bandpass(src, f2, q=7) + 0.15 * sk.bandpass(src, 2900, q=6))
            if r.rand() < 0.3:                                             # now and then a consonant
                syl[:int(0.04 * SR)] += sk.highpass(r.randn(int(0.04 * SR)), 4500) * 0.25
            env = np.minimum(np.linspace(0, 1, n) * 12, 1) * np.minimum(np.linspace(1, 0, n) * 6, 1)
            a = int(t * SR)
            out[a:a + n] += (syl * env * r.uniform(0.6, 1.0))[:len(out) - a]
            t += dur + r.uniform(0.01, 0.07)
            pitch *= r.uniform(0.96, 1.03)
        t += r.uniform(0.45, 0.9)                                          # a breath between phrases
    out += r.randn(len(out)) * 0.0008                                      # room tone
    return out / np.max(np.abs(out))


def bed(seconds=20.0):
    """A small music bed from the built-in instruments: pad chords and a plucked line."""
    S = sk.Session(seconds, bpm=96)
    pad = S.bus("pad", gain_db=-8, reverb=0.3)
    line = S.bus("line", gain_db=-9, reverb=0.25, delay=0.2)
    low = S.bus("low", gain_db=-10)
    chords = [("A3", "min7"), ("F3", "maj7"), ("C4", "maj"), ("G3", "maj")]
    padi, plk, sub = sk.load("builtin/pad"), sk.load("builtin/pluck"), sk.load("builtin/sub")
    bar = 0
    while S.bar(bar) < seconds:
        root, quality = chords[bar % 4]
        notes = sk.chord(root, quality)
        pad.add(sk.render(padi, [(n, 0, S.bar(1), 90) for n in notes], tail=1.0), S.bar(bar))
        for i, n in enumerate([notes[0] + 12, notes[2] + 12, notes[1] + 12, notes[2] + 12]):
            line.add(sk.render(plk, [(n, 0, 0.4, 100)], tail=0.8), S.bar(bar) + S.beat(i))
        low.add(sk.render(sub, [(notes[0] - 12, 0, S.bar(1) * 0.9, 100)], tail=0.2), S.bar(bar))
        bar += 1
    return sk.fade(S.render(), fade_in=0.05, fade_out=2.0)


def main():
    tmp = os.path.join(HERE, "_tmp.wav")

    v = voice()
    sk.write(tmp, v * sk.db(-14), bits=24)                                 # quiet, as a raw voice memo is
    encode(tmp, os.path.join(HERE, "mix", "voice.mp3"), "-ac", "1", "-c:a", "libmp3lame", "-b:a", "96k")

    late = np.concatenate([np.zeros(11400), v])[:len(v)]                  # the same take, 237.5 ms late,
    late = sk.highpass(late, 180) * 0.5 + np.random.RandomState(3).randn(len(v)) * 0.01   # from a worse mic
    sk.write(tmp, late, bits=24)
    encode(tmp, os.path.join(HERE, "mix", "voice_cam.mp3"), "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k")

    sk.write(tmp, sk.master(bed(), lufs=-10.0), bits=24)                   # hot, like a library track
    encode(tmp, os.path.join(HERE, "mix", "bed.m4a"), "-c:a", "aac", "-b:a", "128k")

    sting = sk.timeline(1.6)
    sk.place(sting, sk.impact(size=0.8, bright=0.7), 0.0, -2)
    sk.place(sting, sk.shimmer(1.2), 0.05, -12)
    sk.write(tmp, sk.master(sk.fade(sting, fade_out=0.4)), bits=24)
    encode(tmp, os.path.join(HERE, "mix", "sting.m4a"), "-c:a", "aac", "-b:a", "160k")

    n = int(2.0025 * SR)                                                   # 220.275 cycles: the wrap clicks
    hum = np.sin(2 * np.pi * 110 * np.arange(n) / SR) * 0.4 + sk.lowpass(np.random.RandomState(1).randn(n), 900) * 0.02
    sk.write(tmp, hum, bits=16)
    encode(tmp, os.path.join(HERE, "deliver", "drone-loop.flac"), "-ac", "1", "-c:a", "flac")

    sk.write(tmp, sk.master(bed(12.0), lufs=-8.0, peak_db=-0.1), bits=24)  # "mastered" far too hot for broadcast
    encode(tmp, os.path.join(HERE, "deliver", "promo-master.m4a"), "-c:a", "aac", "-b:a", "192k")
    print("wrote the eval inputs under %s" % HERE)


if __name__ == "__main__":
    main()
