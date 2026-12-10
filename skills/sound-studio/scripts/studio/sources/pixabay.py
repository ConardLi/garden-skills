"""Pixabay: a very large catalogue ranked by likes, no credit needed.

The site sits behind Cloudflare (see net.fetch_cffi). When it answers 403 this source fails
cleanly; the documented fallback is to read the search page with the host's web-fetch tool for
titles and pick from another source.
"""
import html as _html
import json
import re
import sys
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

from . import net
from .rows import k_num, make

SITE = "https://pixabay.com"
RETRY_PAUSE = 0.8                                  # seconds before asking a refused sound page again


def parse_search(page):
    """Cards on a search page -> [(path, id, title, author, rounded likes)]."""
    cards = []
    for blk in page.split('<div class="nameAndTitle')[1:]:
        t = re.search(r'<a href="(/sound-effects/[^"]*?-(\d+)/)" class="title[^"]*">(.*?)</a>'
                      r'<a href="/users/[^"]*" class="name[^"]*">(.*?)</a>', blk)
        if t:
            c = re.search(r'counter="([^"]*)"', blk)
            cards.append((t.group(1), t.group(2), _html.unescape(t.group(3)), _html.unescape(t.group(4)),
                          k_num(c.group(1) if c else "")))
    return cards


def parse_detail(page, card):
    """Exact likes / downloads, duration and the mp3 URL live in the detail page's JSON-LD."""
    path, sid, title, user, likes = card
    downloads, dur, url = None, None, None
    for raw in re.findall(r'<script type="application/ld\+json">(.*?)</script>', page, re.S):
        try:
            j = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(j, dict) or j.get("@type") != "AudioObject":
            continue
        st = {}
        for i in j.get("interactionStatistic", []):
            st[str(i.get("interactionType", "")).rsplit("/", 1)[-1]] = i.get("userInteractionCount")
        likes = st.get("LikeAction", likes)
        downloads = st.get("DownloadAction")
        m = re.match(r"PT(?:(\d+)M)?(\d+)S", j.get("duration", ""))
        dur = float(int(m.group(1) or 0) * 60 + int(m.group(2))) if m else None
        url = j.get("contentUrl")
        break
    return make(key="px:" + sid, source="pixabay", title=title, dur=dur, author=user, license="Pixabay",
                likes=likes, downloads=downloads, preview=url, url=url, page=SITE + path)


def search(query, n=8, page=1, pages=3):
    """Pixabay cannot sort by likes on the server: pull several relevance pages, rank the cards
    by the rounded like counter, then open only the top n detail pages."""
    q = urllib.parse.quote(query.strip())
    nums = list(range(page, page + pages))
    pages_html = net.fetch_pages("%s/sound-effects/search/%s/%s" % (SITE, q, "?pagi=%d" % k if k > 1 else "")
                                 for k in nums)
    seen, cards = set(), []
    for h in pages_html:
        for c in parse_search(h):
            if c[1] not in seen:
                seen.add(c[1])
                cards.append(c)
    cards.sort(key=lambda c: -c[4])

    errors = []

    def detail(c):
        try:
            return parse_detail(net.fetch(SITE + c[0]).decode("utf-8", "replace"), c)
        except Exception as e:                     # one refused page must not hide the others
            errors.append(e)
            return None
    top = cards[:n]
    with ThreadPoolExecutor(6) as ex:
        got = list(ex.map(detail, top))
    # Cloudflare often refuses part of a burst and answers the same page a moment later:
    # ask once more, one page at a time, before giving any of them up.
    for i, c in enumerate(top):
        if got[i] is None:
            time.sleep(RETRY_PAUSE)
            got[i] = detail(c)
    rows = [r for r in got if r and r["url"]]
    refused = sum(1 for r in got if r is None)
    if cards and not rows and errors:
        # the search page answered but every sound page was refused: that is "blocked", not "no results"
        first = errors[0]
        raise first if isinstance(first, OSError) else net.NetError(net.redact(str(first) or type(first).__name__))
    if refused:
        sys.stderr.write("pixabay: %d of the top %d results could not be opened (refused by the site) and are not listed; "
                         "run the search again for the full list\n" % (refused, len(top)))
    rows.sort(key=lambda r: -(r["likes"] or 0))
    return rows
