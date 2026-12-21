# Shared agent tools and process lifecycle (slice 2)

Originally based on `ec31612` after Notice 1. Rebased the in-progress implementation onto `origin/develop` at `58369ba` after Notice 2, including the completed Claude Code logout lifecycle. Approved research design is in `docs/codex-login-research:tasks/2026-12-21-codex-login/implementation-spec.md`. The offline wall fix is already on develop. The audit specification's upcoming control socket changes are independent: the broker uses the official child's private duplex stdio only, never the control socket, and agent-side steps do not present a person's token.

## Checklist

- [x] Add bounded, strict duplex process I/O and keep one-shot callers compatible. Pass all trusted wall needs through the existing launch.
- [x] Add a shared role-scoped, call-bound broker and copy-only file replacement. Refuse stale calls, duplicate conflicting IDs, unknown actions and unauthorized paths. No new worker shell capability.
- [x] Wire the opt-in broker into normal attempt, role, try-out and canary entry points; reuse existing separately recorded evaluator checks and the existing process home/turn lifecycle.
- [x] Exercise a scripted adapter through the compiled service, including one approved worker edit, agent/tool lifetimes, bad frames and role permissions. Run focused verification, record results.

## Decisions and constraints

- Keep the work sequential in the main session (dispatch skill), because the I/O, broker and service call boundary depend on each other. Login/logout, CLI main, public protocol and server are outside this slice.
- Opt-in `agentTools` adapter mode. Only this mode starts the agent in an empty view and receives service-owned tools. Existing executors continue to use their existing spawn/read/publish paths.
- One tracked agent process per call. Evaluator commands already have a second, independent recorded lifecycle in check_runs (or existing canary recorder). Worker file operations are synchronous within an exclusive service-owned attempt copy. The agent never receives its work view, the new mode does not expose generic worker command execution, and mutating actions are serialized. Use no new child or migration for a file operation. Each file mutation records hashed action identity, path and content digests and intent/outcome in a private append-only journal next to the manifest. The attempt manifest and response determine import; an interrupted copy is discarded by existing recovery, never blindly replayed into the project's files. Existing check records cover interrupted commands.
- Use existing view and import rules. The new writer rejects symlinks, hard links, traversal, secrets, holdout and oversized/non-text content. It publishes only in the disposable copy, checks the expected text digest or new-file intent and uses a same-directory atomic replacement.
- Strict protocol frames and bounded requests/replies (4 MiB per frame), no raw provider error in protocol error messages, bounded per-call duplicate tracking (256 unique callback IDs, up to 4 MiB of pending arguments). The supported action and frame bounds are independent of subscription or token budgets. Use no model requests or real login for fixtures.

## Acceptance

`bun run typecheck`, `bun run build`; focused `bun test test/unit/process.test.ts test/unit/projectview.test.ts test/unit/workcopy.test.ts` and broker unit tests; compiled service scripted integration drill for the new transport with cancellation and independent check; existing executor/role process drills. Mac targeted runs use independent scratch, no full suite while other work is in progress; the combined full-suite merge gate remains for both hosts.


## Verification

- Linux with Bun 1.3.11: typecheck and compiled CLI build passed. The combined selection of process, broker, project view, work copy and three process drills passed with 61 passing, two platform-specific skips and no failures.
- macOS with Bun 1.3.11: compiled CLI and the process, broker, project view, work copy and new broker integration tests ran in a disposable independent scratch directory, 34 passing and zero failures. No configuration, login or other worktree was changed.
- After ensuring the duplex wall lease is held until group cleanup and tightening the cancellation drill to wait for the actual partial edit, explicitly reran typecheck, build and the three new service drills on Linux, and build and the three new service drills on macOS. All passed on both hosts.
- The full two-host suite is pending. This implementation slice is committed on its own branch with the owner’s approval. Merge and push are pending.

## Boundary of this slice

The production Codex protocol adapter and agent-specific login lifecycle are still separate slices. The existing Claude Code and model API paths remain opt-out. The only exercised brokered adapter is the local scripted fixture. Project reads reuse the existing project-view reader and its path checks; the work-copy writer is for a service-exclusive copy only. Before admitting a live provider, review protection of reads from an original project against concurrent local filesystem changes, as the implementation specification requires. The trusted provider adapter must also enforce its approved launch grants and correlate callbacks with its current protocol turn. These focused tests establish the engine and transport interfaces, not an end-to-end provider qualification.
