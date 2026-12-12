# 2026-12-12 Acceptance check hardening

User request (2026-12-12, zh-TW): compare the Claude Code team's article on verification (`https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/`, 2026-11-16) with the verification mechanism in the Vigivela core and propose improvements. The analysis produced 13 proposals. The user answered "那就按照你的建議進行吧": do proposals 1–3 now, do 4–5 before a real agent is connected (plan §3), and keep the rest on record.

Second answer (2026-12-12, "好都照建議做"): the user decided D1–D6 as recommended (Open items A) and asked for proposals 4 and 5 and the D1 fix now. That work is Part 2 below.

Branch `feature/acceptance-check-hardening`, worktree `.worktrees/feature-acceptance-check-hardening`, from `develop` at `427f17d`.

## The 13 proposals

Product core (how an order is judged done):

| # | Proposal | Article point | Status |
|---|---|---|---|
| 1 | Check the files again when a person accepts | A review of an out-of-date version means nothing | done (`3e5e1ea`) |
| 2 | Run the tool checks before work starts (baseline), and name deliverables no tool check reads | Checks must be hard to fool | done (`cbd0614`) |
| 3 | Record a missed defect that no criterion covered | Turn misses into rules | done (`4de005e`) |
| 4 | A check that runs a command | Verification means running the change | Part 2 |
| 5 | Project-owned standing checks the executor cannot change; protect the files a check depends on | A change cannot modify its own checks; owners write their checks | Part 2 |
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

Part 2 (after the user decided D1–D6):

- [x] 6 D1: migration 4 rebuilds `reviews` without `UNIQUE (attempt_id)`; `retry` after `unverifiable_criteria` reviews the same candidate again (red first, probe 4); `retry` on a pending judgment reviews the files as they are now
- [x] 7 Proposal 4: the owner registers checks in `.vigivela/checks.json` and accepts them by digest (`vigivela checks`, `vigivela checks accept`); a criterion names a registered check; the service runs it at review
- [x] 8 Proposal 5: standing checks attach to a draft by its deliverables; `publish` refuses protected paths and paths a standing check covers that the order does not carry
- [x] 9 D2: spec text for what Part 1 and Part 2 add
- [x] 10 Verify each item as in 4; KB capture; Results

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

Part 2:

6. Review again (`test/integration/drill-review-again.test.ts`, `test/unit/database.test.ts`):
   - A version 3 database migrates with every row of `reviews`, `criterion_results`, `observations`, `attempts` and `orders` unchanged, `foreign_key_check` empty and no copy table left; afterwards a second review of one attempt is stored, and the other constraints still refuse.
   - `retry` after a review blocked on `unverifiable_criteria` (the probe 4 scenario) reviews the same candidate again and the order closes; two reviews name one attempt; one retry, no rework, no engine error in the service log.
   - A pending judgment offers `retry`; it reviews the files as they are now, and the acceptance that follows applies to those versions. A second review whose tool criterion fails sends the work back.
   - `retry` is refused where the order does not wait for one, without a state change.
   - Each review names the candidate it read; a report stored before that reads with `candidate: null`.
7. A check that runs a command (`test/integration/drill-command-check.test.ts`, `test/unit/checks-file.test.ts`, `test/unit/command.test.ts`, `test/unit/command-verdict.test.ts`):
   - `vigivela init` accepts no check. `vigivela checks` shows the accepted checks and the file; `vigivela checks accept --digest` accepts the file by the digest reviewed, refuses a file that changed since (`checks_changed`, exit 6) and an invalid file, and adds nothing when the digest is already in force. In a terminal it shows the commands and asks first.
   - The draft carries the accepted definition; `status` shows the command. Nothing runs before approval, and the baseline runs no command.
   - Exit 0 passes; another exit fails and sends the work back with the end of the output; the evidence holds the run's exit status, size, digest and end of the output; one run per review.
   - A proposal that brings a command of its own gets the registered command and nothing else; a proposal that names an unregistered check blocks intake; a proposed change that names one cannot be approved. A file nobody accepted, or one changed after acceptance, is not used.
   - After the accepted checks change, a draft cannot be approved (`checks_changed`) and an approved command is not run (the criterion is `unverified`).
   - An unstable check runs twice; runs that disagree give `unverified`, block for a person and are not repeated.
   - A command past its time limit fails and its process group is stopped. Cancelling the order stops a running check and records no review. A clean stop of the service does the same; after a crash the next start stops the leftover process and reviews again.
   - A check runs in the project root, without a shell, and no variable of the service's environment other than the listed ones reaches it or any record.
   - A command that cannot start, or that changes a submitted file, gives `unverified`.
   - A check that several criteria name runs once in a review (twice when unstable), and the criteria share its runs.
   - A run ends when the command ends: a process it left in its group is stopped at once, and a process outside the group that holds the output does not hold the run open; the result says that the output stayed open.
8. Standing checks and protected files (`test/integration/drill-standing-check.test.ts`, `test/unit/protected-paths.test.ts`):
   - A check with `appliesTo` is attached as `check:<name>` to every draft with an overlapping deliverable, with the owner's wording, once; a proposal cannot use that ID, cannot leave the check out by restating the agreement, and an order that delivers elsewhere does not carry it.
   - An executor's write is refused for `.vigivela`, for a path a check depends on, for a file a check's command names, also when written in other letter case or through a directory link; and for a path where a standing check applies when the revision does not carry it. Other paths are written as before.
   - A work order that lists a protected file may write it; the approval decision says so before the person approves, for a first draft and for a proposed change. A rewritten checks file is not in force, and the next draft says that the file is not the accepted one.
   - A draft written before a standing check was registered cannot be approved, and a revision approved before it cannot write where the check applies.
   - A standing check is attached by the write guard's own comparison: a deliverable in other letter case, or one that leads into the checked path through a link, carries the check, and such an order can write there. Standing criteria come in the order of the check names.
   - A criterion a proposal puts under a `check:` ID is left out and the request for approval says so (first draft and proposed change), unless it restates an attached check.
   - A draft cannot be approved when a command criterion differs from the accepted check in any part the draft shows, or when a deliverable is something a check now rests on and the request for approval did not say so.
   - A file named as the value after `=` in a check's command is protected; a directory given as an argument is not.
9. `bun run build`, `bun run typecheck` and `bun run test` exit 0 on the final tree.
10. Each changed branch of Part 2 has a mutation that turns a test red (Results).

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

Part 2 decisions (mine unless marked "user"; the reasons in full are on the KB pages `decisions/acceptance-hardening` and `decisions/command-checks`):

- **Dispatch.** Part 2 stays in the main session: a migration, security-relevant behavior, and the same files throughout (`src/engine/engine.ts`, `src/core/contracts.ts`, `src/service/`). A read-only `dispatch-verifier` checks each item.
- **Migration numbers.** The rebuild of `reviews` is migration 4 (an earlier note here said 5; the latest shipped migration was 3). Migration 5 adds `project_check_sets` and `check_runs`.
- **D1: a refused `approve` still records nothing.** Reviewing again is the person's explicit `retry`, which the `artifacts_changed` refusal names. `retry` is offered on every pending judgment. `firstDelivery` stays the first review; every review is kept; each review names its `candidate`.
- **D4: accepting checks is its own command**, never part of `vigivela init` (spec: "Initialization grants no permission to execute project content"). The service uses its stored copy of the accepted definitions.
- **D3: the proposal type has no field for a command** (`ProposedCriterion`); the adapter reads the name only; `resolveCriteria` copies the definition from the accepted set.
- **Both must agree.** A command runs only if the approved revision carries it and the accepted checks still carry the same command under that name (`stillAccepted`, `draftProblems`). Assumption: an owner who changes a check wants no order to run the old command. Falsified by: a user report that a long-running order was blocked by an unrelated edit of the checks file; then compare per check and not per file (already the case: only the command of that name is compared).
- **`approve` on a proposed change now honors the offered commands.** Found by a new test, red first: a change offered with `return` and `cancel` only could still be approved, because the handler checked only whether the draft lacked a field.
- **D6: one run per review**; `unstable` runs twice and a disagreement is `unverified`. A command that could not start, and a submitted file that changed while commands ran, are `unverified` too.
- **Order within a review.** Commands run first, one at a time, then the file checks; the review's timestamp and its artifact versions are read after the commands.
- **D5 and beyond.** Protected: `.vigivela`, `dependsOn` paths, and files a command names as an argument. The guard also refuses a write where a standing check applies when the revision does not carry it (my addition; told to the user). Paths are compared without case and at the place a write lands.
- **`registration` is provenance.** The comparison of two revisions ignores it.
- **The baseline runs no command** (it is taken inside the approval transaction; a command can take minutes).

Changed after the independent verifiers' findings (Results, Part 2):

- **One run per check, not per criterion.** Two criteria that name one check share its run and its evidence.
- **A run ends when the command ends**, not when its output closes. The group is stopped then; the output gets two seconds to close. A process outside the group cannot be stopped; the log names the check.
- **One path comparison.** Standing checks are attached with the comparison the write guard uses (letter case folded, links followed through `reachOf`). Before, a deliverable `SRC/a` got no check and was then refused every write.
- **A draft is held to the accepted check in every part it shows**; a running revision only to its command. Reason: the person approving must see what is frozen, and a running order should not be blocked by an unrelated edit of the checks file.
- **An approval looks at what its request showed.** A deliverable that a check rests on must be named in the waiting detail the person saw, or the approval is refused. Assumption: nothing rewrites the waiting detail of a pending approval. Falsified by: an approval refused with "the request for approval did not say" while the accepted checks did not change.
- **A directory argument is not protected.** An argument cannot be told from a word (`bun test` would protect `test`), and a directory is as often what a check examines as what it rests on. Files named exactly, alone or after `=`, are protected; the owner lists directories in `dependsOn`.

## Open items

This is the single list of what remains. The user decided every row of A as recommended on 2026-12-12 ("好都照建議做"); all six are built (Results, Part 2). The two discussions of B were held on 2026-12-12 and led to a design; what is open now is in `tasks/2026-12-12-autonomous-delivery-design/todo.md`, Open items. C is recorded for later.

### A. Decisions for the user (all decided 2026-12-12: as recommended)

| # | Question | Recommended default and basis |
|---|---|---|
| D1 | Allow more than one review of the same candidate? It needs migration 4 (first written here as 5) to rebuild the `reviews` table without `UNIQUE (attempt_id)`, copying every row. This is forward-only and keeps all IDs, but it is not additive (AGENTS.md, Migrations). | Yes. Two things need it: reviewing again after a file changed, in place of the plain refusal of item 1; and a defect on `develop` at `427f17d`: `retry` after a review blocked on `unverifiable_criteria` leaves the order stuck in `review` with `UNIQUE constraint failed: reviews.attempt_id` (Results, probe 4). |
| D2 | Amend the spec (`docs/vigivela-implementation-spec.md`) to name what this task adds: the `artifacts_changed` refusal, `baseline` on the work order and the report, and a missed defect without a criterion (the spec says a later discovery marks "a specific decision")? | Yes, by the docs owner. The records changed additively; the spec's text does not name the additions yet. |
| D3 | Proposal 4: who may add a check that runs a command? | Only the project owner. A criterion names a check the owner registered; an executor's proposal cannot carry a command line. Otherwise the service would run text written by the executor with the service's own rights (AGENTS.md, Boundaries). |
| D4 | Proposals 4 and 5: where are owner-written checks registered, so that the executor cannot change them? This is the open decision "How does a project register its acceptance specification?" on [[delivery/task-acceptance]]. | A file in the project, so that it is versioned and reviewable, accepted by the owner by digest the way `init --accept-discovered` accepts project sources. A changed file is not used until the owner accepts it again. The alternative is the service's state directory: an executor cannot reach it at all, but it is not versioned with the project. |
| D5 | Proposal 5: what happens when the executor writes to a file a check depends on (a test file, the registration file)? | `publish` refuses the path unless the approved work order lists it as a deliverable. The person then sees it before approving. The alternative is to allow the write and send the affected check to a person afterwards. |
| D6 | Proposal 4: what about a command whose result is not stable? | Never rerun it until it passes. One run per review. A check the owner marks as unstable runs twice, and a disagreement gives `unverified`, which goes to a person. |

Defaults that proposals 4 and 5 will use unless the user says otherwise (not questions): a command runs without a shell, in the project root, with a time limit per check (5 minutes by default), with an environment that holds no credentials, under the service's process tracking so that a cancel stops it; the exit status is the result, and the end of the output is kept as evidence with its digest. A standing check attaches to an order by the deliverable paths the order names and appears as a criterion of the draft, so the person sees it before approving and it is frozen with the revision.

### B. Work left

Nothing is being built. The two discussions were held on 2026-12-12. Before deciding, the user stated an aspiration: while an order is processed to completion, a person takes part as little as possible. That changed both questions, and the user asked for a full design: `tasks/2026-12-12-autonomous-delivery-design/design.md`.

1. **How far may an executor write?** Options put to the user: A, keep the current rule; B, drop the step that refuses a write under a path where a standing check applies and the approved revision does not carry it; C, allow only the paths the approved work order lists as deliverables. A was recommended first. With the aspiration the recommendation is C, enforced when the work is brought into the project, with the cost of each extra file carried by the owner's rules instead of an approval (design §5.2, §8.4). Decided with the design on 2026-12-12: C.
2. **What to do next among the items in C.** The order first proposed was: what decides whether the protection holds with a real executor (self-approval, writes past the mediated `publish`, secrets in stored output, processes outside a check's process group), then proposals 6 and 8, then 7 and 9, then 10–13. The design's build order replaces it (design §15), and the task file of the design shows where each item of C goes (its Open items B).

The user accepted the design on 2026-12-12 by deciding its six rows U1–U6 as recommended (`tasks/2026-12-12-autonomous-delivery-design/todo.md`, Open items A). So: the write scope is C, and the build order of the design replaces the order above.

State of the repository: `develop` on GitHub is at `36c08fa`; this branch is ahead of it by commits that are not pushed; the worktree of this branch still exists.

### C. Recorded for later

Proposals 6–13 above, and these follow-ups:

- `src/engine/engine.ts`, `reviewNode`: each criterion and `versionsOnDisk` read a file separately. One snapshot per review would make the digests of a review consistent by construction. Deferred: the reads are synchronous and back to back, and no failure was observed.
- `src/service/decisions.ts`, `grantRevision`: the baseline kept at approval is not shown to the person before the approval takes effect. If the project changed since the baseline they saw, the kept baseline and the report show it afterwards. Refusing an approval on a changed baseline was considered and deferred: it needs a definition of which changes matter.
- `src/engine/report.ts`: the report carries the baseline of the final revision only. The baselines of earlier revisions stay in `order_revisions`. Deferred: `EarlierRevision` is a public shape with a contract assertion.
- `src/engine/engine.ts`: the baseline is part of the work order handed to the executor. Harmless for the scripted executor; decide with the first real adapter (plan §3) whether an executor should see it.
- `stopConditions` are stored and never evaluated (part of proposal 8).
- Observations are listed per order; nothing adds up misses per criterion or per check kind (part of proposals 6 and 9).

From Part 2, to close before a real executor is connected (plan §3):

- `src/engine/engine.ts`, `publish`: only the mediated write is guarded. An executor with direct access to the workspace can change a protected file, and a review does not notice. Record the versions of the protected files at approval and compare them at review; a difference outside the deliverables makes the affected command criteria `unverified`. Deferred: no real executor exists yet, and it needs a rule for walking a `dependsOn` directory.
- `src/service/`: the service trusts the OS user. An executor running as that user could run `vigivela checks accept` or `vigivela approve`. Deferred to the first real adapter, which decides how an executor process is separated from the person.
- `src/engine/command.ts`: a command has the file access of the service's OS user; only environment variables are withheld. `HOME` is passed so that tools find their caches.
- `src/engine/engine.ts`, `failureDetail`, and the stored evidence: the end of a command's output is kept and sent to the executor on failure. A command that prints a secret stores it (AGENTS.md, Secrets). Deferred: needs a decision on redaction.

- `src/engine/command.ts`: a process that a check command starts outside its process group (a daemon) is not stopped. The run does not wait for it and the service log names the check. Deferred: stopping it needs a containment the service does not have (a cgroup or a container).
- `src/engine/engine.ts`, intake and `proposeChange`: the warnings in a request for approval are written when the draft is proposed. When the accepted checks change afterwards, the approval is refused where it matters, but the waiting text is not rewritten. The cleaner design: on `checks accept`, rewrite the pending approval requests of the project with a new state version. Deferred: it needs a same-state transition.

Smaller follow-ups from Part 2:

- `src/engine/command.ts`, `checkEnvironment`: `HOME`, `PATH` and `TMPDIR` reach a command and can appear in its output. They are not credentials.
- `src/cli/format.ts`, `checksView`: the view does not list the files a check protects by naming them in its command.
- `src/engine/command.ts`: a cancel that arrives in the two seconds a run waits for an output held open is not seen, so the run is recorded as completed. No review is recorded for it: the review step sees the changed state version.
- `src/service/decisions.ts`, `grantRevision`: "the request named it" is a substring match on the waiting detail. A deliverable whose warning text happens to occur elsewhere in the detail would count as named.
- `src/engine/registered.ts`, `restingChecks`: every argument that can be read as a path counts as a named file, so a program name such as `lint` protects a file of that name in the project root. Harmless: it refuses more, never less.
- `src/engine/engine.ts`, change proposals: when a proposed change differs from the agreement only by a criterion under a `check:` ID, nothing is proposed and the note goes to the service log only.

- `src/project/checks-file.ts`: `appliesTo` and `dependsOn` are paths, without patterns; a check cannot set environment variables of its own.
- `src/engine/checks.ts`, `takeBaseline`: commands are not run for the baseline, so "already passing before work" is unknown for a command criterion.
- `src/engine/checks.ts`: a proposal-named command without `appliesTo` does not count as reading any deliverable, so the draft can warn "No tool check reads" although the command covers it.
- `src/engine/report.ts`: after a repeated review, `firstDelivery` can show `unverified` or `pending` results that a later review of the same candidate resolved. `candidate` on each review lets a reader tell; the plain report prints it.
- `src/engine/engine.ts`: a judgment that was already pending before this change has no `retry` in its stored command list.
- `src/engine/command.ts`: standard output and standard error are separate pipes, so the order between them, and the output digest of a command that writes to both, can differ between runs.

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

## Results, Part 2

Starting commit `63aa1c1` (the end of Part 1 on this branch). Bun 1.3.11. Pushed and merged at the end (Final state of Part 2).

### Item 6 (D1): review one candidate more than once

Commit `00c0f9a`.

Red first: `test/integration/drill-review-again.test.ts`, "retry after a review that could not check a criterion reviews the same candidate again", is probe 4 as a test. Before the change it failed with the order left in `review` and `UNIQUE constraint failed: reviews.attempt_id` in the service log.

| Check | Result |
|---|---|
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0; 91 pass, 0 fail in 25 files; checkpointer conformance "same results as MemorySaver" |
| Mutation set `review-again` (16) in an isolated copy | 16 of 16 red; the restored copy is green. Report: `mutations/review-again.out` |
| `dispatch-verifier` (fresh context, own migration probes on scratch databases, two mutations reproduced by hand) | PASS; no high or medium finding |

The first mutation run had a survivor: M91, "retry is accepted whatever the order waits for". The test used a closed order, which is refused before the check is reached. The test now uses an order that waits for an approval; M91 is red.

Verifier findings and what was done:

- Low: a reader of a report could not tell a repeated review from rework. Each review now carries `candidate`, the plain report prints "review N of candidate M", and a report stored before the field reads with `candidate: null` (mutations M92–M94).
- Low, recorded in Open items C: `firstDelivery` can show results that a later review of the same candidate resolved; a judgment that was pending before the change has no `retry` in its stored command list.

### Item 7 (proposal 4): a check that runs a command

Commit `5655131`. The committed state was built and tested in an isolated copy (the worktree already held item 8).

Red first:

- `order.approve` on a proposed change that offers only `return` and `cancel` succeeded. The test "a change proposed during the work can add a registered check, and cannot be approved when it names an unregistered one" was red before the fix in `src/service/decisions.ts`.
- With the runner waiting for the output to close (`await child.exited`), the two tests added for the verifier's finding failed: "a run ends when the command ends, also when a process it left behind holds its output" after 20 s with `timedOut: true`, and "a process that left the group cannot hold a run open" at the 30 s test limit.

| Check (in the isolated copy of the committed state) | Result |
|---|---|
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0; 124 pass, 0 fail in 29 files; checkpointer conformance "same results as MemorySaver" |
| `pgrep -x vigivela` afterwards | no process |

Mutation set `command-check`:

- First run, 55 mutations, before the verifier's fixes: 53 red, the restored copy green. M101 did not build: the mutation itself was wrong (a trailing comma inside `void (…)`), and it was rewritten. M102, "intake ignores a check that could not be resolved", survived: the test's proposal held only the unresolved criterion, so the draft was refused for lacking criteria as well. The proposal now has a usable criterion beside it.
- While that run was going, a cleanup command of mine stopped every `sleep` process of this OS user by name, not only the one my test had left. A test of the run that was waiting on a `sleep` at that moment may have been disturbed, so single results of that run are not relied on. `systemctl --user --failed` showed nothing, and both user services were active afterwards.
- The run on the final tree (59 mutations, M155–M158 added for the fixes) is under "Final state" below.

`dispatch-verifier`, first round: FAIL.

- Medium: two criteria that named the same check ran its command twice in one review. Fixed: one run per check and review, shared by the criteria (`runCommandChecks`); drill "a check that several criteria name runs once in a review, and they share its result"; mutation M158.
- Medium: a command that started a process outside its group and exited hung the review past its time limit. Fixed: a run ends when the command ends (`src/engine/command.ts`, `src/executor/process.ts`); mutations M155–M157.
- Low, recorded in Open items C: `HOME`, `PATH` and `TMPDIR` reach a command and can appear in its output.

Second round, the same verifier on the fixed tree: PASS. It ran the gate (138 pass, 0 fail in 31 files), repeated its two probes (one run for two criteria; the hanging command returned in about 2 s) and reproduced M158 by hand. One low finding, recorded in Open items C: a cancel during the two-second wait for an output held open.

### Item 8 (proposal 5): standing checks and protected files

Commit: the one after `5655131` (see the table under "Final state").

Mutation set `standing-check`, first run, 30 mutations, before the verifier's fixes: 30 of 30 red, the restored copy green (`mutations/standing-check.out` is replaced by the final run).

`dispatch-verifier`, first round: FAIL. No finding let a write through.

- Medium: standing checks were attached by an exact path comparison and writes refused by one that ignores letter case and follows links, so a deliverable `SRC/a` or one behind a link got no check and was then refused every write. Fixed: one comparison for both, and `reachOf` for links.
- Medium: a file named inside `--option=path` was not protected, and neither was a directory given as an argument, while the spec said "a file a check's command names". Fixed for `=`; a directory argument stays unprotected on purpose (Working notes), and the spec says so.
- Medium: a draft was compared with the accepted check by its command only, while the spec said a draft cannot be approved after the accepted checks changed. Fixed: a draft is compared in every part it shows; the spec states the two rules (draft, running revision) separately.
- Low: the warnings of a waiting approval request go stale when the accepted checks change. Partly fixed: the approval is refused when a deliverable is something a check now rests on and the request did not say so. The request text is still not rewritten (Open items C).
- Low: a criterion dropped for its `check:` ID was dropped silently. Fixed: the request for approval says so.
- Low: no test or mutation for the gaps above. Added: three unit tests, one drill, two extended drills, mutations M190–M207.

Second round, the same verifier on the fixed tree: PASS. It ran the gate (138 pass, 0 fail in 31 files), repeated its probes, judged the decision on directory arguments sound, compared every added spec sentence with the code and reproduced M190 by hand. Three low findings, recorded in Open items C (a note that only reaches the log, the substring match, a program name read as a file).

### Item 9 (D2): spec text

Two commits: `262618e` (what Part 1 added: the `artifacts_changed` refusal, `baseline`, a missed defect without a criterion) and the spec commit of Part 2 (see "Final state": `retry` on a pending judgment, `candidate`, `vigivela checks`, the paragraph "Checks that run a command", the write guard). The verifier of item 8 compared each added sentence with the code in both rounds; the one sentence it found too wide in the second round was narrowed.

### Final state of Part 2

| Commit | Item |
|---|---|
| `00c0f9a` | 6, review one candidate more than once |
| `262618e` | 9, spec text for Part 1 |
| `5655131` | 7, a check that runs a command |
| `4358597` | 8, standing checks and protected files |
| `2ba35e8` | 9, spec text for Part 2 |
| the commit that adds this table | task file, dispatch table, KB capture |

Run on the final tree (the source of `4358597`):

| Check | Result |
|---|---|
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0; 138 pass, 0 fail in 31 files; checkpointer conformance "same results as MemorySaver" |
| KB lint (`kb-wiki` skill, `scripts/lint.ts`) | 0 errors, 0 warnings, 0 info; 22 pages |
| `pgrep -x vigivela` after the runs | no process |

Failed or pending checks:

- No check failed.
- The mutation runs on the final tree finished after the commit that added this table, each in an isolated copy: `command-check` 59 of 59 red, `standing-check` 48 of 48, `review-again` 16 of 16, `baseline` 24 of 24, `guard` 9 of 9, `observe` 7 of 7; 163 mutations, all red, and the restored copy green each time. Reports: `mutations/<set>.out`. The independent verifiers read earlier reports and reproduced four mutations by hand; they did not run the sets.
- Merged and pushed on 2026-12-12 at the user's request: `develop` was moved forward to this branch (a fast-forward, as earlier work reached `develop`) and pushed. The detached read-only checkout `.worktrees/review-develop` was removed. Before the push the outgoing diff was searched for local paths, addresses, mail and keys, because the repository is public; it holds only test fixtures.
