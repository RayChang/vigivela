---
title: Machine setup lessons
summary: Pitfalls found while building the machine settings, the wall looked for again, the try-out and vigivela setup, and while running the suite on the user's Mac, each with its signal and a tripwire.
category: lessons
tags: [lessons, setup, testing, delegation, macos]
status: seedling
sources: [tasks/2026-12-14-machine-setup/todo.md, tasks/2026-12-14-machine-setup/dispatch.md, tasks/2026-12-16-claude-code-roles/todo.md]
created: 2026-12-17
updated: 2026-12-17
---

# Machine setup lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is `tasks/2026-12-14-machine-setup/todo.md`; the decisions are on [[decisions/machine-setup]]. Tasks 3 to 5 were built by workers on smaller models, each checked by a fresh verifier.

## The service reported a wall that was no longer in force

- **Failure mode.** Looking for the wall again replaced the wall, but `health` kept its own copy of what the wall was, updated only after a successful rebuild. When the rebuild threw, a wall that starts nothing was in force while `health`, `machine.show` and `doctor` still named the old one.
- **Signal.** The verifier of task 3, reading the failure path of the look: the copy was updated after `replace` returned, and nothing updated it when `replace` threw.
- **Tripwire.** What reports the wall reads the wall in force through getters, with no copy; a drill makes the rebuild throw (a machine setting written past the service's checks) and checks every report, and a second drill checks the source of the directories the same way.

## A red run that failed at its first line proved nothing about the fix

- **Failure mode.** The drill written for the stale wall failed on the old code at its first assertion (the error's status), so it never reached the assertions about the reported wall, which were the point. Another task's red run was made after the code was written, on a copy of the code before it.
- **Signal.** The implementers' own reports said where their red runs had stopped.
- **Tripwire.** For a fix, the main session breaks the fix on purpose (here: the reported wall cached on first read) and sees the drill fail at the assertion that matters, then restores the file and compares it with the kept copy.

## A key pasted where its reference belongs was repeated back

- **Failure mode.** The refusal of a malformed credential reference quoted what was given. A key pasted at setup's question "Where is the key kept?", or given to `config executor --credential`, went to the service and came back in the message.
- **Signal.** The verifier of task 5, following the reference question to the service's parser.
- **Tripwire.** The refusal never quotes what was given (a unit test pastes a made-up key and searches the message), and `setup` checks the form before anything is sent (a drill counts the made-up key once in the terminal, its own echo).

## A test of whether a process runs read a directory a Mac does not have

- **Failure mode.** The role process drills asked `/proc` whether a process ran. A Mac has no `/proc`, so every process looked ended there: the drills that a process runs failed, and the ones that a process is gone passed without looking.
- **Signal.** The whole suite on the user's Mac: three drills of the sandbox runtime failed the same way, and the Mac's Claude traced them to the helper.
- **Tripwire.** The helper asks `ps -o stat= -p <pid>`, which both systems have, and other helpers that read `/proc` are skipped on a Mac by name. A new helper that reads `/proc` gets a Mac branch or a skip with its reason.

## A suite run on a laptop that slept counted sleep as failures

- **Failure mode.** The first whole suite on the Mac took 74 minutes, during which the machine slept 40 times; 13 tests failed and 4 errored, nearly all on time limits.
- **Signal.** Each failing file passed when run alone with the machine kept awake, but one, which was the real fault above.
- **Tripwire.** A suite on the Mac runs under `caffeinate -i`, and a failure is re-run alone before it counts.

## A verifier reported before its own acceptance had ended

- **Failure mode.** A verifier handed back while the whole suite was still running, with a provisional verdict, and its final report was then refused by the harness as a second report.
- **Signal.** The hand-back said the suite was still running; the next notice said a second report was refused.
- **Tripwire.** A verifier's brief says to finish every acceptance command and send one report only; when a final report is lost, the main session reads the suite's own log and asks the verifier for the verdict by message.

## See Also

- [[decisions/machine-setup]]
- [[lessons/claude-code-roles]]
- [[lessons/mac-wall]]
