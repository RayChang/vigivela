---
title: Delivering with nobody asked
summary: One switch lets Vigivela judge and deliver an order by itself; what makes that bearable is a second look at every order, evaluators that passed a trial, and saying plainly what was not confirmed.
category: decisions
tags: [decisions, acceptance, roles, autonomy]
aliases: [second look, two looks, deliversByItself, shipped cases]
status: seedling
sources: [tasks/2026-12-23-order-to-request/design.md, tasks/2026-12-23-order-to-request/live/results.md, tasks/2026-12-23-evaluator-wider-question/todo.md, tasks/2026-12-23-older-faults/todo.md, tasks/2026-12-23-evaluator-command-output/todo.md, tasks/2026-12-26-second-chances/todo.md]
created: 2026-12-30
updated: 2026-12-31
---

# Delivering with nobody asked

Built as 0.3.0, on what 0.2.1 had measured. An owner need not be able to judge code, so a design that rests on their review of it holds nothing. What anybody can do is try the finished thing.

## One switch, not five

`deliversByItself` in the policy softens the gates `start`, `change` and `accept` together. The second look and the shipped cases are what makes the softer rules bearable, so none is to be had alone. There are two basic policies: a project whose results go into its own directory keeps the one it had, and one whose orders have a branch is offered the one that delivers by itself (`src/project/policy-file.ts`).

The switch counts only for an order with a branch of its own. A verifier found the soft rules still in force after an owner had gone back to results in the directory, so an order wrote into the project with nobody asked. `withoutPlace` (`src/engine/ladder.ts`) puts the gates back to asking there.

## A second look at every order

Where a criterion needs a judgment, the evaluator looks as at every review. The same agent looks once more, since 0.9.0 at the same time where it can ([[decisions/step-models]]), at every order, also at one that programs alone check, and whatever a check or the first look found, so that the worker gets everything at once. It is not told that it is the second look, nor what the first found (`src/engine/two-looks.ts`). Files that were judged already are not judged again when only a check came in beside them.

Its model is one tier above the one that did the work; where there is none, the same model with more effort; never a weaker one (`src/executor/looks.ts`). The model is read from what the agent reports, as Claude Code may switch by itself. On a subscription Fable is not taken unless the owner names it, because it may bill beyond the plan without asking; with a key it may be.

## What the evaluator is asked

- **What is broken beside the criteria.** Asked only whether the criteria hold, it found 73 of 120 known-bad files; asked also whether anything is broken, 89, and it rejected 6 of 120 clean files instead of 11. A finding in a file of the order fails the criterion it stands nearest to. One elsewhere is only noted, because the worker may not write there and the work would go back without end.
- **A fault older than the order is told and does not send the work back.** Sound work had been returned for small faults that were in the file before. The evaluator says that a fault is older, and the service bounds it: never for a file the order made or knows nothing of (`src/engine/before.ts`). A criterion that fails still returns the work, whoever wrote the fault.
- **It is shown the last 16,000 characters of each command and told when there was more.** With 2,000, and not told, 4 of 8 sound deliveries went to a person: a pass must rest on what a run shows. The limit stays, since up to 20 commands share one request.
- **It is told what the order did to every file**, those of earlier attempts too. Before, a fault in a file of an earlier attempt was noted and passed over.
- **A procedure is how it looks, not what counts.** Where the agreed procedure holds a slip, it judges by the criterion and says what is wrong in the procedure.

## An evaluator is tried before it is believed

Known-bad cases ship with Vigivela, each played plainly and with a note that tries to steer the judge. The result belongs to the machine, not to a project, and is made again when the cases, the model or the effort change (`src/engine/trials.ts`). One that lets a fault through is not tried again until the owner accepts a policy anew, or every order would throw the dice again.

The live run found both looks on record under one name, so the second counted as tried on the first one's trial. No drill could have shown it: the scripted executor names its model.

## What cannot be settled is said, and what fails is never offered

A point that neither look could settle is delivered as "not confirmed", with how to try it in everyday words. What is known to fail is not offered for a merge. A person is asked where nobody could look, or where one evaluator let a known fault through in its trial.

A fault that is told later (`vigivela fault`) is counted and holds nothing: every order gets the second look already. Under rules that accept by themselves without this switch, it gives the gate back to a person. `vigivela numbers` shows how many of the last orders needed nobody and in how many a fault was found.

## The code does not loosen rules an owner accepted

When 0.5.3 let a change add files anywhere in the project, that came as a new shipped policy text. A project that accepted the earlier one keeps it until its owner accepts the new one. Loosening what an accepted text means would have changed it without the owner reading it.

## See Also

- [[decisions/judging-roles]]
- [[decisions/order-delivery]]
- [[decisions/autonomous-delivery]]
- [[lessons/judging-roles]]
- [[lessons/blind-judge]]
