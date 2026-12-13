"""Mixkit: a curated set of WAV effects. Names only (no ratings), so offer two or three."""
import html as _html
import re
import urllib.parse

from . import net
from .rows import make


def _seconds(text):
    m = re.match(r"^(\d+):(\d+)$", text or "")
    return float(int(m.group(1)) * 60 + int(m.group(2))) if m else None


def parse(page, page_url=None):
    rows = []
    for blk in page.split('data-audio-player-item-id-value="')[1:]:
        i = blk.split('"', 1)[0]
        if not i.isdigit():
            continue
        t = re.search(r'item-grid-card__title">\s*(.*?)\s*</h2>', blk, re.S)
        d = re.search(r'data-test-id="duration">\s*([\d:]+)', blk)
        title = _html.unescape(re.sub(r"<[^>]+>", "", t.group(1)).strip()) if t else ""
        rows.append(make(
            key="mk:" + i, source="mixkit", title=title, dur=_seconds(d.group(1)) if d else None, license="Mixkit",
            preview="https://assets.mixkit.co/active_storage/sfx/%s/%s-preview.mp3" % (i, i),
            url="https://assets.mixkit.co/active_storage/sfx/%s/%s.wav" % (i, i), page=page_url))
    return rows


def tag_url(keyword):
    kw = re.sub(r"\s+", "-", keyword.strip().lower())
    # /free-sound-effects/discover/<tag>/ now redirects here
    return "https://mixkit.co/free-sound-effects/%s/" % urllib.parse.quote(kw)


def search(keyword, n=10):
    """One English word works best: Mixkit pages are tags, not a full-text search."""
    url = tag_url(keyword)
    return parse(net.fetch(url).decode("utf-8", "replace"), url)[:n]


def fallback(ref):
    """A row for a bare id that was never searched (the URL pattern is stable)."""
    return make(key="mk:" + ref, source="mixkit", title="", license="Mixkit",
                url="https://assets.mixkit.co/active_storage/sfx/%s/%s.wav" % (ref, ref))
