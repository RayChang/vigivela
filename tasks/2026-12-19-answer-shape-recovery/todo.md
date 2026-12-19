# A worker's answer out of shape: one correction run, and the refused answer kept

Branch `bugfix/executor-answer-shape-recovery`, from `develop` `7d06d15`.

## Why

In the Acme pilot (`tasks/2026-12-19-acme-pilot/todo.md`, on branch `test/acme-pilot-run`) the person returned the order's first result. Attempt 2 answered `change` with a proposal, and the service refused the whole answer for one field: `Executor response: proposal.criteria[9].check.name must be the name of a registered check`. The order blocked at once (`executor_error`, decision `resolve_block`). Three things went wrong:

1. One malformed field threw the whole answer away and went straight to a person. The agent was never told, so it could not fix the field.
2. The refused answer was not kept anywhere, so nobody can see what change the agent asked for.
3. The run's usage was not recorded: the engine's parser threw, and its catch built an error with `usage: []` (`src/engine/engine.ts`, `invoke`).

The user's decision (2026-12-19, zh-TW, on my proposal "格式錯了就讓 AI 重交，並把被退的答覆留存下來"): "好先修那兩個缺陷". Item 3 is fixed with them because a correction run that is not recorded would spend the subscription unseen. The user set the token limits aside (see Follow-ups); recording what each run used is kept.

## What the design says now

- Spec, Claude Code (`docs/vigivela-implementation-spec.md`, the paragraph "One call starts the program once…"): "Output that is not the agreed shape is a failed call with the reason, never a proposal or a candidate."
- Same section: "Usage is one entry per call, with the billing source as its source."
- The renewal paragraph: "The runs are intake, work, each run of a role call (…) and the try-out."
- Roles (line "Four roles judge…"): "An answer out of shape is no answer. A role that is unavailable, fails or answers out of shape is not retried by the `resume` gate: a person decides". **Not changed here** (see Follow-ups).

## Spec change (to be agreed with the user before it is written to `docs/`)

S1. In the Claude Code paragraph, the sentence quoted above becomes:

> Output that is not the agreed shape is never a proposal or a candidate. Where the run ends with a structured answer that the service cannot read (the adapter cannot convert it, or the service's parser refuses it), the program is asked once more in the same call, in a correction run: through the same wall, with no tools, given that answer and the reason it was refused, for the same answer with only that corrected. The corrected answer is the call's answer where it is in shape and keeps the outcome of the first; otherwise the call fails with the reason. Any other output that is not the agreed shape (no result, no structured answer, a result that says it failed) is a failed call with the reason. Each answer the service refused is kept with the attempt, as the agent gave it (at most 64 KiB, with keys and addresses masked as in what the service repeats of the program's output), with the reason, and `vigivela status` shows it.

S2. "Usage is one entry per call" becomes "Usage is one entry per run of the program (a call with a correction run has two)".

S3. The renewal's list of runs gains "a correction run".

S4. The `vigivela list` / `vigivela status` row of the command table gains "and the answers of its calls that the service could not read".

Beyond the decision's words, and marked so (each to be agreed explicitly): the outcome rule ("keeps the outcome of the first": a correction run has no context and no tools, so it must not turn a `change` into `done`), the 64 KiB cut, and keeping the answer for the model API's worker too (its adapter refuses an answer it cannot convert in the same way; one sentence of S1 covers both).

## Design

### The correction run (Claude Code, the worker's calls: intake and work)

- Trigger: the run ended with a result that succeeded and has `structured_output` as an object, and either `toResponse` throws `AnswerError` or the service's own `parseExecutorResponse` (run by the adapter on the converted response) throws `VigivelaError` with code `invalid_executor_response`. Nothing else triggers it: no result, no structured output, a failed result, `unavailable`, a stop, a time-out, a wall refusal stay as they are.
- Before the run: who pays is asked again (`this.ready()`) and the login is renewed (`renewBefore`), as before the judge's second run.
- The run: the same `tools.spawn` (same wall, same working directory), `argvFor(program, [], <the same schema as the first run>, roleOptions(CLAUDE_CODE_CORRECTION_TURNS))` with `CLAUDE_CODE_CORRECTION_TURNS = 4`, so the same flags as every run (`--safe-mode`, `--no-session-persistence`: no conversation is kept on disk).
- Time: the call has one deadline, `callTimeoutSeconds` from the start of its first run, as the judge's two runs share one (`left()` in `judge`). The correction run gets `min(300 s, the time left)`; with none left the call fails as a time-out, with the message of one.
- Tokens: not checked before the correction run, as before the judge's second run; the user set the token limits aside (see Follow-ups).
- Its prompt (`correctionPrompt(request, answer, reason)` in `src/executor/claude-code.ts`): the service could not read the previous answer, the reason, the previous answer as JSON, "give the same answer again as the structured output, with only what the reason names corrected", "keep the outcome "<outcome>"", "you have no tools; do no other work"; where the outcome is `proposal` or `change`, also `section('What a proposal holds', PROPOSAL_RULES)` and `checksSection(request)`.
- Its answer: read as the first (`toResponse` and `parseExecutorResponse`). An answer whose `outcome` differs from the first's is refused with the reason `the corrected answer changed the outcome from "<first>" to "<second>"`.
- At most one correction run per call.
- Results:
  - corrected and in shape: that response, `usage` = [first run, correction run], `rejectedAnswers` = [first].
  - corrected but refused: `{ kind: 'error', message: "Claude Code's answer is not in the agreed shape after one correction: <reason>", retryable: false }`, `usage` = both, `rejectedAnswers` = [first, second].
  - the correction run fails in any other way: that failure, `usage` = first run's plus whatever the correction run reported, `rejectedAnswers` = [first]. A login failure goes through `afterLoginFailure` as in `run()`, and its result keeps the first run's usage and `rejectedAnswers`.
- Usage: the correction run's entry has the call ID `${CLAUDE_CODE}:${purpose}:r${revision}:${attempt}:correction` and the first run's phase.
- The work copy: the correction run has no tools, so it changes nothing; a `done` answer's edits are taken after the call as before.

### Keeping the refused answer

- `RejectedAnswer = { reason: string; answer: string }`: `answer` is the JSON text of what the agent gave (`structured_output`), masked and then cut to 65 536 characters; `reason` at most 2 000 characters. The cut applies to what is stored and shown, never to what is read: the answer is judged whole.
- Masking: the Claude Code adapter's `masked` (addresses, `Bearer …`, `sk-…`); the model API's `masked(words, key)`; the engine's own path uses the Claude Code adapter's `masked`, moved to a shared module if importing it would be wrong.
- Every kind of `ExecutorResponse` (`src/executor/adapter.ts`) may carry `rejectedAnswers?: RejectedAnswer[]` (at most 4). `parseExecutorResponse` rebuilds each kind field by field, so it validates and keeps the field in every case of its switch; a response without it parses as before. It is stored with the response in `attempts.response` (JSON text): no migration.
- The engine (`invoke`): where its own parser refuses what an executor returned, the error it records keeps the usage that can be read from the returned value (`usage` parsed leniently; unreadable usage stays `[]`) and `rejectedAnswers` = [{ reason: the parser's message, answer: the returned value as JSON, cut }].
- The model API's worker (`src/executor/model-api.ts`, the `AnswerError` path of `answer`): the failure keeps `rejectedAnswers` = [{ reason, answer }].
- Where the service ended the call (`refused.ended` in `invoke`), the error it records keeps `rejectedAnswers` as it keeps `usage`.
- The answer text is never written to the service log, and never given to a judging role: the evaluator is given "no summary and no answer text" of the worker, and the arbiter no text an executor wrote.

### Showing it

- `OrderStatus` (`src/core/contracts.ts`, public, schemaVersion 1) gains, additively, `rejectedAnswers: RejectedAnswerView[]`, oldest first, from every attempt of the order whose recorded response holds `rejectedAnswers`; `[]` when none. `RejectedAnswerView = { attemptId; revision; purpose: 'intake' | 'execute'; number; at: <the attempt's ended_at>; corrected: boolean; reason; answer }`, one view per kept answer. `corrected` is true when the attempt's recorded response is neither `error` nor `unavailable`.
- Text (`src/cli/format.ts`): one line per kept answer, `answer not read: attempt <n> (<purpose>, revision <r>)<, corrected in the same call>: <reason>`, then the answer indented and cut at 1 500 characters, ending `… (the whole answer: vigivela status <id> --json)` when cut.

## Acceptance criteria

1. Unit (`test/unit/claude-code.test.ts`): a work call whose first answer is `change` with a criterion `check: 'command', name: 'check:web-unit'`, and whose correction run answers the same with `name: 'web-unit'`: the response is the corrected `result`; `usage` has two entries with different call IDs, the second's ending `:correction`; `rejectedAnswers` holds the first answer and the parser's reason; the correction run's argv has `--tools` with an empty value and the work schema; its standard input holds the reason, the first answer and the registered checks.
2. Unit: the correction run's answer also refused: `error` with "after one correction", both answers kept, both usages.
3. Unit: a corrected answer with another outcome: `error` naming the outcome change.
4. Unit: exactly one start for no result, no structured answer, a failed result, `unavailable`, a stop and a time-out; and a correction run that would start after the call's deadline is not started (time-out failure, both kept as above).
5. Unit (`parseExecutorResponse`): `rejectedAnswers` kept when valid; refused when not an array, more than 4, a non-string field, or over the bounds.
6. Unit (engine): a stand-in executor returning an answer the parser refuses, with usage: the attempt's usage is recorded and its response keeps the answer and reason.
7. Unit (`test/unit/model-api.test.ts`): an answer the model API's adapter cannot convert keeps it in `rejectedAnswers`, masked.
7a. Unit: a kept answer holding an address and an `sk-…` key is stored masked; one longer than 65 536 characters is stored cut.
7b. A test that the requests the service builds for the evaluator (negotiate, judge), the arbiter and the resolver of an order whose attempt kept a refused answer hold none of its text, at whatever seam builds them.
8. Drill (`test/integration/drill-claude-code.test.ts`), red first: an order whose work answer is a `change` naming the check `check:<name>` and whose correction names it right goes on to the change's decision (`approve_change`), not to a block; `usage_records` holds both runs; `vigivela status --json` shows the kept answer with `corrected: true`; the text status shows the `answer not read` line.
9. Drill: the existing test "an answer that is not in the agreed shape…" still holds for no JSON, no answer and the server error (one run each); for the half answer, the absolute path, the own command and the wrong work, a correction run is made, and where it is refused too the order blocks with the reason and both answers are kept.
9a. Contract: a test of the `OrderStatus` record's shape that requires `rejectedAnswers` (an array, `[]` when none) and the fields of each view.
10. `bun run build`, `bun run typecheck`, `bun run test` pass.

## Slices

1. The correction run, `rejectedAnswers` through the parser, the engine and the model API (criteria 1 to 7b, 9).
2. Showing it: `OrderStatus.rejectedAnswers`, the text line, the contract test and the drill (criteria 8, 9a, 10).

## Checklist

- [x] Fresh reader checks this design against the spec and the design documents (2026-12-19, Sonnet, read-only): no blocker, no rule forbids asking again within a call (PRD: "tries the ways out of a block ... before it asks anyone"); its changes are in: one deadline for the call, masking of the kept answer, the field kept in every case of the parser and when the service ends the call, distinct call IDs checked, a test that no judging role is given the kept answer, a contract test of `OrderStatus`, tokens not checked before the correction run stated.
- [x] The user agrees to the spec change, the three rules beyond their words and the dispatch table (2026-12-19: "好")
- [x] Spec S1 to S4 written to `docs/vigivela-implementation-spec.md` (S1 also says the call starts the program twice where the correction run is needed, the correction run's time, and that the kept answer is never given to a judging role)
- [x] Slice 1: red, green, verifier (Sonnet verifier: PASS; build, typecheck, `bun test test/unit` 462 pass 5 skip 0 fail, the two drills 26 pass 0 fail)
  - Built by a Sonnet implementer. It wrote criterion 1's unit test and the 8a drill after the code, so the main session ran the red check: the two new drills on a detached copy of `9685d27` (the commit before the code) with only the new drill file and stand-in program copied in, junit reporter. Both failed for the expected reason: "half an answer please" blocked without a correction run (`actual: "…not in the agreed shape: the outcome is "proposal" but "proposal" is missing"`), and the 8a order never reached the change's decision (`Timed out after 15000 ms waiting for the change`). For criterion 6 the implementer disabled the engine change and saw the drill fail (`expected: 1`).
  - Main-session change after review: an answer whose outcome is not one of the step's (an `execute` answer with `proposal`) is not corrected: the outcome rule would ask it to keep an outcome that can never be read. One start, the call fails with the reason, and the answer is kept. Spec S1 gained the sentence "An answer whose outcome is not one of the step's has no outcome to keep: it is not corrected, and the call fails with the reason." Unit test and the drill's "wrong work" case cover it.
  - 7b left undone: the role requests are built inline by the engine's private methods, so there is no seam to call on a database. The judging code reads no attempt response (`src/engine/judging.ts`, `arbiter.ts`); a guard would be a drill in `test/integration/drill-claude-code-roles.test.ts` (see Follow-ups).
- [x] Slice 2: red, green, verifier (Sonnet implementer saw the drills red first: `TypeError: undefined is not an object (evaluating 'shown.rejectedAnswers.length')`; Sonnet verifier: PASS; build, typecheck, `bun test test/unit` 464 pass 5 skip 0 fail, three drill files 60 pass 0 fail)
  - The text lines come after the status rows, not as `[label, value]` pairs: the label is longer than the column.
  - The status record's key list is asserted in `test/integration/drill-ladder.test.ts` ("status lists the blocks of an order"), now with `rejectedAnswers` (`[]` for an order with none); the eight keys of a view in the drill-claude-code test.
  - Criterion 7b done in `test/integration/drill-claude-code-roles.test.ts`: a refused work answer holding a marker, then corrected; the marker is in the kept answer and in no run of the evaluator at negotiation, the arbiter or the resolver. The evaluator at judgment is not reached there (`acceptance.evaluatorMayJudge` is off in that drill), and the negotiation run comes before the work call.
- [x] Full build, typecheck, test (one shared contract test failed in the full run and was fixed; see Results)
- [x] KB capture: [[lessons/real-executors]] (two entries), [[decisions/claude-code-executor]] ("An answer out of shape is asked for once more"), log
- [x] Results

## Follow-ups (not in this task)

- Criterion 7b covers the arbiter, the resolver and the evaluator at negotiation. The evaluator at judgment is not covered: the roles drill runs with `acceptance.evaluatorMayJudge` off. A drill with it on would close that.
- The judging roles still go to a person on an answer out of shape (spec "Four roles judge…"). The same correction run would fit them; left out because the decision was about the worker's answer.
- The model API's worker gets no correction: it runs the conversation itself and could send the reason back as a message. Left out: the first version runs on a subscription.
- Prevention: Claude Code validates `structured_output` against `--json-schema` and asks the model again within the call on a mismatch (docs, structured outputs). A `pattern` for `name` in `PROPOSAL_SCHEMA` (the same as `CHECK_NAME`) would stop this error inside the first run. Not done: whether the program and the model accept every keyword has to be tried on the real program first. **Done on 2026-12-19**: `tasks/2026-12-19-check-name-pattern/todo.md`.
- The brief does not say that criteria whose ID starts with `check:` are attached by the service and are not to be proposed. Decide once a kept answer shows what the agent wrote.
- The order's token ceiling (600 000 under the basic policy) was passed: the pilot order had used about 1.1 million tokens when it blocked. Not investigated, by the user's word (2026-12-19): a limit counted in tokens will not be fair once several models do the work, since each model prices its tokens differently. A limit needs a measure that weighs each model's price; the usage of every run, with its model, is what such a measure would be computed from, so recording it stays in this task.
- Vigivela records no model for a call (`role_calls.model` is null), and every role runs on the project's one executor and model. Choosing a model per role, and recording it, is for later (spec: "a different executor or model for the roles than for the work" is left for later stages).

## Results

Starting commit: `develop` `7d06d15`. Branch `bugfix/executor-answer-shape-recovery`, not pushed.

Commits: `a3697ad` plan, `9685d27` spec S1 to S4, `dc1d09d` the correction run and the kept answers (slice 1), `6d3b468` spec sentence on an outcome of another step, `1568a3e` `vigivela status` shows the kept answers (slice 2), then the contract-test fix and these notes.

Checks:
- Red: the two new drills of slice 1 on a detached copy of `9685d27` failed for the expected reasons (see slice 1); slice 2's drills failed first on the missing field (see slice 2).
- Slice 1 verifier (Sonnet, fresh): PASS. Slice 2 verifier (Sonnet, fresh): PASS.
- `bun run build` → pass. `bun run typecheck` → pass.
- Full suite as `bun run test` runs it (`bun run build && bun test --timeout 30000 test/ && bun run scripts/checkpointer-conformance.ts`), at `1568a3e`: 1 188 tests, 1 162 pass, 25 skip, **1 fail** (2 055 s): `claude-code > an answer that is not in the agreed shape is a failed call, never a proposal or a candidate` in `test/integration/contract-executors.test.ts`, which still expected a half answer at intake to fail at once; Claude Code now makes a correction run, and the stand-in had no second step (`fake claude: no intake step 2 for this prompt`). Conformance: "same results as MemorySaver" (exit 0).
- Fix: the test gives the half answer a second malformed step and expects "after one correction" for Claude Code only. `bun run typecheck` → pass; `bun test test/integration/contract-executors.test.ts` → 14 pass, 0 fail.
- **Not re-run:** the whole suite after that one-file test change. No source file changed after the full run; to re-run: `bun run test` in this worktree.
- Every test that names the old message: `grep -rln "not in the agreed shape" test` lists the contract test, both drills, both adapters' unit tests and `openai-responses.test.ts` (unchanged adapter; passed in the full run).

Not checked:
- **Seen on 2026-12-19** with the real program: one correction run mended a misnamed check, and the usage of both runs was kept (`tasks/2026-12-19-live-usage-check/todo.md`). Before that: no run of the real Claude Code program makes a correction run yet. The live check is the Acme pilot's order: once this is in the user's Vigivela, `vigivela retry` on that order runs the work again, and a malformed answer would now be corrected or kept.

Next, each on the user's word: fast-forward `develop` to this branch (develop has not moved: `origin/develop` is still `7d06d15`); move the user's Vigivela checkout (`.worktrees/live-develop`) to it and rebuild; restart the service; then retry the pilot order.
