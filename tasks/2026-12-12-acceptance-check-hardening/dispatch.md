# Dispatch table: acceptance check hardening

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Acceptance guard: refuse `approve` when a reviewed file changed | main session | lead / fable | — | main | `src/engine/checks.ts`, `src/service/decisions.ts`, `src/core/errors.ts`, `test/integration/drill-stale-acceptance.test.ts` | `bun run build && bun run typecheck && bun run test` |
| 2 | Missed defect that no criterion covered | main session | lead / fable | — | main | `src/service/handlers.ts`, `src/core/contracts.ts`, `src/cli/format.ts`, `test/integration/drill-uncovered-defect.test.ts` | `bun run build && bun run typecheck && bun run test` |
| 3 | Baseline before work (planned with migration 4; built without a migration, see `todo.md`, Working notes) | main session | lead / fable | — | main | `src/core/contracts.ts`, `src/engine/`, `src/service/`, `src/store/`, `src/cli/format.ts`, `test/integration/drill-baseline.test.ts`, `test/unit/baseline.test.ts`, `test/unit/claims.test.ts` | `bun run build && bun run typecheck && bun run test` |
| 4 | Independent check of each item before its commit | `dispatch-verifier` | scoped / sonnet | medium | after each of 1–3 | none (read-only) | `bun run build && bun run typecheck && bun run test` |

- Not splitting implementation. Tasks 1–3 overlap in `src/service/decisions.ts`, `src/service/handlers.ts`, `src/core/contracts.ts` and `src/cli/format.ts`, and each decides a public record shape or an error contract, which is judgment work for the main session.
- No task is proposed for `dispatch-expert`.
- No worker edits files, so the table needs no approval gate.

## Outcome

| # | Task | Route taken | Verdict | Retries |
|---|---|---|---|---|
| 1 | Acceptance guard | main session, then `dispatch-verifier` | PASS (3 low findings, handled) | 0 |
| 2 | Missed defect that no criterion covered | main session, then `dispatch-verifier` | PASS (3 low findings, handled) | 0 |
| 3 | Baseline before work | main session, then `dispatch-verifier` | PASS (1 medium, 1 low, handled); the same verifier checked the fix: PASS | 0 |

The full-suite result and what is left are in `todo.md`, Results and Open items.

## Part 2 (after the user decided D1–D6)

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 5 | D1: review one candidate more than once (migration 4, `retry` at the review step and on a pending judgment) | main session | lead / fable | — | main | `src/store/migrations.ts`, `src/engine/engine.ts`, `src/service/`, `src/store/execution.ts`, `src/cli/`, `test/integration/drill-review-again.test.ts`, `test/unit/database.test.ts` | `bun run build && bun run typecheck && bun run test` |
| 6 | Proposal 4: a check that runs a command (registration file, acceptance by digest, runner, review) | main session | lead / fable | — | main | `src/project/checks-file.ts`, `src/store/checks.ts`, `src/engine/command.ts`, `src/engine/registered.ts`, `src/engine/`, `src/service/`, `src/cli/`, `src/core/`, `src/executor/`, `test/integration/drill-command-check.test.ts`, `test/unit/` | `bun run build && bun run typecheck && bun run test` |
| 7 | Proposal 5: standing checks and protected files | main session | lead / fable | — | main | `src/engine/registered.ts`, `src/engine/engine.ts`, `src/core/workspace.ts`, `src/service/decisions.ts`, `test/integration/drill-standing-check.test.ts`, `test/unit/protected-paths.test.ts` | `bun run build && bun run typecheck && bun run test` |
| 8 | D2: spec text | main session | lead / fable | — | main | `docs/vigivela-implementation-spec.md` | read against the code and the tests |
| 9 | Independent check of 5, 6 and 7 | `dispatch-verifier` | scoped / sonnet | medium | after each of 5–7 | none (read-only) | `bun run build && bun run typecheck && bun run test` |

- Not splitting implementation: a migration, behavior that decides what the service executes, and one dependency chain through `src/engine/engine.ts` and `src/core/contracts.ts`.
- No task is proposed for `dispatch-expert`. No worker edits files, so the table needs no approval gate.

### Outcome of Part 2

| # | Task | Route taken | Verdict | Retries |
|---|---|---|---|---|
| 5 | Review one candidate more than once | main session, then `dispatch-verifier` | PASS (3 low findings: one handled by adding `candidate` to each review, two recorded in `todo.md`, Open items C) | 0 |
| 6 | A check that runs a command | main session, then `dispatch-verifier` | FAIL (2 medium, 1 low); fixed in the main session; the same verifier on the fixed tree: PASS (1 low, recorded) | 1 |
| 7 | Standing checks and protected files | main session, then `dispatch-verifier` | FAIL (3 medium, 3 low); fixed in the main session; the same verifier on the fixed tree: PASS (3 low, recorded) | 1 |
| 8 | Spec text | main session | compared sentence by sentence with the code by the verifier of 7, in both rounds; three sentences corrected after the first, one after the second | 1 |

The two verifiers of 6 and 7 worked at the same time, each in its own copy of the final tree, with separate questions. The findings and what was done are in `todo.md`, Results, Part 2.
