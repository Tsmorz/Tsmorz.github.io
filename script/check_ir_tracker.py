#!/usr/bin/env python3
"""Check the published dashboard inventory, SHA-256 hashes and JavaScript syntax."""

import argparse
import hashlib
from html.parser import HTMLParser
import json
import posixpath
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "dashboard-build.json"


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate manifest key: {key}")
        result[key] = value
    return result


class Scripts(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.current = None
        self.scripts = []
        self.external = []

    def handle_starttag(self, tag, attrs):
        if tag != "script":
            return
        attrs = dict(attrs)
        kind = attrs.get("type", "").lower()
        if kind in ("", "module", "text/javascript", "application/javascript"):
            if attrs.get("src"):
                self.external.append((attrs["src"], kind == "module"))
            else:
                self.current = [kind == "module", []]

    def handle_data(self, text):
        if self.current is not None:
            self.current[1].append(text)

    def handle_endtag(self, tag):
        if tag == "script" and self.current is not None:
            self.scripts.append((self.current[0], "".join(self.current[1])))
            self.current = None


def javascript(source, label, module=True):
    # CommonJS wraps a file and permits a top-level return, unlike browser
    # classic scripts. vm.Script parses the actual classic grammar, never runs it.
    command = ["node", "--check", "--input-type=module"] if module else [
        "node", "--eval", "new (require('node:vm').Script)(require('node:fs').readFileSync(0,'utf8'), {filename:process.argv[1]});", label]
    result = subprocess.run(command,
                            input=source, capture_output=True, text=True)
    if result.returncode:
        raise ValueError(f"JavaScript syntax failed in {label}:\n{result.stderr}")


def reference_modes(name, source):
    """Literal worker and import references complement HTML entry contexts.

    Runtime-computed imports cannot be resolved statically; otherwise unreferenced
    files are checked as modules (the dashboard's lazy imports and worklets).
    """
    literal = r"[\"']([^\"']+)[\"']"
    for match in re.finditer(r"\bnew\s+(?:\w+\.)?Worker\s*\(\s*(?:new\s+URL\s*\(\s*)?" + literal + r"([^;]*)", source):
        module = bool(re.search(r"\btype\s*:\s*[\"']module[\"']", match[2]))
        yield match[1], module
    for match in re.finditer(r"\bimportScripts\s*\(([^)]*)\)", source):
        for value in re.finditer(literal, match[1]):
            yield value[1], False
    for match in re.finditer(r"\bimport\s*\(\s*(?:new\s+URL\s*\(\s*)?" + literal, source):
        yield match[1], True
    for match in re.finditer(r"\b(?:from\s+|import\s+)" + literal, source):
        yield match[1], True
    for match in re.finditer(r"\baddModule\s*\(\s*(?:new\s+URL\s*\(\s*)?" + literal, source):
        yield match[1], True


def asset_reference(name, reference, directory):
    url = urlsplit(reference)
    if url.scheme or url.netloc:
        return None
    path = unquote(url.path)
    if path.startswith("/"):
        prefix = "/" + directory.name + "/"
        if not path.startswith(prefix):
            return None
        path = path[len(prefix):]
    else:
        path = posixpath.join(posixpath.dirname(name), path)
    path = posixpath.normpath(path)
    return None if path == ".." or path.startswith("../") else path


def validate(directory, *, checker=javascript):
    if directory.is_symlink():
        raise ValueError("Dashboard directory must not be a symlink")
    manifest = json.loads((directory / MANIFEST).read_text(), object_pairs_hook=unique_object)
    if not isinstance(manifest, dict) or manifest.get("kind") != "p4-ir-tracker-dashboard":
        raise ValueError("Invalid dashboard manifest kind")
    if not isinstance(manifest.get("revision"), str) or not re.fullmatch(r"[0-9a-f]{40}", manifest["revision"]):
        raise ValueError("Invalid dashboard source revision")
    files = manifest.get("files")
    if not isinstance(files, dict) or not files:
        raise ValueError("Dashboard manifest needs an asset inventory")
    for name, digest in files.items():
        if (not isinstance(name, str) or "\\" in name or name == MANIFEST
                or PurePosixPath(name).is_absolute()
                or any(part in ("", ".", "..") for part in name.split("/"))):
            raise ValueError(f"Unsafe dashboard asset path: {name!r}")
        if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise ValueError(f"Invalid dashboard hash: {name}")
    actual = set()
    for path in directory.rglob("*"):
        if path.is_symlink():
            raise ValueError(f"Dashboard assets must not contain symlinks: {path.name}")
        if path.is_file():
            name = path.relative_to(directory).as_posix()
            if name != MANIFEST:
                actual.add(name)
    if actual != set(files):
        raise ValueError(f"Dashboard inventory mismatch: missing={sorted(set(files) - actual)}, extra={sorted(actual - set(files))}")
    scripts, modes, inline, sources = 0, {}, [], {}
    def reference(name, value, module):
        target = asset_reference(name, value, directory)
        if target in files and target.endswith(".js"):
            modes.setdefault(target, set()).add(module)
    for name, digest in files.items():
        path = directory / name
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Dashboard hash mismatch: {name}")
        if path.suffix == ".js":
            sources[name] = path.read_text()
        elif path.suffix == ".html":
            parser = Scripts()
            parser.feed(path.read_text())
            parser.close()
            if parser.current is not None:
                raise ValueError(f"Unclosed script tag: {name}")
            for value, module in parser.external:
                reference(name, value, module)
            for index, (module, source) in enumerate(parser.scripts, 1):
                if source.strip():
                    inline.append((source, f"{name} inline script {index}", module))
                    for value, kind in reference_modes(name, source):
                        reference(name, value, kind)
    for name, source in sources.items():
        for value, module in reference_modes(name, source):
            reference(name, value, module)
    for name, source in sources.items():
        for module in sorted(modes.get(name, {True})):
            checker(source, name, module)
            scripts += 1
    for source, label, module in inline:
        checker(source, label, module)
        scripts += 1
    return len(files), scripts


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", nargs="?", type=Path, default=ROOT / "ir-tracker")
    args = parser.parse_args(argv)
    try:
        files, scripts = validate(args.directory)
    except (ValueError, OSError, UnicodeError) as error:
        print(error, file=sys.stderr)
        return 1
    print(f"Dashboard: {files} asset hashes and {scripts} JavaScript sources checked")
    return 0


if __name__ == "__main__":
    sys.exit(main())
