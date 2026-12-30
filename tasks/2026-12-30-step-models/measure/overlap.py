#!/usr/bin/env python3
"""Whether Sonnet and Opus find the same faults.  Usage: overlap.py <tasks/2026-12-23-audit-thresholds/measure>

Reads the raw verdicts of 2026-12-23, which are on branch docs/audit-threshold-design, and the cases of 2026-12-12."""
import json
import pathlib
import sys

HERE = pathlib.Path(sys.argv[1]).resolve()
FIRST = HERE.parents[1] / "2026-12-12-blind-judge-spike/spike/data/first"
cases = {c["id"]: c for c in json.loads((FIRST / "cases.json").read_text())["cases"]}
LOOKS = ("sonnet-wide", "opus-wide", "sonnet-high-wide")
said = {n: {r["id"]: r for r in map(json.loads, (HERE / f"data/verdicts-{n}.jsonl").read_text().splitlines())} for n in LOOKS}


def found(case, verdict):
    """Rejected, and at the changed line: the count of score_looks.py."""
    return verdict["verdict"] == "reject" and any(case["site"][0] - 3 <= n <= case["site"][1] + 3 for n in verdict.get("lines", []))


ids = [i for i, c in cases.items() if c["kind"] == "bad" and c["arm"] in ("titled", "feature") and all(i in said[n] for n in LOOKS)]
hits = {n: {i for i in ids if found(cases[i], said[n][i])} for n in LOOKS}
print(f"bad files with vague criteria that all three judged: {len(ids)}")
for name in LOOKS:
    print(f"{name}: {len(hits[name])}")
print(f"sonnet-wide or opus-wide: {len(hits['sonnet-wide'] | hits['opus-wide'])}, found by both: {len(hits['sonnet-wide'] & hits['opus-wide'])}")
