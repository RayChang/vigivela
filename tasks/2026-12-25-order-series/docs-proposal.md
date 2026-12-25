# Proposed for the product documents (0.5.0)

`docs/` changes only with the user's agreement, given on 2026-12-25. All of it is in `docs/vigivela-implementation-spec.md`.

## Table of commands, a new row after `vigivela submit`

> | `vigivela series submit "<title>" <form> <form>... [--look-after <n>]` / `series [<id>]` / `series go-on <id>` / `series add <id> "<request>"` / `series cancel <id> "<reason>"` | Place 2 to 20 orders that build on each other. They are worked one after another, each from the result of the one before, and what they made is offered once, by the last: one request or one `take`. Without an ID or action it shows the series of the project, where each stands and what it needs. `--look-after` stops it after that order until `go-on`; it stops too at an order that ended without a result. `add` puts one more order into it, also when its request is open. An order whose result others build on is not returned or cancelled by itself. Only where results go to branches. |

## Table of records, a new row after "Added in 0.3.0"

> | Added in 0.5.0 | `Series`: ID, title, the branch it is sent under, main line, remote, its orders in their places with a stop asked for after them, and where it stands. To `WorkOrder`: a criterion's optional `from`, the point of an earlier order of the series that it repeats, and optional `replaces`, the points of earlier orders that this one gives up, each in its words and with the reason. To the views of an order and to `DeliveryReport`: optional `series` (ID, title, place, number of orders). |

## A new section after "What 0.3.0 built"

> ### What 0.5.0 built
>
> *Agreed with the user on 2026-12-25. The reasons and the known limits are in `tasks/2026-12-25-order-series/design.md`.*
>
> **A series of orders.** Where a series stands follows from its orders alone and is worked out whenever it is asked for: at work, the next one's turn, stopped for its owner, to be offered, offered, or over. No state was added. An order gets its branch when its turn comes, from the commit of the last one that passed, so what an order leaves unfinished never reaches the next. An order whose result passed and is committed has joined: it waits for the others without waiting for a person, and closes with them when the one request is merged. The owner is told once at each stop.
>
> **The earlier checks.** What an order passed becomes criteria of the ones after it, under IDs only the service gives (`earlier:<place>:<id>`): what a program checks for each later order, what the evaluator judged for the last one, where files of that order may have changed since. A draft that is meant to undo such a point names it with the reason; the evaluator that reviews the draft has to agree, or a person decides. Found out during the work, giving one up is always a person's decision.
