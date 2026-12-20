# A call stopped just after its start

Item 1 of `tasks/open-items.md`; first recorded as Open item 3 of `tasks/2026-12-16-claude-code-roles/todo.md`. The user's word on 2026-12-20: "照這個順序開始", with this first.

## The fault

On Linux, behind the default wall (the sandbox runtime), a process stopped within about 10 ms of its start went on running, and the service took it for gone.

- The runtime starts bubblewrap with `--new-session`. The service stops a process by its group (`stopGroup`, `src/executor/process.ts`). Until bubblewrap's inner process has tied its life to the outer one's, a SIGTERM ends only the outer one: the inner is the first process of its PID namespace and is not ended by SIGTERM. It then moves into its own session, so the recorded group is empty and `isRunning` says "gone".
- What follows from it was seen with the built program: the process stays until it ends by itself, and the service does not finish stopping meanwhile, since the process left running holds the output pipes.
- The specification already says what should hold ("When the command ends or is stopped, every process behind its wall ends with it"), so `docs/` does not change.
- The decision had been made once: S3 of `tasks/2026-12-12-isolated-work-and-import/todo.md`, "no new session for the wall", for this reason. It was not carried over when the runtime became the default wall on 2026-12-14.

## The fix

`hardened` (`src/engine/sandbox-runtime.ts`) takes `--new-session` out of the runtime's command, so what runs behind the wall stays in the recorded group, as behind the bubblewrap wall.

Nothing is lost by it. The flag keeps a confined process from typing into the caller's terminal. Every order's process and every check goes through `startChild`, which makes it the leader of a session of its own without a terminal: seen from a pty, `ps` gives the child its own session and `?` for the terminal. The one start that does not is the trial of the wall at the service's start, which runs the bridge program itself (`socat -V`) with no terminal among its files.

## Checklist

- [x] The cause read in the code and seen (a trial with `sleep`: 10 of 12 stops within 10 ms left it running)
- [x] Red first: the unit test of a wall built for real, and the drills without the waits that hid the fault
- [x] The fix; both test files green
- [x] `bun run test` on Linux
- [x] `bun run test` on the Mac
- [x] Verifier in a fresh context
- [ ] Ask before merging

## Acceptance

1. Behind each wall of the platform, a process stopped 0 to 60 ms after its start is gone when `stopGroup` says so (`test/unit/sandbox-runtime.test.ts`, last test). On Linux every process behind the wall is in the recorded group.
2. The drills that stop a role's process no longer wait before they do (`test/integration/drill-role-process.test.ts`; `spawnDetached` of `src/executor/scripted.ts`).
3. A runtime that writes the flag elsewhere fails a test.

## Notes

- **Route.** One small change with one cause: written in the main session, checked by a `dispatch-verifier`.
- `runDetached` of the scripted executor keeps its wait: without it the call has ended before the run is asked for, and the service refuses it, which is another case.
- In the red run two later drills failed with "service not ready". That was the harness: the stop of the service before them hung (above), its clean-up ran late and removed the next drill's directory.
- **The Mac.** Its runtime has no such flag, and a run's end is found by its directory (`endRun`). The new test runs there for that wall.

## Results (2026-12-20)

Starting commit `8e77822`, on `bugfix/stop-call-at-start`.

| Check | Result |
|---|---|
| `bun run build`, `bun run typecheck` | pass |
| Red, before the fix: `test/unit/sandbox-runtime.test.ts` | 32 pass, 1 skip, 2 fail |
| Red, before the fix: `test/integration/drill-role-process.test.ts` | 16 pass, 6 fail |
| The same two after it | 34 pass, 1 skip, 0 fail; 22 pass, 0 fail |
| `bun run test` on Linux | 1227 pass, 25 skip, 0 fail; the checkpointer's conformance as `MemorySaver` |
| `bun run test` on the Mac (the same files, compared by checksum) | 1202 pass, 50 skip, 0 fail; the checkpointer's conformance as `MemorySaver` |
| `dispatch-verifier`, on a copy without `.git` | PASS; with the flag put back two tests fail |

Not checked: the fault was seen with `sleep` and the scripted executor, not with the real Claude Code. The verifier did not look at the Mac's wall; the suite there ran the new test for it.

Left open: merging to `develop`, which needs the user's word.
