# Dispatch table

Re-planned on 2026-12-14 at the user's request to delegate as much as possible. The first table kept tasks 1 to 5 in the main session as one chain. With the Mac wall now running (the service reports `wall: in force (sandbox runtime)` on the Mac), several pieces have become independent of each other and of the wall's design.

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| S1 | Run the listed drills and the wall unit tests on the Mac with `srt` against the current build; sort each failure into Linux-only test mechanics, Mac wall behaviour, or other | `dispatch-scout` | Haiku 5.5 | — | 0 (read-only, now) | none | report |
| T1 | The terminal tests run on a Mac (BSD `script`) | `dispatch-implementer` | scoped / Sonnet 5.5 | medium | 1 | `test/helpers/harness.ts` | `bun test test/integration/init.test.ts test/integration/drill-command-check.test.ts -t terminal`: 0 fail, 0 skip; `bun run typecheck` |
| T2 | No test reaches the user's keychain on a Mac: a stand-in `security` that records each call, first on the PATH the test gives | `dispatch-implementer` | scoped / Sonnet 5.5 | medium | 1 | `test/unit/credentials.test.ts`, `test/integration/drill-model-api.test.ts`, `test/helpers/model.ts`, new `test/helpers/fake-security.ts` | the keychain tests in both files pass and assert that the stand-in answered; `bun run typecheck` |
| M1 | The Mac wall fixes that S1 points to; decisions and residuals in `todo.md` | main session | default / Opus 5.5 | session | main (after batch 1) | `src/engine/sandbox-runtime.ts`, `src/engine/wall.ts`, `tasks/2026-12-14-mac-wall-engine/todo.md` | `bun run build`, `bun run typecheck`, the drills S1 found failing for wall reasons |
| T3a | Mac branches in the test mechanics of drill-walls, drill-sandbox-runtime and the two wall unit tests (`/proc`, `setsid`, the bubblewrap engine, bridges) | `dispatch-implementer` | scoped / Sonnet 5.5 | medium | 2 | `test/integration/drill-walls.test.ts`, `test/integration/drill-sandbox-runtime.test.ts`, `test/unit/sandbox-runtime.test.ts`, `test/unit/wall.test.ts` | these files pass on the Mac; the Linux assertions are unchanged |
| T3c | The same for drill-claude-code, drill-key-file and live-script | `dispatch-implementer` | scoped / Sonnet 5.5 | medium | 2 | `test/integration/drill-claude-code.test.ts`, `test/integration/drill-key-file.test.ts`, `test/integration/live-script.test.ts`, `test/helpers/claude.ts` | these files pass on the Mac; the Linux assertions are unchanged |
| T4 | Names in another case (`.vigivela/secrets` against S57–S66): red-first tests, then compare names as the file system does on a Mac | `dispatch-implementer` | scoped / Sonnet 5.5 | medium | 3 (alone: it edits `src/`) | `src/project/secrets.ts`, the `src/` files that compare against it, their unit tests | the new tests went red before the fix and pass after it; `bun run typecheck`; `bun run build`; the unit tests |
| M2 | New drills: the keychain, leftovers in 3 cases, scratch, the real agent's login | main session | default / Opus 5.5 | session | main (after batch 3) | new `test/integration/drill-mac-wall.test.ts`, `test/helpers/fake-claude.ts`, the code each fix touches | each seen red, then green |
| T5 | Mutation pairs: remove each protection once and record which named drill fails | `dispatch-implementer` | scoped / Sonnet 5.5 | medium | 4 (alone) | `src/` while it runs; none kept | the table of mutations and failing drills; `git diff --exit-code src` at the end |
| V | Independent verification after each batch that edits files, and at the end | `dispatch-verifier` | scoped / Sonnet 5.5 | medium | after 1, 2, 3, 4 and at the end | none | `VERDICT: PASS` |

- S1 done (todo.md, "What the trials found"): drill-executor-process, drill-ladder, drill-policy, drill-import-scope and drill-billing-recovery already pass on the Mac; drill-command-check fails only in its terminal test (T1); drill-standing-check fails only where a name in another case gets through (T4's red test). So T3b is dropped and T3a and T3c take the files that still fail.
- Splitting: yes. T1 and T2 are independent of each other and of the wall. T3a to T3c are separate files. Batches that edit `src/` run alone, because an edit to `src/` makes `dist/vigivela` older than `src/`, and then the integration tests of the other workers refuse to run.
- Workers in a batch run no `bun run build`. The main session builds before the batch and edits nothing in `src/` while the batch runs. No worker changes what a drill asserts on Linux; a failure caused by the wall comes back as `STATUS: BLOCKED` with its evidence.
- No task is proposed for `dispatch-expert`. The wall's design, the residuals and the new drills stay in the main session, because they need judgment about what a Mac may show.

## Linux check (2026-12-14, on the Linux machine)

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| L1 | `bun install`, `bun run build`, `bun run typecheck` on the branch and on develop | main session | lead / Fable 5.2 | session | main | none | each exits 0 |
| L2 | `bun run test` on the branch, then on develop, with the output kept in files | main session | lead / Fable 5.2 | session | main | none | the branch exits 0 |
| L3 | Compare the two runs test by test (a script over the reports) | main session | lead / Fable 5.2 | session | main | none | no test that passes on develop fails or is skipped on the branch |
| L4 | Read the output of a failure, if any | `dispatch-scout` | Haiku 5.5 | — | after L2 | none | report |
| L5 | Record the results in `todo.md` | main session | lead / Fable 5.2 | session | main | `tasks/2026-12-14-mac-wall-engine/todo.md`, this file | — |
| L6 | Read the 51 lines removed from existing tests against what replaced them, on the Linux path | `dispatch-verifier` | scoped / Sonnet 5.5 | medium | after L3 (read-only) | none | `bun run typecheck`; the four unit test files of the walls and the stores; each line the same on Linux, or named |

- Splitting: no. The tasks are one chain, and no row goes to a worker that edits files. The suites run from scripts whose output goes to files, so the main session reads only the totals and the comparison.
- L4 was not needed as a worker: the one failure printed a single assertion, which the main session read and traced (todo.md, Results, "Linux check").
- L6 was added after the user decided open item 5: a passing suite does not show that an assertion still checks as much. Its verdict and the four differences it named are in todo.md, Results, "Linux check".
