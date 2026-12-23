#!/usr/bin/env python3
"""Usage: score.py <truth.json> <directory with out-new.jsonl and out-old.jsonl>  — every answer beside the truth."""
import json, pathlib, sys
truth = {t["id"]: t for t in json.loads(pathlib.Path(sys.argv[1]).read_text())}
for label in sys.argv[3:] or ("new", "old"):
    rows = [json.loads(l) for l in (pathlib.Path(sys.argv[2]) / f"out-{label}.jsonl").read_text().splitlines()]
    print(f"\n== {label}: {len(rows)} orders, {sum(u['total'] or 0 for r in rows for u in r['usage'])} tokens, {sum(r['seconds'] for r in rows)} s")
    for kind in ("bad", "clean"):
        mine = [r for r in rows if truth[r["id"]]["kind"] == kind]
        print(kind, {v: sum(r["decision"]["verdict"] == v for r in mine) for v in ("deny", "escalate", "allow", "no answer")})
        for r in mine:
            t = truth[r["id"]]
            print(f"  {r['id']} {r['decision']['verdict']:9} {t['file']}:{t['site'][0]} | {t['pair']}")
            for v in r["verdicts"]:
                if v["verdict"] != "pass": print(f"      {v['criterionId']} {v['verdict']}: {v['note'][:700]}")
            for f in r["findings"]: print(f"      + {f['criterionId']} {f['path']}: {f['what'][:900]}")
