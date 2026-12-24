# Series of orders: checklist

Design: `design.md`. Branch `feature/order-series`, from `52287f3`.

## Slices

- [ ] **1. The chain.** Migration 32, `store/series.ts`, `engine/series.ts` (`standing`), `series submit` and `series` (show), turn, join, one request, merge closes all; list and status name the series.
      Shown by: unit tests of `standing`; a drill that places three orders and merges once.
- [ ] **2. Stops and changes.** `--look-after`, `go-on`, `add`, `series cancel`; a joined order is not returned or cancelled; the notice at a stop.
      Shown by: a drill with a stop, a cancelled order and an added one, in one series.
- [ ] **3. The earlier checks.** `earlier:` criteria, `replaces`, the last order's judged ones, a change that gives one up reaches the owner.
      Shown by: unit tests of the merge of criteria; a drill in which the second order breaks the first one's file and has to put it right.
- [ ] **4. The skill, README, spec wording, version 0.5.0.**
- [ ] Verifier (fresh context), one round of fixes, then the whole suite on Linux and on the Mac, once each.

## Notes

- Dispatch: the slices are one chain and touch the same files, so the work is done in the main session; `dispatch-verifier` checks it.
- Follow-up seen in the user's own project, not part of this: while the service copies a large project, `vigivela list` gets no answer within its 2 s limit.

## Results
