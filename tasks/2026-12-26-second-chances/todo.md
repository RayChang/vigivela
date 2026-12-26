# 0.5.3: an order that is almost done can be finished

Asked for by the user on 2026-12-26 ("把這四點改進做成 Vigivela 0.5.3"), after the first real series of orders: a right request for two more files was refused, used up an attempt and drove the work into a detour that failed; the order stood at 33 of 34 criteria and could only be thrown away (`tasks/open-items.md`, the item of the same day).

Starts from `4705f82` (0.5.2 on `4097cfd`, and one commit of notes).

## What changes

1. **A request to change the agreement uses no attempt.** An attempt that ended with a request and submitted nothing does not count, whether the request was granted or not. The first three of an order are free, the ones after them count, so that a worker that only asks still comes to an end.
2. **A request for more files gets them.** Where results are delivered with nobody asked:
   - what a request adds (deliverables, criteria) is looked at by itself. Other words of the agreement that differ in it are left as agreed and no longer make the whole request be refused. A request that gives up a criterion of an earlier order or changes the budget is a person's, as before.
   - an added file may lie wherever an admission rule lets an order write, no longer only beside a deliverable: an order that had named it at the start would have been started by the same rule. The floor (protected paths, what the owner said not to touch, a further capability), both caps and the arbiter stay.
   - the arbiter is told which of the added paths the last failed review names. It is a fact the service works out; no word of the worker or the evaluator reaches the arbiter.
   - a refusal says what can be asked for.
   - the worker under the changed agreement is given the last review again, for the criteria that did not change. Until now it began without knowing what had failed.
3. **An owner can give an order more attempts.** Where the attempts are used up, `vigivela retry <id>` gives one more and `--attempts <n>` as many as named (1 to 10). It is a new revision with a higher limit, approved by the person who gave it. Everything else of the agreement stays.
4. **A new order can go on from what a closed one made.** `vigivela submit --from <orderId>` and `vigivela series add <seriesId> --from <orderId>`. The files of that order's branch are put on top of the commit where the new order begins. Its last review goes to the draft and to the worker. Every file taken over is a deliverable of the new order (the service adds what the draft leaves out), so nothing gets into the result that is in no agreement, and all of it becomes one commit.

## Decisions

- **Granted requests are free too**, not only refused ones: otherwise a request that is granted would cost more than one that is refused.
- **`--from` is asked for, not the default.** Whoever replaces an order may do so because its work is no good.
- **`--from` names a closed order of the same project with a branch.** An open one may still change; projects whose orders write into the directory itself have nothing to take over, since the files are there.
- **Files that both changed at the same place are left out** and named to the draft and the worker (`putOnto`), instead of stopping the order.
- **What others left in the closed order's directory is not taken over**: `commitLeft` keeps it in a commit of its own, which is skipped.
- The token limit has no such way out yet; see Follow-ups.

## Invariants

- No obligation is ever lost by a request: every deliverable and criterion in force stays word for word.
- The rules, not the worker, decide what may be added; the arbiter is still given no text of a model.
- An old database opens; an order placed before the update goes on.
- A request answered before (`requestId`) gets its answer again: the digest of a request without `--from` does not change.

## Checklist

- [ ] 1. Requests use no attempt (red first)
- [ ] 2. What a request adds is looked at by itself; area; arbiter's fact; words of the refusal; the review after a change (red first)
- [ ] 3. `retry --attempts`
- [ ] 4. `--from`
- [ ] 5. README, help, skill, version 0.5.3, `docs-proposal.md`
- [ ] 6. Typecheck, unit tests, the drills concerned
- [ ] 7. Verifier with fresh context
- [ ] 8. Whole suite on Linux and on the Mac

## Dispatch

Not split: the four points meet in `src/engine/engine.ts` and the briefs, one after the other. The main session writes them; `dispatch-verifier` checks.

## Results

