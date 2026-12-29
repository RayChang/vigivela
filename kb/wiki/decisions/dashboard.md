---
title: The page in the browser
summary: "The service serves a page on its own machine that shows the orders, says what to do next and takes the decision; who is let in, what it may do, and why removing a project deletes."
category: decisions
tags: [decisions, interface, security]
status: seedling
sources: [tasks/2026-12-29-web-dashboard/design.md, tasks/2026-12-29-web-dashboard/check.md, tasks/2026-12-29-web-dashboard/trials/results.md]
created: 2026-12-29
updated: 2026-12-29
---

# The page in the browser

The user asked for it on 2026-12-29 and it was built as 0.8.0. What mattered most to them: where an order waits for a person, one look tells what to do next. The behavior is in the specification, "The page" and "The page's key".

## Listening on 127.0.0.1 is no protection by itself

Any program of the machine, and any web site open in a browser, can send a request to a local port. So everything but the page's own files needs a key. The service keeps it in memory only, `vigivela dashboard` hands it over through a ticket that works once, and no cookie is used: a browser sends a cookie to every port of `127.0.0.1`, so to the development server of any project too. The page may ask for a fixed list of methods, not for all that the socket offers.

Where no sandbox wall is in force the page only reads: an agent without a wall is a process like any other of the owner's, and could read the key out of the browser's files.

## It decides, and it places no orders

An answer, an approval, a return, adding and removing a project are taken on the page as by the command, and the journal names the page as the caller. Placing an order stays in the conversation, where what is unclear is asked.

## Removing a project deletes

The user's own decision, against the habit of archiving: the project goes with every order, and one line stays in the journal (which account, when, how many orders; no name and no path). An order placed while the removal runs is refused. Before that a second reader showed that such an order was deleted without a word.

The warning names the requests that are still open at the remote. A request is known by its address, not by its branch: a series may have had one that was closed and another after it.

## Cost is a conversion

Tokens are shown at list prices to compare by. A subscription is billed otherwise, so the page says that it is no bill, and gives a range where something the price depends on is not on record (the length of each request, how long the cache was written for).

## See Also

- [[product/product-scope]]
- [[decisions/finding-checks]]
- [[decisions/sandbox-runtime-wall]]
- [[decisions/owner-notices]]
