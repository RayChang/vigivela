---
title: Policy and rules lessons
summary: Pitfalls found while building the policy file, admission and change by rule, the ceilings and shadow mode (autonomous delivery stage 3). Each entry names the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, authorization, testing]
status: seedling
sources: [tasks/2026-12-12-policy-and-rules/todo.md, tasks/2026-12-21-accept-new-basic-policy/todo.md]
created: 2026-12-12
updated: 2026-12-30
---

# Policy and rules lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-12-policy-and-rules/todo.md`. The decisions are on [[decisions/autonomous-delivery]].

## Three drills timed out, and each cause was in the drill

- **Failure mode.** Three new drills ended with "Timed out … waiting for closure". The causes were three different mistakes in the drills, none in the code under test. A standing check tested one file (`docs/a.md`) while other orders in the same drill delivered other files, so their reviews failed. An attempt limit of 2 was used up by two change requests, because a change request used an attempt then. A scripted scenario had no step for the second call of a revision after a returned change, because the n-th call uses step n.
- **Signal.** The timeout itself says only what was waited for. A throwaway test outside the repository that ran the same scenario and printed the order's status and events showed the real stop in each case within minutes.
- **Tripwire.** When a drill times out waiting for a state, read the order's status and events before reading the code: the stop is recorded there. In fixtures, a standing check tests what every order of the drill delivers (`test -d docs`, not one file). What counts against the attempt limit is read from `countAttempts` (`src/engine/claims.ts`) and not remembered; `test/integration/drill-revision.test.ts`, "attempt limits count across revisions, and a request for another agreement uses none of them", fails if the rule changes.
  > **Status: Outdated** (2026-12-30) — was: a drill that requests n changes needs `maxAttempts` of at least n + 1; now: the first three requests that hand nothing in use no attempt, since 0.5.3.

## An expectation was written before the rule it rested on was read

- **Failure mode.** A drill expected the service to refuse a widening because "no check reads the added deliverable", in a project whose standing check applies to the whole folder. The baseline counts such a check as reading everything in the folder, so the change was allowed. The drill's expectation contradicted a rule that already existed.
- **Signal.** The drill received a new revision where it waited for a pending decision.
- **Tripwire.** `test/unit/baseline.test.ts`, "a deliverable is read by a check that names it or a file under it, and by nothing else", and `test/unit/policy.test.ts`, "a change inside the structure is still a person's at the floor, beyond the bounds, past a cap, or when what is added cannot be checked". The rule is decision P20 of the task file. Since 0.7.0 a check of the whole project is passed over: it does not show that it reads a certain file (`src/engine/checks.ts`).

## A table of refusals covered only the refusals the author remembered

- **Failure mode.** The parser of the policy file has more than twenty refusals. The unit test listed them in a table, written from memory of the parser, and two had no row: an unknown gate name and a rule ID used twice. The same happened in two other places tested by a list of cases. The verdict function had no case for an order that had spent more than its limit (it gives nothing back to the day's ceiling). Two counting queries in the store had no assertion on their edge: agreement is counted only for conclusions in `shadow`, and an order counts once however many records of its start there are.
- **Signal.** The mutation run: 6 of 110 single changes passed every test. All 35 changes to the engine, the service and the report were caught by the drills. Every survivor was in code tested by a list of cases: the parser, the verdict function, the counting queries.
- **Tripwire.** For a parser, write the table of refusals from the code, one row for each call that refuses, not from the specification; for a boundary, one case on each side. The five assertions are in `test/unit/policy.test.ts`, and a second run of those five changes was caught. The sixth survivor was a guard the path normalizer already makes; it was removed (the stage 2 lesson again: a mutation that survives is a missing test or a line too many, [[lessons/ladder-without-model]]).

## A run that edits source in the background must be able to prove it left nothing behind

- **Failure mode.** The mutation script changes one source line at a time and restores it. The session was about to end while the script was still running; had it been interrupted between a change and its restore, a deliberately broken rule would have stayed in the working tree, in a file full of other uncommitted work, with nothing to say which line it was.
- **Signal.** Writing the handoff: "nothing is committed" and "a script is still editing these files" were true at the same time.
- **Tripwire.** Such a script restores in `finally` and has a way to check that every original line is found exactly once and no changed line is found; that check runs after every run and before any commit. (The script of this stage was not kept in the repository.) Better still: commit the work under test before starting a run that edits it, so `git diff` shows a leftover.

## A scripted order that widens twice took its first step again at its third revision

- **Failure mode.** A drill's order was to widen at revision 1, widen again at revision 2 and deliver at revision 3, written as three steps in a row, one per call of the order. The scripted executor counts its steps again for each revision (`list[request.attempt - 1]` in `src/executor/scripted.ts`, where the attempt is the revision's): revision 2's first call took step 1 and revision 3's took step 1 again, which asked for the narrower agreement of revision 2, and the service sent that to a person ("It removes or alters a deliverable of the agreement"). The comment beside the worker of `drill-basic-policy-roles`, "the attempts of an order are counted over all its revisions", is about the budget's attempts, not the script's steps, and was read as the second.
- **Signal.** The drill's wait for closure timed out, and its diagnostic printed the order at revision 3 with a change to revision 4 pending and that reason (2026-12-21, `tasks/2026-12-21-accept-new-basic-policy/todo.md`).
- **Tripwire.** An order whose work runs at more than one revision picks each revision's step with `when: { revision }`, as criterion 4 of `drill-basic-policy-roles` does; the header of `src/executor/scripted.ts` says it: "The n-th intake (or execute) call for an order revision uses step n". The drill asserts the closing revision (3) and each conclusion with its digest, so a step taken at the wrong revision fails it.
