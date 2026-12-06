#!/usr/bin/env python3
"""Choose CI from the complete event diff; uncertainty always means full CI."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys

SCOPES = ("full", "ir-tracker-only")
SHA = re.compile(r"[0-9a-f]{40}")
ROOT = Path(__file__).resolve().parents[1]


def git(repo, *args):
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True,
                          check=True, timeout=30).stdout


def valid_sha(value):
    return isinstance(value, str) and bool(SHA.fullmatch(value)) and value != "0" * 40


def classify_paths(paths):
    paths = list(paths)
    return "ir-tracker-only" if paths and all(
        isinstance(path, str) and path.startswith("ir-tracker/") and "\\" not in path
        and all(part not in ("", ".", "..") for part in path.split("/"))
        for path in paths) else "full"


def determine(repo, event_name, event, head, *, fetch_base=False):
    """Use the PR's tested merge tree, or a push's before/after tree pair.

    Comparing only HEAD^ misses earlier commits in a PR or multi-commit push.
    Disable rename detection so both ends of a move participate in the scope.
    """
    try:
        if not isinstance(event, dict) or not valid_sha(head) or git(repo, "rev-parse", "HEAD").decode().strip() != head:
            return "full"
        if event_name == "pull_request":
            base = event["pull_request"]["base"]["sha"]
            if not valid_sha(event["pull_request"]["head"]["sha"]):
                return "full"
        elif event_name == "push" and event.get("after") == head:
            base = event["before"]
        else:
            return "full"
        if not valid_sha(base):
            return "full"
        try:
            git(repo, "cat-file", "-e", f"{base}^{{commit}}")
        except subprocess.CalledProcessError:
            if not fetch_base:
                return "full"
            # Fetch just the validated base, not the repository's asset history.
            git(repo, "fetch", "--no-tags", "--depth=1", "origin", base)
            git(repo, "cat-file", "-e", f"{base}^{{commit}}")
        # A shallow fetch may not prove ancestry. Its complete tree diff still
        # includes every path changed between the validated event endpoints.
        changes = git(repo, "diff", "--name-only", "--no-renames", "-z", base, head, "--")
        paths = changes.decode("utf-8").split("\0")
        return classify_paths(paths[:-1]) if paths[-1] == "" else "full"
    except (KeyError, TypeError, ValueError, UnicodeError, OSError, subprocess.SubprocessError):
        return "full"


def run_scope(scope, baseurl, *, runner=subprocess.run):
    if scope not in SCOPES:
        raise ValueError(f"Unknown CI scope: {scope!r}")
    task = "check:published-dashboard" if scope == "ir-tracker-only" else "check"
    return runner(["task", task, f"BASEURL={baseurl}"], cwd=ROOT, check=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    determine_parser = commands.add_parser("determine")
    determine_parser.add_argument("--fetch-base", action="store_true")
    commands.add_parser("run")
    args = parser.parse_args(argv)
    if args.command == "run":
        try:
            run_scope(os.environ.get("SITE_CI_SCOPE", "full"),
                      os.environ.get("SITE_CI_BASEURL", ""))
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            print(error, file=sys.stderr)
            return 1
        return 0
    try:
        event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
        scope = determine(ROOT, os.environ.get("GITHUB_EVENT_NAME"), event,
                          os.environ.get("GITHUB_SHA"), fetch_base=args.fetch_base)
    except (KeyError, ValueError, OSError):
        scope = "full"
    print(f"CI scope: {scope}")
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a") as stream:
            stream.write(f"scope={scope}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
