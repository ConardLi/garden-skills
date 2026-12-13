"""The documents must describe the Skill that is actually here.

Counts, command names, flags, recipe and preset names, links, and the shape of evals.json
are all read from the code and compared with the text.
"""
import argparse
import glob
import io
import json
import os
import re
import shlex
import subprocess
import sys
import unittest

from _util import HAVE_NUMPY, SCRIPTS, SKILL, need_numpy

import sound
from studio import deliver

DOCS = [os.path.join(SKILL, "SKILL.md"), os.path.join(SKILL, "README.md"), os.path.join(SKILL, "README.zh-CN.md")] \
    + sorted(glob.glob(os.path.join(SKILL, "references", "*.md")))
TEXT_EXT = (".md", ".py", ".json", ".html", ".txt", ".scl")


def read(path):
    with io.open(path, encoding="utf-8") as fh:
        return fh.read()


def shipped_files():
    for root, dirs, files in os.walk(SKILL):
        dirs[:] = [d for d in dirs if d != "__pycache__"]
        for f in files:
            if not f.endswith(".pyc"):
                yield os.path.join(root, f)


def subparsers(parser):
    for action in parser._actions:
        if isinstance(action, argparse._SubParsersAction):
            return action.choices
    return {}


def options(parser):
    """Every --flag a (sub)command accepts, including those of nested sub-commands."""
    found = set()
    for action in parser._actions:
        found.update(o for o in action.option_strings if o.startswith("--"))
    for child in subparsers(parser).values():
        found |= options(child)
    return found


def documented_commands(text):
    """(command, [--flags]) for every `$S <command> ...` line inside a code block."""
    rows = []
    for block in re.findall(r"```(?:bash|sh|shell)?\n(.*?)```", text, re.S):
        block = block.replace("\\\n", " ")
        for line in block.splitlines():
            m = re.search(r"(?:\$S|sound\.py)\"?\s+([a-z][a-z0-9-]*)(.*)$", line)
            if not m:
                continue
            rest = re.split(r"\s+#\s", m.group(2))[0]
            rest = re.split(r"\s[|;&>]", rest)[0]
            try:
                words = shlex.split(rest)
            except ValueError:
                words = rest.split()
            flags = [w.split("=")[0] for w in words if re.match(r"--[a-z]", w)]
            rows.append((m.group(1), flags, line.strip()))
    return rows


class Identity(unittest.TestCase):
    def test_manifest_names_this_folder(self):
        m = json.loads(read(os.path.join(SKILL, "manifest.json")))
        self.assertEqual(m["name"], os.path.basename(SKILL))
        self.assertRegex(m["version"], r"^\d+\.\d+\.\d+$")
        for key in ("category", "description", "homepage", "compat"):
            self.assertTrue(m.get(key), key)
        self.assertTrue(m["homepage"].endswith("/skills/" + m["name"]))
        self.assertEqual(m["version"], sound.__version__)

    def test_skill_front_matter(self):
        text = read(os.path.join(SKILL, "SKILL.md"))
        m = re.match(r"---\nname: (.+)\ndescription: (.+)\n---\n", text)
        self.assertIsNotNone(m, "SKILL.md must open with name and description")
        self.assertEqual(m.group(1).strip(), os.path.basename(SKILL))
        description = m.group(2)
        self.assertLessEqual(len(description), 1024)
        self.assertIsNone(re.search(r"<[^>]*>", description), "no XML tags in the description")
        self.assertIn("时使用", description, "the description must say when to use the skill")
        self.assertIn("不用于", description, "the description must say what the skill is not for")
        self.assertLess(len(text.splitlines()), 500, "keep SKILL.md short; detail lives in references/")

    def test_both_readmes_have_the_same_shape(self):
        en = read(os.path.join(SKILL, "README.md"))
        zh = read(os.path.join(SKILL, "README.zh-CN.md"))
        heads = lambda t: [len(h) for h in re.findall(r"^(#+) ", t, re.M)]
        self.assertEqual(heads(en), heads(zh))
        self.assertEqual(en.count("```"), zh.count("```"))

    def test_nothing_shipped_names_this_machine_or_a_key(self):
        for path in shipped_files():
            if not path.endswith(TEXT_EXT):
                continue
            text = read(path)
            for bad in ("/Users/", "bytedance", "/home/runner"):
                if os.path.basename(path) == "test_docs.py":
                    continue
                self.assertNotIn(bad, text, path)
            self.assertIsNone(re.search(r"FREESOUND_API_KEY\s*=\s*[\"']?[A-Za-z0-9]{20,}", text), path)


class Links(unittest.TestCase):
    def test_relative_links_resolve(self):
        for doc in DOCS:
            for target in re.findall(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", read(doc)):
                if re.match(r"[a-z]+:", target) or target.startswith("../../"):
                    continue                              # web links; repository-level files (cover image)
                self.assertTrue(os.path.exists(os.path.join(os.path.dirname(doc), target)), "%s -> %s" % (doc, target))

    def test_every_reference_is_reachable_from_skill_md(self):
        text = read(os.path.join(SKILL, "SKILL.md"))
        for ref in glob.glob(os.path.join(SKILL, "references", "*.md")):
            self.assertIn("references/" + os.path.basename(ref), text)

    def test_files_named_in_the_docs_exist(self):
        for doc in DOCS:
            for rel in re.findall(r"\b((?:assets|scripts|references|evals)/[A-Za-z0-9_./-]+\.[a-z]+)\b", read(doc)):
                if "*" in rel or "<" in rel:
                    continue
                self.assertTrue(os.path.exists(os.path.join(SKILL, rel)), "%s names %s" % (os.path.basename(doc), rel))


class Commands(unittest.TestCase):
    def setUp(self):
        self.parsers = subparsers(sound.build())

    def test_every_command_is_documented(self):
        text = "\n".join(read(d) for d in DOCS)
        for name in self.parsers:
            self.assertRegex(text, r"(\$S|sound\.py)\"? +%s\b" % re.escape(name), "command %r is not shown in any document" % name)

    def test_documented_commands_and_flags_exist(self):
        seen = 0
        for doc in DOCS:
            for name, flags, line in documented_commands(read(doc)):
                self.assertIn(name, self.parsers, "%s: %s" % (os.path.basename(doc), line))
                known = options(self.parsers[name])
                for flag in flags:
                    self.assertIn(flag, known, "%s: %s" % (os.path.basename(doc), line))
                seen += 1
        self.assertGreater(seen, 30)

    def test_command_count_in_the_readmes(self):
        for name in ("README.md", "README.zh-CN.md"):
            for n in re.findall(r"(\d+) (?:commands|个命令)", read(os.path.join(SKILL, name))):
                self.assertEqual(int(n), len(self.parsers), name)


class Presets(unittest.TestCase):
    def test_every_preset_is_documented(self):
        text = read(os.path.join(SKILL, "references", "delivery.md"))
        for name in deliver.presets()["presets"]:
            self.assertIn("`%s`" % name, text, name)
        self.assertEqual(deliver.target()["preset"], "program")

    def test_presets_named_in_skill_md_exist(self):
        targets = deliver.presets()["presets"]
        text = read(os.path.join(SKILL, "SKILL.md"))
        for name in re.findall(r"--preset ([a-z0-9-]+)", text):
            self.assertIn(name, targets)


@need_numpy
class Synthesis(unittest.TestCase):
    def setUp(self):
        import sound_kit
        from studio import synth
        self.sk = sound_kit
        self.recipes = sorted(synth.RECIPES)
        self.builtin = sorted(synth.builtin_names())

    def test_counts_in_the_documents(self):
        recipes = len(self.recipes)
        instruments = len(self.builtin)
        for doc in DOCS + [os.path.join(SKILL, "manifest.json")]:
            text = read(doc)
            for n in re.findall(r"(\d+) (?:个内置配方|个配方|built-in recipes|recipes\b)", text):
                self.assertEqual(int(n), recipes, doc)
            for n in re.findall(r"(\d+) (?:件内置乐器|件乐器|built-in instruments)", text):
                self.assertEqual(int(n), instruments, doc)

    def test_every_recipe_and_instrument_is_documented(self):
        recipes = read(os.path.join(SKILL, "references", "recipes.md"))
        for name in self.recipes:
            self.assertIn("`%s`" % name, recipes, name)
        synthesis = read(os.path.join(SKILL, "references", "synthesis.md"))
        for name in self.builtin:
            self.assertRegex(synthesis, r"`(builtin/)?%s`" % re.escape(name), name)


class Tiers(unittest.TestCase):
    def run_without_numpy(self, *args):
        code = ("import sys; sys.modules['numpy'] = None; sys.path.insert(0, %r); import sound; "
                "sys.exit(sound.main(%r))" % (SCRIPTS, list(args)))
        p = subprocess.run([sys.executable, "-c", code], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        return p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace")

    def test_tier_0_commands_work_without_numpy(self):
        code, out, err = self.run_without_numpy("presets")
        self.assertEqual(code, 0, err)
        self.assertIn("podcast", out)
        code, out, err = self.run_without_numpy("doctor", "--json")
        self.assertIn(code, (0, 1), err)
        report = json.loads(out)
        self.assertEqual(report["tier"], 0)
        numpy_row = [c for c in report["checks"] if c["name"] == "numpy"][0]
        self.assertFalse(numpy_row["ok"])
        self.assertIn("pip install", numpy_row["hint"])

    def test_synthesis_without_numpy_says_what_to_install(self):
        code, out, err = self.run_without_numpy("recipes")
        self.assertEqual(code, 2)
        self.assertIn("numpy", err)
        self.assertNotIn("Traceback", err)

    def test_requirements_file_matches_the_tiers(self):
        text = read(os.path.join(SKILL, "requirements.txt"))
        self.assertIn("numpy", text)
        self.assertIn("pedalboard", text)


class Evals(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(read(os.path.join(SKILL, "evals", "evals.json")))
        self.evals = self.data["evals"]

    def test_header(self):
        self.assertEqual(self.data["skill_name"], os.path.basename(SKILL))
        self.assertEqual(self.data["version"], sound.__version__)

    def test_each_eval_is_complete(self):
        self.assertEqual([e["id"] for e in self.evals], list(range(1, len(self.evals) + 1)))
        self.assertEqual(len(set(e["name"] for e in self.evals)), len(self.evals))
        for e in self.evals:
            for key in ("name", "category", "difficulty", "lang", "prompt", "expected_output", "assertions", "checks", "files"):
                self.assertIn(key, e, e.get("name"))
            self.assertIn(e["lang"], ("zh", "en"))
            self.assertIn(e["difficulty"], ("easy", "medium", "hard"))
            self.assertGreaterEqual(len(e["assertions"]), 3, e["name"])

    def test_every_assertion_has_a_check(self):
        for e in self.evals:
            covered = set(c["a"] for c in e["checks"])
            self.assertEqual(covered, set(range(len(e["assertions"]))), e["name"])
            for c in e["checks"]:
                self.assertIn("type", c)

    def test_check_types_are_the_documented_ones(self):
        text = read(os.path.join(SKILL, "evals", "README.md"))
        documented = set(re.findall(r"^\| `([a-z_]+)` ", text, re.M))
        used = set(c["type"] for e in self.evals for c in e["checks"])
        self.assertEqual(used - documented, set())

    def test_patterns_compile(self):
        def walk(node):
            if isinstance(node, dict):
                for key, value in node.items():
                    if key in ("any", "all", "none") and isinstance(value, list):
                        for pattern in value:
                            if isinstance(pattern, str):
                                re.compile(pattern)
                    walk(value)
            elif isinstance(node, list):
                for item in node:
                    walk(item)
        walk(self.evals)

    def test_input_files_exist_and_are_all_used(self):
        used = set()
        for e in self.evals:
            for rel in e["files"]:
                self.assertTrue(os.path.isfile(os.path.join(SKILL, rel)), rel)
                self.assertIn(rel, e["prompt"], "%s: the prompt should name %s" % (e["name"], rel))
                used.add(os.path.normpath(os.path.join(SKILL, rel)))
        on_disk = set(os.path.normpath(p) for p in glob.glob(os.path.join(SKILL, "evals", "files", "*", "*"))
                      if os.path.isfile(p))
        self.assertEqual(on_disk - used, set())

    def test_counts_in_the_readmes(self):
        for name in ("README.md", "README.zh-CN.md"):
            for n in re.findall(r"(\d+) (?:tasks|道)", read(os.path.join(SKILL, name))):
                self.assertEqual(int(n), len(self.evals), name)

    def test_presets_named_in_checks_exist(self):
        targets = deliver.presets()["presets"]
        for e in self.evals:
            for c in e["checks"]:
                if c.get("preset"):
                    self.assertIn(c["preset"], targets, e["name"])


if __name__ == "__main__":
    unittest.main()
