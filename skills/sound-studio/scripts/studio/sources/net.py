"""Fetching for the sound sources. Standard library only; Pixabay alone needs curl_cffi."""
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

from . import cache

UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) sound-studio"}
HINT = ("check and configure network access for this machine (proxy variables, DNS, VPN), then retry")

_HELPER = r"""
import sys
from curl_cffi import requests as cr
r = cr.get(sys.argv[1], impersonate="chrome", timeout=float(sys.argv[2]), headers={"Referer": "https://pixabay.com/"})
sys.stdout.buffer.write(b"%d\n" % r.status_code)
sys.stdout.buffer.write(r.content)
"""


class NetError(OSError):
    pass


def redact(text):
    """Never let an API token reach a message, a log or a file."""
    text = re.sub(r"(token=)[^&\s'\"]+", r"\1<redacted>", str(text))
    key = os.environ.get("FREESOUND_API_KEY")
    return text.replace(key, "<redacted>") if key else text


def fetch(url, timeout=60, tries=3, headers=None):
    """GET url -> bytes, with a short backoff. Raises NetError (token-free message)."""
    last = None
    for n in range(tries):
        try:
            if "pixabay.com" in url:
                return fetch_cffi(url, timeout)
            req = urllib.request.Request(url, headers=dict(UA, **(headers or {})))
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = "HTTP %d %s" % (e.code, redact(url))
            if e.code in (401, 403, 404):
                break
        except Exception as e:                     # timeouts, resets, DNS
            last = redact("%s: %s" % (type(e).__name__, getattr(e, "reason", e)))
        if n < tries - 1:
            time.sleep(1 + n)
    raise NetError(last or "request failed")


def fetch_pages(urls, workers=4):
    """Fetch several result pages in parallel. A page that fails is skipped as long as at least
    one page arrives; if none does, the first error is raised. Returns the bodies as text."""
    from concurrent.futures import ThreadPoolExecutor

    def one(u):
        try:
            return fetch(u).decode("utf-8", "replace"), None
        except Exception as e:                     # noqa: BLE001 - reported below
            return None, e
    urls = list(urls)
    with ThreadPoolExecutor(max(1, min(workers, len(urls)))) as ex:
        got = list(ex.map(one, urls))
    pages = [body for body, _ in got if body is not None]
    if not pages:
        err = got[0][1]
        raise err if isinstance(err, OSError) else NetError(redact(str(err) or type(err).__name__))
    return pages


def venv_python():
    v = cache.root() / "venv"
    return v / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")


_VENV_LOCK = threading.Lock()


def _ensure_venv():
    """Create the private curl_cffi venv once. Searches fetch pages in parallel, so the setup is
    serialised; a marker file records that the install finished."""
    py = venv_python()
    home = py.parent.parent
    ready = home / ".curl_cffi-ready"
    with _VENV_LOCK:
        if ready.exists() and py.exists():
            return py
        sys.stderr.write("setting up a curl_cffi venv for Pixabay (one-time)...\n")
        try:
            if not py.exists():
                home.parent.mkdir(parents=True, exist_ok=True)
                subprocess.run([sys.executable, "-m", "venv", str(home)], check=True,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            subprocess.run([str(py), "-m", "pip", "-q", "--disable-pip-version-check", "install", "curl_cffi"],
                           check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600)
        except (OSError, subprocess.SubprocessError) as e:
            err = getattr(e, "stderr", None) or b""
            tail = err.decode("utf-8", "replace").strip().splitlines()
            raise NetError("could not install curl_cffi for Pixabay (%s)" % (tail[-1] if tail else type(e).__name__))
        ready.write_text("ok\n")
        return py


def fetch_cffi(url, timeout=60):
    """Pixabay sits behind Cloudflare, which rejects plain urllib. curl_cffi is used when it can be
    imported; otherwise a private venv under the cache directory is created once and a small
    helper runs there, so library callers work as well as the CLI."""
    try:
        from curl_cffi import requests as cr
    except ImportError:
        cr = None
    if cr is not None:
        r = cr.get(url, impersonate="chrome", timeout=timeout, headers={"Referer": "https://pixabay.com/"})
        status, body = r.status_code, r.content
    else:
        py = _ensure_venv()
        p = subprocess.run([str(py), "-I", "-c", _HELPER, url, str(timeout)], stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, timeout=timeout + 30)
        if p.returncode != 0:
            tail = p.stderr.decode("utf-8", "replace").strip().splitlines()
            raise NetError(redact(tail[-1]) if tail else "curl_cffi helper failed")
        head, _, body = p.stdout.partition(b"\n")
        status = int(head or 0)
    if status != 200:
        raise urllib.error.HTTPError(url, status, "HTTP %d" % status, None, None)
    return body
