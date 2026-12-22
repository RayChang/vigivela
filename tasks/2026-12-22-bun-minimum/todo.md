# Raise the minimum Bun version

Starting commit `e8ea7fb` (`develop`). Branch `chore/raise-bun-minimum`.

The Codex branch's Mac compatibility run with the official Bun 1.3.11 timed out in the three drills of `test/integration/drill-claude-login-exchange.test.ts` that use the sandbox runtime wall ("waiting for the proposal", "the work of A to run", "a pending try"). The same tests pass on the Mac with Bun 1.4.5 and on Linux with 1.3.11, and they timed out the same way on an untouched `develop`. The owner asked for the cause (2026-12-22), then agreed to find the first release without the fault and raise the project's minimum to it.

## Checklist

- [x] Find the cause of the three timeouts.
- [x] Measure the official releases from 1.3.11 to 1.5.0 on the Mac.
- [x] Raise `engines.bun`; make the integration harness refuse an unsupported Bun (red on 1.3.11, green on 1.3.14).
- [x] Update `kb/wiki/decisions/runtime-and-service.md`, and the specification's runtime sentence ("Bun 1.3 or newer"), which the owner's word on the minimum covers.
- [x] Whole suite on Linux with Bun 1.3.14 and on the Mac with Bun 1.4.5.
- [x] Owner's word on this server's Bun (1.3.11, shared with other services), then push: "Push + 升級" (2026-12-22); upgraded to 1.3.14 and pushed with `chore/release-prep` (`tasks/2026-12-22-release-prep/todo.md`).

## Acceptance

- On the Mac, `drill-claude-login-exchange` and `drill-walls` pass with a `dist/vigivela` built by Bun 1.3.14.
- An integration test run on Bun 1.3.11 stops at once with a message naming the supported range.
- `bun run build`, `bun run typecheck` and `bun run test` pass on Linux (Bun 1.3.14) and on the Mac (Bun 1.4.5).

## Working notes

**The cause.** Inside the Mac wall, Bun 1.3.11 starts with an empty `process.env` when a directory above its working directory may not be listed. The wall shows every directory leading to a shown path by its metadata only, so any walled Bun program whose working directory lies under such a directory gets no environment. The stand-in Claude Code is a Bun script that finds its script through `FAKE_CLAUDE_DIR`: with no environment it opened `script.json` relative to the working directory, failed with ENOENT, and exited 1. The order recorded an executor error and the drill waited for a proposal that never came.

How it was narrowed (the wall's own profile, taken from `wall.wrap`, run with `sandbox-exec`):

| Run | Variables seen |
|---|---|
| Bun 1.3.11 behind the wall, working directory in a temporary directory | 0 |
| Bun 1.4.5, same | all |
| Bun 1.3.11, same profile, working directory `/usr/bin` (every directory above it may be listed) | all |
| Bun 1.3.11, same profile plus reading the directories above the working directory | all |
| Bun 1.3.11 with `--no-env-file` | 0 |

The first guess, that the portable Bun's directory under the `/tmp` link was not shown, was wrong: run by its real path under `/private/tmp`, the three tests still timed out.

**The releases** (arm64 Mac, official `bun-darwin-aarch64.zip` of each release, each checked against the release's `SHASUMS256.txt` and unpacked in an empty directory of its own). "Environment" is the walled one-line program above; "Build" is a one-line program built with `bun build --compile` and run three times.

| Bun | Environment behind the wall | Build runs |
|---|---|---|
| 1.3.11 | empty | yes, 3 of 3 |
| 1.3.12 | kept | no, killed (exit 137) 3 of 3 |
| 1.3.13 | kept | no, killed 3 of 3 |
| 1.3.14 | kept | yes, 3 of 3 |
| 1.4.0 | kept | no, killed 3 of 3 |
| 1.4.1, 1.4.2, 1.4.3, 1.4.4 | kept | yes, 3 of 3 each |
| 1.4.5 | kept | yes, 3 of 3 |
| 1.5.0 | kept | yes, 3 of 3 |

`codesign -v` called every one of these builds invalid, the working ones too, so it does not tell them apart. Whether the killed builds also happen on other macOS versions was not looked at.

**Decision.** `engines.bun` is `>=1.3.14 <1.4.0 || >=1.4.1`: the oldest release with neither fault, and 1.4.0 left out. `Bun.semver.satisfies` was checked to read this range as intended for 1.3.11 to 1.5.0. The guard lives in `assertFreshBuild` (`test/helpers/harness.ts`), the check every integration test already passes through, and not in a new test: a run on an unsupported Bun then stops with the reason before it starts anything. The product itself does not check its Bun: `dist/vigivela` carries the Bun that built it, and `bun run test` builds with the Bun that runs the suite.

**This server.** Its Bun (`~/.bun/bin/bun`) is 1.3.11 and is shared with other services on the machine. Every check below that names 1.3.14 used the official Linux build in a scratch directory, with the shared Bun untouched. Once this change is on `develop`, an integration test on this server refuses to run until its Bun is in the range, so the push waits for the owner's word on upgrading it.

## Results

- Mac, Bun 1.3.11, `drill-claude-login-exchange` with the real path of the portable Bun: 0 pass, 3 fail (the three tests only, filtered). Same failures as before.
- Mac, Bun 1.3.12: `drill-claude-login-exchange` and `drill-walls` → 0 pass, 5 skip, 19 fail in 0.9 s: the service built by 1.3.12 was killed as it started ("service exited with null before it was ready").
- Mac, Bun 1.3.14, `bun test --timeout 60000 test/integration/drill-claude-login-exchange.test.ts test/integration/drill-walls.test.ts` with `dist/vigivela` built by 1.3.14 → 19 pass, 5 skip (Linux only), 0 fail. Afterwards `dist/vigivela` was built again with 1.4.5.
- Linux, Bun 1.3.11 (this server), `bun test test/integration/drill-claude-login-exchange.test.ts` with the change → every test refused with "Bun 1.3.11 is not one this project supports (package.json engines: ">=1.3.14 <1.4.0 || >=1.4.1")…" (red).
- Linux, Bun 1.3.14, the same file with `--timeout 60000` after a build by 1.3.14 → 10 pass, 0 fail (green). A first run without `--timeout` gave 5 to 6 failures at Bun's default 5000 ms limit; that was the missing flag (the package script passes `--timeout 30000`), not the Bun release.
- Linux, `bun run typecheck` → passed.
- Linux, Bun 1.3.14 from the scratch directory first on `PATH`, `bun run test` at `538c8ee` → 1434 pass, 25 skip, 0 fail, 1459 tests, 2530 s; checkpointer conformance: same results as MemorySaver.
- Mac, Bun 1.4.5, `bun run test` at `538c8ee` in the visible pane → 1408 pass, 50 skip, 1 fail, 1459 tests, 1347 s. The failure: `test/unit/start-look.test.ts`, "a program that ignores the stop signal, and a child of it that keeps its output open, hold the start no longer than the limit" (309 ms), ENOENT reading the child's pid file: the stand-in was stopped at the 300 ms limit before it had started its child. The file alone, five runs in the same pane right after → 2 pass, 0 fail each time. Not this change: a test of `846c399` (audit trail) whose stand-in needs to start within 300 ms on a busy machine. Fixed in `tasks/2026-12-22-release-prep/todo.md`.
