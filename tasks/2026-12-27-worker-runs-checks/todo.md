# The worker runs the project's checks, all faults in one round, honest words

The user's word, 2026-12-27: "approve", to the question whether to design the next version with these three, and to show the design before building. Design: `design.md`.

## Checklist

- [x] Facts read from the eight real orders
- [x] The four checks of a real project tried in a copy as the worker has it: one fails only for want of `.git` (design, A4)
- [x] The `.git` pointer tried with a linked worktree in a scratch repository on Linux
- [x] The subscription may be used for the trials (the user, 2026-12-27)
- [x] Slice 0, the trials: `trials/results.md`
- [x] The design checked before the user decides (`/cove`, the user, 2026-12-27): `cove.md`; design corrected
- [x] The user agrees to the corrected design, the narrower A1 and the changes to the specification included ("approve", 2026-12-28)
- [x] Slice 1, Claude Code, on Linux: built, tested, one real order (`live/slice1-linux.json`)
- [x] Slice 1, the same real order on the Mac (`live/slice1-mac.json`)
- [x] Slice 2, Codex and the model API: built and tested, no real order (see Working notes)
- [x] Slice 3, all faults in one round
- [x] Slice 4, ran or only read
- [x] The specification, README, the knowledge base, `tasks/open-items.md`, version 0.6.0
- [ ] Slice 5: fresh verifier, both suites once, one real order with a planted fault

## Dispatch

Not split. The slices are one chain over the same files (`src/engine/engine.ts`, `src/executor/brief.ts`), so the main session writes them; a `dispatch-verifier` with a fresh context checks the whole at the end.

## Working notes

- **Which checks are offered:** every accepted check without hidden paths, those of the order's own criteria first and marked so. The others can break by this work too, and a review runs those whose files it touched.
- **An unstable check runs once for the worker,** and as often as its owner said at the review.
- **The `.git` pointer is lent for a run only:** written just before it, taken back after it, so that the agent's own wall never has it and no import has to leave it out.
- **Runs go one after another,** as the evaluator's do. A second call waits for the first.
- **An agent that does not take the tool:** if it begins without it, the same run goes on; if it refuses the options and ends without a first line, the work is asked for once more in the plain way. Both are on the attempt (`checks_not_given`), in the report and in `vigivela doctor`.
- **Found by a test of slice 1:** the program's result can come before the service holds its input, and the input then stayed open until the call's limit. Fixed.
- **Codex and the model API had no real order:** no key for the model API is on either machine, and the user works with the Claude subscription. Falsified by the first real order with either.

- **A pass a person gave** stands in the request under a heading of its own ("Judged by a person"), which the design does not name: that it was run is not known. It is shown only where there is one.
- **`vigivela open` shows every group,** since what a check does not cover now stands with its point and not under "Not confirmed".
- **Where the first look only read a point and the second ran it,** the point stands on the second's look.
- **The evaluator's question changed,** so each evaluator is tried once more with the shipped cases before its next order (`SHIPPED_DIGEST`).

## Follow-ups

In `tasks/open-items.md`, section 5, "After the review of the eight real orders".

## Results

None yet.
