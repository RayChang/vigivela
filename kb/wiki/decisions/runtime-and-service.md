---
title: Bun runtime and one local service
summary: Vigivela is one Bun-compiled executable; a single per-user service owns the SQLite database and serves the CLI over a Unix socket.
category: decisions
tags: [decisions, runtime, service, persistence]
status: seedling
sources: [docs/vigivela-implementation-spec.md, tasks/2026-12-11-m1-phase-1/todo.md, tasks/2026-12-14-flaky-lock-and-bridge-tests/todo.md, tasks/2026-12-22-bun-minimum/todo.md, tasks/2026-12-22-test-overhaul/todo.md]
created: 2026-12-11
updated: 2026-12-30
---

# Bun runtime and one local service

**Confirmed in phase 1 (2026-12-11).** The user chose Bun over Node after phase 1 passed on Node 24. The working notes and probe results are in the task file `tasks/2026-12-11-m1-phase-1/todo.md`. The implementation spec's runtime paragraph was updated to match.

## Runtime

- TypeScript on Bun 1.3.14 up to the last 1.4 release, 1.4.0 excepted (`package.json` engines: `>=1.3.14 <1.4.0 || >=1.4.1 <1.5.0`; it was 1.3.11 until 2026-12-22, and had no upper bound until 2026-12-23). Bun is also the package manager and test runner (`bun:test`). `bun build --compile` produces one executable, `dist/vigivela`, which contains both the CLI and the service.
- SQLite goes through `bun:sqlite`. No native add-on is involved, so the compiled executable carries everything it needs.
- **Pitfall: `better-sqlite3` does not run on Bun.** Bun rejects it with "not yet supported in Bun". Any package built on it fails the same way, including LangGraph's prebuilt `@langchain/langgraph-checkpoint-sqlite`, and that package will not accept a `bun:sqlite` handle instead. LangGraph.js itself runs on Bun: `interrupt` and resume with `Command` were probed with `MemorySaver`. Phase 2 therefore has its own checkpointer on `bun:sqlite` (`src/engine/checkpointer.ts`). It implements the five abstract methods of `BaseCheckpointSaver` (`getTuple`, `list`, `put`, `putWrites`, `deleteThread`).
- **Tripwire:** AGENTS.md asks that a new dependency be checked on Bun and inside the compiled executable before it is added.
- **Pitfall: some Bun releases fail on a Mac.** Measured on 2026-12-22 on an arm64 Mac with the official builds. Bun 1.3.11 starts with an empty `process.env` behind the sandbox runtime wall whenever a directory above its working directory may not be listed, and the wall shows every directory leading to a shown path that way: a stand-in Claude Code lost the settings it was started with, and three drills waited out their time limits. Bun 1.3.12, 1.3.13 and 1.4.0 build executables that macOS kills as they start (exit 137), even for a one-line program. Bun 1.3.14, 1.4.1 to 1.4.5 and 1.5.0 do neither. Linux keeps the environment with 1.3.11; the killed builds were not looked for on Linux. The measurements are in `tasks/2026-12-22-bun-minimum/todo.md`.
- **Not yet: Bun 1.5.** Tried on 2026-12-23 on both machines (`tasks/2026-12-22-test-overhaul/todo.md`, "Bun 1.5.0 trial"): the same three tests fail. `os.userInfo()` no longer answers from `USER`, which a dry-run drill uses to play another account; and the walled client's refused connection comes back as `internal` "Failed to connect" instead of unreachable (cause not yet checked). The range stops below 1.5.0 until both are mended and a whole run passes on both machines.
- **Tripwire:** the test harness refuses to run an integration test on a Bun outside the engines range (`assertFreshBuild` in `test/helpers/harness.ts`), so a run on an unsupported Bun stops at once with the reason instead of failing somewhere later.
- **Bytecode build (since 2026-12-22).** `bun run build` compiles with `--bytecode`: JavaScriptCore's parsing is done at build time and the module graph is linked in advance, so a start costs almost nothing. Measured on Linux with Bun 1.4.5: `vigivela --version` and `vigivela status` 0.14 s without it, 0.01 s with it; on Bun 1.3.14, 0.19 s and 0.06 s. The binary grows from about 116 MB to 128 MB. The drills start the executable thousands of times, so this is most of what the test overhaul's slice 3 saved (`tasks/2026-12-22-test-overhaul/`). A build with bytecode still serves its modules from `/$bunfs/` (checked), so autostart is unchanged. The test suite's time budget (`test/budget.json`) is measured on it, so a build without it turns the budget red.
- **Pitfall: Bun 1.4 behaves differently from 1.3 in two places the tests met** (found 2026-12-22 when this server moved from 1.3.14 to 1.4.5). It writes its runtime transpiler cache under the home when it runs a `.ts` file large enough to be cached, such as the test stand-in (`~/.bun/install/cache/@t@` on Linux; a one-line file writes none; `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0` turns it off). And a paused `Bun.connect` socket, once resumed, is handed what was still queued before its close is reported (1.3.14 reported the close at once and dropped the rest). Both broke a drill, not the product.
- **Rewriting the core in Rust was considered on 2026-12-22 and set aside until after the first version.** It would remove the remaining start cost and the Bun release faults, but LangGraph, the sandbox runtime and the model SDK have no Rust counterparts, and the bytecode build already made starts cheap. If a measured reason appears later, the cheaper first step is the thin client alone (`src/cli`, `src/client`).
- The executable starts itself again for autostart and for the systemd unit. A compiled build serves its modules from paths under `/$bunfs/`, and in that case `process.execPath` is the executable itself. `Bun.isStandaloneExecutable` does not exist in Bun 1.3.11.

## One service per user

- **Single instance.** The service takes a SQLite lock (`locking_mode=EXCLUSIVE` plus `BEGIN IMMEDIATE`) on `<state>/service.lock`. `BEGIN IMMEDIATE` asks for the one lock a single process can hold, in one step, so among services that start at the same moment exactly one wins and the rest are refused at once. Until 2026-12-14 the statement was `BEGIN EXCLUSIVE`, which needs every other process to let go of its shared lock first: services starting together each refused the others and none was left ([[lessons/phase-1]]). A build before the change and one after it keep each other out. The kernel releases the lock when the process dies, so a crash never leaves a stale lock. A second service exits with code 7, and the systemd unit sets `RestartPreventExitStatus=7` so systemd does not keep restarting it.
- **Thin client.** The CLI never opens the database. It sends a request as one line of JSON over a Unix socket in a 0700 runtime directory, one request for each connection (protocol 2, `src/client/client.ts`). The service owns project resolution, discovery and every write. Each order lookup is scoped by project ID inside the SQL itself, so another project's order looks exactly like a missing one.
  > **Status: Outdated** (2026-12-30) — was: JSON RPC over HTTP (`POST /rpc/<method>`); now: a line of JSON each way. The client still names and stops a service of protocol 1.
- **A running service is found by where it wrote that it listens** (since 0.5.2). The socket follows the environment a service was started in, its data does not. A service started by a script held the state directory while every command of the owner's terminal looked elsewhere, tried to start a second one and said that none started. So the holder of the lock writes `service-address` into the state directory, and a client that finds nothing at its own place looks there. It is used only where the socket's directory belongs to the user alone: after a crash the address stays, and the directory may lie in a shared `/tmp` (`src/core/service-address.ts`; `test/unit/client-reach.test.ts`).
- **A page beside the socket.** Since 0.8.0 the service also serves a page on `127.0.0.1` ([[decisions/dashboard]]).
- **What a person reads goes through one filter.** An agent, a file of the project or a git server can write characters that steer a terminal or turn the reading direction; `plain` (`src/cli/format.ts`) takes them out of every screen.
- **Autostart.** When no service answers, the CLI starts a detached one. If two clients race, the losing service exits with code 7 and both clients use the winner.
- **Shutdown order.** A graceful `server.stop()` lets in-flight replies finish. The service then removes the socket, closes the database, and releases the lock last.

## See also

- [[decisions/sqlite-record]]
- [[lessons/phase-1]]
- [[integrations/execution-routes]]
