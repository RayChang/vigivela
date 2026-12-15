# Brief: the Mac round of stage 5 (the judging roles on macOS)

You are in the Vigivela repository on a Mac. Stage 5 was built and verified on the project's Linux machine (`tasks/2026-12-14-judging-roles/todo.md`, "Results"). Two things could not be shown there, and this round shows them:

- **Part 1.** That the stage holds behind the wall for macOS. No test of this stage has run on a Mac.
- **Part 2.** That the judging roles work with a real model. Every test uses a stand-in. Part 2 spends the user's money and starts only on the user's word, after Part 1.

Where this brief and the repository disagree, trust the repository and say so in the task file.

## Start

1. Read `AGENTS.md` at the repository root and follow it throughout (task file, red first, stop the line, evidence, deterministic tests, public contracts). This brief adds to it and replaces nothing in it.
2. Run `git fetch origin`. Base the work on `origin/feature/judging-roles`, which must contain commit `b1f6238`. Work on a new branch `test/judging-roles-mac-round` in a worktree of its own, the way this machine's rules say. Never commit on `feature/judging-roles`, `develop` or `main`.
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
   - `bash -c 'bun test --timeout 30000 ./test/unit ./test/integration/[a-c]*.test.ts ./test/integration/do*.test.ts ./test/integration/drill-[a-l]*.test.ts'`
   - `bash -c 'bun test --timeout 30000 ./test/integration/drill-[m-z]*.test.ts ./test/integration/[e-z]*.test.ts'`
   - (Corrected on 2026-12-15 after the Mac round: these lines first gave each pattern to `bun test` in quotes of its own, and Bun takes a quoted pattern as a filter of file names, so the first command ran `test/unit` alone and said nothing. The shell must expand the patterns. Check the number of files each command says it ran: 79 together on this branch.)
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

## Part 2: the judging roles with a real model

### Goal

Each of the four scenarios of `scripts/live-roles.ts` is run once on this Mac against the real model service, with the Mac's wall in force. Its records are kept in the round's task folder. Each of the five role calls (`negotiate`, `judge`, `resolve` at `clarify`, `resolve` at `unblock`, `arbitrate`) is either seen answered in a shape the service applied, or recorded as not brought about with the reason.

### What exists

- `scripts/live-roles.ts`: read its header first. It was written on the Linux machine and has never met a real model: `test/integration/live-roles-dry.test.ts` runs it against the stand-in model server, so its mechanics are tested and the model is what is new here. Its design, with the reason for each scenario, is in `tasks/2026-12-14-judging-roles/todo.md`, "Slice 11".
- Only the model API executor plays the roles, so the script needs an API key of the model provider, paid by use. A subscription login does not serve: Claude Code does not play a role yet.
- The worker of each order is the real model too. Each request tells it in plain words what to do for a role to be asked. A model that does otherwise leaves the role "not brought about", which is no failure of the product.
- What a run can spend: one scenario is one order, and the script never extends a budget or submits a second order for a scenario. `--max-tokens` (200000 when left out) is the budget of an order: the worker's calls and the resolver's stop at it. An intake call, a call of the evaluator and a call of the arbiter are not stopped by tokens; each ends after a fixed number of requests, and an order can make any of them more than once (a second draft after an objection, a second request for a change after a denial, a retry; there may be other ways: Open item 8 of the stage's task file). So 800000 tokens for all four scenarios is what a run of orders this small is expected to stay far under, and not a ceiling; nobody has measured it. A ceiling is a spending limit for the key, set by the user at the model provider.
- A script that is interrupted ends its service. Do not end it with a signal it cannot handle (`kill -9`): the service would be left running and calling. If that happens, find the service the script started and end it before anything else.

### Before anything is called

1. **Part 1 first.** Its acceptance points 1 and 2 hold. A live run behind a wall whose drills fail pays for finding what the free tests find.
2. **The script on this Mac.** The script was added to `feature/judging-roles` after Part 1 was written, so the round's branch may not hold it yet. Run `git fetch origin` and check that `git cat-file -e origin/feature/judging-roles:scripts/live-roles.ts` succeeds; where it does not, the branch was not pushed again yet: stop and tell the user. Then bring the round's branch onto it (`git rebase origin/feature/judging-roles` in the round's worktree, which holds only the round's own commits on top), and read this Part 2 again from the file as it is then: it may have changed.
3. **The dry run on this Mac**: `bun run build`, then `bun test --timeout 30000 test/integration/live-roles-dry.test.ts` passes. It calls no model.
4. **The user's word.** Do not start a live run on this brief alone. Ask the user once, in plain words: may Part 2 run now, and with which model (the executor's default when they name none). Tell them what it can cost as it is: four small orders, expected to stay far under 800000 tokens together, with no hard ceiling from the product for some of the calls; a spending limit for the key at the provider is the ceiling, if they want one. Wait for the answer.
5. **The key.** `bun scripts/live-roles.ts --project <dir>` makes the project directory and its key file and stops with status 2, calling nothing. Choose a directory outside the repository (for example `~/vigivela-live-roles`), so that the key can never be committed; where the user names a directory that already holds the key file, use that one. Tell the user the file and the line to put in (`ANTHROPIC_API_KEY=<the key>`), and wait until they say it is there. Never open, print, copy or move that file. Never put a key into a command, a variable, a record or the conversation, and never take a key from anywhere else on this machine.

### Steps

1. One scenario for a command, in this order, each with a record of its own: `bun scripts/live-roles.ts --project <dir> --only evaluator --out tasks/<the round's folder>/live/evaluator.json`, then `question`, `change`, `stuck`. With a real model a scenario takes minutes (the script gives an order at most 25). Where a command may not run that long in the foreground, run it as a background task of your own harness and wait for its end; never two at once, and never start one again while it runs.
2. After each run read its last lines and its record before the next one.
   - Status 0 and the role brought about: go on.
   - Status 0 and a role not brought about: read in the record what the worker did instead. Run that scenario once more. If the role is again not brought about, record it and go on.
   - Status 1: stop the line. No further live run until the cause is known. Say which it is:
     - the product is wrong: show it without a model first (a drill with the stand-in, seen red), then fix it;
     - the script is wrong: fix it and its dry test;
     - the model answered in a shape the service does not take: keep the call as recorded and say what it answered. Do not loosen what the service accepts to make a run pass; record it as an open point for the user with the options and a recommendation;
     - the model service failed for a moment (a call ended as `unavailable`, or an order was cancelled after its one retry): run that scenario once more.
   - Status 2: the key is not in the key file. Nothing was called. Go back to "The key".
3. **Runs allowed without asking again**: each scenario once, and each once more for the reasons above. Before any run beyond that, tell the user what the runs so far used (the records hold the tokens) and wait for their word.
4. Before a record is committed, read it for names of people, directories of this machine and anything that looks like a key. The script leaves out the directories it knows.

### What must hold

1. Everything under "What must hold" of Part 1.
2. The model key never enters the wall, and the script never reads it. Run no other live script (`scripts/live-model-api.ts`, `scripts/live-claude-code.ts`): they are not part of this round.
3. What the script counts as a failure stays as it is. A change to the script is a correction of a fault, with its dry test, never a way to make a run pass.
4. Linux stays as it is: a change to the script or to the product is listed in the task file so that the Linux machine can check it.

### Acceptance

1. A record of each of the four scenarios is in the round's task folder, with status 0, or with its cause found and recorded.
2. For each of the five role calls the task file says: brought about or not; what the role answered, in one plain sentence; whether the service acted on it. For one not brought about after its second run: what the worker did instead.
3. The task file says what the runs used: the model, and the tokens of each scenario by phase, from the records.
4. After any change: `bun run typecheck`, `bun run build` and `bun run test` pass on this Mac.

### Hand back

As for Part 1, and in the same plain words: what each role did with a real model, what the runs used, and what is still not shown. Not covered by this script: the `accept` gate in `auto`, a canary run with a real evaluator (both need a known-bad case first), and Claude Code as a role. Remind the user that the project directory still holds their key: they take the key out, or remove the directory, when it is no longer needed.

