# The rest of the drills that wait, and the repeated drills

Item 30 of `tasks/open-items.md`, the rest after `tasks/2026-12-21-shorter-drill-waits/todo.md`: candidates 2, 3, 5, 6, 7, 8 and 9 of the ranked summary of `tasks/2026-12-21-test-stock-taking/inventory.md` (A3, A2, A5, B1, B2, B3, A6). Handed over on 2026-12-21 by the session that builds `vigivela login`, on the branch `test/shorter-drill-waits-2`, from `f6fb96d`. That work owns the login files, `src/service/server.ts`, `src/engine/turns.ts` and the rest of `src/engine/engine.ts` and `src/executor/claude-code.ts`: here only `SECOND_TRY_MS` and where it is read, and at most `RENEWAL_LIMIT_SECONDS` and where it is read.

## Checklist

- [x] Baseline: each drill file that may change, timed alone at `f6fb96d` in a detached checkout (`.worktrees/baseline-drill-waits-2`)
- [x] A3: `second_try_ms` among the test times; `engine.ts` reads it where a second try is armed; `drill-service-error` sets 0.2 s except in the drill of a stop before the second try
- [x] A2: looked at; left out, a question for the user (below)
- [x] A5: the billing drills release their held call once the source changed, instead of holding it 4 s
- [x] A5: the 3 s call limits: left as they are, after a measurement of an ordinary call (Notes)
- [x] B1: `drill-holdout` folds 16 drills into 3; `drill-holdout-links` drills the draft for the one spelling nothing else drills
- [x] B2: the try-out failures folded into one drill; the canary refusals left (each needs its own service); the order drills of the arbiter, the resolver and the clarification left, a question for the user (below)
- [x] B3: `live-claude-code.ts` takes `--poll <ms>` as `live-roles.ts` does; its dry runs look every 0.1 s
- [x] A6: left as it is, after a measurement of a round (Notes)
- [x] `bun run typecheck`, `bun test test/unit`, `bun run build`
- [x] Each changed drill file timed alone after the change, three times
- [x] Mutations: each moved or shortened check still turns red on its fault
- [x] Verifier in a fresh context: PASS
- [ ] The whole suite on Linux and on the Mac: run by the session that merges, not here

## Acceptance

1. With no test setting the second try comes after exactly 5 s (unit test, and the drill that stops a service before it).
2. `VIGIVELA_TEST_TIMES` changes nothing without `VIGIVELA_TEST_EXECUTOR` (unit test).
3. Every check of a changed drill is still made, in the drill or at a cheaper level; the report says which moved and why each still catches its fault.
4. No changed test waits a fixed time.
5. Each changed drill file passes, and takes less time than at `f6fb96d`.

## Notes

- **A3, where the time is read.** `server.ts` builds the engine and is not to be changed, so the engine reads the test time from its own environment (`secondTryMs(process.env)`), where a second try is armed, and nowhere else in `engine.ts`. A setting that is not understood was already refused when the service started: the `Notifier` reads the test times in its constructor (`src/service/notices.ts`), before the engine runs an order.
- **A3, what keeps the 5 s.** "a service stopped before the second try stops at once" keeps the product's 5 s: the second try must still be pending when the service stops, and its log line "tried once more in 5 s" is the drill's check of the product's value.
- **A2, why not.** The renewal drill runs the real Claude Code adapter against a stand-in program; it does not name the scripted test executor, and cannot: a service that names it works every project with it (`loadExecutor`, `src/service/server.ts`). So the gate of the test times keeps the renewal limit at 60 s there. The other way the inventory names, a unit test, does not reach the part only this drill checks: the engine's timer that stops the renewal at `request.limitSeconds` (`renewTurn`, `src/engine/engine.ts`) needs the sandbox runtime wall and a login, and no unit test builds an `Engine`. What the adapter does is unit-tested already (`test/unit/claude-code.test.ts`: the request carries `limitSeconds` 60; a timed-out answer reads as `failed`; a failed renewal lets the run go on).
- **A5, the release.** A step of the stand-in may hold `until: <file>`: it waits, a minute at most, until the file is in its directory. The billing drills write it right after the program starts to say that another source pays, so the change falls in the held call for certain, and the call ends at once.
- **B1, which spellings.** The unit tests decide the draft for the direct, file-link and directory-link spellings (`test/unit/holdout.test.ts`: "a draft whose deliverables reach a hidden path ...", "a tool criterion may not read a hidden path ...", "a deliverable or a tool criterion spelled through a link ..."), and `drill-holdout` drills the same paths at approval, at admission and as tool criteria. A hidden path that is itself a link, reached by the name it points at, is decided only by `hiddenAt` and drilled at the draft only in `drill-holdout-links`, so that row stays.
- **A5, the call limits stay at 3 s.** An ordinary call of the stand-in behind the wall took 0.31, 0.32 and 0.35 s on the Mac (the intake of "the time limit of the executor covers a role call", three runs, read from `attempts`). The limit covers every call of a drill, and a call of the evaluator at judgment holds two runs and the commands between them; the Linux machine runs the drills about 1.7 times slower, and was not measured. 2 s would save 1 s for each of about eight time-outs and leave a judgment call little room on Linux; 1 s would leave an ordinary call none to speak of. Not worth a drill that fails on a busy machine.
- **A6, the rounds stay 3 s apart.** A round of "two rounds a few seconds apart" took 2.46 s on the Mac (record: `startedAt` 44.113, `endedAt` 46.575; again 51.495 to 53.957), so the second round waited about 0.5 s for its time. Any interval shorter than a round makes the check "no earlier than the time asked" hold whether or not the script waits, so the drill would no longer catch a script that ignores `--every`. On Linux, if a round takes 1.7 times as long (about 4.2 s), the 3 s are already shorter than a round there and the check cannot fail; that is an inference from the ratio, not a measurement. A check that the first round ended before the second was due would show it, and would fail where the round runs over; it is left as a follow-up.
- **B2, where a shared service fits.** The seven try-out failures share nothing but the machine's settings, which each leaves as it was, so one service tries them all (the folded drill took 1.5 s; the seven took 0.5 to 0.7 s each). The four canary refusals each need a service started otherwise (no policy, another policy, no wall, another executor script). The arbiter's and the resolver's ten failure kinds each and the clarification's six run an order through a project whose files and counters the next order would meet (a delivered file can pass a criterion before any work; the shadow counters add up); folding them needs a project of their own for each kind in the shared service. With the setup measured at about 0.45 s a drill (from the try-out fold), the 21 setups saved would be about 9 s on the Mac, against a failing kind hiding the kinds after it. The inventory advises this only if the time matters more than that.
- **B3, the poll.** The script looked at the order every 2 s, fixed. `live-roles.ts` already takes `--poll <ms>` (2000 by default) and its dry runs pass 100; `live-claude-code.ts` now does the same. A real run is unchanged.

## Questions settled

Both were settled on 2026-12-21 by the session that handed the task over; neither needed the user.

1. **A2: the test times do not stand on their own variable.** `VIGIVELA_TEST_TIMES` stays closed to an ordinary run. The branch `bugfix/subscription-limit-wait` (not on `develop` yet) lets the test faults through where the program `VIGIVELA_CLAUDE` names is the test stand-in, that is, where a `script.json` lies beside it (`standIn`, `src/service/server.ts`). The test times will take the same gate: they stay test-only, and the renewal drill, which runs the stand-in, can then shorten the renewal limit (`renewal_limit_ms`, read where `renewalRequest` sets `limitSeconds` in `src/executor/claude-code.ts`). **Next step of item 30**, built once that branch is on `develop`, not before: the gate is not there yet.
2. **B2: the 26 order drills of `drill-arbiter`, `drill-resolver` and `drill-clarify` stay as they are**, as the inventory advises.

Follow-up: the A6 check may no longer show a fault on Linux (Notes, "A6"); that is an inference from the ratio, not a measurement, and the handing-over session times a round there when its machine is free.

## Results

Starting commit `f6fb96d` (`origin/develop`). Mac (macOS, arm64), each file alone with `bun test --timeout 30000 <file>`, wall time of the command; the baseline in a detached checkout of `f6fb96d`, built there. The machine's load average was about 5 to 6 throughout, from other work; the three runs after agree within 2 s a file.

| File | Before (s) | After, three runs (s) | Tests before → after |
|---|---:|---|---|
| `drill-service-error` | 93.32 | 26.04, 26.24, 24.86 | 14 → 14 |
| `drill-claude-code-roles` | 112.20 | 97.80, 98.73, 97.48 | 22 → 22 |
| `drill-holdout` | 49.09 | 37.70, 37.90, 38.13 | 41 → 27 (3 skipped on the Mac) |
| `drill-holdout-links` | 48.33 | 42.89, 43.62, 44.72 | 33 → 30 (8 skipped on the Mac) |
| `drill-tryout` | 18.67 | 15.69, 15.90, 15.79 | 23 → 17 |
| `live-claude-code-dry` | 23.40 | 9.96, 10.04, 10.31 | 5 → 5 |
| **Together** | **345.01** | **about 231.3** (mean) | |

About 114 s less on the Mac. Not measured on Linux. The waits removed (A3, A5, B3) are the same seconds there; the setups saved (B1, B2) would be about 1.7 times as many seconds if a setup is as much slower there as the drills are (an inference from the inventory's ratio).

Unchanged files timed at the baseline, for the decisions above: `drill-claude-login-renewal` 140.09 s, `drill-claude-code` 46.42 s (47.78 s after, with the stand-in's new `until`, which no step of it uses), `drill-arbiter` 46.69 s, `drill-resolver` 45.82 s, `drill-clarify` 57.74 s, `drill-canaries` 53.78 s, `live-roles-dry` 54.15 s, `drill-judge` 44.33 s. All passed.

Checks:
- `bun run typecheck` → pass
- `bun test test/unit` → 556 pass, 10 skip, 0 fail (566 tests, 47 files)
- `bun run build` → pass
- the six changed drill files → pass, three times each (table); `drill-claude-code` → pass

Mutations (each applied alone, built, the named test run, then the source restored and built again; `git diff src` afterwards showed only this branch's change). Each turned its test red:

| | Fault | Test that turned red |
|---|---|---|
| MA3a | the second try comes after 1 s instead of 5 | `test-times.test.ts` (2 tests); `drill-service-error` "a service stopped before the second try" (no "in 5 s" in the log) |
| MA3b | no second try after a run error | `drill-service-error` "intake_error: ..." and "an error that comes once in each step reaches nobody" |
| MA3c | no second try of a retry that could not start | `drill-service-error` "a retry whose start fails once is made at the second try" |
| MB1 | a deliverable's links are not followed | `drill-holdout` folded deliverable drill, at `peek` |
| MB2 | a tool criterion's links are not followed | `drill-holdout` folded tool drill, at "sha256 on peek" |
| MA5 | the billing source is not checked before a call | `drill-claude-code-roles`, the three billing drills |
| MTr | a failed try-out is saved as the default | `drill-tryout` folded drill, at "a login that ran out" |

Where each check went:
- `drill-service-error`: every assertion stays in its drill. The 5 s itself is checked by the unit test and by the drill that keeps it.
- The billing drills: every assertion stays; the hold ends on a file instead of after 4 s.
- `drill-holdout`: the 16 drills are 3, with every assertion of each, the path or the case named in its message; the plain-path assertion that the refusal does not say the checks changed now holds for the linked paths too.
- `drill-holdout-links`: the draft of the direct, file-link and directory-link spellings is drilled in `drill-holdout` and decided in `test/unit/holdout.test.ts` (Notes); the row of a hidden path that is a link stays.
- `drill-tryout`: the seven are one, with every assertion of each, the failure named in its message, and one more: a try-out for each.
- `live-claude-code-dry`: every assertion stays; only the script's poll is shorter.

Verifier (`dispatch-verifier`, fresh context, no files changed): `VERDICT: PASS`, no defects. It ran the acceptance commands again (typecheck, the unit suite 556 pass, 10 skip, 0 fail, the build, the six drill files: 26.4, 98.7, 38.2, 44.0, 15.8 and 10.4 s, all pass), found a counterpart for every assertion of the folded and removed drills, the scope as stated and no personal detail in the diff. It did not compare line by line the links drill's check that admission by rule ends as `escalate` for the three spellings it no longer drills at the draft; checked here: "a draft that reaches a hidden path is not admitted by rule ..." and "a draft whose deliverables lead at a hidden path through links is not admitted by rule ..." in `drill-holdout` assert the verdict `escalate` and the sentence, and the unit test asserts that `draftProblems` gives the same sentence at approval and at admission.

Not done:
- A2: waits for the stand-in gate (Questions settled). The order drills of B2: kept, as settled. The canary refusals of B2, the 3 s call limits of A5, and A6: left, with the reasons in Notes.
- The whole suite (`bun run test`) was not run here, as asked; the merging session runs it on Linux and on the Mac.
- No drill was run on Linux.
