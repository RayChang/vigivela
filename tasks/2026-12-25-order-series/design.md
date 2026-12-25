# A series of orders (0.5.0)

*Agreed with the user on 2026-12-25: worked strictly one after another, a shared branch but no shared directory, one request at the end, the earlier checks run again before it, a stop where the owner asked for one. The points marked "decided here" were put to them with the release, and stand.*

## The need

One feature of a real project was cut into five orders that build on each other. Today each order starts from the main line and sees nothing of another until that one is merged. So five orders mean five requests, and the owner has to merge and place by hand between them. The skill of 0.4.0 only remembers in a draft file which order waits for which; the service knows nothing of it.

## What the owner gets

```
vigivela series submit "<title>" <form.md> <form.md> ... [--look-after <n>]
vigivela series [<series>]                 how the series stand, or one of them
vigivela series go-on <series>             after a stop
vigivela series add <series> "<request>" | --file <form.md>
vigivela series cancel <series> "<reason>"
```

All orders are placed at once. The first starts; each next one starts by itself when the one before has passed, from that one's result. When the last one has passed, one request holding all of it is sent, and its text says what each order did. When it is merged, every order of the series closes and has its report.

## The branch

- Each order still works in a directory and on a branch of its own (`vigivela/<order>`), made when its turn comes, from the commit of the last order that passed. So the branch of the newest one holds the whole series, and no branch has to be kept in step on this machine. At the project's remote it is sent under one name, `vigivela/<series>`, whichever order sends it.
- What an order leaves unfinished never reaches the ones after it, so an order can be thrown away without touching those before it. This is why the directory is not shared, which the user had asked about.
- An order has **joined** when its result passed and is committed for the next one to start from. Everything below hangs on that word. A result that may hold a secret has not joined: it waits for its owner first.
- The directory of the newest joined order stays until the next one joins, so that `vigivela open` always has a finished state to show. Older ones are removed then.
- The first order starts from the main line as an order does today. An order whose predecessors were all merged already starts from the main line too, and is sent on its own branch.

## An order's place in the series

`standing(series)` is a pure function over the orders in their places. It answers with one of:

| Answer | When | What happens |
|---|---|---|
| `working` | an order has begun and has not joined or closed | nothing |
| `turn` | the next order has not begun and nothing holds the series | it is given its directory and begins |
| `held` | a joined order has a look after it, or an order that had begun closed without success | the owner says `go-on`, `add` or `cancel` |
| `deliver` | nothing is left to work and the last joined order has not offered the result | it sends the branch and waits for the merge |
| `offered` | the last joined order waits for its owner | nothing |
| `over` | every order is closed | nothing |

- An order cancelled before its turn is simply left out. Only one that had begun holds the series, because what follows may count on it. (Decided here.)
- A question, an approval, a block or a limit of one order stops the series there by itself: the next one's turn does not come. Orders outside the series go on.
- The engine asks for the standing after each run of an order of a series and at the start of the service. Nothing about it is kept in memory.

## States

No new order state: `orders.state` has a constraint that cannot be widened additively.

- **Waiting for its turn:** `received`, with the waiting cause `series_turn` (or `series_held`), and no directory yet. No call is made for it.
- **Joined, and others follow:** `waiting_for_person` with no pending decision and the cause `in_series`; who acts next is the service, so it does not count as needing the owner and no notice goes out. The time spent so does not count as the owner's.
- **A look was asked for after it:** the same with the cause `series_look`; the owner acts, and a notice goes out.
- **The last one:** `take_in`, as an order today, but with `take` alone (`vigivela take`, or the merge at the remote): `return` and `cancel` would speak of one order where the branch holds all.
- **A stop** is worked out from the orders whenever it is asked for, and has no event. That the owner had the series go on is one (`series_go_on`, on the order the stop was told at), so a later stop there is told anew.

A joined order cannot be returned or cancelled by itself: later work stands on it. Whoever wants something corrected adds an order to the series (`series add`), also after the request was opened: its commit then comes into the same request. An added order comes last, or, where the series is held, right after the order it is held at; after a stop for a look, the next look is then after the added one. This replaces `return` for a series, whose last order could only have changed the files it was itself given. (Decided here.)

## The end

- **Merged:** every joined order closes as `succeeded` with the same commit. One that is still at work goes on.
- **Request closed without a merge:** the whole series closes as cancelled.
- **`series cancel`:** every open order closes as cancelled. The branch is kept, and the request is closed where `gh` or `glab` is named.
- **An order that finds everything there already** changes nothing and closes; the series goes on without a commit of it.

## The earlier checks

The user was promised that all earlier checks run again before the request. They run after **each** order instead (decided here): it costs little, and the one who broke something is still at work and may write those files.

- When an order of a series is drafted, the service adds the criteria of the joined orders to it, as it does with the project's standing checks, under the IDs `earlier:<place>:<id>`, which no proposal can use.
- A point is carried where it passed in its own order. The order's own check of the same name, or the same look into the same file, stands for it, so nothing runs twice. A check the owner no longer has registered is left out, with a note.
- Criteria a program checks are added to every order. Those the evaluator judges are added to the last order only, and only where files of that earlier order may have changed since; their procedure is already agreed. Those marked for a person stay with their own order and are listed as not confirmed.
- A point can end up without a last look: the order that was to be the last ended without a result, or the owner took the check away. Where a later order may have changed what it speaks of, the request names it under "Not confirmed" and says that it held when its order was done (`notSeenSince`).
- A later order may be **meant** to undo an earlier point ("offline is not built yet"). The draft then names it under `replaces` with the reason, and the evaluator that reviews the draft objects where the request does not ask for that. Without the evaluator's agreement the owner is asked before the work starts. A replaced criterion is not carried any further, and the request says that it was given up, and why.
- Where that shows only during the work, the worker proposes the change, and it always reaches the owner, in the words of the point it gives up.

## The request's text

Title: the title of the series. Then for each order what it does; what is not confirmed, over all orders; what was confirmed; how to have a look. The existing text of one order is the building block. Each commit names its own order.

## Limits, on purpose

- Only where results go to a branch or a request. With results written straight into the project there is nothing to keep apart; the command says how to change that.
- One line, no tree of dependencies. Lines that do not touch each other are placed as two series.
- 2 to 20 orders.
- Every order is drafted when its turn comes, since the draft reads the code it builds on. A question can therefore come late. The skill settles what it can while writing the orders, and does first what a worker cannot: installing packages.
- A series runs without a person only where the project delivers by itself. Elsewhere each order waits for its approval as before.
- A main line that moved on is met once, at the request, as today.
- The baseline leaves the earlier points out: they hold already, and say nothing of the work to be done.
- An added order that is at work while the request is squash-merged brings the earlier changes along once more in its own request.

## Records

Migration 32, additive: `series` (ID, project, title, requester, branch, main line, remote, created) and `series_orders` (series, order, place, `look_after`, `joined_at`, `passed_at` when the owner had the series go on past it); `order_trees.goes_to`, the name an order's branch is sent under, null for its own.

`order.list`, `order.status` and `order.report` gain an optional `series` (ID, title, place, of). A work order gains optional `replaces`, a criterion an optional `from`.
