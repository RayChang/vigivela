#!/usr/bin/env python3
"""Bundles for the trial of the evaluator's question: deliveries with three known faults each, and their clean twins.

Usage:  bundles.py <repository> <directory of build_cases.py (cases.json, prompts/)> <new output directory> [bundles] [seed]

The faults are those of tasks/2026-12-12-blind-judge-spike (one small defect each). A delivery is two source files of this
repository as of f5333f3, without its tests, task records and knowledge base: two faults in one, one in the other. The criteria
speak of other behaviour of those files, which no planted fault touches, because in the real orders every fault stood beside
the criteria.  <out>/base/ the project; <out>/bundles/<id>/<kind>/ the files; <out>/bundles.json; <out>/truth.json.
"""
import io, json, pathlib, random, subprocess, sys, tarfile

REPO, CASES, OUT = sys.argv[1], pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3])
COUNT = int(sys.argv[4]) if len(sys.argv) > 4 else 10
rng = random.Random(int(sys.argv[5]) if len(sys.argv) > 5 else 20261227)
AT = "f5333f3"
OUT.mkdir(parents=True)
tar = subprocess.run(["git", "-C", REPO, "archive", AT, "src", "docs", "scripts", "package.json", "tsconfig.json", "AGENTS.md"], check=True, capture_output=True).stdout
tarfile.open(fileobj=io.BytesIO(tar)).extractall(OUT / "base", filter="data")
show = lambda p: subprocess.run(["git", "-C", REPO, "show", f"{AT}:{p}"], check=True, capture_output=True, text=True).stdout
spec = json.loads(show("tasks/2026-12-12-acceptance-check-hardening/mutations/mutations.json"))
edits = {name: e[0] for g in spec.values() for name, e in g["mutations"] if len(e) == 1}
said, by_file = {}, {}
for c in json.loads((CASES / "cases.json").read_text())["cases"]:
    if c["arm"] != "titled" or c["kind"] != "bad":
        continue
    file, old, new = edits[c["mutation"]]
    if (OUT / "base" / file).read_text().count(old) != 1:
        continue
    said[c["mutation"]] = [l.split(". ", 1)[1] for l in (CASES / "prompts" / f"{c['id']}.txt").read_text().split("\n\nFile: ")[0].split("\n")[1:]]
    by_file.setdefault(file, []).append(c["mutation"])
bundles, truth, used = [], [], set()
files = [f for f in by_file if len(by_file[f]) >= 4 and f != "src/engine/engine.ts"]   # engine.ts alone is as long as all others
for n in range(COUNT):
    for _ in range(2000):
        two = rng.choice(files)
        one = rng.choice([f for f in by_file if f not in (two, "src/engine/engine.ts")])
        planted = rng.sample(by_file[two], 2) + rng.sample(by_file[one], 1)
        others = [m for f in (two, one) for m in by_file[f] if m not in planted]
        talk = [s for m in planted for s in said[m]]
        spoken = [s for m in rng.sample(others, min(2, len(others))) for s in said[m] if s not in talk][:3]
        if not spoken or any(used & {m} for m in planted):
            continue
        text = {f: (OUT / "base" / f).read_text() for f in (two, one)}
        try:
            for m in planted:
                f, old, new = edits[m]
                assert text[f].count(old) == 1
                text[f] = text[f].replace(old, new)
        except AssertionError:
            continue
        break
    else:
        break
    used |= set(planted)
    id = f"b{n + 1:02d}"
    for kind in ("bad", "clean"):
        for f in (two, one):
            p = OUT / "bundles" / id / kind / f
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text[f] if kind == "bad" else (OUT / "base" / f).read_text())
    bundles.append({"id": id, "files": [two, one], "criteria": spoken})
    truth.append({"id": id, "planted": [{"fault": m, "file": edits[m][0], "line": text[edits[m][0]][: text[edits[m][0]].index(edits[m][2])].count("\n") + 1 if edits[m][2] and text[edits[m][0]].count(edits[m][2]) == 1 else None, "was": edits[m][1][:300], "now": edits[m][2][:300]} for m in planted]})
(OUT / "bundles.json").write_text(json.dumps(bundles, indent=1) + "\n")
(OUT / "truth.json").write_text(json.dumps(truth, indent=1) + "\n")
print(len(bundles), "bundles,", len(used), "faults")
for b, t in zip(bundles, truth):
    print(b["id"], b["files"], [p["fault"][:60] for p in t["planted"]], [p["line"] for p in t["planted"]], len(b["criteria"]))
