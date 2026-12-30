---
title: Orders that belong together
summary: Orders of one feature say what they depend on, may be worked at the same time, and come out as one line of commits and one request; why no directory is shared, no merge commit is made and earlier points are checked again each time.
category: decisions
tags: [decisions, orders, git, delivery]
aliases: [series, order series, dependencies, "Part of", "Depends on"]
status: seedling
sources: [tasks/2026-12-25-order-series/design.md, tasks/2026-12-25-order-relations/design.md]
created: 2026-12-30
updated: 2026-12-30
---

# Orders that belong together

Built as 0.5.0 (orders worked one after another) and 0.5.1 (each says what it depends on, so that the rest can run at the same time). The user asked for a graph without circles, and for one request at the end.

## A branch name is shared, a directory never

Each order works in its own directory and on its own branch, from the commit of what was done before it. What one leaves unfinished cannot reach the next, so an order can be thrown away without touching those before it. At the remote all of it goes under one name, `vigivela/<series>`.

An order has **joined** when its result passed and is committed for the next one to start from. A result that may hold a secret has not joined: it waits for its owner first. A joined order cannot be returned or cancelled, because later work stands on it. A correction is one more order (`vigivela series add`).

## One line, and no merge commits

What an order depends on is a graph; the results are one line. An order that is done while others finished is put on top of the newest end (`git cherry-pick`), gets their points added, and is reviewed again on the joined files. So nothing joins that was not checked together with everything before it.

A merge of two branches would leave a clash to an order that wrote neither side, or to nobody. This way the one who comes second sees the result of the first and puts their own change right.

## Earlier points are checked after each order

Not only before the request, as was first promised: whoever broke one is still at work and may write those files. Points a program checks go to every later order. Those the evaluator judged go to the last one, and only where a later order may have changed their files. A point that is meant to go is named under `replaces`, with the reason, and the request says that it was given up.

Where a point ended without a last look and a later order may have changed what it speaks of, the request says "not confirmed", and that it held when its order was done.

## No new state of an order

The state column has a constraint that cannot be widened additively. Waiting for one's turn is a cause of `received`, having joined a cause of `waiting_for_person` that counts as nobody's wait. Where the series stands is a pure function over its orders (`standing`, `src/engine/series.ts`), asked for anew each time, so nothing has to be kept in step or repaired after a restart.

## Limits, on purpose

- Orders of no common feature are not kept from changing the same files. Whichever is merged second meets the conflict.
- Orders that run at the same time use the subscription at the same time, and nothing limits how many do.

## See Also

- [[decisions/order-delivery]]
- [[lessons/order-series]]
- [[delivery/order-lifecycle]]
- [[delivery/task-acceptance]]
