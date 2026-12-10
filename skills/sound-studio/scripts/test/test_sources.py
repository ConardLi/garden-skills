"""Sources: parsers on saved pages, the row shape, the cache, the licence ledger, downloads with a
faked network, archive safety and secret redaction. Nothing here touches the network."""
import contextlib
import io
import json
import os
import unittest
import urllib.error
import zipfile
from pathlib import Path
from unittest import mock

import _util
from _util import TempCase, cli, fixture

from studio import sources
from studio.sources import cache, freesound, kenney, ledger, mixkit, net, pixabay, rows


class Rows(unittest.TestCase):
    def test_make_fills_every_field_and_rejects_unknown(self):
        r = rows.make(key="fs:1", source="freesound")
        self.assertEqual(tuple(r), rows.FIELDS)
        self.assertIsNone(r["title"])
        with self.assertRaises(KeyError):
            rows.make(key="fs:1", colour="red")

    def test_k_num(self):
        self.assertEqual(rows.k_num("2.4K"), 2400)
        self.assertEqual(rows.k_num("1.2M"), 1200000)
        self.assertEqual(rows.k_num("87"), 87)
        self.assertEqual(rows.k_num(""), 0)
        self.assertEqual(rows.k_num(None), 0)

    def test_stats_and_line(self):
        r = rows.make(key="fs:9", source="freesound", title="Pop", dur=0.4, downloads=62848, rating=4.4,
                      rating_count=387, license="CC0", desc="cork", preview="https://x/p.mp3")
        self.assertEqual(rows.stats(r), "\u219362848 \u26054.4(387)")
        cols = rows.line(r, urls=True).split("\t")
        self.assertEqual(cols[:3], ["fs:9", "Pop", "0.4s"])
        self.assertIn("CC0", cols)
        self.assertEqual(cols[-1], "https://x/p.mp3")
        unrated = rows.make(key="fs:1", source="freesound", downloads=3)
        self.assertEqual(rows.stats(unrated), "\u21933 \u2605-")
        self.assertEqual(rows.stats(rows.make(key="px:1", source="pixabay", likes=5, downloads=9)), "\u26655 \u21939")


class Parsers(unittest.TestCase):
    def test_freesound_search_page(self):
        got = freesound.parse_search(fixture("freesound_search.html"))
        self.assertEqual([r["key"] for r in got], ["fs:882264", "fs:533740", "fs:807799", "fs:655564"])
        by = dict((r["key"], r) for r in got)
        self.assertEqual(by["fs:882264"]["license"], "CC0")
        self.assertIsNone(by["fs:882264"]["rating"])
        self.assertEqual(by["fs:533740"]["rating"], 4.7)
        self.assertEqual(by["fs:533740"]["rating_count"], 6)
        self.assertIn("cork", by["fs:533740"]["desc"].lower())
        self.assertEqual(by["fs:807799"]["license"], "BY")
        self.assertEqual(by["fs:655564"]["rating_count"], 7)
        for r in got:
            self.assertEqual(tuple(r), rows.FIELDS)
            self.assertTrue(r["url"].endswith("-hq.mp3"), r["url"])
            self.assertTrue(r["page"].startswith("https://freesound.org/people/"))
            self.assertGreater(r["dur"], 0)
            self.assertIsInstance(r["downloads"], int)

    def test_freesound_api_response(self):
        data = {"results": [
            {"id": 7, "name": "Door", "duration": 1.5, "username": "ann b", "num_downloads": 12, "avg_rating": 4.0,
             "num_ratings": 3, "license": "http://creativecommons.org/publicdomain/zero/1.0/",
             "description": "<p>old  door</p>", "previews": {"preview-hq-mp3": "https://cdn/7-hq.mp3"}},
            {"id": 8, "name": "No preview", "previews": {}},
            {"id": 9, "name": "NC", "username": "bob", "license": "https://creativecommons.org/licenses/by-nc/4.0/",
             "previews": {"preview-lq-mp3": "https://cdn/9-lq.mp3"}}]}
        got = freesound.parse_api(data)
        self.assertEqual([r["key"] for r in got], ["fs:7", "fs:9"])
        self.assertEqual(got[0]["license"], "CC0")
        self.assertEqual(got[0]["desc"], "old door")
        self.assertEqual(got[0]["page"], "https://freesound.org/people/ann%20b/sounds/7/")
        self.assertEqual(got[1]["license"], "BY-NC")

    def test_short_license(self):
        f = freesound.short_license
        self.assertEqual(f("Creative Commons 0"), "CC0")
        self.assertEqual(f("Attribution 4.0"), "BY")
        self.assertEqual(f("Attribution NonCommercial 3.0"), "BY-NC")
        self.assertEqual(f("Sampling+"), "Sampling+")
        self.assertEqual(f("https://creativecommons.org/licenses/by/4.0/"), "BY")
        self.assertIsNone(f(""))

    def test_relax_drops_filler_words_only_when_it_helps(self):
        self.assertEqual(freesound.relax("rain on window"), "rain window")
        self.assertEqual(freesound.relax("the door of a car"), "door car")
        self.assertIsNone(freesound.relax("cork pop"))
        self.assertIsNone(freesound.relax("on the"))

    def test_mixkit_tag_page(self):
        got = mixkit.parse(fixture("mixkit_tag.html"), "https://mixkit.co/free-sound-effects/click/")
        self.assertEqual([r["key"] for r in got], ["mk:1133", "mk:275", "mk:1109"])
        self.assertEqual(got[0]["title"], "Camera shutter click")
        self.assertEqual(got[0]["dur"], 1.0)
        self.assertEqual(got[0]["license"], "Mixkit")
        self.assertEqual(got[0]["url"], "https://assets.mixkit.co/active_storage/sfx/1133/1133.wav")
        self.assertEqual(got[0]["page"], "https://mixkit.co/free-sound-effects/click/")

    def test_mixkit_urls(self):
        self.assertEqual(mixkit.tag_url(" Door  Bell "), "https://mixkit.co/free-sound-effects/door-bell/")
        self.assertEqual(mixkit.fallback("42")["url"], "https://assets.mixkit.co/active_storage/sfx/42/42.wav")

    def test_kenney_pages(self):
        packs = kenney.parse_packs(fixture("kenney_audio.html"))
        self.assertEqual(len(packs), 10)
        self.assertIn("interface-sounds", packs)
        self.assertIn("ui-audio", packs)
        self.assertEqual(kenney.parse_download(fixture("kenney_pack.html")),
                         ("id", "6173736574732f696e746572666163652d736f756e6473"))
        self.assertEqual(kenney.parse_download('<a href="https://kenney.nl/media/pages/a/b/x.zip">'),
                         ("zip", "https://kenney.nl/media/pages/a/b/x.zip"))
        self.assertEqual(kenney.parse_download("<p>nothing</p>"), (None, None))

    def test_kenney_search_survives_one_pack_that_will_not_download(self):
        def rows_(pack, q=""):
            if pack == "bad":
                raise net.NetError("HTTP 503 https://kenney.nl/assets/bad")
            return [rows.make(key="kn:good/Audio/click_001.ogg", source="kenney", title="click_001", license="CC0")]
        with mock.patch.object(kenney, "rows", rows_):
            got = kenney.search("click", pack_names=("bad", "good"))
            self.assertEqual([r["key"] for r in got], ["kn:good/Audio/click_001.ogg"])
            with self.assertRaises(net.NetError):
                kenney.search("click", pack_names=("bad",))

    def test_kenney_collapse(self):
        pattern, listing = kenney.collapse(["Audio/click_001.ogg", "Audio/click_002.ogg", "Audio/click_003.ogg",
                                            "Audio/open.ogg"])
        self.assertIn("click_{001..003}", listing)
        self.assertIn("open", listing)
        self.assertTrue(pattern)

    def test_pixabay_pages(self):
        cards = pixabay.parse_search(fixture("pixabay_search.html"))
        self.assertEqual([c[1] for c in cards], ["620360", "382724", "376875"])
        self.assertEqual(cards[0][2], "Whoosh Bright Panning 6")
        self.assertEqual(cards[0][3], "SoundReality")
        self.assertEqual([c[4] for c in cards], [129, 2600, 1900])
        row = pixabay.parse_detail(fixture("pixabay_detail.html"), cards[0])
        self.assertEqual(row["key"], "px:620360")
        self.assertEqual((row["likes"], row["downloads"], row["dur"]), (131, 28973, 10.0))
        self.assertEqual(row["license"], "Pixabay")
        self.assertTrue(row["url"].startswith("https://"))
        self.assertTrue(row["page"].startswith("https://pixabay.com/sound-effects/"))
        bare = pixabay.parse_detail("<html></html>", cards[1])
        self.assertIsNone(bare["url"])
        self.assertEqual(bare["likes"], 2600)


class Redaction(TempCase):
    def test_token_in_url_and_key_in_text(self):
        self.assertEqual(net.redact("GET https://x/?q=a&token=abc123&n=1"), "GET https://x/?q=a&token=<redacted>&n=1")
        os.environ["FREESOUND_API_KEY"] = "s3cr3tkey"
        self.assertNotIn("s3cr3tkey", net.redact("failed for s3cr3tkey in header"))

    def test_fetch_error_message_has_no_token(self):
        def boom(req, timeout=0):
            raise urllib.error.HTTPError(req.full_url, 401, "no", None, None)
        with mock.patch("urllib.request.urlopen", boom):
            with self.assertRaises(net.NetError) as c:
                net.fetch("https://freesound.org/apiv2/search/text/?query=x&token=TOPSECRET", tries=1)
        self.assertIn("HTTP 401", str(c.exception))
        self.assertNotIn("TOPSECRET", str(c.exception))

    def test_api_key_never_reaches_rows_or_messages(self):
        os.environ["FREESOUND_API_KEY"] = "TOPSECRET"
        seen = []

        def fake(url, timeout=60, tries=3, headers=None):
            seen.append(url)
            return json.dumps({"results": [{"id": 5, "name": "a", "username": "u", "license": "Attribution",
                                            "previews": {"preview-hq-mp3": "https://cdn/5-hq.mp3"}}]}).encode()
        with mock.patch.object(net, "fetch", fake):
            got = freesound.search("door", n=3, pages=1)
        self.assertTrue(seen and "TOPSECRET" in seen[0])           # sent to the API...
        self.assertNotIn("TOPSECRET", json.dumps(got))             # ...and nowhere else
        self.assertEqual(got[0]["key"], "fs:5")


class FetchPages(unittest.TestCase):
    def test_a_failed_page_is_skipped_when_another_arrives(self):
        def fake(url, **kw):
            if url.endswith("2"):
                raise net.NetError("HTTP 403 " + url)
            return ("page " + url).encode()
        with mock.patch.object(net, "fetch", fake):
            self.assertEqual(net.fetch_pages(["u1", "u2", "u3"]), ["page u1", "page u3"])
            with self.assertRaises(net.NetError):
                net.fetch_pages(["a2", "b2"])


class Search(TempCase):
    def test_freesound_retries_without_filler_words(self):
        asked = []
        page = fixture("freesound_search.html")

        def fake(url, **kw):
            asked.append(url)
            return (page if "rain+window" in url else "<html></html>").encode()
        with mock.patch.object(net, "fetch", fake):
            got = freesound.search("rain on window", n=4, pages=1)
        self.assertEqual(len(got), 4)
        self.assertEqual(len(asked), 2)
        self.assertTrue(freesound.notes and "rain window" in freesound.notes[0])
        self.assertEqual([r["downloads"] for r in got], sorted((r["downloads"] for r in got), reverse=True))

    def test_freesound_license_filter_is_sent(self):
        asked = []

        def fake(url, **kw):
            asked.append(url)
            return fixture("freesound_search.html").encode()
        with mock.patch.object(net, "fetch", fake):
            freesound.search("cork pop", n=2, pages=1, license="cc0")
        self.assertIn("license%3A%22Creative+Commons+0%22", asked[0])

    def test_pixabay_blocked_details_are_an_error_not_an_empty_result(self):
        def fake(url, **kw):
            if "/search/" in url:
                return fixture("pixabay_search.html").encode()
            raise net.NetError("HTTP 403 " + url)
        with mock.patch.object(net, "fetch", fake), mock.patch.object(pixabay, "RETRY_PAUSE", 0):
            with self.assertRaises(net.NetError):
                pixabay.search("whoosh", n=3, pages=1)

    def test_pixabay_asks_a_refused_sound_page_again(self):
        calls = {}

        def fake(url, **kw):
            if "/search/" in url:
                return fixture("pixabay_search.html").encode()
            calls[url] = calls.get(url, 0) + 1
            if calls[url] == 1:
                raise net.NetError("HTTP 403 " + url)        # every first request is refused
            return fixture("pixabay_detail.html").encode()
        with mock.patch.object(net, "fetch", fake), mock.patch.object(pixabay, "RETRY_PAUSE", 0):
            got = pixabay.search("whoosh", n=3, pages=1)
        self.assertEqual(len(got), 3)
        self.assertEqual(set(calls.values()), {2})

    def test_pixabay_says_when_some_results_are_missing(self):
        def fake(url, **kw):
            if "/search/" in url:
                return fixture("pixabay_search.html").encode()
            if "382724" in url:
                raise net.NetError("HTTP 403 " + url)        # this one never answers
            return fixture("pixabay_detail.html").encode()
        err = io.StringIO()
        with mock.patch.object(net, "fetch", fake), mock.patch.object(pixabay, "RETRY_PAUSE", 0), \
                contextlib.redirect_stderr(err):
            got = pixabay.search("whoosh", n=3, pages=1)
        self.assertEqual(len(got), 2)
        self.assertIn("1 of the top 3 results could not be opened", err.getvalue())

    def test_pixabay_ranks_by_likes(self):
        def fake(url, **kw):
            return (fixture("pixabay_search.html") if "/search/" in url else fixture("pixabay_detail.html")).encode()
        with mock.patch.object(net, "fetch", fake):
            got = pixabay.search("whoosh", n=3, pages=1)
        self.assertEqual(len(got), 3)
        self.assertEqual(sorted(r["key"] for r in got), ["px:376875", "px:382724", "px:620360"])

    def test_auto_search_survives_a_dead_source_and_fills_the_index(self):
        def fake(url, **kw):
            if "pixabay" in url or "kenney" in url:
                raise net.NetError("HTTP 403 https://example/?token=abc")
            if "freesound" in url:
                return fixture("freesound_search.html").encode()
            return fixture("mixkit_tag.html").encode()
        with mock.patch.object(net, "fetch", fake):
            got, errors = sources.auto_search("click", use="sfx", n=6)
        self.assertEqual(sorted(set(r["source"] for r in got)), ["freesound", "mixkit"])
        self.assertEqual(sorted(s for s, _ in errors), ["kenney", "pixabay"])
        self.assertTrue(all("abc" not in m for _, m in errors))
        idx = cache.load_index()
        self.assertIn("mk:1133", idx)
        self.assertIn("fs:533740", idx)

    def test_auto_search_cc0_skips_sources_with_their_own_licence(self):
        asked = []

        def fake(url, **kw):
            asked.append(url)
            return fixture("freesound_search.html").encode() if "freesound" in url else b""
        with mock.patch.object(net, "fetch", fake), mock.patch.object(kenney, "search", lambda q, n=8: []):
            sources.auto_search("door", use="foley", license="cc0")
        self.assertTrue(asked)
        self.assertFalse([u for u in asked if "pixabay" in u or "mixkit" in u])

    def test_bad_arguments(self):
        with self.assertRaises(ValueError):
            sources.search("soundcloud", "x")
        with self.assertRaises(ValueError):
            sources.auto_search("x", use="film")


class Cache(TempCase):
    def test_index_roundtrip(self):
        cache.save_index([rows.make(key="px:1", source="pixabay", title="Old", url="https://cdn/1.mp3")])
        cache.save_index([rows.make(key="px:1", source="pixabay", title="New", url="https://cdn/new.mp3"),
                          rows.make(key="mk:3", source="mixkit")])            # no url: not indexed
        idx = cache.load_index()
        self.assertEqual(idx["px:1"]["title"], "New")                         # the latest search wins
        self.assertNotIn("mk:3", idx)
        self.assertFalse((cache.root() / "index.json.part").exists())

    def test_corrupt_index_is_ignored(self):
        root = cache.root()
        root.mkdir(parents=True)
        (root / "index.json").write_text("{not json")
        self.assertEqual(cache.load_index(), {})
        cache.save_index([rows.make(key="fs:1", source="freesound", url="https://cdn/1.mp3")])
        self.assertIn("fs:1", cache.load_index())


class Ledger(TempCase):
    def test_rules(self):
        by = ledger.entry("a.mp3", rows.make(key="fs:1", source="freesound", title="Cork", author="Traveler",
                                             license="BY", page="https://freesound.org/x"))
        self.assertTrue(by["credit_required"] and by["commercial_ok"])
        self.assertEqual(by["credit_line"], '"Cork" by Traveler (https://freesound.org/x), licence BY')
        nc = ledger.entry("b.mp3", rows.make(key="fs:2", source="freesound", license="BY-NC", author="X"))
        self.assertTrue(nc["credit_required"])
        self.assertFalse(nc["commercial_ok"])
        cc0 = ledger.entry("c.ogg", rows.make(key="kn:p/c.ogg", source="kenney", license="CC0", author="Kenney"))
        self.assertFalse(cc0["credit_required"])
        self.assertIsNone(cc0["credit_line"])
        odd = ledger.entry("d.mp3", rows.make(key="fs:3", source="freesound", license="Mystery 1.0"))
        self.assertTrue(odd["credit_required"])
        self.assertFalse(odd["commercial_ok"])
        self.assertIn("unknown licence", odd["license_note"])
        none = ledger.entry("e.mp3", rows.make(key="fs:4", source="freesound"))
        self.assertEqual(none["license"], "?")
        self.assertFalse(none["commercial_ok"])

    def test_update_merges_by_file_and_writes_credits(self):
        out = self.path("sfx", "x")
        out = os.path.dirname(out)
        a = ledger.entry("a.mp3", rows.make(key="fs:1", source="freesound", title="A", author="Ann", license="BY"))
        b = ledger.entry("b.wav", rows.make(key="mk:2", source="mixkit", title="B", license="Mixkit"))
        ledger.update(out, [a, b])
        a2 = dict(a, title="A2")
        c = ledger.entry("c.mp3", rows.make(key="fs:3", source="freesound", title="C", author="Cy", license="BY-NC"))
        got = ledger.update(out, [a2, c])
        self.assertEqual([e["file"] for e in got], ["a.mp3", "b.wav", "c.mp3"])
        saved = _json(out, "licenses.json")
        self.assertEqual(saved[0]["title"], "A2")
        md = _text(out, "CREDITS.md")
        self.assertIn("## Required credits", md)
        self.assertIn("by Ann", md)
        self.assertIn("not cleared for commercial use", md)
        self.assertIn("`b.wav`", md)


def _text(folder, name):
    with io.open(os.path.join(folder, name), encoding="utf-8") as fh:
        return fh.read()


def _json(folder, name):
    return json.loads(_text(folder, name))


def _zip(path, members):
    with zipfile.ZipFile(path, "w") as z:
        for name, data in members:
            z.writestr(name, data)
    return path


class Archive(TempCase):
    def test_extracts_audio_and_text_only(self):
        zp = _zip(self.path("ok.zip"), [("Audio/click_001.ogg", b"OggS"), ("License.txt", b"CC0"),
                                         ("Preview.png", b"png"), ("run.sh", b"#!/bin/sh"), ("Audio/", b"")])
        dest = kenney.safe_extract(zp, self.path("out", "pack"))
        got = sorted(p.relative_to(dest).as_posix() for p in Path(dest).rglob("*") if p.is_file())
        self.assertEqual(got, ["Audio/click_001.ogg", "License.txt"])

    def test_rejects_paths_that_escape(self):
        for bad in ("../evil.ogg", "Audio/../../evil.ogg", "/abs/evil.ogg", "C:\\evil.ogg", "a\\..\\..\\evil.ogg"):
            zp = _zip(self.path("bad.zip"), [("Audio/ok.ogg", b"x"), (bad, b"x")])
            dest = self.path("out", "p")
            with self.assertRaises(ValueError, msg=bad):
                kenney.safe_extract(zp, dest)
            self.assertFalse(os.path.exists(dest), "nothing may be written when an archive is rejected (%s)" % bad)
            self.assertFalse(os.path.exists(self.path("evil.ogg")))

    def test_pack_names_are_validated(self):
        for bad in ("../x", "a/b", "", "UPPER", "a b"):
            with self.assertRaises(ValueError):
                kenney.pack_dir(bad)

    def test_new_signed_link_flow_and_cache_reuse(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("Audio/click_001.ogg", b"OggS-1")
            z.writestr("Audio/click_002.ogg", b"OggS-2")
            z.writestr("License.txt", b"CC0")
        asked = []

        def fake(url, timeout=60, tries=3, headers=None):
            asked.append((url, headers))
            if "/assets/" in url:
                return fixture("kenney_pack.html").encode()
            if "/download-link/" in url:
                return json.dumps({"url": "https://kenney.nl/signed/pack.zip?sig=1"}).encode()
            if "signed" in url:
                return buf.getvalue()
            raise AssertionError(url)
        with mock.patch.object(net, "fetch", fake):
            self.assertEqual(kenney.files("interface-sounds"), ["Audio/click_001.ogg", "Audio/click_002.ogg"])
            n = len(asked)
            got = kenney.search("click")
            self.assertEqual(len(asked) - n, 3)                     # ui-audio was fetched; interface-sounds was cached
            kenney.search("click")
            self.assertEqual(len(asked) - n, 3)                     # both cached now
        self.assertEqual(asked[1][0], "https://kenney.nl/download-link/6173736574732f696e746572666163652d736f756e6473")
        self.assertEqual(asked[1][1], {"Referer": "https://kenney.nl/assets/interface-sounds"})
        self.assertEqual(got[0]["key"], "kn:interface-sounds/Audio/click_001.ogg")
        self.assertEqual(got[0]["license"], "CC0")

class Get(TempCase):
    def _index(self):
        cache.save_index([
            rows.make(key="fs:16064", source="freesound", title="Cork3.aif", author="Traveler", license="BY",
                      url="https://cdn.freesound.org/previews/16/16064_4942-hq.mp3",
                      page="https://freesound.org/people/Traveler/sounds/16064/"),
            rows.make(key="px:9", source="pixabay", title="Whoosh / fast!", author="U", license="Pixabay",
                      url="https://cdn.pixabay.com/download/audio/x/audio_9.mp3?filename=w.mp3")])

    def test_download_names_ledger_and_failures(self):
        self._index()
        pack = cache.root() / "kenney" / "interface-sounds" / "Audio"
        pack.mkdir(parents=True)
        (pack / "click_001.ogg").write_bytes(b"OggS-click")
        asked = []

        def fake(url, timeout=60, tries=3, headers=None):
            asked.append(url)
            if "9.mp3" in url:
                raise net.NetError("HTTP 403 https://cdn/x?token=abc")
            return b"ID3-" + url.encode()[-12:]
        out = self.path("sfx", "x")
        out = os.path.dirname(out)
        keys = ["fs:16064", "mk:1133", "kn:interface-sounds/Audio/click_001.ogg", "px:9", "bad:1", "fs:404",
                "kn:interface-sounds/../../secret.ogg", "kn:interface-sounds/Audio/nope.ogg"]
        with mock.patch.object(net, "fetch", fake):
            got = sources.get(out, keys, measure=False)
        self.assertEqual([r["key"] for r in got], keys)                       # order kept
        ok = dict((r["key"], r) for r in got if r["ok"])
        self.assertEqual(sorted(ok), ["fs:16064", "kn:interface-sounds/Audio/click_001.ogg", "mk:1133"])
        self.assertEqual(os.path.basename(ok["fs:16064"]["path"]), "fs_16064_Cork3-aif.mp3")
        self.assertEqual(os.path.basename(ok["mk:1133"]["path"]), "mk_1133.wav")   # never searched: URL fallback
        self.assertEqual(os.path.basename(ok["kn:interface-sounds/Audio/click_001.ogg"]["path"]),
                         "kn_interface-sounds_Audio_click_001.ogg")
        self.assertIn("Traveler", ok["fs:16064"]["credit"])
        bad = dict((r["key"], r) for r in got if not r["ok"])
        self.assertNotIn("abc", bad["px:9"]["error"])
        self.assertIn("unknown key", bad["bad:1"]["error"])
        self.assertIn("search first", bad["fs:404"]["error"])
        self.assertIn("kn:<pack>/<file>", bad["kn:interface-sounds/../../secret.ogg"]["error"])
        self.assertIn("no such file", bad["kn:interface-sounds/Audio/nope.ogg"]["error"])
        self.assertEqual(sorted(os.listdir(out)), ["CREDITS.md", "fs_16064_Cork3-aif.mp3",
                                                   "kn_interface-sounds_Audio_click_001.ogg", "licenses.json",
                                                   "mk_1133.wav"])
        book = _json(out, "licenses.json")
        self.assertEqual(len(book), 3)
        self.assertEqual([e["credit_required"] for e in book], [True, False, False])
        self.assertIn("Traveler", _text(out, "CREDITS.md"))

        with mock.patch.object(net, "fetch", side_effect=AssertionError("already downloaded")):
            again = sources.get(out, ["fs:16064"], measure=False)                 # existing file: no refetch
        self.assertTrue(again[0]["ok"])
        self.assertEqual(len(_json(out, "licenses.json")), 3)

    @_util.need_both
    def test_measure_and_prep(self):
        src = _util.tone(self.path("src.wav"), seconds=0.6, level_db=-6)
        data = Path(src).read_bytes()
        cache.save_index([rows.make(key="fs:1", source="freesound", title="Beep", author="A", license="CC0",
                                    url="https://cdn/1-hq.wav")])
        out = os.path.dirname(self.path("got", "x"))
        with mock.patch.object(net, "fetch", lambda url, **kw: data):
            r = sources.get(out, ["fs:1"], prep=True)[0]
        self.assertTrue(r["ok"])
        self.assertTrue(r["prepped"].endswith("fs_1_Beep.prep.wav"))
        self.assertTrue(os.path.isfile(r["prepped"]))
        self.assertEqual(r["measure"]["sample_rate"], 48000)
        self.assertAlmostEqual(r["measure"]["peak_db"], -6.0, delta=0.3)
        e = _json(out, "licenses.json")[0]
        self.assertEqual(e["prepped"], "fs_1_Beep.prep.wav")
        self.assertAlmostEqual(e["measure"]["duration"], 0.6, delta=0.05)


class SourceCli(TempCase):
    def test_search_prints_rows_and_reports_dead_sources(self):
        def fake(url, **kw):
            if "freesound" in url:
                return fixture("freesound_search.html").encode()
            raise net.NetError("HTTP 403 " + url)
        with mock.patch.object(net, "fetch", fake):
            code, out, err = cli("search", "cork pop", "--use", "foley", "-n", "4")
        self.assertEqual(code, 0)
        self.assertIn("fs:533740", out)
        self.assertIn("pixabay unavailable", err)
        self.assertEqual(len(out.splitlines()[0].split("\t")) >= 4, True)

    def test_all_sources_down_is_exit_1(self):
        with mock.patch.object(net, "fetch", side_effect=net.NetError("HTTP 503")):
            code, out, err = cli("search", "x")
        self.assertEqual(code, 1)
        self.assertIn("(none)", out)
        self.assertIn("network", err)

    def test_pixabay_refusal_names_the_fallback(self):
        with mock.patch.object(net, "fetch", side_effect=net.NetError("HTTP 403")):
            code, out, err = cli("pixabay", "whoosh")
        self.assertEqual(code, 1)
        self.assertIn("Cloudflare", err)

    def test_json_output_and_old_commands(self):
        with mock.patch.object(net, "fetch", lambda url, **kw: fixture("mixkit_tag.html").encode()):
            code, out, _ = cli("mixkit", "click", "--json")
        self.assertEqual(code, 0)
        self.assertEqual([r["key"] for r in json.loads(out)], ["mk:1133", "mk:275", "mk:1109"])
        with mock.patch.object(net, "fetch", lambda url, **kw: fixture("kenney_audio.html").encode()):
            code, out, _ = cli("kenney")
        self.assertEqual(code, 0)
        self.assertIn("interface-sounds", out.split())

    def test_get_exit_code_and_ledger_line(self):
        out = os.path.dirname(self.path("o", "x"))
        with mock.patch.object(net, "fetch", lambda url, **kw: b"RIFF"):
            code, text, _ = cli("get", out, "mk:7", "nope:1", "--no-measure")
        self.assertEqual(code, 1)
        self.assertIn("mk_7.wav", text)
        self.assertIn("FAIL nope:1", text)
        self.assertIn("licenses.json", text)


if __name__ == "__main__":
    unittest.main()
