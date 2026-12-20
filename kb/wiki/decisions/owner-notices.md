---
title: Telling the owner that an order waits
summary: An order waits for its owner when it is open and its next action is a person's; a command that ends then serves everybody, and a program the owner names is run once for each wait, told only fixed sentences, and can change nothing.
category: decisions
tags: [decisions, notices, setup, recovery]
status: seedling
sources: [tasks/2026-12-20-notify-waiting-owner/spec.md, tasks/2026-12-20-notify-waiting-owner/todo.md, docs/vigivela-implementation-spec.md]
created: 2026-12-20
updated: 2026-12-20
---

# Telling the owner that an order waits

In the Acme pilot an order was worked on for under ten minutes and waited for a person for over four hours, because the owner learned of a wait only by asking. The user agreed to the answer on 2026-12-20. The specification's "Telling the owner" says what holds.

## One meaning of a wait

- An order waits for its owner when it is not closed and its `nextAction.actor` is `person` (`waitsForOwner`, `src/core/words.ts`). The mark in the list, `vigivela wait` and the program all use it; no second list of states exists. Closed orders are named because their next action is a person's too ("Read the closure report").
- One wait is one order at one state version.

## Two ways to learn of it

- **`vigivela wait`** needs nothing set up: it ends when an order waits, so any shell can act on it. It only reads, and it does not start again a service that was stopped.
- **`vigivela-notify-<name>`**, the owner's own program, named with `vigivela setup --notify <name>`. No channel is built in, since the product requires no vendor. Only the machine's owner can name one; a project's files cannot, or a cloned repository could make the service run something.

## What was weighed

- **A look every five seconds, not events.** A wait can begin with no change of the order: the executor is taken away, or a policy accepted withdraws a retry. A list of triggers would miss the next such beginning.
- **Nothing that a request, a model or a person wrote is told.** The program may send it off the machine. Even the status's next action is left out, because it names criteria the executor chose.
- **Saved only after a trial that went through,** because a notice that does not work is otherwise found out by waiting in vain.
- **The record is written before the run and never repeated,** also where the service died in between. A wait told twice was judged worse than one that `vigivela doctor` shows as cut short.
- **The records are no events of the order.** The engine counts events to decide, and the report takes its times from them.

## An order that an error stops

An error the engine does not foresee used to be logged only, and the order went on reading as worked on, so no notice could have seen it. It is now tried once more after five seconds and then blocked (`service_error`) with `retry`, `fail` and `cancel`. Two tries only, because a try after a call that left no record asks the executor again, which costs. See [[lessons/owner-notices]].
