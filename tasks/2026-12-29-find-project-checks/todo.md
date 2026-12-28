# A new project finds its own checks

Asked for by the user on 2026-12-29 ("開始規劃「新專案自動找出該跑哪些檢查」的設計"). The design is `design.md`, the trials behind it `trials/results.md`. On the same day the user agreed to the corrected design, its four departures from the earlier decisions and its sentences of the specification ("Approve"): 0.7.0 is built by it. Not covered, each asked for by itself: pushing, merging, releasing, and one real repair order on the user's plan.

- [x] Read what was decided before (17 and 22 of `tasks/2026-12-23-direction/todo.md`), the open items and the code of `init`, `checks`, the check runner and the wall
- [x] Find: which commands of 14 real projects look like checks, by reading only (`trials/find.ts`)
- [x] Try: the commands found in three of them, behind the real wall (`trials/try.ts`)
- [x] Write the design
- [x] A fresh agent checked it (`review.md`), and it was corrected by what was found
- [x] The user asked for `/cove` by a clean agent (2026-12-29). The skill refused the agent; what the agent checked in its place is in `review.md`, and the design was corrected again
- [x] `/cove`, started by the user (2026-12-29): `cove.md`, and the design corrected once more
- [x] The user agreed to the design and to the sentences of the specification (2026-12-29)
- [x] Slice 1, the finder, and slice 2, the `PATH` through a link: `bun test test/unit/find-checks.test.ts test/unit/why-failed.test.ts test/unit/wall.test.ts test/unit/sandbox-runtime.test.ts`
- [x] Slice 3, trying and accepting, and slice 6, the repair order: `bun test test/unit/trying.test.ts test/unit/found-checks.test.ts test/unit/protected-paths.test.ts test/unit/checks-file.test.ts test/integration/drill-find-checks.test.ts`
- [x] Slice 4, `init`, `doctor`, the report, the skill: `bun test test/integration/setup.test.ts test/integration/init.test.ts test/integration/doctor.test.ts`
- [ ] Slice 5, a changed script is told
- [ ] The specification, README, `kb/`, the version and `tasks/open-items.md`
- [ ] By hand on a Mac; `init` by hand on copies of the three real projects
- [ ] A fresh `dispatch-verifier`, then `bun run build`, `bun run typecheck` and `bun run test` once on Linux and once on the Mac

Dispatch: not split. The six slices are one chain on the same files, so the main session writes them, and a fresh verifier looks at the whole.

## Acceptance

- From no checks file to an order that a found check sends back, in one drill (`test/integration/drill-find-checks.test.ts`).
- Nothing is run before the owner's yes, and nothing is saved or left when it is broken off (same drill).
- An order that empties a script which an accepted check runs, or one that this calls, is told: to the evaluator, in the report and in the request; without an evaluator it waits for its owner.

## Working notes

- Finding is a read (`checks.find`) and goes by the commit fetched last; trying (`checks.try`) is a person's act, fetches first, and refuses when the commands are not the ones that were shown. The digest is of the commands alone, so a commit that changes none of them does not matter.
- The trying is a job in memory. Nothing of it is on record but the act; a killed service finds the process and the worktree by a file beside the tree (`trying.json`).
- The checks file is made by the command line from the accepted text and the results, and accepted by the digest of what it made. A file that is there and not accepted stops the search.
- A check that waits for its repair is known by having no paths and Vigivela's own sentence, so no field was added to the checks file.
- Nobody who asks after a trying for a minute (a closed terminal): it is stopped.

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
