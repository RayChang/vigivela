# Inventory of the Vigivela test suite, and where its time goes

Made on 2026-12-21 for item 30 of `tasks/open-items.md`. It changes no test. The aim is the time a person waits for the whole suite before a merge (about 43 minutes on Linux, 25 on a Mac), not the number of tests.

## Summary first

- The suite is 115 files. A run of `9939cdb` on a Mac took 1536.7 s; its per-test lines add up to the same figure. **Drills (`test/integration`) are 740 timed tests and 1506.6 s (98%). Unit tests are 539 tests and 24.0 s. The 10 contract tests are 5.9 s.**
- Most drills are not slow one by one: the median drill takes 1.21 s, and 477 of 740 take between 0.7 and 2 s. Time goes to two places. (1) **42 tests of 5 s or more add up to 517 s (34% of the run)**, and nearly all of that is the test waiting in real time for a timer the product sets as a constant (5 s, 15 s, 30 s, 60 s). (2) The remaining ~1000 s is the ordinary cost of about 830 drills, each starting its own sandbox and service.
- The five candidates that save most (Mac seconds): shorter notice timers in `drill-notify` (about 130), the 5 s second try in `drill-service-error` (about 60), the real 60 s renewal limit in `drill-claude-login-renewal` (about 59), the 30 s and 2 s timers in `drill-wait` (about 40), and the 3 s call limits and 4 s fixed delays in the Claude Code role drills (about 25). They need a test way to shorten four product constants, except the last. Together with the smaller ones below the estimate is **about 345 s, 5.8 minutes of the Mac's 25.6 (23%)**. On Linux the waits are the same in seconds, so the gain is about 6 minutes of 43 (about 14%); that is an inference, not a measurement.
- No test is proposed for deletion. Every candidate keeps its check and removes only waiting or a repeated setup.

## 1. Every test file

Counts and times are from the Mac run (its output, kept outside the repository; sorted by time). "Tests" counts every line of the run, skipped ones included (a skipped test has no time). Linux runs about 1.7 times slower, and also runs the bubblewrap-engine variants that the Mac skips, so a Linux file is slower than its Mac time suggests. `drill-limit-roles` is new and has no timing. "Kind": drill means it drives the built `dist/vigivela` from separate processes; script dry run means it runs a `scripts/live-*.ts` against a stand-in.

| Path | Tests | Mac time (s) | Kind | Guards |
|---|---:|---:|---|---|
| `test/integration/drill-notify.test.ts` | 10 | 188.9 | drill | owner's program told once per wait: trial, overlap, timeout, restart, doctor |
| `test/integration/drill-claude-login-renewal.test.ts` | 25 | 132.9 | drill | renewal of Claude Code login before each run; holds; 60 s limit |
| `test/integration/drill-claude-code-roles.test.ts` | 22 | 102.2 | drill | Claude Code (stand-in) plays evaluator, resolver, arbiter; time limits; billing change |
| `test/integration/drill-service-error.test.ts` | 14 | 89.7 | drill | error inside the service: second try, then the owner; no call left open |
| `test/integration/drill-wait.test.ts` | 8 | 60.6 | drill | `vigivela wait` and the list mark for orders that need the owner |
| `test/integration/drill-clarify.test.ts` | 38 | 51.9 | drill | clarify gate: resolver answers worker questions, shadow, caps, late answers |
| `test/integration/live-roles-dry.test.ts` | 38 | 49.9 | script dry run | dry run of scripts/live-roles.ts (option parsing, record, full run, canary) |
| `test/integration/drill-canaries.test.ts` | 29 | 48.4 | drill | canaries: known-bad cases replayed to the evaluator, runs, holds, limits |
| `test/integration/drill-holdout-links.test.ts` | 33 (8 skipped) | 43.5 | drill | hidden paths: every spelling (link, dir link) against every consumer, both wall engines |
| `test/integration/drill-arbiter.test.ts` | 33 | 42.3 | drill | arbiter at the change gate: allow/deny/escalate, shadow, restart, guards |
| `test/integration/drill-holdout.test.ts` | 41 (3 skipped) | 42.2 | drill | holdout checks: hidden paths kept from worker/resolver/evaluator; draft refusals |
| `test/integration/drill-resolver.test.ts` | 35 | 41.2 | drill | resolver at the unblock gate: approach, caps, tokens, shadow, restart |
| `test/integration/drill-judge.test.ts` | 21 | 40.9 | drill | evaluator judges at accept: pass/fail/pending, run tool, shadow, restart |
| `test/integration/drill-claude-code.test.ts` | 18 (1 skipped) | 39.3 | drill | Claude Code as the work executor: calls, walls, quota wait, usage, time limit |
| `test/integration/drill-ladder.test.ts` | 26 | 34.1 | drill | ladder without a model: blocks, caps, service retries, restart |
| `test/integration/drill-audit.test.ts` | 13 | 29.9 | drill | sampled audit of orders closed with no person judging |
| `test/integration/drill-model-api.test.ts` | 14 | 28.2 | drill | model API adapter: orders, key reference, limits, failures |
| `test/integration/drill-basic-policy-roles.test.ts` | 12 | 26.2 | drill | roles in the shipped basic policy, in shadow (scripted and stand-in Claude Code) |
| `test/integration/setup.test.ts` | 23 (2 skipped) | 24.6 | drill | `vigivela setup`: questions, key handling, sign-in, outside a terminal |
| `test/integration/drill-role-process.test.ts` | 22 (11 skipped) | 24.5 | drill | a judging role may spawn a process (the `spawn` tool), walls, leftovers |
| `test/integration/drill-policy.test.ts` | 10 | 23.8 | drill | owner's policy: admission rules, ceilings, shadow, no wall |
| `test/integration/doctor.test.ts` | 24 | 21.0 | drill | `vigivela doctor`: what blocks an order, one remedy per finding, read-only |
| `test/integration/drill-limit-wait.test.ts` | 14 | 20.6 | drill | work waits for the subscription limit: no attempt used, nobody asked |
| `test/integration/live-claude-code-dry.test.ts` | 5 | 20.5 | script dry run | dry run of scripts/live-claude-code.ts against the stand-in program |
| `test/integration/contract-executors.test.ts` | 14 | 18.5 | drill | one contract suite per real executor adapter (request, result validation, usage, stop) |
| `test/integration/drill-tryout.test.ts` | 23 | 17.4 | drill | try-out of an executor: outcomes, limits, save, wall |
| `test/integration/drill-key-file.test.ts` | 12 (2 skipped) | 17.3 | drill | project key file: used per call, refused when unsafe, hidden from executors |
| `test/integration/drill-mac-wall.test.ts` | 13 | 16.8 | drill | Mac wall (srt): keychain, leftover processes, scratch space (Mac only) |
| `test/integration/drill-command-check.test.ts` | 14 | 16.2 | drill | registered command checks: run once per review, time limit, environment |
| `test/integration/drill-negotiate.test.ts` | 16 | 15.7 | drill | contract before work: evaluator reviews the draft, rounds, caps |
| `test/integration/drill-executor-process.test.ts` | 7 | 13.1 | drill | executor as a separate process: recorded, stopped, survives service kill |
| `test/integration/drill-model-roles.test.ts` | 8 (1 skipped) | 12.8 | drill | model API plays the judging roles |
| `test/integration/drill-walls.test.ts` | 14 (5 skipped) | 12.1 | drill | walls: process sees only its copy; with/without wall; kill; no wall |
| `test/integration/drill-billing-recovery.test.ts` | 6 | 12.0 | drill | quota/billing boundary and recovery after kill, both real adapters |
| `test/integration/drill-import-scope.test.ts` | 10 | 10.5 | drill | work copy and import: only declared scope is brought in |
| `test/integration/drill-standing-check.test.ts` | 5 | 9.6 | drill | standing checks and the files they rest on |
| `test/integration/drill-model-limit.test.ts` | 6 | 8.4 | drill | token limit holds for intake, review draft and judgment calls |
| `test/integration/init.test.ts` | 10 | 8.4 | drill | `vigivela init` in a pseudo-terminal (needs script(1)) |
| `test/integration/drill-machine-key.test.ts` | 5 (1 skipped) | 6.4 | drill | machine key file shared by projects; refused when readable by others |
| `test/integration/drill-revision.test.ts` | 6 | 5.7 | drill | a material change opens a new revision and invalidates claims |
| `test/integration/drill-baseline.test.ts` | 6 | 5.6 | drill | baseline of tool criteria before work (already-passing criteria) |
| `test/integration/drill-holdout-case-names.test.ts` | 2 | 5.3 | drill | hidden paths named in another case (Mac only) |
| `test/integration/drill-case-names.test.ts` | 4 | 5.0 | drill | case-insensitive file systems: secrets directory protections (Mac only) |
| `test/integration/drill-stale-acceptance.test.ts` | 5 | 5.0 | drill | acceptance refused when a reviewed file changed |
| `test/integration/drill-claude-login.test.ts` | 5 (1 skipped) | 4.9 | drill | Claude Code uses Vigivela's own login directory; place checks |
| `test/unit/sandbox-runtime.test.ts` | 35 (7 skipped) | 4.5 | unit | sandbox-runtime wall pieces, one real wall |
| `test/integration/drill-review-again.test.ts` | 4 | 4.4 | drill | reviewing the same candidate again after a cause is resolved |
| `test/integration/drill-sandbox-runtime.test.ts` | 6 (2 skipped) | 4.4 | drill | wall on the sandbox runtime: hosts, scratch, hidden directory |
| `test/integration/machine-settings.test.ts` | 10 (3 skipped) | 4.4 | drill | machine settings: token needed, rows kept, reference not value |
| `test/unit/claude-code.test.ts` | 49 | 4.3 | unit | Claude Code adapter pieces: payer, usage, output parsing, prompt |
| `test/unit/credentials.test.ts` | 8 | 4.0 | unit | credential references read from the store's program |
| `test/integration/drill-rework.test.ts` | 4 | 3.9 | drill | first delivery and rework against tool-checked criteria |
| `test/integration/drill-usage.test.ts` | 4 | 3.6 | drill | counting interventions and usage per call and model |
| `test/integration/drill-stop.test.ts` | 4 | 3.6 | drill | stop safely: attempt/token limits, cancel and revoke fence the worker |
| `test/integration/drill-clarify-authorize.test.ts` | 3 | 3.5 | drill | intake question answered by rule or person, survives restart, then authorize |
| `test/integration/drill-control-token.test.ts` | 4 | 3.4 | drill | control token required for acting commands |
| `test/integration/drill-recovery.test.ts` | 2 | 3.3 | drill | recover an external effect after a hard stop |
| `test/unit/command.test.ts` | 10 | 3.0 | unit | check command execution: status, hash, time limit, environment |
| `test/contract/machine-settings.test.ts` | 4 | 2.9 | contract (built service) | shape of machine settings, wall look, notify program, default executor |
| `test/integration/drill-uncovered-defect.test.ts` | 3 | 2.8 | drill | defect found after delivery that no criterion covered |
| `test/integration/orders.test.ts` | 4 | 2.8 | drill | submit: idempotent request ID, wording kept, invalid refused |
| `test/integration/drill-status-words.test.ts` | 2 | 2.1 | drill | `status` says who acts next in plain words |
| `test/integration/service.test.ts` | 5 | 2.1 | drill | service lifecycle: autostart, single instance, newer DB refused |
| `test/integration/phase1-gate.test.ts` | 1 | 2.1 | drill | phase 1 gate: project ID stable, order survives restarts |
| `test/integration/drill-concurrent.test.ts` | 2 | 2.0 | drill | two replies to one state / two workers on one step: one wins |
| `test/integration/live-script.test.ts` | 1 | 1.8 | script dry run | dry run of scripts/live-model-api.ts against the stand-in model |
| `test/unit/fake-claude.test.ts` | 19 | 1.7 | unit | the stand-in `claude` itself (renewal behaviour) |
| `test/contract/login-show.test.ts` | 2 | 1.3 | contract (built service) | shape of the `login.show` answer |
| `test/unit/model-api-requests.test.ts` | 14 | 1.1 | unit | how often a turn is sent to the model API (stand-in on loopback) |
| `test/integration/drill-impact.test.ts` | 1 | 1.0 | drill | observe impact: metric, baseline, observation window |
| `test/integration/checkpoint-resume.test.ts` | 1 | 1.0 | drill | order survives a killed service via the checkpoint in SQLite |
| `test/unit/holdout.test.ts` | 39 | 1.0 | unit | holdout pure parts: hiddenAt for every spelling, readers, work copy, 600 link arrangements |
| `test/unit/model-api.test.ts` | 43 | 1.0 | unit | model API adapter parts needing no service |
| `test/contract/setup.test.ts` | 1 | 0.9 | contract (built service) | shape of the `setup --json` outcome |
| `test/contract/tryout.test.ts` | 1 | 0.8 | contract (built service) | shape of the `tryout.run` answer and the saved default |
| `test/unit/secrets.test.ts` | 15 (1 skipped) | 0.6 | unit | project key file rules |
| `test/unit/database.test.ts` | 18 | 0.5 | unit | database migration of a version 3 database |
| `test/unit/policy.test.ts` | 29 | 0.5 | unit | policy file and gate rules without a service |
| `test/unit/lock.test.ts` | 7 | 0.4 | unit | single-instance lock between processes |
| `test/unit/process.test.ts` | 4 | 0.3 | unit | executor process stopping by group and start time |
| `test/unit/ladder.test.ts` | 14 | 0.2 | unit | ladder rules and block records |
| `test/unit/machine-keys.test.ts` | 19 | 0.1 | unit | writing a machine key; reading from a terminal |
| `test/unit/login-holds.test.ts` | 6 | 0.1 | unit | renewal hold records and migration |
| `test/unit/workcopy.test.ts` | 12 | 0.1 | unit | work copy contents and read-back |
| `test/unit/masking.test.ts` | 4 | 0.1 | unit | masking program output; speed on long text |
| `test/unit/openai-responses.test.ts` | 26 | 0.1 | unit | OpenAI Responses API request and answer handling |
| `test/unit/claims.test.ts` | 5 | 0.1 | unit | claim check and write fence across two connections |
| `test/unit/executors.test.ts` | 4 | 0.1 | unit | adapter chosen per project, kept while choice is unchanged |
| `test/unit/projectview.test.ts` | 7 | 0.1 | unit | what an executor may see of a project |
| `test/unit/wall.test.ts` | 17 (2 skipped) | 0.1 | unit | wall command line contents |
| `test/unit/canaries.test.ts` | 7 | 0.1 | unit | canary variants, runs, case files (pure) |
| `test/unit/claude-code-probe-detail.test.ts` | 1 | 0.0 | unit | probe detail of the Claude Code adapter |
| `test/unit/usage-facts.test.ts` | 12 | 0.0 | unit | models, turns, duration, end of a usage entry |
| `test/contract/login-renewal.test.ts` | 2 | 0.0 | contract (built service) | shape of the login-renewal records (attempt event, usage phase) |
| `test/unit/audit.test.ts` | 5 | 0.0 | unit | sampled-audit marking arithmetic and share rule |
| `test/unit/protected-paths.test.ts` | 10 | 0.0 | unit | standing checks and protected files |
| `test/unit/discovery.test.ts` | 6 | 0.0 | unit | case-insensitive directory equality |
| `test/unit/install-remedy.test.ts` | 2 | 0.0 | unit | remedy text for a missing wall tool |
| `test/unit/roles.test.ts` | 12 | 0.0 | unit | judging roles at the executor boundary |
| `test/unit/checks-file.test.ts` | 4 | 0.0 | unit | checks file validation |
| `test/unit/role-schemas.test.ts` | 12 | 0.0 | unit | schemas of the judging roles' answers |
| `test/unit/command-verdict.test.ts` | 6 | 0.0 | unit | runs to verdict; proposal to criteria |
| `test/unit/format.test.ts` | 15 | 0.0 | unit | plain output formatting lines |
| `test/unit/limit-wait.test.ts` | 9 | 0.0 | unit | limit-wait rules: row, doubling wait, bounds |
| `test/unit/usage.test.ts` | 14 | 0.0 | unit | token totals; unknown calls |
| `test/unit/baseline.test.ts` | 2 | 0.0 | unit | baseline of criteria (pure) |
| `test/unit/judging.test.ts` | 8 | 0.0 | unit | evaluator at accept without a service: verdicts to conclusions |
| `test/unit/words.test.ts` | 2 | 0.0 | unit | words for who works on an order |
| `test/unit/negotiation.test.ts` | 6 | 0.0 | unit | what the evaluator's agreement writes into a draft |
| `test/unit/notices.test.ts` | 3 | 0.0 | unit | sentences told to the owner's program |
| `test/unit/paths.test.ts` | 3 | 0.0 | unit | socket path length limits |
| `test/unit/service-error.test.ts` | 2 | 0.0 | unit | sentence for a service error that stopped an order |
| `test/unit/autonomy-decisions.test.ts` | 1 | 0.0 | unit | report lists auto decisions vs referred to a person |
| `test/unit/resolve.test.ts` | 3 | 0.0 | unit | project resolution (pure) |
| `test/integration/drill-limit-roles.test.ts` | 7 (not in run) | n/a | drill | judging roles wait for the subscription limit (new, not in the Mac run) |

Notes on the table. Unit tests total 24.0 s and none of them is a candidate. Four unit files take 3 s or more each (`sandbox-runtime` 4.5 s, `claude-code` 4.3 s, `credentials` 4.0 s, `command` 3.0 s; 15.8 s together); I did not look into them. The contract files start a service and cost 5.9 s in all.

## 2. Candidates

Time saved is in Mac seconds, estimated from the Mac log; where it is a guess it says so. "Fault" says whether the test, or its file, is known to have caught a real fault. For every candidate I recommend keeping the check and changing only how it waits or sets up.

### A. Drills that wait in real time

These are the largest group. The wait is a constant in the product, so the drill has to sit through it. The tests already shorten what they can through the script or policy (`resumeFirstDelaySeconds: 0.05`, `--call-timeout 3`). What is missing is a way to shorten the constants listed here. The product has two precedents for a test-only environment variable (`VIGIVELA_TEST_FAULT`, `VIGIVELA_TEST_EXECUTOR`, `src/` grep), so the same pattern would serve. The alternative for each is a unit test of the decision with a fake clock, plus one short drill of the wiring. This needs a change in `src/`, which this task does not make.

**A1. The owner's program is told once per wait: `test/integration/drill-notify.test.ts` (10 tests, 188.9 s, the slowest file).**
- Tests concerned and their times: "the program is tried, saved, and then run once for each wait ..." 41.7 s; "a program that fails, hangs with a child, or is gone ..." 33.4 s; "the waits that were there, one decided before its turn ..." 27.0 s; "a service that stops or dies while the program runs ..." 21.8 s; "a program that is missing, fails or hangs is not saved ..." 17.2 s; "an order nobody can work on is told ..." 16.4 s; "an order has the same events, requests and report with a program named as without one" 12.3 s; "a trial asked for while a notice runs ..." 7.3 s; the two last ones 5.8 s each.
- Evidence: the service looks for waiting orders every 5 s (`LOOK_EVERY_MS = 5_000`, `src/service/notices.ts:23`), a notice's program has 15 s (`LIMIT_MS = 15_000`, `notices.ts:24`) and a trial has 40 s (`NOTIFY_WAIT_MS`, `src/cli/setup.ts:45`). The drill waits for them: the helper `anotherLook` (about line 80 of the test) submits an order and waits until it is told, "it goes through them from the oldest on", and is called in five tests; `waitFor(..., 20_000 / 25_000 / 40_000)` waits for each notice; "hangs" waits for `outcome === 'timed_out'` (15 s) twice, and the trial with `sleep 600 &` waits "still running after 15 seconds".
- Saving: the test work itself is a handful of CLI calls per test. If the two intervals were 0.25 s and 1 s, I estimate that most of the 189 s goes away: about **130 s** (range 100 to 150; the floor is ten tests at 2 to 4 s each).
- Fault: yes, this file is the tripwire of real faults. `89be2b9` ("run one notice at a time, trials included") and `16dc7d2` ("decide an order while the program is at another one") are fixes whose tests live here, and `6a7e4c1` changed it for the limit wait. Keep every test.
- Recommendation: **stop waiting in real time.** Make the look interval and the program's time limit settable for a test (or take the clock as a parameter of the notice loop and unit-test the loop's order and overlap rule; keep one drill of the wiring). Do not shorten the 15 s limit of the real program.

**A2. A renewal that outlasts its limit: `test/integration/drill-claude-login-renewal.test.ts`, "a renewal that outlasts 60 seconds is stopped, recorded as failed, and the run is still made" (61.8 s, 47% of the file's 132.9 s).**
- Evidence: the script gives the renewal `delayMs: 120_000`; the limit is a constant (`RENEWAL_LIMIT_SECONDS = 60`, `src/executor/claude-code.ts:315`, passed as `limitSeconds` in `renewalRequest`, line 500); the test waits up to 100 s and asserts `durationMs >= 59_000`.
- Saving: about **59 s** (the test would take 2 to 3 s like its neighbours).
- Fault: the file came with the feature (`60518b2`); no later fix is recorded. The behaviour (stopped, recorded as failed, the run still made) is a design criterion (`tasks/2026-12-17-claude-login-renewal/design.md`, item 10).
- Recommendation: **stop waiting in real time.** `limitSeconds` is already a field of the request, so a unit test of the adapter with `limitSeconds: 1` checks the stop and the record, and the drill can set the limit through a test variable or be reduced to a short one. Keep the check.

**A3. An error inside the service, second try after 5 s: `test/integration/drill-service-error.test.ts` (14 tests, 89.7 s).**
- Tests concerned: the five cases `intake_error`, `intake_apply_error`, `work_error`, `work_apply_error`, `review_error` (6.6 s each, 33 s), "an error that comes once in each step reaches nobody" 15.8 s (two second tries, "5 seconds each", says its own comment), "the owner can also close the order that an error stopped" 11.3 s (two orders), "a retry the service owes and cannot start ..." 7.1 s, "a retry whose start fails once ..." 6.8 s, "an error around the call of a role ..." 6.2 s, "the work copy of an attempt that an error stopped ..." 6.1 s.
- Evidence: `SECOND_TRY_MS = 5_000` (`src/engine/engine.ts:255`, used at line 5422); each of these waits for the second error, then for the order to block, so each pays 5 s at least once. Tests that do not reach a second try take 0.8 to 1.5 s.
- Saving: with a settable second try of 0.2 s, about **60 s** (12 second tries of 5 s, minus the rest).
- Fault: yes. `b19d437` ("hand an order to its owner when an error stops it") and `7eca152` ("leave no call open where an error stops an order") were made with these tests, and a verifier turned three mutations red (`tasks/2026-12-20-notify-waiting-owner/todo.md`, line 24). Keep all.
- Recommendation: **stop waiting in real time.** One settable constant. The 5 s itself needs one test: "a service stopped before the second try stops at once" (1.1 s, in the same file) already covers a 5 s timer being pending and could stay at 5 s.

**A4. `vigivela wait`: `test/integration/drill-wait.test.ts` (8 tests, 60.6 s).**
- Tests concerned: "a service that stays stopped ends the wait with exit 5 and is not started by it" 32.9 s; "the wait goes on while the service or the agent is at work, and beside closed orders" 7.4 s; "a restart of the service is waited out" 7.2 s; "a retry the service owes is not waited for ..." 5.3 s; "the wait ends for each kind of decision ..." 4.1 s.
- Evidence: `LOOK_EVERY_MS = 2_000` and `GONE_AFTER_MS = 30_000` (`src/cli/wait.ts:13,15`). The first test asserts `Date.now() - stopped > 25_000` and the sentence "has not answered for 30 seconds"; the others each wait one or two looks.
- Saving: about **40 s** (30 s of the first test, plus about 10 s of looks if the interval is 0.2 s).
- Fault: the file was added with the command (`3f0b855`); no fix is recorded against it.
- Recommendation: **stop waiting in real time**; the give-up decision (`since the last answer > N`) can also be a unit test with a fake clock, with one drill that uses a 2 s limit. The sentence "30 seconds" would need to follow the setting.

**A5. Time limits of 3 s and fixed delays of 4 s in the Claude Code drills: `test/integration/drill-claude-code-roles.test.ts` (22 tests, 102.2 s), `test/integration/drill-claude-code.test.ts` (17 tests, 39.3 s).**
- Tests concerned: in `drill-claude-code-roles`: "judgment: a run of the program that was started and stopped at the time limit, or gave no result ..." 13.1 s (four orders, two of them time out); "a canary run whose evaluator timed out ..." 10.8 s; "judgment: the time limit of the executor covers both runs ..." 5.4 s; "the time limit of the executor covers a role call ..." 4.8 s; the three "the billing source changed after the executor was chosen" 5.5, 6.0, 6.2 s. In `drill-claude-code`: "a run that was started and was stopped at the time limit ..." 8.6 s.
- Evidence: `--call-timeout 3` in all the time-limit drills, with the script holding the call at `delayMs: 60_000`, so each timeout costs 3 s; the three billing drills hold a work call with `const DELAY = 4000` (line 279) so that the billing source can change while it runs.
- Saving: **about 25 s** (about 8 timeouts of 3 s that could be 1 s, and three fixed 4 s holds that could wait for a signal). I did not check whether `--call-timeout` accepts less than 3 s, or whether the stand-in program can be released by a file instead of a delay.
- Fault: the time-limit tests check the rule that a started and stopped run leaves an entry of unknown size; I found no single fault in the log that they caught.
- Recommendation: **stop waiting in real time**: use the smallest limit the setting allows; let the stand-in wait for a release file instead of a fixed delay.

**A6. Script dry runs that wait on purpose: `test/integration/live-roles-dry.test.ts`, "two rounds a few seconds apart" (6.8 s, `--every 3s`, asserts at least 2.95 s between rounds).** About **3 s** if `--every 1s`. Low priority; keep.

### B. The same check twice, or a check a smaller test can make

**B1. Hidden-path drills that repeat what `test/unit/holdout.test.ts` and each other already check.**
- Tests concerned (`test/integration/drill-holdout.test.ts`): the eight "a draft whose deliverable X reaches a hidden path cannot be approved, with its sentence" (X = `test/holdout/more.txt`, `test/holdout`, `holdout.key`, `test`, `peek`, `alias/holdout/more.txt`, `alias/holdout`, `alias`; 0.9 s each, 7.2 s) and the eight "a <tool> criterion on <path>, which leads at a hidden file, is a problem of the draft" (0.7 s each, 5.6 s). In `test/integration/drill-holdout-links.test.ts`: the five "<spelling>: a draft that delivers there is not admitted by rule nor approved, and a tool criterion there is a problem of the draft" (1.2 to 1.6 s each, 7.0 s).
- Evidence: each of the eight deliverable tests runs one setup, submits one order and asserts the same four lines (`EXIT.conflict`, `checks_changed`, the `REACH` sentence, unchanged state version); only the path differs. The next test in the same file (the "admit" loop, "is not admitted by rule") already submits four paths in one service. The rule itself is decided by `hiddenAt` and `writeRefusal`, and `test/unit/holdout.test.ts` tests exactly that for every spelling (line 82 deliverables, line 331 spelled through a link, line 429 `hiddenAt` for every spelling, line 354 and 468 tool criteria). The links drill's five rows repeat the first test's four deliverables plus the link case.
- Saving: folding the eight deliverable tests and the eight criterion tests into one test each (one service, an order per case, as the "admit" loop does) saves about 4.7 s and 4 s; dropping the links drill's draft rows, which the unit tests and the first group cover, saves about 5.5 s. Together about **14 s**.
- Fault: the history of the file shows no fix. The named tripwires of this stage (`tasks/2026-12-14-judging-roles/todo.md`, lines 741 to 748) are other tests, which stay: the mediated-write rows of `drill-holdout-links` for a file link and a hidden link (they turn red when `writeRefusal` does not get the root), the per-engine evaluator `run` test, the context-document test and the link-after-approval test of `drill-holdout`.
- Recommendation: **merge** (one drill loops over the cases) and **move to the unit test** the spellings the links drill repeats. Keep every row listed as a tripwire above.

**B2. One failure, many kinds, each in its own service.** The same conclusion ("the role failed, so a person decides") is drilled once for each kind of failure, each with its own sandbox and service (about 0.4 s of setup each, see section D).
- Tests concerned: `test/integration/drill-arbiter.test.ts`: "escalate reaches a person ...", "an arbiter that is unavailable ...", "an error ...", "a call that raises ...", "an answer out of shape ..." (1.0 s each) and the five "in shadow, <kind> is concluded as an escalate beside the person ..." (1.2 s each); `test/integration/drill-resolver.test.ts`: "an answer out of shape / to a question nobody asked / unavailable / raises / a change that changes nothing reaches a person, and the order is none the worse" (five at 1.0 s) and five "in shadow, <kind> leaves the order waiting for a person ..." (1.0 s); `test/integration/drill-clarify.test.ts`: six "a person answers, and the conclusion is escalate, where it <kind>" (1.1 s each); `test/integration/drill-tryout.test.ts`: seven "<failure>: it fails as <kind> with the reason, nothing of it is saved, and the former default stays" (0.5 to 0.7 s each); `test/integration/drill-canaries.test.ts`: four "canaries run is refused when ..." (0.5 to 0.7 s).
- Evidence: the test names and times above. The test of the same role's failure kinds in `test/integration/drill-judge.test.ts` ("a role that is unavailable, raises or answers out of shape leaves every criterion to a person", 3.4 s) already does it the folded way, in one service.
- Saving: about 0.4 s of setup for every test folded away, 28 tests folded into 8: about **11 s** (an estimate; the setup cost is not measured, see section D).
- Fault: not known. `98dfe34` ("do not call a judging role where its gate is a person's at the moment of the call") touched `drill-arbiter`, `drill-resolver` and `drill-clarify`, but with other tests of those files.
- Recommendation: **share a setup**: one service and an order per kind, as the judge drill does. The saving is small, and it costs diagnosis (one failing kind hides the later ones), so do it only if the time matters more than that.

**B3. Dry runs of the live scripts run the script twice per test: `test/integration/live-claude-code-dry.test.ts`, the two `--misnamed-check` tests (6.8 s each; each runs the whole script twice, a service started each time at about 3.4 s).** The script is run by hand against a real plan and is not part of the product; the dry run keeps its record honest. The "in shape at once" and "no answer" cases could be one run each of a smaller script, or the classification of the correction be moved into a unit test if it is a function. About **5 s**, low confidence; I did not read the script.

**B4. Considered and left alone.** "At the limit of its subscription the agent is tried again ... no attempt is used" in `drill-claude-code` (4.5 s) and "the limit met ten times in work uses no attempt ..." in `drill-limit-wait` (3.2 s) assert the same product rule, but the first goes through the real adapter's reading of the program's output and the second through the scripted executor; keep both. The basic-policy drill "criterion 5 (stand-in of Claude Code): the program plays the evaluator before start and at accept, the resolver at unblock and the arbiter ..." (6.7 s) and `drill-claude-code-roles` "the evaluator at negotiation, the arbiter at the change gate and the resolver at the unblock gate are each played by one run of the program" (4.0 s) look alike, but the first checks the policy text that ships and the second checks the adapter's runs; a merge would lose one of them. The hold tests of `drill-claude-login-renewal` meet the hold at different places (order, resolver, evaluator, judgment, canary), each a different code path; keep.

### C. A slow setup repeated per test

This is B2 seen from the other side, and the limit of what B2 can reach. `setup()` (`test/helpers/orders.ts:47`) makes a sandbox, starts a service (`startService`, waits for the ready line), runs `vigivela init` in a new process, and the cleanup stops the service through another process. About 830 drills pay it. The cheapest drills in the log (0.2 to 0.5 s) include a setup, so I put the setup at about 0.4 s of a typical 1.2 s drill, which is 330 s in all. That is an estimate, not a measurement. Sharing a service across the tests of a file is possible only where the tests do not count rows, events or files that another test made; that has to be judged file by file, and it breaks the AGENTS.md rule of "tests create their own temporary state" unless it is by loop within one test, as B1 and B2 do.

**C1. (Hypothesis, not counted.)** `until` (`test/helpers/orders.ts:129`) and `status`, `submit`, `decide` each start the compiled program as a new process; `until` does it every 50 ms until the state is reached. A drill makes about 8 to 25 such calls. If the compiled program takes 50 to 100 ms to start, the polling through `serviceRpc` (a `fetch` on the socket, already in the same file) could be a large share of the 1000 s. I have not measured it, and I may not run anything here. Measure first: time one `dist/vigivela status <id> --json` in a sandbox, and one `serviceRpc` call of the same method.

## 3. Ranked summary

| Rank | Candidate | Mac seconds saved | Kind | Needs a change in `src/` |
|---:|---|---:|---|---|
| 1 | A1 `drill-notify`: look interval and program limit settable | about 130 (100 to 150) | stop waiting | yes (`notices.ts:23-24`) |
| 2 | A3 `drill-service-error`: second try settable | about 60 | stop waiting | yes (`engine.ts:255`) |
| 3 | A2 `drill-claude-login-renewal`: the 60 s renewal limit | about 59 | stop waiting | yes (`claude-code.ts:315`) or unit test |
| 4 | A4 `drill-wait`: 30 s give-up and 2 s look | about 40 | stop waiting | yes (`wait.ts:13,15`) |
| 5 | A5 Claude Code role drills: 3 s limits, 4 s holds | about 25 | stop waiting | no, if a smaller limit is accepted |
| 6 | B1 hidden-path drills repeated | about 14 | merge, move to unit | no |
| 7 | B2 failure kinds, one service each | about 11 | share a setup | no |
| 8 | B3 live-script dry runs | about 5 | merge | no |
| 9 | A6 `--every 3s` | about 3 | stop waiting | no |
| | **Total** | **about 347** | | |

347 s is 5.8 minutes of the Mac's 25.6 (23%). Of it, 314 s (A1 to A6) is real-time waiting, which does not get shorter with a faster machine, so on Linux the same seconds are a smaller share: about 6 minutes of 43 (14%), taking the 30 s of B at Linux's 1.7 times. The gain would be larger on Linux than the table shows if the bubblewrap variants that the Mac skips wait too; I did not look at them.

What I am unsure of:
- The size of A1 (the largest) is an estimate: I did not separate in each of the ten tests what is waiting and what is work. The range is 100 to 150 s.
- The setup cost of 0.4 s (B2, section C) and the whole of C1 are not measured. They would move B2 and add a possible large saving.
- The log is of `9939cdb`. `develop` has moved since (the limit wait's drills `drill-limit-wait`, `drill-limit-roles` and the `drill-notify` test of 6a7e4c1 may differ), and `drill-limit-roles` has no timing.
- Making a constant settable is a decision about the product, not about tests: a shorter timer on a slow or busy machine may turn a good test flaky. A fake clock in a unit test avoids that and is a larger change.
- I looked at the files by their names, times and, for the candidates, their code. I did not read the other 100 files in full; a duplicate may be hiding there, in particular among the 38 tests of `drill-clarify`, the 29 of `drill-canaries` and the 33 of `drill-arbiter`.

## 4. How this was made

- Read: `AGENTS.md`, item 30 of `tasks/open-items.md`, `test/helpers/harness.ts` and `test/helpers/orders.ts`, the header comment of every test file, and in full or in part the test code of `drill-notify`, `drill-service-error`, `drill-wait`, `drill-holdout`, `drill-holdout-links`, `drill-claude-code-roles`, `drill-claude-login-renewal`, `live-roles-dry` and `live-claude-code-dry`. In `src/` I read only the constants and the lines the candidates name (`notices.ts`, `engine.ts`, `wait.ts`, `claude-code.ts`, `setup.ts`).
- Measured: the per-test times of the Mac run were summed by a script outside the repository (`/tmp/gen_table.py`; the table above is its output, with the "Guards" column written by hand). The sums match the run's 1536.73 s (1536.54 s from the lines). The count of 50 skipped tests matches the run's summary. `git log` was read for the files of the candidates and `tasks/2026-12-14-judging-roles/todo.md` for the named tripwires.
- Not done: I ran no test, no build and no command of the program, so every figure of saved time is arithmetic on the Mac log, not a rerun with the change. No Linux timing was used (none was supplied). The effect of the proposed changes on flakiness was not tried. `git log` gives the commits that touched a file, not which test caught which fault; where I name a fault it is from the commit titles and the task files, and for the others I say it is not known.
