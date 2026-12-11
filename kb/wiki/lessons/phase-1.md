---
title: Phase 1 implementation lessons
summary: Mistakes caught while building phase 1, each with the signal that caught it and the tripwire that prevents a repeat.
category: lessons
tags: [lessons, testing]
status: seedling
sources: [tasks/2026-12-11-m1-phase-1/todo.md]
created: 2026-12-11
updated: 2026-12-11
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

## See also

- [[decisions/runtime-and-service]]
