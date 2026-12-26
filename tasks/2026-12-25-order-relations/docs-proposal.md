# Proposed for the product documents (0.5.1)

`docs/` changes only with the user's agreement: **given on 2026-12-26, with the word to publish 0.5.1, and applied**. All of it is in `docs/vigivela-implementation-spec.md`.

## Table of commands

In the row of `vigivela submit`, instead of `` / `submit --file <path>` ``:

> `` / `submit --file <form> [<form>...] [--look-after <name>]` ``

In the same row, "`--file` places a filled form (goal, context, done looks like, check your work, do not touch, avoid) and `--form` prints an empty one." becomes:

> `--file` places a filled form (goal, context, done looks like, check your work, do not touch, avoid, part of, depends on) and `--form` prints an empty one. Several forms, up to 20, are placed in one go or not at all: those with the same "part of" as a series, every other one by itself.

The row of `vigivela series` becomes:

> | `vigivela series [<id>]` / `series go-on <id> [--order <orderId>]` / `series add <id> "<request>" [--order <orderId>]` / `series cancel <id> "<reason>"` / `series submit "<title>" <form> <form>... [--look-after <n>]` | A series is the orders of one feature, 2 to 20 of them. Each begins when those it depends on are done, from their results, and beside those it does not depend on; what they made is offered once, by the one that is done last: one request or one `take`. Without an ID or action it shows the series of the project, where each stands and what it needs. `--look-after` holds up what depends on that order until `go-on`; so does an order that ended without a result. `--order` names the stop that is meant where there is more than one. `add` puts one more order into it, also when its request is open. An order whose result others build on is not returned or cancelled by itself. `series submit` places orders of which each depends on the one before. Only where results go to branches. |

## Table of records, a new row after "Added in 0.5.0"

> | Added in 0.5.1 | `OrdersPlaced`: what placing several orders in one go came to: the series, the orders by themselves, and which order came of which form. To an order in a `Series`: `dependsOn`, the places of the orders it begins after. A place is a number to call an order by and does not say when it is worked. |

## A new section after "What 0.5.0 built"

> ### What 0.5.1 built
>
> *Agreed with the user on 2026-12-25. The reasons and the known limits are in `tasks/2026-12-25-order-relations/design.md`.*
>
> **Orders that name what they depend on.** A form says under "Part of" which feature the order belongs to, and under "Depends on" which orders have to be done before it. The dependencies of a feature are a graph that may branch and come together again; a cycle, an unknown name and a dependency on another feature are refused, with nothing placed. An order begins when everything it depends on is done, which means passed and joined, not merged. Orders without a dependency between them are worked at the same time.
>
> **How results come together.** A series has one line of results, one commit for each order, in the order in which they were done. An order begins from the end of that line. When others joined while it was at work, its commit is put on top of theirs, its agreement takes over the points they were checked for, and it is reviewed again before it joins; what the evaluator judged stands where none of the judged files changed. Where both changed the same place, the files are left as the other order made them and the order goes back to its own worker with what its change had been. That uses an attempt, and a person is asked only when none is left.
>
> **Stops.** A question, a block, a look the owner asked for and an order that ended without a result hold up only what depends on that order.
