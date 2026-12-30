---
title: Order engine, claims and independent acceptance
summary: Phase 2 design. SQLite state is official and LangGraph only coordinates; claims are checked and fenced; a proposed change opens a new revision; executor processes are recorded and stopped; the service checks the artifacts itself; closure writes one report.
category: decisions
tags: [decisions, engine, recovery, acceptance]
status: developing
sources: [tasks/2026-12-11-m1-phase-2/todo.md, tasks/2026-12-19-usage-record/spec.md, tasks/2026-12-19-usage-record/todo.md]
created: 2026-12-11
updated: 2026-12-30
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

> **Status: Outdated** (2026-12-30) — was: only a person settles such a criterion; now: where the owner's rules allow it the evaluator does ([[decisions/judging-roles]]), and where Vigivela delivers by itself what nobody could settle is delivered as not confirmed ([[decisions/delivering-by-itself]]).

When a tool criterion fails and attempts remain, the service reviewer returns the work automatically. The return counts as a correction, and the next claim counts as rework. Returned work goes back through `queued`, so the claim check runs again before the rework starts. **Why:** first-delivery completeness, corrections and rework are comparable across orders only if they are measured, not reported.

## A proposed change opens a new revision

The adapter returns one of five kinds: a result, a question, a stop condition that is met, unavailable, or an error (four at first; `src/executor/adapter.ts`). During execution, a `result` whose proposal differs from the agreement in force is a proposed change. The service releases the claim, saves the proposal as the next revision's draft and waits for a person, who can approve, return or cancel. Approve grants the new revision on its own authorization, marks the old one superseded and switches the revision in one transition. The engine then starts a new graph thread for it, and the old thread ends at its next routing. Return keeps the revision in force, and its reason reaches the executor. Attempt limits count across revisions. The report's first delivery belongs to the final revision; earlier revisions and their reviews stay in the report. **Why:** the user decided D2.1–D2.6 this way. Only the executor proposes changes for now, because the spec has no command for a person to change an approved order.

> **Status: Outdated** (2026-12-30) — was: only the executor proposes and only a person decides; now: the owner's rules may admit a change, the resolver may propose one, the service may raise a used-up budget by rule ([[decisions/autonomous-delivery]], [[decisions/judging-roles]]), and `vigivela retry --attempts` gives an order more attempts as a new revision ([[decisions/orders-that-stop]]).

## Executor processes are recorded and stopped

Adapters start processes only through the service's `spawn` tool. The service starts each one without a shell, as the leader of its own process group. It records the PID and the kernel's start time on the attempt before returning. When the call is stopped, by cancellation, revocation or service stop, the service stops the whole group: SIGTERM, then SIGKILL after 2 s. However a call ends, it returns only after its whole group is gone, including processes the executor left behind, so no later step starts beside them and a clean stop leaves nothing running. On start, before the socket accepts requests, it stops every recorded process not seen to end. While the group leader runs, it must still have the recorded start time. Once the leader has exited, the remaining members of its group are stopped, because the kernel does not reuse a PID while its group has members. **Why:** a child process outlives a killed service, and the spec requires terminating the child on cancellation. Checking the start time means a reused PID is never signalled. This is option A of D4. It cannot stop writes that the old process makes while the service is down. Options B and C followed: a work copy per claim and a wall ([[decisions/autonomous-delivery]]), so that such writes stay in the copy.

A record that cannot be written must not lose the process. The process becomes the call's child before its start is recorded, and the steps after a try-out are nested so that each is made though the one before it raised; a failed write had left one running and a stop of the service waiting without end (`tasks/2026-12-23-unrecorded-process-ends/todo.md`).

## Closure, usage and observations

Closure and its delivery report are written in one transaction. An order with a branch of its own closes when its result is taken in, not when it is accepted ([[decisions/order-delivery]]). The report table's primary key allows one report per order. Usage is counted once per call ID. If any call has no count, the total is `null`, and the known part and its breakdown stay visible. Later evidence is stored as observations linked to the order: a missed defect on a passed criterion, a false rejection on a failed one, or an impact measurement after closure. The report itself never changes.

### What a usage record says of a call (2026-12-19)

Beside its tokens, a record holds the models that did the work, each with four counts (fresh input, output, read from cache, written to cache), the turns, the duration and how the call ended (`tasks/2026-12-19-usage-record/spec.md`). The report adds them up per model. The choices and their reasons:

- **The models are the ones the program or provider names**, not the one asked for, which stays in `role_calls.model`. A program may use a second model for its own internal calls, and a provider may hand a request to a fallback.
- **The total still comes from the call's own count.** The models can add up to more, because the program lists its internal calls only there. In six small runs of the real program the two were equal (2026-12-19), so the total stays as it is; a longer run that uses a second model shows the difference in its report.
- **They are observations.** No limit, ceiling or gate reads them, and no role is given them. A value that cannot be read is null and never costs the order its answer.
- **How a call ended is one of a closed list**, read by the service from the program's own field. The program's text is not stored.
- **A call that was made always leaves a record.** One stopped at its time limit or by the service, or that gave no result, used to leave none, so the total was a sum that left a paid call out. It now leaves one entry of unknown size, returned with the call and never reported on the way: the engine records what a call returns only after checking that the service is not stopping, so a call that the service's own stop ends is counted once, by the next start.
- **The database does not check the new columns.** Records are written with `INSERT OR IGNORE`, so that a repeated call ID counts once, and SQLite then drops a row that fails a `CHECK` without a word. The service checks the values when it writes and when it reads.

> **Status: Outdated** (2026-12-12) — was: a missed defect always names a passed criterion; now it may name none, and a person's acceptance is refused when a reviewed file changed. See [[decisions/acceptance-hardening]].

## Decided defaults (user, 2026-12-11)

The spec's CLI table has no command for revoking a grant or recording observations, so both stayed service methods (D5); `vigivela fault` now records a fault found later. `waiting_for_retry` and `waiting_for_executor` resume on a person's `retry` (D7), and by themselves where the rules let the service retry or a subscription's limit has ended. The deterministic test executor is chosen with `VIGIVELA_TEST_EXECUTOR`. Its test switches (`VIGIVELA_TEST_FAULT`: a crash point and a second racing worker) work only alongside it (D3). Returned work goes `review → queued → running`, so every attempt passes the claim check (D6; the specification says so by now).

## See also

- [[decisions/delivering-by-itself]]
- [[decisions/order-delivery]]
- [[decisions/sqlite-record]]
- [[decisions/runtime-and-service]]
- [[delivery/order-lifecycle]]
- [[contracts/order-and-report]]
- [[lessons/phase-2]]
