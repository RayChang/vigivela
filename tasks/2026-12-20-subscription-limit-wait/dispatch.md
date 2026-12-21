# Dispatch of slice 3 (the exact time)

Proposed on 2026-12-21. Section 4 of `spec.md` (as of `103d329`) is the brief's source; a fresh reader passed it on its second reading.

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Read the stream: a handler of standard output's lines (`SpawnOptions`, `startChild`, the engine's spawn), `stream-json --verbose` for every call but the renewal, the reader keeps the last result and the last refusing event, `passes.until` from `resetsAt`, `credits_required`, the error quotes standard error only; the stand-in writes a stream. Tests first, red run reported | dispatch-implementer | default (Sonnet) | default | 1 | `src/executor/process.ts`, `src/executor/adapter.ts`, `src/executor/roles.ts`, `src/engine/engine.ts` (the spawn only), `src/executor/claude-code.ts`, `test/helpers/fake-claude.ts`, `test/unit/{process,claude-code,fake-claude}.test.ts`, `test/integration/drill-{claude-code,claude-code-roles,tryout}.test.ts` | `bun run typecheck`; `bun test` of the three unit files; `bun run build` and the three drills |
| 2 | Verify 1 | dispatch-verifier | default | default | after 1 | none | as 1 |
| 3 | The engine's rule of the time: the time it takes, `k`, the next try, the eight days, only the taken time written, the words for a person and for `shadow`. Tests first, red run reported | dispatch-implementer | default (Sonnet) | default | 2 | `src/engine/limit-wait.ts`, `src/engine/engine.ts` (the wait and the resume), `src/service/handlers.ts`, `test/unit/limit-wait.test.ts`, `test/integration/drill-limit-wait.test.ts` | `bun run typecheck`; `bun test test/unit/limit-wait.test.ts`; `bun run build` and `drill-limit-wait`, `drill-limit-roles` |
| 4 | Verify 3 | dispatch-verifier | default | default | after 3 | none | as 3 |
| 5 | Documents (S1's sentence of slice 3, S4, the KB), the whole suite on Linux and on the Mac, push scan | main | lead | | main | `docs/`, `kb/`, `tasks/` | whole suite 0 fail on both machines |

Split: yes, in two tasks one after the other (both touch `engine.ts` and share one built executable), to save the lead's tokens as the user asked on 2026-12-14. No task is proposed for `dispatch-expert`.
