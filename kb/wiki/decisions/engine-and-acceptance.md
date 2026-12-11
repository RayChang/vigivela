---
title: Order engine, claims and independent acceptance
summary: Phase 2 design. SQLite state is official and LangGraph only coordinates; claims are checked and fenced; the service checks the artifacts itself; closure writes one report.
category: decisions
tags: [decisions, engine, recovery, acceptance]
status: developing
sources: [tasks/2026-12-11-m1-phase-2/todo.md]
created: 2026-12-11
updated: 2026-12-11
---

# Order engine, claims and independent acceptance

Decisions made while building phase 2, with the reason for each. The task file `tasks/2026-12-11-m1-phase-2/todo.md` holds the full list and the test that proves each one.

## The graph coordinates; the order tables decide

The order's state lives in the SQLite order tables and changes only through one transition function. That function runs in one transaction: it compares the state version, checks the source state, writes the change, advances the version and logs an event. LangGraph.js runs one thread per order revision (`<orderId>:r<revision>`). Its checkpoints are stored in the same database by a port of the upstream SQLite saver to `bun:sqlite`. A node can run again after a resume, so every node reloads the order before it acts. A pause uses `interrupt()` and records the state version it paused at. The scheduler resumes the thread once a decision has moved that version on. **Why:** a restart then needs no reconciliation between two sources of truth. The compiled executable was shown to resume the same thread after SIGKILL, without starting it over.

The upstream checkpointer conformance suite needs Vitest. Under `bun:test`, 10 of its 720 cases fail for every saver. The project therefore requires the Bun saver to produce exactly the same results as LangGraph's `MemorySaver`, and it does not require a clean pass.

## One gate for starting work, one fence for writing

Work starts only through the claim check. In one transaction it checks:

- the state version;
- that the revision is approved;
- that an unrevoked grant names the configured executor;
- that the required capabilities are both granted and available;
- that attempts and tokens remain;
- that no other claim is active.

If a check fails for a reason a person must resolve, the order blocks with that reason. A write must come from the newest active claim, on a running order whose grant still stands. The check, the intent record and the file write run without yielding, so a cancellation or revocation lands either before the check or after the write. **Why:** an obsolete worker can then neither publish nor advance the order. The stop-safely drill shows this for both cancellation and revocation.

## Writes are intents first

Before writing, the service records an operation intent: the path, the expected digest, and a key that stays the same across retries of that write. It writes the file to a temporary name and renames it, then records the artifact. After a restart, an unfinished intent is checked against the file:

| What the file shows | Result |
|---|---|
| The intended digest | Completed. The artifact is recorded and reused without rerunning the executor. |
| No file, or the previously published version | Absent. The write did not happen. |
| Anything else | Ambiguous. The order blocks with both digests. |

**Why:** this is the spec's recovery example. One valid artifact and one report, or a decision for a person.

## The service checks the artifacts itself

Tool criteria (`file_exists`, `sha256`, `text_contains`, `text_absent`) read the file bytes inside the project root, and each result records the digest it read. Executor text never satisfies a tool criterion. The review lists the versions it read from disk, which can differ from the publication record if an agent changed the workspace directly. A successful report delivers the versions that passed. A human criterion stays pending until a person runs `approve` or `return`. That judgment is bound to the artifact versions the person was shown.

When a tool criterion fails and attempts remain, the service reviewer returns the work automatically. The return counts as a correction, and the next claim counts as rework. Returned work goes back through `queued`, so the claim check runs again before the rework starts. **Why:** first-delivery completeness, corrections and rework are comparable across orders only if they are measured, not reported.

## Closure, usage and observations

Closure and its delivery report are written in one transaction. The report table's primary key allows one report per order. Usage is counted once per call ID. If any call has no count, the total is `null`, and the known part and its breakdown stay visible. Later evidence is stored as observations linked to the order: a missed defect on a passed criterion, a false rejection on a failed one, or an impact measurement after closure. The report itself never changes.

## Defaults pending a decision

The spec's CLI table has no command for revoking a grant or recording observations. For now, both are service methods only. `waiting_for_retry` resumes on a person's `retry`. The deterministic test executor is chosen with `VIGIVELA_TEST_EXECUTOR`. A crash fault point exists only alongside it.

## See also

- [[decisions/sqlite-record]]
- [[decisions/runtime-and-service]]
- [[delivery/order-lifecycle]]
- [[contracts/order-and-report]]
- [[lessons/phase-2]]
