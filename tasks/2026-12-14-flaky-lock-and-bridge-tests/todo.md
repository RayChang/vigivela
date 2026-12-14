# Two flaky tests: the service lock's race and the stand-in bridge

Started 2026-12-14 on the project's Linux machine, on branch `bugfix/flaky-service-bridge-tests` from `develop` at `e62eb76`. Both come from the Mac round (`tasks/2026-12-14-mac-wall-engine/todo.md`, open items 4 and 5), which the user decided to fix in a branch of their own.

## Checklist

- [x] The cause of each, with a probe that shows it (Working notes)
- [x] T1: the bridge test waits until one process carries each socket's argument; the test in a loop under load, before and after
- [x] T2: a unit test of the lock that is red with `BEGIN EXCLUSIVE`; then the lock takes `BEGIN IMMEDIATE`; the service tests pass
- [x] Independent verification after each (`dispatch-verifier`, fresh context) → `VERDICT: PASS`
- [x] The KB page of the single instance says what the lock is now; the lessons are captured (`kb/wiki/decisions/runtime-and-service.md`, `kb/wiki/lessons/phase-1.md`, `real-executors.md`, `mac-wall.md`)
- [x] `bun run build`, `bun run typecheck`, `bun run test` on Linux
- [x] On a Mac: `bun run build`, then `service.test.ts` in a loop (the race shows there, not on Linux). Done on 2026-12-14; see Results, "The check on a Mac".

## Acceptance criteria

1. `test/unit/lock.test.ts` holds a test in which another process has only a shared lock on the lock file (a contender part of the way) and `acquireServiceLock` still takes the lock. It fails against `BEGIN EXCLUSIVE` and passes after the change.
2. While one process holds the lock, a second `acquireServiceLock` throws `service_already_running`, whichever of the two statements the holder used (a service of the build before this change is still kept out, and keeps a new one out).
3. A holder that is killed leaves no lock: the next `acquireServiceLock` takes it.
4. `bun test --timeout 30000 test/integration/service.test.ts` → 5 pass, 0 fail, on Linux; on a Mac, 20 runs of it in a row → 0 fail.
5. `test/unit/sandbox-runtime.test.ts` "the bridges a killed service wrote down …" calls `endLeftoverBridges` only when exactly one process carries each socket's argument. 150 runs of that test in a row under CPU load → 0 fail.
6. `bun run build`, `bun run typecheck` and `bun run test` pass on Linux. No test other than the two named changes what it asserts.

## Working notes

### Invariants

- One service per state directory, at every moment. No change may let two services hold the lock.
- A service that dies leaves no stale lock: the lock stays a lock the kernel releases.
- A second service still fails fast with exit code 7 (`service unit` keeps `RestartPreventExitStatus=7`). No waiting and no retry is added.
- No new dependency.

### The lock's race (open item 4 of the Mac round)

- `src/service/lock.ts` runs `PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;` with `busy_timeout = 0`. SQLite takes the lock in steps: a shared lock first, then the exclusive one, which it gets only when nobody else holds a shared lock. Several services that start at once each take the shared lock, each then finds the others' shared locks, and each gives up. Nobody holds the lock, every service exits with code 7, and every client waits 10 s and fails with `service_unavailable`.
- A probe on Linux (a throwaway script, two processes on one lock file; errno 5 is `SQLITE_BUSY`):

| Another process holds | The contender runs | Result |
|---|---|---|
| a shared lock only | `BEGIN EXCLUSIVE` | refused (errno 5): the race |
| a shared lock only | `BEGIN IMMEDIATE` | taken |
| `BEGIN IMMEDIATE` | `BEGIN IMMEDIATE` | refused (errno 5) |
| `BEGIN IMMEDIATE` | `BEGIN EXCLUSIVE` | refused (errno 5) |
| `BEGIN EXCLUSIVE` | `BEGIN IMMEDIATE` | refused (errno 5) |
| `BEGIN EXCLUSIVE` | `BEGIN EXCLUSIVE` | refused (errno 5) |

  In each row, once the holder was killed the contender took the lock.
- By timing alone the race does not show on this Linux machine: eight processes started at once, 40 rounds with each statement, and one process held the lock in all 40. `service.test.ts` passed 14 times of 14 here (the Mac round's Linux check). On the Mac it failed about half the time. So the red test here is the first row of the table, and the Mac confirms the race itself.

### The stand-in bridge (open item 5 of the Mac round)

- `fakeBridge` in `test/unit/sandbox-runtime.test.ts` starts `sh -c 'sleep 300' UNIX-LISTEN:<socket>,fork`. The shell forks before it runs `sleep`, and until the child calls exec it carries the shell's arguments. The test calls `endLeftoverBridges` as soon as the two shells exist. If the process table is read in that moment, two processes carry the argument, both are ended, and the test sees two log lines where it expects one.
- A probe: the same command line started 300 times, the shell's pid and the five after it read at once; in 218 of the 300 two processes carried the argument at the same moment.
- `endLeftoverBridges` is right to end every process that carries the argument: a real bridge forks a process per connection.

### Decisions

1. **The lock takes `BEGIN IMMEDIATE`.** It asks for the one lock that only one process can hold, in one step that the kernel decides, and it does not need the others to let go of anything first. So among contenders that start at once exactly one wins and the others are refused at once. Rejected: retrying the lock for a short time (a second service would then no longer fail fast, and the length of the wait would be a guess), and having the client start a service again after the losers exit (it hides the race and makes the client's start slower in the common case).
2. **`PRAGMA locking_mode = EXCLUSIVE` and `busy_timeout = 0` stay.** They are not the cause, and the change stays as small as the fix needs.
3. **A build before this change and a build after it keep each other out** (rows 4 and 5 of the table), so an upgrade while a service runs cannot give two services.
4. **The lock test uses a second process**, not a second connection in the test's own process: the lock is the kernel's, between processes, and that is what the service relies on. The helper process is waited for by a file it writes when it holds its lock, with a timeout.
5. **The bridge test waits for a condition, not for time**: exactly one process carries each socket's argument (the file's own `listeners` counts them), then it calls `endLeftoverBridges`. `fakeBridge` and what the test asserts stay as they are.

## Open items

1. **The check on a Mac.** Done on 2026-12-14 and passed; see Results, "The check on a Mac". The branch is on the remote under its own name since 2026-12-14, at the user's word. The merge into `develop` followed on the same day, when the user reported the check (Results, "Merge"). Nothing is open.

## Results

Starting commit: `e62eb76` (`develop`). Linux, x64, Bun 1.3.11. `bun install` → exit 0. `bun run build` → exit 0. `bun run typecheck` → exit 0.

### T1: the bridge test (`f654517`) — dispatch-verifier: VERDICT: PASS

- The measure: the one test 150 times in a row while every core is kept busy (`bun test --timeout 30000 test/unit/sandbox-runtime.test.ts -t 'the bridges a killed service wrote down'` in a loop, with one `yes > /dev/null` per core).
- Before the change: a first loop of 150 had a failure, with the two "ended a bridge process" lines (its count was not kept); a second loop → 150 pass, 0 fail. The race is rare here even under load.
- After the change: 150 pass, 0 fail (the implementer's run), and 150 pass, 0 fail again (the verifier's run).
- `bun test --timeout 30000 test/unit/sandbox-runtime.test.ts` → 10 pass, 1 skip, 0 fail. `bun run typecheck` → exit 0.
- The verifier read the change: one hunk, the wait alone. It needs both stand-ins alive and exactly one process for each socket, which is the shell the test started. A shell that runs `sleep` without forking passes the wait at once. A stand-in that dies makes the wait time out, so it cannot pass wrongly.

### T2: the lock (`41527b5`, `da87bd5`), seen red first — dispatch-verifier: VERDICT: PASS

- Red: with the new test file in place and `src/service/lock.ts` untouched, `bun test --timeout 30000 test/unit/lock.test.ts` → 6 pass, 1 fail. The failing test was "a service takes the lock although another process holds only a shared lock on it", refused with `service_already_running`.
- After the change: the same command → 7 pass, 0 fail. `bun run build` → exit 0. `bun run typecheck` → exit 0. `bun test --timeout 30000 test/integration/service.test.ts` → 5 pass, 0 fail.
- Mutation pair by the main session: `BEGIN EXCLUSIVE` put back once → 6 pass, 1 fail (the same test); restored → 7 pass, 0 fail.
- The verifier ran the four commands again with the same results, found only the three files changed and no helper process left, and read the tests:
  - Each of the five behaviours is tested between two processes.
  - The only wait is `waitFor` with a timeout. `afterEach` releases the locks and ends every helper, and a helper ends by itself when its standard input closes.
  - The helper checks its arguments. There is no `any` and no new dependency.
  - The comment in `lock.ts` says what the code does.

### The full suite on Linux (at `01c501a`; source and tests as of `da87bd5`)

- `bun run test` → exit 0: 372 pass, 22 skip, 0 fail, 394 tests in 56 files, 563 s. Conformance: same results as MemorySaver. `develop` had 365 pass, 22 skip, 0 fail, 387 tests in 55 files; the seven more are the lock tests, in one new file. The 22 skips are the Mac-only tests.
- `bun run typecheck` → exit 0.
- `bun test --timeout 30000 test/integration/service.test.ts`, 20 runs in a row → 20 pass, 0 fail.
- Nothing was left running afterwards: no service and no lock holder.
- Another session ran tests on the machine when the suite started.

### The check on a Mac (2026-12-14, at `1df5028`)

Run on the Mac of the Mac round (macOS 27.2.1, arm64, Bun 1.4.5), in its own worktree of `bugfix/flaky-service-bridge-tests`, made from `origin/bugfix/flaky-service-bridge-tests` after `git fetch`.

- `bun install` → exit 0. `bun run build` → exit 0. `bun run typecheck` → exit 0.
- `bun test --timeout 30000 test/unit/lock.test.ts` → 7 pass, 0 fail.
- `for i in $(seq 20); do bun test --timeout 30000 test/integration/service.test.ts || echo FAILED; done` → no `FAILED`; all 20 runs had 5 pass.
- `bun run test` → exit 0: 381 pass, 13 skip, 0 fail, 394 tests in 56 files, 297 s. Conformance: same results as MemorySaver. No service or `sandbox-exec` process was left afterwards.
  - The 13 skips are the Linux-only tests that the Mac round lists. The bridge test of T1 is among them.
- A mutation pair on the Mac. `BEGIN IMMEDIATE` was put back to `BEGIN EXCLUSIVE` in `src/service/lock.ts`, and only that changed. After `bun run build`:
  - the same 20-run loop → 10 `FAILED`, each one "concurrent clients autostart one service";
  - `test/unit/lock.test.ts` → 6 pass, 1 fail.
  - Then `git checkout -- src/service/lock.ts` and `bun run build`; `git status --short` was empty.
  - So on this Mac the race shows with the old statement about half the time, and not once with the new one.

Acceptance criterion 4 holds. The commands as they were handed over:


The lock's race shows on a Mac and never showed on this Linux machine, so the fix is proven here by its mechanism (the red test) and not by the race itself. Acceptance criterion 4 waited for a Mac (done; results above). On the Mac, after `git fetch` and a checkout of `bugfix/flaky-service-bridge-tests`:

- `bun install`, `bun run build`, `bun run typecheck` → each exits 0.
- `bun test --timeout 30000 test/unit/lock.test.ts` → 7 pass, 0 fail.
- `for i in $(seq 20); do bun test --timeout 30000 test/integration/service.test.ts || echo FAILED; done` → no `FAILED`. On `develop` before this branch the same test failed about half the time on the Mac.
- `bun run test` → 0 fail.

The bridge test (T1) is skipped on a Mac, which has no bridges, so it needs no check there.

### Merge

On 2026-12-14 the user reported that the check on the Mac had passed, which is the word the merge waited for. The Mac's record (`705a8bb`) changes only this file, so source and tests are those the Linux suite and the Mac's suite both ran. Before the push the repository was checked to be public still, with no pull request. The whole outgoing change (9 commits against `develop`, every commit message included) was searched on plain `git` output saved to a file for home paths, e-mail addresses, IP addresses, key formats, host names and machine names. The search found none besides the author header git keeps, which `develop` already carries, and the commit trailer's noreply address.

The push was a fast-forward of `develop` from `e62eb76` to `705a8bb` (`git push origin HEAD:develop`), and the local `develop` was brought to the same commit.
