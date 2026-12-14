---
title: Phase 1 implementation lessons
summary: Mistakes caught while building phase 1, each with the signal that caught it and the tripwire that prevents a repeat.
category: lessons
tags: [lessons, testing]
status: seedling
sources: [tasks/2026-12-11-m1-phase-1/todo.md, tasks/2026-12-14-flaky-lock-and-bridge-tests/todo.md]
created: 2026-12-11
updated: 2026-12-14
---

# Phase 1 implementation lessons

Each entry gives the failure mode, the signal that caught it, and a tripwire against a repeat. The source is the phase 1 task file `tasks/2026-12-11-m1-phase-1/todo.md`.

## Typed-ahead answers lost in interactive `init`

- **Failure mode.** The source review used Node's `readline/promises` `question()`. Lines that arrived while no question was pending were dropped, so answers typed ahead were lost. Ctrl+D surfaced as an "Aborted" error, when it should have meant cancel.
- **Signal.** Driving the CLI in a pseudo-terminal through `script(1)` with all answers sent in one write.
- **Fix and tripwire.** `src/cli/interactive.ts` queues every line, and EOF means "cancel, nothing saved". The pty test in `test/integration/init.test.ts` sends the answers typed ahead and went red before the fix. It was observed on Node; on Bun the queued reader passes the same test, and the old reader was not re-tested there.

## `script(1)` does not forward the end of stdin

- **Failure mode.** A pty test that closed its stdin hung, because the CLI never saw EOF.
- **Tripwire.** Pty tests end their input with `\x04` (Ctrl+D) instead of relying on stdin closing.

## The base branch was assumed to hold the spec and plan

- **Failure mode.** The feature branch was based on `docs/product-definition`, on the belief that the implementation spec and plan were committed there. They were untracked files in that worktree. The task file stated the wrong belief as fact.
- **Signal.** `git status` in the docs worktree showed both files as `??`.
- **Tripwire.** Before basing work on a document, run `git ls-files --error-unmatch <file>` in the branch you intend to use.

## Native SQLite packages on Bun

`better-sqlite3`, and packages built on it, do not run on Bun. See [[decisions/runtime-and-service]] for the effect on phase 2 and the dependency tripwire.

## A lock taken in two steps let every contender lose

- **Failure mode.** The single-instance lock was taken with `BEGIN EXCLUSIVE`. SQLite takes a shared lock first and gets the exclusive one only when nobody else holds a shared lock. Services that started at the same moment each held a shared lock, each refused the others, and none was left. Every client then waited 10 s and failed with `service_unavailable`. It stayed hidden for three days because the timing never produced it on Linux (eight processes at once, 40 rounds, one holder each time); on a Mac the test of three clients failed about half the time.
- **Signal.** On the Mac, three "already holds" lines in the service log for one start, with no service running. The mechanism was then shown on Linux with one process that held only the shared lock: `BEGIN EXCLUSIVE` was refused and `BEGIN IMMEDIATE` was taken.
- **Fix and tripwire.** The lock takes `BEGIN IMMEDIATE`, the one lock a single process can hold, in one step. `test/unit/lock.test.ts`, "a service takes the lock although another process holds only a shared lock on it", went red before the fix. For any "exactly one wins": ask what a contender holds part of the way, and test against a contender that has got only that far. A race that one system's timing never shows is tested by its mechanism, not by starting many at once.

## See also

- [[decisions/runtime-and-service]]
