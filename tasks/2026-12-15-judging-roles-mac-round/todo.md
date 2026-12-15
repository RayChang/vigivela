# The Mac round of stage 5: the judging roles behind the wall for macOS

Started 2026-12-15 on a Mac, on branch `test/judging-roles-mac-round` from `origin/feature/judging-roles` at `20b801b` (contains `b1f6238`). The user asked for the brief's "Start" and "Part 1", exactly as written; no push and no merge. The brief has no heading "Part 2", so there is no Part 2 to run.

## Checklist

Start:

- [x] `AGENTS.md` read (identical to the one on `develop`)
- [x] `git fetch origin`; `b1f6238` is in `origin/feature/judging-roles`
- [x] Branch `test/judging-roles-mac-round` in its own worktree; its upstream unset so that a bare `git push` cannot reach `feature/judging-roles`
- [x] `bun --version` → 1.4.5 (1.3.11 or newer needed)
- [x] This task file, with the brief unchanged under "Brief"

Part 1:

- [x] Step 1: baseline. The three commands of the brief left 46 files out (Decision 1), so the suite ran whole as `bun run test`: 78 files, 23 failures
- [x] Step 2: the ten drill files of the stage on their own, before any change (the same 23 failures) and after
- [x] Step 3: each failure diagnosed with explicit hypotheses before any change (H1 to H3, and the bubblewrap engine)
- [x] Step 4: Mac-only drills in `test/integration/drill-holdout-case-names.test.ts`: a hidden file and a hidden directory named in another case; the same kept on disk under another case. They found no fault; the mutation of acceptance 4 turns them red
- [x] Step 5: a unit test that gives `macAdditions` a hidden file and a hidden directory (`test/unit/sandbox-runtime.test.ts`, last test)
- [x] Acceptance 4: the one-off change that drops a check's hidden paths from the Mac's profile makes named drills fail; undone (`git diff -- src/` empty)
- [x] `bun run build`, `bun run typecheck`, `bun run test` pass at the end (see Results)
- [x] KB capture of the lessons (`kb/wiki/lessons/judging-roles.md`, three entries; `kb/wiki/log/ray-chang.md`)
- [x] Before any commit: what it adds is read for names of people, addresses, directories of this machine and anything that looks like a key (a pattern search of every added line; its only hits were `maxTokens` in the new drill). Nothing is committed yet

## Acceptance criteria

As the brief's "Acceptance", points 1 to 4.

## Working notes

### Invariants

The brief's "What must hold", points 1 to 5. In short: weaken nothing to make it pass; a hidden path of a check is kept from every model by its own name, a link, or a name in another case; no role without a wall and an accepted policy; Linux behaviour unchanged, anything new behind a platform condition; no network, model key, coding agent or real home directory in any test.

### What the first run found, and why

Every failure was a drill that expects what only Linux shows, or a drill of the bubblewrap engine; none was the product wrong on a Mac. In every failing output the control file was there and nothing hidden was. The hypotheses, each checked before a line was changed:

- **The bubblewrap engine (11 tests).** `drill-holdout-links` (8), `drill-holdout` (the spawned command, 2; the evaluator's run, 1) loop over `ENGINES` without `skipIf(engineMissing(engine))`, the skip the other drills of the engine use (`test/helpers/wall.ts`: "on a Mac its drills are skipped by this condition"). They failed with "the bubblewrap wall is built for Linux, and this system is darwin" or timed out waiting for the seed's judgment.
- **H1: a hidden name shows in its directory, and answers "no such file" (9 tests).** On Linux a hidden directory is an empty tmpfs and a hidden file an empty file; on a Mac the profile denies both with errno 2, while the directory that holds them still lists their names. So `ls test/holdout` prints `ls: test/holdout: No such file or directory` (Linux: nothing), and `grep -rs MARK .` reports an error for each hidden name it cannot open and exits 2 (Linux: 1, nothing found). Reproduced apart from Vigivela with `sandbox-exec` and a profile that denies the two paths with errno 2: `ls test` → `holdout visible.txt`, `grep -rs` → `[found:2]` with `./test/holdout: No such file or directory` and `./holdout.key: No such file or directory`, `[dir:ls: test/holdout: No such file or directory]`; the control without hidden paths → `[found:1]`. Tests: `drill-holdout-links` srt (8, `[found:1]`), `drill-holdout` srt evaluator (`[dir:]`), `drill-canaries` (`[dir:]`, then `[found:1]`).
- **H2: `/bin/sh` is bash on a Mac (1 test).** `drill-judge`: the evaluator's `sh -c 'echo changed > written.txt'` in the read-only project. dash exits 2 when a redirection fails, bash 1 (`/private/var/select/sh -> /bin/bash`; `/bin/sh -c 'echo x > /nonexistent-dir/f'` → exit 1). Its output then says `Operation not permitted` (the runtime refuses the write), where Linux says `Read-only file system` (a read-only mount).
- **H3: the environment is longer than the tail the service keeps (1 test).** `drill-model-roles` asserts `PATH=` in the output of `env` behind the wall and the key's absence there. The service keeps the last 2000 characters of a run (`OUTPUT_TAIL_CHARS`, `src/engine/command.ts`). On a Mac the runtime adds its own variables (eight proxy variables, `SRT_SSH_PROXY_COMMAND`, `GIT_SSH_COMMAND`, `JAVA_TOOL_OPTIONS`) to the owner's `PATH` (849 characters on this machine): the tail began in the middle of the value of `PATH`, so the start of the environment was never looked at.

### Decisions

1. **The suite ran whole, not in the brief's three commands.** The brief passes quoted globs to `bun test`. Bun 1.4.5 takes them as filters of file names: the first command ran `test/unit` alone (338 tests, 32 files) and exited 0, its three globs matching nothing without a word; the second stopped with "The following filters did not match any test files". The brief's own check (files run against `find`) caught it: 32 against 78. A command run in the background here has no time limit, so `bun run test` ran as it is. Where a split is needed, the shell must expand the globs and give them as paths: `bun test --timeout 30000 ./test/unit/*.test.ts ./test/integration/[a-c]*.test.ts ./test/integration/do*.test.ts ./test/integration/drill-[a-l]*.test.ts`, then `bun test --timeout 30000 ./test/integration/drill-[m-z]*.test.ts ./test/integration/[e-z]*.test.ts`. Checked by the shell only (56 and 23 files, 79 in all with the new drill, none twice); not run.
2. **The bubblewrap drills are skipped on a Mac** by the condition the other drills of the engine use. Acceptance 1 expects them listed as skipped.
3. **Where a Mac answers in another form, the drill says `MAC ? <Mac> : <Linux>` at that line,** with the Linux side as it was. What each proves stays: grep's exit 2 does not by itself say that nothing was found, but grep prints what it finds, and the line beside it asserts no marker in the output.
4. **On a Mac the evaluator's `env` is printed compressed** (`env | gzip -9 | base64; cat result.txt`) and the drill unpacks it, so the whole environment is looked at for the key. A cut line does not unpack, and the drill would fail rather than prove less. The model is shown the packed line; no other assertion reads the output.
5. **The new drills are a file of their own, on a Mac only** (`skipIf(!MAC)`), so no Linux drill changes. They name the hidden file and directory in five cases, relative and absolute, from the worker's process (at intake and at work, mediated) and from the evaluator's run, and keep the files on disk as the checks file names them and under another case. They found no fault; the mutation of acceptance 4 turns both red, so they can.
6. **The unit test of `macAdditions` holds exact lines,** the ones the drills showed to work: `(deny file-read* file-read-data file-read-metadata file-write* file-write-create file-write-unlink file-write-data (subpath "<path>") (with errno 2))` for a hidden file and for a hidden directory, once each, nothing for one outside what is shown. The function is pure; the test runs on every system.
7. **The branch's upstream is unset,** so that a bare `git push` cannot reach `feature/judging-roles`.

### Changes to shared code (for the Linux machine to check)

No file under `src/` changed (`git diff -- src/` is empty after acceptance 4 was undone). Every change is in tests, and on Linux each condition takes its Linux side, which is the line as it was:

| File | Change | On Linux |
|---|---|---|
| `test/integration/drill-holdout.test.ts` | `test.skipIf(engineMissing(engine))` on the two loops over `ENGINES`; the evaluator's `[dir:]` as `MAC ? … : /\[dir:\]/` | `engineMissing` is false on Linux; the regex is the one it was |
| `test/integration/drill-holdout-links.test.ts` | `test.skipIf(engineMissing(engine))` on the loop over `ENGINES`; `[found:1]` as `MAC ? /\[found:2\]/ : /\[found:1\]/` | the same |
| `test/integration/drill-canaries.test.ts` | `[dir:]` and `[found:1]` as `MAC ? … : …` | the same |
| `test/integration/drill-judge.test.ts` | the second run's exit status `MAC ? 1 : 2`; its output `MAC ? /Operation not permitted/ : /Read-only file system/` | the same |
| `test/integration/drill-model-roles.test.ts` | the evaluator's command `ENV_RUN` (`env; cat result.txt` on Linux) and `environmentOf(run)` (the output itself on Linux) | the command, the recorded argv and both assertions are as they were |
| `test/unit/sandbox-runtime.test.ts` | one new test of `macAdditions` (pure, runs on Linux too) | new; should pass on Linux |
| `test/integration/drill-holdout-case-names.test.ts` | new file, Mac only | skipped on Linux (2 tests) |

To check on Linux: `bun run build && bun test --timeout 30000 test/integration/drill-holdout.test.ts test/integration/drill-holdout-links.test.ts test/integration/drill-canaries.test.ts test/integration/drill-judge.test.ts test/integration/drill-model-roles.test.ts test/integration/drill-holdout-case-names.test.ts test/unit/sandbox-runtime.test.ts`, then `bun run test`.

## Brief

# Brief: the Mac round of stage 5 (the judging roles on macOS)

You are in the Vigivela repository on a Mac. Stage 5 was built and verified on the project's Linux machine (`tasks/2026-12-14-judging-roles/todo.md`, "Results"). Two things could not be shown there, and this round shows them:

- **Part 1.** That the stage holds behind the wall for macOS. No test of this stage has run on a Mac.
- **Part 2.** That the judging roles work with a real model. Every test uses a stand-in. Part 2 is added to this brief when its script is in the branch; until this file has a heading "Part 2", there is no Part 2 to run.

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

## Results

Starting commit `20b801b` on `origin/feature/judging-roles` (contains `b1f6238`), Bun 1.4.5, macOS. Branch `test/judging-roles-mac-round`, no upstream. Nothing committed, pushed or merged.

### Before any change

| Command | Result |
|---|---|
| `bun install` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run build` | exit 0 |
| The brief's first split command (quoted globs) | exit 0, but `test/unit` only: 338 tests (334 pass, 4 skip) across 32 files; the three globs matched nothing (Decision 1) |
| The brief's second split command | exit 1: "The following filters did not match any test files" |
| `bun run test` | exit 1 after 816 s: 807 pass, 15 skip, 23 fail, 845 tests across 78 files. The conformance script did not run, the chain having stopped |
| `bun run scripts/checkpointer-conformance.ts` on its own | MemorySaver 710 pass / 10 fail (runner incompatibilities), BunSqliteSaver 710 pass / 10 fail, "same results as MemorySaver" |
| Step 2, the four files (`drill-holdout`, `drill-holdout-links`, `drill-judge`, `drill-canaries`) | 100 pass, 22 fail, 122 tests |
| Step 2, the six files (`drill-resolver`, `drill-clarify`, `drill-negotiate`, `drill-arbiter`, `drill-audit`, `drill-model-roles`) | 139 pass, 1 fail, 140 tests |

The 23 failures and their causes are under "What the first run found, and why".

### Acceptance 4: the one-off change

In `src/engine/sandbox-runtime.ts`, the Mac's profile was given `options.hidden` (the service's own directories) in place of `keptFrom(options, view)`, and the program rebuilt:

- `drill-holdout.test.ts`, "srt wall: the evaluator's run, which reads the hidden file and the hidden directory, shows nothing of them": **fail**, "the hidden directory lists as empty"; the run's output held the hidden file's marker, the key's content and `[dir:expect.txt]`.
- `drill-holdout-case-names.test.ts`: **both fail** (kept on disk as named, and under another case). This is the red the new drills had not shown, since they found no fault.

The change was undone: `git diff -- src/` is empty, `bun run build` exit 0, and every run below is on the program as it was.

### At the end

| Command | Result |
|---|---|
| `bun run typecheck` | exit 0 |
| `bun run build` | exit 0 |
| Step 2, the four files | exit 0: 111 pass, 11 skip, 0 fail, 122 tests (169 s) |
| Step 2, the six files | exit 0: 140 pass, 0 fail, 140 tests (184 s) |
| `bun test --timeout 30000 test/integration/drill-holdout-case-names.test.ts` | exit 0: 2 pass, 0 fail |
| `bun test test/unit/sandbox-runtime.test.ts -t 'on a Mac the profile closes a hidden file'` | 1 pass, 0 fail |
| `bun run test` | exit 0 after 674 s: 822 pass, 26 skip, 0 fail, 848 tests across 79 files; conformance: MemorySaver 710 / 10, BunSqliteSaver 710 / 10, "same results as MemorySaver" |
| KB lint (`.claude/skills/kb-wiki/scripts/lint.ts`) | 0 errors, 4 warnings, 2 info, none on the page this task changed (see Follow-ups). The generated report was restored to its committed version |

### The 26 skipped tests on this Mac

Bun does not name skipped tests in its output, so the list comes from the skip conditions; their count matches the run (15 before, 26 after).

- **The bubblewrap engine, which is built for Linux (22):** `drill-holdout-links` (8, the loop over `ENGINES`), `drill-holdout` (3: the spawned command in two modes, the evaluator's run), `drill-walls` (5), `drill-key-file` (2), `drill-machine-key` (1), `drill-claude-code` (1: "behind a wall that gives no network the agent is not started").
- **Linux only by design (4 in `test/unit`, 2 in `test/integration`):** `secrets.test.ts` "elsewhere a directory is the secrets directory by its exact name only" (a Mac's file system ignores case), `wall.test.ts` "a process that needs hosts is started only by a wall that can give them", `sandbox-runtime.test.ts` the two tests of the bridge programs, `drill-sandbox-runtime.test.ts` the two tests of bridges left by a killed service and of a system where the runtime cannot work.

### Pending

- **Linux check of the changed drills.** Nothing here was run on Linux. The command is under "Changes to shared code".
- **The brief's split commands** do not work on Bun 1.4.5 (Decision 1). The brief belongs to the branch `feature/judging-roles`; it is unchanged here.

### Follow-ups (not in this task's scope)

- `kb/wiki/decisions/autonomous-delivery.md`: the alias "blind judge" is the file name of `lessons/blind-judge.md`, and three **Resolved** questions do not say where the answer lives. `kb/wiki/index.md`: two one-liners over 200 characters. Found by the KB lint; they come from earlier commits (the committed report of `kb/wiki/lint-report-2026-12-15.md` says 0 warnings), and were left for whoever owns those pages.
