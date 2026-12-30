---
title: Acceptance hardening lessons
summary: Pitfalls found while comparing acceptance with an outside verification practice, closing three gaps and adding checks that run a command. Each entry names the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, acceptance, testing]
status: seedling
sources: [tasks/2026-12-12-acceptance-check-hardening/todo.md, tasks/2026-12-12-autonomous-delivery-design/todo.md]
created: 2026-12-12
updated: 2026-12-30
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
- **Tripwire.** `test/integration/drill-review-again.test.ts`. The rule from [[lessons/phase-2]], "one test per command of each pending decision", applies to every block reason as well: for each `blockOrder` call, run each command it offers. Before designing on top of an assumption about stored state, test the assumption against the built executable.

## An unanchored exclude emptied the copy used for mutation runs

- **Failure mode.** The copy of the worktree for mutation runs was made with `rsync --exclude dist`. That pattern matches a `dist` directory at any depth, so it removed the built files inside `node_modules` packages and the copy could not build.
- **Signal.** The mutation script first builds and tests the unmutated copy and stops if either fails. It stopped with "pristine build failed" and reported no mutation.
- **Tripwire.** Anchor the patterns (`--exclude /dist --exclude /.git`). Keep the script's first step: a green build and green tests on the unmutated copy, and a green run again after restoring. Without it, every mutation would have looked "red" for the wrong reason.

## The list of offered commands did not bind the handler

- **Failure mode.** A proposed change that could not be approved was offered with `return` and `cancel` only. The `approve` handler never looked at that list: it checked only whether the draft lacked a field. A draft that had silently lost one criterion (it named a check nobody registered) lacked nothing, so `approve` went through.
- **Signal.** A new test that sent `approve` to a decision that did not offer it. It was written because the new refusal reason was the first one that left the draft dispatchable.
- **Tripwire.** `test/integration/drill-command-check.test.ts`, "a change proposed during the work…". A pending decision's `commands` list is a promise to the client; each handler must refuse a command the list does not offer, and each new reason for leaving a command out needs a test that sends that command anyway.

## Rebuilding a table that other tables reference

- **Failure mode.** With foreign keys on, `DROP TABLE reviews` counts as deleting every row, and the rows of `criterion_results` and `observations` that reference them make the drop fail, or, with enforcement switched off, the migration could commit with dangling references.
- **Signal.** A scratch script on a copy of a real database before the migration was written.
- **Tripwire.** `test/unit/database.test.ts`, "a version 3 database keeps every review…". Inside the migration's transaction set `PRAGMA defer_foreign_keys = ON`, copy the rows, drop, recreate and copy back. The commit then fails unless every reference holds again, and the pragma resets itself at commit. Do not use `PRAGMA foreign_keys = OFF`: it is ignored inside a transaction and gives no check at the end.

## A mutation that only a refused-earlier case covered

- **Failure mode.** The test "retry is refused where the order does not wait for one" used a closed order. A closed order is refused before the code under test is reached, so removing the check changed nothing and the mutation survived.
- **Signal.** The mutation run: 12 of 13 red.
- **Tripwire.** For a refusal, test an order that reaches the check: open, waiting for another decision. Run the mutation set; a survivor is a missing test, not a wrong mutation.

## Waiting for the output of a process is not waiting for the process

- **Failure mode.** The runner of a check awaited the `close` event, which comes when the output pipes close. A command that started a process outside its group and exited left the pipes open: the group was empty, so stopping it at the time limit signalled nobody, and the run never returned.
- **Signal.** The independent verifier's probe: `sh -c 'setsid sleep 20 & exit 0'` with a one-second limit was still hanging after eight seconds.
- **Tripwire.** `test/unit/command.test.ts`, "a process that left the group cannot hold a run open" and "a run ends when the command ends…". Wait for `exit`, stop the group, then give the output a bounded time to close. When a wait has a time limit, ask what the limit acts on, and whether that thing can already be gone.

## Two comparisons of the same paths

- **Failure mode.** Standing checks were attached by an exact path comparison, and writes were refused by one that ignores letter case and follows links. A deliverable `SRC/a` got no check and was then refused every write, and proposing the same path again could not add the check.
- **Signal.** The independent verifier ran both functions on the same paths and compared the answers.
- **Tripwire.** `test/unit/protected-paths.test.ts`, "a check stands for an order when one of its paths overlaps a deliverable" (the `SRC`, link and project-root cases). When two rules must agree about the same thing, give them one comparison, and test the pair on inputs where a naive and a careful comparison differ.

## A mutation that survived behind another condition

- **Failure mode.** The mutation "intake ignores a check that could not be resolved" survived. The test's proposal had only the unresolved criterion, so the draft was also refused for having no criteria, and the message still named the check.
- **Signal.** The mutation run: 53 of 55 red, one survivor, one mutation that did not build.
- **Tripwire.** The proposal in "an executor cannot bring its own command…" now has a usable criterion beside the unresolved one. When a test asserts a refusal, make everything else about the input acceptable, so that only the condition under test can refuse it. A mutation that does not build proves nothing: fix the mutation.

## A cleanup by process name reached past the test

- **Failure mode.** To remove a `sleep` that a failed test run had left, a cleanup command stopped every `sleep` process of the OS user by name. A mutation run in another copy was using `sleep` in its tests at that moment, and other programs of the user could have been waiting on one.
- **Signal.** Noticed right after the command; `systemctl --user --failed` and the service states were checked, and the mutation run was repeated on the final tree.
- **Tripwire.** Stop a process by the PID that was recorded when it was started, as the tests do (`started`, `pidIn`). Never by name. A leftover whose PID is unknown is left to end by itself.

## Output from two pipes has no fixed order

- **Failure mode.** A test expected a command's standard output and standard error in the order the command wrote them. They arrive through separate pipes, so the order, and with it the digest of the output, can differ between runs.
- **Signal.** The test failed on its first run with the two lines swapped.
- **Tripwire.** `test/unit/command.test.ts` asserts what each stream carried, not the order between them. The stored digest is the digest of what arrived, in the order it arrived; do not compare it between runs of a command that writes to both streams.

## A design changed rules of the spec without naming them

- **Failure mode.** The first draft of the autonomous delivery design called its changes additive. It contradicted several sentences of the spec (design §14.1 lists them) and the reading of PRD R10 ("Increased permissions or budget and relaxed criteria require independent authorization"), and three of its contract changes were not additive: a new value of a single-literal field, a new key of a record keyed by every phase, and new counts in a summary.
- **Signal.** An independent reader who checked the draft against the spec, the PRD and the contracts, not against the draft's own description of itself.
- **Tripwire.** A design that changes behavior carries a table of the maintained sentences it changes, each with the proposed wording (design §14.1). Before the review, search the spec and the PRD for the rules the design touches: `waits for a person`, `stays pending`, `only`, `independent authorization`.

## A control read a value written by the party it controls

- **Failure mode.** In the same draft the worker set the mark "this criterion needs a person", chose the kind of block that decides who is asked, and its prose reached the arbiter inside the text of a proposed change. A policy could also switch off one item of the list that was described as impossible to switch off.
- **Signal.** The same review, asking of every gate: who writes the value this decision reads?
- **Tripwire.** For each input of a gate, name its writer; a value written by an executor is a claim and only routes toward a person, never away from one. `test/unit/roles.test.ts`, "the arbiter request has no field for text an executor wrote".

## A guard was dropped because a newer mechanism seemed to cover it

- **Failure mode.** The draft removed the step of the write guard that refuses a path under a standing check the approved revision does not carry, on the ground that strict scope at import covers it. It does not: the owner can accept a new standing check after the approval, and the deliverable is then inside the scope and outside the check.
- **Signal.** The same review, which walked the order of events (approve, then `checks accept`, then write) instead of comparing the two rules as written.
- **Tripwire.** Before removing a guard, list the events that can happen between the decision it protects and the write, and keep a drill for each. `test/integration/drill-import-scope.test.ts`, "a path under a standing check that the owner accepted after the approval is brought in, and the check is run on it".
  > **Status: Outdated** (2026-12-30) — was: such a path is left out at import; now: an order whose work is not done takes the new check over, so the file is brought in and the check runs on it (0.6.2, [[decisions/orders-under-way]]).

## See Also

- [[lessons/phase-2]]
- [[decisions/command-checks]]
- [[decisions/acceptance-hardening]]
