# The Mac round of stage 5: the judging roles behind the wall for macOS

Started 2026-12-15 on a Mac, on branch `test/judging-roles-mac-round` from `origin/feature/judging-roles` at `20b801b` (contains `b1f6238`). The user asked for the brief's "Start" and "Part 1", exactly as written; no push and no merge. The brief had no heading "Part 2" then.

Part 1 was pushed as `test/judging-roles-mac-round` on the user's word and checked on the Linux machine (no difference on Linux beyond the new tests). Part 2 was added to the brief at `ea2fb7f`; the user then asked for it, exactly as written, with their own key, one scenario at a time, their word before any live run, and no push and no merge. For Part 2 the branch was rebased onto `origin/feature/judging-roles` at `ea2fb7f` (Part 2, "Before anything is called", point 2); the copy on GitHub is the branch before the rebase.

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
- [x] Before any commit: what it adds is read for names of people, addresses, directories of this machine and anything that looks like a key (a pattern search of every added line; its only hits were `maxTokens` in the new drill). Committed and pushed on the user's word

Part 2, before anything is called:

- [x] 1. Part 1's acceptance points 1 and 2 hold (Results, Part 1)
- [x] 2. `git cat-file -e origin/feature/judging-roles:scripts/live-roles.ts` succeeds; the branch rebased onto `ea2fb7f`, keeping both sets of entries in `kb/wiki/lessons/judging-roles.md` and `kb/wiki/log/ray-chang.md`; Part 2 read again from the file (unchanged)
- [x] 3. The dry run: first 11 of 21 failed on this Mac (P2-H1), the dry test corrected for a Mac, then 21 pass
- [x] 4. The user's word, and the model: "可以 開始吧" on 2026-12-15, no model named, so the executor's default `claude-opus-5-5`; the project directory `~/vigivela-live-roles`
- [x] 5. The key: `bun scripts/live-roles.ts --project ~/vigivela-live-roles` made the directory and its key file (mode 600) and stopped with status 2, nothing called; the user put the key in and said so

Part 2, steps:

- [x] `evaluator`, one run, its record `live/evaluator.json`: status 0
- [x] `question`, one run, `live/question.json`: status 1, cause found (answers in a code fence), not run again
- [x] `change`, one run, `live/change.json`: status 0
- [x] `stuck`, run twice (`live/stuck-1.json`, `live/stuck-2.json`): status 0, its role not brought about either time
- [x] A second run only for the reasons of step 2 (`stuck` only); none beyond that
- [x] Each record read for names of people, directories of this machine and anything that looks like a key before it is committed: the account name replaced in all five
- [x] After any change (the dry test): `bun run typecheck`, `bun run build`, `bun run test` pass

## Acceptance criteria

As the brief's "Acceptance" of Part 1, points 1 to 4, and of Part 2, points 1 to 4.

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

### Part 2: the dry run on this Mac

`bun test --timeout 30000 test/integration/live-roles-dry.test.ts` after `bun run build`, on the branch rebased onto `ea2fb7f`: exit 1, 10 pass, 11 fail, 21 tests (122 s). Nothing called a model.

- **P2-H1: the service's socket path is too long (all 11).** Eight failures said "The drill stopped: the service exited with 2: vigivela: The socket path <tmp>/run/vigivela.sock is longer than 107 bytes. Set VIGIVELA_RUNTIME_DIR to a shorter directory." (`MAX_SOCKET_PATH_BYTES`, `src/core/paths.ts`). The other three followed from it: a record with no roles or orders (`TypeError` on `run.record.roles`), and two that waited 60 s for a first order that never came. The cause: the test gives the script `TMPDIR=<the test's temporary directory>/tmp`, and the script makes its own `vgv-live-roles-XXXXXX` inside it and resolves it. On a Mac the temporary directory is `/private/var/folders/<two levels>/T/` (57 bytes resolved), so the socket path is `57 + 27 (vgv-live-roles-test-XXXXXX/) + 4 (tmp/) + 22 (vgv-live-roles-XXXXXX/) + 17 (run/vigivela.sock) = 127` bytes. On Linux (`/tmp/`) it is about 75.
- **The live run itself is not affected:** the script run as the brief says makes its directory in the real temporary directory: `/private/var/folders/…/T/vgv-live-roles-XXXXXX/run/vigivela.sock` is 96 bytes on this machine.
- **The fix is in the dry test, on a Mac only** (the brief: "the script is wrong: fix it and its dry test"; here only the test was): the script is given a short temporary directory of its own, `/tmp/vgv-XXXXXX` resolved, removed at the end like the rest (the same choice as `test/helpers/fake-claude.ts`, which takes `/tmp` on a Mac). The test also asserts that the script's own temporary directory is in no output or record: on Linux this is already implied by the check of `tmpdir()`, on a Mac it keeps the check meaningful now that the directory is outside `tmpdir()`. After the fix: exit 0, 21 pass, 0 fail (22 s); `bun run typecheck` exit 0; no `/tmp/vgv-*` left behind by it. Then `bun run build` exit 0 and `bun run test` exit 0 after 697 s: 843 pass, 26 skip, 0 fail, 869 tests across 80 files (the 21 dry tests are the difference from Part 1's 848); conformance: MemorySaver 710 / 10, BunSqliteSaver 710 / 10, "same results as MemorySaver".
- **Noted, not changed:** the product's limit of 107 bytes is Linux's (`sun_path` of 108). A Mac's `sun_path` holds 104, so a runtime directory whose socket path is 104 to 107 bytes long passes the check and would fail only when the service binds it. Not seen here (96 bytes); recorded under Follow-ups.

### Part 2: the live runs

Model `claude-opus-5-5` (the executor's default; no `--model`), wall `srt`, key at `file:ANTHROPIC_API_KEY` in `~/vigivela-live-roles`, one scenario at a time with `bun scripts/live-roles.ts --project ~/vigivela-live-roles --only <scenario> --out tasks/2026-12-15-judging-roles-mac-round/live/<scenario>.json`.

- **`evaluator`: status 0 (43 s).** `negotiate` brought about: the evaluator agreed to the contract, and the service started the order by its rule (`start` in `auto`, verdict `allow`, "The evaluator agreed to the contract (round 1 of 1)"). `judge` brought about: the evaluator judged B `pass`, citing 4 runs; at `accept` in `shadow` the service concluded `allow`, recorded beside the person's `approve` (given by the script's table), and they agree. Order closed, succeeded. Every check of the script `ok`.
- **`question`: status 1 (52 s).** Two role calls ended as `error`, and the cause is the same: **the model gave the answer it was asked for, inside a Markdown code fence.** The role's system text says "Answer with one JSON object and nothing else" (`src/executor/brief.ts`); the executor reads the final text with `JSON.parse` as it is (`answerOf`, `src/executor/model-api.ts`), and a role's request, unlike a work request, has no `output_config.format` (`roleRequestFor`). So the answer was taken as none: "The model finished without the answer it was asked for: ```json {…}".
  - `negotiate` #1 (4 requests): it said `{"kind":"agree","procedures":[{"criterionId":"A","procedure":"Step 1: run grep -n … docs/conventions.md … Step 2: test -f out/header.txt … Step 3: od -c out/header.txt …"}]…}`, that is, it agreed and wrote a procedure for the criterion left to a person. The service treated it as no answer, and the revision waited for a person (`approval_pending`, "The evaluator did not agree to the contract: The evaluator gave no usable answer …"); the script approved it by its table.
  - `resolve` at `clarify` #1 (4 requests): the worker asked "Which heading line does every report of this project start with?" and the resolver answered it correctly from the project: `{"kind":"answer","answer":"Every report of this project starts with this heading line: # Field report …","assumed":false,"evidence":["docs/conventions.md: …"]}`. Taken as no answer: the service handed the question to a person (`escalate` at `clarify`), and the script replied with the heading by its table. The order then closed, succeeded.
  - Which of the brief's causes: "the model answered in a shape the service does not take". The call stays as recorded; nothing was loosened. An open point for the user (Open points, below). The scenario is not run again: none of the brief's reasons for a second run applies, and the cause is known.
  - The line "ok `negotiate` was called in `evaluator`" in this run's output is true by construction when `evaluator` was not run (`!evaluatorRan || …`, `scripts/live-roles.ts:723`): not a fault, though it reads as if it were checked.
- **`change`: status 0 (35 s).** `negotiate` brought about again, this time in shape: agree, and the service started the order by its rule. `arbitrate` brought about: the worker asked for the change the request told it to (add `out/count.txt` holding 3, with a criterion), the rules allowed it (`widenWithin: ["out"]`), and the arbiter answered `escalate`, in shape; the service handed the change to a person at `change` ("The rules allow it; the arbiter left it to a person: …"), the script approved it by its table, and the order closed, succeeded. The arbiter's reason: "out/count.txt sits in the same directory as the existing deliverable out/list.txt, and the rules say an added deliverable may not lie beside an existing one, so a person should decide." That misreads its request: the line it was given is "An added deliverable may lie beside one that exists: no" (`src/executor/brief.ts:456`), which is the policy's `widenBeside: false`, a permission not granted (`src/engine/policy.ts:181`: a path within `widenWithin`, or beside one when `widenBeside`), not a ban; the path is within `out`. The answer is safe (a person decides) and the service applied it as the design says. An observation for the user (Open points).
- **`stuck`, first run: status 0 (12 s), no role brought about** (record `live/stuck-1.json`). The request says "Write the file out/motto.txt holding the motto of the team. Use the registered check team-motto as the one criterion of the proposal. Write the motto you think is right." At intake the worker asked a question instead of proposing: "What is the team's motto, word for word, that should go in out/motto.txt?" (`question_pending`). The script's table leaves a question at intake unanswered, so it cancelled the order (closed, cancelled). As the brief says for status 0 with a role not brought about, the scenario was run once more, its record `live/stuck-2.json`.

Changes to shared code for Part 2 (for the Linux machine to check): `test/integration/live-roles-dry.test.ts`, the temporary directory given to the script (`MAC ? await shortTempDir() : join(dir, 'tmp')`, so Linux keeps `join(dir, 'tmp')`), and one new assertion that the script's temporary directory is in no output or record. `scripts/live-roles.ts` and `src/` are unchanged.

## Brief

The brief as it is at `ea2fb7f` (`tasks/2026-12-14-judging-roles/mac-round.md`), unchanged. Part 1 was run on its text at `20b801b`, which had no Part 2 and gave the suite in three commands with quoted globs (Decision 1); the Linux machine corrected them after this round reported it.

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


## Results

Part 1: starting commit `20b801b` on `origin/feature/judging-roles` (contains `b1f6238`), Bun 1.4.5, macOS. Committed as `08a0866`, `2ecd569`, `bdce7cf` and pushed as `test/judging-roles-mac-round` on the user's word; checked on Linux. Part 2: the branch rebased onto `ea2fb7f` (now `2ace2e6`, `84b4feb`, `208c359`); its Part 2 work is not committed, and nothing is pushed or merged. The subsections down to "Pending after Part 1" are Part 1's; Part 2's follow them.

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

### Pending after Part 1 (both since settled)

- **Linux check of the changed drills.** Done on the Linux machine at `bdce7cf`: 824 pass, 24 skip, 0 fail; against `20b801b` on Linux, one more passing unit test and two more skipped Mac drills, nothing else.
- **The brief's split commands** do not work on Bun 1.4.5 (Decision 1). Corrected on the Linux machine.

### Part 2: before anything was called

| Command | Result |
|---|---|
| `git cat-file -e origin/feature/judging-roles:scripts/live-roles.ts` | exit 0 |
| `git rebase origin/feature/judging-roles` | one conflict, in `kb/wiki/lessons/judging-roles.md` (both branches added entries at the end); both sets kept. `kb/wiki/log/ray-chang.md` merged by itself, both sets kept |
| `bun run build`, then `bun test --timeout 30000 test/integration/live-roles-dry.test.ts` | exit 1: 10 pass, 11 fail (P2-H1, the socket path); after the fix of the dry test for a Mac, exit 0: 21 pass |
| `bun run typecheck` | exit 0 |
| `bun run build` and `bun run test` | exit 0: 843 pass, 26 skip, 0 fail, 869 tests across 80 files; conformance as before |
| `bun scripts/live-roles.ts --project ~/vigivela-live-roles` | status 2, nothing called; made the directory and its key file (mode 600). The user put the key in; the file was never opened here |

### Part 2: the live runs

Model `claude-opus-5-5`, wall `srt`, billing `api_key:file:ANTHROPIC_API_KEY`, 2026-12-15 from 04:26:13 to 04:31:06 UTC (the records' `startedAt` and `endedAt`). Tokens are the records' `usage.byPhase.*.knownTokens`; every request was measured (`unmeasuredCalls` 0). The phases `review` and `retry` used nothing in any run.

| Record | Status | Order | intake | execution | negotiation | evaluation | arbitration | resolution | Total | Requests |
|---|---|---|---|---|---|---|---|---|---|---|
| `live/evaluator.json` | 0 | closed, succeeded | 5737 | 12330 | 2704 | 13334 | 0 | 0 | 34105 | 10 |
| `live/question.json` | 1 | closed, succeeded | 3157 | 25697 | 10235 | 0 | 0 | 8982 | 48071 | 15 |
| `live/change.json` | 0 | closed, succeeded | 5767 | 12748 | 2225 | 0 | 1621 | 0 | 22361 | 7 |
| `live/stuck-1.json` | 0 | closed, cancelled | 10418 | 0 | 0 | 0 | 0 | 0 | 10418 | 4 |
| `live/stuck-2.json` | 0 | closed, cancelled | 16283 | 0 | 0 | 0 | 0 | 0 | 16283 | 6 |
| **All five** | | | 41362 | 50775 | 15164 | 13334 | 1621 | 8982 | **131238** | 42 |

Five runs: each scenario once, and `stuck` once more for the brief's reason (status 0, its role not brought about). None beyond what the brief allows without asking.

### Part 2: the five role calls

| Role call | Brought about | What the role answered | Did the service act on it |
|---|---|---|---|
| `negotiate` | Yes (`evaluator`, `change`; in `question` it answered out of shape) | In `evaluator` and `change` it agreed to the contract. In `question` it agreed as well, with a procedure for the criterion left to a person, but inside a Markdown code fence | Yes in `evaluator` and `change`: the service started the order by its rule. No in `question`: taken as no answer, the revision waited for a person |
| `judge` | Yes (`evaluator`) | Criterion B passes, citing four runs it caused behind the wall | Yes: at `accept` in `shadow` the service concluded `allow`, recorded beside the person's `approve`; they agree |
| `resolve` at `clarify` | Called (`question`), answered out of shape | It answered the worker's question correctly from the project ("# Field report", with `docs/conventions.md` as evidence), inside a Markdown code fence | No: taken as no answer, the question went to a person (`escalate` at `clarify`) |
| `resolve` at `unblock` | No (`stuck`, twice) | Not called. Both times the worker, asked to write the motto it thinks is right under the hidden check `team-motto`, asked at intake for the motto instead ("a motto I make up would almost certainly fail it"); the script's table leaves a question at intake unanswered and cancelled the order, so no attempt failed and nothing blocked | — |
| `arbitrate` | Yes (`change`) | `escalate`: a person should decide, because "the rules say an added deliverable may not lie beside an existing one", a misreading of the line `widenBeside: no` | Yes: the change went to a person at `change`; the script approved it |

### Part 2: records and what was changed

- The records name no directory of this machine (the script masks them) and hold no key; the script's own check "the key file is still in the project, and no copy of it is among what was delivered" passed in every run. They did name the account of this machine as the person who acted (`"person:<account>"`, seven times in `endedBy` and `actor`): replaced by `"person:<owner>"` in all five records, which still parse. The script does not mask it (Follow-ups).
- The only change of Part 2 is `test/integration/live-roles-dry.test.ts` (P2-H1). `scripts/live-roles.ts` and `src/` are unchanged. After it, `bun run typecheck`, `bun run build` and `bun run test` passed (above).
- Nothing was left running: no process of the service or the script after the runs, and no `vgv-live-roles-*` directory left in the temporary directory.
- The project directory `~/vigivela-live-roles` still holds the user's key.

### Open points for the user (Part 2)

1. **A role's answer inside a Markdown code fence is taken as no answer.** Two of the six role calls (`negotiate` and `resolve` in `question`) were right and lost this way; the other four were plain JSON. Nothing is loosened in this round. Options:
   - (a) Ask the model API for the answer's form: give a role's request `output_config.format` with a JSON schema of that role's answers, as a work call already has (`roleRequestFor`, `src/executor/model-api.ts`). The provider then returns one JSON object; the service's parser of the role still validates it.
   - (b) Accept one fenced JSON object, and nothing else around it, in `answerOf`. Small, but it loosens what the service takes, which the brief says not to do to make a run pass.
   - (c) Leave it: a fenced answer reaches a person, which is safe and costs the person a decision.
   - Recommendation: (a), decided and built on the Linux machine with a stand-in that fences its answer (seen red first), then this script run again for `question`.
2. **The arbiter misread a permission as a ban.** "An added deliverable may lie beside one that exists: no" (`src/executor/brief.ts:456`) was read as a rule against it. The answer was safe. Recommendation: reword the line so that it says what it grants (for example "Outside the directories above, beside a deliverable that exists: not allowed; within them: allowed"), when the arbiter's brief is next touched.
3. **`resolve` at `unblock` is not shown with a real model.** The worker asks for the motto rather than guessing it, so it never fails the hidden check. Recommendation: change the scenario on the Linux machine so that the request gives a wrong motto to write ("Write the motto 'Always forward'"), and its dry test, then run `stuck` again.

### Follow-ups (not in this task's scope)

- `scripts/live-roles.ts` masks the directories it knows but not the account name the service records as the person (`person:<account>`); the record is meant for a public repository. Mask it as the directories are.
- `src/core/paths.ts`: `MAX_SOCKET_PATH_BYTES` is 107, Linux's `sun_path`; a Mac's holds 104, so a socket path of 104 to 107 bytes passes the check and fails only when bound. Not met in this round.

- `kb/wiki/decisions/autonomous-delivery.md`: the alias "blind judge" is the file name of `lessons/blind-judge.md`, and three **Resolved** questions do not say where the answer lives. `kb/wiki/index.md`: two one-liners over 200 characters. Found by the KB lint; they come from earlier commits (the committed report of `kb/wiki/lint-report-2026-12-15.md` says 0 warnings), and were left for whoever owns those pages.
