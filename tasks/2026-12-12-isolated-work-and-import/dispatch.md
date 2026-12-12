# Dispatch table: isolated work and import

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Amend the PRD, the spec and the plan (design §14.1) | main session | lead / fable | — | main | `docs/` | the sentences of design §14.1 are in the documents |
| 2 | S1 import with strict scope | main session | lead / fable | — | main | `src/engine/workcopy.ts`, `src/engine/engine.ts`, `src/engine/registered.ts`, `src/executor/`, `src/store/`, `src/core/contracts.ts`, `src/cli/format.ts`, `src/service/server.ts`, `test/`, `docs/vigivela-implementation-spec.md` | `todo.md`, acceptance criteria 1–9 |
| 3 | Independent check of S1 | `dispatch-verifier`, fresh context | default / sonnet | — | after 2 | none (read-only) | `VERDICT: PASS` on criteria 1–9 |
| 3b | Independent check of the fix for the defect of row 3 | `dispatch-verifier`, fresh context | default / sonnet | — | after 3 | none (read-only) | `VERDICT: PASS` on criteria 10–11 and the full suite |
| 4 | S2 control token | main session | lead / fable | — | main | `src/service/control.ts`, `src/service/server.ts`, `src/service/decisions.ts`, `src/client/client.ts`, `src/cli/main.ts`, `src/core/protocol.ts`, `src/core/paths.ts`, `src/store/`, `test/`, `docs/vigivela-implementation-spec.md` | `todo.md`, acceptance criteria 13–16 and the full suite |
| 4b | Independent check of S2 and of the last change of S1 | `dispatch-verifier`, fresh context | default / sonnet | — | after 4 | none (read-only) | `VERDICT: PASS` on criteria 12–16 and the full suite |
| 5 | S3 walls: the experiment (run with the user's permission), the wall, executor processes and checks behind it | main session | lead / fable | — | main | `src/engine/wall.ts`, `src/engine/engine.ts`, `src/engine/workcopy.ts`, `src/engine/command.ts`, `src/executor/process.ts`, `src/service/server.ts`, `src/core/protocol.ts`, `src/cli/format.ts`, `test/`, `docs/`, `tasks/2026-12-12-isolated-work-and-import/spike/` | `todo.md`, acceptance criteria 17–26 and the full suite |
| 5b | Independent check of S3 | `dispatch-verifier`, fresh context | default / sonnet | — | after 5 | none (read-only) | `VERDICT: PASS` on criteria 17–26 and the full suite |
| 5c | Independent check of the fixes for the findings of row 5b | `dispatch-verifier`, fresh context | default / sonnet | — | after 5b | none (read-only) | `VERDICT: PASS` on criteria 27–28 and the full suite |

- Not splitting: the slices form one dependency chain through `src/engine/engine.ts`, and each is judgment work on the write path.
- No task is proposed for `dispatch-expert`. No worker edits files, so the table needs no approval gate.

## Outcome

| # | Route taken | Verdict | Retries |
|---|---|---|---|
| 1 | main session | done (commit `7d24e0a`) | — |
| 2 | main session | done after the fix of row 3's finding | — |
| 3 | `dispatch-verifier` | FAIL: one defect (an unreadable directory in the work copy left the order `running` for good) | fixed in the main session, red first |
| 3b | `dispatch-verifier` | PASS; one should-fix finding (a crash window between the import record and the block) and one note, both fixed in the main session, red first; that last change is to be read again in the check of row 4 | — |
| 4 | main session | done | — |
| 4b | `dispatch-verifier` | PASS; no must-fix or should-fix finding, three notes recorded in `todo.md` Results | — |
| 5 | main session | done | — |
| 5b | `dispatch-verifier` | PASS; two should-fix findings (a program path outside the project was shown behind the wall; no test for a link to a program outside) and two notes, all fixed in the main session, red first | — |
| 5c | `dispatch-verifier` | PASS; no must-fix or should-fix finding, three notes recorded in `todo.md` Results | — |

Full suite after the last change, run in the main session: `bun run build`, `bun run typecheck`, `bun run test` → 178 pass, 0 fail, 36 files.
