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
- An order that was open before the update: in a file it had written by then, every finding counts.
- A file reached by two names (a linked directory) is kept once, by where the write lands. Two names that differ only in case may be one file or two, so of neither anything is taken as older.
- A change somebody else makes to the file while the order is open is counted as the order's.

## Checklist

- [x] Built, with unit tests and the drill of a returned work extended
- [x] First verifier round: FAIL, three ways in which a fault of the order could be taken for an older one (two names for one file, text that is not UTF-8, an order open before the update), and "older" was taken without the changed lines having been told. All four closed.
- [x] Second verifier round: PASS. Its remark that a correction run could move the mark from one finding to another is closed; a copy that fails together with a crash before the write is recorded stays open (both at once are needed)
- [x] Live: the 16 cases as orders that change a file (`live/build.py`), Claude Code and Codex
- [x] The specification: this rule and the correction run of a role
- [x] Whole suites at `885f172`: Linux 1508 pass, 25 skip, 0 fail, 283.73 s; Mac 1483 pass, 50 skip, 0 fail, 146.87 s; both exit 0

## Live with Codex, 2026-12-23

The 16 cases as orders that fill in one function of a file that is there (`live/codex.jsonl`, 35k tokens an order). Bad: 8 of 8 returned, each for the planted fault. Clean: 6 allowed, 2 returned (9390: a criterion lists eight names and the new line lets one more family through; 6347: a criterion read to the letter against lines older than the work, a verdict `fail`, so D2).

What this does not show: before the rule 5 of the 8 clean ones were returned, but those orders wrote the whole file, so the smaller task has its part in the difference. No finding was marked as older in any answer, so that path has run only in the tests.

## Live with Claude Code, 2026-12-23

The same 16 (`live/claude.jsonl`, 68k tokens an order; the plan's 5-hour limit came after 11, the other 5 followed once it was reset). Bad: 8 of 8 returned, each for the planted fault. Clean: 5 allowed, 3 to a person (the criterion asks for behaviour no run had shown), none returned. No finding was marked as older here either.
