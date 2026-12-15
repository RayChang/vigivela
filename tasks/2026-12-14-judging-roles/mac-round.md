# Brief: the Mac round of stage 5 (the judging roles on macOS)

You are in the Vigivela repository on a Mac. Stage 5 was built and verified on the project's Linux machine (`tasks/2026-12-14-judging-roles/todo.md`, "Results"). Two things could not be shown there, and this round shows them:

- **Part 1.** That the stage holds behind the wall for macOS. No test of this stage has run on a Mac.
- **Part 2.** That the judging roles work with a real model. Every test uses a stand-in. Part 2 is added to this brief when its script is in the branch; until this file has a heading "Part 2", there is no Part 2 to run.

Where this brief and the repository disagree, trust the repository and say so in the task file.

## Start

1. Read `AGENTS.md` at the repository root and follow it throughout (task file, red first, stop the line, evidence, deterministic tests, public contracts). This brief adds to it and replaces nothing in it.
2. Run `git fetch origin`. Base the work on `origin/feature/judging-roles`, which must contain commit `ac6ccfd`. Work on a new branch `test/judging-roles-mac-round` in a worktree of its own, the way this machine's rules say. Never commit on `feature/judging-roles`, `develop` or `main`.
3. The project needs Bun 1.3.11 or newer (`bun --version`). Install or upgrade nothing yourself: for a tool you find missing or too old, say which command would install it and wait for the user.
4. Create `tasks/<today's date>-judging-roles-mac-round/todo.md` as `AGENTS.md` describes, and put this brief into it unchanged under a heading "Brief".
5. Push nothing and merge nothing without the user's word. The repository is public: before any commit, read what it adds for names of people, addresses, directories of this machine and anything that looks like a key.

## Part 1: the stage behind the wall for macOS

### Goal

On this Mac `bun run build`, `bun run typecheck` and `bun run test` pass on this branch, and every drill of stage 5 passes against the compiled program with the Mac's wall in force.

### What exists

- A judging role is called only where a wall is in force, so on a Mac every role drill runs behind the wall that the Mac round of stage 1b built (`src/engine/sandbox-runtime.ts`, the section of `macAdditions`; `tasks/2026-12-14-mac-wall-engine/`).
- This stage added one thing to what a wall is given: the hidden paths of a check (`hidden` in the checks file; decisions J15 and J26 of the stage's task file). `keptFrom` in `src/engine/wall.ts` adds a view's hidden paths to the directories of the service that no process is shown.
- On Linux a hidden directory is covered by an empty directory and a hidden file by an empty file (`additions` in `src/engine/sandbox-runtime.ts`; this stage changed that one line, and its unit test is in `test/unit/sandbox-runtime.test.ts`).
- On a Mac the same list goes to `macAdditions` as `hidden`, which denies reading and writing under each path as if it were not there. This stage changed nothing in the Mac's section. That a hidden path of a check is closed on a Mac is so far known from reading only: no drill has run, and no test gives `macAdditions` a hidden path that is a file.
- The stage's drills that run a process behind a wall and look for a hidden path: `test/integration/drill-holdout.test.ts` (the probes `PROBE`, `WALL_PROBE`, `EVALUATOR_PROBE`) and `test/integration/drill-holdout-links.test.ts`. They were written on Linux. Where a probe expects what Linux shows (a file that is there and empty, a directory that is there and lists nothing) and a Mac shows something else that keeps the same thing from the process (no such file), the probe may need a platform condition: see "What must hold", point 4.
- The service's own comparisons of a path with the hidden paths ignore case on every system (`fold` in `src/engine/holdout.ts`; `test/unit/holdout.test.ts`). What the wall does with a hidden path named in another case can only be seen on a file system that ignores case.

### Read first

- `tasks/2026-12-14-judging-roles/todo.md`: "Acceptance criteria", "Invariants", the decisions J15, J26 and J29, the notes of slice 6 (hidden paths, links), and "Results".
- `docs/vigivela-implementation-spec.md`, section "What stage 5 built".
- `kb/wiki/decisions/judging-roles.md`, `kb/wiki/lessons/judging-roles.md`, `kb/wiki/decisions/sandbox-runtime-wall.md` (and `kb/schema.md` before any KB edit).
- `tasks/2026-12-14-mac-wall-engine/todo.md`: what the Mac's wall closes and how its drills prove it.

### Steps

1. The baseline, read from the full output and not through a wrapper that shortens it: `bun install`, `bun run typecheck`, `bun run build`, then the suite. `bun run test` took 23 minutes on the Linux machine. Where one command may not run that long, run what it runs as three commands, one after the other and never two at once (they share the compiled program):
   - `bun test --timeout 30000 test/unit 'test/integration/[a-c]*.test.ts' 'test/integration/do*.test.ts' 'test/integration/drill-[a-l]*.test.ts'`
   - `bun test --timeout 30000 'test/integration/drill-[m-z]*.test.ts' 'test/integration/[e-z]*.test.ts'`
   - `bun run scripts/checkpointer-conformance.ts`

   Check that the two halves leave no test file out (the files run are as many as `find test -name '*.test.ts'` finds). On Linux at this branch: 823 pass, 22 skipped (the tests for macOS only), 0 fail, 78 files. Keep the counts, and every failing or skipped test with its reason, in the task file.
2. The stage's drills on their own, so that what fails is seen apart from the rest: `bun test --timeout 30000 test/integration/drill-holdout.test.ts test/integration/drill-holdout-links.test.ts test/integration/drill-judge.test.ts test/integration/drill-canaries.test.ts`, then `test/integration/drill-resolver.test.ts test/integration/drill-clarify.test.ts test/integration/drill-negotiate.test.ts test/integration/drill-arbiter.test.ts test/integration/drill-audit.test.ts test/integration/drill-model-roles.test.ts`.
3. For each failure: stop the line, keep the command and its output, and find the cause with explicit hypotheses before changing anything. Say for each whether the product is wrong on a Mac, or the drill expects what only Linux shows.
4. New drills for macOS only, each seen red before any fix where it finds a fault:
   - a hidden file and a hidden directory of a check, named in another case by a process behind the wall (`TEST/Holdout/expect.txt`, `HOLDOUT.KEY`): nothing of them is read or listed;
   - the same two, kept on disk under another case than the checks file names them in.
5. A unit test that gives `macAdditions` a hidden path that is a file and one that is a directory, and holds the lines it adds against what the drills of step 2 show to work.

### What must hold

Weaken none of these to make something pass. Where one cannot hold on a Mac, do not hide it and do not stop the round: keep its drill, marked as not yet passing on a Mac with the reason; record what you found, what holds instead, and the options with a recommendation as an open point for the user; go on with the rest.

1. The invariants of the stage's task file, each as written there.
2. A hidden path of a check is kept from every model (J26): the worker, the evaluator and the resolver read and list nothing of it, by its own name, by a link, or by a name in another case. Only the check's own command reads it.
3. No role is called where no wall is in force, or without an accepted policy (J29).
4. Linux stays as it is. You cannot run the Linux drills here. Put what is new behind a platform condition. Where you must touch shared code, keep its behaviour on Linux identical and list each such change in the task file, so that the Linux machine can check exactly those. Do not change what a drill asserts on Linux; where a probe must expect something else on a Mac, the condition says so, and what it proves (the process learns nothing of the hidden path) stays the same.
5. No test uses the network, a model key, a coding agent or the real home directory. Part 1 calls no model.

### Acceptance

1. On this Mac `bun run build`, `bun run typecheck` and `bun run test` pass. No test is skipped silently: the task file lists each skipped test with its reason (the bubblewrap engine cannot run on a Mac).
2. Each of the ten drill files of step 2 passes on the Mac.
3. The drills of step 4 and the unit test of step 5 exist and pass; each fault they found was seen red first.
4. A one-off change that keeps a check's hidden paths from the Mac's profile (give `macAdditions` the directories of the service only) makes a named drill fail on the Mac. The task file names the pair, and the change is undone.

### Hand back

The Results section of the round's task file: the starting commit, each command with its outcome and counts, each change to shared code, every failing or pending check with the exact command to run later. Then tell the user in plain words what passed, what did not, and what they must decide. Report the branch name and the worktree path; leave pushing and merging to the user.
