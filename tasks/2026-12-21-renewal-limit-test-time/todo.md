# Open item 30, "Next": the renewal drill's 60 s limit

Branch `test/renewal-limit-test-time`, from `origin/develop` at `58369ba`. Handed over by the Claude Code session on the home server (pane wM:pD) at the owner's request, as the third of three tasks: make the renewal limit settable for tests so that no test sits out its 60 s, keep every check, add at most one entry to `src/core/test-times.ts` and nothing else there, and measure the drill file before and after. The hand-over also put off limits `src/service/server.ts` and everything under `src/executor/` except `brief.ts`, and said: if a task needs one of them, stop that task and say so.

**First stopped before any change of code** (commit `de16703`): the task needed a change the hand-over did not allow. **Then allowed and built** on 2026-12-21: the session in wM:pD, at the owner's request, allowed the design below: the gate in `src/core/test-times.ts` (`isStandIn` beside `testTimes`, used by `testTimes` and `loadExchangeFaults`), the entry `renewal_limit_ms`, that one line of `src/service/server.ts`, and the engine's timer at the smaller of the request's limit and `renewal_limit_ms`; `src/executor/claude-code.ts` unchanged; a unit test of the gate, showing it shut when neither the scripted executor nor the stand-in is named; the timing left pending while the trial in wP:p4 runs. The audit-trail branch also changes `test-times.ts` (one entry) and `server.ts` (elsewhere); that session settles those merges, so the changes there are kept as small as described.

## Why (read at `58369ba`)

- The wait: `test/integration/drill-claude-login-renewal.test.ts`, "a renewal that outlasts 60 seconds is stopped, recorded as failed, and the run is still made". Its stand-in holds the renewal for 120 s; the engine stops it at `request.limitSeconds` (`renewTurn`, `src/engine/engine.ts:1041`, a `setTimeout` of `request.limitSeconds * 1000`); the adapter sets that to `RENEWAL_LIMIT_SECONDS` = 60 (`src/executor/claude-code.ts:315`, `:526`). The drill asserts `durationMs >= 59_000`. Nothing but a shorter limit in the product, for tests, shortens it.
- The gate: test times are honored only where `VIGIVELA_TEST_EXECUTOR` is set (`testTimes`, `src/core/test-times.ts:24`). The renewal drill runs the real Claude Code adapter against the stand-in and cannot set that variable: a service that names it works every project with the scripted executor (`tasks/2026-12-21-shorter-drill-waits-2/todo.md`, A2).
- The stand-in gate that item 30 waited for is on `develop`, but only for the exchange faults: `loadExchangeFaults` (`src/service/server.ts:242-246`) recognises the stand-in (`VIGIVELA_CLAUDE` absolute, with a `script.json` beside it) and lets those faults through. `testTimes` does not take it, and nothing passes it to the engine.

So a renewal limit a drill can shorten needs, beyond one new entry, at least one of:

1. a second change in `src/core/test-times.ts`: its gate also accepting the stand-in (not allowed: "one entry and nothing else there");
2. a change in `src/service/server.ts`, to hand the stand-in gate to the test times or the engine (off limits);
3. the read of the new time where the adapter sets `limitSeconds` (`src/executor/claude-code.ts`), as `tasks/2026-12-21-shorter-drill-waits-2/todo.md` planned (off limits), and with it one of the two above all the same, for the gate.

Not done, as a way around the rule: copying the stand-in check into `src/engine/engine.ts`. It would put a second gate of the test times in the engine, beside the one in `server.ts`, and make the engine read `VIGIVELA_CLAUDE`; the hand-over keeps the gate's files for other work, so that is the owner's call.

## The design (recommended, then allowed and built)

- `src/core/test-times.ts`: the entry `renewal_limit_ms` ("How long a renewal of Claude Code's login may run before the service stops it"), and the gate `if (!env.VIGIVELA_TEST_EXECUTOR && !isStandIn(env)) return times;`, with `isStandIn` the check `loadExchangeFaults` makes today, moved beside `testTimes` and used by both (so `server.ts` changes by one line).
- `src/engine/engine.ts`, `renewTurn`: the timer at `Math.min(request.limitSeconds * 1000, testTimes(process.env).renewal_limit_ms ?? Infinity)`. `claude-code.ts` stays as it is; the request still says 60, the engine stops sooner only in a test.
- The drill: `VIGIVELA_TEST_TIMES=renewal_limit_ms=2000` on its service, the stand-in's hold kept longer than that, the `waitFor` of the proposal back to its usual time, and the check `durationMs >= 59_000` as at least the drill's limit less 100 ms and under 60 s, with a unit test of `testTimes` for the new name and for the stand-in gate (an absolute program with and without `script.json` beside it).
- As built, two small departures, neither a change of what was allowed: the engine's limit is a function `renewalLimitMs(limitSeconds, env)` beside `secondTryMs`, so the unit test checks the smaller-of rule without a service; and `server.ts` gains the import of `isStandIn` with its one changed line (three lines became one).
- Expected saving: about 58 s of the file's 140 s (`drill-claude-login-renewal` took 140.09 s at the baseline of `tasks/2026-12-21-shorter-drill-waits-2/todo.md`).

## Checklist

- [x] Red: `test/unit/test-times.test.ts` fails (`isStandIn` not exported); the drill with `renewal_limit_ms=2000` times out after 15 s waiting for the proposal (the renewal still ran 60 s).
- [x] Build: the gate, the entry, the line of `server.ts`, the engine's timer.
- [x] Green: the unit test file 4 pass; the drill 1 pass.
- [x] `bun run typecheck`, `bun test test/unit`, `bun run build`, `drill-claude-login-renewal` and `drill-claude-login-exchange` (whose exchange faults go through the moved gate).
- [x] A fresh verifier.
- [x] The timing of `drill-claude-login-renewal` before and after on this Mac, once the limit trial in wP:p4 had ended (Results, "Timing").

## Acceptance

- `bun test test/unit/test-times.test.ts` → 0 fail, with "the test times are honored with the stand-in of Claude Code too, and with neither it nor the scripted executor named the gate stays shut": no stand-in (nothing named, an empty name, a relative name, an absolute program without `script.json`) → `testTimes` is `{}` and the product's times hold (notices, second try, renewal 60 000 ms); with `script.json` beside the program → `renewal_limit_ms` 2000, the second try 200, the renewal limit the smaller of the two.
- `bun test --timeout 60000 test/integration/drill-claude-login-renewal.test.ts` → 0 fail, with the renewal stopped after at least 1 900 ms and under 60 s, recorded as failed, and the order closed `succeeded`.
- `bun run typecheck` → exit 0; `bun test test/unit` → 0 fail; `bun run build` → exit 0.

## Results

Starting commit: `58369ba` (`origin/develop`). Worktree `.worktrees/test-renewal-limit-test-time`, branch `test/renewal-limit-test-time`. Not pushed, not merged.

- `bun run typecheck` → exit 0.
- `bun test test/unit` → 604 pass, 10 skip, 0 fail.
- `bun run build` → exit 0.
- `bun test --timeout 60000 test/integration/drill-claude-login-renewal.test.ts test/integration/drill-claude-login-exchange.test.ts` → 35 pass, 0 fail (130.7 s, with the trial in wP:p4 running beside it, so not a measurement).
- Seen in passing, not the measurement asked for: the one drill "a renewal that outlasts its limit ..." took 4.8 s of wall time run alone, where it had to sit out 60 s.
- `dispatch-verifier`, fresh context → `VERDICT: PASS`: typecheck and build exit 0; `test/unit/test-times.test.ts` 4 pass; `test/unit` 604 pass, 10 skip, 0 fail; the drill "a renewal that outlasts its limit ..." 1 pass in 4.65 s; `drill-claude-login-exchange` 10 pass, 0 fail; the unit test fails with the gate back to the scripted executor alone (3 pass, 1 fail) and with the gate always open (2 pass, 2 fail), and passes again after `git checkout -- src` and a build; `src` differs from `58369ba` only in `src/core/test-times.ts`, `src/engine/engine.ts` and `src/service/server.ts`, as allowed, with `src/executor/claude-code.ts` unchanged. It did not make the engine's timer wrong to see the drill fail; the red above is that case (the drill without the engine's change timed out waiting for the proposal).
- Commits: `de16703` (the first stop), `7c019b6` (the change and its tests), then this file and `tasks/open-items.md`.

### Timing (measured 2026-12-21, 18:51–19:07 UTC, after the trial in wP:p4 had ended)

The command was `bun test --timeout 60000 test/integration/drill-claude-login-renewal.test.ts`, run in two worktrees:

- Before: a detached worktree at `58369ba`, with its own build.
- After: this branch at `522683d`, built.

Two rounds, before and after taken in turn, one run at a time, with nothing else of this session running. The figure is the run time bun prints. On the one run where `/usr/bin/time -p` was read, the two agreed.

| Run | Tests | Before | After |
|---|---:|---:|---:|
| Round 1 | 25 | 132.63 s | 74.74 s |
| Round 2 | 25 | 131.81 s | 73.97 s |
| Mean | | 132.2 s | 74.4 s |

All runs: 0 fail. **Saved: about 57.9 s of the file's 132 s on the Mac (44%).** The task estimated about 58 s. The earlier baseline of 140.09 s (`tasks/2026-12-21-shorter-drill-waits-2/todo.md`) came from another run.

Conditions:
- Load average 3.2–4.0 on 10 cores.
- Spotlight was indexing at about 90% of a core.
- A process this session did not start ran all the time: pid 81325, an orphaned `scripts/live-claude-code.ts --misnamed-check` of `.worktrees/review-usage-record`, at about 100% of one core since 2026-12-19. It was left running and reported to the owner.
- Before and after ran under the same conditions in turn.

## Not done

- No whole suite (as asked); nothing run on Linux.

## Usage limit

Not reached during this task: Claude Code showed no usage limit, warning or reset time.
