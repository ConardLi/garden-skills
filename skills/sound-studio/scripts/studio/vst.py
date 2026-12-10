"""Surge XT presets and sfizz through Pedalboard (tier 2).

The plugin-state adapter targets Surge XT 1.3.4, sfizz 1.2.3 and Pedalboard 0.9.x: it selects a
preset / an SFZ file by rewriting the VST3 component state, without ever opening an editor.
Other versions must be verified with `probe` first; an unsupported state raises, it is never
ignored. Paths come from SOUND_SURGE_PLUGIN, SOUND_SURGE_DATA, SOUND_SFIZZ_PLUGIN and
SOUND_SAMPLE_DIR, with the usual install locations as fallback (see references/setup.md).
"""
import os
import struct
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

LEAD = 0.5          # Surge drops notes at t=0 while the preset state loads
_JUCE_ALPHABET = ".ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+"
SKILL_ROOT = Path(__file__).resolve().parents[2]


def _candidates():
    home = Path.home()
    if sys.platform == "darwin":
        plugins = [home / "Library/Audio/Plug-Ins/VST3", Path("/Library/Audio/Plug-Ins/VST3")]
        data = [Path("/Library/Application Support/Surge XT"), home / "Library/Application Support/Surge XT"]
    elif sys.platform == "win32":
        plugins = [Path(os.environ.get("COMMONPROGRAMFILES", "C:/Program Files/Common Files")) / "VST3"]
        data = [Path(os.environ.get("PROGRAMDATA", "C:/ProgramData")) / "Surge XT"]
    else:
        plugins = [home / ".vst3", Path("/usr/lib/vst3"), Path("/usr/local/lib/vst3")]
        data = [Path("/usr/share/surge-xt"), Path("/usr/local/share/surge-xt")]
    return plugins, data


def _first(paths):
    return next((p for p in paths if p.exists()), paths[0])


def paths():
    """Resolved locations, read from the environment each time (so tests and shells can change them)."""
    plugins, data = _candidates()

    def conf(name, default):
        return Path(os.environ.get(name) or str(default)).expanduser().resolve()
    return {
        "SOUND_SURGE_PLUGIN": conf("SOUND_SURGE_PLUGIN", _first([p / "Surge XT.vst3" for p in plugins])),
        "SOUND_SURGE_DATA": conf("SOUND_SURGE_DATA", _first(data)),
        "SOUND_SFIZZ_PLUGIN": conf("SOUND_SFIZZ_PLUGIN", _first([p / "sfizz.vst3" for p in plugins])),
        "SOUND_SAMPLE_DIR": conf("SOUND_SAMPLE_DIR", Path.cwd() / "audio-assets"),
    }


def have_pedalboard():
    try:
        import pedalboard  # noqa: F401
        return True
    except Exception:
        return False


def status():
    """[(name, path, ready)] without loading any native plugin."""
    p = paths()
    return [
        ("SOUND_SURGE_PLUGIN", p["SOUND_SURGE_PLUGIN"], p["SOUND_SURGE_PLUGIN"].exists()),
        ("SOUND_SFIZZ_PLUGIN", p["SOUND_SFIZZ_PLUGIN"], p["SOUND_SFIZZ_PLUGIN"].exists()),
        ("SOUND_SURGE_DATA", p["SOUND_SURGE_DATA"], next(p["SOUND_SURGE_DATA"].rglob("*.fxp"), None) is not None
         if p["SOUND_SURGE_DATA"].is_dir() else False),
        ("SOUND_SAMPLE_DIR", p["SOUND_SAMPLE_DIR"], next(p["SOUND_SAMPLE_DIR"].rglob("*.sfz"), None) is not None
         if p["SOUND_SAMPLE_DIR"].is_dir() else False),
    ]


def find_sounds(query="", kind="all"):
    """Installed preset / instrument paths; kind is all, surge or sfz."""
    if kind not in ("all", "surge", "sfz"):
        raise ValueError("kind must be all, surge, or sfz")
    p = paths()
    found = []
    if kind in ("all", "surge") and p["SOUND_SURGE_DATA"].is_dir():
        found.extend(p["SOUND_SURGE_DATA"].rglob("*.fxp"))
    if kind in ("all", "sfz") and p["SOUND_SAMPLE_DIR"].is_dir():
        found.extend(p["SOUND_SAMPLE_DIR"].rglob("*.sfz"))
    q = query.casefold()
    return sorted(x for x in found if q in str(x).casefold())


def resolve_sound(value, kind):
    path = Path(str(value)).expanduser()
    if path.is_file():
        return path.resolve()
    matches = find_sounds(str(value), kind)
    exact = [m for m in matches if str(m).casefold().endswith(str(value).casefold())]
    if len(exact) == 1:
        return exact[0]
    if len(matches) != 1:
        preview = "\n".join(str(m) for m in matches[:12])
        raise ValueError("Expected one sound, found %d for %r. Use `find` and pass a full path.\n%s"
                         % (len(matches), value, preview))
    return matches[0]


def _plugin_path(name):
    path = paths()[name]
    if not path.exists():
        raise FileNotFoundError("Plugin not found: %s. Install its VST3 download and set %s; "
                                "see references/setup.md." % (path, name))
    return str(path)


def _load_plugin(*args, **kwargs):
    try:
        from pedalboard import load_plugin
    except Exception as e:
        raise RuntimeError("Surge presets and sfizz need the `pedalboard` package (tier 2): "
                           "pip install -r requirements.txt (%s)" % e)
    return load_plugin(*args, **kwargs)


def _decode_juce(value):
    length, encoded = value.split(".", 1)
    result = bytearray(int(length))
    for i, char in enumerate(encoded):
        bits = _JUCE_ALPHABET.index(char)
        index, shift = divmod(i * 6, 8)
        if index < len(result):
            result[index] |= (bits << shift) & 255
        if shift > 2 and index + 1 < len(result):
            result[index + 1] |= bits >> (8 - shift)
    return bytes(result)


def _encode_juce(data):
    chars = []
    for offset in range(0, len(data) * 8, 6):
        index, shift = divmod(offset, 8)
        value = data[index] >> shift
        if index + 1 < len(data):
            value |= data[index + 1] << (8 - shift)
        chars.append(_JUCE_ALPHABET[value & 63])
    return "%d." % len(data) + "".join(chars)


def _read_component(plugin):
    state = plugin.raw_state
    if state[:4] != b"VC2!":
        raise RuntimeError("Unexpected Pedalboard state format")
    root = ET.fromstring(state[8:].rstrip(b"\0"))
    node = root.find("IComponent")
    if node is None or node.text is None:
        raise RuntimeError("VST3 component state is missing")
    return root, _decode_juce(node.text)


def _write_component(plugin, root, component):
    root.find("IComponent").text = _encode_juce(component)
    xml = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    plugin.raw_state = b"VC2!" + struct.pack("<I", len(xml)) + xml + b"\0"


def surge(preset=None):
    """Load Surge XT; optionally select a full .fxp path or a unique search."""
    plugin = _load_plugin(_plugin_path("SOUND_SURGE_PLUGIN"), initialization_timeout=0)
    if preset is not None:
        path = resolve_sound(preset, "surge")
        data = path.read_bytes()
        if data[:4] != b"CcnK" or data[8:12] != b"FPCh" or data[60:64] != b"sub3":
            raise ValueError("Unsupported Surge preset format: %s" % path)
        size = struct.unpack_from(">I", data, 56)[0]
        if size != len(data) - 60:
            raise ValueError("Incomplete Surge preset: %s" % path)
        root, _ = _read_component(plugin)
        _write_component(plugin, root, data[60:])
    return plugin


def sfizz(instrument):
    """Load an SFZ file in sfizz without opening its editor."""
    path = resolve_sound(instrument, "sfz")
    plugin = _load_plugin(_plugin_path("SOUND_SFIZZ_PLUGIN"), plugin_name="sfizz", initialization_timeout=0)
    root, component = _read_component(plugin)
    version, = struct.unpack_from("<Q", component)
    if version != 5:
        raise RuntimeError("Unsupported sfizz state version: %d" % version)
    old_size, = struct.unpack_from("<I", component, 8)
    encoded = str(path).encode("utf-8") + b"\0"
    component = component[:8] + struct.pack("<I", len(encoded)) + encoded + component[12 + old_size:]
    # Use the bundled 12-tone equal-temperament scale when no tuning is selected.
    scala_offset = 12 + len(encoded) + 16
    scala_size, = struct.unpack_from("<I", component, scala_offset)
    scala = SKILL_ROOT / "assets" / "EqualTemperament.scl"
    if scala_size <= 1 and scala.is_file():
        encoded_scala = str(scala).encode("utf-8") + b"\0"
        component = (component[:scala_offset] + struct.pack("<I", len(encoded_scala))
                     + encoded_scala + component[scala_offset + 4 + scala_size:])
    _write_component(plugin, root, component)
    return plugin


def _events(notes):
    try:
        from mido import Message
        ev = []
        for pitch, start, length, velocity in notes:
            ev.append(Message("note_on", note=int(pitch), velocity=int(velocity), time=float(start)))
            ev.append(Message("note_off", note=int(pitch), velocity=0, time=float(start + length)))
        ev.sort(key=lambda m: (m.time, m.type == "note_on"))
        return ev
    except ImportError:                                   # raw MIDI bytes work without mido
        ev = []
        for pitch, start, length, velocity in notes:
            ev.append((bytes([0x90, int(pitch), int(velocity)]), float(start)))
            ev.append((bytes([0x80, int(pitch), 0]), float(start + length)))
        ev.sort(key=lambda m: (m[1], m[0][0] == 0x90))
        return ev


def render_notes(plugin, notes, output=None, sample_rate=48000, tail=2.0):
    """Render (pitch, start_s, duration_s, velocity) notes -> (channels, samples) float32.

    Unlike the old backend this neither writes a file (unless `output` is given) nor attenuates
    when the peak passes 0.95: levels are whatever the plugin produced."""
    import numpy as np
    notes = list(notes)
    if tail < 0 or sample_rate <= 0:
        raise ValueError("tail must be nonnegative and sample_rate positive")
    if not notes:
        raise ValueError("At least one note is required")
    for pitch, start, length, velocity in notes:
        if not (0 <= pitch <= 127 and 1 <= velocity <= 127 and start >= 0 and length > 0):
            raise ValueError("Invalid note; use MIDI pitch 0..127 and velocity 1..127")
    end = max(s + l for _, s, l, _ in notes)
    # sfizz 1.2.3 needs blocks <= 1024; 512 also works reliably with Surge XT.
    audio = plugin(_events(notes), duration=end + tail, sample_rate=sample_rate, num_channels=2, buffer_size=512)
    if not np.isfinite(audio).all():
        raise RuntimeError("Plugin produced non-finite audio")
    if float(np.max(np.abs(audio))) < 1e-7:
        raise RuntimeError("Silent render: check instrument path and note range")
    if output is not None:
        from . import wav
        wav.write(output, audio, sample_rate)
    return audio


class Quiet(object):
    """Silence the plugins' C++ chatter ([sfizz] new synth ...) at the file-descriptor level."""

    def __enter__(self):
        sys.stdout.flush()
        sys.stderr.flush()
        self.saved = [os.dup(1), os.dup(2)]
        self.null = os.open(os.devnull, os.O_WRONLY)
        os.dup2(self.null, 1)
        os.dup2(self.null, 2)

    def __exit__(self, *exc):
        os.dup2(self.saved[0], 1)
        os.dup2(self.saved[1], 2)
        for fd in self.saved + [self.null]:
            os.close(fd)
        return False


class PluginInstrument(object):
    """A loaded Surge preset or sfizz instrument with the same .render() as the built-ins."""

    def __init__(self, plugin, spec, engine):
        self.plugin, self.spec, self.engine = plugin, spec, engine

    def render(self, notes, tail=2.0, sr=48000):
        shifted = [(p, t + LEAD, d, v) for p, t, d, v in notes]
        with Quiet():
            audio = render_notes(self.plugin, shifted, None, sr, tail)
        return audio[:, int(LEAD * sr):]
