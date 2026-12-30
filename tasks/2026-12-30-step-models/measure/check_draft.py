#!/usr/bin/env python3
"""Whether each sentence that spec-draft.md replaces is in the specification, once.  Usage: check_draft.py <spec-draft.md> <specification>"""
import re
import sys

draft, spec = (open(p, encoding="utf-8").read() for p in sys.argv[1:3])
bad = 0
for n, block in enumerate(re.findall(r"```diff\n(.*?)```", draft, re.S), 1):
    old = [line[2:] for line in block.splitlines() if line.startswith("- ")]
    new = [line[2:] for line in block.splitlines() if line.startswith("+ ")]
    found = [spec.count(o) for o in old]
    ok = len(old) == 1 and len(new) == 1 and found == [1]
    bad += not ok
    print(f"{n}: {'once' if ok else f'found {found}'}")
sys.exit(1 if bad else 0)
