# 2026-12-12 Isolated work and import (autonomous delivery, stage 1)

User request (2026-12-12, zh-TW): "好都先照建議做", in answer to "要我照這六項建議，開始修改產品文件並動工第一階段（把 AI 關進隔離工作區、只搬約定範圍的改動）嗎？". U1–U6 of `tasks/2026-12-12-autonomous-delivery-design/design.md` are decided as recommended, so this task amends the product documents as design §14.1 lists and builds stage 1 of design §15.

Branch `feature/isolated-work-import`, worktree `.worktrees/feature-isolated-work-import`, starting at `380b46e` (the tip of `feature/acceptance-check-hardening`).

Stage 1 is "Work copy, containment, import with strict scope, control token, checks behind walls". It is built in three slices, each one behaviour end to end:

- **S1 Import with strict scope.** An executor that edits files itself works in a copy; the service brings in only what the work order delivers. Needs no containment. **Done.**
- **S2 Control token.** A request that carries a person's authority needs a token an executor cannot read. **Done.**
- **S3 Walls.** A process the service starts for an executor or for a check runs behind a wall: it reaches its work copy (or the project, read-only) and nothing else of the user, has no network, and leaves nothing running. **Done** on Linux with bubblewrap; what it does not cover is in Open items 1.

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
- [x] S3: wall experiment (T1), run with the user's permission ("👍先實驗"): `spike/run.sh`, `spike/run2.sh`, answers in `spike/results.md`; mechanism chosen: bubblewrap
- [x] S3: the wall (`src/engine/wall.ts`): command line, program lookup, hidden directories, environment, detection by a trial run, `off` and `unavailable`
- [x] S3: executor processes and check commands start behind it (`src/engine/engine.ts`); a work copy leaves out the service's directories and itself
- [x] S3: `health.containment`, the `wall:` line of `vigivela service status`, the service log
- [x] S3: unit test `test/unit/wall.test.ts`; drill `test/integration/drill-walls.test.ts`, each walled case with a twin without the wall
- [x] S3: the 15 existing tests the wall touched, each examined (Working notes)
- [x] S3: mutation runs on the drill and the unit test (Results)
- [x] S3: spec text (Walls; control token; how a check runs), a line in the plan and in the design
- [x] S3: `bun run build`, `bun run typecheck`, `bun run test`
- [x] S3: independent check by a read-only verifier (Results): `VERDICT: PASS`; its two should-fix findings and one note fixed red-first
- [x] S3: second independent check, of those fixes (Results): `VERDICT: PASS`, no finding to fix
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

S3, each provable by a command (`bun test test/integration/drill-walls.test.ts` unless another file is named):

17. A worker process that runs `vigivela approve` on another order, with the state and runtime directories named to it, gets an error and exit status other than 0; that order's version, pending decision, authorizations and events are unchanged, and the service received no request. First test. Without the wall the same process approves the order (second test).
18. A process the worker leaves behind after `setsid` is not on the host when the order has closed. First and third test. Without the wall it keeps running (second test).
19. A check command cannot write into the project: the write is refused with "Read-only file system", the submitted file is unchanged, the check still passes on what it read, and it can write scratch files to `/tmp`, which are not on the host afterwards. "behind the wall a check command…". Without the wall the same command changes the file and the criterion is left unverified (its twin).
20. Behind the wall a process sees an empty home directory, no state directory (so no control token and no database), no runtime directory (no socket), no file beside the project, and fewer than 20 processes; a variable of the service's environment is not set; a listener on the host's loopback is not reached. First test; for the token, the check test.
21. An executor process that works in a copy changes only the copy, and of that only what the order delivers enters the project; a process of an executor that writes through the service cannot change the project. First and third test.
22. A check stopped at its time limit leaves nothing running, including a process that left its group. "a check stopped at its time limit…".
23. When the service is killed, the processes behind its walls end without anybody stopping them, and the step runs again after the restart. "when the service is killed…".
24. Where no wall can be built (no `bwrap` on the `PATH`) the service says so in `health` and `service status`, an executor call that needs a process fails with the reason, a check command is not run and its criterion is unverified with the reason, and no file either would have written exists. "where no wall can be built…". A `bwrap` that fails its trial run counts as none: `bun test test/unit/wall.test.ts`, last test.
25. `VIGIVELA_WALL=off` is reported as turned off by the owner, and any other unknown value keeps the service from starting and leaves no token. Last test.
26. The directories of the service are hidden even inside the project or a listed path, a work copy does not contain them or itself, a program found on the `PATH` outside what is shown is shown as that one file, and a program given as a path that is not in the candidate cannot start. `bun test test/unit/wall.test.ts`.
27. A program named by a path that leaves what the wall shows (an absolute path elsewhere, `..`) is refused and nothing is shown for it; a program that really lies in a directory of the service is refused however it is reached (a path in a project that contains the state directory, a link in the project, a bare name on the `PATH`, a link from one work copy into another); a listed path that lies in such a directory is not shown. `bun test test/unit/wall.test.ts`, "a program named by a path…" and the last test.
28. The only service on the host for the sandbox's state directory is the one the test started: the service that the worker's CLI starts for itself behind the wall ends with the wall. `drill-walls`, first test (and its twin, where the CLI finds the running service).

All seven gate sentences of stage 1 in `docs/vigivela-implementation-plan.md` are now proven: the first four by criteria 1 to 4, the last three by criteria 17, 18 and 19.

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
- **T1: the wall is bubblewrap.** The experiment (`spike/results.md`) showed that it needs no root and no daemon, hides the state directory, the runtime directory and the home directory, cuts the network, ends every process when the command returns, when the wall is killed and when its parent is killed, and costs about 7 ms a start. The other candidates were not tried: a systemd scope needs a user session bus, a container needs a daemon or a second tool, a second OS user needs root. Where bubblewrap cannot be used there is no second mechanism yet.
- **S3: fail closed.** Without a wall the service starts no executor process and no check command, and says why. Reason: the control token and strict scope only mean something if the process cannot read the state directory, and a silent fallback would let an order close on a guarantee that was not there. The owner can turn the wall off (`VIGIVELA_WALL=off`), which is stated in `health`, `service status` and the log. Falsifier of "off is rare": a first deployment on a system without unprivileged user namespaces.
- **S3: decided once at start, by a trial run.** A `bwrap` that exists can still be forbidden (a system that restricts unprivileged user namespaces), so the service runs `true` behind a wall and trusts only that.
- **S3: what is shown.** The system directories, read-only, because a command needs its interpreter and libraries; the owner's listed paths (`VIGIVELA_WALL_READ`), because tools are often installed under the home directory; the command's own program file when it lies elsewhere, as one file and nothing beside it. `/etc` is shown as a whole: readable by the user anyway, and needed for name lookup and certificates. Follow-up: a narrower `/etc`.
- **S3: the project is read-only for everything but a work-copy executor.** A check that could change the project could change what it judges (the service already refused to trust such a run; now the write itself is refused). A process of a mediated executor writes through the service or not at all.
- **S3: the state and runtime directories are always hidden**, also when they lie inside the project or a listed path, and a work copy leaves them out. Reason: `VIGIVELA_STATE_DIR` can point anywhere, and the token must not depend on where the owner put it. Where they lie is judged by their real location, so a listed path that reaches them through a link hides them too (found on re-reading my own change before the independent check; unit test added). A work copy also leaves itself out, found when a unit test made a copy inside the project it copied (`ENAMETOOLONG`).
- **S3: no network at all.** The experiment showed that sharing the host's network reaches every local listener, which is too wide. A real agent needs its model API, so stage 4 has to add a path to named hosts (Open items 1).
- **S3: the environment** behind the wall is the check environment (`PATH`, `HOME`, `USER`, `LOGNAME`, `TMPDIR`, `TZ`, locale). Executor processes used to inherit the service's whole environment; a key in it would have been readable.
- **S3: no new session for the wall** (`--new-session` is not used). The service already starts each process as the leader of its own session with no terminal, and a signal to the group must reach the processes behind the wall.
- **S3: the record names the command's program**, not `bwrap`, so records read the same with and without the wall. The recorded process id is the wall's: stopping it stops everything behind it.
- **S3: a program named by a path gets nothing shown for it** (after the verifier's finding). The first version showed the program's file whenever it lay outside what was shown. An executor chooses its own command line, so it could have named any executable file of the user's, in the home directory or in another attempt's copy, and read it. Now only a bare name found on the service's `PATH`, which is the owner's, gets its file shown; a path must already lie in what the wall shows. Cost: a registered check that names a tool by a path under the home directory needs that path in `VIGIVELA_WALL_READ`, or the bare name.
- **S3: the wall is decided before the control token is issued** (the verifier's note), so a service that refuses to start on an unknown `VIGIVELA_WALL` never writes one.
- **S3: a program that is not there cannot start**, also behind the wall: the service looks the program up itself before it builds the wall (a bare name on the `PATH`, a path in the candidate), so "could not be started" stays apart from "ran and failed".
- **S3: when a test machine has no bubblewrap.** No silent skip and no fallback: the service reports `unavailable`, every drill that starts a process fails with that reason, and the first test of `drill-walls` fails with "the wall drills need bubblewrap on this machine". Command to make them run: install bubblewrap (`apt install bubblewrap`) and allow unprivileged user namespaces.

Existing tests changed, and why:

| Test | Change | Reason |
|---|---|---|
| `test/unit/database.test.ts`, version 3 database | compares each earlier column, and requires an added column to be empty | the test compared whole rows, so any added column failed it |
| `test/integration/drill-stop.test.ts`, cancelling during a run | `late.txt` is now a deliverable | the drill is about the revoked claim; with strict scope an unlisted path is refused before the claim is looked at |
| `test/integration/drill-command-check.test.ts`, public shape of a review | adds `leftOut` and `removed` | the additive contract change |
| `test/integration/drill-standing-check.test.ts`, "write elsewhere" | now expects the refusal | it asserted the old rule ("written as before, deliverable or not"), which decision C replaces |

Existing tests the wall touched (S3). With the wall wired in, 15 tests failed in three files; each was read.

| Tests | Change | Reason |
|---|---|---|
| `test/integration/drill-command-check.test.ts`, 11 tests | the file runs with `VIGIVELA_WALL=off` | their witness of whether and how often a command ran is a file the command writes into the project (`.runs`, `ran-unaccepted`, a PID file), chosen because it does not depend on what the service records; behind the wall a check cannot write there. What the service decides to run is the same code in both modes. The case "a command that changes the files under review settles nothing" exists only without the wall and stays as its test |
| `test/integration/drill-standing-check.test.ts`, 2 tests | the file runs with `VIGIVELA_WALL=off` | the same witness (`touch chained`) |
| `test/integration/drill-executor-process.test.ts`, 2 tests | the file runs with `VIGIVELA_WALL=off` | its subject is a process that runs unconfined: it outlives the service and writes into the project late. Behind the wall it ends with the service (criterion 23) and cannot write there (criterion 21) |

The other 31 files run with the wall in force. What these three files no longer show behind the wall is shown by `drill-walls`: a check runs, reads the candidate, is stopped at its limit, and leaves nothing behind.

Mistakes in my own new tests, found by running them: a marker word that was also part of a file name; `writeFileSync` with flag `r+` (replaced by an explicit open and write); `interventions.corrections` counts the reviewer's corrections, not a person's; the table is `order_events`; a change waits with `approve_change`.

Assumption recorded: an executor that asks a question in the middle of its work loses its work copy, and its next call starts from the project as it is. Falsifier: a real adapter (stage 4) that needs to keep work across a question.

## Open items

1. **What the wall does not cover.** Recorded so that nobody reads more into "walls" than is there:
   - *Network for a real executor.* Behind the wall there is none. A coding agent has to reach its model API, so before stage 4 a path to named hosts is needed (a forwarder outside the wall, reached through a socket shown inside). Not designed yet.
   - *Other systems.* macOS, and Linux systems that forbid unprivileged user namespaces (the default of some newer distributions), have no wall: the service reports `unavailable` and starts no process. Only this machine was tried (bubblewrap 0.6.1, Ubuntu 22.04, kernel 5.15).
   - *A second OS user* (design §5.1, the barrier of another kind) was not tried: it needs root.
   - *Limits.* No cap on memory, processor time or disk; `/tmp` behind the wall is held in memory.
   - *The adapter itself* is part of the service. The scripted executor's own edits are made by the service; only the processes it starts are behind the wall. A real adapter must start its agent as such a process.
   - *`/etc` is readable* as a whole.
2. **S2 control token**: built. Its gate sentence is now proven for a real executor process as well (criterion 17): behind the wall the token file and the socket do not exist.
3. **Follow-ups, deferred with reasons:**
   - `src/engine/workcopy.ts`: the copy and the comparison read every file. Deferred: correct first; measure on a real project in stage 4.
   - `src/engine/engine.ts` `importCandidate`: a question in the middle of work discards the copy (assumption above).
   - `src/cli/format.ts`: the report prints the left-out changes of the final review only; earlier candidates' are in `firstDelivery` and `earlierRevisions` (JSON). The "decisions the system took" section of the report is stage 2.
   - Limits as policy values: stage 3.
   - `src/service/handlers.ts`: a check set, an observation and a submitted order do not record the interface they came through (`source.interface` of an order is the constant `cli`, a public field). Deferred: the plugin does not exist yet, and widening a public field belongs with it (phase 4).
   - `kb/wiki` D7 changes when stage 2 is built.
   - `src/engine/engine.ts` `kick`: an unforeseen error in a step is only logged, and the order waits for the next kick. Deferred: it is the engine's general behaviour, older than this task; a rule for it (after how many repeats a person is told) belongs with the ladder of stage 2.
   - `src/engine/wall.ts`: tools installed under the home directory (`bun`, Homebrew) are not visible behind the wall unless the owner lists them in `VIGIVELA_WALL_READ`; `vigivela init` could propose the list. Deferred: no real executor yet.
   - `src/engine/wall.ts`: a check that needs to write beside the code it tests (build output, caches in the project) is refused. Deferred until a real project shows the need; the likely answer is a scratch copy for checks.
4. **The user's four memo questions** are kept in `tasks/2026-12-12-autonomous-delivery-design/todo.md`, Open items D. Proposed there: design the starting rules before stage 3; add a stage 7 for follow-on work; test the evaluator early with known-bad cases and fix failure thresholds before the pilot; and, on whether the wall is needed at all, tie `auto` gates to a wall being in force and try a real agent behind the wall and in its own sandbox before stage 2.

## Results

Starting commit `380b46e`. Commits: `7d24e0a` (documents), `410bc75` (S1), `9fe0014` and `3de4a94` (task records, KB), `ab6e1c2` (S2), `c210fe2`, `74c929a` and `1c96a58` (task records, KB); S3 follows them (see `git log`). All local; nothing is pushed.

| Command | Result |
|---|---|
| `bun run build` | ok |
| `bun run typecheck` | ok |
| `bun run test` | 178 pass, 0 fail, 36 files; checkpointer conformance: same results as MemorySaver |
| `bun test test/integration/drill-walls.test.ts` | 9 pass |
| `bun test test/unit/wall.test.ts` | 7 pass |
| `bun test test/integration/drill-control-token.test.ts` | 4 pass |
| `bun test test/unit/workcopy.test.ts` | 10 pass |
| `bun test test/integration/drill-import-scope.test.ts` | 10 pass |
| `sh tasks/2026-12-12-isolated-work-and-import/spike/run.sh`, `spike/run2.sh` | exit 0 each; output in `spike/results.md` |

Before the change, at `380b46e`: 138 pass, 0 fail, 31 files.

Not run: nothing. Not tried, because this machine cannot: the wall on macOS, on a system that forbids unprivileged user namespaces, and a second OS user (Open items 1).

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

S3. With the wall wired in and before any test was changed: 147 pass, 15 fail (the table in Working notes). Before the independent check: 177 pass. After its findings were fixed: the numbers above.

S3, mutation runs on `drill-walls` and `test/unit/wall.test.ts` (each change made, the program rebuilt, both files run, the change reverted; the reverted files compared equal to their copies):

| Change | Result |
|---|---|
| the network is not cut | 2 fail (the unit test of the command line; the executor drill: the listener was reached) |
| processes are not in a table of their own | 5 fail (leftover processes survive in four drills; the unit test) |
| a check may write the project | 1 fails (the check drill) |
| the service's environment passes through | 1 fails (the executor drill: the variable was set) |
| the real home directory is shown | 2 fail (the unit test; the executor drill). The check drill did not fail: its home was empty anyway. A file was then put there, and its twin asserts it is seen without the wall |
| no wall, start anyway | 2 fail (the unit test; "where no wall can be built") |
| an executor process may write the project | 1 fails ("finds the project read-only") |
| the record names the wall's program | 1 fails (the executor drill) |
| hidden directories are not masked | 1 fails (the unit test; the drills keep the state directory outside the project, so only the unit test can tell) |
| (after the fixes) a program path outside what is shown is bound again | 1 fails (the unit test "a program named by a path…") |
| (after the fixes) a program in the service's directories is not refused | 1 fails (the same unit test) |
| (after the fixes) processes are not in a table of their own, again | the executor drill fails, and its cleanup leaves no service behind |

Independent check of S3 (read-only `dispatch-verifier`, fresh context): build, typecheck, the full suite (177 pass, 0 fail, 36 files, checkpointer conformance as above) and the two focused files (15 pass) passed for it; no marked process was left. `VERDICT: PASS`, no must-fix finding. It found no route around the wall in mode `bwrap`, no start in mode `unavailable`, and judged the reason for running three older files without the wall sound. It did not repeat the mutation runs. Its report was late by about an hour: it waited for its test run with `pgrep -f "bun run test"`, which matched the shell running the wait, so the wait never ended; the main session stopped that loop and it then reported.

- Should fix, fixed red first: a program named by a path outside the project was shown as a single file, also from the home directory or the state directory (see Working notes). Three cases of a new unit test failed with "Missing expected exception" before the change.
- Should fix, fixed: no test pinned that a link in the project to a program outside leads to nothing being shown. The new unit test asserts that no mount names the link's target, and that a link into the service's directories is refused.
- Note, fixed red first: a path listed in `VIGIVELA_WALL_READ` that lies inside the state directory was shown. It is now left out with a log line.
- Note, fixed: an unknown `VIGIVELA_WALL` was noticed after the token had been written (and removed again). The wall is now decided first.
- Should fix (its answer to a question of the main session), fixed: the drill said that the service a worker's CLI starts behind the wall is gone, and asserted only the marked process. It now asserts that the only service for the state directory is the test's own (criterion 28).

Found by the main session while the verifier ran: one `vigivela service run` with a sandbox's state directory had been running for 80 minutes with no parent. It came from the mutation run "processes are not in a table of their own": with that wall broken on purpose, the service that the worker's CLI started for itself survived the wall, and the drill's cleanup knew only the marked `sleep`. Stopped by its process id. The drill's cleanup now also stops such a service, and the mutation was run again to see that nothing is left.

Second independent check, of those fixes (read-only `dispatch-verifier`, fresh context, told to run every command in the foreground): build, typecheck, the full suite (178 pass, 0 fail, 36 files, checkpointer conformance as above) and the two focused files (16 pass) passed for it; no service and no marked process was left. `VERDICT: PASS`, no must-fix and no should-fix finding. It tried `..`, absolute paths, links at any part of a path, a project that contains the state directory, relative `PATH` entries, a link to another copy and a link to the attempt's directory beside its `tree`: each came out as the spec says. It did not repeat the mutation runs. Notes, kept as they are:

- Between checking a program file and starting it, a link could be changed. Nothing leaks: behind the wall only the attempt's own copy is mounted, so such a link leads nowhere there.
- For a bare name on the `PATH` that is a link, the file the link leads to is shown. The `PATH` is the owner's; a target in a directory of the service is refused first.
- The exception for the attempt's own copy would also hold for a project that itself lies inside the state directory. The files shown are then the project's own.

