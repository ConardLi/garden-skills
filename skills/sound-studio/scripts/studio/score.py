"""Arranging (tier 1): a timeline, placement, buses with sends and ducking, cue sheet.

The simple way is the old kit's: `mix = timeline(seconds)` then `place(mix, audio, at, gain_db)`.
The Session adds buses (so drums can stay dry while music gets a room), sidechain ducking, stems
and a cue list that is written next to the audio.
"""
import json
import os

import numpy as np

from . import SR
from . import dsp


def timeline(seconds, sr=SR):
    return np.zeros((2, int(seconds * sr)), dtype=np.float32)


def place(dst, audio, at, gain_db=0.0, sr=SR):
    """Mix `audio` into `dst` starting at `at` seconds (may be negative). Returns dst."""
    a = dsp.stereo(audio) if np.asarray(audio).ndim == 1 or np.asarray(audio).shape[0] == 1 else np.asarray(audio)
    start = int(round(at * sr))
    src = a[:, max(0, -start):]
    s = max(start, 0)
    n = min(src.shape[1], dst.shape[1] - s)
    if n > 0:
        dst[:, s:s + n] += src[:, :n] * dsp.db(gain_db)
    return dst


class Bus(object):
    def __init__(self, session, name, gain_db=0.0, pan=0.0, reverb=0.0, delay=0.0, delay_time=None,
                 duck_db=0.0, duck_release=0.22, highpass=None, lowpass=None, drive=0.0, width=1.0):
        self.session, self.name = session, name
        self.gain_db, self.pan, self.reverb, self.delay, self.delay_time = gain_db, pan, reverb, delay, delay_time
        self.duck_db, self.duck_release = duck_db, duck_release
        self.highpass, self.lowpass, self.drive, self.width = highpass, lowpass, drive, width
        self.buf = np.zeros((2, session.n), dtype=np.float64)

    def add(self, audio, at, gain_db=0.0, pan=None):
        """Place a sound on this bus. pan (-1..1) positions a sound within the bus."""
        a = dsp.stereo(audio).astype(np.float64)
        if pan is not None:
            a = dsp.pan(a, pan)
        place(self.buf, a, at, gain_db, self.session.sr)
        return self

    def processed(self):
        s = self.session
        x = self.buf
        stages = []
        if self.highpass:
            stages += [("highpass", self.highpass, 0.7071, 0.0)] * 2
        if self.lowpass:
            stages += [("lowpass", self.lowpass, 0.7071, 0.0)] * 2
        if stages:
            x = dsp.apply_filters(x, stages, s.sr)
        if self.drive:
            x = dsp.drive(x, self.drive)
        if self.width != 1.0:
            x = dsp.width(x, self.width)
        if self.pan:
            x = dsp.pan(x, self.pan)
        if self.duck_db and s.ducks:
            x = x * dsp.duck_env(s.n, s.ducks, -abs(self.duck_db), release=self.duck_release, sr=s.sr)[None, :]
        return x * dsp.db(self.gain_db)


class Session(object):
    """A fixed-length arrangement.

        S = Session(8.0, bpm=120)
        drums = S.bus("drums")
        music = S.bus("music", gain_db=-6, reverb=0.3, duck_db=6, highpass=160)
        drums.add(synth.kick(), S.beat(0)); S.duck(S.beat(0))
        S.cue("hit", S.bar(2))
        mix = S.render()                        # un-mastered (2, n); master it, then write
    """

    def __init__(self, dur, bpm=None, beats_per_bar=4, sr=SR):
        self.dur, self.bpm, self.beats_per_bar, self.sr = float(dur), bpm, beats_per_bar, sr
        self.n = int(round(self.dur * sr))
        self.buses, self.ducks, self.cues = [], [], []
        self.room = dict(seconds=1.8, damp=0.5, predelay=0.012)

    def beat(self, k):
        if not self.bpm:
            raise ValueError("this session has no bpm; pass bpm= to Session()")
        return k * 60.0 / self.bpm

    def bar(self, k):
        return self.beat(k * self.beats_per_bar)

    def bus(self, name, **options):
        for b in self.buses:
            if b.name == name:
                raise ValueError("bus %r already exists" % name)
        b = Bus(self, name, **options)
        self.buses.append(b)
        return b

    def duck(self, t):
        """Register a sidechain trigger: buses with duck_db dip at this time."""
        self.ducks.append(float(t))

    def cue(self, name, t):
        """Name a moment (a sync point). Cues go into the cue sheet and onto the picture."""
        self.cues.append((str(name), round(float(t), 4)))
        return t

    def space(self, seconds=1.8, damp=0.5, predelay=0.012):
        """The one room every reverb send shares."""
        self.room = dict(seconds=seconds, damp=damp, predelay=predelay)

    def render(self, stems=None):
        """Sum the buses. Returns un-mastered float32 (2, n). stems = folder for one WAV per bus."""
        mix = np.zeros((2, self.n))
        send = np.zeros((2, self.n))
        echo = np.zeros((2, self.n))
        for b in self.buses:
            x = b.processed()[:, :self.n]
            mix += x
            if b.reverb:
                send += x * b.reverb
            if b.delay:
                t = b.delay_time or (self.beat(0.75) if self.bpm else 0.3)
                echo += (dsp.delay(x, t, 0.35, 1.0, tail=False) - x) * b.delay
            if stems:
                from . import wav
                os.makedirs(str(stems), exist_ok=True)
                wav.write(os.path.join(str(stems), b.name + ".wav"), x, self.sr)
        if np.any(send):
            ir = dsp.reverb_ir(self.room["seconds"], self.room["damp"], self.room["predelay"], sr=self.sr)
            mix += dsp.convolve(send, ir)[:, :self.n] * 0.35
        mix += echo
        return mix.astype(np.float32)

    def cue_sheet(self):
        d = {"duration": self.dur, "sample_rate": self.sr, "cues": [{"name": n, "t": t} for n, t in sorted(self.cues, key=lambda c: c[1])]}
        if self.bpm:
            d["bpm"] = self.bpm
            d["beats_per_bar"] = self.beats_per_bar
        return d

    def write_cues(self, path):
        with open(str(path), "w") as fh:
            json.dump(self.cue_sheet(), fh, indent=2)
        return str(path)
