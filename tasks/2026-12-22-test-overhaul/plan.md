# A one-time cut of the whole suite's time, with guards that keep it cut

Written on 2026-12-22 for the project owner, checked by a fresh reader (FAIL, revised, then PASS) and agreed by the owner the same day for decisions D1 and D2 (see `todo.md`). It was written before any trial; what the trials found since is in `todo.md`, and where the two differ `todo.md` is the newer. It follows item 30 of `tasks/open-items.md`.

Read at `a152075`. The whole-suite times quoted are of `c3a0c85`.

## The plan in short

The first slimming removed the waiting: drills no longer sit out the product's timers. What is left is work: about 670 `test(` sites written in 69 drill files (`grep` under `test/integration`, 2026-12-22; a run counts more, because a site inside a loop runs once per input: the inventory timed 740 drill tests at `9939cdb`, and how many drill tests a run counts today is not known), nearly every one starting its own service and many short-lived copies of a 102 MB program (`ls -l dist/vigivela`: 102,127,744 bytes), one test file after another on one core's worth of the machine. So the time now follows the machine's speed, and Linux takes twice the Mac's time (2538 s against 1261 s, brief).

That decides the order of work. **First, run test files side by side**, which touches no check and should give the largest cut. **Second, lock the gain** with a time budget read from the run's own report, which is the guard that holds the line, and two cheap aids beside it (a registry of drills and a text check for fixed waits) that make growth visible in review but can be got around. **Then, lower what each drill costs** and move or fold what a careful reading finds, each step lowering the budget so that it cannot creep back.

No test that caught a real fault is dropped anywhere in this plan. A check is kept where it is, folded with its neighbours, or moved to a unit test with a red run kept as proof.

## 1. The aim

| Machine | Now | Aim after slice 1 (parallel) | Aim at the end |
|---|---:|---:|---:|
| Linux server (i5-7400, 4 cores, Bun 1.3.14) | 2538 s (brief; `c3a0c85`; 1459 pass, 25 skip) | 1000 s or less | **900 s (15 minutes) or less** |
| Owner's Mac (Bun 1.4.5) | 1261 s (brief; `c3a0c85`; 1433 pass, 51 skip) | 450 s or less | **360 s (6 minutes) or less** |

All four aims are **inferred, not measured**. Their basis: four workers on four cores cannot give more than 4 times (2538 / 4 = 635 s), and a drill is itself several processes (the test, the service, the command it calls, a stand-in agent), so I assume 2.5 to 2.8 times on Linux. The Mac is taken to have 10 cores (inferred from a remark in `tasks/2026-12-21-fold-duplicate-role-drills/todo.md`, "Load average 3.2–5.0 on 10 cores"; not read from the machine), so its limit is the longest single file and the workers' overlap rather than the core count; I assume about 3 times at first. The parallel trial that follows the current run replaces these guesses: section 3, slice 1 says what happens to the aims in each of its three outcomes.

**How it is measured**, the same way each time:

1. One named commit, checked out clean, on both machines.
2. The Bun the machine has now (Linux 1.3.14, Mac 1.4.5); the version is written beside the figure.
3. Nothing else running: `uptime` shows a one-minute load below 0.5 on Linux and below 1.0 on the Mac before the start; no other test run, build or agent session at work.
4. `/usr/bin/time -p bun run test`, three times; the middle `real` figure counts.
5. The run's counts of pass and skip are written beside the time, and a run with any fail does not count.

## 2. Where the time goes now

### Measured

- Whole suite, files one after another: Linux 2538 s, Mac 1261 s, both at `c3a0c85`, 1484 tests (brief).
- Drills are 98% of the time: 1506.6 s of 1536.7 s on the Mac at `9939cdb`; unit tests 24.0 s, contract tests 5.9 s (`inventory.md` line 7).
- The median drill took 1.21 s on the Mac, and 477 of 740 took 0.7 to 2 s (`inventory.md` line 8).
- The first slimming, each file run alone on the Mac: `drill-notify` 191.7 s to 41.7 s and `drill-wait` 61.2 s to 18.1 s (`shorter-drill-waits/todo.md`, Results); six files 345.0 s to 231.3 s (`shorter-drill-waits-2/todo.md`, Results); `drill-claude-login-renewal` 132.2 s to 74.4 s (`renewal-limit-test-time/todo.md`, Timing); `drill-clarify`, `drill-arbiter` and `drill-resolver` 135.6 s to 115.0 s (`fold-duplicate-role-drills/todo.md`, Time saved).
- One service and one test fewer saved about 0.7 s on the Mac: 30 services and 27 tests fewer gave 20.6 s (`fold-duplicate-role-drills/todo.md`, Time saved). This is the only measurement of a drill's fixed cost.
- The slowest files on the Mac after the first slimming, each alone: `drill-claude-code-roles` about 98 s, `drill-claude-login-renewal` 74.4 s, `live-roles-dry` 54.2 s (49.9 s inside the whole run of `9939cdb`, `inventory.md` line 24; the 54.2 s is the file alone at `f6fb96d` with the Mac's load at 5 to 6, so the two differ by load, not by a change), `drill-canaries` 53.8 s, `drill-claude-code` 47.8 s, `drill-judge` 44.3 s, `drill-holdout-links` about 43.7 s, `drill-notify` 41.7 s, `drill-holdout` about 37.9 s (the four task files above; `shorter-drill-waits-2/todo.md`, "Unchanged files timed at the baseline").
- The suite grew while it was slimmed: 1340 tests in a run on 2026-12-21 (`tasks/open-items.md`, item 30), 1484 on 2026-12-22 (brief). Since 2026-12-21 these drill files are new or much larger and no inventory has seen them: `drill-journal`, `drill-never-recorded`, `drill-agent-tools`, `drill-codex`, `drill-limit-roles`, `drill-claude-login-exchange` (745 lines), `drill-control-token` (+213 lines in `d59ed50`), `drill-claude-code` (+146 lines in `bc83511` and `68888ce`) (`git log --since=2026-12-21 --stat -- test/`).

### Inferred, not measured

- **Why Linux did not get faster.** The first slimming removed seconds of waiting, which are the same on any machine; the Mac lost about 380 s of them. Linux should have lost the same seconds, yet stayed near 43 minutes. The likely reason is that the tests added since (about 10% more, brief) cost more on the slower machine than the waiting saved. Nobody timed Linux file by file, so this is a reading of the totals.
- **What a drill's fixed cost is made of**, read from `test/helpers/harness.ts` and `test/helpers/orders.ts`, not timed:
  - `setup()` (`orders.ts:49`) makes a temporary directory, starts `vigivela service run` and waits for its ready line, then runs `vigivela init` as another process.
  - Every `status`, `submit`, `decide`, `report` and `policy` starts the 102 MB program again (`runCli`, `harness.ts:170`). `until` (`orders.ts:131`) does so every 50 ms until the order reaches the state it waits for (`waitFor`, `harness.ts:354`). There are about 2,500 call sites of these helpers under `test/integration` (`grep -c`, 2026-12-22). The inventory raised this as hypothesis C1 and could not measure it (`inventory.md` line 204).
  - The cleanup stops the service by signal and then also runs `vigivela service stop` as one more process, for a service that autostart may have left (`harness.ts:124`).
  - A stand-in for Claude Code or Codex is a TypeScript file of 755 or 153 lines that a fresh Bun process reads for every call (`test/helpers/claude.ts:144`, `wc -l test/helpers/fake-claude.ts test/helpers/fake-codex.ts`).
- **What each file costs on Linux.** Unknown. The inventory's "about 1.7 times the Mac" (`inventory.md` line 14) is now about 2.0 (2538 / 1261).

### The measurement the plan still needs

One per-file and per-test table for Linux, which nobody has. It is free if the parallel trial and the timed run before it are given the report flags (Bun 1.3.14 docs, `docs/test/reporters.mdx`: `--reporter=junit` needs `--reporter-outfile`):

```sh
# files one after another (the baseline)
bun run build && bun test --timeout 30000 --reporter=junit --reporter-outfile=/tmp/vgv-junit-serial.xml test/
# the trial
bun run build && bun test --timeout 30000 --parallel=4 --reporter=junit --reporter-outfile=/tmp/vgv-junit-parallel4.xml test/
```

And two small timings for slice 3, each a minute's work on an idle machine, in a temporary sandbox:

```sh
# what one start of the program costs: 20 starts
time (for i in $(seq 20); do dist/vigivela --version >/dev/null; done)
# what one service start costs: the time from `vigivela service run` to its ready line, 5 times
```

Whether `--parallel` writes one complete junit file is not known from the docs I read; if it does not, the per-file table comes from the serial command alone.

## 3. The one-time work

Six slices, in this order. Each is its own task folder and its own commit or commits, and each ends with the measurement of section 1 on the machine where it was built.

### Slice 0. Measure once, and keep the reader of the report

- **Files:** new `scripts/test-times.ts` (reads a junit file; prints per-file and per-test seconds, sorted; later the budget guard uses the same reader); a new task folder with the two tables. No test changes.
- **What:** the commands of section 2 on Linux and on the Mac, serial; the two small timings.
- **Saving:** none. It turns the estimates below into figures and gives the budgets their first values.
- **Risk:** none to the checks.
- **Verified by:** the per-test seconds add up to the run's own total within 2%, as the inventory's did (`inventory.md` line 233).

This is not another measuring round: it is one run per machine that the plan needs anyway, and its script stays as part of the guard.

### Slice 1. Run test files side by side

- **Files:** `package.json` (the `test` script), `scripts/checkpointer-conformance.ts` only if it must stay serial (it starts its own `bun test`), the drill files the trial shows to fail under load, `test/helpers/harness.ts` only if a shared time limit must rise, `AGENTS.md` ("Verification", with the owner's agreement).
- **What:** `bun test --timeout 30000 --parallel=<N> test/`. Files run in separate worker processes; the tests inside one file still run one after another, so nothing inside a file changes.
- **What isolation the drills already have** (read, 2026-12-22):
  - Temporary directories: every sandbox is `mkdtemp` under the temporary directory (`harness.ts:58`, `:66`). No fixed path is shared; the `/tmp/p` strings in unit tests are rows in a database, not files (`test/unit/login-exchange.test.ts:414`).
  - Sockets: the service's socket lies in the sandbox's own runtime directory (`harness.ts:107-116`).
  - Ports: every stand-in server asks for port 0 (`test/helpers/model.ts:180`, `openai.ts:97`, `raw-model.ts:91`, `drill-claude-code.test.ts:44`, `drill-sandbox-runtime.test.ts:41`, `drill-walls.test.ts:111`).
  - Environment of what a drill starts: the sandbox's environment is built from scratch (`harness.ts:104-121`), so the service and the commands of a drill do not inherit the test process's variables, except `PATH`.
- **What is shared inside one worker, and is not verified.** `--parallel=<N>` starts N worker processes, and a worker takes several files one after another over IPC (`bun test --help`: `--parallel`, `--test-worker`). The `--isolate` it implies gives each file "a fresh global object", not a fresh process. So within one worker, and exactly as in today's one-process run:
  - `process.env` is very likely one object for all the worker's files. Two unit files change it and put it back in a `finally` or after the test (`test/unit/service-error.test.ts:165`, `test/unit/sandbox-runtime.test.ts:248`). Files of one worker run in turn, so a change that is put back cannot meet another file; a change that is not put back (a test that throws before its restore) leaks to the worker's later files. That risk exists today across all files, and parallel makes it depend on which files share a worker, so a leak would show as a failure that moves from run to run.
  - The home that `test/helpers/isolate-home.ts` makes. It is not known whether the preload runs once per worker or once per file. Once per worker: the files of a worker share one home, as all files do today. Once per file: each file gets a home, and each registers its own removal at exit; harmless, but `process.env.HOME` then changes between files of a worker.
  - Anything a file leaves running or listening when it ends (a timer, a child process) stays in the worker.
- **What the trial must show about this**, from its output and one extra look, before parallel is trusted:
  1. How often the preload ran: count the `vgv-home-*` directories that exist under the temporary directory while the trial runs (`ls -d "$TMPDIR"/vgv-home-* | wc -l`, or `/tmp` where `TMPDIR` is unset), against N and against the count of files.
  2. Whether results depend on the company a file keeps: the five runs in a row of outcome (a) are made with `--randomize` on two of them, so files fall to workers in another order. A test that fails only in some of them is first suspected of a leak through `process.env`, the shared home or the working directory.
  3. That no test writes outside its sandbox: after a run, the owner's real state directory (`~/.local/state/vigivela`) is unchanged; this is what the preload exists for (`isolate-home.ts`, its header).
- **If shared environment or home bites:** (1) the leaking file restores what it changed in an `afterEach`, which runs even when the test throws; that is the mend of the cause. (2) If a file cannot avoid changing the process (none is known today), it goes on the "alone" list and runs in the serial part after the parallel one. (3) If the preload turns out to run once per file and that breaks something, it is changed to make the home only when `VIGIVELA_TEST_HOME` is not yet set in the process. None of this is built until the trial shows the need.
- **What could break under load** (read, to be checked against the trial):
  - Looks at the whole machine: `drill-role-process` kills and looks for `sleep 291` to `sleep 298` by name (`drill-role-process.test.ts:37`, `:126`). No other file uses those names, so one run is safe; two whole runs on one machine at the same time would disturb each other, as they would today.
  - Shortened limits that a slow moment could overrun: `notice_limit_ms=2000` and `4000` (`drill-notify.test.ts:353`, `:273`), `idle_close_ms=300` (`drill-control-token.test.ts:321`), `--call-timeout` of 2, 3, 4 and 9 seconds (`drill-model-api.test.ts:751`, `drill-claude-code-roles.test.ts:423`, `drill-claude-login-exchange.test.ts:370`, `:508`), the renewal limit of 2 s, `lateAfterMs: 1000` beside `sleep 4` (`drill-role-process.test.ts:576-577`).
  - "Sooner than" checks: `< 3_000` (`drill-service-error.test.ts:181`), `< 8_000` (`drill-notify.test.ts:338`).
  - The harness's own limits: 15 s for `waitFor`, 20 s for one command, 30 s for one test (`harness.ts:17`, `:354`; `package.json`).
  - Two fixed waits of 200 ms (`test/integration/setup.test.ts:359`, `:437`) and one of 500 ms (`drill-mac-wall.test.ts:281`).
  - The suite has already shown this weakness twice on a busy machine: `2cb86af` and `8c408d3` (`git log -- test/`).
- **What happens in each outcome of the trial:**
  - **(a) It works and saves much** (0 fail, and at most 45% of the serial time). Run it five times in a row on Linux and three on the Mac. If all are 0 fail, parallel becomes what `bun run test` does; `bun run test:serial` keeps the old command for diagnosis. Choose N as the shortest of the 0-fail runs among `--parallel=3` and `=4` on Linux. The aims of section 1 stand, or are set to the measured figure if it is lower.
  - **(b) It works, but some tests fail or turn unstable.** Each such test is sorted into one of three kinds and mended in kind, never retried: (1) it waits "no longer than N seconds" for something of its own making: wait for the condition, or raise the limit, which cannot hide a fault that the condition still shows. A raise of one of the harness's shared limits (15 s for `waitFor`, 20 s for a command, 30 s for a test) is a last resort: each one is written into the task's Results with the test that failed, the time it needed and the load it ran under, and the registry keeps the list, so that the next raise is weighed against the earlier ones and raises do not become the new creep; (2) it relies on a stand-in still being held after a fixed delay: hold it on a release file, as `6d50484` did for the billing drills; (3) it needs the machine to itself: its file goes on a short list in `package.json`'s script that runs after the parallel part, alone, with the reason written beside it in the registry (section 4). A product timer that load reveals to be wrong is a fault of the product and is reported, not tuned away. Parallel becomes the default when the five and three runs in a row are 0 fail. Bun's `--retry` is not used: a retry would hide a real race in the product.
  - **(c) It does not help** (more than 75% of the serial time, at every N from 2 to 4). The likely cause is that one drill already keeps several cores busy. Parallel stays off on Linux; try it on the Mac alone, where cores are plentiful. The Linux aim is then carried by slices 3 to 5 and becomes "1800 s or less", and decision D2 (whether every merge needs the whole suite on both machines) weighs more.
- **Saving:** Linux about 1500 s, the Mac about 800 s, inferred (section 1). The largest of the plan.
- **Risk:** flakiness under load, as listed. No check is weakened: the tests are the same. A failure report from several workers may be harder to read; `test:serial` on the one file gives the old view.
- **Verified by:** (1) the set of test names, and of skipped names, in the parallel junit file equals the serial one's (`scripts/test-times.ts --names`, compared with `diff`); (2) one kept red run: mutation M1 of `shorter-drill-waits/todo.md` (`wait.ts` gives up at its first failed look) is applied, built, and `bun run test` in parallel must end with a non-zero exit and name the two `drill-wait` tests, which shows that a failure inside a worker is not lost; the source is restored and built again; (3) the five and three runs in a row.

### Slice 2. The guards

Section 4. They come here, before the remaining work, so that the gain of slice 1 is locked first and every later slice lowers a budget. Files: new `scripts/test-budget.ts`, `test/budget.json`, `test/drills.json` (entries may start with `covers` marked "to be written in slice 4" for files not yet read, which the check allows until slice 4 ends), `test/unit/drill-registry.test.ts`, `package.json` (the junit flags, the budget step, the lock), no change to `.gitignore` (`dist/` is ignored already, `.gitignore` line 2). Risk: a guard that cries wolf is switched off; section 4 says how each avoids it. Verified by: each guard is seen red once on purpose and the output kept (a drill file without an entry; a `Bun.sleep(1500)` added to a drill; a file's ceiling set below its time, which must be red after its run alone; a whole-run ceiling set low, which must warn on the first run and be red on the second), and seen green on three whole runs in a row on each machine.

### Slice 3. Lower what each drill costs

To be done in this order, each part only if slice 0's timings say it pays (rule: it must be worth 5% of the drills' time on Linux).

- **3a. Wait for a state without starting the program each time.** `until` asks the service over its socket (`order.status`, the method the command itself calls, `src/cli/main.ts:587`; `serviceRpc` already exists, `orders.ts:180`) every 50 ms, and when the state is reached reads it once more through the real `vigivela status --json` and returns that. Files: `test/helpers/orders.ts`, `test/helpers/waiting-orders.ts`, `test/helpers/canaries.ts` if it polls the same way.
  - Saving: unknown until slice 0's timing. If one start of the program costs 80 ms on Linux and a drill polls 10 times, that is 0.8 s of a 2.4 s drill; this is the inventory's C1 (`inventory.md` line 204), still a hypothesis.
  - Whether the socket takes it: `serviceRpc` sends, by default, the running service's own control token (read from the sandbox's `control-token` file) and the interface name `cli` (`orders.ts:186-187`), which is what the command itself sends; `order.status` takes `{ cwd, orderId }` (`src/cli/main.ts:587`) and is answered by `handleStatus` (`src/service/server.ts:358`). The drills already call other methods this way. I did not find a drill that calls `order.status` through `serviceRpc` today, and I ran nothing, so the first step of 3a is one drill that does, before any helper changes. One difference to keep in mind: `serviceRpc` sends no `caller` record (`orders.ts:190`), so in the journal these looks appear as a client that said nothing of itself; a drill that counts journal rows of reads (`drill-journal`, `drill-control-token`) must keep the old `until` or be checked for it.
  - Risk: the `status` command is run less often. It is still run once at every `until`, so its output is still what every drill asserts on. A fault that shows only on the tenth quick call of the command would no longer be met by accident; no test claims to check that.
  - Verified by: a mutation that makes the `status` command print a wrong state turns drills red (the final read); a mutation that makes `order.status` answer a stale state turns them red by timeout; the per-file times before and after.
- **3b. Do not start a program to stop a service that is already gone.** The cleanup at `harness.ts:124` skips `vigivela service stop` when the harness itself knows that no service of the sandbox can be alive (the two conditions under Risk). File: `test/helpers/harness.ts`.
  - Saving: one start of the program for each drill; inferred from 3a's timing.
  - Risk: a service that has started but has not yet made its socket when the cleanup looks. That happens when a test fails or ends within the first moments of a service's start, and for a service that autostart began. Such a service would outlive its test and keep its temporary directory busy while it is removed. So the socket file alone is not enough as the sign. The cleanup skips the extra `service stop` only when both hold: every service this sandbox started through `startService` has ended (the harness has their handles), and the sandbox never ran a command with autostart on (`runCli(..., { autostart: true })`, which the harness can note). A sandbox that used autostart keeps today's `service stop`, unchanged. Verified by `test/integration/service.test.ts` (autostart) leaving no process behind: add that assertion there (`isAlive` of the autostarted service's process after cleanup).
- **3c. Build the stand-ins once.** `test/helpers/fake-claude.ts` and `fake-codex.ts` are bundled to one JavaScript file the first time a run needs them (in the run's own temporary home), and the wrapper script (`test/helpers/claude.ts:144`) starts that. Files: `test/helpers/claude.ts`, the Codex helper beside it.
  - Saving: unknown; it applies to the slowest files, which call a stand-in many times (`drill-claude-code-roles`, `drill-claude-login-renewal`, `drill-claude-code`, together about 220 s on the Mac). To be timed first: `time bun test/helpers/fake-claude.ts --version` against the bundled file.
  - Risk: a stale bundle. It is made per run, never kept, so it cannot be older than its source. `test/unit/fake-claude.test.ts` runs against the same wrapper and stays as the check.
- **3d. One service for several tests of a file, each test with a project of its own.** Only for files where slice 0 shows that starting services is a large share and whose tests read nothing across projects. It needs the owner's word (D4), because `AGENTS.md` says "tests create their own temporary state". The fold task found what goes wrong when orders share a project: delivered files make the next order's criteria pass already, and counts such as the arbiter's shadow grow (`fold-duplicate-role-drills/todo.md`, task 3). A project per test avoids the first; anything counted across the machine (daily ceilings, the journal, the audit's share) forbids the file. Files: a new helper in `test/helpers/orders.ts`, then one drill file per commit.
  - Saving: about 0.7 s on the Mac for each service not started (measured, above), so about 1.4 s on Linux serial (inferred); at most the count of services in the files chosen.
  - Risk: one test's leftovers change another's result; a failure early in a file may take the service down for the rest. This is the riskiest part of the plan, and it comes last on purpose.
  - Verified by: for each file, a fresh verifier maps every assertion before and after, as in the fold task; the file passes with its tests in reverse order (`--randomize` run three times); the mutations recorded for that file in earlier tasks still turn it red.

### Slice 4. Read every drill file once, and fill the registry

- **Files:** new `test/drills.json` (section 4); each drill file that the reading finds foldable or movable, one file or one group per commit; unit test files that take a moved check.
- **What:** the inventory read about 9 of the then 115 files in full and said a duplicate may hide in the others (`inventory.md` lines 228 and 232). The fold task then read three more. This slice reads the rest, and for each file writes into the registry the one behaviour that only this file covers end to end. A file for which that sentence cannot be written differently from another file's is a fold candidate; a test that shows the rule of one module and nothing a person sees is a candidate for a unit test. First places to look, by time and by the count of tests per behaviour:
  - `live-roles-dry.test.ts` (38 tests, 49.9 s on the Mac, `inventory.md` line 24): option parsing of a script checked by running the script.
  - `doctor.test.ts` (24 tests, 21 services, my count of `setup(` call sites): one finding per test.
  - `drill-claude-code-roles.test.ts` (about 98 s): the 3 s call limits of A5, left by the first slimming (`shorter-drill-waits-2/todo.md`, Not done).
  - `drill-canaries.test.ts`: the four refusals of B2, left because other work held the file (`fold-duplicate-role-drills/todo.md`).
  - `drill-holdout-links.test.ts` (about 43.7 s): each spelling against each consumer on each wall engine.
- **Saving:** not estimable before the reading. The earlier folds gave about 0.7 s on the Mac for each test folded; I expect 30 to 80 s of serial Mac time, a guess.
- **Risk:** a weaker check; one failing case hiding the later ones in a loop (the fold task's mitigation: the case's name in every message).
- **Verified by:** for a fold, a fresh verifier finds a counterpart for every assertion, and a mutation of the last case's expectation fails the loop (so every case runs). For a move to a unit test, a kept red run: the fault is put into `src/`, the old drill is seen red, the new unit test is seen red on the same fault, and only then is the drill's test removed; the mutation and both outputs go into the task's Results. A test known to have caught a real fault (named in `inventory.md` section 2, or found by `git log` for its file) is moved or folded only this way, never dropped.

### Slice 5. Re-read the tests added since 2026-12-21

- **Files:** `test/integration/drill-claude-login-exchange.test.ts`, `drill-journal.test.ts`, `drill-never-recorded.test.ts`, `drill-control-token.test.ts`, `drill-agent-tools.test.ts`, `drill-codex.test.ts`, `drill-limit-roles.test.ts`, `drill-recovery.test.ts`, and the grown parts of `drill-claude-code.test.ts` and `drill-claude-code-roles.test.ts`.
- **What:** the same reading as slice 4, done first for these because nobody has weighed them. Already seen by `grep`: `drill-claude-login-exchange` holds calls for a fixed 2.5 s and 4 s and waits on call limits of 4 s and 9 s (lines 369, 370, 415, 500, 508). Those are waits in real time of the kind the first slimming removed; a release file or a settable time would end them.
- **Saving:** up to about 20 s in that one file (the sum of the delays and limits named; inferred). The rest is unknown.
- **Risk and verification:** as slice 4. `26b1b1d`, `97b3133` and `647d77e` are fixes whose tests live in the exchange drill (`git log -- test/`), so each of its tests is kept and only its waiting changes, with a mutation for each changed wait.

### What the slices add up to

| Slice | Linux | Mac | Basis |
|---|---|---|---|
| 1. Parallel | 2538 s to about 1000 s | 1261 s to about 450 s | inferred; the trial decides |
| 3. Cheaper drills | a further 10 to 25% | the same share | inferred; slice 0's timings decide |
| 4 and 5. Fold, move, re-read | 30 to 100 s of serial time, less once parallel | the same | a guess before the reading |

Once files run side by side, a second saved in one file shortens the whole run by less than a second. Slices 3 to 5 then matter mostly as load taken off the cores, which also makes the parallel run steadier.

## 4. Guards for the tests that come later

One guard holds the line and two aids stand beside it. The difference matters, so it is said first.

- **The time budget (G3) is the guard.** It measures the thing the owner cares about, the seconds, and it cannot be satisfied by wording: a test that waits, a new service in a loop, a slow helper all show up as time, however they are spelled.
- **The registry (G1) and the fixed-wait check (G2) are aids.** They read text, so they are instant and never flaky, and they catch the usual ways the suite grows at the moment of the commit, with a sentence that says what to do instead. But each can be got around without ill will, and the plan does not present them as walls. Their limits are listed under each.

### G3. The time budget (after the run, from the run's own report)

- **What:** `test/budget.json` holds, for each named machine (`linux-4core`, `mac`), a ceiling for the whole run, for each test file, and one ceiling for any single test (first proposal: 10 s on the Mac and 15 s on Linux, with a list of named exceptions and their reasons). `bun run test` writes a junit file and then runs `bun run scripts/test-budget.ts`, which reads it with slice 0's reader.
- **First values, by formula from slice 0's tables and slice 1's runs:** whole run = the middle of three runs times 1.25; a file = its time times 1.5, and never less than its time plus 5 s.
- **Which machine:** named by `VIGIVELA_TEST_MACHINE` (`linux-4core` or `mac`), set once in the shell profile of each of the two machines; if it is not set, the script takes the platform and the count of cores, which tells the two apart today. On any other machine the script prints the comparison and never fails.
- **How it avoids false alarms:**
  - The margins above.
  - A second look before red, for files and single tests: a file over its ceiling is run again alone, with nothing beside it, and the guard is red only if it is over alone as well. A slow moment of the machine does not repeat; a test that became slow does. **What this may add:** at most three files are run again, so at most the sum of the three largest file ceilings (on today's Mac figures about 98 + 74 + 54 s times 1.5, some 340 s; on Linux about twice that, inferred). If more than three files are over, nothing is run again: the script is red at once and says "more than three files are over their ceilings: either the machine was busy, or something shared became slow; run the whole suite again on an idle machine". On a green run it adds nothing.
  - The whole-run ceiling has two steps and one remembered fact. Over 1.5 times the middle of the first three runs: red at once. Between the ceiling (1.25) and that: red only if the run before on this machine was over too. The run before is remembered in `dist/test-last-run.json` (the machine's name, the commit, the total, whether it was over). `dist/` already holds the built program, is not committed (`.gitignore` line 2) and survives between runs; it is not the run's temporary home, which `isolate-home.ts` removes at exit. **On a fresh checkout or on another machine there is no such file:** the first overrun is then a warning that says "run once more", writes the file and exits 0, and the second overrun in a row is red. A green run writes the file as "not over". Deleting the file resets the count; that is accepted, because the pre-merge record (below) carries the time against the ceiling for every merge, so a warning cannot be hidden by it.
  - A red time guard never hides a red test: the test result is printed and decided first.
- **One run at a time.** The times mean nothing if two whole runs share a machine, and `drill-role-process` would disturb its twin (slice 1). `bun run test` takes a lock file in `dist/` for the length of the run and refuses to start beside another run of the same checkout, with the other's process number in the message. Runs in two different worktrees on one machine are not seen by this lock; the load check of section 1 (`uptime` before the start) is the rule for those, and the budget script prints the one-minute load it found at the start beside every figure.
- **What it does to a later test:** a new file has no ceiling, and that is red with the sentence "add `<file>` to test/budget.json with its measured time" until it has one; a test that sits out a timer goes over the single-test ceiling, however the wait is written; slow growth meets the whole-run ceiling.
- **The ratchet:** each slice of section 3 ends by lowering the ceilings to its new measurement. A ceiling is raised only in a commit whose entry gives a `reason`; `scripts/test-budget.ts` refuses an exception without one.
- **Its own limits:** it is as honest as the ceilings in the file, and a person or an agent can raise them. The `reason` field and the diff are what a reviewer sees; nothing stops a careless raise. It runs only where the whole suite runs, so it speaks at the pre-merge run, not at each commit.

### G1. The drill registry (an aid: growth becomes a visible line in the diff)

- **What:** `test/drills.json` has one entry for every file under `test/integration` and `test/contract`: `covers` (the behaviour that only this file shows end to end, one sentence), `whyNotUnit` (what a unit test could not show), `services` (how many places in the file's text start a service or a sandbox), `alone: true` with a reason for a file that must not run beside others, and the list of raised harness limits (slice 1).
- **The check:** a unit test, `test/unit/drill-registry.test.ts`, fails when a file under those folders has no entry or an entry has no file; when two entries have the same `covers`; when the count of `setup(`, `makeSandbox(` and `startService(` call sites in a file's text differs from its `services` (today's counts are in the appendix).
- **What it does:** a new drill file cannot be added without a sentence on what only it covers, and a new call site of a service changes a number in the same commit, where the owner or a reviewing agent sees "services: 21 to 22" and can ask why it is not a case in an existing test or a unit test.
- **What it does not do, plainly:**
  - `covers` is free text. The check sees that it is there and not copied word for word; it cannot see whether it is true or whether two differently worded sentences mean the same.
  - `services` is edited by the same hand that adds the test. The check forces the edit; it does not judge it.
  - It counts call sites in the text. A call inside a loop counts once however often it runs; a new wrapper function with another name is not counted until the pattern is taught its name; a test added to a file that reuses an existing site adds nothing.
  - So it does not forbid growth and does not go red on growth as such. It goes red on an unrecorded file or site, which turns silent growth into a line someone has to write and someone can question. Where it is got around, G3 still sees the seconds.
- **Why it is not flaky:** it reads text, has no clock and starts nothing.

### G2. The usual spelling of a fixed wait (an aid, the same unit test)

- **The check:** the same test fails when a file under `test/` (integration, unit, contract and helpers alike) holds one of these spellings with a literal number and is not on the allowed list in the registry with its reason: `setTimeout(resolve, N)` or `Bun.sleep(N)` with N of 1000 or more; `delayMs: N` with N of 1000 or more; `'--call-timeout', 'N'` with N above 2.
- **No exemption by number.** A hold of 60,000 ms that nobody waits out is allowed by being on the list, line by line, not by its size; a new one needs a new line and a reason ("held until the call limit stops it").
- **The allowed list, sized from today's hits** (my `grep` of 2026-12-22 at `a152075`, which agrees with the reader's count for `test/integration`):
  - `Bun.sleep` or `setTimeout(resolve, …)` of 1000 or more: 1 (`drill-claude-login-renewal.test.ts:290`, 1500 ms). Under `test/unit`, `test/helpers` and `test/contract`: none.
  - `delayMs` from 1000 to 59,999 in `test/integration`: 3 (`drill-claude-login-exchange.test.ts:369` and `:500`, `drill-claude-login-renewal.test.ts:317`).
  - `delayMs` of 60,000 or more in `test/integration`: 9 (2 in `drill-claude-code`, 5 in `drill-claude-code-roles`, 1 in `drill-claude-login-exchange`, 1 of 120,000 in `drill-claude-login-renewal`).
  - `delayMs` of 1000 or more in `test/unit`: 5 (`limit-wait.test.ts:133`, `ladder.test.ts:123-128`); these look like values handed to a rule and not waited for, to be confirmed when the list is written.
  - `--call-timeout` lines in `test/integration`: 11; above 2: 10 (five of 3, two of 4, one of 9, two of 600 in `drill-model-api.test.ts:317` and `init.test.ts:342`).
  - So the list starts with about 28 lines. Slice 5 should take the 4 real waits and several of the 3 s and 4 s limits off it; the list may only shrink without a reason and grow with one.
- **What it does not do, plainly:** it matches the usual spelling and no more. A number kept in a constant (`const DELAY = 4000`, as the billing drills once had), a computed value, a wait passed as an argument to a helper, a shell `sleep 4` inside a string (`drill-role-process.test.ts:577` has one), a loop of short sleeps, or a `waitFor` with a long limit that in fact waits for a product timer: all pass it. It is a reminder at the moment of writing, in the words of the `AGENTS.md` rule. The guard for a wait that slips past it is G3's single-test ceiling, which measures the wait itself.
- **Why it is not flaky:** it reads text.

### Where the guards run, and what a person does when one goes red

- **Where:** all three inside `bun run test`, so they run wherever the suite runs: G1 and G2 with the unit tests, in the first seconds; G3 as the step after the drills. The pre-merge procedure stays "the whole suite on both machines, one run at a time", and its record in the task's Results gains one line for each machine: the run's time against its ceiling, and the load at the start.
- **G3 red for a file or a test:** read the per-test times the script prints; find what waits or what was added; mend it or, if the cost is deliberate, raise the ceiling with a reason. **Red for the whole run with every file within its ceiling:** the suite has grown by many small additions; that is the signal to fold or move before adding more, and the registry shows where the services are. **A warning, not red:** run once more on an idle machine before the merge.
- **G1 red (no entry, or the count changed):** decide in this order: can the new check be a unit test; can it be a case in an existing test of the same behaviour; only then add the service and change the number, with the reason in the commit.
- **G2 red:** wait for the condition instead (a release file, a counted look, a settable test time in `src/core/test-times.ts`), or, if the wait is truly what is checked or is never waited out, add the line to the allowed list with the reason.

## 5. Decisions for the owner

| | Decision | Recommended default |
|---|---|---|
| D1 | Do parallel runs become what `bun run test` does? | Yes, once five runs in a row on Linux and three on the Mac are 0 fail. The serial command stays as `bun run test:serial`. |
| D2 | Does "the whole suite on Linux and on the Mac before every merge" stay? | **Keep it**, with two additions to the `AGENTS.md` sentence when slice 1 lands: the suite runs its files side by side (`bun run test`; `bun run test:serial` for diagnosis), and one whole run at a time on a machine. The two machines skip different tests (25 on Linux, 51 on the Mac, brief) and the Mac run has needed fixes of its own that Linux could not show (`24fc97c`; the Bun versions that `9c6727b` refuses). If the trial ends as (c), revisit: Linux whole on every merge, the Mac whole for changes under `src/engine/wall*`, `src/engine/sandbox-runtime.ts`, `src/executor/` and before a release. |
| D3 | The budget figures. | The formulas of G3 (1.25 for the run, red at once above 1.5; 1.5 or +5 s for a file; 10 s and 15 s for one test), set from measurements, not chosen by hand. |
| D4 | May several tests of one file share a service (slice 3d)? It bends "tests create their own temporary state". | Not now. Only if the end aims are missed after slices 1 to 5, then file by file, each test with its own project. |
| D5 | May `AGENTS.md` ("Verification", "Cost of the suite") be changed, and may each machine get one setting? | Yes. The change, a few lines when slices 1 and 2 land: the parallel command and "one whole run at a time" (D2); that the time budget (`test/budget.json`) must be green on both machines before a merge and how a ceiling is raised; that a new drill file or service site is entered in `test/drills.json`. The setting: `VIGIVELA_TEST_MACHINE=linux-4core` in the server's shell profile and `VIGIVELA_TEST_MACHINE=mac` in the Mac's, so the budget script knows which ceilings apply; without it the script guesses from the platform and core count. |
| D6 | The count of workers. | Linux: the faster of 3 and 4 among 0-fail runs. Mac: Bun's default (the core count) unless the trial there shows failures, then 6. |
| D7 | Retry a failed test automatically (`--retry`)? | No. A test that fails under load is mended or run alone; a retry would hide a race in the product. |
| D8 | May the trial and the timed run before it carry `--reporter=junit --reporter-outfile=...`? | Yes; it costs nothing and gives the Linux table of slice 0 at once. |

## 6. What this plan does not do

- It drops no test. Where a drill goes, its check stays in a fold or in a unit test with a red run kept.
- It changes no time, limit or sentence of the product, and nothing under `docs/`. Any new settable time goes through `src/core/test-times.ts`, honored only with the test executor or the stand-in, as today.
- It does not rewrite the engine around a fake clock.
- It sets up no outside build service; the suite keeps running on the owner's two machines.
- It does not make two whole runs on one machine at the same time safe (`drill-role-process` looks at the whole machine's processes). It forbids them: a lock within one checkout, and the load check before a run for the rest.
- It does not claim that the registry or the fixed-wait check can stop a determined or careless addition; only the time budget measures the result, and its ceilings can be raised by whoever edits the file.
- It does not touch the conformance step (`scripts/checkpointer-conformance.ts`) beyond keeping it after the tests.
- It does not judge the unit tests one by one: they were 24 s of 1537 s on the Mac (`inventory.md` line 7). Their time now, with 707 tests written, is not measured; slice 0 will show it, and G3 covers them.
- It promises no figure before the trial: every aim in section 1 is marked as inferred.

## Appendix. Service-starting call sites per drill file today

Counted on 2026-12-22 at `a152075` with `grep -c` of `setup…(`, `makeSandbox(` and `startService(`; a helper's definition counts as a site, so these are the registry's first numbers, not a count of services started in a run.

Largest: `drill-arbiter` 36, `drill-resolver` 34, `drill-canaries` 33, `drill-ladder` 32, `drill-clarify` 31, `doctor` 27, `drill-judge` 25, `drill-holdout` 22, `drill-claude-code` 20, `init` 20, `drill-model-api` 18, `drill-command-check` 17, `drill-import-scope` 17, `drill-mac-wall` 17, `drill-negotiate` 17, `drill-policy` 16, `drill-claude-login-exchange` 15. The other 52 files have 14 or fewer each.
