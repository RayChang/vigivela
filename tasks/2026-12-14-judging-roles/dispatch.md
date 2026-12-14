# Dispatch table: stage 5, judging roles

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | The roles at the boundary, `role_calls`, usage phases | main session | lead | — | main | `src/executor/`, `src/core/contracts.ts`, `src/store/`, `src/engine/`, `test/` | `bun run test` |
| 2 | The resolver at `unblock`, the budget extension | main session | lead | — | main | `src/engine/`, `src/project/policy-file.ts`, `src/service/`, `test/` | `bun run test` |
| 3 | The evaluator judges at `accept` | main session | lead | — | main | `src/engine/`, `src/service/`, `src/store/`, `test/` | `bun run test` |
| 4 | The contract before work (`negotiate`) | main session | lead | — | main | `src/engine/`, `src/core/contracts.ts`, `test/` | `bun run test` |
| 5 | The arbiter at `change` | main session | lead | — | main | `src/engine/`, `src/service/`, `test/` | `bun run test` |
| 6 | Holdout checks | main session | lead | — | main | `src/project/checks-file.ts`, `src/engine/`, `src/executor/`, `test/` | `bun run test` |
| 7 | Canaries and the sampled audit | main session | lead | — | main | `src/engine/`, `src/service/`, `src/store/`, `src/cli/`, `test/` | `bun run test` |
| 8 | The `clarify` gate | main session | lead | — | main | `src/engine/`, `src/service/`, `test/` | `bun run test` |
| 9 | The roles of the real executors, with stand-ins | main session | lead | — | main | `src/executor/`, `test/` | `bun run test` |
| 10 | Output, spec and plan text, contract tests | main session | lead | — | main | `src/cli/`, `docs/`, `test/` | `bun run build && bun run typecheck && bun run test` |
| 11 | Independent verification of the whole stage | `dispatch-verifier` | default | — | after 10 | none | the acceptance criteria of `todo.md` |

Not split: the tasks form a single dependency chain. Each builds on the role types and records of task 1, and tasks 2 to 8 all change `src/engine/engine.ts`, the policy parser and the shared record types.

No row goes to a worker that edits files, so no approval is waited for. No task is proposed for `dispatch-expert`.
