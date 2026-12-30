---
title: Finding a project's checks
summary: "Vigivela proposes a project's checks from its CI and scripts, runs them once at the owner's word and accepts those that pass; why nothing is guessed from words, and how an emptied script is told."
category: decisions
tags: [decisions, acceptance, verification, setup]
status: seedling
sources: [tasks/2026-12-29-find-project-checks/design.md, tasks/2026-12-29-find-project-checks/cove.md, tasks/2026-12-29-find-project-checks/trials/results.md]
created: 2026-12-29
updated: 2026-12-30
---

# Finding a project's checks

An owner who does not write code cannot write `.vigivela/checks.json`, and without it a result is judged by reading alone. The user agreed to the design on 2026-12-29; it was built as 0.7.0. The behavior is in the specification, "Finding the checks" and "A changed script".

## The proof is the run, not the words

What a script holds does not show whether it is harmful: a `build` runs `wrangler deploy --dry-run`, a lint names a directory that sounds like a migration. A first finder that left such scripts out lost the lint of a real project. So the finder proposes by where a command stands (what the CI runs comes first), and the wall is what protects the owner while it is tried: no network, and a tree of its own.

Names and flags are read for something else: whether a command is a check at all. One that by its name or its flags does not end, changes files or cannot fail (`--watch`, `--fix`, `|| true`) is left out and named with the reason (`src/project/find-checks.ts`).

## Tried where an order would run it

A command is tried in a tree made as an order's is. In the owner's own directory one project's format check named 85 files, and in such a tree 1. It sees the files read-only first and gets a copy it may write to only if that failed, so a check that needs to write is told by the trial (`src/engine/trying.ts`).

Between the list and the trying a script may change. The digest of the list the owner saw is compared again before anything runs (`src/service/checks-found.ts`).

## One question for two things

The owner who cannot read code has nothing to add between "may it run" and "use what passed", so both are one yes. It covers the commands on the list only. That is why a checks file nobody accepted stops the finding, and why the file that is accepted is the one Vigivela made and not one read back from the disk. This narrows [[decisions/command-checks]]: accepting is still the owner's, and `init` may now ask for it.

## The whole project, on every order

A check that is left out because an order touched "other" files is how a fault gets through. `appliesTo: ["."]` holds every order to it. The baseline does not count it as reading a deliverable: otherwise an order that nothing looks at would start by itself.

## A failing command is not made a gate

A program cannot tell a fault of the project from something missing on the machine. So a command that failed is only told, or made an order with the check as its criterion and on no other order.

A check that waits for its repair is told by having no paths and by Vigivela's own sentence as its description (`waitsForRepair`, `src/project/found-checks.ts`). Changing those sentences (`SAID`) makes the ones already written into projects look like the owner's.

## An emptied script

A check that runs `bun run test` proves nothing once an order wrote `"test": "true"`, and comparing that one script is not enough, because it calls others and package managers run `pre…` and `post…` scripts by themselves. All scripts are compared, and what differs is a criterion of its own, `check:SCRIPTS`. Two other ways were left:

- `dependsOn: ["package.json"]` sends every order that adds a package to a person.
- A line in the evaluator's request alone would leave no verdict on record, and nobody to ask where there is no evaluator.

## See Also

- [[decisions/command-checks]]
- [[decisions/worker-runs-checks]]
- [[decisions/sandbox-runtime-wall]]
- [[lessons/checks-behind-the-wall]]
