# Dispatch table: the blind-judge experiment

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Build the cases: sample, twins, arms, steered cases | main session | lead | — | main | `tasks/2026-12-12-blind-judge-spike/spike/build_cases.py` | Acceptance criteria 1 and 2 of `todo.md` |
| 2 | Run the judges | main session | lead | — | main | `tasks/2026-12-12-blind-judge-spike/spike/run_judge.py`, `spike/verdicts-*.jsonl` | Acceptance criterion 3 |
| 3 | Count and write up | main session | lead | — | main | `tasks/2026-12-12-blind-judge-spike/spike/score.py`, `spike/results.md`, `todo.md` | Acceptance criterion 4 |
| 4 | Independent recount and check of blindness | `dispatch-verifier` | default | — | after 3 | none | Acceptance criteria 1, 2, 3 and 5 |

Not split: one dependency chain (the cases, then the verdicts, then the counts), and every step needs judgment about what the experiment may claim.

No row goes to a worker that edits files, so no approval is waited for. No task is proposed for `dispatch-expert`.

The judges of the experiment are not dispatch workers: they are calls of the `claude` program made by `run_judge.py`, with no tools and no access to files.
