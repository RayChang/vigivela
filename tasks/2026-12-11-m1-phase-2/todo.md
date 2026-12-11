# 2026-12-11 M1 phase 2: background engine and the generic order flow

Plan: `docs/vigivela-implementation-plan.md` §2. Contract: `docs/vigivela-implementation-spec.md` (One order through the engine, Execution and recovery, Acceptance and observation, Versioned records, Project setup and CLI). Both are committed on `docs/product-definition` at `0144e9e`; read them with `git show docs/product-definition:<file>`.
Branch `feature/m1-phase2-engine`, based on `feature/m1-phase1-cli-core` at `11d3251`.

## User direction (2026-12-11)

1. First a minimal compatibility test: the packaged executable pauses an order, the service restarts, and the order resumes from SQLite. If it fails, report the failing step and the smallest fix before going on.
2. Then the generic order flow.
3. Independent acceptance uses simple local artifacts and must show 2/3 on first delivery and 3/3 after correction. No CSV comparator in this phase.

## Acceptance criteria

- [x] Compatibility: `test/integration/checkpoint-resume.test.ts`. The compiled `dist/vigivela` pauses an order at an intake question. After SIGKILL and restart, a reply resumes the same LangGraph thread from the SQLite checkpoint: the first new checkpoint descends from the last pre-restart one, exactly one `input` checkpoint exists, and the executor is not asked the first question again.
- [x] `BunSqliteSaver` gives the same results as LangGraph's `MemorySaver` on LangGraph's checkpointer conformance suite (`bun run test:conformance`).
- [x] Generic flow, end to end through CLI and service: intake → question → reply → proposal → approve → claim and execute → independent review → rework → close with one report (`drill-clarify-authorize`, `drill-rework`).
- [x] Drill "first delivery and rework": three tool-checked criteria; the first artifact meets two, the corrected one meets three; the report shows first delivery 2/3, final 3/3, one correction and one rework, each result bound to the digest of the tested file; later observations record a missed defect and a false rejection without changing the report (`drill-rework.test.ts`).
- [x] Decisions are version-checked: a decision on an older `--at` exits 6 with the latest state; a repeated request ID returns the recorded response (`drill-concurrent.test.ts`, `drill-clarify-authorize.test.ts`).
- [x] Execution starts only with a valid grant for the current revision (`drill-clarify-authorize.test.ts`, `test/unit/claims.test.ts`).
- [x] All seven plan §2 drills are integration tests in `bun run test` (table below).
- [x] `bun run build`, `bun run typecheck` and `bun run test` pass.

| Plan §2 drill | Test |
|---|---|
| Clarify and authorize | `test/integration/drill-clarify-authorize.test.ts` (+ `checkpoint-resume.test.ts`) |
| Concurrent decisions | `test/integration/drill-concurrent.test.ts` (two replies; two workers on one step through the service), `test/unit/claims.test.ts` (claim race on two connections, fencing) |
| First delivery and rework | `test/integration/drill-rework.test.ts` |
| Count interventions and usage | `test/integration/drill-usage.test.ts`, `test/unit/usage.test.ts` |
| Recover an external effect | `test/integration/drill-recovery.test.ts` |
| Stop safely | `test/integration/drill-stop.test.ts`, `test/integration/drill-executor-process.test.ts` (executor process stopped on cancellation and after a crash) |
| Observe impact when requested | `test/integration/drill-impact.test.ts` |

Beyond the drills: new revisions on a material change (spec, Versioned records) in `test/integration/drill-revision.test.ts`.

## Checklist

- [x] 1 Contracts: WorkOrder, criteria and tool checks, decisions, reviews, usage, report, report view (`src/core/contracts.ts`); executor boundary and response validation, including project-relative paths and digests (`src/executor/adapter.ts`, `src/core/workspace.ts`)
- [x] 2 Migration 2: engine tables and LangGraph checkpoint tables
- [x] 3 `BunSqliteSaver` + conformance comparison script
- [x] 4 Scripted test executor (`src/executor/scripted.ts`)
- [x] 5 Engine: graph per order revision, scheduler, intake, execute, review and wait nodes (`src/engine/engine.ts`); single transition path (`src/engine/transitions.ts`)
- [x] 6 `reply` decision (RPC + CLI), version check, request-ID replay
- [x] 7 Compatibility test (red when the engine restarts threads instead of resuming)
- [x] 8 Approve: authorization record, approved revision, queued
- [x] 9 Execute: claim in one transaction (`src/engine/claims.ts`), executor call, mediated publish with operation intent and atomic write, artifacts
- [x] 10 Review: independent tool checks on the file bytes (`src/engine/checks.ts`), first and later reviews, automatic return on a failed tool criterion while attempts remain, human criteria → judge decision
- [x] 11 Close: report written in the same transaction as closure, one per order (`src/engine/report.ts`); `report` command
- [x] 12 Decisions: approve, return, cancel, retry, fail (CLI + RPC), revoke (RPC only) (`src/service/decisions.ts`); observations (RPC only)
- [x] 13 Drill: first delivery 2/3 → 3/3
- [x] 14 Drills: concurrent decisions, usage, recovery, stop safely, impact observation
- [x] 15 Verify: full suite, mutations, independent `dispatch-verifier` (see Results)
- [x] 16 Decisions D1–D7: the user accepted every recommended default (2026-12-11)
- [x] 17 W1 test: a successful report delivers the final review's versions (`drill-rework.test.ts`)
- [x] 18 W2 test: a question during execution pauses and resumes the order (`drill-clarify-authorize.test.ts`)
- [x] 19 W3 drill: two workers race for one step through the service (`drill-concurrent.test.ts`)
- [x] 20 W4 new revisions on a material change (`drill-revision.test.ts`)
- [x] 21 W5 executor processes stopped on cancellation and on restart (D4 option A)

## Working notes

Invariants:

- Official state lives in the order tables and changes only through `transition()` (one function, one transaction: compare state version, check the source state, write, advance the version, log the event). The LangGraph graph only coordinates; every node reloads official state, because a node may run again on resume.
- One graph thread per order revision (`<orderId>:r<revision>`). The graph pauses in `interrupt()` with the state version it paused at; the scheduler resumes it when the order's version has moved on.
- An executor response is recorded before it is applied, and marked applied in the same transaction as its effect. After a crash, a recorded but unapplied response is applied without calling the executor again.
- Work starts only through `claimStep()`: state version, approved revision, unrevoked grant naming the configured executor, granted and available capabilities, attempt and token limits, no other active claim; one transaction. A failed check that needs a person blocks the order with the reason.
- Only the newest active claim on a running order with a standing grant can write (`checkWriteClaim()`). The check, the intent record and the file write run without yielding, so a cancel or revoke lands either before the check or after the write.
- Executor output is validated at the boundary before use. Review reads the files itself; executor text never satisfies a tool criterion. Each result records the digest of the bytes it read; a human judgment records the artifact versions shown.
- Closure and its report are one transaction; `reports.order_id` is the primary key, so a second report is impossible.

Decisions:

- New dependencies: `@langchain/langgraph` 1.7.8 and `@langchain/core` 1.5.4 (required by the spec for the workflow), `@langchain/langgraph-checkpoint` 1.2.3 (base class and helpers for the checkpointer; already a dependency of langgraph, now direct because we import it), dev `@langchain/langgraph-checkpoint-validation` 1.2.1 (LangGraph's conformance suite for checkpointers). Probed: LangGraph runs inside the `bun build --compile` executable (interrupt and resume).
- `BunSqliteSaver` is a port of `@langchain/langgraph-checkpoint-sqlite` 1.1.1 to `bun:sqlite`; tables come from migration 2, not from the saver. The conformance suite is written for Vitest: under `bun:test` 10 of its 720 tests fail for every saver (`expect.soft`, `expect(fn).rejects`). A shim cannot fix this because Bun binds `expect` in the package to `bun:test`, so `scripts/checkpointer-conformance.ts` runs the suite for both savers and requires identical results.
- Phase 2 has one executor, the scripted test executor, enabled by `VIGIVELA_TEST_EXECUTOR=<script.json>` on the service. Without it, orders stay `received` and the next action names a person configuring an executor (phase 1 test updated to match). Phase 3 adds `vigivela config`.
- Decisions need `--at`. In a terminal the CLI shows the order and asks; elsewhere a missing `--at` is a usage error, because a script must say which version it reviewed.
- A decision is accepted only when the order's pending decision lists its command (`cancel` is accepted in any open state). A refused decision records nothing, so its request ID stays unused.
- Returned work goes `review → queued → running`, not `review → running` directly, so every new attempt passes the one claim check. When a tool criterion fails and attempts remain, the service reviewer (`reviewer:vigivela`) returns it automatically with the failed criteria as the reason; that counts as a correction, and the next claim counts as rework. With no attempts left the order blocks with `limit_reached` and offers `fail` or `cancel`.
- Human criteria: after the tool checks pass, the order waits for `judge_criteria`; `approve` records pass and `return "<reason>"` records fail, both bound to the shown artifact versions.
- An attempt cut short by a restart does not count against the attempt limit. If it had published, its verified artifacts are reused (outcome `recovered`) and the executor is not rerun; otherwise the step is requeued with a new claim (higher fence).
- Interrupted writes are reconciled before any new claim: the intended digest on disk → completed (artifact recorded); no file, or still the previous published version → absent; anything else → ambiguous, which blocks with both digests and offers retry, fail or cancel.
- Publish key: `publish:<attemptId>:<path>:<digest>`, stable across retries of the same write. Files are written to a temporary name and renamed. Paths must be project-relative and stay inside the project root after resolving symlinks.
- Tool checks for phase 2: `file_exists`, `sha256`, `text_contains`, `text_absent`, run by the service on the file bytes inside the project root. No CSV comparator (user direction).
- A review lists the versions it tested, read from disk together with the checks; these can differ from the publication record if the workspace changed after publishing (logged). A successful report delivers the versions that passed the final review; a failed or cancelled one lists the latest published version of each path.
- Fault injection for the recovery drill: `VIGIVELA_TEST_FAULT=crash_after_publish_write` makes the service SIGKILL itself after a write and before recording it. It is honored only together with `VIGIVELA_TEST_EXECUTOR`.
- Spec gaps, defaults until the user decides: the CLI table has no command for revoking a grant or for recording later observations, so `order.revoke` and `order.observe` are service methods only, exercised by the drills over the socket (D5). `waiting_for_retry` resumes on a person's `retry`; there is no automatic backoff yet (D7).

- Two workers racing for one step (D3, W3): `VIGIVELA_TEST_FAULT=race_second_worker`, honored only with the scripted executor like the crash fault, makes a second worker contend for every execute claim on the same displayed state. Both workers take the production path (`startExecution` → `claimStep`); a worker that loses the claim (`stale_state` or `claim_conflict`) logs it and runs nothing. The only test-specific code is starting the second contender. The claim-level race with two database connections stays in `test/unit/claims.test.ts`.
- New revisions (D2, W4): the executor response kinds stay the spec's four. A `result` during execution whose `proposal` differs from the agreement in force (any of `WORK_ORDER_FIELDS`) is a proposed change: the claim is released, the proposal is saved as the r+1 draft, and the order waits in `waiting_for_person` with `approve_change` (`approve`, `return`, `cancel`; `approve` is left out when the draft cannot be dispatched). `approve` grants r+1 on its own authorization, marks r `superseded` and moves `orders.revision` to r+1 in the same transition; the engine then starts thread `<orderId>:r<r+1>` and the r thread ends at its next routing. `return` keeps r: event `change_rejected`, counted as a clarification, whose reason reaches the executor as `returnReason`. A returned draft stays `draft`, because the status set has no `rejected` and adding one needs a migration; a later proposal replaces it. A proposal identical to the agreement does not pause; its candidate is reviewed. Attempt limits count every execute attempt of the order; the scripted executor's step index stays per revision. Public shapes changed additively: `PendingDecision` gains `approve_change`, `OrderStatus` gains `proposedWorkOrder`, `DeliveryReport` gains `earlierRevisions` (superseded revisions with their reviews; `firstDelivery` and `finalReview` belong to the final revision). The spec's field lists do not name these yet: a note for the docs owner, with D5 and D6. Not covered by a test (verifier, recorded): `revoke` while a change is pending blocks the order and leaves the r+1 draft, which a later proposal overwrites; `return` on a revoked grant; a restart while a proposal is recorded but not applied (the generic recorded-response path applies it); token limits across revisions (token usage was already summed per order).
- Executor processes (D4 option A, W5): adapters start processes only through the `spawn` tool. The service starts argv without a shell as the leader of a new process group and records `{pid, pgid, startToken, executable, startedAt}` on the attempt (migration 3: `attempts.process`, `attempts.process_ended_at`) before returning; if that record fails, it stops the process at once. When the call is aborted (cancel, revoke, service stop) it starts stopping the group: SIGTERM, then SIGKILL after 2 s. Whatever the reason a call ends, it returns only after its whole group is gone, including processes the executor left behind after it exited, and only then is the end recorded; so no later step of the order can start beside it, and a clean service stop (which waits for the calls) leaves nothing running. Before the socket accepts requests, the service stops every recorded process not seen to end, in parallel; one it cannot stop stays open and is retried at the next start. Identity: while the group leader runs, its kernel start time (`/proc/<pid>/stat` field 22 on Linux, `ps -o lstart` elsewhere) must match the record. The start time of a running process can always be read on Linux, so a record without one was made after the child had already exited; a process running at that PID is a reuse and is never signalled (a deliberate choice: the second verifier pass asked for the opposite). Once the leader has exited, the kernel does not reuse its PID while its group has members, so remaining non-zombie members (`/proc/*/stat` pgrp, or `ps -A -o pid,pgid,stat`) are the record's. Only the executable is recorded, because arguments can carry request text. One process per call. Limits, for phase 3 (B or C): option A stops a leftover at restart; it cannot stop direct workspace writes the process makes while the service is down. Not tested: the stop-at-once path when recording the process fails (needs a database that fails mid-call); a crash between spawn and the record leaves an unrecorded process (one synchronous database write).

## Open items

This is the single list of what remains. Everything raised in review, in the two CoVe passes and in the effort estimate (2026-12-11) is here; nothing open lives only in the conversation.

### A. Decisions for the user

Each has a recommended default with its basis. Nothing in B starts before its decision is made.

**Decided 2026-12-11: the user accepted every recommended default ("全部照建議").** D1 is left to the PRD rewrite's author; we do not commit it. D5 and D6 mean spec text changes, made only on the docs branch by its owner.

| # | Question | Recommended default and basis |
|---|---|---|
| D1 | The PRD in the docs worktree has an uncommitted rewrite (not ours): the web UI leaves M1 and scenarios A–E are rewritten. The plan matches the rewrite; the committed PRD still has a web UI in M1 and web steps in scenarios B and C. Commit the rewrite? | Yes, by its author. Until then the committed plan and PRD contradict each other. |
| D2.1 | New revisions: who can propose a change of scope or criteria? | The executor during a run only, for now. A person-initiated change needs a CLI command the spec does not have. Billing-source changes need `vigivela config` (phase 3). |
| D2.2 | Does the proposed change become the r+1 draft directly, or does intake run again? | Directly, shown to a person for approval (same path as the first approval). |
| D2.3 | Can a person reject the change and continue on r? | Yes: `approve` accepts r+1, `return "<reason>"` rejects it and continues r, `cancel` stops. |
| D2.4 | With several revisions, what is "first delivery"? | The first review of the final revision; earlier revisions' reviews stay in the report history. |
| D2.5 | Attempt and token limits per revision or across revisions? | Across revisions: the budget protects the person who approved it. |
| D2.6 | Are r's artifacts reused for r+1? | Reviewed again under r+1's criteria; nothing passes on an earlier review. |
| D3 | 3a needs a service switch, honored only with `VIGIVELA_TEST_EXECUTOR`, that lets a second test worker try to claim a step. Acceptable? | Yes, the same pattern as `VIGIVELA_TEST_FAULT`. |
| D4 | 3b: how to stop an executor that survives a restart? A: record its process (group, start time) on the claim and kill it on restart. B: a separate workspace per claim, copied in after checks. C: an OS sandbox. | A now: the spec already requires terminating the child on cancellation, so A is needed in every option. Decide B or C with the real Claude Code adapter (phase 3); its own sandbox only covers shell commands. |
| D5 | Revoking a grant and recording later observations have no CLI command in the spec. Add commands? | Keep them as service methods unless you want them on the CLI; adding them changes the spec. |
| D6 | Spec says returned work goes `review → running`; we go `review → queued → running` so every attempt passes the claim check. Keep it and amend the spec text? | Keep it and amend the spec. |
| D7 | How do `waiting_for_retry` and `waiting_for_executor` resume: automatically or by a person? | By a person (`retry`) for now; automatic retry with backoff later. |

### B. Phase 2 work left (in this order)

| # | Work | Size (estimate from reading the code) | Waits for |
|---|---|---|---|
| W1 | Done. Test: a successful report delivers the versions that passed the final review (M9 now red) | S | — |
| W2 | Done. Test: an executor question during execution pauses the order and resumes it with `execute` (M10, M11 red) | S | — |
| W3 | Done. 3a: the plan's "two executors on one step" drill through the service (`drill-concurrent.test.ts`; M12, M13 red) | S | — |
| W4 | Done. New revisions on a material change (`drill-revision.test.ts`; M0, M14–M25 red) | M | — |
| W5 | Done. 3b, option A: executor processes are recorded and stopped on cancellation and on restart (`drill-executor-process.test.ts`, `test/unit/process.test.ts`; M26–M31 red) | M | — |

Phase 2 is done when W1–W5 pass with `bun run build`, `bun run typecheck` and `bun run test`, and the user has answered D1–D7. Status 2026-12-11: W1–W5 done and committed; D1–D7 answered. On the user's instruction (2026-12-11): this branch was fast-forwarded into `develop`; the PRD rewrite was checked against the plan and the code and committed on `docs/product-definition` (`2ed397a`); the spec now records D5, D6, the W4 fields and the W5 process handling (`261a576`, same branch). Nothing was pushed.

Follow-ups from the W5 reviews (low, not blocking; for phase 3 with the real adapter): a process group that cannot be stopped even by SIGKILL is logged and left recorded, but the step is not held back (`settleChild`, `stopLeftoverProcesses` in `src/engine/engine.ts`); when recording a process fails, the stop is not awaited and not confirmed (`spawnFor`); a leftover group whose leader is gone is tested through `isRunning`/`stopGroup` only, not through a restart drill.

### C. Phase 3 (recorded, not now)

- **Secrets on this server.** The spec keeps API keys in the OS credential store. Bun's `Bun.secrets` needs a running secret service daemon on Linux (GNOME Keyring or KWallet) and its docs call it "not very useful for deployment secrets" (https://bun.com/docs/runtime/secrets). Whether it works headless under a systemd user service is unverified. Decide the store before the API adapter (plan §3.2); the spec text may need a fallback.
- **Billing source.** In `claude -p`, an `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN`) in the environment always wins over the subscription login (https://code.claude.com/docs/en/authentication). The adapter must launch Claude Code without them for scenarios B and D. Proposed spec addition, pending the user.
- **Workspace confinement.** Claude Code's sandbox covers only shell commands, not its edit tools; if it cannot start it runs unsandboxed unless `sandbox.failIfUnavailable` is set; Ubuntu AppArmor can block bubblewrap; its behavior under `-p` is not documented (https://code.claude.com/docs/en/sandboxing). Ties to D4.
- **Usage from Claude Code.** `--output-format json` reports `usage` and `total_cost_usd`; top-level `usage` excludes subagent tokens (`modelUsage` includes them) and the cost fields are client-side estimates (https://code.claude.com/docs/en/agent-sdk/cost-tracking).
- `vigivela config` (executor selection, permissions, budget); phase 2 selects the scripted executor by environment variable.
- A manual shell run of the compiled binary was not done: the permission check denied the command. The same path (compiled binary, separate CLI processes, human `report` output) is covered by `drill-rework.test.ts`. To repeat by hand: start `vigivela service run` with `VIGIVELA_TEST_EXECUTOR`, `VIGIVELA_STATE_DIR` and `VIGIVELA_RUNTIME_DIR` pointing at temporary paths, then `init --accept-discovered`, `submit`, `approve --at`, `report`.

## Results

Starting commit `11d3251` (`feature/m1-phase1-cli-core`). Bun 1.3.11. Committed as `7fb77fa` (code, tests, task file) and `7a922c5` (KB).

| Check | Result |
|---|---|
| `bun run build` | exit 0 (`dist/vigivela` compiled) |
| `bun run typecheck` | exit 0 |
| `bun run test` (before the verifier) | exit 0: 51 pass / 0 fail across 17 files; conformance: BunSqliteSaver 710 pass / 10 fail, identical to MemorySaver |
| Mutation: `getTuple` returns the oldest checkpoint | conformance script exits 1, names the extra failure |
| Mutation: engine starts the thread over after restart | compatibility test fails ("started once, not again": 2 `input` checkpoints) |
| Mutation: review passes every tool check (trusts the executor) | `drill-rework` fails |
| Mutation: publish skips the claim fence | `drill-stop` cancel and revoke tests fail |
| Mutation: recovery accepts a conflicting file | `drill-recovery` conflict test fails |
| Mutation: claim ignores a revoked grant | `claims.test.ts` grant test fails |
| Mutation: usage counts duplicate callbacks | `usage.test.ts` fails |
| Mutation: decisions skip the version check | `drill-concurrent` and `drill-clarify-authorize` fail |
| Mutation: claims after a return are not marked as rework | `drill-usage` fails |
| Phase 1 suite after the engine landed | passes (two expectations updated: next actor `person` without an executor; migration 2 tables) |
| Test bug caught on the way | `drill-concurrent` first reused the losing reply's request ID; a refused decision records nothing, so the answer was `stale_state`, which is correct. The test now reuses the winner's ID and asserts the loser case. |
| Independent `dispatch-verifier` | VERDICT: PASS (build, typecheck, test all exit 0; all seven drills assert the plan's required observations; no spec deviation beyond those recorded here). Three low-severity gaps, handled below. |
| Gap: two executors raced only at unit level | kept; reason under Decisions |
| Gap: no test changes a file between publish and review; review artifacts came from the publication record | red first: new test in `drill-rework.test.ts` (executor publishes, then writes the file directly) failed on the review's artifact list; fixed by listing the versions read from disk and delivering the final review's versions on success |
| `bun run build` / `bun run typecheck` / `bun run test` after the fix | exit 0 / exit 0 / exit 0: 52 pass / 0 fail across 17 files; conformance identical to MemorySaver |
| Caveat on the verifier's PASS | its brief called the recorded deviations "known and accepted as defaults pending a user decision"; the user had not accepted them, so the PASS does not cover them |
| CoVe re-verification (2026-12-11) | gate rerun: exit 0 / 0 / 0, 52 pass. Mutations rerun in an isolated copy: M0 (resume → restart), M1 (review passes all), M2 (no write fence), M3 (conflict → absent), M4 (revocation ignored), M5 (duplicate usage), M6 (no version check), M7 (rework unmarked), M8 (review lists published versions) all red; M9 (report lists latest published instead of final review versions) survived: W1. Corrected: the new-revision gap and the unit-level executor race are deviations from plan §2, not phase 3 items. |
| CoVe of the plan and spec (2026-12-11) | 18 claims: 11 confirmed, 1 corrected (committed PRD vs plan: D1), 2 uncertain (secrets on headless Linux, workspace confinement under `claude -p`: section C), 4 spec gaps (D2, D5, D6, D7). Local references (Hodmi `639025b`, `4d2897d`, `apps/web` `bun test ./test/unit`, PRD scenarios A–E and the membership CSV case, cross-document links) all confirmed. |
| W1 and W2 (2026-12-11) | Both tests pass on the current code. Mutations in an isolated copy: M9 (report lists latest published versions) red on W1; M10 (a question during execution returns to intake) and M11 (the claim is kept while the question waits) red on W2. `bun run build` / `typecheck` / `test`: exit 0 / 0 / 0, 54 pass / 0 fail across 17 files; conformance identical to MemorySaver. |
| Independent `dispatch-verifier` on W1 and W2 | VERDICT: PASS (build, typecheck, test exit 0; 54 pass). One low-severity gap fixed: W2 now also asserts that the step was claimed and then released, not merely that no claim is active. |
| W3 (2026-12-11) | Red first: the new drill failed because the service refused the unknown switch. Green after adding `race_second_worker`. Mutations in an isolated copy: M12 (every guard against a second claim removed: version and state checks, active-claim check, `from: ['queued']`, the unique active-claim index) red, the order never closes; M13 (the switch starts no second worker) red, no refused worker. `bun run build` / `typecheck` / `test`: exit 0 / 0 / 0, 55 pass / 0 fail across 17 files; conformance identical to MemorySaver. |
| Independent `dispatch-verifier` on W3 | VERDICT: PASS (build, typecheck, test exit 0; 55 pass). Contenders share the pre-claim state version; production path unchanged apart from logging a lost claim; switch ignored without the scripted executor. Nit fixed: the lost-claim log line no longer repeats the order ID. |
| W4 (2026-12-11) | New revisions per D2.1–D2.6. `drill-revision.test.ts`: approve (r2 runs on its own grant, r1 superseded, threads r1 and r2, report `earlierRevisions`), return (reason reaches the executor, r1 finishes), attempt limits across revisions, identical and undispatchable proposals, cancel while pending, return with the limit used up. Red first: the pre-W4 source (M0) fails all four first tests. Mutations in an isolated copy, all red: M14 limits per revision, M15 proposals never pause, M16 r1 not superseded, M17 return reason not passed, M18 revision not switched, M19 returned change not a clarification, M20 report drops earlier revisions, M21 r1 claim kept, M22 status hides the draft, M23 unchanged proposal pauses, M24 undispatchable change offers approve, M25 change reuses r1's grant. `bun run build` / `typecheck` / `test`: exit 0 / 0 / 0, 61 pass / 0 fail across 18 files; conformance identical to MemorySaver. |
| Independent `dispatch-verifier` on W4 | VERDICT: PASS (59 pass at the time). No path found for an old revision's worker, claim, reply or thread to advance the order; approve is atomic and refuses a stale version; approved revisions stay immutable; numbering matches the unique index. Its test gaps: cancel while pending, return with the limit used up and the key sets of the new shapes are now tested; the rest are recorded under Working notes. |
| W5 (2026-12-11) | D4 option A. Red first: both first drill tests failed (no `attempts.process` column). `drill-executor-process.test.ts` (5 tests): a crash (SIGKILL of the service) leaves an executor process that ignores SIGTERM running, and the restarted service has stopped it (SIGKILL after the grace period) before it reports ready, then attempt 2 runs and the order succeeds; cancelling a run stops the process before the call ends, whether the adapter returns at once or keeps waiting for the exit; a process the executor leaves behind in its group is stopped when the call ends; a clean service stop leaves nothing running and records the end. `test/unit/process.test.ts`: stopping a record stops its whole group; a record with another start time, or none, is never signalled; a group whose leader has exited is still stopped through its members. `test/unit/database.test.ts`: a version 2 database upgrades to 3 and keeps its attempts. Mutations on the final code in an isolated copy (`/home/server/.cache/vigivela-mutation-runs/`), all 12 red: M26 restart skips leftovers, M27 abort does not stop the process, M28 start time unchecked, M29 process not recorded, M30 leftover not recorded as ended, M31 no own process group, M32 leftovers stopped after the socket takes requests, M33 only the leader counts, M35 migration 3 loses attempts, M36 no SIGKILL escalation, M37 a call does not stop its group when it ends, M38 a call returns before its group is gone. (M34, a clean stop not waiting, no longer applies: that wait was removed as redundant once every call waits for its group.) Leftover check after the full suite and after the mutation run: `ps -eo pid,args | awk '/while \[ ! -e release \]|grandchild|sleep 30/'` lists nothing; this check was first shown to list a known test-like process. `bun run build` / `typecheck` / `test`: exit 0 / 0 / 0, 70 pass / 0 fail across 20 files; conformance identical to MemorySaver. |
| Independent `dispatch-verifier` on W5, first pass | VERDICT: FAIL. (1, high) the socket took requests before leftovers were stopped; (2, 3, medium) only the group leader was checked, so a group whose leader had exited, or whose start time was never read, was never stopped; (4, low) a process whose record failed was orphaned; (5, low) no upgrade test from version 2; (6, low) a clean stop did not wait for the SIGKILL escalation. All six fixed as described in Working notes; 1, 2/3, 5 and 6 have tests and mutations (M32–M36); 4 is recorded as untested. |
| Independent `dispatch-verifier` on W5, second pass | VERDICT: FAIL. (1, high) a call marked its process ended when the leader exited, so a process left behind in its group kept running; (2, medium) a record without a start time is never signalled while a process runs at its PID; (3, medium) a call returned before its process group was gone, so a later step could start beside it; (4, low) the record-failure path has no test. Fixed 1 and 3 (a call ends only after its whole group is gone; tests and M37, M38). 2 kept by design (reason in Working notes). 4 recorded as untested. |
| Correction (2026-12-11) | The earlier leftover checks (`pgrep -af 'release \] \|grandchild'`, in my W5 rows and in both verifier briefs) could never match: `pgrep` reads `\|` as a literal bar. Shown with a known test-like process: the old check listed nothing, the new `ps`/`awk` check listed it. The claims "no test process left running" made with the old check are withdrawn; the new check, run after the final suite and mutation run, lists nothing. |
| Independent `dispatch-verifier` on W5, third pass | VERDICT: PASS (build, typecheck, test exit 0, 70 pass; the leftover check listed nothing after it was shown to fire on a known process). Every earlier finding judged resolved; the start-time design choice judged sound. Its low items are listed as follow-ups under Open items B. Its own mutation attempt in /tmp was refused by the permission system; the mutation run above covers this. |
