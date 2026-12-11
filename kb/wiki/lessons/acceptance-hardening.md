---
title: Acceptance hardening lessons
summary: Pitfalls found while comparing acceptance with an outside verification practice and closing three gaps. Each entry names the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, acceptance, testing]
status: seedling
sources: [tasks/2026-12-12-acceptance-check-hardening/todo.md]
created: 2026-12-12
updated: 2026-12-12
---

# Acceptance hardening lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-12-acceptance-check-hardening/todo.md`. The decisions are on [[decisions/acceptance-hardening]].

## A judgment was bound to a version only in the record

- **Failure mode.** The report said a person accepted `note.md` at the reviewed digest. The code recorded that digest but never compared it with the file when the person approved, so a file replaced in between was accepted under the old digest.
- **Signal.** A throwaway test that replaced the file between the judgment request and `approve`, then compared the digest in the report with the digest on disk.
- **Tripwire.** `test/integration/drill-stale-acceptance.test.ts`. When a record claims "decided on version X", look for the comparison that makes it true at the moment of the decision, and test it by changing the file in the gap.

## Passing checks were counted without asking what they could show

- **Failure mode.** A criterion that was true before any work passed at review, and the order closed as succeeded with no artifacts and a perfect first delivery.
- **Signal.** A throwaway test with the file already present and an executor that published nothing.
- **Tripwire.** `test/integration/drill-baseline.test.ts`, "when every tool criterion already passes". For any check, ask what its result would have been before the work. A check that cannot fail on the starting state is evidence of nothing.

## A command offered to the person was never run in a test

- **Failure mode.** A review blocked on `unverifiable_criteria` offers `retry`. The retry reviews the same attempt again, the second review row violates `UNIQUE (attempt_id)`, and the order stays in `review` with an engine error in the log. No test ran that command from that block.
- **Signal.** A throwaway test written to learn whether a candidate could be reviewed twice, before designing a feature that would have depended on it.
- **Tripwire.** Not in place yet: the fix waits for a decision (the Open Questions on [[decisions/acceptance-hardening]]). The rule from [[lessons/phase-2]], "one test per command of each pending decision", applies to every block reason as well: for each `blockOrder` call, run each command it offers. Before designing on top of an assumption about stored state, test the assumption against the built executable.

## An unanchored exclude emptied the copy used for mutation runs

- **Failure mode.** The copy of the worktree for mutation runs was made with `rsync --exclude dist`. That pattern matches a `dist` directory at any depth, so it removed the built files inside `node_modules` packages and the copy could not build.
- **Signal.** The mutation script first builds and tests the unmutated copy and stops if either fails. It stopped with "pristine build failed" and reported no mutation.
- **Tripwire.** Anchor the patterns (`--exclude /dist --exclude /.git`). Keep the script's first step: a green build and green tests on the unmutated copy, and a green run again after restoring. Without it, every mutation would have looked "red" for the wrong reason.

## See Also

- [[lessons/phase-2]]
- [[decisions/acceptance-hardening]]
