# Test overhaul: a one-time cut of the suite's time, with guards

The plan is `plan.md` in this folder. This file holds the owner's decisions, the checklist, what the trials found and the results.

## Decisions

- 2026-12-22, the owner on the suite's time: "測試跑四十幾分鐘有點誇張也" and, on the choice between a quick trial and a root fix, "如果要花很多時間我偏向直接將時間投入做一次性的治本整合 包含未來新增的測試也要納入整合 不然之後又累積一堆開始變慢". Then: "好，跑完就開始試驗，同時派出 fable 去寫治本計劃".
- 2026-12-22, after the first trial, asked whether parallel runs become the default (D1) and whether every merge keeps the whole suite on both machines (D2): "好，照建議做，同時跑改成預設並維持兩台都跑". D1 and D2 are agreed as recommended in `plan.md` section 5. The other decisions (D3 to D8) are taken at their recommended defaults under the same words and shown to the owner again when their slice comes; D5's per-machine shell setting changes the owner's machines and is asked for separately.

## Decisions for slice 2

- 2026-12-22, after the push of slice 1, the owner agreed slice 2 as recommended ("好 照你的建議") and then its dispatch table ("通過 請開始"):
  - D3: the budget's figures by the plan's formulas. Whole run: the median of the measured runs times 1.25 is the ceiling, and above 1.5 times the median the run is red at once. A file: its median time times 1.5, never less than its median plus 5 s. One test: 15 s on Linux and 10 s on the Mac, with named exceptions, each with a reason.
  - D5 changed from the plan: no variable in either machine's shell profile. The budget names the machine by platform and core count (`linux-4` for this server, `darwin-10` for the Mac); on any other machine it prints the figures and never fails. Reason: nothing on the owner's machines has to change, and the two machines are told apart today.

## Decisions for slice 3 (2026-12-22)

- The owner agreed to the proposal after the measurements below ("好，測試通過就開始做第三步"): build with `--bytecode` first, verify on both machines, re-measure the budget with three runs per machine; 3c dropped (measured no saving); 3a and 3b decided by the plan's 5% rule after the re-measure; 3d not now.
- Before it, both machines on one Bun ("先把 bun 的版本統一成 1.4.5"): this server 1.3.14 -> 1.4.5, the Mac's second copy 1.3.5 -> 1.4.5 (the Mac's test pane already ran 1.4.5).
- Bun 1.5.0 (released 2026-12-18, no patch release yet) is tried after slice 3 as a step of its own, Mac first ("好，照建議先用 1.4.5 做完第三步").
- A Rust rewrite of the core was asked about and set aside until after the first version ("好，照建議先完成第一版"); see `kb/wiki/decisions/runtime-and-service.md`.

## Slice 2 design

- `bun run test` becomes `bun run scripts/test-suite.ts`: it takes a lock in `dist/` (refused beside a live run of the same checkout, naming its process), builds, runs `bun test --timeout 30000 --parallel` with a junit report in `dist/`, runs the conformance step, and judges the budget last. A failed test step ends the run with its exit code and no budget, as the old `&&` chain did; the test result is decided first, so a red budget never hides a red test. `bun run test:serial` runs the same steps one file after another and judges no budget (serial times are not the budget's).
- `scripts/test-budget.ts` holds the reader of the junit report and the judgment, and also runs alone: `--check <junit>` judges a report already made (with `--budget`, `--machine` and `--last-run` to point elsewhere, for the red demonstrations), `--propose <machine> <junit...>` prints a machine's entry from measured runs (medians, formula ceilings), for a new machine and for the ratchet of later slices.
- A file or a test over its ceiling gets one second look: its file is run alone, and it is red only if it is over alone as well; at most three files are run again, more than three over is red at once. The run's total is over its ceiling: a warning the first time and red when the run before on this machine was over too (remembered in `dist/test-last-run.json`); above 1.5 times the median, red at once.
- `test/budget.json`: one entry per machine, with the measured figure beside each ceiling. A ceiling above its formula needs a `reason`, and every single-test exception has one; the script refuses a budget file that breaks this, and a unit test checks the real file. A test file with no entry is red ("add it with its measured time"); an entry whose file is gone is a notice.
- `test/drills.json`: an entry for each file under `test/integration` and `test/contract` (`covers`, `whyNotUnit`, `services`, optional `alone` with a reason, `raisedLimits`), and the allowed list of fixed waits (`waits`: file, the text of the line, reason). `covers` and `whyNotUnit` may hold the placeholder "to be written in slice 4" until slice 4 ends, as the plan says.

## Acceptance (slice 1)

- `bun run test` runs the files side by side (`--parallel`, one worker per core); `bun run test:serial` keeps the command run one after another.
- Five whole runs in a row on Linux (two with `--randomize`) and three on the Mac end with 0 fail, each with the same count of tests as the serial run of the same commit.
- A parallel run leaves no `vgv-home-*` directory behind (count before and after).
- `AGENTS.md` "Evidence" says how the suite runs and that one whole suite runs at a time on a machine.
- A failure inside a worker is reported and makes the run exit non-zero (kept red run).

## Checklist

- [x] Trial 1: one whole run with `--parallel=4` on Linux, junit kept.
- [x] Mend the failure the trial showed (`drill-stop`, read too early).
- [x] Find how the preload runs under `--parallel` and mend the homes left behind.
- [x] `package.json`: `test` parallel, `test:serial` added.
- [x] `AGENTS.md` "Evidence": the parallel command and one whole run at a time.
- [x] Mend the unit race that parallel unit runs showed (`peer.test.ts`).
- [ ] Find why one parallel unit run counted 574 tests instead of 718 (see Working notes): not reproduced in 21 more unit runs and 9 whole runs; left open.
- [x] Verifier on the slice's diff: PASS.
- [x] Five Linux runs, three Mac runs, all 0 fail; one Linux run with `--parallel=3` to compare (D6).
- [x] Results.
- [x] Slice 2 decisions shown to the owner (see Decisions).
- [x] Slice 2, T1 (G3): `scripts/test-suite.ts`, `scripts/test-budget.ts`, `test/budget.json`, `package.json`, `test/unit/test-budget.test.ts`; verifier PASS.
- [x] Slice 2, T2 (G1, G2): `test/drills.json`, `test/unit/drill-registry.test.ts`; verifier PASS (three `reason` texts corrected after it).
- [x] Each guard seen red once on purpose, output kept (a drill file without an entry; a `Bun.sleep(1500)` in a drill; a file ceiling below its time, red after its run alone; a whole-run ceiling set low, a warning on the first run and red on the second).
- [x] `AGENTS.md`: the budget and the registry, a few lines.
- [x] Three whole runs in a row on each machine, 0 fail and the budget green.

## Working notes

- **How the preload runs under `--parallel`** (experiment in a scratch folder, Bun 1.3.14, 6 files, `--parallel` on 4 cores): the preload runs once per test file; a file sees no change to `process.env` made by the file before it in the same worker (each file starts with the variable unset); `process.on('exit')` never ran for any file, which is why trial 1 left one home per file; an `afterAll` registered in the preload runs once per file under `--parallel`, once per run in a serial run and once for a single file, and always after the file's own `afterEach` and `afterAll`. The mend registers the home's removal with `afterAll` and keeps the exit handler.
- **`--parallel` with no count** uses the core count on both Bun 1.3.14 (this server: 4) and Bun 1.4.5 (the Mac: 10 logical cores, 8 performance cores, from `sysctl`).
- **`peer.test.ts` race** (shown by a parallel unit run, `the peer of a connected pair of sockets ...`: the client process ended 1). The listener ended each connection at once in `open`; on a busy machine the client could see the close before its own open, and Bun reports that as "Failed to connect". Reproduced outside the suite with the same code: 8 clients at a time, 200 connections, 12 and 11 failures in two runs; one at a time, 0 of 100. With the client writing one byte on open and the listener ending on that byte: 0 of 400 under the same load. The mend does that in `listening`, `connectFrom` and the two tests that connect from the test process. The product's socket (`src/service/server.ts`) answers only after a request line and never ends a connection in `open`, so it has no such race.
- **One parallel unit run counted 574 of 718 tests with 13 failures**: the first parallel unit run after the preload change; its output was not kept. Six runs after it counted 718 (one with the `peer.test.ts` failure). In that run one home was left behind, so one file's `afterAll` did not run: most likely a worker ended early. Not reproduced since: 6 + 15 parallel unit runs counted 718, and the 9 whole runs below counted 1499. Left open; every whole run is checked for its full count of tests, so a lost worker shows as a short count.

## Results

### Trial 1 (Linux, `57c9c97`)

`bun run build && bun test --timeout 30000 --parallel=4 --reporter=junit --reporter-outfile=... test/`, Bun 1.3.14, 4 cores.

- 1499 tests across 135 files: 1473 pass, 25 skip, 1 fail; 811.6 s. The serial run of `a152075`, one commit earlier with the same tests: 2519 s, 0 fail. Parallel took 32% of it.
- Sum of per-file times 3091 s, 23% above the serial total (files are slower four at a time). Slowest files: `drill-claude-code-roles` 152.9 s, `drill-holdout-links` 152.1 s, `drill-canaries` 134.3 s. Load average about 5 to 6.
- The junit file is complete under `--parallel`: 1499 test cases, one suite per file with its time.
- The failure: `drill-stop` read the `service.stop` journal entry right after `service stop` answered; the service writes it later, just before its last log line. Mended by reading it after the existing wait for that line (`1909f0b`). This run is also the kept red run of a failure inside a worker: it was named and the run exited 1.
- `vgv-home-*` under `/tmp`: 166 before, 301 after, all empty: one home per file, none removed.
- The owner's state directory had the same modification time before and after (a weak check on this server, where the owner's own service runs).

### Mac whole suite at `57c9c97` (serial, before slice 1)

Bun 1.4.5: 1448 pass, 51 skip, 0 fail, 1264.9 s; conformance the same as MemorySaver.

### Slice 1 acceptance (`f9d3641`)

The script ran each time: `bun run build`, `bun test --timeout 30000 <flags> --reporter=junit ... test/`, the conformance step; `vgv-home-*` counted before and after.

Linux, Bun 1.3.14, 4 cores:

| Run | Flags | Wall | Pass / skip / fail | Tests (junit) | Homes before → after |
|---|---|---|---|---|---|
| r1 | `--parallel` | 831 s | 1474 / 25 / 0 | 1499 | 1 → 1 |
| r2 | `--parallel --randomize` | 832 s | 1474 / 25 / 0 | 1499 | 1 → 1 |
| r3 | `--parallel` | 832 s | 1474 / 25 / 0 | 1499 | 1 → 1 |
| r4 | `--parallel --randomize` | 825 s | 1474 / 25 / 0 | 1499 | 1 → 1 |
| r5 | `--parallel` | 831 s | 1474 / 25 / 0 | 1499 | 1 → 1 |
| r6 | `--parallel=3` | 987 s | 1474 / 25 / 0 | 1499 | 1 → 1 |

The Mac, Bun 1.4.5, 10 cores (`--parallel` gives 10 workers):

| Run | Flags | Wall | Pass / skip / fail | Tests (junit) | Homes before → after |
|---|---|---|---|---|---|
| r1 | `--parallel` | 212 s | 1448 / 51 / 0 | 1499 | 42 → 42 |
| r2 | `--parallel --randomize` | 200 s | 1448 / 51 / 0 | 1499 | 42 → 42 |
| r3 | `--parallel` | 211 s | 1448 / 51 / 0 | 1499 | 42 → 42 |

Every run's conformance step: same results as MemorySaver.

- Against the serial runs of the same tests: Linux 2519 s to about 830 s (33%), the Mac 1265 s to about 210 s (17%).
- D6: three workers on Linux took 987 s against 825 to 832 s with four, so `--parallel` keeps Bun's default, the core count, on both machines.
- No run left a home behind; the 1 on Linux and the 42 on the Mac are homes of runs before the mend.
- The kept red run of a failure inside a worker is trial 1 (named, exit 1).
- Load: Linux 4 to 7 on 4 cores; the Mac about 20 on 10 cores.
- Slice 1 is done: parallel is what `bun run test` does.

### Slice 2: the guards (`ff9d803`, `71cf4fe`)

- Briefs checked by a fresh reader before dispatch: FAIL on seven points (among them a Linux junit file suite with `time="0"` whose time sits in its nested suites, the exception rule that did not match the expected counts, the two new unit files with no budget entry, a lock test that could have started the whole suite), all fixed, then PASS.
- G3 (`scripts/test-budget.ts`, `scripts/test-suite.ts`, `test/budget.json`): built by a Sonnet worker, verified PASS. The verifier recomputed both run medians (Linux 828.8 s, the Mac 210.5 s) and every file's median from the reports, and ran the guard for real: a unit file far over its ceiling stayed red after its run alone (1.26 s alone against 0.01 s); `drill-stop` at a ceiling of 10 s was over in the report (10.48 s) and fine alone (8.87 s), so a notice and not red; a whole-run ceiling of 800 s warned on the first check and was red on the second; a measured run of 500 s was red at once; 19 files over were red at once with nothing run again; the lock refused a live process, replaced a dead one's lock and refused unreadable ones; importing the runner starts nothing. Exceptions: 6 on Linux, 9 on the Mac, each with a reason the verifier checked against the code for five of them.
- G1 and G2 (`test/drills.json`, `test/unit/drill-registry.test.ts`): built by a Sonnet worker, verified PASS: 74 drill entries equal to the files, all 74 service counts recounted, 28 fixed waits each matching one line; four mutations red (an entry removed, a count changed, a stale entry, the placeholder after slice 4). The verifier found two wrong reasons and one loose one in `drill-claude-login-exchange.test.ts` (the 4 s call limit at line 370 shows that a held call is NOT ended by its limit; the 4 s run at line 500 ends by itself under a 9 s limit; the limit at line 415 is never run out to); corrected from the code. Red demonstrations kept by the worker: an unregistered drill file, and a `Bun.sleep(1500)` added to `drill-stop`.
- The two new unit files were measured at `71cf4fe` with three parallel unit runs on each machine (median): `test-budget.test.ts` 0.010 s on Linux and 0.009 s on the Mac, `drill-registry.test.ts` 0.225 s and 0.049 s; ceilings by the formula, 5.1 to 5.3 s. On Linux the file suite of `test-budget.test.ts` reads 0.005 s by its own `time` and 0.010 s with its parts: the same junit shape as above.

### Slice 2 acceptance (`7a470cf`, `bun run test`, three runs in a row on each machine)

| Machine | Run | Wall | Pass / skip / fail | Whole run (junit) against ceiling | Load at start |
|---|---|---|---|---|---|
| Linux, Bun 1.3.14 | g1 | 843 s | 1493 / 25 / 0 | 840.6 s / 1036 s, ok | 0.96 |
| Linux | g2 | 834 s | 1493 / 25 / 0 | 832.6 s / 1036 s, ok | 5.7 |
| Linux | g3 | 846 s | 1493 / 25 / 0 | 844.1 s / 1036 s, ok | 5.89 |
| Mac, Bun 1.4.5 | g1 | 233 s | 1467 / 51 / 0 | 232.1 s / 263.2 s, ok | 1.4 |
| Mac | g2 | 245 s | 1467 / 51 / 0 | 243.8 s / 263.2 s, ok | 9.49 |
| Mac | g3 | 231 s | 1467 / 51 / 0 | 229.9 s / 263.2 s, ok | 9.92 |

- Every run: no file or test over its ceiling; conformance the same as MemorySaver; the steps in the designed order (build, tests, conformance, budget).
- The Mac's whole runs took 230 to 244 s against the 210.5 s measured at `f9d3641` (`bun test` called directly then), about a tenth more, the first with the machine nearly idle. Not explained: the 19 new unit tests take well under a second. Watched in the next slices; if it persists, the budget warns.
- The red demonstrations of the guards are the verifiers' and the G1/G2 worker's (Results above): a file over alone, a file over only in the run, the whole run's two steps and its red at once, more than three files, an unregistered drill, a new fixed wait.
- Slice 2 is done. Next: slice 3 (cheaper drills), shown to the owner first.

### Slice 3: measurements before the proposal (2026-12-22, Linux, `d1b08b8`)

- One start of the compiled `dist/vigivela --version`: 0.19 s wall, 0.17 s of it user CPU (three runs); `bun src/cli/main.ts --version` from source 0.05 s; `bun -e 0` 0.014 s.
- Starts counted with a logging wrapper in place of `dist/vigivela` over eight drill files (`drill-stop`, `drill-ladder`, `drill-arbiter`, `drill-clarify`, `drill-notify`, `drill-claude-code`, `doctor`, `drill-command-check`; about a fifth of the drills' time): 2033 starts in 150 tests. `status` 538, `service run` 203, `service stop` 169, `policy` 209, `submit` 205, `init` 166, `approve` 148, `report` 99, `checks` 64, `doctor` 61, `config` 48, `reply` 33, `setup` 24. At 0.17 s of CPU each, about 350 CPU-seconds on a four-core machine.
- `bun build --compile --bytecode`: one start 0.06 s (0.05 s user); binary 102 MB to 132 MB; bundle step about 3.7 s. `--minify` alone: 0.16 s.
- The same eight files, `bun test --parallel`: plain build 173 s, bytecode build 102 s; 150 pass, 0 fail in both. The plain build was restored afterwards.
- 3c measured: the stand-in from source 33 ms a start, bundled 32 ms. No saving; dropped.
- Not yet measured: the whole suite with the bytecode build, the Mac, and how much 3a and 3b are still worth once a start costs a third.

### Bun 1.4.5 on this server (`d1b08b8`, before slice 3)

- First whole run with `bun run test` on 1.4.5: 652 s (1.3.14: 833 to 846 s), 1491 pass, 25 skip, 2 fail. Both failures came from the test side, not the product: with the product built by 1.3.14 and the tests run by 1.4.5, both still failed; with both on 1.3.14, both passed.
  - `drill-control-token`, the unread connection: the test's client paused at every part of the answer, not only at the first as its comment says. Bun 1.4.5 hands a resumed socket what was still queued before the close, so the client read one more part, paused again and never saw the close. Reproduced outside the suite (`tmp/pause-exp`: 1.3.14 close at once, 1.4.5 not within 5 s). Fixed in `ba0741a`.
  - `drill-claude-code`, the walled home: Bun 1.4.5 writes `~/.bun/install/cache/@t@` when it runs the `.ts` stand-in; 1.3.14 wrote nothing. The stand-in's wrapper now sets `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0` (`ccd5ad6`).
  - After the fixes: the two drill files with `fake-claude.test.ts` and `drill-registry.test.ts`, 53 pass on Linux with 1.4.5 and with 1.3.14 (build and runner), 52 pass and 1 skip on the Mac.
- One start of the compiled CLI on 1.4.5: 0.14 s plain, 0.01 s with `--bytecode` (`--version`, `status`; three runs each); the help text of both builds is byte for byte the same; `Bun.main` of a bytecode build is still under `/$bunfs/`.

### Slice 3 results (`c675843`, Bun 1.4.5 on both machines)

| Machine | Run | Wall | Pass / skip / fail | Whole run (junit) |
|---|---|---|---|---|
| Linux | g1 | 286 s | 1493 / 25 / 0 | 282.5 s |
| Linux | g2 | 289 s | 1493 / 25 / 0 | 285.2 s |
| Linux | g3 | 295 s | 1493 / 25 / 0 | 292.3 s |
| Mac | g1 | 160 s | 1467 / 51 / 0 | 157.5 s |
| Mac | g2 | 158 s | 1467 / 51 / 0 | 156.7 s |
| Mac | g3 | 160 s | 1467 / 51 / 0 | 157.8 s |

- Against slice 2 (Bun 1.3.14 on Linux, plain build): Linux 833 to 844 s down to 282 to 292 s; the Mac 230 to 244 s down to 157 to 158 s. On Linux, Bun 1.4.5 alone (plain build) took 652 s.
- `test/budget.json` re-measured from these runs, `measuredAt` `c675843`, the same formulas and single-test limits: `linux-4` run 285.17 s (ceiling 356.5), exceptions 6 -> 1; `darwin-10` run 157.49 s (ceiling 196.9), exceptions 9 -> 4; every dropped exception was under its limit in all three runs; the remaining ones keep their reasons. All six reports are green against it.
- The budget now guards the bytecode build: the whole run on 1.4.5 without it (652 s) is red against the new budget, at once (more than three files over, and more than 1.5 times the run's measured time); output in `tmp/s3-red-demo.txt` of the session.
- 3a and 3b by the plan's rule (5% of the drills' time on Linux), from a count of every start in one whole parallel run with a logging wrapper (11419 starts: `status` 4292, `submit` 992, `service run` 931, `policy` 924, `init` 789, `service stop` 771, ...) and one start's cost from a Bun process, 16.6 ms with bytecode (144.5 ms without): 3a at most 71 s of 978 s of drill file time (7.3%), less the final real `status` that 3a keeps at every `until` (928 `until(` in the tests, so about three to four looks each), so about 5%; 3b at most 13 s (1.3%). Neither is done: 3b is under the rule; 3a sits at it, would save about 12 to 15 s of a Linux whole run, and needs the old `until` kept in the drills that count journal reads. Revisit 3a if the budget shows the suite growing back. (The counting run itself had three failures, all from the wrapper: the journal and the unit name the executable's path, which the wrapper changed to `dist/vigivela.real`.)
- 3c dropped (no saving, measured); 3d not done (the owner's word is needed, and the slice met its aim without it).
- Open: Bun 1.5.0 trial, Mac first (decision above); the engines range has no upper bound, so 1.5.0 is accepted today without having been run.

### Bun 1.5.0 trial (2026-12-23, `af98a9d`)

The official builds, checked against the release's `SHASUMS256.txt`, were run from a scratch directory put first on `PATH`; the installed Bun 1.4.5 was left in place on both machines, and both `dist/vigivela` were rebuilt with 1.4.5 afterwards.

- `bun install --frozen-lockfile`: no changes on either machine.
- One whole run each with `bun run test`: the Mac 173 s, 1464 pass, 51 skip, 3 fail; Linux 270 s (1.4.5: 285 s median), 1490 pass, 25 skip, 3 fail. The same three tests failed on both machines:
  - `live-roles-dry.test.ts`, "the account is replaced only where its name ends", two cases. The test plays another account by setting `USER` and `LOGNAME` for the live script, which takes its account from `os.userInfo().username`. Bun 1.4.5 answers from `USER` (checked: `vgv-tester`); 1.5.0 asks the system as Node does (checked: the real account). The masking itself still works on the real account; the test's way of playing another account no longer does.
  - `drill-walls` "behind the wall (sandbox runtime) an executor process works in its copy...": the CLI inside the wall answers `internal` "Failed to connect" where a code of `service_unavailable` (or `project_not_registered` on Linux) is expected. The client maps only `FailedToOpenSocket`, `ENOENT`, `ECONNREFUSED` and `ConnectionRefused` to "unreachable" (`src/client/client.ts:35`). A plain missing socket and a denied directory give the same codes on 1.4.5 and 1.5.0 on the Mac (checked), so the difference is the wall's refusal. Hypothesis, not checked: 1.5.0 reports the wall's refusal with its own errno (such as EPERM or EACCES) where 1.4.5 said ENOENT (the comment above the set), so it is not taken for "unreachable". Check: print `error.code` of the walled CLI's connect on 1.5.0 on Linux.
- Not adopted. Moving to 1.5 needs both fixed: the test's account (or the script's way of finding it), and the client's mapping of the wall's refusal. The engines range (`>=1.3.14 <1.4.0 || >=1.4.1`) has no upper bound, so 1.5.0 is accepted today though it fails these three.

### The budget's exception rule, mended (2026-12-23)

- The merge run of `e54715d` on the Mac (plain `bun run test`) was red on the budget with 0 failing tests: `drill-claude-code-roles`, "a canary run whose evaluator timed out...", took 10.33 s against the single-test limit of 10 s, and over it alone too. In the three runs that re-measured the budget it took 9.88, 9.90 and 9.99 s, so the rule "an exception when over the limit in any run" had dropped it; slice 3's budget on `develop` (`af98a9d`) carries the same fault.
- `propose` now gives an exception to a test past four fifths of the limit in any run (`NEAR_LIMIT`, `scripts/test-budget.ts`); red first in `test/unit/test-budget.test.ts` (12.5 s against 15 s is one, 11.9 s is not). Re-proposed from the same six reports: Linux exceptions 1 -> 2 (`drill-claude-code-roles` "judgment: a run of the program...", 12.82 s), the Mac 4 -> 6 (the canary run above, 9.9 s; `drill-notify` "a program that fails, hangs...", 8.88 s); all three were exceptions before slice 3, and their reasons are taken from that budget.
- The same Mac run also met a second test over the limit, "judgment (criteria 1, 5 and 8)" (11.03 s, 7.1 s in the three runs): run alone it was under, so a notice, as designed.
- An earlier Mac run of `e54715d`, through the Bun 1.5 trial script, failed `drill-command-check` "a check runs in the project root...": the check prints `pwd` and its environment, the service keeps the last 2000 characters, and the first line was cut. Under `bun run`, PATH on the Mac is about 1490 characters (877 in the pane) because `bun run` puts every ancestor's `node_modules/.bin` in front; the trial script added 69 more. Run plainly it passed. A narrow margin on a Mac with a long PATH; follow-up: let the drill print only the names of the variables, or put `pwd` last.


## Slices 4 and 5 (started 2026-12-23, the owner's "go")

- **How the reading is split.** Eight read-only scouts, one per group of drill files (the eight files of slice 5 in one group of 2221 lines; the other 66 files in seven groups of about 3900 lines), each with the same brief: draft `covers` and `whyNotUnit` for each file and list FOLD, UNIT, WAIT and FAULT candidates with `path:line`. They are given the test names of every drill file and the per-test Mac times of the merge run of `e54715d`, so that a duplicate in another file can be seen without reading all of them. A scout drafts; the main session reads every sentence against the file before it enters `test/drills.json`, and spot-checks the candidates it acts on.
- **Why the registry first and the changes after.** Filling the registry changes no test, so it can be committed on its own; every fold, move or removed wait changes a test and goes through the dispatch table, one file or one group per commit, with the verification the plan asks for (a mutation for a fold, a kept red run for a move, a mutation for each changed wait).
- **When slice 4 ends:** `SLICE_4_DONE` in `test/unit/drill-registry.test.ts` is set to true, so a placeholder is red from then on.
- **Registry filled (2026-12-23).** All 74 entries have `covers` and `whyNotUnit`: each scout read every file of its group in full (8 of 8, 9, 10, 9, 9, 9, 10 and 10 of their groups), the main session reviewed each sentence against the scout's evidence and the file's test names, shortened or corrected the wording, and checked that no two `covers` are the same. `SLICE_4_DONE` is now true: a placeholder put back into one entry turned `test/unit/drill-registry.test.ts` red ("covers is still the placeholder"), and the restored file is green (5 pass).
- **Two wrong reasons in the registry, mine from slice 2, corrected.** The `waits` entries for `'--call-timeout', '4'` in `drill-claude-login-exchange` said no wait is spent on the limit. Read again (lines 366-440): in both tests the first call is held (`wait: true`) and ends only by that 4 s limit, and the test waits for it ("the running call ends by its own limit"), so 4 s are waited out in each. Found by the slice 5 scout.
- **A correction to the plan's slice 5.** It says the tests of `26b1b1d`, `97b3133` and `647d77e` live in the exchange drill. `git show --name-only`: only `97b3133` touches it; `26b1b1d` is in `test/unit/login-retries.test.ts`, and `647d77e` in `test/unit/login-exchange.test.ts` and `test/integration/doctor.test.ts`.
- **A fault of my own in the scouts' input.** The test-name index I generated for them had every name as `undefined` (a wrong group number in the pattern); the scouts checked overlaps with `grep` instead, and the index was regenerated (654 names). Cross-file fold candidates are therefore checked again before any fold.

### Changes to tests, batch 1 (2026-12-23; table in `dispatch.md`, approved by the owner)

- **Order changed from the table.** T1 and T3 were to run side by side; they cannot, because the harness refuses a build older than `src/` and T3's mutations rebuild with a changed `src/`. T3 ran first, T1's change waited as a script until T3 was done; T2 and T4 run one after the other for the same reason.
- **T3 (`cc98605`), verified PASS by a fresh verifier.** Five drill files: notice limits 4 s to 3 s and 2 s to 1 s (the implementer chose 2 s for the first; the main session set 3 s, since 2 s left about 1.5 s to decide the order beside the other files), renewal limit 2 s to 1 s and its queued run 1 s to 0.4 s, retry delays 3 s to 1.5 s (`drill-ladder`) and 1 s to 0.05 s (`drill-service-error`, its two retry tests now one loop), `wait_gone_ms` 2 s to 1 s. The two sleeps (1.5 s, 0.8 s) that showed an absence in `drill-claude-login-renewal` became a 0.5 s wait for the moment to pass (`passed`): still a fixed wait, shorter, under the 1 s of G2, said so in its comments. The second of them had nothing that could fail before: with the default resume gate no retry could come; it now runs with resume `auto` at 0.05 s, so a retry that should not come is caught (mutation red at :559). Eight mutations in `src/`, each red for the reason claimed (outputs in the job's `s4/t3/`). Kept: "an order nobody can work on" in `drill-notify` (8 s on the Mac): once the test removes the scripted executor the test times' gate shuts, and no test-only way around it exists without a change to `src/`; a follow-up. Measured here, one file at a time: about 8 to 10 s of serial time.
- **T1 (`8f75352`).** `call_limit_ms` in `src/core/test-times.ts`; `callLimitSeconds` in `src/executor/claude-code.ts`, applied where the service makes the adapter (`src/service/server.ts`, `src/service/executors.ts`). Red first in `test/unit/test-times.test.ts`. The fresh verifier failed the first version: its comments said it covered try-outs, but a try-out's limit is given by `src/service/tryout.ts` and was not shortened. Fixed with `tryoutLimitSeconds` (red first again, then green: 4 pass; 732 unit tests pass); the fix is verified again with T2, whose try-out drills use it.
- **T2 (`b54d8dc`), verified PASS by a fresh verifier, which also passed the try-out fix of T1.** The five files use `call_limit_ms` and keep the executor's limit as the owner sets it: a role call 3 s to 0.5 s, the judgment drills 3 s to 2 s (1 s broke the order of a first run that ends and a second that is stopped: a run behind the wall takes about 1 s here), a work call 3 s to 0.5 s, the login exchange 4 s to 2.5 s and 9 s to 5 s with the stand-in's runs scaled (2.5 s to 1.5 s, 4 s to 2 s) so that each stated relation holds, a try-out of Claude Code 2 s to 0.5 s (the model API kit keeps 2 s: this test time does not reach it). Three loops of `drill-claude-code-roles` are one test each (22 tests to 17). Linux, one file at a time, the verifier's runs: 166 s to 140 s for the five files.
  - Mutation: with the limit left long, three tests went red by assertion; seven only got slower, shown red by a per-test limit just above their time (the shortened limit is the one in force); none of the seven would pass with no limit at all (the stand-in holds 60 s or forever).
  - **Thinnest margin, to watch in the whole runs:** the judgment drills' 2 s against a first run of about 1 s behind the wall. If a whole run on either machine fails there, `JUDGE_LIMIT` in `drill-claude-code-roles` goes back to 3 s. Also thinner: the exchange test's held time (about 1 s), which under load can make its "not ended by its own limit" check vacuous, never red.
- **T4, verified PASS by a fresh verifier.** Folds: `drill-stale-acceptance` three refusals into one loop on one order (5 tests to 3); `drill-canaries` four refusals into one test (cases 1 and 2 share a service; the wall and the executor are service settings, so cases 3 and 4 keep theirs); `drill-holdout-links` the work-copy pair per spelling on one service (the mediated write is left: the scripted executor's `writes` is a service setting); `drill-role-process` the kill and the stop of a canary run's judge process on one service, the first run's process asserted gone before the second; `drill-audit` the test at about :304 merged into "`audits done` is refused for an order that is not marked" (the plan's reading was wrong: the earlier test marks every order, so it never checked an unmarked one; the verifier confirmed); `setup` the test at about :580 removed as contained in "(4, 10)". Each fold shown red on its last case (job's `s4/t4/`). Registry: services of `drill-audit` 13 to 12, `drill-canaries` 33 to 32, `drill-holdout-links` 6 to 5.
  - Lost, minor and accepted: the removed `setup` test's project had no model of its own; "(4, 10)" checks projects with one. Both run on both machines (`script(1)` is there; `canTalk`).
  - Once, `drill-role-process` failed in a test the fold did not touch ("bubblewrap: a judge call that ends while one of the evaluator's commands still runs"), right after the implementer's own shell was killed by the file's machine-wide `pkill -f` (its command line held the pattern); eight later runs of the file passed. Plausible, not proven; watched in the whole runs.

### Whole runs after slices 4 and 5 (2026-12-23, at 935e81a)

- Mac, three runs of `bun run test`: 1449 pass, 50 skip, 0 fail each; 191 s, 144 s, 191 s by the wall clock; budget green (whole run about 125 s against a 196.9 s ceiling). Runs 1 and 3 each took a second look at `drill-claude-code-roles` alone, for "judgment (criteria 1, 5 and 8)", over the 10 s single-test limit in the whole run (10.3 s; 6.9 s in run 2; about 7 s alone).
- Linux, three runs: runs 1 and 3 1474 pass, 25 skip, 0 fail, budget green (281 s against 356.5 s); **run 2 failed one test**: `drill-claude-login-exchange` "(14) ...", variant "broken off", "the new place is cleared" (`true !== false`). It never failed in any kept run before.

### A fault the whole run found: a Ctrl-C seen after the sign-in ended (2026-12-23)

- **Cause (from the code; the race itself was not reproduced, its extreme was):** Ctrl-C goes to the foreground process group, so `vigivela login` and the program's own sign-in both get SIGINT. When the command saw the sign-in's end before running its own handler (a busy machine), the main flow took "the sign-in did not finish" (ending `sign_in_failed`) and gave the reservation up; the late handler found nothing to give up, printed "Broken off. Nothing was changed." and exited before that request was answered, or sent. The service clears the new place only when it has the cancel, so the place stayed until the reservation lapsed (60 s). `vigivela logout` had the same shape. What the person was told stayed true (the former login was untouched).
- **Fix, two parts, each red first:**
  - `giveUpOnce` (src/cli/login.ts), used by login and logout: a reservation is given up once, and whoever asks second waits for that request to be answered before saying anything or exiting. Unit test in `test/unit/login-exchange.test.ts`, red on the old semantics.
  - A sign-in ended by SIGINT is the break-off, whichever the command sees first (`runSignIn` returns 'interrupted'; `brokenSeen` keeps the late signal from acting twice). The stand-in gained `authLogin.interrupted` (it sends SIGINT to itself alone: the extreme of the race, deterministic), and test (14) a sixth variant, red with the old command ("problem  The sign-in did not finish").
  - Cost: a second Ctrl-C while the first one's cancel request waits on a service that does not answer now waits for that request (up to the 30 s of a request) instead of leaving at once.

### Final runs of slices 4 and 5 (2026-12-23, at 347a78c: the fix and the new budget)

- Linux, one run of `bun run test`: 1475 pass, 25 skip, 0 fail; 279 s by the wall clock; budget green (275.1 s against 350.7 s).
- Mac, one run: 1450 pass, 50 skip, 0 fail; 126 s; budget green (124.2 s against 156.3 s); no second look.
- Slices 4 and 5 done. Against `2cc6353`: the Mac's whole run 157 s to 125 s, Linux 285 s to 281 s (four files side by side hide most of the serial saving there).
- Follow-ups, not done: drill-notify "an order nobody can work on" (the test-times gate shuts once the scripted executor is gone; needs a `src/` change); the model API's call limit (its own gate); a check-limit test time; `live-roles-dry` intervals; `drill-role-process` sleep 4; folds across files and moves to unit tests; the margin of `drill-command-check` on the Mac; a sign-in program that traps SIGINT and exits with 130 is still taken as failed in the race above; the thin margin of the judgment drills' 2 s limit (watched: no failure in four whole runs on each machine).
