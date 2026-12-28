# A new project finds its own checks: the design

Asked for by the user on 2026-12-29 ("開始規劃「新專案自動找出該跑哪些檢查」的設計"). Only the design is asked for: no product code, no push, no quota of the plan. The design is `design.md`, the trials behind it `trials/results.md`.

- [x] Read what was decided before (17 and 22 of `tasks/2026-12-23-direction/todo.md`), the open items and the code of `init`, `checks`, the check runner and the wall
- [x] Find: which commands of 14 real projects look like checks, by reading only (`trials/find.ts`)
- [x] Try: the commands found in three of them, behind the real wall (`trials/try.ts`)
- [x] Write the design
- [x] A fresh agent checked it (`review.md`), and it was corrected by what was found
- [x] The user asked for `/cove` by a clean agent (2026-12-29). The skill refused the agent; what the agent checked in its place is in `review.md`, and the design was corrected again
- [x] `/cove`, started by the user (2026-12-29): `cove.md`, and the design corrected once more
- [ ] The user agrees to the design and to the sentences of the specification
- [ ] Then: a dispatch table for the six slices, and this file gets its acceptance commands for each

## Acceptance of this stage

- Each statement marked as tried in `design.md` has its run in `trials/results.md`.
- Nothing under `src/` and `docs/` is changed: `git diff --stat origin/develop -- src docs test` prints nothing.

## Working notes

- The repository is public: the projects are described in general words, without their names.
- The trials ran on copies under the job's own temporary directory. No command that deploys, migrates or seeds was run (one build is a `--dry-run`). Every command found ran behind the wall, without network; what ran outside it to compare is in `trials/results.md`.
- Assumption: the owner's yes before the trying is as good as a yes after it, because they cannot judge a command. To falsify: an owner who, shown the result, wants to leave one out. They can take it out of the file afterwards.
- Assumption: `"."` for every check found costs time only. To falsify: the length of a review in a project with slow checks, for an order that touches documents only.
- For slice 3: one helper for "applies to this path", used in `standingChecks` and `writeRefusal`; `takeBaseline` passes over `"."`. `covers` is shared with `hidden` and `dependsOn` and must not learn `"."`.
- Dropped: a check that becomes a gate by itself once its repair is in the main line (`review.md`, 4).
- The trials call the wall directly and copy with `cpSync`; the product is to share what lies below the rule in `commandChecksOn` (`stillAccepted`), and `copyForRun`.
- The CI files are read with `Bun.YAML`, so no package is added. A checker saw it work in Bun 1.3.14 (the oldest supported) and 1.4.5, and in a compiled program.

## Follow-ups for `tasks/open-items.md`, entered when a task commits there

- An ignored file of the owner's (an editor's or agent's private settings) is copied into the order's tree and can fail a format check for a reason that is not the order's (`copyIgnored`, `src/engine/repository.ts`; tried).
- An order shows as `ready` although a reviewer's comment on its request asks for changes (seen on 2026-12-29).
- Nothing says with which `PATH` the service was started, though its checks run with it (seen on 2026-12-28).
- A check that fails for a reason that is not the order's (a date that passed, a test that fails now and then, an updated program) uses up the order's attempts. Proposed: run it once on the order's start (`design.md`, "What it does not do").
- A word in a check's command that names a script is taken for a path (`restingChecks`, `src/engine/registered.ts`; tried). It holds for checks set by hand today; in slice 3 of this design.
