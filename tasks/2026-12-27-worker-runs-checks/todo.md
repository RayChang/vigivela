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
- [x] Slice 5: fresh verifier, both suites, one real order whose first candidate fails a check
- [x] The release, on the user's word ("approve", 2026-12-28): develop, main, tag v0.6.0, both machines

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

- **What the verifier found (FAIL, then put right in `0413116`):** the specification said the agent cannot read the history (through a check it can, tried); the worker was not told that files a check hides are missing from its runs; a check accepted during a call that hides a path left the history in reach of that call; a program that dies for another reason was said to have refused the tool; three sentences claimed too much. Two were left as they are: a limit of the subscription met during a look after a failed check makes the order wait with the failure untold until the limit ends, and the first review after the upgrade tries the evaluators first.
- **The evaluator is not asked to look harder where a check failed.** A half-sentence of that kind was in the first text; the trials found no gain from such a question, so it went.

## Follow-ups

In `tasks/open-items.md`, section 5, "After the review of the eight real orders".

## Results

Branch `feature/worker-runs-commands` from `5684760` (0.5.3), version 0.6.0.

| Check | Result |
|---|---|
| `bun run typecheck` | clean |
| `bun run test`, Linux, at `58e4762` | 1668 pass, 25 skip, 0 fail, 326.7 s of 350.7 s; time budget ok, exit 0 |
| `bun run test`, Mac, at `58e4762` | 1643 pass, 50 skip, 0 fail, 152.7 s of 156.3 s; time budget ok, exit 0. The run before it was red: 3 fail, stand-ins that did not give the evaluator's new answer |
| `scripts/live-claude-code.ts`, Claude Code 2.1.358 on a subscription | all 10 checks, on Linux and on the Mac: the agent had the check run while it worked |
| `live/order.ts`, Linux | `live/order-linux.json`: nobody asked; the worker had `tests` run in both rounds; the hidden check failed the first candidate, both evaluators looked all the same; the second candidate passed and waits as a branch 354 s after it was placed; both evaluators said `ran` of the one point they judged |
| the same, first try | `live/order-1-question.json`: the worker saw from the check's command that the fault lay outside the project and asked, which is right; the script then hid the cause |

Not tried: a real order with Codex or the model API; a real evaluator that only reads (no real `how: read` was seen); a kill of the service in the middle of a worker's run; the gain in a project of real size, which only the next orders can show. The Mac's whole run is 3.6 s below its ceiling.
