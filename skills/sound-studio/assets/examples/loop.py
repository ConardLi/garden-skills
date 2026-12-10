"""A 4-bar bed at 100 BPM that loops without a seam. Run: python3 loop.py [out_dir]

Needs numpy. Shows buses (dry drums, music in a room), sidechain ducking and a loop-safe ending."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts"))
import sound_kit as sk  # noqa: E402

out = sys.argv[1] if len(sys.argv) > 1 else "."
os.makedirs(out, exist_ok=True)

BPM, BARS = 100, 4
S = sk.Session(BARS * 4 * 60.0 / BPM + 0.5, bpm=BPM)     # 0.5 s extra: folded into the head below
S.space(seconds=1.4, damp=0.6)
drums = S.bus("drums")
bass = S.bus("bass", gain_db=-5, duck_db=4)
music = S.bus("music", gain_db=-8, reverb=0.35, highpass=180, duck_db=3)

kit = sk.load("builtin/drumkit")
keys = sk.load("builtin/keys")
low = sk.load("builtin/bass")
chords = [("A3", "min7"), ("F3", "maj7"), ("C4", "maj"), ("G3", "sus4")]
total = BARS * 4 + 2                                     # beats rendered, a little past the loop point
for beat in range(total):
    t = S.beat(beat)
    if beat % 2 == 0:
        drums.add(sk.render(kit, [(36, 0, 0.2, 118)], tail=0.3), t, -2)
        S.duck(t)
    else:
        drums.add(sk.render(kit, [(38, 0, 0.2, 96)], tail=0.3), t, -9)
    drums.add(sk.hat(), t + S.beat(0.5), -14, pan=0.25)
for bar in range(BARS + 1):
    root, quality = chords[bar % len(chords)]
    notes = [(m, 0.0, S.beat(3.5), 88) for m in sk.chord(root, quality)]
    music.add(sk.render(keys, notes, tail=1.0), S.bar(bar))
    bass.add(sk.render(low, [(sk.midi(root) - 24, 0.0, S.beat(1.5), 105),
                             (sk.midi(root) - 24, S.beat(2.5), S.beat(1.0), 95)], tail=0.3), S.bar(bar))

loop = sk.crossfade_loop(S.render(), 0.5)                # tail folded into the head: the ends now meet
level = sk.db(-3.0 - sk.true_peak_db(loop))              # plain gain: a limiter would change the seam
wav = os.path.join(out, "loop.wav")
sk.write(wav, loop * level)
report = sk.check(wav, bpm=BPM, loop=True, png=os.path.join(out, "loop.png"))
sys.exit(1 if report.get("failures") else 0)
