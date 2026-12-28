---
title: The worker runs the project's checks
summary: While it works the agent may have the accepted checks run by name, behind a second wall the service starts; how the request travels, what of version control it can read, and what trials showed about finding every fault in one round.
category: decisions
tags: [decisions, executors, containment, review]
status: seedling
sources: [tasks/2026-12-27-worker-runs-checks/design.md, tasks/2026-12-27-worker-runs-checks/cove.md, tasks/2026-12-27-worker-runs-checks/trials/results.md]
created: 2026-12-28
updated: 2026-12-28
---

# The worker runs the project's checks

In eight real orders 9 of 14 attempts did not end in an accepted result, 3 of them for something a check of the project shows. The agent could not try its own work. The user agreed to the design on 2026-12-28; it was built as 0.6.0.

## Only accepted checks, by name

The command comes from the accepted check set, as at a review, so nothing new needs the owner's consent. Any command, and installing packages, were decided for in principle on 2026-12-23 and left out here: the failures seen were all in what the checks show.

## How the request travels

The agent asks on its own standard input and output, and the service, outside, runs the command behind a wall of its own. No wall gets an opening ([[decisions/sandbox-runtime-wall]]).

- **Claude Code** is served a tool over its control protocol (`--input-format stream-json`, a server of the kind `sdk`). Its documents describe that protocol as a part of the Agent SDK only, and the program updates itself, so the service looks at the first line of the stream: where the tool is not named there, the work goes on without it, and the report and `doctor` say so. The way around, should it go away, is the Agent SDK.
- **Codex CLI and the model API** have one more function beside those they had.
- The result can come before the service holds the program's input. An input that is left open then keeps the program alive until the call's limit (`src/executor/claude-code.ts`; `test/unit/claude-code.test.ts` shows it).

## Version control is lent for a run

A check that asks git fails in a plain work copy and passes at the review, so the worker would chase a fault that is not there. The worktree's `.git` file is written into the copy just before a run and taken out after it, and only the wall of the command shows the metadata. Where any accepted check hides a path the metadata stays out, because `git show` prints a hidden file that is committed; the worker is told.

The agent has no tool for the history, but a check runs what the agent wrote, its tests included, so what a run prints of the history can reach the agent and its model. The same holds at a review, for the shorter end of the output that goes back with a failure. Whoever has something in the history that no model may see hides a path, or takes it out of the history.

## Every fault in one round

Both looks are made also where a check or the first look found a fault. A question that asks for every fault was tried and dropped: it found no more. A second look that did not know of the first did: together they named both known faults of a real delivery in 7 of 9 pairs, one look alone in 1 of 3.

## Ran, or only read

The evaluator says of each verdict which it was, and the service takes "ran" only where a cited run started more than a program that prints files (`src/engine/run-kind.ts`). The service so makes the word more careful and never less. It cannot catch everything: where an evaluator prints a file with an interpreter and says it ran the work, its word stands.
