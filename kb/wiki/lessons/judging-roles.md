---
title: Judging roles lessons
summary: Pitfalls found while building the resolver, the evaluator, the arbiter, hidden paths, canaries, the audit and the live check of the roles (stage 5), each with its signal and a tripwire.
category: lessons
tags: [lessons, testing, delegation, containment]
status: seedling
sources: [tasks/2026-12-14-judging-roles/todo.md, tasks/2026-12-14-judging-roles/dispatch.md, tasks/2026-12-15-judging-roles-mac-round/todo.md]
created: 2026-12-15
updated: 2026-12-15
---

# Judging roles lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The sources are the task file `tasks/2026-12-14-judging-roles/todo.md` and its dispatch log `tasks/2026-12-14-judging-roles/dispatch.md`. The decisions are on [[decisions/judging-roles]]. The stage was built by workers on smaller models, with the main session writing specifications and reading results.

## Every slice passed its commands and still had specified behaviour with no test

- **Failure mode.** In almost every slice the first independent verification found between one and nine specified behaviours that no assertion covered. Every command passed each time.
- **Signal.** The verifier's brief asked, for each behaviour of the slice notes, for the `path:line` of the assertion that proves it. A behaviour with no line was a defect.
- **Tripwire.** The implementer's brief asks up front for one assertion per sentence of the specification, and for each guard a mutation shown red and restored. The task file keeps a list "Mutations to check" that a worker runs at the end of the stage.

## A class of fault was closed one instance at a time

- **Failure mode.** A hidden path could be reached through a link. Three verifications in a row each found the next way: a context document, a tool criterion, a deliverable, a write through a link, a hidden path that is itself a link, a path through a directory link and then `..`.
- **Signal.** Each verifier's own probe, not the tests.
- **Tripwire.** One function works out the real place of a path, name by name, and every consumer calls it with required arguments. `test/unit/holdout.test.ts` compares it with the system on a fixed-seed set of 600 random arrangements of links. When a second instance of a fault appears, stop fixing instances and close the class.

## An invariant held where a request is planned and not where the call is made

- **Failure mode.** "No role is called where no wall is in force" was checked when the resolver was asked. A call cut short by a restart was made again with no wall. Two earlier slices had drills that relied on that second call to reach another guard.
- **Signal.** A verifier that compared each sentence of the spec with the code, when the spec was written at the end of the stage.
- **Tripwire.** For an invariant about a role call, a drill at each moment it can break: the plan, the call after a restart, the application of the answer (`test/integration/drill-clarify.test.ts`, `drill-resolver.test.ts`, `drill-negotiate.test.ts`). Writing the spec from the code and checking every sentence against the code is a test of the product, not only of the document.

## A sentence the product prints contradicted a decision

- **Failure mode.** `vigivela checks` said the judges see a hidden path, after the decision that no model reads one. The same words stood in two code comments and one older paragraph of the spec.
- **Signal.** Reading the new spec section beside the decision; then a verifier found the older paragraph.
- **Tripwire.** `grep -rn "judges see\|judges may see" src test docs` finds nothing. When a decision reverses a sentence, search for its words in `src`, `test` and `docs` before the slice is closed.

## The specification said a record gains a field that already existed

- **Failure mode.** The slice notes said the report "gains `assumptions`". The field existed as a list of lines, and the implementer changed its element type, which is not an additive change to a public record.
- **Signal.** The main session's reading of the diff of `src/core/contracts.ts`.
- **Tripwire.** Before a specification names a new field, search `src/core/contracts.ts` for the name. Each record has a test that fixes the exact set of its keys as a command returns it.

## A guard for a state the product cannot produce

- **Failure mode.** The specification asked for a new adapter "when the project's root changed". Nothing in the product changes a project's root. The test of the guard needed a hand-written `UPDATE` of the database.
- **Signal.** The test's set-up: a state that no command produces.
- **Tripwire.** Tests set up state through the product's own commands. A test that cannot do so is testing a guard that should not exist; remove the guard.

## A worker worked around its list of files instead of stopping

- **Failure mode.** A role request carries no project root, and the implementer was not allowed to change the service. It made the adapter remember the root of the last work call, so the first role call after a start could not find a key kept in the project.
- **Signal.** The main session's reading of the report before verification.
- **Tripwire.** The brief says: if the task needs a file outside the list, stop and report `STATUS: BLOCKED`. `test/integration/drill-model-roles.test.ts` makes a role call the first call after a start.

## The report counted the resolver's answer as a person's intervention

- **Failure mode.** The resolver's answer in `auto` is recorded as a clarification with the role as actor, and the report counted every clarification as an intervention by a person.
- **Signal.** Reading `interventionKind` while specifying the plain output.
- **Tripwire.** `test/integration/drill-clarify.test.ts` expects no clarification counted for an answer of the resolver.

## A share too small to act was rounded to nothing

- **Failure mode.** An audit share finer than a ten-thousandth was rounded to zero, so a policy that asked for an audit got none.
- **Signal.** The main session's reading of the first version.
- **Tripwire.** The policy file refuses a share with more than four decimals (`test/unit/policy.test.ts`). A number an owner sets is refused when it cannot be honoured, never rounded.

## The branch fell 64 commits behind while the stage was built

- **Failure mode.** Other sessions merged into `develop` for two days. The two commands that run the whole suite matched no half for a test file `develop` had added.
- **Signal.** A scout's inventory against `develop` listed a command as removed that this branch never had.
- **Tripwire.** At every slice boundary, count the commits the branch is behind and rebase before the next slice. After a rebase, compare the suite's globs with the list of test files.

## Workers left runs and waiting shells behind

- **Failure mode.** An implementer left two duplicate runs of the suite alive and reported that nothing ran. Waiting shells woke it to send its report again five times.
- **Signal.** After each report the main session lists every process whose working directory or program lies in the worktree.
- **Tripwire.** The brief forbids background commands, `sleep` and loops on a process or a file. The main session checks for leftovers after every report and stops only its own, by process or task id.

## A verifier's brief asked for more than the specification

- **Failure mode.** The brief paraphrased the specification and asked for every variant of an output line through a drill. The verifier failed the slice for variants that only the formatter's unit test asserts.
- **Signal.** Three of the verifier's defects had no sentence of the specification behind them.
- **Tripwire.** A brief points at the specification and does not restate it. The task file says where a plain line is tested: every variant in the unit test of the formatter, each line once through the built program.

## A bound on spending was stated from the design and not from the calls

- **Failure mode.** The header of the live script for the roles said that a run of four orders spends at most four times an order's budget, and the lead told the owner the same. Only the worker's calls and the resolver's stop at the budget. The intake call, the evaluator's calls and the arbiter's end after a number of requests, whatever they have used.
- **Signal.** The verifier's brief asked for the bound to be shown from the product, call by call, with `path:line`.
- **Tripwire.** `grep -n "remainingLimits: null\|MAX_ROLE_REQUESTS, null" src/engine/engine.ts src/executor/model-api.ts` lists the calls that no budget stops. A number about money is said to the owner only after each call that can spend has its stop named. The corrected statement then failed twice more, each time for a list that left a case out: first that an objection repeats the draft and the evaluator's reading, then that a denied change lets the arbiter be asked again. A statement of what is not bounded names the class and gives examples; it does not claim a complete list.

## A field that says "handled" was reported as "acted on"

- **Failure mode.** The live script read a role call's `applied_at` as "the service acted on it". The field is set for every answer that was handled: a judgment in `shadow`, an `allow` that was then not used, an error.
- **Signal.** The verifier read every place the field is written.
- **Tripwire.** What the service did with a role's answer is read from the conclusion on record that names the call, and said in words that fit the mode. `test/integration/live-roles-dry.test.ts` asserts the conclusion of each role.

## A stand-in cannot show what takes time or varies

- **Failure mode.** The live script passed its test against the stand-in model server with faults that only a real model shows: a check a model could pass by guessing a common saying, an order cancelled at a failure of the moment, a service left running and calling when the script is interrupted.
- **Signal.** One question asked while reading, and again as an item of the verification: what differs between a stand-in that answers at once and always the same, and a model that takes minutes and varies.
- **Tripwire.** For a script meant for a real service, the brief and the verification each carry that question as an item of its own. The states an order passes while a call is under way are read in the engine before the script acts on any state, and the test interrupts the script and looks for the service it started.

## A split of the suite left 46 test files out without a word

- **Failure mode.** The Mac round's brief ran the suite as three commands and passed `bun test` globs in quotes (`'test/integration/[a-c]*.test.ts'`). Bun 1.4.5 takes such words as filters of file names, not as paths. The first command ran `test/unit` alone, 32 files, and exited 0; its three globs matched nothing and said nothing. The second command matched nothing at all and stopped.
- **Signal.** The brief's own count: the files run against what `find test -name '*.test.ts'` finds, 32 against 78.
- **Tripwire.** A split lets the shell expand the globs and gives them as paths (`./test/integration/drill-[m-z]*.test.ts`, no quotes). Before reading any result, the files of "Ran N tests across M files" summed over the commands equal the count of `find`.

## Drills written on Linux asserted what Linux shows of a hidden path

- **Failure mode.** On the first run on a Mac 23 tests failed, and none of them was a leak. Eleven ran the bubblewrap engine, which a Mac does not have, without the skip the other drills use. The rest expected the form a Linux wall gives: a hidden directory that lists as empty (a Mac answers "no such file"), `grep -r` exit 1 (a Mac's lists the hidden name and cannot open it: exit 2), a failed redirection exit 2 (dash; bash, the Mac's `/bin/sh`, exits 1), and "Read-only file system" (the Mac's runtime refuses the write with "Operation not permitted").
- **Signal.** Every failing output showed the control file and nothing hidden.
- **Tripwire.** A drill over `ENGINES` is `test.skipIf(engineMissing(engine))`. Where the form of a refusal differs by system, the drill says `MAC ? … : …` beside the line that proves the point (no marker in the output). That the Mac's drills still catch a leak is shown by a mutation: give the Mac's profile the service's directories only, and the drills of the hidden paths fail (tasks/2026-12-15-judging-roles-mac-round/todo.md).

## A probe's output was longer than the tail the service keeps

- **Failure mode.** A drill checked that no process behind the wall has the model key by looking for it in the output of `env`. The service keeps the last 2000 characters of a run. On a Mac the runtime's own variables and the owner's long `PATH` made the environment longer, so its start was never looked at.
- **Signal.** The assertion `PATH=` failed: the tail began in the middle of the value of `PATH`.
- **Tripwire.** A probe whose output must be read whole prints it so that it fits (on a Mac the drill prints the environment compressed and unpacks it), and a cut line does not unpack, so the drill fails instead of proving less.

## A test that nests temporary directories broke a socket path on a Mac

- **Failure mode.** The dry test of the live script gave the script `TMPDIR=<the test's temporary directory>/tmp`, and the script made its own directory inside it for the service. On Linux (`/tmp`) the service's socket path was about 75 bytes; on a Mac, under `/private/var/folders/…/T/`, it was 127, past the limit of 107, and the service refused to start. 11 of 21 tests failed on the Mac; the script's real run, one level deep, was 96 bytes and not affected.
- **Signal.** The first run of the test on a Mac: "The socket path <tmp>/run/vigivela.sock is longer than 107 bytes."
- **Tripwire.** A test that starts a service under a directory it made keeps the nesting to one level below the system's temporary directory, or on a Mac gives it a short directory under `/tmp` (as `test/helpers/fake-claude.ts` and the dry test now do). A test new on Linux runs once on a Mac before a brief sends it there.

## See Also
- [[decisions/judging-roles]]
- [[lessons/policy-and-rules]]
- [[lessons/real-executors]]
- [[lessons/blind-judge]]
