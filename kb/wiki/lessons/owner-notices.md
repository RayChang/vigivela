---
title: Owner notices lessons
summary: Pitfalls found while telling the owner of a waiting order and handing them one that an error stopped, each with its signal and a tripwire.
category: lessons
tags: [lessons, notices, recovery, testing]
status: seedling
sources: [tasks/2026-12-20-notify-waiting-owner/spec.md, tasks/2026-12-20-notify-waiting-owner/todo.md]
created: 2026-12-20
updated: 2026-12-30
---

# Owner notices lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The design is on [[decisions/owner-notices]].

## Errors of two different steps were counted as two in a row

- **Failure mode.** One count for each order stood for "the same error twice". The work failed once and passed at its second try; then the review of the same run failed once, and the order was blocked with the sentence that the review had stopped twice.
- **Signal.** A drill in which every step fails exactly once expected the order to close and found it blocked.
- **Tripwire.** The count is kept for each step (`runErrors`), and that drill stays in `test/integration/drill-service-error.test.ts`. A sentence that states a number is tested where the number is wrong by one.

## An order decided before its pause was on record paused for good

- **Failure mode.** An order is first set to wait and then the workflow pauses. When the owner decided between the two (or an error fell there), the workflow paused on an order that waited for nothing, and nothing ever woke it, not even a restart.
- **Signal.** The drill of an error at the moment of waiting: the approval was accepted and the order never moved.
- **Tripwire.** `waitNode` pauses only where the order's state still is one that waits. Where a state and the act that belongs to it are written apart, a drill puts a fault between them.

## A public record grew and its contract test was not run

- **Failure mode.** A field was added to two public records, and the tests run before the commit were those of the code around it. The contract tests failed only in the whole suite, on both machines, about forty minutes later.
- **Signal.** `test/contract/machine-settings.test.ts` and `setup.test.ts`: one key more than listed.
- **Tripwire.** A change of `src/core/contracts.ts` or `src/core/protocol.ts` runs `bun run build && bun test --timeout 30000 test/contract/` before the commit. The build comes first because a test that starts the program refuses one older than `src/`.

## The block closed one kind of open call and not the other

- **Failure mode.** Blocking an order after an error ended the open attempt and left a role's call open, so what it used was never said to be unknown; the attempt's work copy stayed on disk until the order closed.
- **Signal.** A verifier in a fresh context listed every record that a run can leave open and compared it with what the block closes. No test had failed.
- **Tripwire.** A new way to end a run is compared with what a restart settles: attempts, role calls, open writes, work copies, processes. The fault point `role_error` and a work copy drill cover it.
