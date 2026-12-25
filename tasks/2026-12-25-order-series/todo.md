# Series of orders: checklist

Design: `design.md`. Branch `feature/order-series`, from `52287f3`.

## Slices

- [x] **1. The chain.** Migration 32, `store/series.ts`, `engine/series.ts` (`standing`), `series submit` and `series` (show), turn, join, one request, merge closes all; list and status name the series.
      Shown by: unit tests of `standing`; a drill that places three orders and merges once.
- [x] **2. Stops and changes.** `--look-after`, `go-on`, `add`, `series cancel`; a joined order is not returned or cancelled; the notice at a stop.
      Shown by: a drill with a stop, a cancelled order and an added one, in one series.
- [x] **3. The earlier checks.** `earlier:` criteria, `replaces`, the last order's judged ones, a change that gives one up reaches the owner.
      Shown by: unit tests of the merge of criteria; a drill in which the second order breaks the first one's file and has to put it right.
- [x] **4. The skill, README, spec wording (`docs-proposal.md`, put in on the user's word of 2026-12-25), version 0.5.0.**
- [x] Verifier (fresh context), one round of fixes, then the whole suite on Linux and on the Mac, once each.

## Notes

- Dispatch: the slices are one chain and touch the same files, so the work is done in the main session; `dispatch-verifier` checks it.
- Follow-up seen in the user's own project, not part of this, entered there too: while the service copies a large project, `vigivela list` gets no answer within its 2 s limit.
- Follow-ups from the first real order (2026-12-25), not part of this either; entered in `tasks/open-items.md`, section 5:
  - An order in a project without accepted checks is judged by reading alone. The evaluator wrote "The tests were NOT run", but `status`, the notice and the request say "passed everything that could be checked"; the project's own type check fails on the result. The words must say that nothing of the project was run, and `init` should offer checks from the scripts it finds (open item 11).
  - A program in the home directory (`~/.bun/bin/bun`) is found when it is the command of a check itself, and not when a shell or another program starts it: the evaluator got status 127. `doctor` says nothing of it; `setup --wall-dir` helps.
  - A check sees the project read-only, so one that writes beside the sources fails there (`react-router typegen`, the logs of `turbo run`). It would have to run in a copy that is thrown away.

- Found by the two verifiers and put right, each with a test that was red first or that shows the case:
  - A clash at `vigivela take` advised `cancel`, which is refused for an order of a series; a joined order could be revoked.
  - `replaces` without a reason was accepted.
  - Points judged only by the evaluator, or whose check was taken away, were said to be confirmed though a later order may have changed them.
  - The points of an order that found everything there already were dropped when it was the first.
  - After `push --anyway` and a return, new content was not searched for secrets (this branch only).
- Found on the way, **released since 0.3.0**: a result committed and not sent yet, then returned, was sent as it had been before the return (`rolledUp`, `src/engine/repository.ts`), the secret that had been taken out included. Shown with the drill against 0.4.0. Lesson: `kb/wiki/lessons/sending-results.md`.
- Left as it is: in a change during the work, a check whose registration changed since the draft goes to the owner, as it does for an order by itself; the answer schema offers `replaces` to orders outside a series too, where it does nothing.

## Results

From `52287f3`; the code as tested is `e293c37`, and only `test/budget.json`, `docs/` and files under `tasks/` changed after it.

- Three fresh verifiers: the chain and its stops, the earlier checks with the skill, and the round of fixes. What they found is under Notes; the last finding (a given-up point named as not confirmed) was put right with a test that was red first, and was not looked at by a verifier again.
- `bunx tsc -p tsconfig.json`: no errors.
- `bun run test` on Linux: 0 fail, 25 skipped, exit 0; 310 s against a ceiling of 351 s.
- `bun run test` on the Mac: 1620 pass, 0 fail, 50 skipped (they need bubblewrap); 140 s against 156 s. Exit 1 only because the three new test files had no measured time for a Mac yet. They were entered from that run, and `bun run scripts/test-budget.ts --check dist/test-report.xml --no-rerun` on the same report then said ok.
- Not tried: a series with a real coding agent on a subscription, and one whose request a real GitHub or GitLab takes. The drills use a scripted executor, a local remote and a stand-in for `gh`.
- The points marked "decided here" in `design.md` were put to the user on 2026-12-25, with the release; they gave their word for both and changed none.
