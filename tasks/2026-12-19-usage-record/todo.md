# The usage record (plan item A1)

Branch `feature/usage-record-models`, worktree `.worktrees/feature-usage-record-models`, from `develop` `d01818d`. The specification is `spec.md` in this folder; the dispatch table is `dispatch.md`.

## Decisions

- **D1. Begin.** The user agreed on 2026-12-19 ("好") to push the plan and begin this specification (D7 of the plan). Writing code is a separate yes, asked with the specification.
- **D2. Build it.** Asked whether to add the sentences of section 7 to the maintained specification and start writing the code, the repair of the missing records included, the user answered "go" on 2026-12-19. The question said that cheaper models write and check the code with the main session in charge, so this also approves `dispatch.md`. Merging is asked again.

## Checklist

- [x] Read every reader and writer of usage records and the sentences of the maintained specification on usage
- [x] Probe what a call stopped at its time limit leaves
- [x] Write the specification
- [x] A fresh reader checks it against the plan, the maintained specification and the code; every finding answered
- [x] The user agrees to the specification, to section 7 and to the dispatch table
- [x] Build, task by task, each checked by someone who did not write it
- [x] Change `docs/vigivela-implementation-spec.md` (S1 to S4)
- [x] The knowledge base
- [x] Criteria 1 to 12 one by one; the whole suite
- [ ] Ask before merging

## Working notes

- Commands so far, documents only: `bun install --frozen-lockfile`, `bun run build`, and the probe, a temporary copy of `test/integration/drill-claude-code-roles.test.ts` that printed `usage_records` (run with `-t 'the time limit of the executor covers a role call'` and `--timeout 30000`, removed afterwards). Output: one record, `claude-code:intake:r1:1`, 3250 tokens; the role call `negotiate` stands as `error` with no usage record.
- `src/executor/openai-responses.ts` is a client for another provider that nothing imports yet, and it makes no usage entry, so it is outside this task. Whoever makes it an executor fills the new fields then: it already returns the model that answered and tells `none` from `unknown` usage.
- The whole suite takes about 34 minutes here. A run before the first change was started and stopped again: `src/`, `test/` and `scripts/` are those of `develop` at `d01818d`. A failure met later is compared by running that test on a checkout of `d01818d`.
- `bun test` on one file needs `--timeout 30000`, as the suite's own script has; with the default of 5 s the drill fails.
- Claude Code's documentation (Agent SDK, cost tracking and ResultMessage, read 2026-12-19): `usage` covers the top-level loop only, `modelUsage` every model call made through the query pipeline, compaction included; it is called an estimate. Result subtypes: `success`, `error_during_execution`, `error_max_turns`, `error_max_budget_usd`, `error_max_structured_output_retries`.

## Conformance check

First reader, 2026-12-19, fresh context, read-only: FAIL with four defects and six notes. It found no drift, and every anchor and cited sentence right.

1. *Defect.* How the entries of stopped calls travel was not said; by the callback, a stop of the service would count a call twice. They travel in the returned usage only. The reader's other half, that a canary run counts callbacks only, does not hold: it counts the returned usage as well (`src/engine/engine.ts` L4681).
2. *Defect.* Required or optional fields was open, and task 1 could not pass the type check. Required and nullable; task 1 gets the literals in the two adapters.
3. *Defect.* What else a stopped call's entry holds was open. Said.
4. *Defect.* A result without `subtype` had no end kind, and criterion 2 met a failed call. The order of the rows is said, and the criterion keeps `subtype`.
5. *Notes.* The provider's error leaves no entry (said, Open item 4); the judge's first run and the correction run are named in criterion 5; a bad name, masking and unnamed attempts are settled; "already asks for it" is softened; the files of two tests are named in the dispatch table.

Second pass, the same reader on the changes: PASS. It agreed that the canary run counts returned usage. Taken: the wording of the `error` row, and a sentence on the judge's second run in section 6. Its edge case, an adapter that throws and so loses what it would have returned, is Open item 5.

## Open items

1. **The order's total may be too low.** It comes from the result's `usage`, which leaves the program's internal calls out, where `modelUsage` has them. Recommended: keep the total as it is, read both in the one live check (E5), and decide with the difference in hand. No limit depends on it as long as the token ceiling is set aside. **Seen on 2026-12-19** (`tasks/2026-12-19-live-usage-check/todo.md`): in six small runs the two were equal to the token and only one model was named. The total stays as it is.
2. **A cancelled order's report is written at once**, while a call may still be under way, so that call is not in the report (read from `buildReport` and `closeOrder` in `src/engine/report.ts`; not run). The record itself arrives after the report. Recommended: leave it; the report of a cancelled order is not used for measures, and B1 reads the records.
3. **Names of models can vary for one model** (an alias, a suffix, a provider's own ID). They are stored as given. Recommended: decide on a common name in B2, where models are compared. The real program also gives each model a `canonicalModel` (2026-12-19).
4. **A model API request that ends in the provider's error leaves no entry**, and one that broke off in the middle may have been charged. Recommended: leave it; nothing says what it used, and recording every refused request as unknown would make the total unknown for orders that only met a busy service.
5. **An adapter that throws** leaves no entry for the run it was in, because the engine's `catch` records an error without usage. Both adapters return their failures, so it takes a fault in the adapter itself. Recommended: leave it.
6. **Masking a long unbroken text holds the service up** (older than this task). `masked` in `src/executor/masking.ts` looks for addresses with a pattern whose time grows with the square of the text: 20 000 letters take 0.9 s and 80 000 take 14.6 s on this machine, and the service does nothing else meanwhile. A kept answer is masked whole before it is cut (the unit test "a kept answer is masked, and cut at 65 536 characters" takes 22 s for it, and went over its 30 s limit in one run beside others). It needs a long text with no space or sign in it, so it is rare. Fixed in `tasks/2026-12-19-slow-answer-masking/`.

## Build

- **Task 1, the record.** Written by a worker, read by the main session, checked by a verifier that did not write it: PASS, no defect. Two departures. The worker wrote the code before the tests, so its red run was made afterwards by breaking the code (4 of 12 new tests failed). The end kind of a role's call cut short had no test of its own; one assertion was added to `test/integration/drill-negotiate.test.ts` and seen red without the code. Taken from the verifier's notes: turns and duration are also made good when they are read from the store. Expectations changed: the added columns in `test/unit/database.test.ts`, the four null fields in literals, and `test/unit/login-holds.test.ts` now seeds the migrations below 20, the one it tests, and not all below the latest.
- **Task 2, the two adapters.** Written by a worker, tests first: 12 unit tests and 9 drill tests red before the change. Read by the main session, which changed three things: a renewal that reached a model and gave no result ends as `no_result` (it was null); a model name of more than 2 000 characters is refused without being masked (Open item 6); the drill that shows that no role sees a refused answer now also plants a model name and a turn count in the worker's calls and looks for them in every role's input, because the unit test of the request keys compares literals of its own. Checked by a verifier that did not write it: PASS, no defect, no path with a missing or a double entry, four mutations each killed by a test. Expectations changed, all because a call that was made now leaves a record or a field is filled: the stopped call and four entries in `test/unit/claude-code.test.ts`, one entry in `test/unit/model-api.test.ts`, "no json please" (0 to 1 records) in `test/integration/drill-claude-code.test.ts`, and a person's stop (`[120, 1000]` to `[120, 1000, null]`) in `test/integration/drill-model-api.test.ts`.
- **Task 3, the report.** Written by a worker, read by the main session without a change, checked by a verifier that did not write it: PASS, no defect, six mutations each killed by a test. The worker again wrote the code before the tests; it then ran the new tests on the source of the commit before (9 failed) and put the code back. The keys of the summary are pinned where a report is really built, in `test/integration/drill-usage.test.ts` and `test/integration/drill-clarify.test.ts`, not under `test/contract`. Expectations changed, both for the added field: the key list in `drill-clarify` and the older stored report in `test/unit/usage.test.ts`, which now reads `models` null.

## Results

Built on `feature/usage-record-models` from `d01818d`. The code is complete at `eaa874b`; `f997a25`, on which the whole suite ran, adds the knowledge base. Every run and request of the two executors now leaves one usage record with its models, turns, duration and end, also when it was stopped or gave no result, and the report lists the use per model.

### Checks on 2026-12-19, at `f997a25`

| Command | Outcome |
|---|---|
| `bun run typecheck` | no errors |
| `bun run test` (build, all tests, checkpointer conformance) | 1208 pass, 25 skip, 0 fail, 1233 tests in 101 files, 35 minutes; conformance: same results as MemorySaver |

The 25 skipped tests are as many as in the run before this task (`tasks/2026-12-19-answer-shape-recovery/todo.md`); the change adds no skip. This was one machine, Linux. Nothing was run on a Mac.

### The criteria

| # | Shown by |
|---|---|
| 1, 2 | `drill-claude-code`: "a result with two models, its turns, duration and subtype is recorded with the call…" |
| 3 | `unit/claude-code`: "the end of a run is read from the subtype…"; `unit/usage-facts`: "an end outside the closed list is null…" |
| 4 | `unit/usage-facts` (lists, names, counts, turns); `drill-usage`: "the models, turns, duration and end of a call are stored as reported…" |
| 5 | `drill-claude-code`: "a run that was started and was stopped at the time limit or gave no result…" and "a work run the service stops…"; `drill-claude-code-roles`: "the time limit of the executor covers a role call…" and "judgment: a run of the program that was started and stopped…"; the same paths in `unit/claude-code` |
| 6 | `drill-model-api`: "a call ends at what is left of the token budget…"; `unit/model-api`: "a request that was made and could not be read, one under way…" |
| 7 | `unit/claude-code`: "what was not started leaves no entry…"; `drill-billing-recovery`: the two of an orderly stop; `drill-claude-code-roles`: "a canary run whose evaluator timed out…" |
| 8 | `drill-model-api`: "the usage record keeps the model of each request…"; `unit/model-api` |
| 9 | `unit/model-api`: the keys of the role requests; `drill-claude-code-roles`: "an answer the service could not read is kept…, nor of the models and turns of the calls before"; for `role_calls.model`, the labels and the limits, the existing tests pass without a change and the verifiers read the code |
| 10 | `unit/database`: "a version 20 database opens with the four observations added…"; `unit/usage`: "a report stored without the field reads models null…"; `unit/format` |
| 11 | `drill-usage`: "the report says, per model…" (keys, lines, and `status` without them); `drill-clarify` (keys) |
| 12 | The table above; the changed expectations are listed under Build. Those of `drill-claude-code`, `drill-model-api` and the stopped call follow section 4, the filled fields section 3, the report's keys and the older report section 5 |

### Pending

- What the real program writes into these fields was not seen here; it was on 2026-12-19, after the merge (`tasks/2026-12-19-live-usage-check/todo.md`). The fields are as specified.
- The plan asks for the whole suite on a Mac before a merge. It ran there after it, on the same day: 0 fail.
- Open item 6, the slow masking of a long unbroken text, is older than this task and is fixed in a task of its own.
- Merging to `develop`: the user is asked.
