"""Cache directory and the search index (so `get` knows the title, licence and URL of a key)."""
import json
import os
from pathlib import Path


def root():
    return Path(os.environ.get("SOUND_STUDIO_CACHE") or (Path.home() / ".cache" / "sound-studio")).expanduser()


def load_index():
    try:
        idx = json.loads((root() / "index.json").read_text())
    except (OSError, ValueError):
        return {}
    return {k: r for k, r in idx.items() if isinstance(r, dict)} if isinstance(idx, dict) else {}


def save_index(rows):
    d = root()
    d.mkdir(parents=True, exist_ok=True)
    try:
        idx = json.loads((d / "index.json").read_text())
    except (OSError, ValueError):
        idx = {}
    idx.update({r["key"]: r for r in rows if r.get("url")})
    tmp = d / "index.json.part"
    tmp.write_text(json.dumps(idx, ensure_ascii=False))
    os.replace(str(tmp), str(d / "index.json"))
