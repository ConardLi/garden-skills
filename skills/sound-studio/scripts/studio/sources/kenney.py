"""Kenney: CC0 UI and game packs. A purpose-made UI click beats a well-rated real-world one, and
taking a whole run from one pack keeps the sounds a set.

A pack is one zip, downloaded once into the cache. The site hands out a short-lived signed link
(page -> data-download-id -> /download-link/<id> -> url); a plain .zip link on the page is still
accepted when present.
"""
import json
import os
import re
import shutil
import zipfile
from pathlib import Path

from . import cache, net
from .rows import make

AUDIO = (".ogg", ".wav", ".mp3", ".flac")
TEXT = (".txt", ".md")
UI_PACKS = ("interface-sounds", "ui-audio")
SITE = "https://kenney.nl"


def parse_packs(page):
    return sorted(set(re.findall(r"kenney\.nl/assets/([a-z0-9-]+)['\"]", page)))


def parse_download(page):
    """(kind, value): ('zip', url) for a direct link, ('id', hex) for the signed-link flow."""
    z = re.search(r"https://kenney\.nl/media/[^\"']+\.zip", page)
    if z:
        return "zip", z.group(0)
    m = re.search(r"data-download-id=['\"]([0-9a-fA-F]+)['\"]", page)
    return ("id", m.group(1)) if m else (None, None)


def packs():
    return parse_packs(net.fetch(SITE + "/assets/category:Audio").decode("utf-8", "replace"))


def safe_extract(zip_path, dest):
    """Extract audio and licence text only. Any member that could land outside dest rejects the
    whole archive."""
    dest = Path(dest)
    with zipfile.ZipFile(str(zip_path)) as z:
        todo = []
        for info in z.infolist():
            name = info.filename.replace("\\", "/")
            parts = [p for p in name.split("/") if p not in ("", ".")]
            if name.startswith("/") or re.match(r"^[A-Za-z]:", name) or ".." in parts:
                raise ValueError("unsafe path in archive: %r" % info.filename)
            if info.is_dir() or not parts:
                continue
            if os.path.splitext(name)[1].lower() in AUDIO + TEXT:
                todo.append((info, parts))
        for info, parts in todo:
            target = dest.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with z.open(info) as src, open(str(target), "wb") as out:
                shutil.copyfileobj(src, out)
    return dest


def pack_dir(pack, download=True):
    """Folder holding the extracted pack: the cache, or a fresh download."""
    if not re.match(r"^[a-z0-9][a-z0-9-]*$", pack or ""):
        raise ValueError("bad pack name %r (run `kenney` to list packs)" % pack)
    d = cache.root() / "kenney" / pack
    if d.is_dir():
        return d
    if not download:
        return None
    page = net.fetch("%s/assets/%s" % (SITE, pack)).decode("utf-8", "replace")
    kind, value = parse_download(page)
    if kind == "id":
        link = json.loads(net.fetch("%s/download-link/%s" % (SITE, value),
                                    headers={"Referer": "%s/assets/%s" % (SITE, pack)}).decode("utf-8"))
        value = link.get("url")
    if not value:
        raise net.NetError("no download found for pack '%s' (run `kenney` to list packs)" % pack)
    d.parent.mkdir(parents=True, exist_ok=True)
    zp = d.with_suffix(".zip")
    tmp = zp.with_suffix(".zip.part")
    tmp.write_bytes(net.fetch(value, timeout=300))
    os.replace(str(tmp), str(zp))
    part = d.with_name(pack + ".extracting")
    shutil.rmtree(str(part), ignore_errors=True)
    try:
        safe_extract(zp, part)
    except Exception:
        shutil.rmtree(str(part), ignore_errors=True)
        raise
    os.replace(str(part), str(d))
    return d


def files(pack):
    """Audio files of a pack as paths relative to the pack folder."""
    d = pack_dir(pack)
    return sorted(p.relative_to(d).as_posix() for p in d.rglob("*") if p.suffix.lower() in AUDIO)


def rows(pack, query=""):
    words = [w for w in re.split(r"[\s_-]+", query.lower()) if w]
    out = []
    for f in files(pack):
        name = f.lower()
        if all(w in name for w in words):
            out.append(make(key="kn:%s/%s" % (pack, f), source="kenney", title=Path(f).stem, author="Kenney",
                            license="CC0", url="kenney:%s/%s" % (pack, f), page="%s/assets/%s" % (SITE, pack)))
    return out


def search(query, n=8, pack_names=UI_PACKS):
    """A pack name lists that pack; anything else matches file names in the UI packs."""
    q = query.strip().lower()
    if re.match(r"^[a-z0-9][a-z0-9-]*$", q) and (pack_dir(q, download=False) is not None or q in pack_names):
        return rows(q)[:n]
    out, errors = [], []
    for p in pack_names:
        try:
            out += rows(p, q)
        except OSError as e:                       # one pack that will not download must not hide the other
            errors.append(e)
    if errors and not out:
        raise errors[0]
    return out[:n]


def collapse(file_list):
    """(key pattern, listing) with click_001..click_005 folded to click_{001..005}."""
    groups = {}
    for f in file_list:
        m = re.match(r"(.*?)(\d+)(\.\w+)$", f)
        groups.setdefault((m.group(1), m.group(3)) if m else (f, ""), []).append(m.group(2) if m else "")
    top = set(f.split("/")[0] for f in file_list)
    pre = next(iter(top)) + "/" if len(top) == 1 and all("/" in f for f in file_list) else ""
    exts = set(e for _, e in groups)
    ext = exts.pop() if len(exts) == 1 else ""
    items = []
    for (stem, e), nums in groups.items():
        items.append(stem[len(pre):] + ("{%s..%s}" % (nums[0], nums[-1]) if len(nums) > 1 else nums[0])
                     + (e if not ext else ""))
    return "<name>".join([pre, ext]), " ".join(items)
