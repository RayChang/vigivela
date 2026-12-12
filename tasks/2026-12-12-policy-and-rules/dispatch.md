# Dispatch table: stage 3, the owner's rules

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | The policy file, its acceptance, the rules in force | main session | lead | — | main | `src/project/`, `src/store/`, `src/service/`, `src/cli/`, `src/engine/ladder.ts`, `test/` | `bun run test` |
| 2 | System decisions and `shadow` at `resume` | main session | lead | — | main | `src/store/`, `src/engine/`, `test/` | `bun run test` |
| 3 | The `start` gate: admission, `standing_policy`, ceilings | main session | lead | — | main | `src/engine/`, `src/service/`, `src/core/contracts.ts`, `test/` | `bun run test` |
| 4 | The `change` gate: the autonomous change by rule | main session | lead | — | main | `src/engine/`, `src/service/`, `test/` | `bun run test` |
| 5 | The basic policy that ships with Vigivela | main session | lead | — | main | `src/project/`, `src/service/`, `src/cli/`, `test/` | `bun run test` |
| 6 | Output, spec and plan text, contract tests | main session | lead | — | main | `src/cli/`, `docs/`, `test/` | `bun run build && bun run typecheck && bun run test` |
| 7 | Independent verification of the whole stage | `dispatch-verifier` | default | — | after 6 | none | the acceptance criteria of `todo.md` |

Not split: the tasks form a single dependency chain. Each builds on the policy records of task 1, and tasks 2 to 4 all change `src/engine/engine.ts` and the shared record types.

No row goes to a worker that edits files, so no approval is waited for. No task is proposed for `dispatch-expert`.
