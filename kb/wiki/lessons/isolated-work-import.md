---
title: Work copy, import and wall lessons
summary: Pitfalls found while building the work copy, the import with strict scope and the wall. Each entry names the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, execution, testing]
status: seedling
sources: [tasks/2026-12-12-isolated-work-and-import/todo.md, tasks/2026-12-12-isolated-work-and-import/spike/results.md, tasks/2026-12-12-real-agent-wall-spike/spike/results.md]
created: 2026-12-12
updated: 2026-12-12
---

# Work copy, import and wall lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-12-isolated-work-and-import/todo.md`. The decisions are on [[decisions/autonomous-delivery]].

## A step caught only the errors it had named

- **Failure mode.** The import caught the service's own error type (a claim that ended) and let everything else pass through. The work copy is written by the executor, so the executor decides which file system errors the service meets there: a directory closed to everyone made the comparison and the removal of the copy throw a plain error. The runner only logged it. The order stayed `running` with an active claim, and each restart repeated the same import on the same copy, so the order was stuck for good.
- **Signal.** An independent read-only check of the diff, which asked for each call that touches the copy what happens when it fails. No test had an executor that damaged its own copy.
- **Tripwire.** `test/integration/drill-import-scope.test.ts`, "a directory the executor made unreadable…" and "an import that fails part of the way…"; `test/unit/workcopy.test.ts`, "a directory of the copy that cannot be read…". For every step that reads something another party wrote, name what the order's state is after any error, not only after the errors the step expects. A step that can throw between "claimed" and "applied" needs an end that a person can see.

## A removal was inferred from what could not be seen

- **Failure mode.** A fix that only caught the error and went on would have reported every project file under an unreadable directory as removed by the executor, because the comparison did not find them. Inside the deliverables that removal would have been applied to the project.
- **Signal.** Writing the unit test for the unreadable directory: it locked a directory that held project files, and the expected list of deletions had to be written down.
- **Tripwire.** The same unit test asserts `deleted` is empty. "Not found" and "could not look" are different results; a comparison that cannot look must say so and conclude nothing.

## Two writes that only mean something together

- **Failure mode.** The fix above recorded the import, dropped the copy, and then blocked the order in a second write. A service stopped between the two would find, at its restart, a response and no copy, which is exactly what a finished import looks like. It would have reviewed the partial candidate, and a criterion that the first file alone satisfies would have closed the order as succeeded.
- **Signal.** The second independent check, which walked the restart from each point between two writes.
- **Tripwire.** `test/integration/drill-import-scope.test.ts`, "a service stopped hard right after an import broke off…" (it failed with `closed` where `blocked` was expected). When recovery tells states apart by what is on disk and in the record, list what each state leaves behind, and put every write that separates two states in one transaction.

## A whole-row comparison in a migration test

- **Failure mode.** The test that opens an older database compared whole rows with the rows before the migration, so any added column failed it, and the failure said nothing about whether earlier data changed.
- **Signal.** The full suite after adding one nullable column.
- **Tripwire.** `test/unit/database.test.ts` now compares each earlier column and requires each added column to be empty. A migration test states both halves: what must stay, and what the new part starts as.

## An absence that was asserted where nothing was present

- **Failure mode.** The drill of a check command behind the wall asserted that the command saw an empty home directory. The home directory of that test held nothing, so the assertion also held with the real home directory shown.
- **Signal.** A mutation run: the wall was changed to show the real home directory, and this drill still passed while another failed.
- **Tripwire.** The drill now puts a file there, and its twin without the wall asserts that the same command sees it (`test/integration/drill-walls.test.ts`). Every "it cannot see, reach or leave X" is paired with a run of the same script without the barrier that does see, reach or leave X; an assertion of absence with no such twin proves nothing. Break the barrier on purpose and watch the test fail before trusting it.

## A witness that lived inside what the barrier protects

- **Failure mode.** Fifteen older drills counted how often a check ran by a file the check wrote into the project. Once checks could not write there, they failed, though the behaviour they test had not changed.
- **Signal.** The full suite right after the wall was wired in (147 pass, 15 fail), and the first failure's output: "cannot create .runs: Read-only file system".
- **Tripwire.** Those files state at their top that they run without the wall and why; the wall has drills of its own. When a new barrier makes old tests fail, read each one and decide which of two things it is: a test of the old permission (keep it, in the mode where the permission exists) or a real break. Do not loosen the barrier to make them pass.

## A convenience that read the caller's wish as a permission

- **Failure mode.** To let tools installed under the home directory run, the wall showed the file of any program that lay outside what it showed. The program's path is part of the command line, and an executor writes its own command line. It could have named any executable file of the user's, or one in another attempt's copy, and read it behind the wall.
- **Signal.** The independent check, reading with a hostile executor in mind.
- **Tripwire.** `test/unit/wall.test.ts`, "a program named by a path must lie in what the wall shows…". For every input that widens what a confined process gets, name who chose the value. The owner's `PATH` and the owner's list may widen; a value the confined party supplies may only be looked up inside what is already shown.

## A deliberate break that left a real process behind

- **Failure mode.** A mutation run broke the wall on purpose (no process table of its own). The service that the worker's CLI starts for itself then survived the wall and ran on the host for 80 minutes. The drill's cleanup only knew the marked `sleep`, and its assertion only looked for that.
- **Signal.** A process listing made for another reason.
- **Tripwire.** `test/integration/drill-walls.test.ts` now asserts that the only service for the sandbox's state directory is the test's own, and its cleanup stops any other. A test of a barrier cleans up for the case where the barrier fails, since that is the case it exists for.

## A wait that matched itself

- **Failure mode.** An independent checker waited for its test run with `until ! pgrep -f "bun run test"`. The pattern matched the shell that ran the loop, so the wait never ended and the report came an hour late.
- **Signal.** The user asked whether there was a result.
- **Tripwire.** Briefs for a checker say: run the acceptance commands in the foreground with a time limit, and wait for nothing by process name. To count processes by name, use a pattern that cannot match the counting command (`[b]un run test`), or wait on a process id.

## A list of what is allowed, written on one machine

- **Failure mode.** The experiment permitted the agent two commands by their plain names. On the user's Mac the agent asked for the same commands behind a wrapper its setup there uses, the list refused them, and two of three rounds ended without a measurement. This project's wall had failed the same way on the Linux machine: it shows only what is listed, and the user's agent setup needed a script that was not.
- **Signal.** The runner prints the commands the agent was refused beside what the probe saw. Two rounds showed refusals and no probe result, one of them the round with no wall at all, so the cause could not be a wall.
- **Tripwire.** A round with refused commands and no probe result is reported as "no result", never as a finding about the wall. `run-agent.sh` permits the commands behind each wrapper named in `SPIKE_WRAPPERS`. For the product: whatever lists what an executor may run or see has to be tried against the owner's real agent setup on each machine, and a default that hides or refuses everything needs a way to learn what that setup uses.

## A check that read a shortened copy of what it checked

- **Failure mode.** Before a push to the public repository, the outgoing changes were searched for private details with `git diff … | grep`. On the machine in use, a hook rewrites `git` commands to a tool that condenses their output, so the search read a condensed diff and reported nothing, although a line it should have matched was there (a made-up home path in a test).
- **Signal.** A second search of the same changes, written differently, printed a line the first should have matched. Run with the plain program, the first search found two matches; through the hook, none.
- **Tripwire.** Search what plain git prints (the program by its full path, saved to a file), and print how many lines were searched. The search must find the made-up home path in `test/unit/wall.test.ts`; a search that does not find it has not read everything. After the discovery the whole history of every branch on the remote was searched this way (54 commits): the push had added no private detail.

## A barrier proven only with a stand-in for what it must contain

- **Failure mode.** The wall was built and proven with the scripted executor, and the first real agent was planned for three stages later. The first real run behind it refused every command: the user's agent settings name a hook whose script lies elsewhere under the home directory, which the wall hides. The wall also had no way to let the model service through, which a real agent cannot work without.
- **Signal.** The user's question after stage 1 ("it looks as if the AI cannot really work"), then a twenty-second run.
- **Tripwire.** `tasks/2026-12-12-real-agent-wall-spike/spike/run-agent.sh` gives a real agent one small task under each wall and judges the task from outside. Before a stage is built on a part whose worth depends on the real thing it will hold, run the smallest trial with the real thing first. The design had named "the walls stop real tools from working" as a likely failure and still put the trial last.

## A copy placed inside what it copies

- **Failure mode.** A work copy whose directory lay inside the project copied itself into itself until the path was too long.
- **Signal.** A unit test that made such a copy on purpose to test hidden directories (`ENAMETOOLONG`).
- **Tripwire.** `test/unit/wall.test.ts`, "the service's own directories stay hidden…", asserts that the copy's own directory is not in its manifest. In the product the copies live in the state directory, which is left out by name; the guard makes that hold wherever the state directory is.

## See Also

- [[decisions/autonomous-delivery]]
- [[lessons/acceptance-hardening]]
- [[lessons/phase-2]]
