---
title: The suite and its machines lessons
summary: "What made the tests slow or red without a fault of the program: the machine's own programs, Apple's check of new files, the order of the files, a test's empty home; each with its signal and a tripwire."
category: lessons
tags: [lessons, testing, macos]
status: seedling
sources: [tasks/open-items.md, tasks/2026-12-22-test-overhaul/todo.md, tasks/2026-12-23-order-to-request/todo.md, tasks/2026-12-23-unrecorded-process-ends/todo.md, tasks/2026-12-28-order-small-faults/todo.md, tasks/2026-12-29-web-dashboard/todo.md, tasks/2026-12-29-add-project-page/todo.md]
created: 2026-12-30
updated: 2026-12-30
---

# The suite and its machines lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The sources are the task files named in the frontmatter.

## The tests asked the machine's own programs

- **Failure mode.** Since 0.8.0 a preview of `init` asks `gh` and `glab` whether they are logged in. The tests let it ask the ones installed on the machine. `glab` takes a third of a second for each question, so `init.test.ts` went from 8 s to 13 to 17 s, and a result depended on who was logged in.
- **Signal.** The time budget: the file was over its ceiling, run alone too.
- **Tripwire.** `makeSandbox` (`test/helpers/harness.ts`) puts a signed-out `gh` and `glab` first on the `PATH` (`test/helpers/signed-out/`). When the program learns to call another one, its stand-in goes there.

## A Mac asks Apple about every new program

- **Failure mode.** macOS asks Apple's notary service about each program when it is first run, a script that a test has just written included. One run of the suite asks about 320 times. An answer took 0.22 s on one evening and 0.32 to 0.34 s two nights later, and the files that write many scripts went over their ceilings. How much of the longer run this explains was not measured.
- **Signal.** Many files over their ceilings at once and none much slower by itself. The Mac's own log shows each question and how long it took (`log show`, process `syspolicyd`; seen on 2026-12-30, the log was not kept). With and without a VPN the answers took much the same.
- **Tripwire.** None in the suite. A script that is one file for all tests and linked to where it is needed is asked about once: a link to a known file took 0.008 s. A suspected cause on somebody's machine is measured before they are asked to change anything.

## The longest files stood next to each other

- **Failure mode.** Bun gives each worker a run of neighbours by name. The two longest files stood in one such run, and the other workers waited for it: 162 s in place of 125 s on the Mac.
- **Signal.** The ceiling of the whole run was passed while no file had become slower.
- **Tripwire.** `slowFirst` (`scripts/test-suite.ts`) hands Bun the measured times of `test/budget.json`.

## A red budget is no proof against the change

- **Failure mode.** A machine that is busy, or slower than on the day the ceilings were measured, turns the budget red for a change that costs nothing.
- **Signal.** The old and the new version, run in turn on the same machine, took the same time.
- **Tripwire.** That comparison comes before the change is blamed, and before a ceiling is raised. See also "A Mac suite was reported green from its whole-run line" in [[lessons/agent-coordination]].

## A test's own home has no keychain

- **Failure mode.** On a Mac Chrome waited for a person, because the empty home of the test holds no keychain. In the same run `script` lost an end of the input that came before the question was asked.
- **Signal.** Two drills that failed on the Mac only.
- **Tripwire.** `--use-mock-keychain` in `openTab` (`test/helpers/browser.ts`); a test sends the end of the input once it has seen the question.

## A test reached the login of the machine

- **Failure mode.** A drill about passwords made the Mac's keychain open a window and wait for a person. Live scripts found the installed Codex and copied 285 MB at each start.
- **Signal.** A drill that hung on the Mac; the size of the scripts' state directories.
- **Tripwire.** `withoutStoredLogins` (`test/helpers/remote.ts`) for repositories a test pushes from, and a path to Codex that does not exist in the live scripts that do not try it.

## Cleaning up at the end of a process that has none

- **Failure mode.** Under `bun test --parallel` the preload runs for each file and `process.on('exit')` never fires, so every test file left a home behind.
- **Signal.** What lay in the temporary directory after a run.
- **Tripwire.** The cleaning stands in `afterAll`. Once, a run counted 574 of 718 tests without a word and the cause was not found: the number of tests is compared with the run before.

## A drill read the end of an output that a long path had pushed away

- **Failure mode.** A drill judged the last 2,000 characters of what a check printed. A long `PATH`, longer still under `bun run` or in a worktree with a long name, pushed the wanted line out. It happened three times.
- **Signal.** A failure on one machine or in one worktree only.
- **Tripwire.** A check in a drill prints only the lines or names that matter.

## A trial below a `.claude` directory proves nothing

- **Failure mode.** Claude Code writes nothing below a `.claude` directory without an approval, so an order placed there stops with a question. Two trial runs were void.
- **Signal.** The question itself, in an order that had nothing to ask.
- **Tripwire.** A trial that lets Claude Code write lies in a directory with no `.claude` above it.

## See Also

- [[lessons/agent-coordination]]
- [[lessons/machine-setup]]
- [[lessons/dashboard]]
