# An order outlasts a used-up subscription limit

Item 26 of `tasks/open-items.md`. The user asked on 2026-12-20 what happens at the five-hour and the weekly limit, and agreed ("好") that this is specified before the improvement plan goes on. The specification is [spec.md](spec.md).

Branch `bugfix/subscription-limit-wait`, from `develop` `bfce2e7`.

## Checklist

- [x] The fault shown with a stand-in
- [x] A first text of the specification
- [x] The quoted lines of the official pages read again at their source (2026-12-21): the pages on errors, on authentication, and the Agent SDK's TypeScript page. The event with the exact time is documented, against what the first text said; section 3 now takes the time from it
- [x] A fresh reader checks it against the design and the code (2026-12-21): FAIL, four serious findings; the specification was rewritten
- [x] The second draft read again (2026-12-21): FAIL, two serious findings; answered in the third draft
- [x] The third draft read by a second fresh reader, and the outside claims checked at their sources (2026-12-21, asked for by the user): FAIL, one serious finding; answered in the fourth draft
- [ ] Sections 4 to 6 read once more before their slice is built
- [x] The user's answer to section 9 (2026-12-20: wait, ask nobody)
- [x] The user's agreement to S1 to S5 (2026-12-21: "同意，寫進 docs/ 並開始寫第一步")
- [ ] The trial at the real limit (`at-the-limit.sh`), when the limit is next reached
- [x] Slice 1: the service waits until the limit ends (2026-12-21, Results)
- [x] Slice 2: the judging roles wait as well (2026-12-21, Results)
- [x] Slice 3: the exact time (2026-12-21, Results)
- [ ] Slice 4: `vigivela login`
- [ ] Slice 5: `vigivela logout`
- [ ] The knowledge base: `kb/wiki/decisions/claude-code-executor.md` ("What stays open")
- [ ] A verifier in a fresh context for each slice; the whole suite on Linux and on a Mac
- [ ] Ask before merging

## Working notes

- **How the fault was shown.** Scripted executor, proposal with `maxAttempts` 3, work that answers `unavailable`/`quota` three times and then delivers. Policy `resume: auto` with `resumeFirstDelaySeconds` 0.2: attempts `unavailable` three times, three events `resumed`, then `blocked`/`limit_reached` with `fail` and `cancel`; `retry` refused with `decision_not_pending`. Without a policy and three retries by a person: the same end. At intake: seven calls, then a person with `retry`, which went on.
- **Where the code is.** `attemptsUsed` and `remainingLimits` in `src/engine/claims.ts`; `mayResume` and `resumePlan` in `src/engine/ladder.ts`; `waitOnExecutor`, `resumesMade` and the arming of retries in `src/engine/engine.ts`; `failedResult` in `src/executor/claude-code.ts`; the words for the owner in `src/service/handlers.ts`.
- **Another account (2026-12-20).** The first proposal was a question in `setup`. The user proposed `login` and `logout` instead, with `login` replacing whatever is there; taken as it is, because a change of account is then one command with one place in the code, and setup uses the same step. No earlier decision speaks against it: `tasks/2026-12-14-machine-setup/design.md` has the owner sign in through the agent's own command, and that stays.
- **The program's own waiting (2026-12-21, read).** `walledEnvironment` (`src/engine/wall.ts`) passes on only variables it names, and `CLAUDE_CODE_RETRY_WATCHDOG` is not among them. Not looked at: a project that chose to work without a wall. Acceptance 9 settles both.
- **The reading of 2026-12-21 and what became of it.** Four serious findings, each confirmed in the code. (1) A new sign-in cannot be kept beside the login, whose place allows nothing else, and the exchange was not safe against a crash: now a place of its own, two renames and a rule for the start. (2) The queue of the renewals lives in the service, so the command cannot make the exchange: now a method of the service. (3) `resumesMade` adds up every wait, so one wait for a week would have used up the 24 hours for any later outage: these waits are now counted apart. (4) "The orders go on by themselves" had no way to happen where the retry is a person's: each is now recorded as the retry of the person who signed in.
- **The second reading.** Two serious findings. (1) The exchange of the login waited in the queue of the renewals for running calls, and a running call may ask for a renewal: each would have waited for the other. Now it waits outside the queue and serves what runs. (2) Tries without any end would keep an order alive for ever where the 429 is not the plan's limit, and nobody would hear of it. Now a person is asked after eight days of refusals, one day more than the longest window; a real limit never gets there. Also taken: how a row of refusals is counted, an exact time that a long wait no longer delays, one line for many tries, the restart between an answer and its use.
- **The third reading and the check of the outside claims (2026-12-21).** Serious: a limit met by a judging role still went to a person, against the user's decision. It was listed as a follow-up and is now slice 2. Also changed: the eight days are added up from the planned waits, so that a sleeping machine does not count; a person's retry at the bound starts anew; the time a start is held does not count against its call; there is no one place today that all starts of the program pass, so slice 4 makes one. Wrong in the former text: a suspended account was the example for the bound, but the program reports it with other errors (status 400 for a disabled organization, "on hold" for an account). New from the official pages: a five-hour limit can let a running answer finish shortly ("Wrap-Up Allowance"). Found on the way: a call that the limit cuts off after an hour loses its work and would have been repeated without a bound of its own; now three in a row go to a person.
- **Slice 2, how it is built (2026-12-21).** `roleAtLimit` (`src/engine/engine.ts`) sends a role's refusal with `passes` to `waitForExecutor` at the role's step (`negotiate`, `review`, `resolve`, `arbitrate`), where its answer decides: always for the review of the draft, at `auto` for the others. `goingOnFrom` (`src/engine/transitions.ts`) gives the state an order goes on in after a wait, for the service and for a person's retry alike: `draft` at `negotiate`, `review` at `review`, `running` at `resolve` and `arbitrate`; only the new waits leave an order at those steps with a retry pending (checked with a search for every `step:` the engine writes). `callsAsMade` puts attempts and role calls in one line for the row. `executorAnswered` ends the wait's block when a role answers, as it does for an attempt. The resolver's runs leave out a refused call (`usesNoAttempt`).
- **At a bound, a person can only retry, fail or cancel.** Before, a refused judgment let them judge the criteria themselves, and a refused review of the draft sent it to its approval. A person who wants that now changes the policy. Taken as it is, because it is what the wait of work offers, and a bound is met only after eight days or three cut-off calls; recorded as a follow-up.
- **Evidence for status 429 at the limit.** Nine refusals in this machine's session records (2026-11-18 to 2026-12-13; versions 2.1.326 to 2.1.345), all interactive: `rate_limit`, 429, six times "You've hit your 5-hour limit", three times "You've hit your weekly limit". The first count, three, had left out the five-hour limit. In print mode only one user's report outside this project. The documentation does not name the status.
- **Simpler than the first draft.** The time is no longer read from the text of the message ("resets 1am" under a weekly limit does not name the day; zones and weekdays needed rules of their own). Without an exact time the service tries again at most every hour. That also made the first slice do the whole of what the user decided, without a change of the output format.
- **Who marks the refusal.** The adapter, because it knows that a subscription pays. The engine does not know the payer.
- **The trial of 2026-12-20, shortly before the weekly limit** (program 2.1.353; output kept outside the repository). Both requests were answered. The stream held `system init`, `assistant`, `rate_limit_event`, `result`. The event had `status` `allowed_warning`, `resetsAt` in seconds, `rateLimitType` `seven_day`, and, not documented, `isUsingOverage`, `overageStatus` and `unifiedWindows` with the use and the reset of both windows. The `json` format held none of it.

## Follow-ups

- Work cut off by the limit: keep the half-done work copy and go on from it.
- At a bound of a role's wait, offer the person what they had before: to judge the criteria themselves, or to approve the draft without its review.
- Another plan after `vigivela login`: change the payer of all projects concerned with one answer.
- Tell the owner when paid extra usage took over (`isUsingOverage`, not documented). `doctor` says today that Vigivela cannot tell.

## Results

### Slice 1: the service waits until the limit ends (2026-12-21)

- Starting commit `9c1959a` (the agreed sentences in `docs/`), built in `6a7e4c1`.
- Red first: before the change the new drills failed with what the user would have seen (the order at `limit_reached`, a person asked, the attempts used).
- `bun run typecheck` → no error. `test/unit/limit-wait.test.ts`, `test/integration/drill-limit-wait.test.ts` (14 tests), one drill more in `drill-claude-code.test.ts` (the stand-in for Claude Code behind the wall) and in `drill-notify.test.ts`.
- Whole suite on Linux, commit `6a7e4c1`: `bun run test` exit 0, 1312 pass, 25 skip, 0 fail, 1337 tests in 114 files, 2599 s; conformance the same as MemorySaver.
- Whole suite on the Mac, the same commit from a bundle in a worktree of its own (`review-limit-wait`): exit 0, 1287 pass, 50 skip, 0 fail, 1608 s; conformance the same as MemorySaver.
- Found while building, not in the specification: a person's permission to go on past a stop condition holds for one round, and a try the limit refused used that round up. Shown with a test, then fixed.
- Added beyond the specification: the list of orders says in a second line what an order at the limit waits for.
- A verifier in a fresh context (it had not seen how the change came about): PASS, with four small findings. Fixed, each with a test that failed first: the text of a used-up attempt limit says how many tries are not counted; a person's early retry starts the count of cut-off work anew; a block that begins in the middle of a row keeps its first step; the hour of a timer has a test. Left as it is: a first wait above one hour in the policy is cut to the hour, as the specification says.
- The verifier read the fixes (`9939cdb`) again: PASS, nothing more to change.
- Whole suite again for the final commit `9939cdb`: Linux exit 0, 1315 pass, 25 skip, 0 fail, 1340 tests in 114 files, 2599 s; Mac exit 0, 1290 pass, 50 skip, 0 fail, 1537 s; conformance the same as MemorySaver on both.
- The outgoing diff against `origin/develop` scanned: `canary hits: 2`, no other hit; the new history is an ancestor; a fast-forward. Not pushed: that is the user's word.
- Not checked: the real program at its limit.

### Slice 2: the judging roles wait as well (2026-12-21)

- Starting from slice 1 on `develop` (`1509e55`); built in `ba70766`, documents in `4d692ea`.
- Red first: `test/integration/drill-limit-roles.test.ts` (7 drills) against the program of slice 1: 6 failed as the user would have seen it (the review of the draft passed over, the judgment, the resolver at a block and at a question, and the arbiter sent to a person; the order at the bound never reached); the seventh, the judgment in `shadow`, passed before and after, as it should. New unit tests for `callsAsMade` and `goingOnFrom` could not load before the change; the one for the mark on a role's answer passed before, because slice 1 had already given it.
- `bun run typecheck` → no error; unit suite 546 pass, 5 skip, 0 fail; the drills of the roles, the waits and the ladder (15 files) 275 pass, 0 fail.
- Whole suite on Linux, `4d692ea`: exit 0, 1324 pass, 25 skip, 0 fail, 1349 tests in 115 files, 2579 s; conformance the same as MemorySaver.
- Whole suite on the Mac, the same commit: exit 0, 1299 pass, 50 skip, 0 fail, 1620 s; conformance the same as MemorySaver.
- A verifier in a fresh context: PASS, no change asked for. Its two low findings: (1) a role's refusal in `shadow`, which nobody waits for, stands in the row of a later refusal, so the row's first refusal and its count are a little earlier and larger. Left as it is: the row is the refusals with no call between that went through, whoever acted meanwhile, as a person's retry does not break it either; the eight-day bound counts only planned waits and is not changed by it. (2) At a bound a person can only retry, fail or cancel: recorded above as a follow-up. It also noted that at the review step the service's try and a person's retry run the command checks again before the evaluator is asked; that costs time and no quota, and it is what a retry at review did before.
- Not checked: a role at a bound for the resolver and the arbiter (only the review of a draft is drilled there); a restart in the middle of a role's wait; the real program at its limit.

### Slice 3: the exact time (2026-12-21)

- Starting from slice 2 on `develop` (`0790fd7`). Section 4 of the spec was read by somebody who had not written it: FAIL with three serious findings (the refused time was left in the records, when a try counts as made at a given time, standard output was quoted in errors, and a seam that keeps no lines apart), fixed in `6cb3123` and `103d329`; PASS on the second reading.
- Built by two workers in turn (`dispatch.md`), each checked by a verifier in a fresh context: the stream (`fa3cbae`), the engine's rule of the time (`310b05b`); documents in `1e672ef`.
- Red first: task 1's new unit tests and its drill failed before the change. Task 3's red run of its two drills was spoiled by a name the worker had shadowed; the verifier ran them against the program before the change, in a copy outside the worktree: both red for the right reason (a try an hour off, no time in the status), the unit file red (the function missing). The shadow conclusion's wording, found by the verifier, was fixed test-first.
- Verifiers: task 1 PASS (no line of the stream but the result and the refusing event reaches a log, a record or a message; the renewal unchanged). Its low finding, a result written over several lines is not read on the live path, is left: `stream-json` writes one object per line. Task 3 PASS.
- Whole suite on Linux, `310b05b`: exit 0, 1339 pass, 25 skip, 0 fail, 1364 tests in 115 files, 2648 s; conformance as MemorySaver.
- Whole suite on the Mac, the same commit: exit 0, 1314 pass, 50 skip, 0 fail, 1645 s; conformance as MemorySaver.
- Not checked: the event at a limit that is really reached (the trial `at-the-limit.sh` is still open); that the real program's result line equals its single answer (the stand-in shows only that the reader is consistent).


### Slice 4: `vigivela login` (2026-12-21)

- Built from `develop` `f6fb96d` by workers in turn (`dispatch-4.md`). Each was checked by a verifier in a fresh context. The commits:
  - 4a (the turns, the exchange): `9e52b76`, `b2ee50a`, with the fixes `647d77e` and `42818a1`;
  - 4b (the retries after a sign-in): `7cf88f1`, `26b1b1d`;
  - 4c (the quiet moment): see the commit after this note.
- 4a's whole suite at `42818a1`:
  - Linux: exit 0, 1371 pass, 25 skip, 0 fail, 1396 tests, 2500 s.
  - Mac: exit 1, 1345 pass, 50 skip, 1 fail, 1476 s. The failure: drill "(17, 18)" asserted `[]` for the hidden new place, and the Mac wall answers ENOENT. The protection holds. The assertion was fixed in `7cf88f1`; that is not yet re-run on the Mac.
- 4b's verifier asked for one fix: no test failed when the retries and the closing of the record were split into two transactions. The worker added a test with a deferred foreign key. In a copy, the split went red, and the test went green in the worktree. The second verifier: PASS.
- 4c, red first:
  - with `src` at `26b1b1d`, 5 unit tests failed and both "(16)" drills failed. The old service refused with `claim_conflict`, so the terminal never said it was waiting.
  - Its verifier: PASS. Typecheck passed, the unit suite gave 598 pass, 5 skip, 0 fail, and six drill files gave 125 pass, 0 fail, 501 s.
  - Its mutations in a copy: a `begin` that does not wait turns 4 tests red; an exchange made after an `await` turns 3 red.
- 4c choices the verifier accepted:
  - `test/unit/login-exchange.test.ts` changed, though not on the worker's list: its "refused with claim_conflict" test contradicts 4c.
  - The bound is the largest call limit over the Claude Code choices and the machine default, else 1800 s, as the spec says ("bounded by the time limit of a call").
  - Looks outside a turn by a renewal (`loginStatus`) are counted and never held, so the renewal queue never waits for the exchange.
- 4c open:
  - **The judge call.** A held start of an order that a person cancels meanwhile goes on at release and meets its own checks. The intake, negotiation, resolver and arbiter look at the order again after `prepared()`, and the work attempt's claim refuses a stale state. The judge call (`judgeReview`, `src/engine/engine.ts` near line 3303) does not: it runs in the review step, after the attempt's turn has ended, so it can be held. A cancel during the hold would let one evaluator run on the subscription before its answer is dropped. Fixed red first in the next commit:
    - The judge call looks at the order again after `prepared()`.
    - A new "(16)" drill waits for the held judge turn of the cancelled order to begin and end (`VIGIVELA_TEST_TURNS_FILE`), then finds no `judge` role call. Before the fix it failed with A's role calls `negotiate, judge`; after it, it passes in about 13 s. A first version of the drill waited on a third order instead, which only gave a timing margin; the verifier caught it.
    - The verifier: PASS. Typecheck passed; the unit suite gave 598 pass, 5 skip, 0 fail; the login-exchange and roles drills gave 30 pass, 0 fail. Removing the re-check in a copy turned the drill red on the role-calls assertion, not on a timeout.
  - **The bound and long turns.** A turn may last longer than one call: two runs of a judgment, or a correction run. The bound could then break off an exchange that was still waiting rightly. It agrees with the spec; noted, not changed.
  - **Unit tests only.** The bound, a renewal during the wait, a try-out, a canary run and the gap between the two runs of a judgment have no drill. The cheapest drill that would add the most is a long scripted call, a second order started during the wait and a short `--call-timeout`, showing the bound's message through the real command and the held start going on afterwards.

### Slice 5: `vigivela logout` (2026-12-21)

- Starting from `develop` `ec31612` (slice 4 on `develop`, pushed on the user's "push"). Built by a worker (`dispatch-4.md`, row 9) and checked by a verifier in a fresh context.
- Red first: the new unit tests failed on the missing `LogoutRunner`, and the (19) drill, the (16) logout-wait drill and the outside-a-terminal drill failed on `Unknown command "logout"`.
- The verifier: PASS.
  - No renewal can begin during the sign-out, since a renewal starts only within a turn and turns are held until the sign-out ends.
  - The owner's own login is untouched: the (19) drill plants one and finds it byte for byte the same.
  - Mutations in a copy: a sign-out made without the hold turns the (16) wait drill red; a sign-out given another directory turns both drills red.
- Its two should-fix findings, fixed red first:
  - A login and a logout at once used the one hold of the turns, so each could free the other's. Now there is one reservation at a time across both, and each refuses with `claim_conflict` while the other holds. `Turns.want` throws if an exchange is already wanted. A mutation that drops the check turns the new unit test red.
  - The service imported the keychain profile from `src/cli`. The profile now lives in `src/executor/claude-code.ts`, moved unchanged, and `src/cli/format.ts` re-exports it.
- Its residual, fixed red first: the logout reservation was set only after the program was looked for, so a login asked for in that moment was not refused. The reservation is now held from the first step. The verifier passed the change.
- Checks: typecheck passed; the unit suite gave 608 pass, 5 skip, 0 fail; the login-exchange drills gave 10 pass, 0 fail.
- Documents: S3 moved from the paragraph "Agreed on 2026-12-21 and not yet built" into the table of commands of `docs/vigivela-implementation-spec.md`, word for word, as the user agreed on 2026-12-21 ("同意，寫進 docs/ 並開始寫第一步").
- Open:
  - **Minor.** If looking for the program throws, a login's or a logout's reservation stays held until it lapses (60 s), and both commands are refused meanwhile. The fix is to end it on the throw.
  - **No drill** for a failed sign-out end to end, or for Ctrl-C during the wait or during the sign-out. Unit tests cover the bound, a cancel and a lapse.
  - Whether a sign-out also ends the login at the provider is not known (spec section 6).
  - **`vigivela doctor` after a logout** names two problems. The second says what to do ("Run \"vigivela login\" to sign in."). The first says Claude Code keeps its login in the macOS keychain and proposes the model API executor, which is beside the point once Vigivela's own login is cleared. A wording follow-up for doctor, not a fault of the logout.
- **The Mac trial** (2026-12-21, the user's consent "1. 可以用"), at `5ffd152`, built in the Mac's gate worktree.
  - It ran in a trial state of its own (`VIGIVELA_STATE_DIR`), because the owner's live Vigivela on the Mac is an older build at database version 20 that the new build would migrate.
  - In the Mac's visible test pane, `vigivela login` started Claude Code's own sign-in for the trial's login directory, under the keychain-closed profile. The owner signed in through the browser: "Login successful", then "ok signed in for Vigivela", exit 0.
  - `vigivela logout`, Claude Code, "No open order is worked by Claude Code on a subscription.", yes: "ok Vigivela's login for Claude Code is cleared. The owner's own login is untouched.", exit 0. The trial's login file was gone afterwards.
  - Looked at before the sign-in, between, and after the logout, all three unchanged:
    - the live Vigivela login (699 bytes, changed Dec 18 21:11:36);
    - the owner's keychain item "Claude Code-credentials" (1 found, modification date 20261221051054Z, earlier than the trial);
    - `claude auth status` of the owner (exit 0).
  - Afterwards `vigivela doctor` says "Vigivela has no login of its own for Claude Code yet. Run \"vigivela login\" to sign in."
  - The trial's script: the job's `logout-trial.sh`, copied to the Mac as `~/vigivela-logout-trial.sh`. The trial state is left at `~/vigivela-logout-trial`, with its service stopped.

### The real limit (2026-12-21/22, Mac, Pro plan)

- **The user's word.** "第三件事情你可以找個 vigivela 的任務讓 Mac 的 pane wP:p4 來執行 … 給個比較長的任務應該有機會 hit 5h limit". Later: "如果你要用 vigivela 來跑的話那就必須要將它更新到目前最新的版本".
- **The setup.**
  - `scripts/live-roles.ts` ran on the Mac in its own trial state, built from the latest `develop` with this branch's two script fixes (`9cf4808`, `5049df7`): `serviceWaits`, so that the script waits beside a service that waits.
  - The trial ran in the Mac's visible pane, beside the Mac Claude Code's own work, on the same Pro plan. The owner's own Vigivela on the Mac was not touched.
- **What happened to `ord_01MACH9XM7WB3PDT1GRR2JNDER`** (scenario `change`, round 15). Its events, read from the trial database read-only:
  - 14:50:17Z (22:50 Taipei): `intake_started`.
  - 14:50:27Z: `negotiation_requested`.
  - 14:50:31Z: `executor_unavailable`, "The evaluator could not be asked: Claude Code reports that its usage limit is reached: You've hit your 5-hour limit · resets 2:30am (Asia/Taipei)". The script printed "waits with the service: {cause: executor_quota, … the service tries again at 2026-12-21T18:31:00.000Z}".
  - 18:31:00.000Z (02:31 Taipei, the reset and a minute): `resumed`, "The service retried the call by itself."
  - 18:31:08Z: `contract_proposed`, then `approval`.
  - 18:31:20Z: `arbitration_requested`, then `change_admitted`.
  - 18:31:39Z: `submitted`, then `accepted`, "All 2 criteria pass on the delivered artifacts."
- **What it shows.**
  - Its attempts are intake 1 (revision 1), execute 1 (revision 1) and execute 1 (revision 2). The wait used none.
  - Nobody was asked while it waited, and nothing was charged as extra usage.
  - Other runs of the plan hit the same limit at about the same time: the Mac Claude Code hit "You've hit your 5-hour limit · resets 2:30am" at 22:55.
- **The run then went on by itself** through rounds 15 to 18. It was stopped with Ctrl-C at 02:45 ("LIMIT TRIAL ENDED"), so as not to spend more of the plan, and its service ended with it.
- **Open items 26 and 27** are marked as seen at a real limit (`tasks/open-items.md`).
- **Not seen.** The weekly limit. A limit that a `vigivela login` exchange ends.
