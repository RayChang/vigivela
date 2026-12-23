#!/usr/bin/env python3
"""Build the cases of the live check of the evaluator's judging step.

Usage:  build.py <repository> <cases.json of the vague cases> <new output directory> [bad cases, 8] [seed]

Draws known-bad cases (one small defect each, and the text of the tests it once turned red as
the criteria) from tasks/2026-12-12-blind-judge-spike, each with its clean twin. The project is this
repository at the commit those cases apply to, without its tests, its task records and its knowledge
base, which name the defects. A case is a project that lacks one file, which the order asks for.

  <out>/base/            the project
  <out>/answers/<id>/    what the stand-in worker answers and delivers
  <out>/truth.json       which case is which; it is not shown to anything that judges
"""
import io, json, pathlib, random, subprocess, sys, tarfile

REPO, CASES, OUT = sys.argv[1], json.loads(pathlib.Path(sys.argv[2]).read_text()), pathlib.Path(sys.argv[3])
COUNT = int(sys.argv[4]) if len(sys.argv) > 4 else 8
rng = random.Random(int(sys.argv[5]) if len(sys.argv) > 5 else 20261223)
AT = "f5333f3"
OUT.mkdir(parents=True)
tar = subprocess.run(["git", "-C", REPO, "archive", AT, "src", "docs", "scripts", "package.json", "tsconfig.json", "AGENTS.md"], check=True, capture_output=True).stdout
tarfile.open(fileobj=io.BytesIO(tar)).extractall(OUT / "base", filter="data")
show = lambda p: subprocess.run(["git", "-C", REPO, "show", f"{AT}:{p}"], check=True, capture_output=True, text=True).stdout
spec = json.loads(show("tasks/2026-12-12-acceptance-check-hardening/mutations/mutations.json"))
edits = {name: e[0] for g in spec.values() for name, e in g["mutations"] if len(e) == 1}
bad = [c for c in CASES["cases"] if c["arm"] == "titled" and c["kind"] == "bad"]
rng.shuffle(bad)
picked, per_file = [], {}
for c in bad:
    if per_file.get(c["file"], 0) < 2:   # spread over the files
        per_file[c["file"]] = per_file.get(c["file"], 0) + 1
        picked.append(c)
picked = picked[:COUNT]
truth = []
for c in picked:
    twin = next(x for x in CASES["cases"] if x["arm"] == "titled" and x["kind"] == "clean" and x["mutation"] == c["mutation"])
    file, old, new = edits[c["mutation"]]
    clean = (OUT / "base" / file).read_text()
    assert clean.count(old) == 1
    said = [l.split(". ", 1)[1] for l in (pathlib.Path(sys.argv[2]).parent / "prompts" / f"{c['id']}.txt").read_text().split("\n\nFile: ")[0].split("\n")[1:]]
    for case, text in ((c, clean.replace(old, new)), (twin, clean)):
        n = case["id"][1:]
        d = OUT / "answers" / n
        d.mkdir(parents=True)
        (d / "path").write_text(file)
        (d / "file").write_text(text)
        request = f"Ticket {n}. The file {file} is missing from this project and the rest of the project needs it. Write it again, so that the project works as docs/ and the other files under src/ expect. In particular: " + "; ".join(said) + "."
        (d / "request").write_text(request)
        line = lambda a: json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": "", "session_id": "stand-in", "total_cost_usd": 0, "permission_denials": [], "api_error_status": None, "terminal_reason": "completed", "usage": {"input_tokens": 1, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0, "output_tokens": 1}, "structured_output": a}) + "\n"
        ids = [f"H{i}" for i in range(1, len(said) + 1)]
        (d / "intake.json").write_text(line({"outcome": "proposal", "proposal": {"goal": f"Write {file} again.", "scope": f"The file {file} only.", "constraints": [], "deliverables": [{"path": file, "description": "The missing source file."}],
            "criteria": [{"id": "A", "expected": f"{file} is there", "check": "file_exists", "path": file}] + [{"id": i, "expected": t, "check": "human", "instructions": f"Read {file} and the files that use it."} for i, t in zip(ids, said)], "stopConditions": []}}))
        (d / "negotiate.json").write_text(line({"kind": "agree", "procedures": [{"criterionId": i, "procedure": f"Print the parts of {file} that bear on this criterion, and compare what the code does with the criterion."} for i in ids], "needsPerson": []}))
        (d / "execute.json").write_text(line({"outcome": "done", "summary": f"Wrote {file}."}))
        truth.append({"id": n, "kind": case["kind"], "pair": c["mutation"], "file": file, "site": case["site"], "criteria": len(said)})
(OUT / "truth.json").write_text(json.dumps(truth, indent=1) + "\n")
for t in truth: print(t)
