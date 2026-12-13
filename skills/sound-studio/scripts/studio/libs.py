"""Sample libraries and engines: what exists, and how to fetch only the instrument you need.

Standard library only (tier 0), Python 3.9+.

The free orchestral libraries are multi-gigabyte git repositories, but one instrument is a small
.sfz text file plus the 5-60 MB of samples it names. `fetch` downloads exactly that:

    python3 libs.py list
    python3 libs.py search vcsl cymbal
    python3 libs.py fetch vsco2ce Harp.sfz --dest ./audio-assets

    import libs
    libs.search("vcsl", "mark trees")            # -> ["Idiophones/Struck Idiophones/Mark Trees.sfz"]
    libs.fetch("vcsl", "Mark Trees.sfz", "audio-assets")

Files land in <dest>/<LibDir>/<path in repository>, so the .sfz keeps working unchanged and a
later fetch of another instrument from the same library shares the tree. Nothing is ever written
outside <dest>. Remote listings are cached under SOUND_STUDIO_CACHE (default ~/.cache/sound-studio).
"""
import argparse
import concurrent.futures
import fnmatch
import hashlib
import json
import os
import posixpath
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.github.com"
RAW = "https://raw.githubusercontent.com"
MEDIA = "https://media.githubusercontent.com/media"      # git-lfs objects
WEB = "https://github.com"
UA = "sound-studio-libs/1 (python-urllib)"

MAX_FILES = 200                   # per fetch() call, unless yes=True
MAX_BYTES = 500 * 1024 * 1024
TREE_TTL = 30 * 86400             # seconds a cached listing is trusted
RETRIES = 4
TIMEOUT = 60
LFS_MAGIC = b"version https://git-lfs.github.com/spec/v1"


def _gh(repo, tail=""):
    return "%s/%s%s" % (WEB, repo, tail)


# name -> dict(title, repo | url, license, homepage, approx_size, notes, ...)
# kind "sfz": fetchable (repo, ref = branch holding the .sfz files, dir = folder under dest).
# kind "engine": informational only; shows where to get the plugin the vst tier loads.
LIBRARIES = {
    "vsco2ce": dict(
        title="VSCO 2 Community Edition - chamber orchestra (strings, brass, woodwinds, harp, "
              "keys, percussion)",
        kind="sfz",
        repo="sgossner/VSCO-2-CE",
        ref="SFZ",
        dir="VSCO-2-CE",
        license="CC0-1.0",
        license_files=(("SFZ", "LICENSE"), ("SFZ", "README.md"), ("SFZ", "Readme.txt")),
        homepage="https://versilian-studios.com/vsco-community/",
        approx_size="3.2 GB whole (75 .sfz, 3168 .wav); one instrument is 5-40 MB",
        notes="The .sfz files are on the SFZ branch at the repository root; master holds samples "
              "only. Instruments use default_path with backslashes. Harp.sfz = 23 samples / 34 MB, "
              "Glockenspiel.sfz = 6 samples / 6 MB.",
    ),
    "vcsl": dict(
        title="VCSL - Versilian Community Sample Library (keyboards, world instruments, "
              "pitched and unpitched percussion)",
        kind="sfz",
        repo="sgossner/VCSL",
        ref="sfz",
        dir="VCSL",
        license="CC0-1.0",
        license_files=(("master", "LICENSE"), ("sfz", "README.md")),
        homepage="https://versilian-studios.com/vcsl/",
        approx_size="6.2 GB whole (183 .sfz, 4232 .wav); one instrument is 5-60 MB",
        notes="The .sfz files are on the sfz branch, grouped by Hornbostel-Sachs family "
              "(Idiophones/Struck Idiophones/...); the LICENSE file exists only on master. "
              "Unpitched instruments map articulations to keys - read the key map before "
              "writing notes. Substring patterns can over-match (harp also hits Harpsichord): "
              "use a glob such as '*/Glockenspiel.sfz' to pin one file.",
    ),
    "surge-xt": dict(
        title="Surge XT - open-source hybrid synthesizer (VST3 instrument + factory presets)",
        kind="engine",
        url="https://surge-synthesizer.github.io/downloads/",
        releases=_gh("surge-synthesizer/releases-xt", "/releases/tag/1.3.4"),
        version="1.3.4",
        license="GPL-3.0",
        homepage="https://surge-synthesizer.github.io/",
        approx_size="417 MB macOS installer -> VST3 58 MB + factory data 377 MB (3008 .fxp)",
        notes="The preset adapter targets 1.3.4. Needs 'Surge XT.vst3' and the factory data "
              "folder (patches_factory/, patches_3rdparty/, wavetables/ ...). macOS build is "
              "universal (arm64 + x86_64). The files can be taken out of the installer without "
              "installing: mount the .dmg, `pkgutil --expand-full` the .pkg, copy "
              "Surge_XT_VST3.pkg/Payload/Surge XT.vst3 and Surge_XT_Resources.pkg/Payload/. "
              "Point SOUND_SURGE_PLUGIN and SOUND_SURGE_DATA at them.",
    ),
    "sfizz": dict(
        title="sfizz - SFZ sample player (VST3 instrument)",
        kind="engine",
        url="https://sfz.tools/sfizz/downloads",
        releases=_gh("sfztools/sfizz-ui", "/releases/tag/1.2.3"),
        version="1.2.3",
        license="BSD-2-Clause (sfizz library); plugin bundle ships GPL-3.0 text (VSTGUI/VST3 SDK)",
        homepage="https://sfz.tools/sfizz/",
        approx_size="12 MB macOS installer -> sfizz.vst3 13 MB",
        notes="The state adapter targets 1.2.3. The plugin installers are published in the "
              "sfizz-ui repository; the macOS archive in the sfizz repository holds only the "
              "x86_64 library and sfizz_render, no plugin. sfizz.vst3 contains two plugins "
              "('sfizz', 'sfizz-multi'), so load it with plugin_name='sfizz'. macOS build is "
              "universal and unsigned (ad-hoc). Extract without installing with "
              "`pkgutil --expand-full`, then copy "
              "sfz-tools-sfizz-vst3-bundle.pkg/Payload/sfizz.vst3 and set SOUND_SFIZZ_PLUGIN.",
    ),
}


class LibsError(RuntimeError):
    pass


class TooLarge(LibsError):
    """Raised by fetch() when the download exceeds the per-call budget; .plan says what it is."""

    def __init__(self, message, plan):
        LibsError.__init__(self, message)
        self.plan = plan


class _Retry(Exception):
    pass


# ------------------------------------------------------------------ locations
def cache_dir():
    return os.path.expanduser(os.environ.get("SOUND_STUDIO_CACHE") or
                              os.path.join("~", ".cache", "sound-studio"))


def default_dest():
    return os.path.expanduser(os.environ.get("SOUND_SAMPLE_DIR") or
                              os.path.join(".", "audio-assets"))


def _human(n):
    n = float(n)
    for unit in ("B", "kB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return ("%d %s" % (n, unit)) if unit == "B" else ("%.1f %s" % (n, unit))
        n /= 1024.0


def _say(quiet, message):
    if not quiet:
        sys.stderr.write(message + "\n")
        sys.stderr.flush()


# ------------------------------------------------------------------ registry
def list_libraries():
    """Rows for printing: one dict per library, in registry order."""
    rows = []
    for name, info in LIBRARIES.items():
        source = info.get("url") or "%s@%s" % (info["repo"], info["ref"])
        rows.append(dict(name=name, kind=info["kind"], title=info["title"], license=info["license"],
                         approx_size=info["approx_size"], source=source,
                         homepage=info["homepage"], version=info.get("version", ""),
                         releases=info.get("releases", ""), notes=info["notes"],
                         fetchable=info["kind"] == "sfz"))
    return rows


def _sfz_lib(lib):
    info = LIBRARIES.get(lib)
    if info is None:
        raise LibsError("unknown library %r; known: %s" % (lib, ", ".join(LIBRARIES)))
    if info["kind"] != "sfz":
        raise LibsError("%s is an engine, not a sample library - nothing to search or fetch. "
                        "Download it from %s (version %s)" % (lib, info["url"], info["version"]))
    return info


# ------------------------------------------------------------------ http
def _open(url, api=False):
    request = urllib.request.Request(url, headers={"User-Agent": UA})
    if api:
        request.add_header("Accept", "application/vnd.github+json")
        token = os.environ.get("GITHUB_TOKEN")
        if token:   # unredirected: never forwarded to another host, never logged
            request.add_unredirected_header("Authorization", "Bearer " + token)
    return urllib.request.urlopen(request, timeout=TIMEOUT)


def _rate_limited(error):
    if error.code not in (403, 429):
        return None
    try:
        body = error.read(2000).decode("utf-8", "replace")
    except Exception:
        body = ""
    if error.headers.get("X-RateLimit-Remaining") != "0" and "rate limit" not in body.lower():
        return None
    reset = error.headers.get("X-RateLimit-Reset")
    when = ""
    if reset and reset.isdigit():
        when = " The limit resets at %s." % time.strftime("%H:%M:%S", time.localtime(int(reset)))
    have = "The GITHUB_TOKEN in use is rate limited too." if os.environ.get("GITHUB_TOKEN") else \
        "Set GITHUB_TOKEN in the environment (any token, no scopes needed) to raise it from 60 " \
        "to 5000 requests/hour."
    return "GitHub API rate limit reached.%s %s Listings already cached under %s keep working." \
        % (when, have, cache_dir())


def _with_retries(action, what):
    """Run action() with backoff on transient network trouble."""
    last = None
    for attempt in range(RETRIES):
        try:
            return action()
        except urllib.error.HTTPError as error:
            limited = _rate_limited(error)
            if limited:
                raise LibsError(limited)
            if error.code == 404:
                raise LibsError("not found (HTTP 404): %s" % what)
            if error.code < 500 and error.code != 408:
                raise LibsError("HTTP %d for %s" % (error.code, what))
            last = "HTTP %d" % error.code
        except _Retry as error:
            last = str(error)
        except (urllib.error.URLError, OSError, EOFError) as error:   # timeouts, resets, DNS
            last = "%s: %s" % (type(error).__name__, getattr(error, "reason", error))
        if attempt + 1 < RETRIES:
            time.sleep(1.5 ** attempt)
    raise LibsError("giving up on %s after %d attempts (%s)" % (what, RETRIES, last))


def _api_json(url, what):
    def action():
        with _open(url, api=True) as response:
            return json.loads(response.read().decode("utf-8"))
    return _with_retries(action, what)


def _quote(path):
    return urllib.parse.quote(path, safe="/")


def _raw_url(repo, ref, path):
    return "%s/%s/%s/%s" % (RAW, repo, _quote(ref), _quote(path))


def _media_url(repo, ref, path):
    return "%s/%s/%s/%s" % (MEDIA, repo, _quote(ref), _quote(path))


def _git_blob_sha1(data):
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def _read_bytes(url, what, size=None, sha=None):
    """Small file into memory, checked against the size and git blob id from the listing."""
    def action():
        with _open(url) as response:
            data = response.read()
        if size is not None and len(data) != size:
            raise _Retry("got %d bytes, expected %d" % (len(data), size))
        if sha and _git_blob_sha1(data) != sha:
            raise _Retry("checksum mismatch")
        return data
    return _with_retries(action, what)


def _download(url, part, what, size=None, sha=None, sha256=None):
    """Stream url into `part`; verify size and git blob id (or sha256). Returns (bytes, head)."""
    def action():
        blob = hashlib.sha1(b"blob %d\0" % size) if (sha and size is not None) else None
        full = hashlib.sha256() if sha256 else None
        count, head = 0, b""
        try:
            with _open(url) as response, open(part, "wb") as out:
                while True:
                    chunk = response.read(1 << 16)
                    if not chunk:
                        break
                    if count < 256:
                        head += chunk[:256 - count]
                    count += len(chunk)
                    if blob is not None:
                        blob.update(chunk)
                    if full is not None:
                        full.update(chunk)
                    out.write(chunk)
            if size is not None and count != size:
                raise _Retry("got %d bytes, expected %d" % (count, size))
            if blob is not None and blob.hexdigest() != sha:
                raise _Retry("checksum mismatch")
            if full is not None and full.hexdigest() != sha256:
                raise _Retry("sha256 mismatch")
        except BaseException:
            _unlink(part)
            raise
        return count, head
    return _with_retries(action, what)


def _unlink(path):
    try:
        os.remove(path)
    except OSError:
        pass


def _lfs_pointer(head):
    """(size, sha256) when `head` is a git-lfs pointer file, else None."""
    if not head.startswith(LFS_MAGIC):
        return None
    text = head.decode("ascii", "replace")
    oid = re.search(r"^oid sha256:([0-9a-f]{64})\s*$", text, re.M)
    size = re.search(r"^size (\d+)\s*$", text, re.M)
    if not oid or not size:
        return None
    return int(size.group(1)), oid.group(1)


# ------------------------------------------------------------------ remote listing
def _tree_path(lib):
    return os.path.join(cache_dir(), "libs", "tree-%s.json" % lib)


def _safe_parts(path):
    """Split a repository-relative path; None if it could point outside its root."""
    if not path or "\0" in path or "\\" in path or path.startswith("/") or \
            re.match(r"^[A-Za-z]:", path):
        return None
    parts = path.split("/")
    if any(p in ("", ".", "..") for p in parts):
        return None
    return parts


def _tree(lib, refresh=False, quiet=True):
    """{'files': {path: [size, blob_sha]}, 'sha', 'fetched', 'truncated'} for the library's ref."""
    info = _sfz_lib(lib)
    path = _tree_path(lib)
    cached = None
    try:
        with open(path, "r", encoding="utf-8") as handle:
            cached = json.load(handle)
        if cached.get("repo") != info["repo"] or cached.get("ref") != info["ref"]:
            cached = None
    except (OSError, ValueError):
        cached = None
    if cached and not refresh and time.time() - cached.get("fetched", 0) < TREE_TTL:
        return cached
    url = "%s/repos/%s/git/trees/%s?recursive=1" % (API, info["repo"], _quote(info["ref"]))
    _say(quiet, "listing %s@%s ..." % (info["repo"], info["ref"]))
    try:
        data = _api_json(url, "file listing of %s@%s" % (info["repo"], info["ref"]))
    except LibsError as error:
        if cached:      # stale listing beats no listing
            _say(False, "warning: %s\n         using the listing cached on %s" % (
                error, time.strftime("%Y-%m-%d", time.localtime(cached.get("fetched", 0)))))
            return cached
        raise
    files = {}
    for entry in data.get("tree", []):
        if entry.get("type") == "blob" and _safe_parts(entry.get("path", "")):
            files[entry["path"]] = [int(entry.get("size", 0)), entry.get("sha", "")]
    if not files:
        raise LibsError("empty file listing for %s@%s" % (info["repo"], info["ref"]))
    tree = dict(lib=lib, repo=info["repo"], ref=info["ref"], sha=data.get("sha", ""),
                fetched=int(time.time()), truncated=bool(data.get("truncated")), files=files)
    if tree["truncated"]:
        _say(False, "warning: GitHub truncated the listing of %s; some files are not visible"
             % info["repo"])
    os.makedirs(os.path.dirname(path), exist_ok=True)
    part = "%s.%d.part" % (path, os.getpid())
    with open(part, "w", encoding="utf-8") as handle:
        json.dump(tree, handle)
    os.replace(part, path)
    return tree


def _match(path, pattern):
    low, pat = path.lower(), pattern.lower()
    if any(c in pat for c in "*?["):
        return fnmatch.fnmatchcase(low, pat)
    return pat in low


def search(lib, pattern="", refresh=False):
    """.sfz paths in the library whose path contains `pattern` (case-insensitive).

    A pattern with * ? [ ] is matched as a glob against the whole path instead, where * also
    crosses '/': '*/Glockenspiel.sfz' selects that file and not 'Tubular Glockenspiel.sfz'.
    The remote listing is cached, so repeated searches make no network requests.
    """
    tree = _tree(lib, refresh)
    return sorted(p for p in tree["files"] if p.lower().endswith(".sfz") and _match(p, pattern))


# ------------------------------------------------------------------ sfz
_COMMENT = re.compile(r"/\*.*?\*/|//[^\r\n]*", re.S)
_TOKEN = re.compile(
    r'#include[ \t]+"([^"\r\n]+)"'
    r"|#define[ \t]+(\$\w+)[ \t]+(\S+)"
    r"|<(\w+)>"
    r"|\b(sample|default_path)=([^\r\n]*?)(?=[ \t]+\w+=|[ \t]*<\w+>|[ \t]*\r?$)",
    re.M)


def _decode(data):
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16", "replace")
    return data.decode("utf-8-sig", "replace")


def sfz_refs(text, state=None):
    """Walk SFZ text in order. Returns (samples, includes): sample paths with default_path
    applied and '/' separators, and the #include targets. `state` carries default_path and
    #define variables across included files."""
    state = state if state is not None else {"default_path": "", "vars": {}}
    samples, includes = [], []

    def expand(value):
        for name in sorted(state["vars"], key=len, reverse=True):
            value = value.replace(name, state["vars"][name])
        return value

    for token in _TOKEN.finditer(_COMMENT.sub("", text)):
        include, name, value, header, opcode, argument = token.groups()
        if include is not None:
            includes.append(expand(include).replace("\\", "/"))
        elif name is not None:
            state["vars"][name] = value
        elif header is not None:
            if header.lower() == "control":
                state["default_path"] = ""
        elif opcode == "default_path":
            state["default_path"] = expand(argument.strip())
        else:
            sample = expand(argument.strip())
            if sample and not sample.startswith("*"):          # *sine, *noise: built-in
                samples.append((state["default_path"] + sample).replace("\\", "/"))
    return samples, includes


def _resolve(base, reference, files, lower):
    """Repository path for `reference` seen from directory `base`: (path | None, exact)."""
    if reference.startswith("/") or re.match(r"^[A-Za-z]:", reference) or "\0" in reference:
        return None, False
    path = posixpath.normpath(posixpath.join(base, reference))
    if path.startswith("../") or path in ("..", ".") or path.startswith("/"):
        return None, False
    if path in files:
        return path, True
    return lower.get(path.lower()), False


# ------------------------------------------------------------------ planning and fetching
def _local(root, path):
    parts = _safe_parts(path)
    if parts is None:
        raise LibsError("refusing unsafe path from the library: %r" % path)
    target = os.path.join(root, *parts)
    real_root = os.path.realpath(root)
    real_parent = os.path.realpath(os.path.dirname(target))
    if os.path.commonpath([real_root, real_parent]) != real_root or os.path.islink(target):
        raise LibsError("refusing to write outside %s: %r" % (root, path))
    return target


def plan(lib, pattern, dest=None, refresh=False, quiet=True):
    """Work out what fetch() would download, reading only the small .sfz files.

    Returns dict(lib, root, sfz, files, pending, pending_bytes, total_bytes, per_sfz, missing,
    case_mismatches, docs). `files` maps repository path -> (size, sha, kind) with kind in
    sfz | include | sample; `pending` lists those not already present with the right size.
    """
    info = _sfz_lib(lib)
    tree = _tree(lib, refresh, quiet)
    files = tree["files"]
    lower = {}
    for path in files:
        lower.setdefault(path.lower(), path)
    matches = [p for p in sorted(files) if p.lower().endswith(".sfz") and _match(p, pattern)]
    if not matches:
        raise LibsError("no .sfz in %s matches %r (try: libs search %s \"\")" % (lib, pattern, lib))
    root = os.path.join(os.path.expanduser(dest or default_dest()), info["dir"])

    texts = {}

    def read(path):
        if path not in texts:
            size, sha = files[path]
            texts[path] = _read_bytes(_raw_url(info["repo"], info["ref"], path), path, size, sha)
        return texts[path]

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(read, matches))

    wanted, per_sfz, missing, mismatched = {}, {}, [], 0
    for sfz in matches:
        wanted[sfz] = "sfz"
        base = posixpath.dirname(sfz)
        own, state, queue, seen = set(), {"default_path": "", "vars": {}}, [sfz], {sfz}
        while queue:
            current = queue.pop(0)
            samples, includes = sfz_refs(_decode(read(current)), state)
            for reference in includes:
                path, exact = _resolve(base, reference, files, lower)
                if path is None:        # some editors resolve relative to the including file
                    path, exact = _resolve(posixpath.dirname(current), reference, files, lower)
                if path is None:
                    missing.append((sfz, "#include " + reference))
                elif path not in seen and len(seen) < 64:
                    seen.add(path)
                    wanted.setdefault(path, "include")
                    queue.append(path)
            for reference in samples:
                path, exact = _resolve(base, reference, files, lower)
                if path is None:
                    missing.append((sfz, reference))
                    continue
                mismatched += not exact
                own.add(path)
                wanted.setdefault(path, "sample")
        per_sfz[sfz] = (len(own), sum(files[p][0] for p in own))

    listing = {p: (files[p][0], files[p][1], kind) for p, kind in wanted.items()}
    pending = [p for p in listing
               if not (os.path.isfile(_local(root, p)) and
                       os.path.getsize(_local(root, p)) == listing[p][0])]
    return dict(lib=lib, root=root, sfz=matches, files=listing, pending=pending,
                pending_bytes=sum(listing[p][0] for p in pending),
                total_bytes=sum(v[0] for v in listing.values()),
                per_sfz=per_sfz, missing=missing, case_mismatches=mismatched,
                docs=list(info.get("license_files", ())), _texts=texts)


def describe(p):
    """Human-readable lines for a plan(): what would be fetched, and into where."""
    samples = sum(1 for v in p["files"].values() if v[2] == "sample")
    lines = ["%s -> %s" % (p["lib"], p["root"]),
             "%d .sfz, %d samples, %s in total; %d files / %s still to download" % (
                 len(p["sfz"]), samples, _human(p["total_bytes"]), len(p["pending"]),
                 _human(p["pending_bytes"]))]
    for sfz in p["sfz"]:
        count, size = p["per_sfz"][sfz]
        lines.append("  %-58s %4d samples %9s" % (sfz, count, _human(size)))
    for sfz, reference in p["missing"][:20]:
        lines.append("  missing in repository: %s (from %s)" % (reference, sfz))
    if len(p["missing"]) > 20:
        lines.append("  ... and %d more missing references" % (len(p["missing"]) - 20))
    return lines


def _fetch_one(info, ref, path, size, sha, target):
    """Bring one file to `target`. Returns ('skipped' | 'downloaded', bytes)."""
    if os.path.isfile(target) and (os.path.getsize(target) == size if size is not None
                                   else os.path.getsize(target) > 0):
        return "skipped", 0
    os.makedirs(os.path.dirname(target), exist_ok=True)
    part = target + ".part"
    count, head = _download(_raw_url(info["repo"], ref, path), part, path, size, sha)
    pointer = _lfs_pointer(head) if count < 1024 else None
    if pointer:                                   # the repository stores this file in git-lfs
        real_size, oid = pointer
        if os.path.isfile(target) and os.path.getsize(target) == real_size:
            _unlink(part)
            return "skipped", 0
        count, head = _download(_media_url(info["repo"], ref, path), part, path, real_size,
                                None, oid)
    os.replace(part, target)
    return "downloaded", count


def fetch(lib, pattern, dest=None, yes=False, dry_run=False, refresh=False, quiet=False,
          workers=4):
    """Download the matching .sfz files and only the samples they reference.

    Files go to <dest>/<LibDir>/<path in repository>; dest defaults to SOUND_SAMPLE_DIR or
    ./audio-assets. Files already present with the right size are skipped, downloads are
    written to .part and renamed, and every file is checked against its git blob id.
    Raises TooLarge (with .plan) when more than MAX_FILES files or MAX_BYTES bytes are still
    to download and `yes` is false.

    Returns {"sfz": [local paths], "samples": n referenced and present, "bytes": downloaded
    bytes, "skipped": n already present, "downloaded": n, "total_bytes": n, "missing": [...],
    "license": spdx id, "license_files": [local paths], "dest": library root, "lib": name,
    "case_mismatches": n, "dry_run": bool}.
    """
    info = _sfz_lib(lib)
    p = plan(lib, pattern, dest, refresh, quiet)
    root, listing = p["root"], p["files"]
    result = dict(lib=lib, dest=root, sfz=[_local(root, s) for s in p["sfz"]],
                  samples=sum(1 for v in listing.values() if v[2] == "sample"),
                  bytes=0, skipped=len(listing) - len(p["pending"]), downloaded=0,
                  total_bytes=p["total_bytes"], missing=["%s: %s" % m for m in p["missing"]],
                  license=info["license"], license_files=[],
                  case_mismatches=p["case_mismatches"], dry_run=bool(dry_run))
    if dry_run:
        return result
    if not yes and (len(p["pending"]) > MAX_FILES or p["pending_bytes"] > MAX_BYTES):
        raise TooLarge("%d files / %s to download exceeds the per-call budget of %d files / %s. "
                       "Narrow the pattern, or confirm with yes=True (--yes)."
                       % (len(p["pending"]), _human(p["pending_bytes"]), MAX_FILES,
                          _human(MAX_BYTES)), p)

    os.makedirs(root, exist_ok=True)
    for path, data in p["_texts"].items():           # .sfz and includes: already in memory
        target = _local(root, path)
        if path in p["pending"]:
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target + ".part", "wb") as handle:
                handle.write(data)
            os.replace(target + ".part", target)
            result["downloaded"] += 1
            result["bytes"] += len(data)

    jobs = [(path, listing[path][0], listing[path][1], _local(root, path))
            for path in p["pending"] if path not in p["_texts"]]
    done = [0]

    def work(job):
        path, size, sha, target = job
        return path, _fetch_one(info, info["ref"], path, size, sha, target)

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, int(workers))) as pool:
        futures = [pool.submit(work, job) for job in jobs]
        try:
            for future in concurrent.futures.as_completed(futures):
                path, (status, count) = future.result()
                done[0] += 1
                if status == "downloaded":
                    result["downloaded"] += 1
                    result["bytes"] += count
                else:
                    result["skipped"] += 1
                _say(quiet, "  [%d/%d] %s  %s" % (done[0], len(jobs), _human(count), path))
        except BaseException:
            for future in futures:
                future.cancel()
            raise

    for ref, path in p["docs"]:                      # licence and readme, next to the samples
        target = _local(root, path)
        size, sha = (p_size_sha(lib, path) if ref == info["ref"] else (None, None))
        try:
            status, count = _fetch_one(info, ref, path, size, sha, target)
        except LibsError as error:
            _say(quiet, "  note: could not fetch %s (%s)" % (path, error))
            continue
        result["license_files"].append(target)
        if status == "downloaded":
            result["bytes"] += count
    return result


def p_size_sha(lib, path):
    entry = _tree(lib)["files"].get(path)
    return (entry[0], entry[1]) if entry else (None, None)


# ------------------------------------------------------------------ cli
def _guard(function):
    def run(args):
        try:
            return function(args)
        except TooLarge as error:
            for line in describe(error.plan):
                print(line)
            sys.stderr.write("refused: %s\n" % error)
            return 2
        except LibsError as error:
            sys.stderr.write("error: %s\n" % error)
            return 1
        except KeyboardInterrupt:
            sys.stderr.write("interrupted; finished files are kept and will be skipped next time\n")
            return 130
    return run


def _cmd_list(args):
    rows = list_libraries()
    if args.json:
        print(json.dumps(rows, indent=2))
        return 0
    for row in rows:
        version = (" " + row["version"]) if row["version"] else ""
        print("%-9s %-7s %s" % (row["name"], row["kind"] + version, row["title"]))
        print("%-9s license %s; %s" % ("", row["license"], row["approx_size"]))
        print("%-9s %s  %s" % ("", "fetch from" if row["fetchable"] else "download:", row["source"]))
        if row["releases"]:
            print("%-9s release:   %s" % ("", row["releases"]))
        print("%-9s %s" % ("", row["notes"]))
    return 0


def _cmd_search(args):
    paths = search(args.lib, args.pattern, refresh=args.refresh)
    if args.json:
        print(json.dumps(paths, indent=2))
        return 0
    sizes = _tree(args.lib)["files"]
    for path in paths:
        print(path)
    print("%d .sfz in %s match %r%s" % (
        len(paths), args.lib, args.pattern,
        "" if paths else " (listing has %d .sfz)" % sum(1 for p in sizes if p.lower().endswith(".sfz"))))
    return 0 if paths else 1


def _cmd_fetch(args):
    dest = args.dest or default_dest()
    if args.dry_run:
        for line in describe(plan(args.lib, args.pattern, dest, args.refresh, quiet=args.json)):
            print(line)
        return 0
    result = fetch(args.lib, args.pattern, dest, yes=args.yes, refresh=args.refresh,
                   quiet=args.json)
    if args.json:
        print(json.dumps(result, indent=2))
        return 0
    print("%s: %d .sfz, %d samples in %s" % (args.lib, len(result["sfz"]), result["samples"],
                                             result["dest"]))
    print("downloaded %d files (%s), skipped %d already present" % (
        result["downloaded"], _human(result["bytes"]), result["skipped"]))
    for path in result["sfz"]:
        print("  " + path)
    for line in result["missing"]:
        print("  missing in repository: " + line)
    if result["case_mismatches"]:
        print("  note: %d sample references differ from the file names only by case"
              % result["case_mismatches"])
    print("license %s%s" % (result["license"],
                           (": " + ", ".join(result["license_files"])) if result["license_files"] else ""))
    return 0


def add_cli(sub):
    """Register `libs list | search <lib> <pattern> | fetch <lib> <pattern> [--dest DIR]`."""
    parser = sub.add_parser("libs", help="list, search and fetch free sample libraries",
                            description="Find instruments in the free SFZ libraries and download "
                                        "only the samples one instrument needs.")
    parser.set_defaults(fn=lambda args: (parser.print_help(), 2)[1])
    commands = parser.add_subparsers(dest="libs_command", metavar="{list,search,fetch}")

    one = commands.add_parser("list", help="libraries and engines, with licences and sources")
    one.add_argument("--json", action="store_true")
    one.set_defaults(fn=_guard(_cmd_list))

    names = sorted(n for n, info in LIBRARIES.items() if info["kind"] == "sfz")
    one = commands.add_parser("search", help="find .sfz instruments in a library")
    one.add_argument("lib", help="one of: " + ", ".join(names))
    one.add_argument("pattern", nargs="?", default="",
                     help="case-insensitive substring of the path, or a glob (* ? [])")
    one.add_argument("--refresh", action="store_true", help="re-read the remote file listing")
    one.add_argument("--json", action="store_true")
    one.set_defaults(fn=_guard(_cmd_search))

    one = commands.add_parser("fetch", help="download matching .sfz and the samples they use")
    one.add_argument("lib", help="one of: " + ", ".join(names))
    one.add_argument("pattern", help="case-insensitive substring of the path, or a glob (* ? [])")
    one.add_argument("--dest", metavar="DIR",
                     help="sample folder (default: $SOUND_SAMPLE_DIR, else ./audio-assets)")
    one.add_argument("--yes", action="store_true",
                     help="allow more than %d files or %s in one call" % (MAX_FILES, _human(MAX_BYTES)))
    one.add_argument("--dry-run", action="store_true", help="print what would be fetched")
    one.add_argument("--refresh", action="store_true", help="re-read the remote file listing")
    one.add_argument("--json", action="store_true")
    one.set_defaults(fn=_guard(_cmd_fetch))


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] != ["libs"]:                    # `libs.py list` == `<cli> libs list`
        argv = ["libs"] + argv
    parser = argparse.ArgumentParser(prog="libs.py", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    add_cli(parser.add_subparsers(dest="command"))
    args = parser.parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
