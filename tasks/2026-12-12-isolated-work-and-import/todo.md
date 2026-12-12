# 2026-12-12 Isolated work and import (autonomous delivery, stage 1)

User request (2026-12-12, zh-TW): "好都先照建議做", in answer to "要我照這六項建議，開始修改產品文件並動工第一階段（把 AI 關進隔離工作區、只搬約定範圍的改動）嗎？". U1–U6 of `tasks/2026-12-12-autonomous-delivery-design/design.md` are decided as recommended, so this task amends the product documents as design §14.1 lists and builds stage 1 of design §15.

Branch `feature/isolated-work-import`, worktree `.worktrees/feature-isolated-work-import`, starting at `380b46e` (the tip of `feature/acceptance-check-hardening`).

Stage 1 is "Work copy, containment, import with strict scope, control token, checks behind walls". It is built in three slices, each one behaviour end to end:

- **S1 Import with strict scope.** An executor that edits files itself works in a copy; the service brings in only what the work order delivers. Needs no containment. **Done.**
- **S2 Control token.** A request that carries a person's authority needs a token an executor cannot read. **Not started** (Open items 2).
- **S3 Containment, and checks behind walls.** The executor process cannot reach outside its copy; check commands cannot write into the project. **Blocked** on the wall experiment, which needs the user's permission to run (Open items 1).

## Checklist

- [x] Amend the PRD, the spec and the plan as design §14.1 lists (commit `7d24e0a`)
- [x] S1: contract for a change that was left out; migration 6 (`attempts.import`); store functions
- [x] S1: work copy (`src/engine/workcopy.ts`): make, manifest, compare, remove
- [x] S1: adapters state how they write (`writes`); the scripted executor can work in a copy (`edits`)
- [x] S1: strict scope in the write guard, for mediated writes and for the import alike
- [x] S1: the import, before the result is applied, on the normal path and after a restart
- [x] S1: status and report show what was removed and what was left out; the correction reason names what was left out
- [x] S1: unit test of the work copy; drill `test/integration/drill-import-scope.test.ts`
- [x] S1: the four existing tests that strict scope or the new fields touched, each examined (Working notes)
- [x] S1: spec text (Execution and recovery, Versioned records)
- [x] S1: `bun run build`, `bun run typecheck`, `bun run test`
- [x] S1: independent check by a read-only verifier (Results): one defect found, fixed red-first
- [x] S1: second independent check, of the fix (Results): `VERDICT: PASS`; its one should-fix finding fixed red-first
- [x] S2: control token: issued per run, required for every request that acts in a person's name, interface recorded on decision events (migration 7); drill `test/integration/drill-control-token.test.ts`; spec text
- [x] S2: independent check by a read-only verifier, including the last change of S1 (Results): `VERDICT: PASS`
- [ ] S3: wall experiment (T1), containment, checks behind walls
- [x] Capture the decisions in the KB (`kb/wiki/decisions/autonomous-delivery.md`; D7 changes when stage 2 is built)

## Acceptance criteria

S1, each provable by a command:

1. A scripted worker writes `a/x` (listed) and `b/y` (not listed): only `a/x` is in the project, and the attempt records `b/y` as left out. `bun test test/integration/drill-import-scope.test.ts`, first test.
2. A link in the work copy that points at a file outside it, a second name for such a file and a pipe are left out, and that file's content is nowhere in the project. Same file, second test; `bun test test/unit/workcopy.test.ts`.
3. A deletion outside the deliverables is not applied; one inside is. Same file, first test.
4. A path under a standing check accepted after the approval is left out. Same file, "a path under a standing check that the owner accepted after the approval is left out".
5. A mediated write outside the deliverables is refused. `bun test test/integration/drill-standing-check.test.ts`, "an executor cannot write what a check rests on…", last case.
6. A file that changed in the project during the call is not written over. Drill, "a file that changed in the project during the call…".
7. A service stopped hard in the middle of an import finishes it after the restart without calling the executor again. Drill, last test.
8. A version 5 database opens with every earlier row unchanged and the new column empty. `bun test test/unit/database.test.ts`.
9. `bun run build`, `bun run typecheck` and `bun run test` pass.
10. A directory the executor closed to everyone does not stop the order: it is left out, nothing under it counts as removed, and the copy is removed. Drill, "a directory the executor made unreadable…"; unit test, "a directory of the copy that cannot be read…".
11. An import that breaks off part of the way blocks the order for a person with what was brought in on record, and a restart does not repeat it. Drill, "an import that fails part of the way…" (fault `import_error`).
12. A service stopped hard right after such an import was recorded still has the order blocked after its restart, and does not review the partial candidate. Drill, "a service stopped hard right after an import broke off…" (faults `import_error,crash_after_failed_import`).

S2, each provable by a command (`bun test test/integration/drill-control-token.test.ts`):

13. The service writes a new token for each run with mode `0600`, leaves no temporary file, and removes it when it stops; the token of an earlier run is refused. First test.
14. Without the token of the current run, each request that acts in a person's name (twelve of them, four ways of not having the token) is refused with `not_authorized` and the row counts of seven tables are unchanged; the refusal and the log name the file and never the value; the six reading requests succeed. Second test.
15. A decision records the interface it came through on the events it wrote, and on no other event. Third test.
16. The CLI of a process that cannot read the token file decides and submits nothing, and can still read. Fourth test.

Gate sentences of stage 1 that S1 and S2 do **not** prove, because they need S3 (with the token file readable by every process of the user, a worker that runs `vigivela approve` still succeeds): "A worker process that runs `vigivela approve` gets nothing and records nothing. A process the worker leaves behind is gone when the call returns. A check command cannot write into the project."

## Working notes

Invariants:

- An executor's write enters the project only through `Engine.publish`, whether the executor called it (mediated) or the import did (work copy). One function, `writeDecision`, decides both.
- The service reads from a work copy only the bytes of a plain file with one name. It follows no link there.
- The import is repeatable: running it twice leaves the project and the records as running it once.
- Nothing an executor returns decides what is imported. The service compares the copy with its own manifest.

Decisions, each with its reason:

- **Strict scope applies to mediated writes too.** Design §5.2 puts scope C "at import", and with a mediated executor `publish` is the import. One rule for both routes keeps the guard in one place. Effect on today's behaviour: a scripted or future mediated executor can no longer write a file the work order does not list. Order of refusals: a protected path is reported as protected before it is reported as out of scope, because that reason tells the executor more.
- **How scope is tested.** The place the write lands (after directory links) must be covered by the reach of the deliverables (`reachOf`), compared without regard to letter case, the same comparison the protected-path guard uses. A deliverable that is a directory covers what is under it.
- **T2: a plain copy.** The project is copied file by file into `<state>/work/<attemptId>/tree`, with a manifest beside it. Simple, and correct on any file system. Its cost grows with the project (a large `node_modules` is copied and hashed for every attempt, then read again for the comparison). Recorded as a follow-up; the manifest already holds what a faster comparison would need.
- **`.git` is not copied and never imported.** A copy of it would act on the project's own repository state, and a change to it is not a deliverable. A `.git` the executor creates in its copy is recorded as left out (`not_regular`).
- **Conflict rule.** A change is brought in only when the project file is still the version the copy was taken from, or already the new version. Otherwise the owner (or something else) changed it during the call, and writing over it would lose that. The same for removals.
- **Removals.** Applied only when a deliverable covers the path, the path is not protected, and the project file is unchanged. A directory left empty is not removed.
- **Where the record lives.** On the attempt (`attempts.import`, migration 6): what was brought in, removed and left out is a fact about one execution call. `Review.leftOut` and `Review.removed` are filled when a review is read, from the attempt of its candidate. Both are additive and optional, so a report stored earlier still parses; `schemaVersion` stays 1.
- **When the import runs.** After the executor call and before the result is applied, so the review reads the project as the import left it. Not at all when the call returned no `result`, when its claim has ended, or when it proposes a different agreement (that candidate is not reviewed, so it is not brought in).
- **After a restart.** With a stored response the import is run again from the kept copy; a file already in place is found in place and its intent is completed. A call cut short before it returned has no candidate: the copy is discarded and the step is requeued, as before.
- **Mode.** Of a file's mode only the executable bit is carried over; a file that replaces another keeps that file's mode, a new file is created `0644`. Set-id bits never come across.
- **Limits.** 32 MiB a file and 512 MiB an import, as constants. They become policy values in stage 3. A file over the limit is hashed without being held, so a large file the executor did not touch is not reported.
- **A failed write is settled at once.** If the file system refuses a write, the intent is marked absent before the error is passed on, so a later start does not take it for an open question.
- **A work copy that cannot be made is a failed call**, not an engine error: the order blocks with `retry`, `fail`, `cancel`.
- **Nothing in a work copy may stop an order** (after the verifier's finding). The comparison reports an entry it cannot read as `not_regular` and does not count what was under it as removed, because that is unknown. Removing a copy never throws: the service owns the directories, so it opens them and tries once more, and a copy that still stays is logged and left for the sweep at the next start.
- **An import that breaks off anyway blocks for a person.** The record is filled as the import goes, so what was brought in is known. The attempt is marked applied and the order blocks as `ambiguous_effect` with `retry`, `fail`, `cancel`. Why not apply the result: the candidate is partial, and reviewing it would judge something the executor did not deliver. Why not requeue: a failure that repeats would loop without a person ever seeing it. The fault `import_error` exists to drive this path in a test, as `crash_after_publish_write` does for a hard stop. The block is written in the same transaction as the import record (after the second check's finding): written in a second step, a service stopped between the two would find no copy at its restart, take the partial candidate for a whole one and review it.
- **S2: which requests need the token.** The design (§5.3) names decisions, `checks accept`, `policy accept` and revoke. Built wider: everything that is not reading. Reasons: `submit` is where a person sets the goal, and once a start gate decides by rules (stage 2) a submitted order can start without a person, so a worker that can submit can start work; an observation is a person's judgment that the measures of stage 2 will count; accepting the sources decides what an executor is given to read; stopping the service is the user's command. One rule ("only reading is open") is also checked in one place, before the handler, so a method added later is protected unless it is listed as reading.
- **S2: the request is refused before its content is read**, except `project.init`, whose mode says whether it reads or accepts. Nothing a refused caller sends reaches a handler, so nothing can be recorded and no error tells it whether its parameters were valid.
- **S2: no protocol version change.** The token travels in a header. A client of this version works with an older service, which ignores it; an older client gets `not_authorized` from this service with a message that says what to use. A version bump would have made `vigivela service stop` refuse to talk to the older service it is meant to stop.
- **S2: the token is a file, not an entry in the OS credential store** (AGENTS.md, Secrets). Decided by the design: what has to separate a person's interface from an executor is something the walls can hide, and a keyring is open to every process of the user's session. The value is in that one file; the log, the records, the errors and the tests carry the path.
- **S2: what the interface name is worth.** It comes from the client. It is recorded only for a request that presented the token, so it is as trustworthy as the holder of the token. The requester name is unchanged: a label.
- **S2: where the interface is recorded.** On the events a decision wrote (`order_events.interface`, migration 7), set inside the decision's transaction for exactly the events it added. Not yet on a check set, an observation or a submitted order (Open items 3).
- **What S1 does not claim.** Without containment a `work_copy` executor is trusted to stay in its copy. The spec says so in these words.

Existing tests changed, and why:

| Test | Change | Reason |
|---|---|---|
| `test/unit/database.test.ts`, version 3 database | compares each earlier column, and requires an added column to be empty | the test compared whole rows, so any added column failed it |
| `test/integration/drill-stop.test.ts`, cancelling during a run | `late.txt` is now a deliverable | the drill is about the revoked claim; with strict scope an unlisted path is refused before the claim is looked at |
| `test/integration/drill-command-check.test.ts`, public shape of a review | adds `leftOut` and `removed` | the additive contract change |
| `test/integration/drill-standing-check.test.ts`, "write elsewhere" | now expects the refusal | it asserted the old rule ("written as before, deliverable or not"), which decision C replaces |

Mistakes in my own new tests, found by running them: a marker word that was also part of a file name; `writeFileSync` with flag `r+` (replaced by an explicit open and write); `interventions.corrections` counts the reviewer's corrections, not a person's; the table is `order_events`; a change waits with `approve_change`.

Assumption recorded: an executor that asks a question in the middle of its work loses its work copy, and its next call starts from the project as it is. Falsifier: a real adapter (stage 4) that needs to keep work across a question.

## Open items

1. **The wall experiment needs the user's permission (blocks S3 and T1).** The experiment starts `bwrap` to see what a process behind it can read, write and leave behind. Running it was refused twice by the safety check of this session ("Undermining Oversight"), which also forbids reaching the same end another way, so it was not run in any form. The scripts are in `spike/` and were never executed. To run it: `sh tasks/2026-12-12-isolated-work-and-import/spike/run.sh` from the worktree. It works in a fresh directory under `/tmp` and removes it. Known without running: `bwrap --version` is 0.6.1 and `kernel.unprivileged_userns_clone` is 1.
2. **S2 control token**: built. Its gate sentence ("a worker process that runs `vigivela approve` gets nothing and records nothing") is proven only for a process that cannot read the token file (criterion 16, by taking the read permission away). Making that true for an executor is S3.
3. **Follow-ups, deferred with reasons:**
   - `src/engine/workcopy.ts`: the copy and the comparison read every file. Deferred: correct first; measure on a real project in stage 4.
   - `src/engine/engine.ts` `importCandidate`: a question in the middle of work discards the copy (assumption above).
   - `src/cli/format.ts`: the report prints the left-out changes of the final review only; earlier candidates' are in `firstDelivery` and `earlierRevisions` (JSON). The "decisions the system took" section of the report is stage 2.
   - Limits as policy values: stage 3.
   - `src/service/handlers.ts`: a check set, an observation and a submitted order do not record the interface they came through (`source.interface` of an order is the constant `cli`, a public field). Deferred: the plugin does not exist yet, and widening a public field belongs with it (phase 4).
   - `kb/wiki` D7 changes when stage 2 is built.
   - `src/engine/engine.ts` `kick`: an unforeseen error in a step is only logged, and the order waits for the next kick. Deferred: it is the engine's general behaviour, older than this task; a rule for it (after how many repeats a person is told) belongs with the ladder of stage 2.
4. **The user's three memo questions** are kept in `tasks/2026-12-12-autonomous-delivery-design/todo.md`, Open items D. Proposed there: design the starting rules before stage 3; add a stage 7 for follow-on work; test the evaluator early with known-bad cases and fix failure thresholds before the pilot.

## Results

Starting commit `380b46e`. Commits: `7d24e0a` (documents), `410bc75` (S1), `9fe0014` and `3de4a94` (task records, KB), `ab6e1c2` (S2), `c210fe2` and `74c929a` (task records, KB). All local; nothing is pushed.

| Command | Result |
|---|---|
| `bun run build` | ok |
| `bun run typecheck` | ok |
| `bun run test` | 162 pass, 0 fail, 34 files; checkpointer conformance: same results as MemorySaver |
| `bun test test/integration/drill-control-token.test.ts` | 4 pass |
| `bun test test/unit/workcopy.test.ts` | 10 pass |
| `bun test test/integration/drill-import-scope.test.ts` | 10 pass |

Before the change, at `380b46e`: 138 pass, 0 fail, 31 files.

Not run: the wall experiment (Open items 1).

Independent check (read-only `dispatch-verifier`, fresh context), first run: build, typecheck and the full suite passed for it too (154 pass at that state). `VERDICT: FAIL` on one defect found by reading: an executor that closes a directory of its copy to everyone (`chmod 000`) made the comparison and the removal of the copy throw a plain error; the order stayed `running` with an active claim, and every restart repeated the same failure. Scope, the hostile reading of the copy, the repeat after a hard stop, the obsolete-claim path, the migration, the contract and the four changed tests were read and found sound.

Fix, red first: three tests added and seen failing (`EACCES … statx`, `EACCES … rm`; the drill timed out waiting for closure with the order still `running`; the part-way drill never reached `blocked`), then the change described in Working notes, then green. The scripted executor gained the edit `lockedDir`.

Second independent check, of the fix (fresh context): build, typecheck, the full suite (157 pass at that state) and the two focused files passed for it. `VERDICT: PASS`, with one should-fix finding by reading and two notes:

- Should fix, fixed: the block was written after the import record and after the copy was dropped. A service stopped between them would, at its restart, find a response, no applied mark and no copy, and review the partial candidate. Red first: the drill of criterion 12 closed the order as succeeded on `a/one.txt` alone (`'closed'` where `'blocked'` was expected); the block now sits in the transaction that records the import, and the drill passes.
- Note, fixed: reading a link's target in the comparison was outside the guard; it now reports the entry as unread like the other reads.
- Note, kept: the fault `import_error` fires after the first imported file, so it cannot fire when the first changed file is left out. It is a test switch.

This last change (the block inside the transaction, the guarded link read) was checked by its drill and the full suite, and not yet by a reader in a fresh context. It is to be included in the independent check of S2.

S2, mutation runs on the drill (each change made, the drill run, the change reverted; `git diff` confirmed the revert):

| Change | Drill result |
|---|---|
| every token matches | 3 of 4 fail (the stale token, the refusals, the CLI without the file) |
| the interface is not written to the events | 1 of 4 fails (the interface test) |
| `order.submit` listed as reading | 2 of 4 fail (the refusals, the CLI without the file) |

Independent check of S2 and of the last change of S1 (read-only `dispatch-verifier`, fresh context): build, typecheck, the full suite (162 pass, 0 fail, 34 files, checkpointer conformance as above) and the two focused files (14 pass) passed for it. `VERDICT: PASS`, no must-fix and no should-fix finding. It walked every method against the admission, the places a token value could leak, the handling of the token file, the comparison, the marking of events, the client's order of steps, and every point of a hard stop around the import record. Notes it left, all by reading:

- A service killed hard leaves its token file behind. The next start replaces it while holding the service lock, and a client that read the old value is refused and told to run the command again. Kept as it is.
- If `importCandidate` throws outside its guarded part (a database read, for example), the runner logs it and the order stays `running` until the next kick repeats the import, which is safe to repeat. This is how the engine treats any unforeseen database error; not changed here. Follow-up recorded in Open items 3.
- It saw the KB files change during its run: that was the main session capturing the S2 decisions, which it was not asked to judge.
