# Dispatch table

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| M1 | Causes, probes, the design of the fix, the task file | main session | lead / Fable 5.2 | session | main (done) | `tasks/2026-12-14-flaky-lock-and-bridge-tests/` | — |
| T1 | The bridge test waits until exactly one process carries each socket's argument before it calls `endLeftoverBridges`; the test in a loop under CPU load, before and after | `dispatch-implementer` | scoped / Sonnet 5.5 | medium | 1 | `test/unit/sandbox-runtime.test.ts` | `bun test --timeout 30000 test/unit/sandbox-runtime.test.ts`: 0 fail; 150 runs of the one test under load: 0 fail; `bun run typecheck` |
| T2 | A unit test of the lock, seen red against `BEGIN EXCLUSIVE`; then `BEGIN IMMEDIATE` in the lock | `dispatch-implementer` | scoped / Sonnet 5.5 | medium | 2 (alone: it edits `src/` and rebuilds) | `src/service/lock.ts`, new `test/unit/lock.test.ts`, new `test/helpers/lock-holder.ts` | `bun test --timeout 30000 test/unit/lock.test.ts`: 0 fail; `bun run build`; `bun run typecheck`; `bun test --timeout 30000 test/integration/service.test.ts`: 5 pass |
| V | Independent verification after each batch | `dispatch-verifier` | scoped / Sonnet 5.5 | medium | after 1 and after 2 | none | `VERDICT: PASS` |
| M2 | The KB page of the single instance and the lesson; the full suite; Results; commits | main session | lead / Fable 5.2 | session | main (after batch 2) | `kb/wiki/`, `tasks/2026-12-14-flaky-lock-and-bridge-tests/todo.md` | `bun run build`, `bun run typecheck`, `bun run test` |

- Splitting: yes. T1 and T2 touch different files and do not depend on each other. They run one after the other, not together: T1's loop loads every core on purpose, and T2 runs tests of the service's start that are sensitive to timing.
- No task is proposed for `dispatch-expert`. The choice of the lock statement is made in the main session (todo.md, Decisions) and both tasks are small and exact.
- Not done on this machine: the race of the lock shows on a Mac and not here, so the last check of T2 (the service tests in a loop) waits for a run on the Mac.
