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
- [x] Slice 5, a changed script is told: `bun test test/unit/changed-scripts.test.ts test/unit/request-text.test.ts test/unit/earlier.test.ts test/integration/drill-find-checks.test.ts test/integration/drill-deliver-by-itself.test.ts`
- [x] The specification, README, `kb/`, the version and `tasks/open-items.md`
- [x] By hand on a Mac; `init` by hand on copies of the three real projects (`trials/results.md`)
- [x] A fresh `dispatch-verifier`, then `bun run build`, `bun run typecheck` and `bun run test` once on Linux and once on the Mac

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
- A changed script is a criterion of the revision in force (`agreement_points`, as what a series takes over), not a field of the evaluator's request: so the verdict is on record, a fail goes back to the worker, and without an evaluator it waits for its owner, all by the ways that are there. It holds for every accepted check of the project, not only for those of the order, because a later order rests on them.
- Nobody who asks after a trying for a minute (a closed terminal): it is stopped.

- The repository is public: the projects are described in general words, without their names.
- The trials ran on copies under the job's own temporary directory. No command that deploys, migrates or seeds was run (one build is a `--dry-run`). Every command found ran behind the wall, without network; what ran outside it to compare is in `trials/results.md`.
- Assumption: the owner's yes before the trying is as good as a yes after it, because they cannot judge a command. To falsify: an owner who, shown the result, wants to leave one out. They can take it out of the file afterwards.
- Assumption: `"."` for every check found costs time only. To falsify: the length of a review in a project with slow checks, for an order that touches documents only.
- For slice 3: one helper for "applies to this path", used in `standingChecks` and `writeRefusal`; `takeBaseline` passes over `"."`. `covers` is shared with `hidden` and `dependsOn` and must not learn `"."`.
- Dropped: a check that becomes a gate by itself once its repair is in the main line (`review.md`, 4).
- The trials call the wall directly and copy with `cpSync`; the product is to share what lies below the rule in `commandChecksOn` (`stillAccepted`), and `copyForRun`.
- The CI files are read with `Bun.YAML`, so no package is added. A checker saw it work in Bun 1.3.14 (the oldest supported) and 1.4.5, and in a compiled program.

The follow-ups are in `tasks/open-items.md`, section 5, "From the design of 0.7.0".

## Results

Built on `feature/find-project-checks` from `4090948`, in one chain; `origin/develop` was still there when it ended.

A fresh verifier found two kinds of commands that would have become a gate that proves nothing (a failure that is swallowed, a snapshot test that updates itself) and four small ones. All were repaired in `9899830`, red first, and it passed them on a second look; two of the small gaps it named then are closed in `dfb2a12`, which it has not seen. After the repair the finder gives the same commands as before on the projects of this machine.

| Check | Linux (linux-4) | Mac (darwin-10) |
|---|---|---|
| `bun run typecheck`, `bun run build` | pass | build passes |
| `bun run test` | at `fd811c6`: 1716 pass, 25 skip, 0 fail; 313.11 s of 350.7 s; exit 1, for the missing entries of the new test files alone | at `7fbfda2`: 1691 pass, 50 skip, 0 fail; 126.06 s of 156.3 s; budget green, with three notices of a busy machine |
| `test-budget.ts --check` on that report, with the entries | exit 0 | |

By hand: `trials/results.md`, last section.

Not checked: GitLab CI, `just`, Go and Rust on a real project; a real repair order and a changed script before a real model (both need the plan, and the user's word); how long reviews take in a project with slow checks, now that every order carries them all.

Left for the user to decide: whether the Mac's wall shows Apple's command line tools by itself (`tasks/open-items.md`, section 5).

Released 2026-12-29, at the user's word.
