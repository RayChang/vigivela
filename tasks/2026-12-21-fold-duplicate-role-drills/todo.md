# Item 30: the duplicates nobody read for, in drill-clarify and drill-arbiter (and B2)

Branch `test/fold-duplicate-role-drills`, from `origin/develop` at `58369ba`. Handed over by the Claude Code session on the home server (pane wM:pD) at the owner's request, as tasks 2 and 3 of the second batch:

- Task 2: `tasks/2026-12-21-test-stock-taking/inventory.md` says, under "What I am unsure of", that the 38 tests of `drill-clarify` and the 33 of `drill-arbiter` were not read in full. Read both in full with the source they drive; list every pair or group of tests that check the same behaviour and every check a unit test could make instead; fold only the clear cases, keeping every assertion (merged into the test that remains, or moved to a unit test); a test that once caught a real fault is kept. Report the count before and after and each fold with its reason; the time saved is pending while the limit trial in wP:p4 runs.
- Task 3 (B2 of the inventory): the failure kinds that start one service each; share the setup where the tests do not depend on a fresh service, keeping every check. Done on this branch too, since it changes the same two files.
- Off limits: `src/**`; `drill-canaries`, `drill-journal`, `drill-never-recorded`, `drill-control-token`, `drill-revision`, `init`, `setup`, `drill-limit-wait`, `drill-service-error`, `drill-stop`, `service` (integration); every `drill-claude-login*`; `test/unit/database.test.ts`, `test/unit/journal.test.ts`; `test/helpers/harness.ts`, `test/helpers/orders.ts`. A task that needs one stops and says so.

## Usage limit (met during task 2)

- **Words shown:** `You've hit your 5-hour limit · resets 2:30am (Asia/Taipei)`.
- **When:** 2026-12-21T14:55:09Z (22:55 in Taipei).
- **Reset time:** 2:30am Asia/Taipei, that is 2026-12-22 02:30 (`resetsAt` 1797877800).
- **Window:** the 5-hour window, not the weekly one (`rateLimitType: "five_hour"`).
- **Other fields on record:** `apiError: "usage_limit_reached"`, `status: "rejected"`, `overageStatus: "rejected"`, `overageDisabledReason: "org_level_disabled"`.
- **Where this was read:** the session's own records, after the fact. The limit was not shown inside the conversation the agent sees: the request was refused and the next turn began after the reset. The sources are the job's timeline (`~/.claude/jobs/0fae599d/timeline.jsonl`, line 329, state `blocked`) and the session transcript (`~/.claude/projects/-Users-raychang-Workspace-vigivela--worktrees-test-fold-duplicate-role-drills/561eb103-626d-4c33-ad80-1fde0c63dc8b.jsonl`, line 3083, the assistant record of the refused request). Both hold the same words.
- **Where the work stood:** the four folds below were made in the working tree, not committed. Typecheck passed, both drills passed (65 pass, 0 fail), and the counts per file were taken. The refused request was the one after that count. Nothing was lost; the work went on from there after the reset (the next turn, 2026-12-21T18:31Z, 02:31 in Taipei).
- **What came before it in this session:** the first hand-over (open items 7 and 8) arrived at 2026-12-21T13:46:57Z (transcript), so the limit came 68 minutes later. In those 68 minutes this session did that batch's four tasks and this batch's first one, with their builds, unit suites, drills and a fresh verifier subagent for each task. The task files of those branches name them. The transcript holds no token count. Whether other use of this login (not the trial in wP:p4, which runs on its own login) counted in the same window is not on record here.

## What was read

- `test/integration/drill-clarify.test.ts` (1223 lines) and `test/integration/drill-arbiter.test.ts` (942 lines), in full.
- The source they drive, as far as the folds depend on it: `runResolution` (`src/engine/engine.ts:3813`), `clarifyPlan` and `questionToPerson` (`:5191`), `gate` (`:2777`), `transition` and its refusal `decision_not_pending` (`src/engine/transitions.ts:66`), the next action of a running order (`src/service/handlers.ts:486-499`, `roleDoes` `:401`), `src/engine/arbiter.ts` (`arbiterConclusion`, `arbiterRequest`, `arbiterNotPlayed`) and its unit tests (`test/unit/roles.test.ts:243`, `:547`).
- History: `git log -S` on the name of each test folded away. Each came in with its feature (`c84f39f`, `3dfaa2e`, `2c78a7f`) and no later commit changed it. No file under `tasks/` or `kb/` names one of them as a tripwire, so none is known to have caught a real fault.

## Groups of tests that check the same behaviour

drill-clarify (38 tests):

- **G1. A resolver call held open, then a cancel.** The same script (`asking('totals', 'fact_about_project', [{ respond: 'wait' }])`), the same flow up to the cancel, one code path per mode. Tests: "an order cancelled while the resolver works ..." (auto); "auto/shadow: while the resolver is asked the order is running at step resolve ..." (2); "shadow: a person cannot reply while the resolver's call is under way ..."; "auto/shadow: what the resolver returns after the order was cancelled changes nothing ..." (2). The next action's sentence depends on the step only (`handlers.ts:494`), and the refusal of a decision on a running order is `transition`'s, whatever the mode. **Folded** (F1).
- **G2. Who intervened.** "auto: an answer of the resolver is no intervention of a person; in shadow the person's reply is one" runs the scenarios of the first test (auto, an answer) and of "shadow: the person answers as before ..." again, in two services of its own, to read `interventions`. **Folded** (F2).
- **G3. A person's question under the clarify gate in auto.** "a question of any other category, an unknown one and none reach a person ..." (one service, five orders) and "a question that is a person's is recorded as before ..." (three services: `other` and none under the same policy, and a fact about the project with no policy). **Folded** (F3) for the two cases under the same policy. The case with no policy stays a test of its own.
- Looked at and left: "a question about the project reaches a person ... the gate, no wall, an executor without the role" against the case with no policy of G3, and against the restart tests of section 10. These are different inputs (no policy, a policy without the gate, no wall) and different moments (before the call, after a restart). Each reaches `gate()` from another state.
- Looked at and left: the six "a person answers, and the conclusion is escalate, where <kind>" tests. This is B2, task 3: one behaviour, six ways in, a service each.
- Looked at and left: "an answer longer than 300 characters ..." (auto and shadow, two services). Folding it into the first test or into the shadow test would change their answer text, which they assert in many places. Not a clear case.

drill-arbiter (33 tests):

- **G4. An arbiter call held open, then a decision.** "a person cannot decide the change while the arbiter is being asked" is the first half of "an order cancelled while the arbiter works ...": the same script, the same rules, the same wait. **Folded** (F4).
- Looked at and left: "a person may return a change the arbiter left to them ..." against the five "<kind> reaches a person ..." tests (escalate among them). The person's command differs (return, not approve), so this is not the same behaviour. It can share their service in task 3.
- Looked at and left: the second half of "with change.arbiter not set nothing changes ...", where the arbiter is set and the phase holds two usage entries, against "allow makes the revision with no person ...", which has one. Folding would change the allow test's usage figures. Not a clear case.
- Looked at and left: the multi-service loops ("a change the rules do not allow never reaches the arbiter ...", 3; "the change a resolver proposes is arbitrated like a worker's ...", 3; "the arbiter is not asked at a gate that is a person's, without a wall, or with no policy accepted", 3; "an executor that does not play the arbiter ...", 2; "an order with no tokens left ...", 2; "in shadow a deny is agreed with ...", 2; "a change the arbiter denied counts as a request ...", 2). Each case has its own policy, environment or recorded requests. They are not duplicates. Where a case could share a service, that is B2-like work and is left to task 3's judgement.
- Looked at and left: the five "<kind> reaches a person ..." and the five "in shadow, <kind> is concluded as an escalate ..." tests. This is B2, task 3.

## Checks a unit test could make instead

- The arbiter's sentence for each answer (`arbiterConclusion`) and the shape of its request (`arbiterRequest`) are unit-tested already (`test/unit/roles.test.ts:243`, `:547-553`). The drills' copies of those sentences come with what only a running service shows: the outcome recorded on the call, a raise and an answer out of shape going through `callRole`, the person's decision after. Nothing to move. The drills stay, sharing a service in task 3.
- The resolver's sentences for a failure (`src/engine/engine.ts:4093` and `applyClarification`) and the cut of a conclusion's reason to 300 characters (`:4217`) are written inline in the engine, not as functions. A unit test of them needs a change in `src/`, which is off limits now. Not moved.
- The routing of a question by its category (`known`, `engine.ts:3845`) is inline too. Same reason.

## Folds (task 2)

- **F1** (drill-clarify, G1): the loop "auto/shadow: what the resolver returns after the order was cancelled ..." now also asserts, before the cancel, everything the four other tests asserted:
  - the step `resolve` once `clarification_requested` is on record, and again while the call is open, with the order running;
  - no pending decision;
  - the next action's sentence `The resolver (scripted) is working out how the order can go on (started …)`;
  - the last event `clarification_requested` at the running state version;
  - one open block;
  - a reply refused with `decision_not_pending`, leaving state, version, pending decision and the question as they were, and no clarification by a person.

  Three of these were asserted in one mode only and are now asserted in both: the sentence (auto), the refused reply (shadow), and the cancel's closure (auto, already asserted by the loop as `outcome: cancelled`). Removed: "an order cancelled while the resolver works ...", "auto/shadow: while the resolver is asked the order is running at step resolve ..." (2), "shadow: a person cannot reply while the resolver's call is under way ...". −4 tests, −4 services.
- **F2** (drill-clarify, G2): `interventions.clarifications` is 0 with no clarification among `interventions.events` in the first test (auto). It is 1, with one clarification whose actor is a person, in "shadow: the person answers as before ...". Removed: "auto: an answer of the resolver is no intervention of a person; in shadow the person's reply is one". −1 test, −2 services.
- **F3** (drill-clarify, G3): the record of a person's question is now asserted in the one service of "a question of any other category ...", for all five categories: the `question_asked` event exactly, the pending decision exactly, the brief's commands, the waiting cause, the state, the step `execute`, no call. This is a helper, `assertRecordedAsBefore`. "a question that is a person's is recorded as before ..." keeps only the case with no policy, under the name "with no policy accepted a question about the project is a person's and is recorded as before ...". The count of tests is unchanged; −2 services.
- **F4** (drill-arbiter, G4): "an order cancelled while the arbiter works ..." first tries an approve while the call is open: refused, the order still running. Removed: "a person cannot decide the change while the arbiter is being asked". −1 test, −1 service.

## Counts

Run on this Mac, each file alone (`bun test --timeout 60000 <file>`). Before means the files of `origin/develop`, run under a temporary name in this worktree.

| File | Tests before | Tests after |
|---|---:|---:|
| `drill-clarify` | 38 | 33 |
| `drill-arbiter` | 33 | 32 |
| Both | 71 | 65 |

Services started: 9 fewer (F1 4, F2 2, F3 2, F4 1). The time saved is **pending**. The trial in wP:p4 runs on this Mac, so no timing now is fair. The times printed by those runs are not a measurement and are not reported as one. To take it later, with nothing else heavy running: `bun run build`, then `time bun test --timeout 60000 test/integration/drill-clarify.test.ts test/integration/drill-arbiter.test.ts`, at `58369ba` and at this branch.

## Checklist (task 2)

- [x] Read both files in full, and the source the folds depend on.
- [x] List the groups and the unit-test candidates (above).
- [x] Fold the clear cases (F1–F4), keeping every assertion.
- [x] `bun run typecheck` → exit 0.
- [x] `bun run build`, both drills → 65 pass, 0 fail.
- [x] `bun test test/unit` → 603 pass, 10 skip, 0 fail (no source changed; run for the record).
- [x] A fresh verifier: every assertion of a removed test is in the test that remains.
- [x] Commit (`bb7ff81`); report to wM:pD.
- [ ] Pending: the timing (above).

## Results (task 2)

- Commits: `0bcfd21` (this file, with the usage limit), `bb7ff81` (the folds), then this section.
- `bun run typecheck` → exit 0. `bun test test/unit` → 603 pass, 10 skip, 0 fail. `bun run build` → exit 0. `drill-clarify` → 33 tests, 0 fail; `drill-arbiter` → 32 tests, 0 fail (at `origin/develop`: 38 and 33, 0 fail).
- `dispatch-verifier`, fresh context → `VERDICT: PASS`. It matched every assertion of the removed tests against the tests that remain, fold by fold: none missing or weakened. Some are now asserted in both modes or for all five categories. It judged all four folds clear: each removed test started a service only to run the same scenario, and counted nothing across the service, restarted nothing and changed no environment. Its one note: it judged the old wait (`running` with one call) against `callIsOpen` by reading. Both pass.
- Pending: the timing (Counts).

## Task 3 (B2)

Not started yet. See its own section once done.
