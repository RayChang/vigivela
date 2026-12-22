# Test overhaul: a one-time cut of the suite's time, with guards

The plan is `plan.md` in this folder. This file holds the owner's decisions, the checklist, what the trials found and the results.

## Decisions

- 2026-12-22, the owner on the suite's time: "測試跑四十幾分鐘有點誇張也" and, on the choice between a quick trial and a root fix, "如果要花很多時間我偏向直接將時間投入做一次性的治本整合 包含未來新增的測試也要納入整合 不然之後又累積一堆開始變慢". Then: "好，跑完就開始試驗，同時派出 fable 去寫治本計劃".
- 2026-12-22, after the first trial, asked whether parallel runs become the default (D1) and whether every merge keeps the whole suite on both machines (D2): "好，照建議做，同時跑改成預設並維持兩台都跑". D1 and D2 are agreed as recommended in `plan.md` section 5. The other decisions (D3 to D8) are taken at their recommended defaults under the same words and shown to the owner again when their slice comes; D5's per-machine shell setting changes the owner's machines and is asked for separately.

## Decisions for slice 2

- 2026-12-22, after the push of slice 1, the owner agreed slice 2 as recommended ("好 照你的建議") and then its dispatch table ("通過 請開始"):
  - D3: the budget's figures by the plan's formulas. Whole run: the median of the measured runs times 1.25 is the ceiling, and above 1.5 times the median the run is red at once. A file: its median time times 1.5, never less than its median plus 5 s. One test: 15 s on Linux and 10 s on the Mac, with named exceptions, each with a reason.
  - D5 changed from the plan: no variable in either machine's shell profile. The budget names the machine by platform and core count (`linux-4` for this server, `darwin-10` for the Mac); on any other machine it prints the figures and never fails. Reason: nothing on the owner's machines has to change, and the two machines are told apart today.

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

