#!/usr/bin/env python3
"""Mutation runs for this task: every mutation must turn a test red.

Usage:  mutate.py <copy of the worktree> <set> <report file>

Run it on a copy, never on the worktree itself:
  rsync -a --delete --exclude /.git --exclude /dist <worktree>/ <copy>/
(Anchor the excludes: a bare "dist" also removes the built files of packages
in node_modules.)

mutations.json, next to this file, holds the sets. A set names the test files
to run and a list of [name, [[file, old text, new text], ...]]. Each old text
must occur exactly once. The script builds and tests the unmutated copy first
and again after the last mutation, and stops if either is not green.
"""
import json
import pathlib
import subprocess
import sys

root = pathlib.Path(sys.argv[1])
spec = json.loads(pathlib.Path(__file__).with_name("mutations.json").read_text())[sys.argv[2]]
report = pathlib.Path(sys.argv[3])
tests, mutations = spec["tests"], spec["mutations"]
test_command = "bun test --timeout 60000 " + " ".join(tests)


def sh(command):
    return subprocess.run(command, cwd=root, shell=True, capture_output=True, text=True)


assert sh("bun run build").returncode == 0, "the unmutated copy does not build"
before = sh(test_command)
assert before.returncode == 0, "the unmutated tests are not green:\n" + before.stdout[-2000:] + before.stderr[-2000:]
for name, edits in mutations:
    for file, old, _ in edits:
        assert (root / file).read_text().count(old) == 1, f"{name}: the text to replace does not occur exactly once in {file}"

results = []
for name, edits in mutations:
    saved = {file: (root / file).read_text() for file, _, _ in edits}
    try:
        for file, old, new in edits:
            (root / file).write_text((root / file).read_text().replace(old, new))
        if sh("bun run build").returncode != 0:
            results.append((name, "BUILD FAILED", []))
            continue
        run = sh(test_command)
        failed = [line for line in (run.stdout + run.stderr).splitlines() if line.startswith("(fail)")]
        results.append((name, "RED" if run.returncode != 0 else "survived", failed))
    finally:
        for file, text in saved.items():
            (root / file).write_text(text)

assert sh("bun run build").returncode == 0, "the restored copy does not build"
after = sh(test_command)
lines = [f"{name} -> {result} | {'; '.join(f[:70] for f in failed)}" for name, result, failed in results]
red = sum(1 for _, result, _ in results if result == "RED")
lines.append(f"{len(results)} of {len(mutations)} mutations ran, {red} red; restored copy: {'green' if after.returncode == 0 else 'RED'}")
report.write_text("\n".join(lines) + "\n")
print("\n".join(lines))
sys.exit(0 if red == len(mutations) and after.returncode == 0 else 1)
