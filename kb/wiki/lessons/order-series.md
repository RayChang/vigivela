---
title: Order series lessons
summary: Pitfalls found where the results of several orders are put on top of each other, each with its signal and a tripwire.
category: lessons
tags: [lessons, orders, git]
status: seedling
sources: [tasks/2026-12-25-order-series/todo.md, tasks/2026-12-25-order-relations/todo.md]
created: 2026-12-30
updated: 2026-12-30
---

# Order series lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The sources are the task files named in the frontmatter.

## Git followed a rename, and the other order's file was gone

- **Failure mode.** One order moved a file and another changed it. Putting the second on top of the first, git followed the rename, and where the two did not fit together the other order's change went with the old name.
- **Signal.** A trial by hand, after the verifiers had passed it.
- **Tripwire.** `putOnto` (`src/engine/repository.ts`) asks for `no-renames` and names the `recursive` strategy, because the usual one of git 2.34 does not hear the option. `test/unit/repository.test.ts`, "where a file of one order lies where the other has a directory, or one moved what the other changed, the other one's stays and is named".

## Points were called confirmed that a later order may have undone

- **Failure mode.** The request listed what had passed in each order as confirmed, although a later order may have changed those files. The points of an order that had found everything there already were dropped when it was the first of the series.
- **Signal.** The verifiers of the series.
- **Tripwire.** `test/unit/earlier.test.ts`, "what held once is named where nothing looked at it after a later order may have changed it" and "a point counts from the orders since the last merge that the work stands on, and from one that found everything there".

## See Also

- [[decisions/order-series]]
- [[lessons/sending-results]]
