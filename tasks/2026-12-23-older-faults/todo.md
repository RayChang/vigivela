# A fault older than the work is told, and does not return it

The user's word, 2026-12-23: "好，補上舊錯只提醒的規則，用 Mac 重考一次". Branch `feature/evaluator-command-output`. Why: the evaluator, asked to look beyond the criteria, returned sound work for small faults that were in the file before the order (`tasks/2026-12-23-evaluator-command-output/todo.md`, "Live with Codex").

## What is built

- **The file as the order found it** (`src/engine/before.ts`). Before an order first writes or removes a file, the service keeps it under the state directory (`before/<order>/`, mode 600, at most 1 MiB a file). It goes when the order is closed, or at the next start.
- **The evaluator is told what the order changed**: in the list of the candidate, the changed line ranges and where lines were taken out, counted from the start of the order and not from the last attempt.
- **A finding says whether it is older** (`before`). One that is, in a file the service knows was there, is written with the criterion ("There before this work, and not held against it") and in the report. Any other returns the work as before.

## Decisions

- **D1 The evaluator says it, the service bounds it.** Which lines a fault lies in is not enough: a change can break a line it does not touch. So the evaluator judges, and the service refuses "older" for a file the order made or it knows nothing of.
- **D2 A verdict `fail` still returns the work.** What was asked for and is not so is the order's to put right, whoever wrote it.
- **D3 A correction run may not call a finding older** that the first answer did not (`changedByCorrection`).
- **D4 Canary cases say nothing of what was changed**, so there every finding counts, as before.
- An order that was open before the update has nothing kept: every finding counts.
- A change somebody else makes to the file while the order is open is counted as the order's.

## Checklist

- [x] Built, with unit tests and the drill of a returned work extended
- [ ] Verifier (fresh context)
- [ ] Live: the 16 cases as orders that change a file (`live/build.py`), Claude Code and Codex
- [ ] The specification
- [ ] Whole suites on Linux and the Mac
