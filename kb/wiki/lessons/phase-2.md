---
title: Phase 2 implementation lessons
summary: Mistakes and pitfalls from building the phase 2 engine. Each entry names the signal that caught it and the tripwire that prevents a repeat.
category: lessons
tags: [lessons, testing, langgraph]
status: seedling
sources: [tasks/2026-12-11-m1-phase-2/todo.md]
created: 2026-12-11
updated: 2026-12-11
---

# Phase 2 implementation lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the phase 2 task file `tasks/2026-12-11-m1-phase-2/todo.md`.

## A refused decision consumes no request ID

- **Failure mode.** The race test resent a request ID with new content and expected `request_id_conflict`. Sometimes that ID belonged to the losing reply. A refused decision rolls back and records nothing, so the service correctly answered `stale_state`.
- **Signal.** The assertion failed with `stale_state`, depending on which reply won the race.
- **Tripwire.** `test/integration/drill-concurrent.test.ts` derives the winner's and the loser's IDs from the result. It asserts both cases: the winner's ID conflicts, and the loser's ID is still stale.

## LangGraph's checkpointer conformance suite assumes Vitest

- **Failure mode.** `@langchain/langgraph-checkpoint-validation` uses `expect.soft` and `expect(fn).rejects`. Under `bun:test`, 10 cases fail for every saver. A shim does not help, because Bun binds `expect` inside the package itself.
- **Signal.** `MemorySaver`, the reference saver, failed the same 10 cases.
- **Tripwire.** `scripts/checkpointer-conformance.ts` runs the suite for both savers and fails on any extra failure or missing pass. It went red when `getTuple` was changed to return the oldest checkpoint.

## A drill can pass for the wrong reason

- **Failure mode.** A test can assert something weaker than the behavior it names. Example: a review that passes everything would still close an order.
- **Signal.** Mutation checks. Each drill was run against code with its key behavior removed: the review trusting the executor, publish without the claim fence, recovery accepting a conflicting file, a claim ignoring a revoked grant, duplicate usage counted, decisions skipping the version check, and rework left unmarked. Every drill went red.
- **Tripwire.** When a drill changes, break the behavior it names and confirm that it goes red, then restore it. Record the mutation in the task file's Results.

## A verifier brief pre-accepted the deviations

- **Failure mode.** The brief for the independent `dispatch-verifier` called the recorded deviations "known and accepted as defaults pending a user decision". The user had accepted none of them, so the PASS left them out. Two plan §2 gaps were then reported as follow-ups: new revisions on a material change, and the executor race as a unit test only. "New revisions" was even labelled a phase 3 item, though plan §3 does not mention it.
- **Signal.** A chain-of-verification pass that read each claim against the plan's §2 and §3 text.
- **Tripwire.** A verifier brief lists every deviation as "not decided; judge it against the plan text". Every deviation from a plan deliverable or gate goes to the user as a question, with a recommended default.

## A two-part fix was tested on one part

- **Failure mode.** One fix changed both the review (versions read from disk) and the report (a success delivers the final review's versions). The new test only tells the review change apart.
- **Signal.** Mutation M9 (revert only the report change) left the suite green.
- **Tripwire.** Mutate each changed branch of a fix separately. Each mutation must turn a test red.

## `erasableSyntaxOnly` refuses constructor parameter properties

- **Failure mode.** `constructor(private readonly db: Database)` fails with TS1294 under the project's tsconfig.
- **Signal.** `bun run typecheck`.
- **Tripwire.** Declare the field explicitly and assign it in the constructor. `bun run typecheck` is part of the done criteria.

## Editor diagnostics can be stale

- **Failure mode.** The editor reported a missing export and wrong argument types after the files had already been changed on disk.
- **Signal.** `bun run typecheck` passed, and `grep` found the export.
- **Tripwire.** Act on `bun run typecheck`, not on editor diagnostics, before changing code to fix them.

## See also

- [[lessons/phase-1]]
- [[decisions/engine-and-acceptance]]
