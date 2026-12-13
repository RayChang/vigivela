# Dispatch table: stage 4, real executors

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Claude Code adapter, executor selection, drills with a stand-in | main session | lead | — | main | `src/executor/`, `src/engine/`, `src/service/`, `src/store/`, `src/cli/`, `src/core/`, `test/` | `bun run test` |
| 2 | Live drill with the real Claude Code | main session | lead | — | main | `scripts/`, `tasks/2026-12-12-real-executors/` | the drill's own report |
| 3 | The wall with a way out to named hosts (stage 1b, Linux) | main session | lead | — | main | `src/engine/`, `src/executor/`, `src/service/server.ts`, `src/cli/format.ts`, `src/core/`, `src/types/`, `scripts/`, `test/`, `package.json` | `bun run test`, and the live drill's own report |
| 4 | Model API adapter and credential reference | main session | lead | — | main | `src/executor/`, `src/engine/`, `src/service/`, `src/store/`, `src/cli/`, `src/core/`, `test/`, `package.json` | `bun run test` |
| 5 | Billing and recovery drills, and the two defects they found | main session | lead | — | main | `src/engine/engine.ts`, `src/executor/`, `src/service/handlers.ts`, `test/` | `bun run test` |
| 7 | Where a key is kept: the key file, the `env` and `command` stores, `init` | main session | lead | — | main | `src/executor/credentials.ts`, `src/project/`, `src/engine/`, `src/service/`, `src/store/projects.ts`, `src/cli/`, `src/core/`, `scripts/live-model-api.ts`, `test/`, `AGENTS.md`, `docs/` | `bun run test` |
| 6 | Independent verification after each slice | `dispatch-verifier` | default | — | after each slice | none | the acceptance criteria of `todo.md` |

Not split: the tasks form a single dependency chain. Tasks 1, 3 and 4 all change the adapter boundary (`src/executor/adapter.ts`) and the call path in `src/engine/engine.ts`, and tasks 3 and 4 need judgment (what the wall may show an agent, where a credential is kept).

No row goes to a worker that edits files, so no approval is waited for. No task is proposed for `dispatch-expert`.

Slices 3 and 4 were verified together by one `dispatch-verifier`, after slice 4: slice 4's drills run both adapters side by side, so they are also a check of slice 3.

Task 7 (slice 5) is not split either: one chain from the store through what an executor is shown to `init`, and what a wall must cover needs judgment. It is verified by one `dispatch-verifier` afterwards.

Verdicts of task 7: `VERDICT: PASS` on the first report; two of its notes were answered with changes, and the same verifier's follow-up check of those changes was `VERDICT: PASS` again. No retry was used. The record is in `todo.md`, "Verification of slice 5".
