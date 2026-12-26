# 0.5.3: an order that is almost done can be finished

Asked for by the user on 2026-12-26 ("把這四點改進做成 Vigivela 0.5.3"), after the first real series of orders: a right request for two more files was refused, used up an attempt and drove the work into a detour that failed; the order stood at 33 of 34 criteria and could only be thrown away (`tasks/open-items.md`, the item of the same day).

Starts from `4705f82` (0.5.2 on `4097cfd`, and one commit of notes).

## What changes

1. **A request to change the agreement uses no attempt.** An attempt that ended with a request and submitted nothing does not count, whether the request was granted or not. The first three of an order are free, the ones after them count, so that a worker that only asks still comes to an end.
2. **A request for more files gets them.** Where results are delivered with nobody asked:
   - what a request adds (deliverables, criteria) is looked at by itself. Other words of the agreement that differ in it are left as agreed and no longer make the whole request be refused. A request that gives up a criterion of an earlier order or changes the budget is a person's, as before.
   - where an added file may lie is still what the accepted rules say. The policy text that "Vigivela delivers by itself" ships with now says "anywhere in the project" (`widenWithin: ["."]`, three additions, six requests, the arbiter on); up to 0.5.2 it said "beside what the order delivers". The floor (protected paths, what the owner said not to touch, a further capability), both caps and the arbiter stay.
   - the arbiter is told which of the added paths the last failed review names. It is a fact the service works out, about paths of the request alone; no text of a review reaches the arbiter. The output of a check counts, and the work itself can shape that, so the arbiter is told so and the fact decides nothing alone.
   - a refusal says what can be asked for.
   - the worker under the changed agreement is given the last review again, for the criteria that did not change. Until now it began without knowing what had failed.
3. **An owner can give an order more attempts.** Where the attempts are used up, `vigivela retry <id>` gives one more and `--attempts <n>` as many as named (1 to 10). It is a new revision with a higher limit, approved by the person who gave it. Everything else of the agreement stays. Migration 34 offers it to an order that was stopped before the update.
4. **A new order can go on from what a closed one made.** `vigivela submit --from <orderId>` and `vigivela series add <seriesId> --from <orderId>` (`src/engine/going-on.ts`). What that order left on its branch is worked out on top of the commit where the new order begins, once, before its draft (event `goes_on`). Its last review goes to the draft and to the worker. Every file taken over is a deliverable of the new order (the service adds what the draft leaves out). The first attempt begins with the service writing those files under the claim of the attempt, as it writes the worker's own (event `took_over`): so they are agreed, reviewed and delivered like the rest, as one commit. What the agreement does not allow is left out and named to the worker.

## Decisions

- **The code does not loosen rules an owner has accepted.** The first plan was to let an added file lie wherever an admission rule lets an order write. That would have changed what an accepted text means without the owner reading it. So the shipped text changed instead: a project that accepted the earlier one keeps it, and its owner accepts the new one once (`vigivela policy accept --basic`). What needs no acceptance works at once: other words in a request are set aside, requests are free, more attempts, `--from`.
- **"Do not touch" of the new order wins over a file that is taken over**: that file stays as the main line has it.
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

- [x] 1. Requests use no attempt (red first)
- [x] 2. What a request adds is looked at by itself; area; arbiter's fact; words of the refusal; the review after a change (red first)
- [x] 3. `retry --attempts`
- [x] 4. `--from`
- [x] 5. README, help, skill, version 0.5.3, `docs-proposal.md`
- [x] 6. Typecheck, unit tests, the drills concerned
- [ ] 7. Verifier with fresh context
- [ ] 8. Whole suite on Linux and on the Mac

## Dispatch

Not split: the four points meet in `src/engine/engine.ts` and the briefs, one after the other. The main session writes them; `dispatch-verifier` checks.

## Follow-ups

- No way out where the **token** limit is used up: only `fail` and `cancel`, as before (`limitCommands`, `src/engine/claims.ts`). Not asked for; the shipped rules set no token limit.
- `return` at `take_in` with the attempts used up sends an order back that has no attempt left (`src/service/decisions.ts`). It was so before; the owner can now give more after it stops.
- An order whose `--from` branch is deleted after it was placed blocks with that reason, and each `retry` uses an attempt; the owner cancels it. Seen by the verifier.
- Migration 34 offers `retry` also where the tokens are used up beside the attempts; `retry` then refuses and says why. Seen by the verifier.
- The branch of an order that a later one went on from stays after that one is taken in; the owner deletes it.

## Results

Commits: `8bdfc57` (points 1 and 2), `0303fbd` (3), `452e944` (4), `9f8e68d` (README, version).

- `bunx tsc -p tsconfig.json` → no output.
- `bun test test/unit` in two halves → 350 and 546 pass, 0 fail (5 skipped: tests of the Mac's wall).
- `bun test test/contract` → 11 pass.
- Drills one by one, all green on Linux: deliver-by-itself, revision, arbiter, policy, stop, resolver, clarify, model-limit, order-branch, series, basic-policy-roles, ladder, status-words, place-order, order-request, recovery, rework, import-scope, orders, claude-code-roles, live-roles-dry, claude-login-renewal, claude-login-exchange, model-roles, live-claude-code-dry, limit-wait, service, init.
- Migration 34 on a copy of a database in daily use (`VACUUM INTO`, the original only read): 33 → 34, `integrity_check` ok, no foreign key broken; the one order stopped with its attempts used up now offers `retry`, `fail`, `cancel`, every other one is as it was.
