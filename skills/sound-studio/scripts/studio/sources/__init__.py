"""Find and download free sound effects: Pixabay, Freesound, Mixkit, Kenney.

Standard library only (Pixabay adds curl_cffi in a private venv). You cannot hear these clips, so
every search returns what people who did hear them left behind (likes, downloads, ratings, the
uploader's description), and every download is measured and entered in a licence ledger.
"""
import os
import re
import shutil
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import cache, freesound, kenney, ledger, mixkit, net, pixabay
from .net import NetError  # noqa: F401
from .rows import FIELDS, k_num, line, make, stats  # noqa: F401

SOURCES = ("pixabay", "freesound", "mixkit", "kenney")
ORDER = {  # which source to ask first, by what the sound is for
    "ui": ("kenney", "pixabay", "freesound", "mixkit"),
    "sfx": ("pixabay", "freesound", "mixkit", "kenney"),
    "foley": ("freesound", "pixabay", "mixkit", "kenney"),
    "ambience": ("freesound", "pixabay", "mixkit", "kenney"),
}
_PREFIX = {"px": "pixabay", "fs": "freesound", "mk": "mixkit", "kn": "kenney"}


def search(source, query, n=8, page=1, pages=3, license="any", sort="relevance"):
    """Rows from one source (see rows.FIELDS). Results are saved to the index for `get`."""
    if source == "pixabay":
        found = pixabay.search(query, n, page, pages)
    elif source == "freesound":
        found = freesound.search(query, n, page, pages, license, sort)
    elif source == "mixkit":
        found = mixkit.search(query, n)
    elif source == "kenney":
        found = kenney.search(query, n)
    else:
        raise ValueError("source must be one of: %s" % ", ".join(SOURCES))
    cache.save_index(found)
    return found


def auto_search(query, use="sfx", n=8, license="any"):
    """Ask the sources in the order that suits `use` (ui, sfx, foley, ambience).
    Returns (rows, errors): a source that fails is reported in errors, never raised."""
    if use not in ORDER:
        raise ValueError("use must be one of: %s" % ", ".join(sorted(ORDER)))
    found, errors = [], []
    for src in ORDER[use]:
        if license == "cc0" and src in ("pixabay", "mixkit"):
            continue                                   # their own licences, not CC0
        try:
            found += search(src, query, n=max(3, n // 2), license=license)
        except Exception as e:                         # one bad source must not sink the rest
            errors.append((src, net.redact(str(e) or type(e).__name__)))
    return found, errors


def kenney_packs():
    return kenney.packs()


def kenney_files(pack):
    return kenney.files(pack)


def _name(key, row):
    src, _, ref = key.partition(":")
    if src == "kn":
        return "kn_" + ref.replace("/", "_")
    slug = re.sub(r"[^\w]+", "-", row.get("title") or "").strip("-")[:40]
    ext = Path(urllib.parse.urlparse(row["url"]).path).suffix or ".mp3"
    return "%s_%s%s%s" % (src, ref, "_" + slug if slug else "", ext)


def _one(out, key, idx, prep, measure):
    src, _, ref = key.partition(":")
    if src not in _PREFIX or not ref:
        raise ValueError("unknown key (use px:<id> fs:<id> mk:<id> kn:<pack>/<file>)")
    if src == "kn":
        pack, _, rel = ref.partition("/")
        if not rel or ".." in rel.split("/"):
            raise ValueError("kenney keys look like kn:<pack>/<file>")
        p = kenney.pack_dir(pack) / rel
        if not p.is_file():
            raise ValueError("no such file in pack '%s' (run `kenney %s` to list it)" % (pack, pack))
        row = make(key=key, source="kenney", title=Path(rel).stem, author="Kenney", license="CC0",
                   page="%s/assets/%s" % (kenney.SITE, pack), url="kenney:" + ref)
        dst = out / _name(key, row)
        if not dst.exists():
            shutil.copy(str(p), str(dst))
    else:
        row = idx.get(key)
        if not row and src == "mk" and ref.isdigit():
            row = mixkit.fallback(ref)
        if not row:
            raise ValueError("unknown key: run a %s search first" % _PREFIX[src])
        dst = out / _name(key, row)
        if not dst.exists():
            tmp = dst.with_name(dst.name + ".part")
            tmp.write_bytes(net.fetch(row["url"], timeout=300))
            os.replace(str(tmp), str(dst))
    e = ledger.entry(str(dst), row)
    res = {"key": key, "ok": True, "path": str(dst), "error": None, "license": e["license"], "author": e["author"],
           "credit": e["credit_line"], "commercial_ok": e["commercial_ok"], "measure": None, "prepped": None}
    if measure or prep:
        try:
            from .. import ff
            if prep:
                res["prepped"] = ff.prep(str(dst), str(dst.with_name(dst.stem + ".prep.wav")))
                e["prepped"] = os.path.basename(res["prepped"])
            if measure:
                res["measure"] = ff.measure(res["prepped"] or str(dst))
                e["measure"] = dict((k, res["measure"].get(k)) for k in ff.MEASURE_KEYS)
        except Exception as err:                       # no ffmpeg, odd file: the download still stands
            res["measure_error"] = str(err).splitlines()[0] if str(err) else type(err).__name__
    return res, e


def get(out_dir, keys, prep=False, workers=6, measure=True):
    """Download keys into out_dir in parallel (Freesound caps each connection near 80 KB/s, so
    put every key in one call). Each file is measured; licences go to licenses.json and
    CREDITS.md. prep=True also writes <name>.prep.wav: silence trimmed, short fade, 48 kHz WAV.
    Returns one dict per key: key, ok, path, error, license, author, credit, measure, prepped."""
    out = Path(str(out_dir))
    out.mkdir(parents=True, exist_ok=True)
    idx = cache.load_index()

    def safe(key):
        try:
            return _one(out, key, idx, prep, measure)
        except Exception as e:                         # one bad file should not sink the batch
            return ({"key": key, "ok": False, "path": None, "error": net.redact(str(e) or repr(e)), "license": None,
                     "author": None, "credit": None, "measure": None, "prepped": None}, None)
    with ThreadPoolExecutor(max(1, workers)) as ex:
        done = list(ex.map(safe, list(keys)))
    entries = [e for _, e in done if e]
    if entries:
        ledger.update(out, entries)
    return [r for r, _ in done]


def add_cli(sub):
    from . import cli
    cli.add_cli(sub)
