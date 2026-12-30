---
title: What real orders showed, and what a call is told
summary: Skills are named and opened when needed, questions have an allowance of their own, a result that is ready is not an order in need, a copy takes short turns, and what a check hides is kept out of every check's output; with the trials behind it.
category: decisions
tags: [decisions, executors, orders, copies]
status: seedling
sources: [tasks/2026-12-28-order-small-faults/design.md, tasks/2026-12-28-order-small-faults/review.md, tasks/2026-12-28-order-small-faults/trials/results.md, tasks/2026-12-26-second-chances/todo.md]
created: 2026-12-28
updated: 2026-12-30
---

# What real orders showed, and what a call is told

What the first real orders showed: that an almost finished one could only be thrown away (0.5.3, 2026-12-26), and eight small faults (0.6.1, design agreed on 2026-12-28).

## A skill is named, and opened when it is needed

Instructions and knowledge go whole into every call. A skill goes in by its name, what it says it is for and its path (`skillToOpen`, `src/engine/projectview.ts`; the words are in `contextSection`, `src/executor/brief.ts`). It stays whole where it does not say what it is for, or where the executor would not find the same text at that path: an order's directory lacks what its owner did not commit.

Tried before it was built in, with Claude Code: in 21 calls the agent opened the two skills that mattered each time and none of the four others, no rule was missed, and an order took about half the tokens. Codex and the model API were not tried. A missed rule in a real order is the thing to look for.

## What a check hides is kept out of every output

Another check can print a hidden file. While any accepted check hides a path, the output of every command check stays with the service and its owner; the worker is told which check failed and how it ended, not what it printed. That is hard on a project with one hidden check, and the only rule that needs no guess about what a program prints.

## A question is not a failed attempt

The first three questions of an order use no attempt, counted apart from the three free requests to change the agreement. The fourth does, so that a worker that only asks comes to an end.

## A request to change the agreement is not one either

In the first real series a right request for two more files was refused, used up an attempt and drove the work into a detour that failed. So the first three requests of an order that hand nothing in use no attempt, granted or not: otherwise one that is granted would cost more than one that is refused (`countAttempts`, `src/engine/claims.ts`).

## An order that is almost done can be finished

That order stood at 33 of 34 criteria when its attempts were used up. Two ways out, both only at the owner's word:

- `vigivela retry --attempts <n>` gives it more, as a new revision with a higher limit and nothing else changed.
- `vigivela submit --from <order>` begins a new order with what a closed one left on its branch. It is never the default: whoever replaces an order may do so because its work is no good. The files taken over are deliverables of the new order, and "Do not touch" of the new one wins over them (`src/engine/going-on.ts`).

A limit on tokens has no such way out yet.

## Ready is not in need

A result that only waits to be merged or taken in is marked `ready` (`isReady`, `src/core/words.ts`), and `needs you` is kept for orders that stand still. `vigivela wait` without an order ends for a ready one only when it is new, or when nothing is at work any more. Where no program tells the owner, placing an order says so, and `doctor` points it out: Vigivela keeps no channel of its own.

## The main line is asked for, and kept

Where it is not plain which branch is the main line, `init` asks and proposes nothing the first time: Enter had taken the wrong one. One that was chosen before stays unless `--main-line` names another; a script without the flag had put `develop` back to `main` without a word. The page lets the owner choose from the local branches.

## A copy takes short turns

Copying and comparing a work copy give others a turn after 25 ms of work (`src/core/pauses.ts`). Files up to 1 MB are copied in one step, larger ones by the system beside the service. Because others now act in between, a copy whose claim has ended is given up, and copying and bringing in take turns for each directory. A copy is not faster for it: 54,000 files still take about 14 seconds, in which the service answers.

## See Also

- [[decisions/orders-under-way]]
- [[decisions/owner-notices]]
- [[decisions/worker-runs-checks]]
- [[decisions/delivering-by-itself]]
- [[delivery/order-lifecycle]]
