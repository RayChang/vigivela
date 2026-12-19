# Dispatch: the usage record

From `spec.md`. **Waiting for the user's approval**; no worker that edits files starts before it.

The tasks build on one another and share files, so they run one after another, one file-editing worker at a time in this worktree. Each writes its tests first and keeps the red run's output.

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | **The record.** The types of section 3, the shared reading function, migration 21, the store's writer and reader, entries stored as JSON, the scripted executor, `cut_short`. Criteria 4 and 10 | `dispatch-implementer` | scoped / sonnet | high | 1 | `src/core/contracts.ts`, `src/store/{migrations,engine,tryouts,login-holds}.ts`, `src/executor/{adapter,roles,scripted}.ts`, `src/engine/engine.ts` (the two records of a call cut short), `src/executor/{claude-code,model-api}.ts` (only null in the new fields where an entry is made, so that the types hold), tests under `test/unit/` (`database.test.ts` pins the table's columns), `test/contract/tryout.test.ts`, and literals of `UsageEntry` in existing tests | `bun run build`, `bun run typecheck`, `bun test --timeout 30000 test/unit test/contract`, `bun test --timeout 30000 test/integration/drill-usage.test.ts` |
| 2 | **The two adapters.** Claude Code's result and the model API's answers into the fields; the missing records of section 4, red first. The stand-in writes the new fields. Criteria 1 to 3 and 5 to 9 | `dispatch-implementer` | scoped / sonnet | high | 2 | `src/executor/{claude-code,model-api}.ts`, `test/helpers/fake-claude.ts`, the model API's stand-in, `test/unit/{claude-code,model-api,roles,fake-claude}.test.ts`, the integration drills of both executors and of the canaries, `test/integration/contract-executors.test.ts` | `bun run build`, `bun run typecheck`, `bun test --timeout 30000 test/unit`, and the drills it changes |
| 3 | **The report.** `summarizeUsage`, the stored report of an earlier version, the lines of section 5. Criteria 10 (reports) and 11 | `dispatch-implementer` | scoped / sonnet | medium | 3 | `src/core/contracts.ts`, `src/engine/usage.ts`, `src/store/execution.ts`, `src/cli/format.ts`, `test/unit/{usage,format}.test.ts`, `test/integration/{drill-usage,drill-clarify}.test.ts` | `bun run build`, `bun run typecheck`, `bun test --timeout 30000 test/unit test/contract`, the two drills |
| 4 | Each of tasks 1 to 3, checked after it by someone who did not write it | `dispatch-verifier` | scoped / sonnet | medium | after each | none | that task's commands → `VERDICT: PASS` |
| 5 | The maintained specification (S1 to S4), the knowledge base, the criteria one by one, the whole suite, Results | main session | session | session | after 4 | `docs/vigivela-implementation-spec.md`, `kb/wiki/`, this folder | `bun run build`, `bun run typecheck`, `bun run test` |

Why workers although the tasks form a chain: the user asked on earlier work that coding and checking go to cheaper models, with the design, the briefs, the reviews and the commits in the main session. The migration only adds columns, so it is not a task for `dispatch-expert`; none is proposed.

If a task fails: the same worker again with the verifier's defects, then the main session with a verifier, then the user is asked.
