"""Freesound: real-world foley with the uploader's own description.

Without a key the public search page is parsed. With FREESOUND_API_KEY in the environment the
official APIv2 text search is used instead. Either way `get` downloads the HQ preview (mp3):
original files need an OAuth login.
"""
import html as _html
import json
import os
import re
import urllib.parse
from . import net
from .rows import make

LICENSE_FILTER = {"cc0": '"Creative Commons 0"', "by": '("Attribution" OR "Creative Commons 0")', "any": None}
SORT_WEB = {"downloads": "Downloads (most first)", "rating": "Rating (highest first)",
            "relevance": "Automatic by relevance", "short": "Duration (shortest first)"}
SORT_API = {"downloads": "downloads_desc", "rating": "rating_desc", "relevance": "score", "short": "duration_asc"}


def short_license(name):
    """'Attribution NonCommercial 4.0' or a creativecommons.org URL -> CC0 / BY / BY-NC / Sampling+."""
    s = (name or "").lower()
    if "zero" in s or "creative commons 0" in s or "cc0" in s:
        return "CC0"
    if "noncommercial" in s or "by-nc" in s:
        return "BY-NC"
    if "sampling" in s:
        return "Sampling+"
    if "attribution" in s or "/by/" in s:
        return "BY"
    return name or None


def parse_search(page):
    """Rows from one freesound.org/search/ page."""
    rows = []
    for blk in page.split('class="bw-search__result"')[1:]:
        def g(k):
            m = re.search(r'data-%s="([^"]*)"' % k, blk)
            return m.group(1) if m else ""
        sid, user = g("sound-id"), g("username")
        if not sid:
            continue
        lic = re.search(r'title="License: ([^"]+)"', blk)
        rt = re.search(r'aria-label="Average rating of ([\d.]+)"', blk)
        rn = re.search(r'bw-rating__count[^>]*>\((\d+)\)', blk)
        desc = re.search(r'<div class="max-h-60px[^"]*"\s*>\s*(.*?)\s*</div>', blk, re.S)
        mp3 = g("mp3").replace("-lq.mp3", "-hq.mp3")
        text = _html.unescape(re.sub(r"<[^>]+>|\s+", " ", desc.group(1))).strip() if desc else ""
        rows.append(make(
            key="fs:" + sid, source="freesound", title=_html.unescape(g("title")),
            dur=float(g("duration") or 0) or None, author=user or None,
            license=short_license(_html.unescape(lic.group(1))) if lic else None,
            downloads=int(g("num-downloads") or 0), rating=float(rt.group(1)) if rt else None,
            rating_count=int(rn.group(1)) if rn else None,
            # the uploader's own words (mic, source, processing) are the closest thing to hearing it
            desc=text[:160] or None, preview=mp3, url=mp3,
            page="https://freesound.org/people/%s/sounds/%s/" % (urllib.parse.quote(user), sid)))
    return rows


def parse_api(data):
    """Rows from an APIv2 /search/text/ response (dict)."""
    rows = []
    for r in data.get("results", []):
        prev = r.get("previews") or {}
        mp3 = prev.get("preview-hq-mp3") or prev.get("preview-lq-mp3")
        if not mp3:
            continue
        desc = re.sub(r"<[^>]+>|\s+", " ", r.get("description") or "").strip()
        rows.append(make(
            key="fs:%s" % r["id"], source="freesound", title=r.get("name"), dur=r.get("duration"),
            author=r.get("username"), license=short_license(r.get("license")),
            downloads=r.get("num_downloads"), rating=r.get("avg_rating") or None,
            rating_count=r.get("num_ratings"), desc=desc[:160] or None, preview=mp3, url=mp3,
            page="https://freesound.org/people/%s/sounds/%s/" % (urllib.parse.quote(r.get("username") or ""), r["id"])))
    return rows


def _api(query, n, page, pages, license, sort, key):
    q = {"query": query, "sort": SORT_API[sort], "page": page, "page_size": min(150, max(n, 15 * pages)),
         "fields": "id,name,duration,username,license,num_downloads,avg_rating,num_ratings,description,previews",
         "token": key}
    if LICENSE_FILTER[license]:
        q["filter"] = "license:" + LICENSE_FILTER[license]
    raw = net.fetch("https://freesound.org/apiv2/search/text/?" + urllib.parse.urlencode(q))
    return parse_api(json.loads(raw.decode("utf-8")))


STOPWORDS = frozenset("a an and at by for from in into of on onto or the to with".split())
notes = []          # what the last search() did besides what was asked (read by the CLI)


def relax(query):
    """The query without filler words. Freesound requires every word to match, so 'rain on
    window' finds almost nothing while 'rain window' finds hundreds."""
    words = [w for w in query.split() if w.lower() not in STOPWORDS]
    return " ".join(words) if words and len(words) < len(query.split()) else None


def _once(query, n, page, pages, license, sort):
    key = os.environ.get("FREESOUND_API_KEY")
    if key:
        return _api(query, n, page, pages, license, sort, key)
    q = {"q": query, "s": SORT_WEB[sort]}
    if LICENSE_FILTER[license]:
        q["f"] = "license:" + LICENSE_FILTER[license]
    rows, seen = [], set()
    for h in net.fetch_pages("https://freesound.org/search/?" + urllib.parse.urlencode(dict(q, page=k))
                             for k in range(page, page + pages)):
        for r in parse_search(h):
            if r["key"] not in seen:
                seen.add(r["key"])
                rows.append(r)
    return rows


def search(query, n=8, page=1, pages=3, license="any", sort="relevance"):
    """Several relevance pages re-ranked by downloads: sorting by downloads on the server lets
    globally popular but off-topic sounds win on a loose tag match. When the query as written
    finds fewer than n sounds it is retried without filler words (see `notes`)."""
    del notes[:]
    rows = _once(query, n, page, pages, license, sort)
    loose = relax(query)
    if len(rows) < n and loose:
        more = _once(loose, n, page, pages, license, sort)
        have = set(r["key"] for r in rows)
        added = [r for r in more if r["key"] not in have]
        if added:
            notes.append("freesound: '%s' matched %d; also searched '%s' (every word must match there)"
                         % (query, len(rows), loose))
            rows += added
    if sort == "relevance":
        rows.sort(key=lambda r: -(r["downloads"] or 0))
    return rows[:n]
