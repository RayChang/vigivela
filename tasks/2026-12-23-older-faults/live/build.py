#!/usr/bin/env python3
"""Turn the cases of tasks/2026-12-23-evaluator-wider-question/live/build.py into orders that change a file.

Usage:  build.py <set of that build.py> <new output directory>

There each order writes a missing file whole, so every fault in it is the order's. Here the file is there and
lacks the body of the one function in which the planted defect lies (or, in the clean twin, does not). What the
stand-in delivers is the same, so whatever else is wrong in the file was there before the order.
"""
import json, pathlib, re, shutil, sys

OLD, OUT = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
truth = json.loads((OLD / "truth.json").read_text())
shutil.copytree(OLD / "base", OUT / "base")
shutil.copytree(OLD / "shown", OUT / "shown")
for t in truth:
    d = OUT / "shown" / "answers" / t["id"]
    file = t["file"]
    lines = (OUT / "base" / file).read_text().split("\n")
    site = t["site"][0] - 1
    start = next(i for i in range(site, -1, -1) if re.match(r"(export )?(async )?function \w+", lines[i]))
    name = re.search(r"function (\w+)", lines[start]).group(1)
    body = next(i for i in range(start, site + 1) if lines[i].endswith("{") and (i == start or lines[i].startswith(")")))
    end = next(i for i in range(site, len(lines)) if lines[i] == "}")
    (d / "before").write_text("\n".join(lines[: body + 1] + ["  throw new Error('Not written yet.');"] + lines[end:]))
    request = (d / "request").read_text()
    said = request.split(" In particular: ", 1)[1]
    (d / "request").write_text(f"Ticket {t['id']}. In {file} the body of the function {name} is missing: it only throws. Write it, so that the project works as docs/ and the other files under src/ expect. In particular: {said}")
    plan = json.loads((d / "intake.json").read_text())
    p = plan["structured_output"]["proposal"]
    p.update(goal=f"Write the body of {name} in {file}.", scope=f"The function {name} in {file} only.")
    p["deliverables"][0]["description"] = f"The source file with {name} written."
    # A check that fails before the work and passes on both twins: a line of the body that both have.
    before, given = (d / "before").read_text(), (d / "file").read_text()
    text = next(l.strip() for l in lines[body + 1 : end] if len(l.strip()) > 12 and l in given.split("\n") and l.strip() not in before)
    p["criteria"][0].update(check="file_contains", expected=f"The body of {name} is there", text=text)
    (d / "intake.json").write_text(json.dumps(plan) + "\n")
    t.update(function=name, lines=[body + 2, end])
    print(t["id"], t["kind"], file, name, t["lines"])
(OUT / "truth.json").write_text(json.dumps(truth, indent=1) + "\n")
