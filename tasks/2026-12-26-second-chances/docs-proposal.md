# Proposed for the specification (0.5.3)

`docs/` changes only with the user's agreement: **asked for, not given yet**. All in `docs/vigivela-implementation-spec.md`.

1. The commands. `vigivela submit`: add `[--from <orderId>]` and

   > `--from` has one new order go on from a closed one that ended without a result (see "Going on from a closed order").

   `vigivela series add`: add `[--from <orderId>]`. `vigivela retry <id>`: add `[--attempts <n>]` and

   > An order that has used up its attempts gets one more, or as many as `--attempts` says (1 to 10): the agreement as it stands with a higher limit, as a new revision that the person who gives them authorizes.

2. "The autonomous change by rule (`change`)", instead of its last sentence ("A change request uses an attempt, as before."):

   > Where the owner's rules let Vigivela deliver by itself, what a request adds is looked at by itself: a request that also words another field differently is taken for its added deliverables and criteria, every other word stays as agreed, and the worker is told which fields were kept. One that gives up a criterion or changes the budget is not taken so. In every project, an attempt that ended with a request to change the agreement and submitted nothing uses none of the order's attempts, whether the request was granted or not, for the first three of an order. The first attempt under a changed agreement is given the last review for the criteria that did not change, and the arbiter is told which added paths that review names.

3. "The basic policy", where it says what the rules for delivering by itself allow a change to add:

   > A request may add files anywhere in the project, three times in an order, with the arbiter asked each time.

4. A new paragraph after "A used-up budget.":

   > **Going on from a closed order.** `--from` names a closed order of the same project that has a branch of its own. What that order made is put on top of the commit where the new one begins; a file that both changed at the same place stays as it is there. The draft lists every file that is taken over among its deliverables, but for those the owner said are not to be touched. The service puts the files in place at the first attempt, under its claim and by the rules of any write, so they are reviewed and delivered with the rest in one commit. Who drafts and who works are told which files these are, what was not taken over and why, and what the last review of the closed order did not pass. In a series the new order takes the place where the series stopped at the closed one.
