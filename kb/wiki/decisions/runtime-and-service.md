---
title: Bun runtime and one local service
summary: Vigivela is one Bun-compiled executable; a single per-user service owns the SQLite database and serves the CLI over a Unix socket.
category: decisions
tags: [decisions, runtime, service, persistence]
status: seedling
sources: [docs/vigivela-implementation-spec.md, tasks/2026-12-11-m1-phase-1/todo.md, tasks/2026-12-14-flaky-lock-and-bridge-tests/todo.md]
created: 2026-12-11
updated: 2026-12-14
---

# Bun runtime and one local service

**Confirmed in phase 1 (2026-12-11).** The user chose Bun over Node after phase 1 passed on Node 24. The working notes and probe results are in the task file `tasks/2026-12-11-m1-phase-1/todo.md`. The implementation spec's runtime paragraph was updated to match.

## Runtime

- TypeScript on Bun 1.3.11 or newer. Bun is also the package manager and test runner (`bun:test`). `bun build --compile` produces one executable, `dist/vigivela`, which contains both the CLI and the service.
- SQLite goes through `bun:sqlite`. No native add-on is involved, so the compiled executable carries everything it needs.
- **Pitfall: `better-sqlite3` does not run on Bun.** Bun rejects it with "not yet supported in Bun". Any package built on it fails the same way, including LangGraph's prebuilt `@langchain/langgraph-checkpoint-sqlite`, and that package will not accept a `bun:sqlite` handle instead. LangGraph.js itself runs on Bun: `interrupt` and resume with `Command` were probed with `MemorySaver`. Phase 2 therefore needs its own checkpointer on `bun:sqlite`. It must implement the five abstract methods of `BaseCheckpointSaver` (`getTuple`, `list`, `put`, `putWrites`, `deleteThread`).
- **Tripwire:** AGENTS.md asks that a new dependency be checked on Bun and inside the compiled executable before it is added.
- The executable starts itself again for autostart and for the systemd unit. A compiled build serves its modules from paths under `/$bunfs/`, and in that case `process.execPath` is the executable itself. `Bun.isStandaloneExecutable` does not exist in Bun 1.3.11.

## One service per user

- **Single instance.** The service takes a SQLite lock (`locking_mode=EXCLUSIVE` plus `BEGIN IMMEDIATE`) on `<state>/service.lock`. `BEGIN IMMEDIATE` asks for the one lock a single process can hold, in one step, so among services that start at the same moment exactly one wins and the rest are refused at once. Until 2026-12-14 the statement was `BEGIN EXCLUSIVE`, which needs every other process to let go of its shared lock first: services starting together each refused the others and none was left ([[lessons/phase-1]]). A build before the change and one after it keep each other out. The kernel releases the lock when the process dies, so a crash never leaves a stale lock. A second service exits with code 7, and the systemd unit sets `RestartPreventExitStatus=7` so systemd does not keep restarting it.
- **Thin client.** The CLI never opens the database. It sends JSON RPC over HTTP on a Unix socket (`POST /rpc/<method>`) in a 0700 runtime directory. The service owns project resolution, discovery and every write. Each order lookup is scoped by project ID inside the SQL itself, so another project's order looks exactly like a missing one.
- **Autostart.** When no service answers, the CLI starts a detached one. If two clients race, the losing service exits with code 7 and both clients use the winner.
- **Shutdown order.** A graceful `server.stop()` lets in-flight replies finish. The service then removes the socket, closes the database, and releases the lock last.

## See also

- [[decisions/sqlite-record]]
- [[lessons/phase-1]]
- [[integrations/execution-routes]]
