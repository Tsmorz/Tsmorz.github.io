"""Conservative CI scope and published dashboard checks, without network access."""

import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "script" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SCOPE = load("ci_scope")
EXPORT = load("check_ir_tracker")


class ScopeTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.repo = Path(self.temporary.name)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "CI fixture")
        self.git("config", "user.email", "ci@example.invalid")
        self.write("ir-tracker/a.js", "var first = 1;")
        self.write("shared.txt", "shared")
        self.base = self.commit()

    def git(self, *args):
        return SCOPE.git(self.repo, *args).decode().strip()

    def write(self, name, text):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "fixture")
        return self.git("rev-parse", "HEAD")

    def push_scope(self, base=None, **options):
        head = self.git("rev-parse", "HEAD")
        return SCOPE.determine(self.repo, "push", {"before": base or self.base, "after": head}, head, **options)

    def test_complete_multi_commit_push_includes_earlier_shared_changes(self):
        self.write("shared.txt", "changed before the last commit")
        self.commit()
        self.write("ir-tracker/a.js", "var first = 2;")
        self.commit()
        self.assertEqual(self.push_scope(), "full")

    def test_only_dashboard_changes_and_deletions_are_scoped(self):
        self.write("ir-tracker/b.js", "var second = 2;")
        self.commit()
        (self.repo / "ir-tracker/a.js").unlink()
        self.commit()
        self.assertEqual(self.push_scope(), "ir-tracker-only")

    def test_rename_checks_both_old_and_new_paths(self):
        for old, new, expected in [("ir-tracker/a.js", "ir-tracker/moved.js", "ir-tracker-only"),
                                   ("ir-tracker/a.js", "assets/moved.js", "full"),
                                   ("shared.txt", "ir-tracker/shared.txt", "full")]:
            with self.subTest(old=old, new=new):
                self.git("reset", "--hard", self.base)
                (self.repo / new).parent.mkdir(parents=True, exist_ok=True)
                (self.repo / old).rename(self.repo / new)
                self.commit()
                self.assertEqual(self.push_scope(), expected)

    def test_shared_workflow_and_classifier_changes_force_full(self):
        for name in ["_config.yml", "Taskfile.yml", ".github/workflows/pages.yml", "script/ci_scope.py", "script/test-tag-tracker", "README.md"]:
            with self.subTest(path=name):
                self.git("reset", "--hard", self.base)
                self.write(name, "changed")
                self.commit()
                self.assertEqual(self.push_scope(), "full")

    def test_pr_merge_tree_covers_the_entire_pr_and_keeps_base_changes(self):
        self.git("checkout", "-qb", "feature")
        self.write("ir-tracker/a.js", "var first = 2;")
        self.commit()
        self.write("ir-tracker/b.js", "var second = 3;")
        feature = self.commit()
        self.git("checkout", "-q", "main")
        self.write("shared.txt", "new base content")
        base = self.commit()
        self.git("merge", "--no-ff", "-qm", "merge fixture", "feature")
        head = self.git("rev-parse", "HEAD")
        event = {"pull_request": {"base": {"sha": base}, "head": {"sha": feature}}}
        self.assertEqual(SCOPE.determine(self.repo, "pull_request", event, head), "ir-tracker-only")
        # A PR with an earlier shared edit is not scoped by its final dashboard commit.
        event["pull_request"]["base"]["sha"] = self.base
        self.assertEqual(SCOPE.determine(self.repo, "pull_request", event, head), "full")

    def test_missing_unknown_empty_or_mismatched_event_falls_back_to_full(self):
        head = self.git("rev-parse", "HEAD")
        for name, event, sha in [("workflow_dispatch", {}, head), ("other", {}, head),
                                 ("pull_request", {}, head), ("push", {"before": "0" * 40, "after": head}, head),
                                 ("push", {"before": self.base, "after": "1" * 40}, head),
                                 ("push", {"before": self.base, "after": head}, "2" * 40)]:
            with self.subTest(name=name, event=event):
                self.assertEqual(SCOPE.determine(self.repo, name, event, sha), "full")
        self.assertEqual(self.push_scope(base="1" * 40), "full")
        self.assertEqual(self.push_scope(base="1" * 40, fetch_base=True), "full", "unavailable base does not narrow CI")
        self.assertEqual(self.push_scope(), "full", "empty diffs do not prove a publish-only update")
        self.assertEqual(SCOPE.determine(self.repo, "push", [], head), "full")

    def test_shallow_checkout_fetches_only_the_validated_base(self):
        self.write("ir-tracker/b.js", "var added = 1;")
        head = self.commit()
        with tempfile.TemporaryDirectory() as directory:
            clone = Path(directory) / "clone"
            subprocess.run(["git", "clone", "-q", "--depth=1", self.repo.as_uri(), str(clone)], check=True)
            event = {"before": self.base, "after": head}
            self.assertEqual(SCOPE.determine(clone, "push", event, head), "full")
            self.assertEqual(SCOPE.determine(clone, "push", event, head, fetch_base=True), "ir-tracker-only")

    def test_scope_validation_keeps_full_default_and_passes_baseurl_as_one_argument(self):
        calls = []
        def runner(args, **options):
            calls.append((args, options))
        SCOPE.run_scope("full", "", runner=runner)
        SCOPE.run_scope("ir-tracker-only", "/project", runner=runner)
        self.assertEqual(calls[0][0], ["task", "check", "BASEURL="])
        self.assertEqual(calls[1][0], ["task", "check:published-dashboard", "BASEURL=/project"])
        for scope in ["", "dashboard", "full; echo bad", "$(echo bad)"]:
            with self.assertRaises(ValueError):
                SCOPE.run_scope(scope, "", runner=runner)
        self.assertEqual(len(calls), 2)

    def test_unknown_paths_never_narrow_scope(self):
        for paths in [[], [None], ["ir-tracker"], ["ir-tracker/../shared"], ["ir-tracker//x"], ["/ir-tracker/x"], ["ir-tracker/\\bad"]]:
            self.assertEqual(SCOPE.classify_paths(paths), "full")


class DashboardTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        (self.root / "app.js").write_text("window.ready = true;")
        (self.root / "index.html").write_text('<script src="app.js"></script><script>window.ready=true;</script><script type="module">import "./app.js";</script><script type="application/json">{"not":"javascript"}</script>')
        self.manifest()

    def manifest(self):
        value = {"kind": "p4-ir-tracker-dashboard", "revision": "a" * 40, "files": {
            path.relative_to(self.root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in self.root.rglob("*") if path.is_file() and path.name != EXPORT.MANIFEST}}
        (self.root / EXPORT.MANIFEST).write_text(json.dumps(value))
        return value

    def validate(self):
        calls = []
        result = EXPORT.validate(self.root, checker=lambda source, label, module: calls.append((source, label, module)))
        return result, calls

    def test_every_asset_is_hashed_and_inline_classic_and_module_scripts_are_checked(self):
        result, calls = self.validate()
        self.assertEqual(result, (2, 4))
        self.assertEqual({(label, module) for _, label, module in calls}, {("app.js", False), ("app.js", True), ("index.html inline script 1", False), ("index.html inline script 2", True)})
        self.assertTrue(all('"not":"javascript"' not in source for source, _, _ in calls))

    def test_mutated_missing_and_extra_assets_fail(self):
        (self.root / "app.js").write_text("changed")
        with self.assertRaisesRegex(ValueError, "hash mismatch"):
            self.validate()
        self.manifest()
        (self.root / "app.js").unlink()
        with self.assertRaisesRegex(ValueError, "inventory mismatch"):
            self.validate()
        (self.root / "unexpected.txt").write_text("extra")
        with self.assertRaisesRegex(ValueError, "inventory mismatch"):
            self.validate()

    def test_nested_manifest_cannot_hide_an_unlisted_file(self):
        (self.root / "nested").mkdir()
        (self.root / "nested" / EXPORT.MANIFEST).write_text("not listed")
        with self.assertRaisesRegex(ValueError, "inventory mismatch"):
            self.validate()

    def test_symlinks_are_refused_including_an_escape_outside_the_dashboard(self):
        (self.root / "outside-link").symlink_to(self.root.parent)
        with self.assertRaisesRegex(ValueError, "symlinks"):
            self.validate()

    def test_bad_manifest_paths_schema_hashes_and_duplicate_keys_fail(self):
        for path in ["../outside", "/absolute", "nested/../outside", "nested\\outside", "nested//outside", EXPORT.MANIFEST]:
            value = self.manifest()
            value["files"] = {path: "a" * 64}
            (self.root / EXPORT.MANIFEST).write_text(json.dumps(value))
            with self.assertRaises(ValueError):
                self.validate()
        for update in [{"kind": "wrong"}, {"revision": "unknown"}, {"files": {}}, {"files": {"app.js": "not a hash"}}]:
            value = self.manifest()
            value.update(update)
            (self.root / EXPORT.MANIFEST).write_text(json.dumps(value))
            with self.assertRaises(ValueError):
                self.validate()
        (self.root / EXPORT.MANIFEST).write_text('{"kind":1,"kind":2}')
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            self.validate()

    def test_javascript_is_parsed_not_executed_and_invalid_scripts_fail(self):
        EXPORT.javascript('throw new Error("must not execute");', "fixture", False)
        EXPORT.javascript('import "./not-installed.js";', "fixture", True)
        for module in [False, True]:
            with self.assertRaisesRegex(ValueError, "syntax failed"):
                EXPORT.javascript("var = ;", "broken fixture", module)
        with self.assertRaisesRegex(ValueError, "syntax failed"):
            EXPORT.javascript("return;", "illegal classic return", False)

    def test_external_scripts_are_validated_in_their_actual_browser_contexts(self):
        (self.root / "app.js").write_text("export const x = 1;")
        self.manifest()
        with self.assertRaisesRegex(ValueError, "syntax failed.*app.js"):
            EXPORT.validate(self.root)
        (self.root / "index.html").write_text('<script type="module" src="app.js"></script>')
        self.manifest()
        self.assertEqual(EXPORT.validate(self.root), (2, 1))
        (self.root / "index.html").write_text('<script type="module" src="app.js"></script><script src="app.js"></script>')
        self.manifest()
        with self.assertRaisesRegex(ValueError, "syntax failed.*app.js"):
            EXPORT.validate(self.root)

    def test_classic_workers_and_module_workers_and_imports_keep_their_contexts(self):
        (self.root / "index.html").write_text('<script type="module" src="app.js"></script>')
        (self.root / "app.js").write_text('new Worker ("./classic.js");\nnew Worker(new URL("./module.js", import.meta.url),\n {type:"module"});\nimport("./module.js");')
        (self.root / "classic.js").write_text('importScripts("./library.js");')
        (self.root / "library.js").write_text('var library = 1;')
        (self.root / "module.js").write_text('export const x = 1;')
        self.manifest()
        _, calls = self.validate()
        self.assertIn(("classic.js", False), {(label, module) for _, label, module in calls})
        self.assertIn(("library.js", False), {(label, module) for _, label, module in calls})
        self.assertIn(("module.js", True), {(label, module) for _, label, module in calls})
        EXPORT.validate(self.root)
        (self.root / "classic.js").write_text('export const invalidWorker = 1;')
        self.manifest()
        with self.assertRaisesRegex(ValueError, "syntax failed.*classic.js"):
            EXPORT.validate(self.root)

    def test_invalid_or_unclosed_inline_javascript_fails_the_dashboard_check(self):
        (self.root / "index.html").write_text("<script>var = ;</script>")
        self.manifest()
        with self.assertRaisesRegex(ValueError, "syntax failed.*inline script"):
            EXPORT.validate(self.root)
        (self.root / "index.html").write_text("<script>var unfinished = 1;")
        self.manifest()
        with self.assertRaisesRegex(ValueError, "Unclosed script"):
            self.validate()

    def test_checked_task_graph_keeps_full_default_and_workflow_names(self):
        taskfile = (ROOT / "Taskfile.yml").read_text()
        self.assertIn("  ci:\n", taskfile)
        self.assertIn("  ci:scoped:\n", taskfile)
        ci = re.search(r"^  ci:\n(.*?)(?=^  \S|\Z)", taskfile, re.M | re.S)[1]
        self.assertNotIn("CI_SCOPE", ci)
        self.assertIn("- task: check\n", ci)
        full = re.search(r"^  check:\n(.*?)(?=^  \S|\Z)", taskfile, re.M | re.S)[1]
        self.assertIn("- task: check:fast\n", full)
        published = re.search(r"^  check:published-dashboard:\n(.*?)(?=^  \S|\Z)", taskfile, re.M | re.S)[1]
        self.assertIn("- task: check:metadata\n", published)
        self.assertIn("- task: check:built-site\n", published)
        self.assertNotIn("check:simulations", published)
        workflow = (ROOT / ".github/workflows/pages.yml").read_text()
        self.assertIn("  build:\n", workflow)
        self.assertIn("  deploy:\n", workflow)
        self.assertIn("task ci:scoped", workflow)
        self.assertEqual(workflow.count("if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'"), 2)


if __name__ == "__main__":
    unittest.main()
