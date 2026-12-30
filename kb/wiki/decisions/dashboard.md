---
title: The page in the browser
summary: "The service serves a page on its own machine that shows the orders, says what to do next and takes the decision; who is let in, what it may do, and why removing a project deletes."
category: decisions
tags: [decisions, interface, security]
status: seedling
sources: [tasks/2026-12-30-project-settings-page/todo.md, tasks/2026-12-29-web-dashboard/design.md, tasks/2026-12-29-web-dashboard/check.md, tasks/2026-12-29-web-dashboard/trials/results.md]
created: 2026-12-29
updated: 2026-12-30
---

# The page in the browser

The user asked for it on 2026-12-29 and it was built as 0.8.0. What mattered most to them: where an order waits for a person, one look tells what to do next. The behavior is in the specification, "The page" and "The page's key".

## Listening on 127.0.0.1 is no protection by itself

Any program of the machine, and any web site open in a browser, can send a request to a local port. So everything but the page's own files needs a key. The service keeps it in memory only, `vigivela dashboard` hands it over through a ticket that works once, and no cookie is used: a browser sends a cookie to every port of `127.0.0.1`, so to the development server of any project too. The page may ask for a fixed list of methods, not for all that the socket offers.

Where no sandbox wall is in force the page only reads: an agent without a wall is a process like any other of the owner's, and could read the key out of the browser's files.

## It decides, and it places no orders

An answer, an approval, a return, adding and removing a project are taken on the page as by the command, and so are the choice of the AI, the checks, the rules and a few settings of the machine (`PAGE_ACTS`, `src/core/protocol.ts`). The journal names the page as the caller. A click on what has changed meanwhile is refused by the state version, as for the command. Placing an order stays in the conversation, where what is unclear is asked.

Every cause an order can wait for has a type and a sentence on the page (`src/core/causes.ts`): one that is added without a sentence does not compile.

## A project's settings are the questions of its adding, asked again

Added in 0.8.3: until then nothing on the page led to what was answered when a project was added. The page shows the same rows, filled with what is in force, and **proposes nothing**: `init` would take a document it finds, or a program that is ready, and a page that nobody touched would then have something to save. `src/web/settings/plan.ts` works out what is changed, and only that is sent, in up to three requests that stop at the first refusal.

What a change does to orders under way is said beside each one, since the rules differ: where results go stays as it was when the order was placed, the program that makes the requests does not, and the number of attempts is part of what was agreed to.

## `gh` and `glab` are proposed where they would work

Installed, logged in, and for the host of the remote. `glab` is asked for the token it has stored and not for its status, because the status calls the service and can take half a minute (`src/engine/programs.ts`). The token is looked at no further and kept nowhere.

A folder is chosen in a chooser of the page's own: the browser's gives no path, and hands over every file in the folder.

## Removing a project deletes

The user's own decision, against the habit of archiving: the project goes with every order, and one line stays in the journal (which account, when, how many orders; no name and no path). An order placed while the removal runs is refused. Before that a second reader showed that such an order was deleted without a word.

A row in `removals` stands from the owner's yes until nothing is left, and the guards against deleting let go only for a project that has one, so a removal cut short by a crash is finished at the next start. The rows go in one transaction, then the files, then the free pages of the database, or the text of the orders would stay on the disk. `test/unit/removals.test.ts` asks the database for its tables, so a new one cannot be forgotten. The key folder of the removed project stays with its owner and stays hidden from every worker.

The warning counts the requests that are still open at the remote. A request is known by its address, not by its branch: a series may have had one that was closed and another after it.

## Cost is a conversion

The figure is the program's own where it gives one, else the tokens at list prices (`priceOf`, `src/core/prices.ts`). A subscription is billed otherwise, so the page says that it is no bill, and gives a range where something the price depends on is not on record (the length of each request, how long the cache was written for).

## See Also

- [[lessons/dashboard]]
- [[product/product-scope]]
- [[decisions/finding-checks]]
- [[decisions/sandbox-runtime-wall]]
- [[decisions/owner-notices]]
