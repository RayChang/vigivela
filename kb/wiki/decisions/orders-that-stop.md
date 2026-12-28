---
title: What real orders showed, and what a call is told
summary: Skills are named and opened when needed, questions have an allowance of their own, a result that is ready is not an order in need, a copy takes short turns, and what a check hides is kept out of every check's output; with the trials behind it.
category: decisions
tags: [decisions, executors, orders, copies]
status: seedling
sources: [tasks/2026-12-28-order-small-faults/design.md, tasks/2026-12-28-order-small-faults/review.md, tasks/2026-12-28-order-small-faults/trials/results.md]
created: 2026-12-28
updated: 2026-12-28
---

# What real orders showed, and what a call is told

Eight small faults that the first real orders showed. The user agreed to the design on 2026-12-28; it was built as 0.6.1.

## A skill is named, and opened when it is needed

Instructions and knowledge go whole into every call. A skill goes in by its name, what it says it is for and its path (`skillToOpen`, `src/engine/projectview.ts`; the words are in `contextSection`, `src/executor/brief.ts`). It stays whole where it does not say what it is for, or where the executor would not find the same text at that path: an order's directory lacks what its owner did not commit.

Tried before it was built in, with Claude Code: in 21 calls the agent opened the two skills that mattered each time and none of the four others, no rule was missed, and an order took about half the tokens. Codex and the model API were not tried. A missed rule in a real order is the thing to look for.

## What a check hides is kept out of every output

Another check can print a hidden file. While any accepted check hides a path, the output of every command check stays with the service and its owner; the worker is told which check failed and how it ended, not what it printed. That is hard on a project with one hidden check, and the only rule that needs no guess about what a program prints.

## A question is not a failed attempt

The first three questions of an order use no attempt, counted apart from the three free requests to change the agreement. The fourth does, so that a worker that only asks comes to an end.

## Ready is not in need

A result that only waits to be merged is marked `ready`, and `needs you` is kept for orders that stand still. `vigivela wait` without an order ends for a ready one only when it is new, or when nothing is at work any more. Where no program tells the owner, placing an order says so, and `doctor` points it out: Vigivela keeps no channel of its own.

## A copy takes short turns

Copying and comparing a work copy give others a turn after 25 ms of work (`src/core/pauses.ts`). Files up to 1 MB are copied in one step, larger ones by the system beside the service. Because others now act in between, a copy whose claim has ended is given up, and copying and bringing in take turns for each directory. A copy is not faster for it: 54,000 files still take about 14 seconds, in which the service answers.
