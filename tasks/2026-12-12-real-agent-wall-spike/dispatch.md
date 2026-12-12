# Dispatch table: a real agent behind three kinds of wall

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Read the documentation of the two ready-made sandboxes | main session | lead / fable | — | main | none | sources listed in `todo.md` |
| 2 | Sample project, probe, runner; run the four ways | main session | lead / fable | — | main | `tasks/2026-12-12-real-agent-wall-spike/spike/` | `todo.md`, acceptance criteria 1, 3, 4 |
| 3 | Forwarder: a key kept outside the wall | main session | lead / fable | — | main | the same folder | `todo.md`, acceptance criterion 2 |
| 4 | Record the findings: task files, memo, KB | main session | lead / fable | — | main | `tasks/`, `kb/` | KB lint: 0 errors |

- Not splitting: one chain; each step depends on what the one before showed.
- No worker edits files, so the table needs no approval gate. No task is proposed for `dispatch-expert`.

## Outcome

| # | Route taken | Verdict | Retries |
|---|---|---|---|
| 1 | main session | done | — |
| 2 | main session | done; the first runner was refused by the session's safety check and was made narrower (the user's settings stay in force, the probe looks only at stand-ins) | 1 |
| 3 | main session | done | — |
| 4 | main session | done | — |

No verifier was dispatched: no product code changed. `todo.md`, Results, says how to repeat the runs.
