# Series of orders: checklist

Design: `design.md`. Branch `feature/order-series`, from `52287f3`.

## Slices

- [x] **1. The chain.** Migration 32, `store/series.ts`, `engine/series.ts` (`standing`), `series submit` and `series` (show), turn, join, one request, merge closes all; list and status name the series.
      Shown by: unit tests of `standing`; a drill that places three orders and merges once.
- [x] **2. Stops and changes.** `--look-after`, `go-on`, `add`, `series cancel`; a joined order is not returned or cancelled; the notice at a stop.
      Shown by: a drill with a stop, a cancelled order and an added one, in one series.
- [x] **3. The earlier checks.** `earlier:` criteria, `replaces`, the last order's judged ones, a change that gives one up reaches the owner.
      Shown by: unit tests of the merge of criteria; a drill in which the second order breaks the first one's file and has to put it right.
- [x] **4. The skill, README, spec wording (`docs-proposal.md`, needs the user's agreement), version 0.5.0.**
- [ ] Verifier (fresh context), one round of fixes, then the whole suite on Linux and on the Mac, once each.

## Notes

- Dispatch: the slices are one chain and touch the same files, so the work is done in the main session; `dispatch-verifier` checks it.
- Follow-up seen in the user's own project, not part of this, entered there too: while the service copies a large project, `vigivela list` gets no answer within its 2 s limit.
- Follow-ups from the first real order (2026-12-25), not part of this either; entered in `tasks/open-items.md`, section 5:
  - An order in a project without accepted checks is judged by reading alone. The evaluator wrote "The tests were NOT run", but `status`, the notice and the request say "passed everything that could be checked"; the project's own type check fails on the result. The words must say that nothing of the project was run, and `init` should offer checks from the scripts it finds (open item 11).
  - A program in the home directory (`~/.bun/bin/bun`) is found when it is the command of a check itself, and not when a shell or another program starts it: the evaluator got status 127. `doctor` says nothing of it; `setup --wall-dir` helps.
  - A check sees the project read-only, so one that writes beside the sources fails there (`react-router typegen`, the logs of `turbo run`). It would have to run in a copy that is thrown away.

## Results
