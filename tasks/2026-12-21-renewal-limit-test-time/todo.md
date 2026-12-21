# Open item 30, "Next": the renewal drill's 60 s limit — stopped

Branch `test/renewal-limit-test-time`, from `origin/develop` at `58369ba`. Handed over by the Claude Code session on the home server (pane wM:pD) at the owner's request, as the third of three tasks: make the renewal limit settable for tests so that no test sits out its 60 s, keep every check, add at most one entry to `src/core/test-times.ts` and nothing else there, and measure the drill file before and after. The hand-over also put off limits `src/service/server.ts` and everything under `src/executor/` except `brief.ts`, and said: if a task needs one of them, stop that task and say so.

**Stopped before any change of code: the task needs a change the hand-over does not allow.** Nothing but this file is in the branch.

## Why (read at `58369ba`)

- The wait: `test/integration/drill-claude-login-renewal.test.ts`, "a renewal that outlasts 60 seconds is stopped, recorded as failed, and the run is still made". Its stand-in holds the renewal for 120 s; the engine stops it at `request.limitSeconds` (`renewTurn`, `src/engine/engine.ts:1041`, a `setTimeout` of `request.limitSeconds * 1000`); the adapter sets that to `RENEWAL_LIMIT_SECONDS` = 60 (`src/executor/claude-code.ts:315`, `:526`). The drill asserts `durationMs >= 59_000`. Nothing but a shorter limit in the product, for tests, shortens it.
- The gate: test times are honored only where `VIGIVELA_TEST_EXECUTOR` is set (`testTimes`, `src/core/test-times.ts:24`). The renewal drill runs the real Claude Code adapter against the stand-in and cannot set that variable: a service that names it works every project with the scripted executor (`tasks/2026-12-21-shorter-drill-waits-2/todo.md`, A2).
- The stand-in gate that item 30 waited for is on `develop`, but only for the exchange faults: `loadExchangeFaults` (`src/service/server.ts:242-246`) recognises the stand-in (`VIGIVELA_CLAUDE` absolute, with a `script.json` beside it) and lets those faults through. `testTimes` does not take it, and nothing passes it to the engine.

So a renewal limit a drill can shorten needs, beyond one new entry, at least one of:

1. a second change in `src/core/test-times.ts`: its gate also accepting the stand-in (not allowed: "one entry and nothing else there");
2. a change in `src/service/server.ts`, to hand the stand-in gate to the test times or the engine (off limits);
3. the read of the new time where the adapter sets `limitSeconds` (`src/executor/claude-code.ts`), as `tasks/2026-12-21-shorter-drill-waits-2/todo.md` planned (off limits), and with it one of the two above all the same, for the gate.

Not done, as a way around the rule: copying the stand-in check into `src/engine/engine.ts`. It would put a second gate of the test times in the engine, beside the one in `server.ts`, and make the engine read `VIGIVELA_CLAUDE`; the hand-over keeps the gate's files for other work, so that is the owner's call.

## Recommended design, for when the owner allows it

- `src/core/test-times.ts`: the entry `renewal_limit_ms` ("How long a renewal of Claude Code's login may run before the service stops it"), and the gate `if (!env.VIGIVELA_TEST_EXECUTOR && !isStandIn(env)) return times;`, with `isStandIn` the check `loadExchangeFaults` makes today, moved beside `testTimes` and used by both (so `server.ts` changes by one line).
- `src/engine/engine.ts`, `renewTurn`: the timer at `Math.min(request.limitSeconds * 1000, testTimes(process.env).renewal_limit_ms ?? Infinity)`. `claude-code.ts` stays as it is; the request still says 60, the engine stops sooner only in a test.
- The drill: `VIGIVELA_TEST_TIMES=renewal_limit_ms=2000` on its service, the stand-in's hold kept longer than that, the `waitFor` of the proposal back to its usual time, and the check `durationMs >= 59_000` as `>= 1_900`, with a unit test of `testTimes` for the new name and for the stand-in gate (an absolute program with and without `script.json` beside it).
- Expected saving: about 58 s of the file's 140 s (`drill-claude-login-renewal` took 140.09 s at the baseline of `tasks/2026-12-21-shorter-drill-waits-2/todo.md`).

## Not done

- No change of code, no test run, no measurement. The measurement before was left too: the hand-over asks for it "with nothing else heavy running", and the limit trial in pane wP:p4 runs on this Mac.

## Usage limit

Not reached during this task: Claude Code showed no usage limit, warning or reset time.
