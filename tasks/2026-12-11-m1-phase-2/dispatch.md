# Dispatch table: M1 phase 2

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1–7 | Contracts, migration 2, checkpointer, scripted executor, engine skeleton, `reply`, compatibility test | main session | default / opus | — | main | `src/`, `test/`, `scripts/`, `package.json` | `bun run test` (compatibility test, conformance script) |
| 8–12 | Approve, execute, review, close, remaining decisions | main session | default / opus | — | main | `src/engine/`, `src/service/`, `src/store/`, `src/cli/`, `src/core/` | `bun run build && bun run typecheck && bun run test` |
| 13–14 | Drill integration tests | main session | default / opus | — | main | `test/integration/` | `bun run test` |
| 15 | Independent check of the phase 2 gate | `dispatch-verifier` | scoped / sonnet | medium | after 14 | none (read-only) | `bun run build && bun run typecheck && bun run test` |

- Not splitting implementation. The user set the order (compatibility test first, then the generic flow), which makes one dependency chain: every later task builds on the engine, the transition path and the executor boundary. The leaf modules that could have run in parallel (checkpointer, scripted executor, review checks, usage summary) either sit on the critical path of the compatibility test or are small and tied to engine semantics that were still being decided.
- No task is proposed for `dispatch-expert`.
- No worker edits files, so the table needs no approval gate.
