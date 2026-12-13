"""Command-line face of the sources: search, get, and the old per-source commands."""
import json
import sys

from . import SOURCES, ORDER, auto_search, freesound, get, kenney, net, search
from .rows import line


def _fail(e):
    sys.stderr.write("network error: %s - %s\n" % (net.redact(getattr(e, "reason", e)), net.HINT))
    return 1


def _show(rows, a, hint=""):
    if getattr(a, "json", False):
        print(json.dumps(rows, indent=2, ensure_ascii=False))
        return
    for r in rows:
        print(line(r, urls=a.urls))
    if not rows:
        print("(none)" + hint)
    for note in freesound.notes:
        sys.stderr.write(note + "\n")
    del freesound.notes[:]


def cmd_search(a):
    try:
        if a.source == "auto":
            rows, errors = auto_search(a.query, a.use, a.n, a.license)
            _show(rows, a, " try a broader English query")
            for src, msg in errors:
                sys.stderr.write("%s unavailable: %s\n" % (src, msg))
            if errors and not rows:
                sys.stderr.write(net.HINT + "\n")
                return 1
            return 0
        rows = search(a.source, a.query, a.n, a.page, a.pages, a.license, a.sort)
    except OSError as e:
        return _fail(e)
    _show(rows, a, " try a broader English query")
    return 0


def _one_source(name):
    def run(a):
        try:
            rows = search(name, a.query, a.n, getattr(a, "page", 1), getattr(a, "pages", 3),
                          getattr(a, "license", "any"), getattr(a, "sort", "relevance"))
        except OSError as e:
            if name == "pixabay":
                sys.stderr.write("pixabay refused the request (Cloudflare). Fallback: read "
                                 "https://pixabay.com/sound-effects/search/<query>/ with the host's web-fetch tool "
                                 "for titles, or use freesound / mixkit.\n")
            return _fail(e)
        _show(rows, a, " try a broader tag, or freesound" if name == "mixkit" else " try a broader English query")
        return 0
    return run


def cmd_kenney(a):
    try:
        if not a.pack:
            print(" ".join(kenney.packs()))
            return 0
        pattern, listing = kenney.collapse(kenney.files(a.pack))
        print("key kn:%s/%s" % (a.pack, pattern))
        print(listing)
        return 0
    except ValueError as e:
        sys.stderr.write("%s\n" % e)
        return 1
    except OSError as e:
        return _fail(e)


def cmd_get(a):
    results = get(a.out_dir, a.keys, prep=a.prep, measure=not a.no_measure)
    if a.json:
        print(json.dumps(results, indent=2, ensure_ascii=False))
    else:
        import os
        for r in results:
            if not r["ok"]:
                print("FAIL %s: %s" % (r["key"], r["error"]))
                continue
            name = os.path.basename(r["path"])
            notes = []
            if r["credit"]:
                notes.append("credit %s" % (r["author"] or "?"))
            if r.get("commercial_ok") is False:
                notes.append("%s: not for commercial use" % r["license"])
            print(name + ("  [%s]" % "; ".join(notes) if notes else ""))
            if r["measure"]:
                from .. import ff
                print("  " + ff.describe(r["measure"]))
            if r["prepped"]:
                print("  prepped -> " + os.path.basename(r["prepped"]))
        if any(r["ok"] for r in results):
            print("ledger: %s, %s" % (os.path.join(a.out_dir, "licenses.json"), os.path.join(a.out_dir, "CREDITS.md")))
    return 0 if all(r["ok"] for r in results) else 1


def add_cli(sub):
    s = sub.add_parser("search", help="search free sound effects across the sources")
    s.add_argument("query")
    s.add_argument("--source", choices=("auto",) + SOURCES, default="auto")
    s.add_argument("--use", choices=sorted(ORDER), default="sfx", help="what the sound is for; orders the sources (auto)")
    s.add_argument("-n", type=int, default=8)
    s.add_argument("-p", "--page", type=int, default=1)
    s.add_argument("--pages", type=int, default=3, help="relevance pages to rank across")
    s.add_argument("--license", choices=("cc0", "by", "any"), default="any")
    s.add_argument("--sort", choices=("relevance", "downloads", "rating", "short"), default="relevance")
    s.add_argument("--urls", action="store_true", help="add preview links for the user to audition")
    s.add_argument("--json", action="store_true")
    s.set_defaults(fn=cmd_search)

    x = sub.add_parser("pixabay", help='pixabay "<query>": ranked by likes')
    x.add_argument("query")
    x.add_argument("-n", type=int, default=8)
    x.add_argument("-p", "--page", type=int, default=1)
    x.add_argument("--pages", type=int, default=3, help="relevance pages (20 each) to rank by likes")
    x.add_argument("--urls", action="store_true")
    x.add_argument("--json", action="store_true")
    x.set_defaults(fn=_one_source("pixabay"))

    f = sub.add_parser("freesound", help='freesound "<query>": ranked by downloads, with descriptions')
    f.add_argument("query")
    f.add_argument("--license", choices=("cc0", "by", "any"), default="any")
    f.add_argument("--sort", choices=("relevance", "downloads", "rating", "short"), default="relevance")
    f.add_argument("-n", type=int, default=8)
    f.add_argument("-p", "--page", type=int, default=1)
    f.add_argument("--pages", type=int, default=3, help="relevance pages (15 each) to rank by downloads")
    f.add_argument("--urls", action="store_true")
    f.add_argument("--json", action="store_true")
    f.set_defaults(fn=_one_source("freesound"))

    m = sub.add_parser("mixkit", help="mixkit <tag>: one English word")
    m.add_argument("query", metavar="keyword")
    m.add_argument("-n", type=int, default=10)
    m.add_argument("--urls", action="store_true")
    m.add_argument("--json", action="store_true")
    m.set_defaults(fn=_one_source("mixkit"))

    k = sub.add_parser("kenney", help="kenney [pack]: list packs, or the files of one pack")
    k.add_argument("pack", nargs="?")
    k.set_defaults(fn=cmd_kenney)

    g = sub.add_parser("get", help="download keys, measure them, write the licence ledger")
    g.add_argument("out_dir")
    g.add_argument("keys", nargs="+", help="px:<id> fs:<id> mk:<id> kn:<pack>/<file>")
    g.add_argument("--prep", action="store_true", help="also write <name>.prep.wav (trimmed, faded, 48 kHz)")
    g.add_argument("--no-measure", action="store_true")
    g.add_argument("--json", action="store_true")
    g.set_defaults(fn=cmd_get)
