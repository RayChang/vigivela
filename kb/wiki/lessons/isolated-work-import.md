---
title: Work copy and import lessons
summary: Pitfalls found while building the work copy and the import with strict scope. Each entry names the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, execution, testing]
status: seedling
sources: [tasks/2026-12-12-isolated-work-and-import/todo.md]
created: 2026-12-12
updated: 2026-12-12
---

# Work copy and import lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-12-isolated-work-and-import/todo.md`. The decisions are on [[decisions/autonomous-delivery]].

## A step caught only the errors it had named

- **Failure mode.** The import caught the service's own error type (a claim that ended) and let everything else pass through. The work copy is written by the executor, so the executor decides which file system errors the service meets there: a directory closed to everyone made the comparison and the removal of the copy throw a plain error. The runner only logged it. The order stayed `running` with an active claim, and each restart repeated the same import on the same copy, so the order was stuck for good.
- **Signal.** An independent read-only check of the diff, which asked for each call that touches the copy what happens when it fails. No test had an executor that damaged its own copy.
- **Tripwire.** `test/integration/drill-import-scope.test.ts`, "a directory the executor made unreadable…" and "an import that fails part of the way…"; `test/unit/workcopy.test.ts`, "a directory of the copy that cannot be read…". For every step that reads something another party wrote, name what the order's state is after any error, not only after the errors the step expects. A step that can throw between "claimed" and "applied" needs an end that a person can see.

## A removal was inferred from what could not be seen

- **Failure mode.** A fix that only caught the error and went on would have reported every project file under an unreadable directory as removed by the executor, because the comparison did not find them. Inside the deliverables that removal would have been applied to the project.
- **Signal.** Writing the unit test for the unreadable directory: it locked a directory that held project files, and the expected list of deletions had to be written down.
- **Tripwire.** The same unit test asserts `deleted` is empty. "Not found" and "could not look" are different results; a comparison that cannot look must say so and conclude nothing.

## Two writes that only mean something together

- **Failure mode.** The fix above recorded the import, dropped the copy, and then blocked the order in a second write. A service stopped between the two would find, at its restart, a response and no copy, which is exactly what a finished import looks like. It would have reviewed the partial candidate, and a criterion that the first file alone satisfies would have closed the order as succeeded.
- **Signal.** The second independent check, which walked the restart from each point between two writes.
- **Tripwire.** `test/integration/drill-import-scope.test.ts`, "a service stopped hard right after an import broke off…" (it failed with `closed` where `blocked` was expected). When recovery tells states apart by what is on disk and in the record, list what each state leaves behind, and put every write that separates two states in one transaction.

## A whole-row comparison in a migration test

- **Failure mode.** The test that opens an older database compared whole rows with the rows before the migration, so any added column failed it, and the failure said nothing about whether earlier data changed.
- **Signal.** The full suite after adding one nullable column.
- **Tripwire.** `test/unit/database.test.ts` now compares each earlier column and requires each added column to be empty. A migration test states both halves: what must stay, and what the new part starts as.

## See Also

- [[decisions/autonomous-delivery]]
- [[lessons/acceptance-hardening]]
- [[lessons/phase-2]]
