"""Checks against the real sites. Off by default: they need the network and the sites change.

    SOUND_STUDIO_LIVE=1 python3 -m unittest discover -s skills/sound-studio/scripts/test -p "test_live.py"

A site that refuses (Pixabay behind Cloudflare, for one) must be reported as refused, never as
"no results". Each test accepts either a real answer or a clear refusal, and fails on anything else.
"""
import json
import os
import unittest

from _util import HAVE_FFMPEG, TempCase, cli

LIVE = os.environ.get("SOUND_STUDIO_LIVE") == "1"


@unittest.skipUnless(LIVE, "set SOUND_STUDIO_LIVE=1 to run against the real sites")
class Live(TempCase):
    def rows(self, *args):
        code, out, err = cli(*(args + ("--json",)))
        self.assertNotIn("Traceback", err)
        if code == 0:
            data = json.loads(out)
            return data["results"] if isinstance(data, dict) else data
        self.assertEqual(code, 1, err)                   # refused or down: said so, with a reason
        self.assertTrue(err.strip())
        return None

    def test_freesound_search(self):
        rows = self.rows("freesound", "cork pop", "-n", "5")
        if rows is None:
            self.skipTest("freesound did not answer")
        self.assertTrue(rows)
        for row in rows:
            self.assertTrue(row["key"].startswith("fs:"))
            self.assertTrue(row["license"])

    def test_mixkit_search(self):
        rows = self.rows("mixkit", "click", "-n", "5")
        if rows is None:
            self.skipTest("mixkit did not answer")
        self.assertTrue(all(r["key"].startswith("mk:") for r in rows))

    def test_pixabay_answers_or_says_it_was_refused(self):
        rows = self.rows("pixabay", "whoosh", "-n", "5")
        if rows is None:
            self.skipTest("pixabay refused (expected on many networks)")
        self.assertTrue(all(r["key"].startswith("px:") for r in rows))

    def test_kenney_packs(self):
        code, out, err = cli("kenney")
        if code == 1:
            self.skipTest("kenney did not answer")
        self.assertEqual(code, 0, err)
        self.assertIn("interface-sounds", out)

    def test_search_then_get_writes_the_ledger(self):
        rows = self.rows("search", "cork pop", "--use", "foley", "-n", "3")
        if not rows:
            self.skipTest("no source answered")
        out = self.path("sfx", "x")
        folder = os.path.dirname(out)
        args = ["get", folder, rows[0]["key"]] + (["--prep"] if HAVE_FFMPEG else ["--no-measure"])
        code, text, err = cli(*args)
        self.assertEqual(code, 0, err)
        with open(os.path.join(folder, "licenses.json"), encoding="utf-8") as fh:
            ledger = json.load(fh)
        self.assertEqual(len(ledger["sounds"] if isinstance(ledger, dict) else ledger), 1)
        self.assertTrue(os.path.exists(os.path.join(folder, "CREDITS.md")))


if __name__ == "__main__":
    unittest.main()
