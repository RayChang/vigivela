# Two groups of drills stop waiting in real time

Item 30 of `tasks/open-items.md`, first half: candidates A1 (`drill-notify`) and A4 (`drill-wait`) of `tasks/2026-12-21-test-stock-taking/inventory.md`. Handed over on 2026-12-21 by the session that builds `vigivela login`, on the branch `test/shorter-drill-waits`. Candidates A2 and A3 (the renewal limit, `SECOND_TRY_MS`) are left out: they touch files of that work.

## What waits

- `src/service/notices.ts`: the service looks for waiting orders every 5 s (`LOOK_EVERY_MS`) and gives the owner's program 15 s (`LIMIT_MS`, the trial's limit too). `drill-notify` sits out a look for every notice it waits for, and the limit for every program that hangs.
- `src/cli/wait.ts`: `vigivela wait` asks every 2 s (`LOOK_EVERY_MS`) and gives up after 30 s without an answer (`GONE_AFTER_MS`). `drill-wait` sits out the 30 s once, and a fixed 3 s (`goesOn`) for every "the wait goes on".

## The way

The product already has a setting that only a test can make: `VIGIVELA_TEST_FAULT`, honored only together with the scripted test executor (`VIGIVELA_TEST_EXECUTOR`, `loadFaults` in `src/service/server.ts`), so that an owner's service never meets it. The times follow it: `VIGIVELA_TEST_TIMES`, a comma list of `<name>=<milliseconds>`, read only where `VIGIVELA_TEST_EXECUTOR` is set too; an unknown name or a value that is not a whole number above 0 is refused, as an unknown fault is. The owner-facing settings that drills also shorten (`--call-timeout`, the policy's `resumeFirstDelaySeconds`) are not this way: they are the owner's, and these four times are not.

## Checklist

- [x] Baseline: the two drills timed alone at the starting commit
- [x] The reader of the test times, with unit tests (defaults, the gate, refusals); red before the product change
- [x] `notices.ts` and `wait.ts` take their times from it; the defaults unchanged
- [x] `drill-notify` and `drill-wait` set short times and wait for conditions only
- [x] `bun run typecheck`, `bun test test/unit`, `bun run build`
- [x] The two drills timed alone after the change, three times
- [x] Mutations of the product, each turned red by the test that is to catch it
- [x] Verifier in a fresh context: PASS
- [ ] The whole suite on Linux and on the Mac: run by the session that merges, not here (see Results)

## Acceptance

1. With no test setting, the times are exactly 5 s, 15 s, 2 s and 30 s (unit test).
2. `VIGIVELA_TEST_TIMES` changes nothing without `VIGIVELA_TEST_EXECUTOR` (unit test).
3. Every check of the two drills is still made, in the drill or in a unit test; the report says which moved and why each still catches its fault.
4. No test in the two files waits a fixed time.
5. The two drills pass, and take less time than at the starting commit.

## Notes

- **Files outside the list handed over.** One new file, `src/core/test-times.ts`: the service and the CLI both read the times, and neither of `notices.ts` and `wait.ts` should import the other. It is new, so it cannot meet the login work. `src/service/server.ts`, where the faults are read, is not changed: the service already hands its environment to the `Notifier`.
- **Times chosen.** Notices are looked for every 100 ms and `vigivela wait` asks every 100 ms in every drill of the two files. The program's limit stays at the product's 15 s except in the two tests that wait for a time-out (4 s and 2 s): a program held until a test releases it must not time out first, and the stop test shows that a stop does not wait for the 15 s. `vigivela wait` gives up after the product's 30 s except in the test of a service that stays stopped (2 s): the restart test needs a restart to fit in it.
- **Counting the wait's looks.** "The wait goes on" is a check that nothing happens, so it needs a sign that the wait has looked. The drill puts a socket of its own in front of the service's for such a wait (`watched` in `drill-wait`), which passes every request on and counts them; the test waits for two more looks, which shows that the answer to the first was read and did not end the wait. The socket is taken away before the service stops and put back after it starts, so that the wait meets a missing socket as it would at the service's own: a proxy that stayed up could only answer with an HTTP error, which is another path of `wait.ts`.
- **The gate goes with the executor.** One part of `drill-notify` ("an order nobody can work on") restarts the service without the test executor, so the product's 5 s look comes back there; it costs up to 5 s, on purpose.

## Results (2026-12-21)

Starting commit `1109872` (`origin/develop`), on `test/shorter-drill-waits`, on the Mac.

| Check | Result |
|---|---|
| Red first: `bun test test/unit/test-times.test.ts` before the product change | fail: `waitTimes` is not exported |
| `bun run typecheck` | pass |
| `bun test test/unit` | 556 pass, 10 skip, 0 fail (566 tests, 47 files) |
| `bun run build` | pass |
| `bun test --timeout 30000 test/integration/drill-notify.test.ts`, before | 10 pass, 191.72 s |
| `bun test --timeout 30000 test/integration/drill-wait.test.ts`, before | 8 pass, 61.21 s |
| The same, after (three runs) | `drill-notify` 10 pass: 41.56, 41.79, 41.78 s. `drill-wait` 8 pass: 18.26, 18.07, 17.95 s |

The two files took 252.9 s before and 59.8 s after on the Mac: about 193 s less. On Linux the waits are the same in seconds, so the saving should be about the same number of seconds; that is not measured.

Slowest tests after, in seconds: in `drill-notify`, "a program that fails, hangs ..." 9.0 (4 s of it the limit), "an order nobody can work on ..." 8.1 (up to 5 s of it the product's look, above), the rest 1.5 to 4.5; in `drill-wait`, "the wait ends for each kind of decision ..." 5.1 (ten waits and decisions), "a service that stays stopped ..." 3.1, the rest 0.9 to 2.6.

### Checks that moved, and why each still catches its fault

- "The trial ... was still running after 15 seconds" (`drill-notify`). The drill now sets 2 s and expects "after 2 seconds": a sentence that does not follow the limit fails it (mutation M4). That the limit is 15 s is in `test/unit/test-times.test.ts`: a changed default fails it (M6 changed the look; the limit sits beside it in the same assertion).
- "Has not answered for 30 seconds" and "a restart has time to finish" (more than 25 s, `drill-wait`). The drill now sets 2 s, expects "for 2 seconds", and expects the wait to give up no sooner than 1.5 s after the stop, which a wait that gives up at its first failed look does not (M1). That the time is 30 s is in the unit test (M7).
- "The wait goes on" (`goesOn`, a fixed 3 s): now two more looks counted at the wait's socket. A wait that ends while nobody is waited for fails it (M2). Two instant checks became the same counted check (`one` while its order is a draft; `all` while an order is still at work), which is stronger.
- "The wait goes on while the service is only restarted" (a fixed 3 s while the service was down): the wait must still be running right after the stop, end with the proposal that only the restarted service writes, and ask the new service first whether a service is back, which shows it saw the service gone. A wait that gives up at its first failed look fails it (M1); one that asks for the list again without that question fails it (M8).
- "The order can be decided while the program hangs" (`drill-notify`) held by a margin of 15 s; with the 4 s limit the drill now says it: the notice is still open after the decision.

### Mutations (each applied alone, built, the named tests run, then undone)

| # | Mutation | Tests run | Result |
|---|---|---|---|
| M1 | `wait.ts` gives up at its first failed look | restart, stays stopped | both red |
| M2 | `wait.ts` ends while any order is open | goes on, retry the service owes | both red |
| M3 | `notices.ts` ignores a stop of the service while the program runs | stops or dies | red (the stop took 15 s) |
| M4 | `notices.ts` says "15 seconds" whatever the limit | is not saved | red |
| M5 | the test times are honored without the test executor | unit | red |
| M6 | the product's notice look is 1 s | unit | red |
| M7 | the product's give-up of the wait is 5 s | unit | red |
| M8 | `wait.ts` asks for the list again without asking whether a service is back | restart | red, on the new assertion |

The script that ran them is outside the repository; the source was checked afterwards to hold none of them.

### Verifier

A `dispatch-verifier` in a fresh context re-ran typecheck, the unit suite (566 tests, 0 fail), the build and the two drills (10 pass in 41.6 s, 8 pass in 17.0 s), and compared every assertion of the two drills at `1109872` with the branch: `VERDICT: PASS`, no defect. It found a counterpart for every assertion. It judged one counterpart slightly weaker: the sentences "after 15 seconds" and "for 30 seconds" are no longer seen with the product's numbers; the drills see them follow the time that is set, and the unit test sees the numbers. A grep of the diff for home paths, names and addresses found none.

### Not done, or open

- The whole suite was not run here: the session that merges runs it on both machines, one run at a time. To run: `bun run test`.
- Linux: the two drills were not run on Linux.
- `docs/` is not changed: the product's times and sentences stay as they were.
- Left for later (item 30, second half): `SECOND_TRY_MS` (`src/engine/engine.ts`) and the renewal limit (`src/executor/claude-code.ts`), which touch the login work. The same `VIGIVELA_TEST_TIMES` can carry them: add a name to `TEST_TIMES` in `src/core/test-times.ts`.
- The wait's probe of a gone service every 500 ms (`wait.ts`) is left a constant: it costs a drill at most half a second.
