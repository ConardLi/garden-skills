"""One row shape for every source, so results can be merged, indexed and printed the same way."""

FIELDS = ("key", "source", "title", "dur", "author", "license", "likes", "downloads", "rating",
          "rating_count", "desc", "preview", "url", "page")


def make(**values):
    unknown = set(values) - set(FIELDS)
    if unknown:
        raise KeyError("unknown row fields: %s" % ", ".join(sorted(unknown)))
    return dict((k, values.get(k)) for k in FIELDS)


def k_num(text):
    """'2.4K' -> 2400, '1.2M' -> 1200000, '87' -> 87."""
    import re
    m = re.match(r"\s*([\d.]+)\s*([KkMm]?)", text or "")
    if not m:
        return 0
    return int(float(m.group(1)) * {"": 1, "k": 1e3, "m": 1e6}[m.group(2).lower()])


def stats(r):
    """Compact popularity signal: ♥likes ↓downloads ★rating(votes)."""
    parts = []
    if r.get("likes") is not None:
        parts.append("♥%d" % r["likes"])
    if r.get("downloads") is not None:
        parts.append("↓%d" % r["downloads"])
    if r.get("source") == "freesound":
        parts.append("★%.1f(%d)" % (r["rating"], r["rating_count"]) if r.get("rating") and r.get("rating_count") else "★-")
    return " ".join(parts)


def line(r, urls=False, show_license=True, show_source=False):
    """Tab-separated: key, title, duration, stats, licence, description, preview URL."""
    cols = [r["key"], r.get("title") or "", "%.1fs" % r["dur"] if r.get("dur") else ""]
    s = stats(r)
    if s:
        cols.append(s)
    if show_license and r.get("license"):
        cols.append(r["license"])
    if r.get("desc"):
        cols.append(r["desc"][:90])
    if urls and r.get("preview"):
        cols.append(r["preview"])
    return "\t".join(cols)
