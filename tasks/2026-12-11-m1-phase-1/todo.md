# 2026-12-11 M1 phase 1: project registration, orders and the CLI

Plan: `docs/vigivela-implementation-plan.md` §1. Contract: `docs/vigivela-implementation-spec.md` (Runtime and ownership, Project setup and CLI, Versioned records).
Branch `feature/m1-phase1-cli-core`, based on `docs/product-definition` at `5544ba6`. The spec and plan are not in any commit: they are untracked files in the `docs-product-definition` worktree (`/home/server/vigivela/.worktrees/docs-product-definition/`), and this branch does not contain them.

## Acceptance criteria

- [x] `bun run build`, `bun run typecheck` and `bun run test` pass.
- [x] Two `vigivela init --accept-discovered --json` calls in one directory, with a service restart between them, return one project ID; the database holds one project.
- [x] `submit` returns `schemaVersion`, `projectId`, `orderId`, `revision` 1, `stateVersion` 1 and state `received`.
- [x] After a service restart, a fresh CLI process finds the order with `list` and `status`, with the original wording and a visible waiting reason and next action.
- [x] A command from a subdirectory resolves to the same project.
- [x] From a second project, `status <first project's order>` exits non-zero and reveals no order data.
- [x] The integration test runs the real CLI from separate processes against a foreground service with temporary state and socket directories, without a model key, coding agent, browser, Git repository or Hodmi checkout.
- [x] The gate sequence also works from a shell in an empty directory.

## Checklist

- [x] 1 Bootstrap package and scripts
- [x] 2 Core types
- [x] 3 SQLite store and migration 1
- [x] 4 Root resolution and discovery
- [x] 5 Service
- [x] 6 Client and CLI
- [x] 7 Integration tests
- [x] 8 Verify: shell drill
- [x] 10 Switch the runtime to Bun (user request, after tasks 1–8 passed on Node)
- [x] 11 Verify on Bun: suite, mutations, shell drill, unit verify, permissions
- [x] 9 Verify: independent `dispatch-verifier` run on the Bun build
- [x] 12 KB capture: `kb/wiki/decisions/runtime-and-service.md`, `kb/wiki/lessons/phase-1.md` (new `lessons/` category, approved by the user), `decisions/sqlite-record.md` updated

## Working notes

Invariants:

- One service per OS user and state directory. The service holds an exclusive SQLite lock on `<state>/service.lock`; the kernel releases it when the process dies, so a crash never leaves a stale lock. Only the lock holder migrates the database and owns the socket.
- The CLI is a pure client. It never opens the database. Project resolution, discovery and every write happen in the service.
- Every order lookup is scoped by project ID in the SQL query itself. A foreign order and a missing order give the same `order_not_found` answer.
- A project root is the real path (symlinks resolved). Commands resolve to the nearest registered enclosing root.
- Public records carry `schemaVersion: 1`. The database migration version is SQLite `user_version`, kept separate. A database newer than the build is refused before any write, including the WAL pragma.

Decisions:

- Runtime Bun 1.3.11 (user decision, 2026-12-11), replacing Node 24. The CLI and service ship as one executable from `bun build --compile` (`dist/vigivela`); `bun run test` builds it first. The spec's runtime paragraph and the plan's gate commands were updated in the docs worktree to match (uncommitted there).
- `bun:sqlite` for the database and the service lock. Probed: an exclusive lock makes a second process fail with `errno` 5 (`SQLITE_BUSY`) and is released after `SIGKILL`. `foreign_keys` and `busy_timeout` are set on every connection. `strict: true` makes a missing parameter throw instead of binding NULL.
- LangGraph.js 1.7.8 runs on Bun (probed: `interrupt` → `Command({ resume })` with `MemorySaver`). Its prebuilt SQLite checkpointer does not: `@langchain/langgraph-checkpoint-sqlite` needs `better-sqlite3`, which Bun rejects, and it does not accept a `bun:sqlite` handle. Phase 2 needs a checkpointer on `bun:sqlite` (five methods of `BaseCheckpointSaver`; the upstream SQLite saver is about 350 lines to port).
- `bun:test` for all tests. Unit tests import `src/*.ts` directly; integration tests spawn `dist/vigivela` and refuse to run when it is older than `src/` (plain `bun test` does not rebuild).
- TypeScript `~5.9.3` for `tsc --noEmit` only: npm `latest` is 7.x, the native port, which ships no `tsserver` (the `typescript-lsp` plugin on this machine depends on it).
- JSON over HTTP on the Unix socket (`Bun.serve({ unix })` and `fetch(url, { unix })`, `POST /rpc/<method>`). The socket lives in a 0700 directory under `$XDG_RUNTIME_DIR/vigivela`. `server.stop()` waits for in-flight responses, so the shutdown reply is sent before the socket is removed. Bun reports a missing or dead socket as `FailedToOpenSocket`, which the client treats as "no service".
- The executable re-runs itself for autostart and in the systemd unit: `process.execPath` when compiled (module paths under `/$bunfs/`), `bun src/cli/main.ts` during development. `Bun.isStandaloneExecutable` does not exist in 1.3.11.
- The CLI autostarts a detached service when none answers (`VIGIVELA_NO_AUTOSTART=1` turns this off). The losing process of a start race exits with code 7; the systemd unit sets `RestartPreventExitStatus=7`.
- `init` without a path in a subdirectory of a registered project updates that project instead of registering a nested one. `init <path>` registers exactly that path.
- Discovery reads, never executes: root instruction files, `.agents/skills/*/SKILL.md`, `.claude/skills/*/SKILL.md` and a KB index. Sources that resolve outside the root are skipped with a reason; symlinked duplicates are reported once.

## Follow-ups

- "Honor project rules about which sources may be used" needs rule interpretation at intake (phase 2). Phase 1 only lets the user remove sources.
- `vigivela config` belongs to phase 3 (executor connections).
- The autostarted service logs to `<state>/service.log` without rotation.
- Exclusions chosen at `init` are not sticky: a later `init --accept-discovered` brings an excluded discovered source back. Added sources are sticky.
- Phase 2: write the `bun:sqlite` LangGraph checkpointer (see Decisions).
- The spec and plan should be committed on `docs/product-definition` before this branch is merged, so the code and its contract share a history.

## Results

Starting commit `5544ba6` (`docs/product-definition`). Bun 1.3.11, TypeScript 5.9.3. Nothing committed yet.

Tasks 1–8 first passed on Node v24.22.1 (28/28 tests, same mutations, drill and unit verify). Everything below is the Bun build after the switch.

| Check | Result |
|---|---|
| `bun run typecheck` | pass |
| `bun run build` | pass (`dist/vigivela`, 23 modules) |
| `bun run test` | 29/29 pass (unit 13, integration 16), ~5 s |
| Stale-build tripwire: `touch src/core/errors.ts`, then `bun test` | integration tests fail with "older than src/"; pass after `bun run build` |
| Mutation: order lookup without the project filter | gate test goes red (foreign `status` returns the order); restored, green |
| Mutation: a new database file per service start | gate test goes red (project ID changes after restart); restored, green |
| Shell drill in an empty directory, fresh shell per step, `service stop` + autostart between steps | same project ID (`created: false` on re-init), order found with original wording, `intake_not_started` and next action visible, `notes/drafts` resolves to the project; nothing written into the project directory |
| `systemd-analyze --user verify` on `vigivela service unit` output | pass; `ExecStart=<worktree>/dist/vigivela service run` |
| State and runtime permissions | directories 700, files and socket 600 |
| Leftovers after tests and drill | no `vigivela` processes, no `/tmp/vgv-*`, socket removed on stop |
| Independent `dispatch-verifier` (fresh context, read-only) | `VERDICT: PASS`: build, typecheck, test (29/29), no leftovers; confirmed each gate item is asserted. Raised 3 minor gaps |
| Verifier gaps | fixed 2: the foreign-order leak check now covers stderr too; `nextAction.description` must be non-empty. Kept 1: `list` does not assert the waiting reason; the gate asks for it through `status`, which does. Suite 29/29 after the change |
| Interactive `init` in a pty | found a bug on Node (typed-ahead answers lost, Ctrl+D surfaced as an error); regression test went red, then green after the fix; still green on Bun |

Shell drill commands (state kept out of the real home directory):

```sh
export PATH=<dir with a vigivela symlink to dist/vigivela>:$PATH VIGIVELA_STATE_DIR=<tmp>/state VIGIVELA_RUNTIME_DIR=<tmp>/run
cd <empty dir>
vigivela init --accept-discovered --json
vigivela init --accept-discovered --json
vigivela submit "Check the project notes for broken links" --json
vigivela service stop
# new shell, same env (the next command autostarts the service):
vigivela init --accept-discovered --json
vigivela list
vigivela status <orderId>
mkdir -p notes/drafts && cd notes/drafts && vigivela status <orderId> --json
```

Pending: nothing for phase 1. Not done on purpose: no commit or push (left to the user).
