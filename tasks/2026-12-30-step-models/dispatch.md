# Who builds what

For the slices of `design.md`, by the `dispatch` skill. **Approved by the user on 2026-12-30** ("照分工表開始動工"). One chain, one working tree (`feature/step-models`, from this branch), so one slice after the other and no parallel batch.

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Both looks at once | main session | default / Opus | session's | main | `src/engine/` (`two-looks.ts`, `engine.ts`, `limit-wait.ts`), `src/store/`, `src/service/login.ts`, their tests, the specification | `bun test test/unit/two-looks.test.ts test/unit/limit-wait.test.ts test/unit/login-exchange.test.ts`, the new drill |
| 2 | A model for the planning | `dispatch-implementer` | scoped / Sonnet | medium | 2 | `src/service/executors.ts`, `src/service/handlers.ts`, `src/executor/`, `src/cli/setup.ts`, `src/web/settings/`, `src/web/words*`, `src/core/contracts.ts`, `src/engine/engine.ts`, their tests, the specification | `bun test test/unit/executors.test.ts test/unit/looks.test.ts test/unit/web-settings.test.ts`, the new drill, the browser walk of `dashboard.test.ts` |
| 3 | More effort first | `dispatch-implementer` | scoped / Sonnet | medium | 3 | `src/engine/` (`ladder.ts`, `claims.ts`, `engine.ts`), `src/executor/`, `src/project/policy-file.ts`, `src/store/`, `src/service/`, `src/cli/`, `src/web/settings/`, their tests, the specification | `bun test test/unit/ladder.test.ts test/unit/policy.test.ts test/unit/looks.test.ts test/unit/claims.test.ts`, the new drill |
| 4 | Clear orders by a lighter model | main session | default / Opus | session's | main | `src/engine/`, `src/executor/brief.ts`, `src/executor/adapter.ts`, `src/core/contracts.ts`, `src/store/`, `src/cli/`, `src/web/`, their tests, the specification | `bun test test/unit/claims.test.ts test/unit/ladder.test.ts test/unit/judging.test.ts test/unit/numbers.test.ts`, the new drill |
| 5 | The stronger model | `dispatch-implementer` | scoped / Sonnet | medium | 5 | `src/engine/`, `src/executor/`, `src/project/skill.md`, `src/cli/`, `src/web/`, their tests, the specification | `bun test test/unit/judging.test.ts test/unit/looks.test.ts test/unit/skill.test.ts`, the new drill |
| 6 | After each slice: a fresh check | `dispatch-verifier` | scoped / Sonnet | medium | after each | none | the slice's commands, `bun run typecheck`, `bun run build` |

- **Split:** no parallel work, since each slice builds on the one before. Handing out 2, 3 and 5 saves the main session's quota, which is the user's standing wish.
- **1 and 4 stay in the main session** because they change what the engine takes for granted (one call an order; what counts as an attempt), where a wrong guess is dear.
- **`dispatch-expert` (Fable):** none proposed.
- **The files are directories where a list would be a guess;** each brief names them exactly after the slice before it is in.
- **When a slice fails its check:** once more by the same worker with more effort, then the main session, then the user is asked.
- **At the end:** both whole suites once, on Linux and on the Mac. Merging into `develop`, a version number and a release are the user's word.
