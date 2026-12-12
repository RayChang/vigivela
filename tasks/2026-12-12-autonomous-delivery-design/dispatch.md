# Dispatch table: autonomous delivery design

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Read professional practice from the primary pages | reading workers (web fetch) | — | — | before 2 | none (read-only) | the quoted sentences are on the pages |
| 2 | Write the design | main session | lead / fable | — | main | `tasks/2026-12-12-autonomous-delivery-design/design.md` | `todo.md`, acceptance criteria 1–3 |
| 3 | Independent review of the draft against the spec, the PRD and the code | general-purpose agent, fresh context | — | — | after 2 | none (read-only) | a list of findings, each with the place it rests on |
| 4 | Apply the findings; write the task file and the reading version | main session | lead / fable | — | main | this folder; `tasks/2026-12-12-acceptance-check-hardening/todo.md` (Open items B); `kb/wiki/lessons/acceptance-hardening.md` | `todo.md`, acceptance criteria 4–6 |

- Not splitting: one document from one line of reasoning, and every part of it is judgment work.
- No task is proposed for `dispatch-expert`. No worker edits files, so the table needs no approval gate.
- The review went to a general-purpose agent and not to `dispatch-verifier`: that worker re-runs acceptance commands on a diff, and a design has none.

## Outcome

| # | Task | Route taken | Verdict | Retries |
|---|---|---|---|---|
| 1 | Primary pages | two reading workers | five pages read, claims confirmed with quotes | 0 |
| 2 | Design | main session | written | 0 |
| 3 | Independent review | general-purpose agent | eleven findings | 0 |
| 4 | Findings, task file, reading version | main session | all eleven applied (`todo.md`, Results) | 0 |

No build, typecheck or test was run: no file they read changed (`todo.md`, Results).
