# Orders that name what they depend on (0.5.1)

Agreed with the user on 2026-12-25, in their words: every order states how it is related to the others; the dependencies of all orders form a graph (a DAG) that may branch and run in parallel and may hold no cycle; an order that depends on another one's result begins only when that one is done; orders without a relation run at the same time.

It replaces "one line" of `tasks/2026-12-25-order-series/design.md` (0.5.0), where the orders of a feature were worked strictly one after another in the order they were typed. The rest of that design stays: one branch and one request for a feature, earlier checks run again, stops for the owner.

## What the owner gets

Two more parts in the form of an order, both optional:

```
# Part of

Work offline

# Depends on

- store
- page
```

- **Part of**: the feature, in the same words in each of its orders. It becomes the title of the series and of its one request.
- **Depends on**: the orders whose results this one needs, by the names of their files (`store.md` → `store`), one on a line.

```
vigivela submit --file <form> <form>...  [--look-after <name>]...
```

takes 1 to 20 forms. Those with the same "Part of" become a series; every other one is placed by itself and begins at once. Either all of them are placed or none.

Within a feature an order begins as soon as everything it depends on is done, so two that do not depend on each other are worked at the same time. "Done" means that its result passed and is in the series; nothing has to be merged for it.

## Refused, with nothing placed

- A dependency that is not among the orders placed together, is the order itself, or is a name that two of them have.
- "Depends on" without "Part of", or on an order of another feature: what goes in as one request cannot rest on what goes in as another.
- A cycle. The message shows it.
- An order that is alone in its feature. Its companions are missing, or it needs no "Part of".
- A feature that has a series under way: the message names `vigivela series add`.
- "Part of" in a project whose results go into the project itself.

## How results come together

A series has one **line** of results. An order that is done puts its commit at the end of it.

- **It begins** from the end of the line as it is then. All it depends on is in there, and perhaps more.
- **It is done** while others finished in the meantime: the line has moved on. The service then puts the order's commit on top of the new end (`git cherry-pick` in the order's own directory), adds the points that the newer orders were checked for to what this one is held to, and has the review made again on the joined files. Only then does it join. So nothing joins that was not checked together with everything before it.
- **Both changed the same place.** What does not clash is kept. The files that clash stand as the other order left them, and the order goes back to its own worker, who is told which files, whose result is there now, and what their own change had been. A file that one order moved and the other changed counts as a clash, and so does a file where the other has a directory: git is not asked to follow a rename, since what the other order changed could go with the old name. This uses an attempt of the order, like any other correction. The owner is asked only when its attempts are used up.
- The line stays one commit for each order, and the last one that joined offers it as before.

What was judged by the evaluator is judged again after a move only where a file that the order delivers was changed by it. The checks of a program all run again.

## Stops

- A question, a block or a limit of one order holds up only what depends on it. The others go on.
- `--look-after <name>` holds up what depends on that order. An order nothing depends on cannot have one: the whole result waits for the owner anyway.
- An order that ended without a result holds up what depends on it. Where nothing depends on it, the series stops before it is offered, once all else is done.
- There can be more than one stop. `series go-on` and `series add` then want `--order <order ID>`; with one stop nothing changes for the owner.
- `series add` puts the order behind the one the series has stopped at, before what depends on that; with no stop, behind all of them. It takes the next free number: numbers are names, and no longer say when an order is worked. The list shows what each depends on.

## Decisions

- **The service arranges, not the command line** (`orders.submit`): it reads the parts from the requests and places everything in one transaction. The graph is a pure function (`src/core/arrange.ts`), as is where a series stands (`standing` in `src/engine/series.ts`).
- **On top of the line, and no merge commits.** A merge of two branches would leave a clash to an order that wrote neither side, or to nobody at the end. This way the one who comes second sees the result of the first and puts their own change right.
- **From the end of the line, not only from what it depends on.** It has less to join later, and all it depends on is in there either way.
- **Points are added to the agreement, not made a new revision.** They are kept beside it (`agreement_points`) and read with it. The commands they run were accepted by the owner and agreed in the order they come from. A point that a newer order gave up is dropped in the same way.
- **Orders are named by their file.** Case and the ending do not count. The two parts stay in the request as they were written.
- **`series submit` stays** as released: it says the order of work itself, so each depends on the one before. Forms that say their own are refused there. `series add` takes a form that names its series under "Part of" and refuses "Depends on".
- **`order.submit` refuses a request with one of the two parts**, so that a relation is never dropped without a word.
- **Migration 33** gives the series of 0.5.0 their dependencies (each on the one before) and their line.

## Known limits

- Independent orders that are no part of one feature are not kept from changing the same files. Whichever is merged second meets the conflict, as before.
- Orders that run at the same time use the subscription at the same time, and there is no limit on how many do.
