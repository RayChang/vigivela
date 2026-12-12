# Stage 2: the ladder without a model

Stage 2 of the autonomous delivery design (`tasks/2026-12-12-autonomous-delivery-design/design.md`, sections 8, 11.1, 12 and 15; plan section "Autonomous delivery stages"). The user asked for it on 2026-12-12 ("好採用你的建議": the four decisions after the real-agent experiment, the fourth being "start stage 2 now").

- Branch: `feature/ladder-without-model`
- Worktree: `.worktrees/feature-ladder-without-model`
- Starting commit: `68ab93a`

## Goal

A blocked order is recorded as a block, recovers in place where it can, stops at fixed caps, resumes by itself after a passing failure, and reaches a person with a brief. Everything is driven by rules in code and proven with the scripted executor: no model, no network.

## Checklist

- [x] Read the engine, the decisions, the store, the report and the existing drills
- [x] Slice 1: block records, and the report's `autonomy` part (drill 1)
- [x] Slice 2: `needsDecision` category, the `needs_decision` block, the brief (drill 5)
- [x] Slice 3: the rules in force (test stand-in), U8, the review-round cap and `no_progress` (drill 4)
- [x] Slice 4: refused writes counted, the call ended at the caps (drill 2)
- [x] Slice 5: timed resume and its caps, kept across a restart (drill 3)
- [x] Slice 6: stop conditions
- [x] Slice 7: `status` and `report` in the CLI, spec and plan text, contract tests
- [x] `bun run build`, `bun run typecheck`, `bun run test`
- [x] Mutation checks: each new rule switched off makes its drill fail
- [x] Independent verification (`dispatch-verifier`, fresh context) → `VERDICT: PASS`
- [x] KB capture (decision page, lessons, log), KB lint
- [x] Results section

## Acceptance criteria

Each is a drill in `bun run test` that drives the compiled `vigivela`.

1. Strict scope, no person: the first attempt writes outside the deliverables and fails a criterion; the second reaches the goal inside them; the order closes with no decision by a person after the approval, and the report's `autonomy.blocks` holds one block of kind `out_of_scope` that ended `recovered` at rung 1.
2. With rules in force, three refused writes in a row end the call: the executor is stopped, the order waits for a person with a brief that lists the refused paths, and nothing was written outside the deliverables.
3. With `resume` in `auto`, a failure the executor reports as retryable is retried by the service with no decision by a person; when the failures go on, the retries stop at `resumeAttempts` and the order waits for a person. The same holds for the time allowance. A pending resume survives a restart of the service. A missing login is never retried.
4. A person's `retry` after a cap grants one round and no more: after the review-round cap and after the resume cap, the next failure reaches the person again at once.
5. A `needsDecision` with an unknown category waits for a person; the block record says the category is unknown.
6. With no rules in force (no stand-in): every drill that existed before this stage passes unchanged, and none of the caps applies.
7. With rules in force and the wall off: a retryable failure waits for a person although `resume` says `auto` (U8).
8. A stop condition the executor reports as met stops the order for a person; a `retry` lets one round run in which that condition does not stop the order again; a condition the agreement does not hold is not accepted as one.
9. A report stored before this stage reads `autonomy: null`.
10. `bun run build`, `bun run typecheck` and `bun run test` pass.

## Working notes

### Invariants

- With no rules in force every gate is `person` and no cap applies: the behaviour of phase 2 is unchanged (design section 6; spec, Autonomous delivery: "with no accepted policy it holds afterwards too"). Records are another matter: block records and the report's `autonomy` part are written for every order, because they observe and do not decide.
- Counters are kept per order, across its revisions, and derived from the records (reviews, events), so nothing can reset them: a person's `retry` grants one round because the count it is compared with has not changed.
- What an executor writes about its own work is a claim, never a control. A category only routes; a reported stop condition can only add a stop for a person.
- Migrations are forward-only and additive.

### Decisions

- **D1 Where the rules come from in this stage.** The policy file and its acceptance are stage 3. Stage 2 needs gate modes and caps to prove its drills, so the engine takes the rules in force from one function (`rules(projectId)`, `RulesSource` in `src/engine/ladder.ts`), which in this stage returns nothing unless the service was started with `VIGIVELA_TEST_POLICY=<file>` together with the scripted test executor (the same condition as the test faults). Stage 3 replaces the source with the accepted policy of the project; the engine does not change. Reason: the design's invariant ("nothing changes for a project until its owner accepts a policy") must hold for a real user between the stages.
- **D2 The caps apply only with rules in force.** `reviewRounds`, `no_progress`, the refusal caps and timed resume are new stops or new automatic acts. Without rules the attempt limit of the agreement stays the only bound, as today. Falsified by: a phase 2 drill that changes behaviour without the stand-in (criterion 6).
- **D3 U8 in one place.** `gateMode()` answers `person` for every gate when the wall is not in force, whatever the rules say. The caps still apply: they only make an order stop sooner.
- **D4 Which blocks get a record.** The ten kinds of design section 8.3. A blocked order of another cause (a revoked grant, an executor error that is not retryable, an unusable proposal) gets no block record; it still gets a brief.
- **D5 One record per kind while it is open.** A second failure of the same kind for the same order adds a step to the open record. A block of the work loop (`out_of_scope`, `protected`) ends `recovered` when a later review has no failed criterion, `superseded` when the loop is stopped by `no_progress`, `rounds` or `limits`, and `person` when a person closes the order. A block the order waits on ends `person` with the command, or `recovered` when the service got past it by itself.
- **D6 `out_of_scope` and `protected` are opened at the failed review**, not at the refusal or the import: a change that was left out and did not keep any criterion from passing is not a block (design 8.3: "Import left out a change and the criteria then failed"). The left-out changes are in the report either way.
- **D7 The brief is computed when the order is read**, not stored: its commands carry the state version, which is known only after the write. It is attached to `resolve_block` and `answer_question`. `approve_revision`, `approve_change` and `judge_criteria` get none in this stage: they are not blocks, and their records keep the shape the phase 2 drills assert.
- **D8 Rungs that do not exist yet.** The resolver (rung 2) is stage 5 and the arbiter and budget extension (rung 3) are stages 3 and 5. A block whose first rung is 2 or 3 goes to rung 4 in this stage, and its record says that no higher rung is built.
- **D9 Which failures resume.** A retryable error, `quota` and `other`. `login` never (floor, item 6). `not_installed` neither: only a person can install the executor, and an order that waited a day for it without telling anyone would be the opposite of the aspiration. Assumption; falsified by an executor that reports `not_installed` for a passing condition.
- **D10 The delay.** First delay `resumeFirstDelaySeconds` (default 30), doubled each time. A resume is scheduled only while fewer than `resumeAttempts` were made for the order and the delays so far plus the next one stay inside `resumeMaxWaitHours`. "A quota wait resumes when the quota window ends" is deferred: no executor reports the end of its window yet (see Open items).
- **D11 Stop conditions.** They are free text, so no code can evaluate them. In this stage the worker reports that one is met (a new response kind, `stopConditionMet`, naming the condition word for word); the service accepts it only if the agreement in force holds that condition. This is a claim that can only add a stop, like the "needs a person" mark of design section 9. The evaluator of stage 5 becomes a second source. A person's `retry` is recorded on the block as the override, and the next execution request names the overridden condition; a report of the same condition in that round is not a new stop, it is a failed call.
- **D12 T3 (design section 16).** The three contract changes that are not additive (design section 14: `Authorization.policy` gaining a value, `UsageSummary.byPhase` gaining a key for a new phase, `InterventionSummary` gaining counts) stay inside `schemaVersion` 1. Reason: no reader outside this repository exists before the pilot, and each such change gets a contract test. None of the three is made in this stage; the spec sentence is written with the first one (stage 3). What this stage adds to public records are new fields (`OrderStatus.blocks`, `DeliveryReport.autonomy`, an optional `brief` on two kinds of pending decision), which are additive; a stored report without `autonomy` reads `null`.
- **D13 Dispatch.** A single dependency chain: every slice changes `src/engine/engine.ts` and the shared contracts. Main session; one read-only verifier at the end (`dispatch.md`).
- **D14 Retry timers are armed outside the workflow run.** Found by the first run of the resume drills: with a 50 ms wait the order stayed `queued` for ever, while the restart drill (2 s wait, armed at start) passed. Hypotheses: (a) the claim of the failed attempt was still held (ruled out: the claim was `released`); (b) the workflow resumed but never reached a step (confirmed with temporary trace lines: `invoke` returned without entering the wait step). Cause: LangGraph carries the context of a run through anything started inside it, a timer included, so a workflow started from that timer is taken for a part of the finished run and does nothing. Fix: `armResumes()` is called by the runner in `kick`, after the run returned, never inside a step. Tripwire: the resume drills use a 50 ms wait; arming inside the run again makes four of them time out, and removing the arming in `kick` fails the restart drill (mutation M21).
- **D15 Test discovery is limited to `test/`** (`bunfig.toml`, `[test] root`). The `test/` in `bun test --timeout 30000 test/` is a substring filter, not a directory, so the script also ran `tasks/2026-12-12-real-agent-wall-spike/spike/sample/test/slug.test.ts`, the stub the real-agent experiment hands to an agent, which fails by design (five tests). This was already so on the starting commit `68ab93a` (checked there: `bun test --timeout 30000 test/ -t "lowercases and joins words"` runs that file and fails). Source: Bun's test discovery documentation, read with `ctx7` on 2026-12-12.
- **D16 A wait longer than a timer can hold.** `setTimeout` takes no wait above 2^31 ms and fires at once when given one. A long first wait or many doublings can pass that. The timer is cut to 2,000,000,000 ms and `resume()` arms again when it fires before the time recorded on the block. Either guard alone keeps the order from being retried early; the drill fails when both are removed (M28).
- **D17 `status` in text shows the open blocks; its JSON and the report carry every block.** A person reading the status wants what stops the order now; the history is in the report.
- **D18 Two guards that cover each other.** `resume()` returns when the block has ended and also when the order moved on from the version the block waited at. A person's decision trips both, so removing the first alone changes nothing a drill can see (M22). Both stay: the second also covers an order that moved without ending the block.

- **D19 A scheduled retry is checked again before it is made.** Found by the independent verifier (medium): the rules and the wall were checked only when the retry was scheduled; a service that came back with the wall off still made the retry it had scheduled, against U8. Red first: the drill "a retry that was pending is withdrawn…" closed the order as succeeded where it expected it to wait. Fix: `resumeBarred()` is asked when a retry is scheduled, when its timer is armed and when it fires; a barred retry is withdrawn (the block goes to rung 4 with the reason) and the order waits for a person at the same state version. The time of a pending retry is no longer written into the stored waiting reason, where it would have stayed after a withdrawal; the status adds it while the retry is pending.

- **D20 A retry that cannot be armed is skipped and said once.** Found by the second independent verifier, who rated it low from reading: `armResumes()` ran outside the runner's error handling, so an error in it would leave the other retries unarmed. Red first: the drill "a retry whose record is damaged…" (a block that names an order that does not exist) did not merely leave the other order waiting: the service process ended at its start. Fix: each block is armed inside its own error handling; a block that cannot be armed is skipped, said once in the log, and tried again at the next run of any order's workflow, so that an error that passes does not cost the retry. The order behind a damaged record waits for a person, who can still decide. After the third independent check: `armResumes()` raises no error at all (reading the pending retries is guarded too), and the timer's callback is guarded, because nothing catches what a timer raises. Not covered by a drill: an error that passes while a retry is armed (it needs a database that fails once); the code path is the same as for the damaged record up to the second try.
  After the fourth check: a retry whose recorded time cannot be read is withdrawn instead of armed (red first: the damaged-record drill found that order `closed`, retried at once, because a timer given no number fires immediately), and the memory of a failed try is dropped once its block is no longer pending.
- **D21 The restart drills do not depend on how fast the machine is.** The third check noted that a drill which stops the service inside a wait of a few seconds fails on a slow machine. The drills that must stop or decide before a retry now use a wait of ten minutes, and where the retry must then happen, the drill makes it due in the record while the service is stopped. The drills where the retry must simply happen keep their 50 ms wait. One drill needs the timer to fire while the service runs, after a person's decision ("a retry that comes due after a person decided does nothing"): it uses a wait of three seconds, asserts that the decision landed before the retry was due, and then waits for the recorded time to pass.

## Open items

One list, in the order they matter.

Answered by the user on 2026-12-12, after the report of this stage:

1. Merging: done (Results, Merge). This branch, which holds the two before it (`feature/isolated-work-import`, `chore/real-agent-wall-spike`), went to `develop` by a fast-forward.
2. Memo items 1 to 3 of `tasks/2026-12-12-autonomous-delivery-design/todo.md`, Open items D: decided, and recorded there and in the design as U11 to U13.
4. Two leftover folders of stand-in files from the real-agent experiment, outside the repository, named in the task file of that experiment: the user deletes them and asked for the command.

Waiting for the user:

3. Details that were public before these tasks (an account name in a path in two handoff documents, a home path in two task files of 2026-12-11, the name of another product of the user): remove them or leave them. They are listed in `tasks/2026-12-12-real-agent-wall-spike/todo.md`. The user did not follow the question as it was put; it is put again in plainer words.

Follow-ups, each with where it lands and why it was left:

5. Stage 3 replaces the source of the rules: `loadRules` in `src/service/server.ts` reads the accepted policy of the project instead of `VIGIVELA_TEST_POLICY`. Until then no real project has rules in force, so the caps and the retry by the service are proven only in drills.
6. `shadow` mode: `gateMode` already answers `shadow`, and nothing records the system's decision beside the person's. Stage 3 (`system_decisions`, design section 12). Today a gate in `shadow` behaves like `person`.
7. Reviewing again by rule when a criterion could not be checked (`unverified`): `reviewNode` in `src/engine/engine.ts` sends it to a person with the step "Reviewing again by rule is not built". It needs the `unblock` gate, which needs rules a real project can accept (stage 3).
8. A quota wait that ends when the quota window ends (D10): `waitOnExecutor` in `src/engine/engine.ts`. No executor reports the end of its window yet (stage 4).
9. `autonomy.assumptions` is always empty: nothing records an assumption until the resolver and the evaluator exist (stage 5).
10. Stage 1b (the sandbox runtime as the wall's engine), recorded in the plan, not started.
11. The brief of `approve_revision`, `approve_change` and `judge_criteria` (D7): none in this stage. It belongs with the gates that decide them (stages 3 and 5).
12. From the last independent check, both low: `resume()` in `src/engine/engine.ts` compares the recorded time with the clock and would retry at once if that time became unreadable after its timer was armed, which needs the database to be edited under a running service (the arming path refuses such a time); and the drill "a retry that comes due after a person decided does nothing" fails, loudly, on a machine that takes more than three seconds to record a decision. Left because neither is reachable in use, and each further change would need a further independent check.

## Results

Starting commit: `68ab93a`. Nothing was pushed; every commit of this stage is local.

### Checks, on the final code

| Command | Result |
|---|---|
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0: 215 pass, 0 fail in 38 files; checkpointer conformance the same as `MemorySaver` (710 pass, 10 runner incompatibilities on both, as before) |
| `bun ~/.agents/skills/kb-wiki/scripts/lint.ts` | 0 errors, 0 warnings, 0 info |

On the starting commit `bun run test` was red with five failures that are not the product's (D15); the 178 tests of the product passed there and pass unchanged here. The one change to an existing test file is one added line in `test/unit/database.test.ts` (the new table). New: 27 drills in `test/integration/drill-ladder.test.ts` and 10 unit tests in `test/unit/ladder.test.ts`.

### Acceptance criteria

All in `test/integration/drill-ladder.test.ts` unless a file is named.

| # | Drill |
|---|---|
| 1 | "strict scope, no person…"; also "a change that stayed out without failing a criterion is no block" |
| 2 | "with rules in force, three refused writes in a row end the call…"; "a write that goes through resets the count in a row…" |
| 3 | "with resume in auto, a retryable failure is retried by the service…"; "a retryable failure during intake is retried the same way…"; "retries by the service stop at their cap…"; "…stop when the next wait would pass the time allowance"; "a pending retry survives a restart of the service"; "a missing login and a missing installation are never retried by the service" |
| 4 | "retries by the service stop at their cap; a person's retry then grants one try and no more"; "the cap on reviews stops the work loop; a person's retry grants one round and no more" |
| 5 | "a question waits for a person whatever its category says; an unknown category is recorded as unknown" |
| 6 | The 178 earlier tests; "with no rules in force no cap applies…"; "…the work loop has no cap but the attempts of the agreement"; "…a retryable failure waits for a person, as before" |
| 7 | "without a wall the service decides nothing by itself, whatever the rules say"; "a retry that was pending is withdrawn when the service comes back without a wall, or without the rules" |
| 8 | "a stop condition the executor reports stops the order for a person; a retry goes on for one round only" |
| 9 | "a report stored before blocks were recorded reads autonomy: null" |
| 10 | The table above |

Beyond the criteria: "two reviews in a row with the same failures stop the work loop…", "no block outlives its order…", "a retry whose record is damaged…", "a retry that comes due after a person decided does nothing", "a wait longer than a timer can hold is not cut short", "a person who decides during the wait is not overtaken by the retry", "test rules are refused when they name something unknown, and ignored without the test executor", "status lists the blocks of an order, open and ended".

### Mutation checks

32 rules or guards were switched off one at a time, each followed by the drill meant to catch it. 30 were caught. Two were not, because another guard covers the same case; both stay, with the reason: the first of two guards in `resume()` (D18), and the gate check at the time a retry is scheduled, which the check at arming repeats at once (D19). With every guard of `resume()` removed together the drill "a retry that comes due after a person decided does nothing" fails.

### Independent verification

Five read-only checks, each by a fresh `dispatch-verifier` that had not written the code. Each ran build, typecheck and the full suite itself.

1. The whole stage: `VERDICT: PASS`. One medium finding: a retry scheduled before a restart was still made after the service came back without a wall (fixed, D19). One low: three record shapes had no exact-keys assertion (added).
2. The fix of D19: `VERDICT: PASS`. One low finding from reading, which the regression drill showed to end the service at its start (fixed, D20).
3. The fix of D20: `VERDICT: PASS`. Notes: an error could still escape from a timer; a passing error cost the retry; restart drills depended on machine speed (answered, D20 and D21).
4. Those answers: `VERDICT: PASS`. Notes: an unreadable retry time was armed and fired at once; one drill no longer exercised the timer (answered, D20 and D21).
5. Those two answers: `VERDICT: PASS`. Two low notes, kept as follow-ups (Open items 12): a hardening idea for a record edited while the service runs, and the three-second wait of one drill, which is the trade-off of D21.

### What changed in `docs/`

- `docs/vigivela-implementation-spec.md`: the rows "Execution record" and "DeliveryReport" of "Versioned records" (refused writes, `blocks`, `brief`, `autonomy`); the adapter's response kinds (`stopConditionMet`, the `category` of `needsDecision`); under "Autonomous delivery" the paragraphs on blocks, the brief, the caps, the retry by the service, stop conditions and questions.
- `docs/vigivela-implementation-plan.md`: one paragraph after the stage table saying that stage 2 is built, where its rules are in force, and what was left for later stages.

### Artifacts

- Code: `src/engine/ladder.ts`, `src/engine/blocks.ts`, `src/store/blocks.ts` (new); `src/engine/engine.ts`, `src/engine/claims.ts`, `src/engine/report.ts`, `src/service/decisions.ts`, `src/service/handlers.ts`, `src/service/server.ts`, `src/executor/adapter.ts`, `src/executor/scripted.ts`, `src/store/engine.ts`, `src/store/execution.ts`, `src/store/migrations.ts` (version 8), `src/core/contracts.ts`, `src/cli/format.ts`.
- Tests: `test/integration/drill-ladder.test.ts`, `test/unit/ladder.test.ts`, `test/unit/database.test.ts`; `bunfig.toml`.
- Knowledge base: `kb/wiki/lessons/ladder-without-model.md` (new), `kb/wiki/decisions/autonomous-delivery.md`, the index and the log.

### Merge

On 2026-12-12 the user asked for the merge. Before the push the whole outgoing change (30 commits against `develop`, 8,549 added lines, and every commit message) was searched for private details on plain git output; the search found the made-up path of `test/unit/wall.test.ts` over the whole tree, and in the outgoing lines only that path and the names of the two leftover folders of the real-agent experiment, which were public on that experiment's branch already. The repository was public, with no pull requests. `develop` went from `9739c0e` to `ab2af10` by a fast-forward (`git push origin feature/ladder-without-model:develop`), and the local `develop` followed. It holds stage 1, the real-agent experiment and this stage.

### Failed or pending checks

- None failed.
- Not run, and why: the stage on a Mac (the wall there is stage 1b; this stage adds nothing that depends on the platform); any real executor (stage 4); an error that passes while a retry is being armed (D20: it needs a database that fails once).
- No real project can meet the caps or the retry by the service yet: rules reach the engine only through the test-only file until stage 3 (Open items 5).
