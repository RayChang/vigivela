---
title: Ladder without a model lessons
summary: Pitfalls found while building block records, the caps and the retry by the service (autonomous delivery stage 2). Each entry names the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, execution, testing]
status: seedling
sources: [tasks/2026-12-12-ladder-without-model/todo.md]
created: 2026-12-12
updated: 2026-12-30
---

# Ladder without a model lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-12-ladder-without-model/todo.md`. The decisions are on [[decisions/autonomous-delivery]].

## A timer set inside a workflow run started a workflow that did nothing

- **Failure mode.** The service schedules its own retry of a failed call with a timer. The timer was set from the step that recorded the failure, which runs inside a LangGraph run. LangGraph carries the context of a run through everything started inside it, a timer included. When the timer fired and started the workflow again, that start was taken for a part of the run that had already finished: it returned at once without entering any step. The order was `queued`, the log said it was resumed, and nothing ever claimed it. No error was raised anywhere.
- **Signal.** Four drills with a 50 ms wait timed out while the drill with a 2 s wait across a restart passed. The difference was where the timer had been set: at a start it is set outside any run. Temporary trace lines showed the workflow's `invoke` returning without the wait step being entered.
- **Tripwire.** `test/integration/drill-ladder.test.ts`: the resume drills wait 50 ms and need the retry to run; "a pending retry survives a restart of the service" fails when the timer is no longer set by the runner. The rule in the code (`kick` in `src/engine/engine.ts`): anything that will start a workflow later is scheduled by the runner after the run returned, never inside a step. Two drills that differ only in timing and disagree point at context, not at logic.

## The test command ran a file that is meant to fail

- **Failure mode.** `bun test test/` does not mean "the tests under `test/`": a positional argument is a substring filter on the path of every test file in the repository. The real-agent experiment had added a stub project under `tasks/…/spike/sample/` whose tests fail by design (the agent's task is to make them pass), and its path contains `test/`. `bun run test` was red from that commit on, with five failures that had nothing to do with the product.
- **Signal.** The first full run on the new branch: failures in a file nobody had touched, with the message `not implemented`.
- **Tripwire.** `bunfig.toml` sets `[test] root = "./test"`. A fixture that contains test files belongs outside the discovery root, or has names the runner does not pick up. After adding any fixture, run the whole suite once, not only the tests of the change.

## A mutation that survives is a missing test or a line too many

- **Failure mode.** Three of the first twenty-three mutation checks passed with the rule switched off. One was a wrong pairing: the drill named for the check could not see the rule, because closing the order repaired what the mutation broke. One was a call that another call made redundant. One was a guard that a second guard covers.
- **Signal.** The mutation run itself. The script first reported that those drills "did not run", because the runner prints no line for a passing test under a name filter; reading its summary showed that they ran and passed.
- **Tripwire.** For each survivor decide which it is and act: a drill was added for the path only the redundant code covered ("no block outlives its order"), the redundant call was removed, and the pair of guards was kept with the reason written down (task file, D18). A mutation script takes its verdict from the exit code, never from the lines printed.

## A wait a timer cannot hold

- **Failure mode.** `setTimeout` takes no wait above 2^31 ms (about 24.8 days) and fires at once when given one. The wait before a retry doubles each time and its ceiling comes from the owner's rules, so it can pass that. The retry would then run at once, and again, each time counted and each time doubling.
- **Signal.** Reading the scheduling code against the range the rules allow, before any drill hit it.
- **Tripwire.** `test/integration/drill-ladder.test.ts`, "a wait longer than a timer can hold is not cut short" (a first wait of about 35 days). The timer is cut to a length it can hold, and the retry checks the time recorded on the block before it acts. Whenever a wait comes from a setting, test the largest value the setting accepts.

## A permission checked when the act was scheduled, not when it was made

- **Failure mode.** The service may retry a failed call by itself only where rules give it that gate and a wall is in force. Both were checked when the retry was scheduled. The retry is kept across a restart, and a restart can change both: a service that came back with the wall off still made the retry it had scheduled before. The same record also carried the promised time inside the stored waiting reason, where it would have stayed after the promise was withdrawn.
- **Signal.** The independent read-only check of the diff, which asked for each automatic act where its permission is read. The restart drill kept the same environment on both sides of the restart, so it could not see it.
- **Tripwire.** `test/integration/drill-ladder.test.ts`, "a retry that was pending is withdrawn when the service comes back without a wall, or when the owner takes the gate back" (it failed with `closed` where `waiting_for_retry` was expected). For every act that is scheduled now and carried out later, read its permission again where it is carried out, and change something across the restart in the drill. Text that states a promise belongs with the record of the promise, so that it goes when the promise goes.

## A finding rated low by reading took the service down in a drill

- **Failure mode.** The loop that arms the service's own retries ran outside the error handling of the runner that calls it. A second reviewer saw that an error there would leave the other retries unarmed and rated it low, because orders are never deleted and the error "cannot happen". With one damaged record (a block that names an order that does not exist) the error was raised at every start, nothing caught it, and the service process ended before it took a request.
- **Signal.** Writing the regression drill before the fix: it expected the second order to stay waiting and found no service to ask.
- **Tripwire.** `test/integration/drill-ladder.test.ts`, "a retry whose record is damaged does not keep the other retries from being made". A loop over records that runs at every start handles each record inside its own error handling and reports a record it cannot handle once. Write the red test for a finding whatever its rating: the rating was made by reading, and the drill is what shows how far the failure reaches.

## A new field met an exact-shape assertion

- **Failure mode.** The brief was first meant to sit on every pending decision. Two existing tests assert the exact keys of a pending decision, one in a drill and one on the stored record, so a stored brief would have changed a public shape that phase 2 fixed.
- **Signal.** Reading the existing drills before writing code (`drill-revision` and `claims.test.ts`).
- **Tripwire.** The brief is computed when the order is read, is never stored, and is attached only to the two kinds of decision that are blocks; the question drill asserts that an approval carries none. Before adding a field to a record, search the tests for an exact-keys assertion on it: it tells whether the addition is additive for the readers that exist.

## See Also

- [[decisions/autonomous-delivery]]
- [[lessons/isolated-work-import]]
- [[lessons/phase-2]]
