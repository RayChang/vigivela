# 2026-12-12 Acceptance check hardening

User request (2026-12-12, zh-TW): compare the Claude Code team's article on verification (`https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/`, 2026-11-16) with the verification mechanism in the Vigivela core and propose improvements. The analysis produced 13 proposals. The user answered "那就按照你的建議進行吧": do proposals 1–3 now, do 4–5 before a real agent is connected (plan §3), and keep the rest on record.

Branch `feature/acceptance-check-hardening`, worktree `.worktrees/feature-acceptance-check-hardening`, from `develop` at `427f17d`.

## The 13 proposals

Product core (how an order is judged done):

| # | Proposal | Article point | Status |
|---|---|---|---|
| 1 | Check the files again when a person accepts | A review of an out-of-date version means nothing | this task |
| 2 | Run the tool checks before work starts (baseline), and name deliverables no tool check reads | Checks must be hard to fool | this task |
| 3 | Record a missed defect that no criterion covered | Turn misses into rules | this task |
| 4 | A check that runs a command | Verification means running the change | before plan §3; needs decisions (Open items A) |
| 5 | Project-owned standing checks the executor cannot change; protect the files a check depends on | A change cannot modify its own checks; owners write their checks | before plan §3; needs decisions (Open items A) |
| 6 | Stamp each order with how it was verified, "none" included | Stamp each commit with how it was verified | recorded |
| 7 | An observe mode for a new check: recorded, not enforced | Start a new gate in observe mode | recorded |
| 8 | Stop early on no progress; give the person more than fail or cancel | Three failed rounds bring in a person | recorded |
| 9 | A growing set of known-bad cases with answer keys and clean controls; retire rules that never fire | Test the checks on what matters; prune rules | recorded |

How this repository is built:

| # | Proposal | Status |
|---|---|---|
| 10 | Keep the mutation scripts in the repository as a routine command (only the W5 script survives, in `~/.cache/vigivela-mutation-runs/`) | recorded |
| 11 | A fixed verifier brief that the reviewed change cannot edit (see [[lessons/phase-2]], "A verifier brief pre-accepted the deviations") | recorded |
| 12 | Property tests for a few invariants (usage totals, state versions only advance, paths stay inside the project) | recorded |
| 13 | Run the gate in CI and record on each commit how it was verified | recorded |

## Checklist

- [x] 0 Probes on `develop` at `427f17d` that show each gap (Results, "Probes")
- [x] 1 Acceptance guard: `approve` on `judge_criteria` is refused when a reviewed file changed
- [ ] 2 Baseline: tool checks run when a revision is proposed and again when it is approved; warnings shown before approval; kept in the report
- [x] 3 Observations: a missed defect that no criterion covered
- [ ] 4 Verify each item: red first, `bun run build`, `bun run typecheck`, `bun run test`, mutations, independent `dispatch-verifier`
- [ ] 5 KB capture (decisions, lessons); Results

## Acceptance criteria

1. Acceptance guard (`test/integration/drill-stale-acceptance.test.ts`):
   - A file that the review read is changed, or deleted, after the review and before `approve`: `approve` exits 6 with error code `artifacts_changed`, names the path with the reviewed and the found digest, records no judgment, writes no report and leaves the order waiting at the same state version.
   - The same holds for a file a tool criterion read that the attempt did not publish, and for a published file no tool criterion reads.
   - Over the socket the refusal is HTTP 409.
   - After the reviewed bytes are restored, `approve` at the same state version closes the order as succeeded.
   - `return` is still accepted while the files differ.
2. Baseline (`test/integration/drill-baseline.test.ts`, `test/unit/database.test.ts`):
   - While a revision waits for approval, `status` shows the result of each tool criterion on the workspace as it is, the criteria that already pass and the deliverables no tool check reads.
   - When every tool criterion already passes, the waiting reason says so before the person approves.
   - The baseline is taken again at approval, stored with the approved revision, cannot change afterwards and is part of the closure report.
   - A proposed change (`approve_change`) shows the baseline of the proposed draft.
   - A version 3 database upgrades in place and keeps its revisions.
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
- **Where the baseline lives.** A new nullable column `order_revisions.baseline` (migration 4, additive), written while the revision is a draft and frozen by a trigger once it is approved. Views add it to the work order the way they add `authorization`.
- **Item 3 needs a delivered order.** A defect that no criterion covered is a miss of the acceptance as a whole, so the order must be closed as succeeded. The observation is linked to the final review; `criterionId` is `null`.

## Open items

This is the single list of what remains.

### A. Decisions for the user

| # | Question | Recommended default and basis |
|---|---|---|
| D1 | Allow more than one review of the same candidate? It needs migration 5 to rebuild the `reviews` table without `UNIQUE (attempt_id)`, copying every row. This is forward-only and keeps all IDs, but it is not additive. | Yes. Two things need it: reviewing again after a file changed (item 1), and a defect found on `develop` at `427f17d`: `retry` after a review blocked on `unverifiable_criteria` leaves the order stuck in `review` with `UNIQUE constraint failed: reviews.attempt_id` (Results, probe 4). |
| D2 | Amend the spec (`docs/vigivela-implementation-spec.md`) to name what this task adds: the `artifacts_changed` refusal, `baseline` on the work order and the report, and a missed defect without a criterion? | Yes, by the docs owner. The shapes changed additively; the spec's field lists do not name them yet. |

Decisions for proposals 4 and 5 are added here when this task's items are done.

### B. Work left

Filled in as the items land.

### C. Recorded for later

Proposals 6–13 above. Follow-ups found on the way are added here with their path and the reason they were deferred.

## Results

Starting commit `427f17d` (`develop`). Bun 1.3.11.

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

Mutations, run in a copy of the worktree outside the repository (`~/.cache/vigivela-mutation-runs/mutate-acceptance.py`, set `guard`); each one alone turns the named test red:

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
- The verifier did not re-run the mutations. The run above is the main session's; the report file is `~/.cache/vigivela-mutation-runs/acceptance-guard.out` (10 lines: 9 mutations and the summary).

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
