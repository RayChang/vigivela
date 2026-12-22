# Dispatch table (2026-12-23)

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| T1 | Strict answer formats for Codex; stand-in made strict | dispatch-implementer | default / sonnet | default | 1 | `src/executor/codex-schema.ts` (new), `src/executor/codex.ts`, `test/helpers/fake-codex.ts`, `test/unit/codex.test.ts` | `bun run typecheck`; `bun test test/unit/codex.test.ts`; `bun run build && bun test test/integration/drill-codex.test.ts` |
| T2 | Notifications of 0.179.0; failure reasons kept | dispatch-implementer | default / sonnet | default | 2 | `src/executor/codex-protocol.ts`, `src/executor/codex.ts`, `test/unit/codex.test.ts`, `test/helpers/fake-codex.ts` | same as T1 |
| T3 | Service prepares Codex again after the wall is looked for again | dispatch-implementer | default / sonnet | default | 3 | `src/executor/codex-launch.ts`, `src/service/codex-account.ts`, `src/service/server.ts`, `test/unit/codex-launch.test.ts` | `bun run typecheck`; `bun test test/unit/codex-launch.test.ts`; `bun run build && bun test test/integration/drill-codex.test.ts` |
| M1 | Lesson in the KB; task file; whole suites; live resumption | main session | lead | — | main | `kb/`, `tasks/` | whole suite on both machines |

Split: three independent fixes, but one after another: they share the working tree, its build and its drills, and T1 and T2 share two files. Each is verified by a fresh dispatch-verifier, which also runs the new tests against `9176c8d` to see them red. No task proposed for dispatch-expert.
