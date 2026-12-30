---
title: Acceptance guard, baseline and uncovered misses
summary: Additions to acceptance, each with its reason. A person's acceptance is refused when a reviewed file changed; tool criteria run before work as a baseline; a missed defect may name no criterion; a candidate can be reviewed again.
category: decisions
tags: [decisions, acceptance, verification]
aliases: ["acceptance check hardening", baseline]
status: developing
sources: [tasks/2026-12-12-acceptance-check-hardening/todo.md, "https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/"]
created: 2026-12-12
updated: 2026-12-30
---

# Acceptance guard, baseline and uncovered misses

On 2026-12-12 the acceptance mechanism of [[decisions/engine-and-acceptance]] was compared with an article by the Claude Code team on how they verify agent work. The comparison gave 13 proposals; the task file `tasks/2026-12-12-acceptance-check-hardening/todo.md` lists them all with their status. The user chose to build three at once. This page records what those three decided and why. The proposals not built at that date are in that task file's Open items; what is open today is in `tasks/open-items.md`. Later the same day the user decided the open questions; reviewing a candidate again is recorded below, and proposals 4 and 5 are on [[decisions/command-checks]].

## What the comparison found

Four throwaway tests drove the built executable before any change. (Task file, Results, "Probes".)

- A file replaced after the review and before the person's `approve` still closed the order as succeeded. The report named the reviewed digest, and the file on disk had another.
- An order whose only criterion was already true closed as succeeded with no artifacts and a first delivery of 1/1.
- A missed defect could only be recorded against a criterion that had passed. A defect that no criterion covered was refused.
- `retry` after a review blocked on `unverifiable_criteria` left the order in `review` for good. Fixed; see "A candidate can be reviewed again".

The article's points that the mechanism already met: the reviewer is not the author (the service runs tool criteria itself), a result is bound to the bytes it read, and failed work goes back automatically within a limit.

## A person's acceptance applies to the bytes the review read

`approve` on a `judge_criteria` decision first compares every version the latest review recorded with the files on disk: the review's artifact list, and the digest each tool criterion read, which can belong to a file the attempt never published. If one differs or is missing, the decision is refused with `artifacts_changed` (exit 6, HTTP 409). The refusal names each path with the reviewed and the found digest and carries the current state. Nothing is recorded and the order keeps waiting. The person can restore the reviewed version and approve again, `return` the work or `cancel`.

**Why the approval itself does not review again:** a refused decision records nothing. An automatic review inside `approve` would either answer "approved" for an order that was not accepted, or change state on an error. The person asks for the second review with `retry`, which the refusal names.

**Why `return` is not guarded:** returned work gets a new attempt and a new review, so nothing is accepted on the changed files. The rejection stays bound to the versions the person was shown.

**Why the automatic closure is unchanged:** with no human criterion the review closes the order in the same step that read the files. There is no waiting period in which they can change. That is so where results go straight into the project. A result on a branch waits to be taken in, and there the commit fixes its content ([[decisions/order-delivery]]).

## The tool criteria run before work, as a baseline

When a revision is proposed (the first approval, and a change proposed during a run), the service runs that revision's tool criteria on the project as it is. The result is `baseline` on the work order: one result per tool criterion, the IDs that already pass, and the deliverable paths no tool criterion reads. `status` shows it, and the waiting reason names the criteria that already pass, the criteria that cannot be checked as written, and the unread deliverables. The baseline is taken again inside the approval, and that one is kept and copied into the closure report.

**Why:** a criterion that is already true cannot show that the work was done, and a deliverable no check reads gets no machine evidence. The person approving is the one who can act on either, so they are told before they approve.

**Why it warns and does not block:** a criterion that must stay true (a guard) is legitimate. The report keeps the baseline, so a success on criteria that were true before work is visible afterwards.

**Why two moments:** the first is what the person sees while deciding. The second is the last moment before work starts, and the project may have changed while the revision waited.

**Why it lives in the work order JSON:** it is the same kind of fact as `contextVersions`, what the project looked like when the revision was written. Storing it there needs no migration, and the existing trigger that freezes an approved revision freezes the baseline too. Work orders and reports stored earlier read with `baseline: null`. The comparison of two revisions looks only at the agreement fields, so a baseline never makes a proposal look like a material change.

## A candidate can be reviewed again

**Decision (user, D1).** One candidate may have several reviews. Migration 4 rebuilds the `reviews` table without `UNIQUE (attempt_id)` and keeps every row, ID and reference. `retry` after a review blocked on `unverifiable_criteria` reviews the same candidate again once the cause is resolved. A pending human judgment also offers `retry`: it reviews the files as they are now, so a person can accept changed files only after a review has read them.

**Why a rebuild although migrations are additive:** SQLite cannot drop a constraint in place. The user approved the exception. The migration defers foreign key checks to the commit, so it fails and changes nothing unless every reference that held before still holds ([[lessons/acceptance-hardening]]).

**Why every review is kept and the first stays the first delivery:** reviews are evidence. The report's first delivery is the first review of the first candidate, as the spec defines it. Each review names the candidate it read (`candidate`), so a repeated review is not mistaken for rework, and a repeated review counts as a retry, not as a rework.

**Why a second review is a full review:** the tool criteria run again on the current files. A criterion that fails now sends the work back like any failed review.

## A missed defect may name no criterion

`order.observe` accepts a `missed_defect` with `criterionId: null`, meaning that no criterion covered the defect. It is accepted only on an order closed as succeeded and is linked to that order's final review. Naming another review is refused. A `false_rejection` still names its criterion. The record shape did not change.

**Why:** a missed defect on a passed criterion means a check was wrong. A defect outside every criterion means the agreed criteria had a gap, which is the more common miss and the one that should turn into a new criterion or standing check. Both need a record.

**Why only a succeeded order:** an open, failed or cancelled order accepted nothing, so there is no acceptance to mark as a miss.

## Open Questions

- **Resolved** (2026-12-12) May one candidate be reviewed more than once? — [[decisions/acceptance-hardening]]
- **Resolved** (2026-12-12) Where do owner-written checks live so that the executor cannot change them, and who may add a check that runs a command? — [[decisions/command-checks]]
- **Resolved** (2026-12-30) How does a review notice that a protected file was changed outside the mediated write? It is prevented and not noticed: an executor that edits files works in a copy, the import leaves out what the agreement does not deliver, and the wall keeps the project from it — [[decisions/autonomous-delivery]] ("Built: walls"). With the wall off nothing notices it.

## See Also

- [[decisions/command-checks]]
- [[decisions/engine-and-acceptance]]
- [[contracts/order-and-report]]
- [[delivery/task-acceptance]]
- [[lessons/acceptance-hardening]]
