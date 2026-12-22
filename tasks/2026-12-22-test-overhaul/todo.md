# Test overhaul: a one-time cut of the suite's time, with guards

The plan is `plan.md` in this folder. This file holds the owner's decisions, the checklist, what the trials found and the results.

## Decisions

- 2026-12-22, the owner on the suite's time: "測試跑四十幾分鐘有點誇張也" and, on the choice between a quick trial and a root fix, "如果要花很多時間我偏向直接將時間投入做一次性的治本整合 包含未來新增的測試也要納入整合 不然之後又累積一堆開始變慢". Then: "好，跑完就開始試驗，同時派出 fable 去寫治本計劃".
- 2026-12-22, after the first trial, asked whether parallel runs become the default (D1) and whether every merge keeps the whole suite on both machines (D2): "好，照建議做，同時跑改成預設並維持兩台都跑". D1 and D2 are agreed as recommended in `plan.md` section 5. The other decisions (D3 to D8) are taken at their recommended defaults under the same words and shown to the owner again when their slice comes; D5's per-machine shell setting changes the owner's machines and is asked for separately.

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
- [ ] Slice 2 (guards), shown to the owner with D3 and D5 first.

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

