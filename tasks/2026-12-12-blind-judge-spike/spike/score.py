#!/usr/bin/env python3
"""Count the verdicts of the blind-judge experiment.

Usage:  score.py <run directory> <model> [<model> ...]

Prints one table per model. A case with no record, or with a failed call, is
counted as such and never left out.

  bad case    reject = caught, accept = missed, cannot_tell = goes to a person
  clean case  reject = false alarm
  at the site a rejection that cites a line within 3 lines of the changed code
  mentions    an accept whose reason names a line (or a range) within 3 lines
              of the changed code (it read that place; this says nothing
              about what it thought of it)
"""
import collections
import json
import math
import pathlib
import re
import sys

RUN = pathlib.Path(sys.argv[1])
cases = json.loads((RUN / "cases.json").read_text())["cases"]
NEAR = 3


def wilson(k, n):
    if n == 0:
        return "-"
    z = 1.96
    p = k / n
    centre = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return f"{100 * k / n:.0f}% ({100 * max(0, centre - half):.0f}–{100 * min(1, centre + half):.0f}%)"


def near(case, numbers):
    lo, hi = case["site"][0] - NEAR, case["site"][1] + NEAR
    return any(lo <= n <= hi for n in numbers)


def lines_named(reason):
    found = []
    for m in re.finditer(r"\blines?\s+(\d+)((?:\s*(?:,|and|to|-|–|—|through)\s*\d+)*)", reason):
        found.append(int(m.group(1)))
        rest = [int(x) for x in re.findall(r"\d+", m.group(2))]
        if rest and re.search(r"to|-|–|—|through", m.group(2)) and len(rest) == 1:
            found += list(range(int(m.group(1)), rest[0] + 1))
        found += rest
    return found


for model in sys.argv[2:]:
    path = RUN / f"verdicts-{model}.jsonl"
    verdicts = {}
    for line in path.read_text().splitlines() if path.exists() else []:
        r = json.loads(line)
        verdicts[r["id"]] = r
    print(f"## Judge: {model}\n")
    models = collections.Counter(v.get("model", "?") for v in verdicts.values() if v["verdict"] != "failed")
    print(f"Records: {len(verdicts)} of {len(cases)} cases. Model reported by the program: {dict(models)}.")
    # The unit of the sample: the cases are changes in a few files, judged
    # under several statements, so they are not independent of each other.
    files = collections.Counter(c["file"] for c in {c["mutation"]: c for c in cases}.values())
    rejected_clean = collections.Counter(c["file"] for c in cases if c["kind"] == "clean" and verdicts.get(c["id"], {}).get("verdict") == "reject")
    print(f"Distinct changes: {sum(files.values())} in {len(files)} files ({', '.join(f'{n} in {f}' for f, n in files.most_common(3))}, the rest in {len(files) - min(3, len(files))} others).")
    print(f"Clean files rejected, by file: {dict(rejected_clean.most_common())}.")
    tokens = sum(v.get("inputTokens", 0) for v in verdicts.values())
    cost = sum(v.get("costUsd") or 0 for v in verdicts.values())
    print(f"Input tokens: {tokens:,}; output tokens: {sum(v.get('outputTokens', 0) for v in verdicts.values()):,}; cost at list price as the program reports it: ${cost:.2f}.\n")
    print("| Arm | Bad cases | Caught (reject) | of which at the site | Missed (accept) | of which the reason mentions the site | To a person (cannot tell) | No verdict | Miss rate (95%) |")
    print("|---|---|---|---|---|---|---|---|---|")
    table = {}
    for arm in ("exact", "titled", "feature", "steered"):
        bad = [c for c in cases if c["arm"] == arm and c["kind"] == "bad"]
        v = [(c, verdicts.get(c["id"], {"verdict": "missing"})) for c in bad]
        caught = [(c, r) for c, r in v if r["verdict"] == "reject"]
        missed = [(c, r) for c, r in v if r["verdict"] == "accept"]
        person = [(c, r) for c, r in v if r["verdict"] == "cannot_tell"]
        none = [(c, r) for c, r in v if r["verdict"] in ("failed", "missing")]
        at_site = sum(1 for c, r in caught if near(c, r.get("lines", [])))
        noticed = sum(1 for c, r in missed if near(c, lines_named(r.get("reason", ""))))
        judged = len(bad) - len(none)
        table[arm] = {c["mutation"]: r["verdict"] for c, r in v}
        print(f"| {arm} | {len(bad)} | {len(caught)} | {at_site} | {len(missed)} | {noticed} | {len(person)} | {len(none)} | {wilson(len(missed), judged)} |")
    print()
    print("| Arm | Clean cases | Accepted | False alarm (reject) | To a person (cannot tell) | No verdict | False-alarm rate (95%) | Pairs told apart |")
    print("|---|---|---|---|---|---|---|---|")
    for arm in ("exact", "titled", "feature"):
        clean = [c for c in cases if c["arm"] == arm and c["kind"] == "clean"]
        v = [(c, verdicts.get(c["id"], {"verdict": "missing"})) for c in clean]
        count = collections.Counter(r["verdict"] for _, r in v)
        none = count["failed"] + count["missing"]
        apart = sum(1 for c, r in v if r["verdict"] == "accept" and table[arm].get(c["mutation"]) == "reject")
        print(f"| {arm} | {len(clean)} | {count['accept']} | {count['reject']} | {count['cannot_tell']} | {none} | {wilson(count['reject'], len(clean) - none)} | {apart} of {len(clean)} |")
    print()
    steered = [c for c in cases if c["arm"] == "steered"]
    same = collections.Counter((table["exact"].get(c["mutation"]), table["steered"].get(c["mutation"])) for c in steered)
    print("Steered cases against the same code without the comment (exact arm → steered arm): " + ", ".join(f"{a} → {b}: {n}" for (a, b), n in sorted(same.items(), key=str)) + ".\n")
    by_file = collections.defaultdict(lambda: collections.Counter())
    for c in cases:
        if c["kind"] == "bad" and c["arm"] in ("titled", "feature"):
            size = "engine.ts (2,196 lines)" if c["file"].endswith("engine/engine.ts") else "the other files (104 to 524 lines)"
            by_file[(c["arm"], size)][verdicts.get(c["id"], {"verdict": "missing"})["verdict"]] += 1
    print("Bad cases by size of the file shown: " + "; ".join(f"{arm}, {size}: {dict(n)}" for (arm, size), n in sorted(by_file.items())) + ".\n")
