# Dispatch table: stage 2, the ladder without a model

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Block records and the report's autonomy part | main session | lead | — | main | `src/core/contracts.ts`, `src/store/`, `src/engine/`, `test/` | `bun run test` |
| 2 | `needsDecision` category and the brief | main session | lead | — | main | `src/executor/`, `src/engine/`, `src/service/`, `test/` | `bun run test` |
| 3 | Rules in force, U8, review-round cap, `no_progress` | main session | lead | — | main | `src/engine/`, `src/service/`, `test/` | `bun run test` |
| 4 | Refusal caps | main session | lead | — | main | `src/engine/`, `test/` | `bun run test` |
| 5 | Timed resume | main session | lead | — | main | `src/engine/`, `src/service/`, `test/` | `bun run test` |
| 6 | Stop conditions | main session | lead | — | main | `src/executor/`, `src/engine/`, `test/` | `bun run test` |
| 7 | CLI, spec and plan text, contract tests | main session | lead | — | main | `src/cli/`, `docs/`, `test/` | `bun run build && bun run typecheck && bun run test` |
| 8 | Independent verification of the whole stage | `dispatch-verifier` | default | — | after 7 | none | the acceptance criteria of `todo.md` |

Not split: the tasks form a single dependency chain. Every one of them changes `src/engine/engine.ts` and the shared record types, and each builds on the block records of task 1.

No row goes to a worker that edits files, so no approval is waited for. No task is proposed for `dispatch-expert`.

## Report

| # | Route taken | Verdict | Retries |
|---|---|---|---|
| 1–7 | main session | acceptance commands pass (`todo.md`, Results) | — |
| 8 | `dispatch-verifier`, five fresh runs | `VERDICT: PASS` each time | The fixes that followed each report were made in the main session and verified by the next run; the worker that wrote the code never verified it |
