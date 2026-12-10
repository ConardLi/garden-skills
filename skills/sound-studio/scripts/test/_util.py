"""Shared helpers for the sound-studio tests.

Run everything from the repository root (or anywhere) with:

    python3 -m unittest discover -s skills/sound-studio/scripts/test -p "test_*.py"

The tests are offline. Parts that need numpy or ffmpeg skip themselves when it is missing.
Set SOUND_STUDIO_LIVE=1 to also run test_live.py against the real sites.
"""
import contextlib
import io
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.dirname(HERE)
SKILL = os.path.dirname(SCRIPTS)
FIXTURES = os.path.join(HERE, "fixtures")
if SCRIPTS not in sys.path:
    sys.path.insert(0, SCRIPTS)

try:
    import numpy  # noqa: F401
    HAVE_NUMPY = True
except ImportError:
    HAVE_NUMPY = False

from studio import ff  # noqa: E402

HAVE_FFMPEG = ff.have()
need_numpy = unittest.skipUnless(HAVE_NUMPY, "needs numpy")
need_ffmpeg = unittest.skipUnless(HAVE_FFMPEG, "needs ffmpeg and ffprobe")
need_both = unittest.skipUnless(HAVE_NUMPY and HAVE_FFMPEG, "needs numpy and ffmpeg")


def fixture(name):
    with io.open(os.path.join(FIXTURES, name), encoding="utf-8") as fh:
        return fh.read()


class TempCase(unittest.TestCase):
    """A test with its own scratch folder and its own (empty) caches."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="sound-studio-test-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self._env = dict(os.environ)
        os.environ["SOUND_STUDIO_CACHE"] = os.path.join(self.tmp, "cache")
        os.environ.pop("FREESOUND_API_KEY", None)
        self.addCleanup(self._restore)

    def _restore(self):
        os.environ.clear()
        os.environ.update(self._env)

    def path(self, *parts):
        p = os.path.join(self.tmp, *parts)
        d = os.path.dirname(p)
        if not os.path.isdir(d):
            os.makedirs(d)
        return p


def need_encoder(case, *names):
    """Skip a test when this ffmpeg build lacks an encoder (builds differ)."""
    missing = [n for n in names if n not in ff.encoders()]
    if missing:
        case.skipTest("this ffmpeg build has no %s encoder" % ", ".join(missing))


def cli(*args):
    """Run sound.py in-process -> (exit code, stdout, stderr)."""
    import sound
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = sound.main([str(a) for a in args])
        except SystemExit as e:                      # argparse errors
            code = e.code if isinstance(e.code, int) else 2
    return code, out.getvalue(), err.getvalue()


def tone(path, seconds=1.0, freq=440.0, level_db=-12.0, sr=48000, channels=2, noise=0.0, seed=0):
    """Write a test tone with numpy (tier 1) and return the path."""
    import numpy as np
    from studio import wav
    n = int(seconds * sr)
    t = np.arange(n) / float(sr)
    x = np.sin(2 * np.pi * freq * t) * 10 ** (level_db / 20.0)
    if noise:
        x = x + np.random.RandomState(seed).randn(n) * noise
    wav.write(path, np.tile(x, (channels, 1)), sr=sr)
    return path
