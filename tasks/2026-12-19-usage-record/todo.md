# The usage record (plan item A1)

Branch `feature/usage-record-models`, worktree `.worktrees/feature-usage-record-models`, from `develop` `808adce`. The specification is `spec.md` in this folder; the dispatch table is `dispatch.md`.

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
- [ ] Criteria 1 to 12 one by one; the whole suite
- [ ] Ask before merging

## Working notes

- Commands so far, documents only: `bun install --frozen-lockfile`, `bun run build`, and the probe, a temporary copy of `test/integration/drill-claude-code-roles.test.ts` that printed `usage_records` (run with `-t 'the time limit of the executor covers a role call'` and `--timeout 30000`, removed afterwards). Output: one record, `claude-code:intake:r1:1`, 3250 tokens; the role call `negotiate` stands as `error` with no usage record.
- `src/executor/openai-responses.ts` is a client for another provider that nothing imports yet, and it makes no usage entry, so it is outside this task. Whoever makes it an executor fills the new fields then: it already returns the model that answered and tells `none` from `unknown` usage.
- The whole suite takes about 34 minutes here. A run before the first change was started and stopped again: `src/`, `test/` and `scripts/` are those of `develop` at `808adce`. A failure met later is compared by running that test on a checkout of `808adce`.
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

1. **The order's total may be too low.** It comes from the result's `usage`, which leaves the program's internal calls out, where `modelUsage` has them. Recommended: keep the total as it is, read both in the one live check (E5), and decide with the difference in hand. No limit depends on it as long as the token ceiling is set aside.
2. **A cancelled order's report is written at once**, while a call may still be under way, so that call is not in the report (read from `buildReport` and `closeOrder` in `src/engine/report.ts`; not run). The record itself arrives after the report. Recommended: leave it; the report of a cancelled order is not used for measures, and B1 reads the records.
3. **Names of models can vary for one model** (an alias, a suffix, a provider's own ID). They are stored as given. Recommended: decide on a common name in B2, where models are compared.
4. **A model API request that ends in the provider's error leaves no entry**, and one that broke off in the middle may have been charged. Recommended: leave it; nothing says what it used, and recording every refused request as unknown would make the total unknown for orders that only met a busy service.
5. **An adapter that throws** leaves no entry for the run it was in, because the engine's `catch` records an error without usage. Both adapters return their failures, so it takes a fault in the adapter itself. Recommended: leave it.
6. **Masking a long unbroken text holds the service up** (older than this task). `masked` in `src/executor/masking.ts` looks for addresses with a pattern whose time grows with the square of the text: 20 000 letters take 0.9 s and 80 000 take 14.6 s on this machine, and the service does nothing else meanwhile. A kept answer is masked whole before it is cut (the unit test "a kept answer is masked, and cut at 65 536 characters" takes 22 s for it, and passed its 30 s limit in one run beside others). It needs a long text with no space or sign in it, so it is rare. Recommended: a fix of its own after this task, red first.

## Build

- **Task 1, the record.** Written by a worker, read by the main session, checked by a verifier that did not write it: PASS, no defect. Two departures. The worker wrote the code before the tests, so its red run was made afterwards by breaking the code (4 of 12 new tests failed). The end kind of a role's call cut short had no test of its own; one assertion was added to `test/integration/drill-negotiate.test.ts` and seen red without the code. Taken from the verifier's notes: turns and duration are also made good when they are read from the store. Expectations changed: the added columns in `test/unit/database.test.ts`, the four null fields in literals, and `test/unit/login-holds.test.ts` now seeds the migrations below 20, the one it tests, and not all below the latest.
- **Task 2, the two adapters.** Written by a worker, tests first: 12 unit tests and 9 drill tests red before the change. Read by the main session, which changed three things: a renewal that reached a model and gave no result ends as `no_result` (it was null); a model name of more than 2 000 characters is refused without being masked (Open item 6); the drill that shows that no role sees a refused answer now also plants a model name and a turn count in the worker's calls and looks for them in every role's input, because the unit test of the request keys compares literals of its own. Checked by a verifier that did not write it: PASS, no defect, no path with a missing or a double entry, four mutations each killed by a test. Expectations changed, all because a call that was made now leaves a record or a field is filled: the stopped call and four entries in `test/unit/claude-code.test.ts`, one entry in `test/unit/model-api.test.ts`, "no json please" (0 to 1 records) in `test/integration/drill-claude-code.test.ts`, and a person's stop (`[120, 1000]` to `[120, 1000, null]`) in `test/integration/drill-model-api.test.ts`.
- **Task 3, the report.** Written by a worker, read by the main session without a change, checked by a verifier that did not write it: PASS, no defect, six mutations each killed by a test. The worker again wrote the code before the tests; it then ran the new tests on the source of the commit before (9 failed) and put the code back. The keys of the summary are pinned where a report is really built, in `test/integration/drill-usage.test.ts` and `test/integration/drill-clarify.test.ts`, not under `test/contract`. Expectations changed, both for the added field: the key list in `drill-clarify` and the older stored report in `test/unit/usage.test.ts`, which now reads `models` null.

## Results

(to be written)
