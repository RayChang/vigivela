# Dispatch table: acceptance check hardening

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Acceptance guard: refuse `approve` when a reviewed file changed | main session | lead / fable | — | main | `src/engine/checks.ts`, `src/service/decisions.ts`, `src/core/errors.ts`, `test/integration/drill-stale-acceptance.test.ts` | `bun run build && bun run typecheck && bun run test` |
| 2 | Missed defect that no criterion covered | main session | lead / fable | — | main | `src/service/handlers.ts`, `src/core/contracts.ts`, `src/cli/format.ts`, `test/integration/drill-uncovered-defect.test.ts` | `bun run build && bun run typecheck && bun run test` |
| 3 | Baseline before work, with migration 4 | main session | lead / fable | — | main | `src/core/contracts.ts`, `src/engine/`, `src/service/`, `src/store/`, `src/cli/format.ts`, `test/integration/drill-baseline.test.ts`, `test/unit/database.test.ts` | `bun run build && bun run typecheck && bun run test` |
| 4 | Independent check of each item before its commit | `dispatch-verifier` | scoped / sonnet | medium | after each of 1–3 | none (read-only) | `bun run build && bun run typecheck && bun run test` |

- Not splitting implementation. Tasks 1–3 overlap in `src/service/decisions.ts`, `src/service/handlers.ts`, `src/core/contracts.ts` and `src/cli/format.ts`, and each decides a public record shape or an error contract, which is judgment work for the main session.
- No task is proposed for `dispatch-expert`.
- No worker edits files, so the table needs no approval gate.
