# 2026-12-12 Acceptance check hardening

User request (2026-12-12, zh-TW): compare the Claude Code team's article on verification (`https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/`, 2026-11-16) with the verification mechanism in the Vigivela core and propose improvements. The analysis produced 13 proposals. The user answered "那就按照你的建議進行吧": do proposals 1–3 now, do 4–5 before a real agent is connected (plan §3), and keep the rest on record.

Branch `feature/acceptance-check-hardening`, worktree `.worktrees/feature-acceptance-check-hardening`, from `develop` at `427f17d`.

## The 13 proposals

Product core (how an order is judged done):

| # | Proposal | Article point | Status |
|---|---|---|---|
| 1 | Check the files again when a person accepts | A review of an out-of-date version means nothing | done (`3e5e1ea`) |
| 2 | Run the tool checks before work starts (baseline), and name deliverables no tool check reads | Checks must be hard to fool | done (`cbd0614`) |
| 3 | Record a missed defect that no criterion covered | Turn misses into rules | done (`4de005e`) |
| 4 | A check that runs a command | Verification means running the change | before plan §3; waits for D3, D4, D6 |
| 5 | Project-owned standing checks the executor cannot change; protect the files a check depends on | A change cannot modify its own checks; owners write their checks | before plan §3; waits for D4, D5 |
| 6 | Stamp each order with how it was verified, "none" included | Stamp each commit with how it was verified | recorded |
| 7 | An observe mode for a new check: recorded, not enforced | Start a new gate in observe mode | recorded |
| 8 | Stop early on no progress; give the person more than fail or cancel | Three failed rounds bring in a person | recorded |
| 9 | A growing set of known-bad cases with answer keys and clean controls; retire rules that never fire | Test the checks on what matters; prune rules | recorded |

How this repository is built:

| # | Proposal | Status |
|---|---|---|
| 10 | Keep the mutation scripts in the repository as a routine command (of phase 2 only the W5 script survives, in `~/.cache/vigivela-mutation-runs/`). This task's runner and sets are kept in `mutations/` here; a routine command is still to do | recorded |
| 11 | A fixed verifier brief that the reviewed change cannot edit (see [[lessons/phase-2]], "A verifier brief pre-accepted the deviations") | recorded |
| 12 | Property tests for a few invariants (usage totals, state versions only advance, paths stay inside the project) | recorded |
| 13 | Run the gate in CI and record on each commit how it was verified | recorded |

## Checklist

- [x] 0 Probes on `develop` at `427f17d` that show each gap (Results, "Probes")
- [x] 1 Acceptance guard: `approve` on `judge_criteria` is refused when a reviewed file changed
- [x] 2 Baseline: tool checks run when a revision is proposed and again when it is approved; warnings shown before approval; kept in the report
- [x] 3 Observations: a missed defect that no criterion covered
- [x] 4 Verify each item: red first, `bun run build`, `bun run typecheck`, `bun run test`, mutations, independent `dispatch-verifier`
- [x] 5 KB capture (decisions, lessons); Results

## Acceptance criteria

1. Acceptance guard (`test/integration/drill-stale-acceptance.test.ts`):
   - A file that the review read is changed, or deleted, after the review and before `approve`: `approve` exits 6 with error code `artifacts_changed`, names the path with the reviewed and the found digest, records no judgment, writes no report and leaves the order waiting at the same state version.
   - The same holds for a file a tool criterion read that the attempt did not publish, and for a published file no tool criterion reads.
   - Over the socket the refusal is HTTP 409.
   - After the reviewed bytes are restored, `approve` at the same state version closes the order as succeeded.
   - `return` is still accepted while the files differ.
2. Baseline (`test/integration/drill-baseline.test.ts`):
   - While a revision waits for approval, `status` shows the result of each tool criterion on the project as it is, the criteria that already pass, the criteria that cannot be checked and the deliverables no tool check reads.
   - When every tool criterion already passes, the waiting reason says so before the person approves. The approval is still accepted.
   - The baseline is taken again at approval, stored with the approved revision and is part of the closure report.
   - A proposed change (`approve_change`) shows the baseline of the proposed draft.
   - A work order or a report stored before this change reads with `baseline: null`.
3. Observations (`test/integration/drill-uncovered-defect.test.ts`):
   - `order.observe` accepts a `missed_defect` without a criterion on an order closed as succeeded and links it to the final review; naming another review is refused.
   - It refuses one on an open, failed or cancelled order, and still refuses a `false_rejection` without a criterion. A refused request records nothing, its request ID included.
   - The plain `report` output marks it "(no criterion covered it)".
4. `bun run build`, `bun run typecheck` and `bun run test` exit 0.
5. Each changed branch has a mutation that turns a test red (Results).

## Working notes

Invariants kept from phase 2: official state changes only through `transition()`; a refused decision records nothing; approved revisions are immutable; reviews are evidence and are never edited; the report is written once, with closure.

Decisions:

- **Dispatch.** The three items share `src/service/decisions.ts`, `src/service/handlers.ts`, `src/core/contracts.ts` and `src/cli/format.ts`, and each needs a judgment about a public record or an error contract. They stay in the main session, in order 1 → 3 → 2 (smallest first; the migration last). A read-only `dispatch-verifier` checks each item before it is committed. Table: `dispatch.md`.
- **Item 1 refuses; it does not review again.** The intended behavior was "review again on the current files". The schema allows one review per attempt (`reviews.attempt_id` is `UNIQUE`, migration 2), so a second review of the same candidate fails. Relaxing that needs a rebuild of the `reviews` table, which is not an additive migration (AGENTS.md, Migrations). So this task ships the guard only: the person is told which files changed and can restore the reviewed version, `return` the work or `cancel`. Reviewing again is Open item D1.
- **Item 1 covers `approve` only.** A `return` sends the work back for a new attempt and a new review, so nothing is accepted on the changed files.
- **What "changed" compares.** Every version the review recorded: its artifact list (what the person was shown) and the digest each tool criterion read. A missing file counts as changed.
- **Item 2 warns; it does not block.** Criteria that already pass can be legitimate (a guard that must stay true). The person approving sees the warning; the report keeps the baseline, so "succeeded" on criteria that were true before work is visible afterwards.
- **Where the baseline lives (re-planned).** The first plan was a new column `order_revisions.baseline` with its own trigger (migration 4). It is stored inside the work order JSON instead, as `WorkOrder.baseline`, next to `contextVersions`, which is the same kind of fact (what the project looked like when the revision was written). This needs no migration, and the existing trigger `approved_revisions_are_immutable` freezes it with the rest of the approved revision. Records stored earlier have no such field; `getRevision` and `getReport` read them as `baseline: null`.
- **Two moments.** The baseline taken when the revision is proposed is what the person sees before deciding. It is taken again inside the approval, the last moment before work starts, and that one is kept. If the project changed in between, the kept baseline shows it (test "the baseline is taken again at approval").
- **What a baseline lists.** One result per tool criterion (human criteria have nothing to run), the IDs that already pass, and the deliverable paths no tool criterion reads. A deliverable counts as read when a check names it or a file under it. `changedFields` compares only `WORK_ORDER_FIELDS`, so a baseline never makes a proposal look like a material change.
- **Item 3 needs a delivered order.** A defect that no criterion covered is a miss of the acceptance as a whole, so the order must be closed as succeeded. The observation is linked to the final review; `criterionId` is `null`.

## Open items

This is the single list of what remains. Nothing in A is decided; each row gives a recommended default.

### A. Decisions for the user

| # | Question | Recommended default and basis |
|---|---|---|
| D1 | Allow more than one review of the same candidate? It needs migration 5 to rebuild the `reviews` table without `UNIQUE (attempt_id)`, copying every row. This is forward-only and keeps all IDs, but it is not additive (AGENTS.md, Migrations). | Yes. Two things need it: reviewing again after a file changed, in place of the plain refusal of item 1; and a defect on `develop` at `427f17d`: `retry` after a review blocked on `unverifiable_criteria` leaves the order stuck in `review` with `UNIQUE constraint failed: reviews.attempt_id` (Results, probe 4). |
| D2 | Amend the spec (`docs/vigivela-implementation-spec.md`) to name what this task adds: the `artifacts_changed` refusal, `baseline` on the work order and the report, and a missed defect without a criterion (the spec says a later discovery marks "a specific decision")? | Yes, by the docs owner. The records changed additively; the spec's text does not name the additions yet. |
| D3 | Proposal 4: who may add a check that runs a command? | Only the project owner. A criterion names a check the owner registered; an executor's proposal cannot carry a command line. Otherwise the service would run text written by the executor with the service's own rights (AGENTS.md, Boundaries). |
| D4 | Proposals 4 and 5: where are owner-written checks registered, so that the executor cannot change them? This is the open decision "How does a project register its acceptance specification?" on [[delivery/task-acceptance]]. | A file in the project, so that it is versioned and reviewable, accepted by the owner by digest the way `init --accept-discovered` accepts project sources. A changed file is not used until the owner accepts it again. The alternative is the service's state directory: an executor cannot reach it at all, but it is not versioned with the project. |
| D5 | Proposal 5: what happens when the executor writes to a file a check depends on (a test file, the registration file)? | `publish` refuses the path unless the approved work order lists it as a deliverable. The person then sees it before approving. The alternative is to allow the write and send the affected check to a person afterwards. |
| D6 | Proposal 4: what about a command whose result is not stable? | Never rerun it until it passes. One run per review. A check the owner marks as unstable runs twice, and a disagreement gives `unverified`, which goes to a person. |

Defaults that proposals 4 and 5 will use unless the user says otherwise (not questions): a command runs without a shell, in the project root, with a time limit per check (5 minutes by default), with an environment that holds no credentials, under the service's process tracking so that a cancel stops it; the exit status is the result, and the end of the output is kept as evidence with its digest. A standing check attaches to an order by the deliverable paths the order names and appears as a criterion of the draft, so the person sees it before approving and it is frozen with the revision.

### B. Work left

1. Proposal 4, a check that runs a command. Waits for D3, D4 and D6. To be done before plan §3.
2. Proposal 5, owner-written standing checks and protected files. Waits for D4 and D5. To be done before plan §3.
3. If D1 is yes: migration 5; review again when a reviewed file changed; fix `retry` after `unverifiable_criteria`, red first with the probe 4 scenario (a criterion path through a directory link that leads outside the project, repaired before the retry).
4. If D2 is yes: the spec text, by the docs owner.

### C. Recorded for later

Proposals 6–13 above, and these follow-ups:

- `src/engine/engine.ts`, `reviewNode`: each criterion and `versionsOnDisk` read a file separately. One snapshot per review would make the digests of a review consistent by construction. Deferred: the reads are synchronous and back to back, and no failure was observed.
- `src/service/decisions.ts`, `grantRevision`: the baseline kept at approval is not shown to the person before the approval takes effect. If the project changed since the baseline they saw, the kept baseline and the report show it afterwards. Refusing an approval on a changed baseline was considered and deferred: it needs a definition of which changes matter.
- `src/engine/report.ts`: the report carries the baseline of the final revision only. The baselines of earlier revisions stay in `order_revisions`. Deferred: `EarlierRevision` is a public shape with a contract assertion.
- `src/engine/engine.ts`: the baseline is part of the work order handed to the executor. Harmless for the scripted executor; decide with the first real adapter (plan §3) whether an executor should see it.
- `stopConditions` are stored and never evaluated (part of proposal 8).
- Observations are listed per order; nothing adds up misses per criterion or per check kind (part of proposals 6 and 9).
- The detached worktree `.worktrees/review-develop`, made for the read-only analysis, can be removed.

## Results

Starting commit `427f17d` (`develop`). Bun 1.3.11. Nothing was pushed or merged.

| Commit | Item |
|---|---|
| `3e5e1ea` | 1, acceptance guard |
| `4de005e` | 3, a missed defect that no criterion covered |
| `cbd0614` | 2, baseline before work |
| the commit that adds this table | task file, dispatch table, mutation runner and reports, KB capture |

Final state, run on the tree after the three items:

| Check | Result |
|---|---|
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0; 86 pass, 0 fail in 24 files (74 in 21 files at the starting commit); checkpointer conformance: MemorySaver 710 pass, 10 fail (runner incompatibilities), BunSqliteSaver 710 pass, 10 fail, "same results as MemorySaver" |
| All 40 mutations again on the final tree (`mutations/mutate.py`, sets `guard`, `observe`, `baseline`) | 9 of 9, 7 of 7 and 24 of 24 red; the restored copy is green each time. Reports: `mutations/guard.out`, `mutations/observe.out`, `mutations/baseline.out` |
| KB lint (`kb-wiki` skill, `scripts/lint.ts`) | 0 errors, 0 warnings, 0 info; 20 pages |
| No service process left after the runs (`pgrep -x vigivela`) | none |

Artifacts: three test files under `test/integration/` (`drill-stale-acceptance`, `drill-uncovered-defect`, `drill-baseline`) and `test/unit/baseline.test.ts`; `mutations/` in this folder (the runner, the sets and the three reports); KB pages [[decisions/acceptance-hardening]] and [[lessons/acceptance-hardening]].

Failed or pending checks:

- No check failed.
- Not fixed: `retry` after a review blocked on `unverifiable_criteria` (probe 4). It waits for D1. To see it: run the scenario in Open items B.3 against the built executable and read the service log.
- Not verified by the independent verifier: the mutation runs. All three verifiers read the reports and did not run the mutations again.
- Proposals 4–13 are not built (Open items).

### Probes (before any change)

Throwaway tests driving the compiled executable of `develop` at `427f17d` through the test harness; not committed.

| Probe | Observation |
|---|---|
| 1. A file is replaced after the review, before the person approves | The order closes as succeeded. The report lists the reviewed digest; the file on disk has another. |
| 2. The only criterion is already true before any work; the executor publishes nothing | The order closes as succeeded with no artifacts; first delivery 1/1. |
| 3. `order.observe` with `missed_defect` and no criterion | HTTP 400 `invalid_request`: "A missed defect or false rejection names a review and a criterion." |
| 4. A review blocks on `unverifiable_criteria` (a directory link leading outside the project); the person repairs it and runs `retry` | The order stays in `review`. Service log: `engine error: SQLiteError: UNIQUE constraint failed: reviews.attempt_id`. |

### Item 1: acceptance guard

`src/engine/checks.ts` (`changedSinceReview`), `src/service/decisions.ts` (the `judge_criteria` branch of `order.approve`), `src/core/errors.ts` (`artifacts_changed`: exit 6, HTTP 409), `test/integration/drill-stale-acceptance.test.ts` (5 tests).

| Check | Result |
|---|---|
| Red first: `bun test test/integration/drill-stale-acceptance.test.ts` before the guard | 3 of the 4 tests then written failed (the order closed as succeeded on the changed file); the `return` test passed, as intended |
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0; 75 pass, 0 fail in 21 files; checkpointer conformance "same results as MemorySaver" |
| Mutations M39–M47 (below) | 9 of 9 red; the restored copy is green |
| Independent `dispatch-verifier` (read-only, fresh context) | `VERDICT: PASS`; no high or medium finding; three low findings, handled below |

Mutations, run in a copy of the worktree outside the repository (`mutations/mutate.py`, set `guard`); each one alone turns the named test red:

| ID | Mutation | Test that goes red |
|---|---|---|
| M39 | The guard is removed | the four refusal tests |
| M40 | The bytes a tool criterion read are not compared | "a file that a tool criterion read is checked too" |
| M41 | The review's artifact list is not compared | "a published artifact that no tool criterion reads is checked too" |
| M42 | A missing file counts as unchanged | "a reviewed artifact that is gone counts as changed" |
| M43 | `return` is refused too while the files differ | "the work can still be returned while the files differ" |
| M44 | The refusal exits with the generic failure code | the four refusal tests |
| M45 | The digest found on disk is not reported | three refusal tests |
| M46 | The refusal does not carry the current state | "acceptance is refused when a reviewed artifact was replaced" |
| M47 | The refusal answers HTTP 500 over the socket | "a reviewed artifact that is gone counts as changed" |

Verifier findings (all low) and what was done:

- A tool criterion whose file was missing at review has no digest and is not compared. Checked by reading `runToolCheck`: a missing file or a refused path always gives `passed: false`, so every passing tool criterion carries a digest, and a review with a failed or unverified tool criterion never reaches `judge_criteria` (`reviewNode` returns the work or blocks first). No change.
- No test covered the HTTP 409 mapping. Added (the socket call in the "gone" test) with mutation M47.
- The verifier did not re-run the mutations. The run above is the main session's; the report is `mutations/guard.out` (10 lines: 9 mutations and the summary).

Not covered by this item: the automatic closure in `reviewNode` (no human criterion). It closes in the same step that read the files, so there is no waiting period in which they can change; the report still binds the result to the digests read.

### Item 3: a missed defect that no criterion covered

`src/service/handlers.ts` (`handleObserve`), `src/cli/format.ts` (the observation line), `src/core/contracts.ts` (comment on `Observation.criterionId`; the shape is unchanged), `test/integration/drill-uncovered-defect.test.ts` (3 tests). No migration: `observations.criterion_id` was already nullable.

| Check | Result |
|---|---|
| Red first: `bun test test/integration/drill-uncovered-defect.test.ts` before the change | 2 of 3 failed (HTTP 400 "A missed defect or false rejection names a review and a criterion."); the false-rejection test passed, as intended |
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0; 78 pass, 0 fail in 22 files; checkpointer conformance "same results as MemorySaver" |
| Mutations M48–M54 (below) | 7 of 7 red; the restored copy is green |
| Independent `dispatch-verifier` | `VERDICT: PASS`; no high or medium finding; low findings handled below |

| ID | Mutation | Test that goes red |
|---|---|---|
| M48 | Accepted on an order that did not succeed | "needs an order that was delivered as succeeded" (the failed order) |
| M49 | May name any review | "recorded on the final review of a delivered order" |
| M50 | Not linked to the final review | same |
| M51 | A false rejection without a criterion is accepted | "a judgment on one criterion still names its review and its criterion" |
| M52 | The report line does not say that no criterion covered it | "recorded on the final review of a delivered order" |
| M53 | A missed defect on a criterion is not asked for its review | "a judgment on one criterion still names its review and its criterion" |
| M54 | The refusal describes a closed order as still open | "needs an order that was delivered as succeeded" |

Verifier findings (all low): the "nothing was recorded" assertions looked at `observations` only. They now also require that no `order.observe` request ID is kept, and the first test checks the same query against a known positive (two accepted requests give 2). The other two notes needed no change (the failed-order case is the one that catches M48; the wording is checked by pattern).

### Item 2: baseline before work

`src/core/contracts.ts` (`Baseline`, `WorkOrder.baseline`, `DeliveryReport.baseline`), `src/engine/checks.ts` (`takeBaseline`, `baselineWarnings`), `src/engine/engine.ts` (`withBaseline`; the waiting reason of `approval_pending` and `change_pending`), `src/service/decisions.ts` (`grantRevision` takes it again), `src/engine/report.ts`, `src/store/engine.ts` and `src/store/execution.ts` (older records read as `null`), `src/cli/format.ts` (`baseline:` and `proposed:` rows in `status`, `baseline:` line in `report`), `test/integration/drill-baseline.test.ts` (6 tests), `test/unit/baseline.test.ts` (2 tests). No migration.

| Check | Result |
|---|---|
| Red first: `bun test test/integration/drill-baseline.test.ts` before the change | 6 of 6 failed (no baseline on the work order) |
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0; 86 pass, 0 fail in 24 files; checkpointer conformance "same results as MemorySaver" |
| Mutations M55–M78 (below) | 24 of 24 red; the restored copy is green |
| Independent `dispatch-verifier` | `VERDICT: PASS`, with one medium and one low finding; after both were handled the same verifier checked the result again: `VERDICT: PASS` |

| ID | Mutation | Test that goes red |
|---|---|---|
| M55 | No baseline when a revision is proposed | "before approval the status names…" and four more |
| M56 | Not taken again at approval | "the baseline is taken again at approval…" |
| M57 | A proposed change gets no baseline | "a proposed change shows the baseline of the proposed draft…" |
| M58 | The approval request does not carry the warnings | "before approval the status names…", "when every tool criterion already passes…", "a criterion that cannot be checked…" |
| M59 | The change request does not carry the warnings | "a proposed change shows the baseline…" |
| M60 | The report does not carry the baseline | four tests |
| M61 | Human criteria are listed in the baseline | "before approval the status names…" |
| M62 | A deliverable read through a file under it counts as unread | same |
| M63 | Every deliverable counts as read | same |
| M64 | Some already passing is reported as every criterion already passing | same |
| M65 | Every criterion already passing is reported like some | "when every tool criterion already passes…" |
| M66 | A criterion that cannot be checked is not named | "a criterion that cannot be checked is named before approval" |
| M67 | A work order stored without a baseline reads without the field | "records written before the baseline existed…" |
| M68 | A report stored without a baseline reads without the field | same |
| M69 | The plain status has no baseline row | "before approval the status names…" and two more |
| M70 | The plain status does not show the proposed revision's baseline | "a proposed change shows the baseline…" |
| M71 | The plain report has no baseline line | "before approval the status names…", "when every tool criterion already passes…" |
| M72 | A passing criterion is not marked as already true | three tests |
| M73 | The line does not say that every tool criterion already passed | "when every tool criterion already passes…" |
| M74 | The line does not name the unread deliverables | "before approval the status names…" |
| M75 | Failing criteria are listed as already passing | four tests |
| M76 | The approval keeps the baseline taken at the proposal | "the baseline is taken again at approval…" |
| M77 | A deliverable whose name is a prefix of a checked path counts as read | unit: "a deliverable is read by a check that names it or a file under it…" |
| M78 | An agreement with no tool criteria is reported as every criterion already passing | unit: "an agreement without tool criteria has an empty baseline…" |

Report: `mutations/baseline.out` (25 lines: 24 mutations and the summary). The report for item 3 is `mutations/observe.out` (8 lines).

Verifier findings and what was done:

- Medium: the warning said "before any work". For a change proposed during a run that is false, because the project already holds the work done so far. The sentences now say "now" ("Already passing now: B.", "Every tool criterion already passes now (A), so the tool checks will not show whether the work was done."), and the report line is labelled `baseline:` instead of `before work:`. The stored data did not change.
- Low: no test covered a deliverable whose name is a prefix of a checked path (`doc` and `docs/a.md`). Added `test/unit/baseline.test.ts` with mutations M77 and M78.
- The verifier confirmed by reading: every `saveDraft` caller goes through the baseline, `approveRevision` has one caller (`grantRevision`), and stored work orders and reports are read only through `getRevision` and `getReport`.
