"""A 3.5 s transition: riser, a breath, then the hit. Run: python3 impact.py [out_dir]

Needs numpy. Writes impact.wav and impact.png, and prints the arc around the hit."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts"))
import sound_kit as sk  # noqa: E402

out = sys.argv[1] if len(sys.argv) > 1 else "."
os.makedirs(out, exist_ok=True)

HIT = 1.5                                            # the sync point, in seconds
mix = sk.timeline(HIT + 2.0)
GAP = 0.15                                           # the breath before the hit: everything stops here
sk.place(mix, sk.riser(HIT - GAP), 0, -10)
sk.place(mix, sk.reverse_cymbal(1.2), HIT - GAP - 1.2, -14)
sk.place(mix, sk.impact(size=1.2), HIT, -3)
sk.place(mix, sk.downlifter(1.4), HIT + 0.05, -16)

wav = os.path.join(out, "impact.wav")
sk.write(wav, sk.master(sk.fade(mix, fade_out=0.6)))
report = sk.check(wav, hit=HIT, dip_db=4, lift_db=6, png=os.path.join(out, "impact.png"))
sys.exit(1 if report.get("failures") else 0)
