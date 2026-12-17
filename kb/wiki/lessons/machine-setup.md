---
title: Machine setup lessons
summary: Pitfalls found while building the machine settings, the wall looked for again, the try-out and vigivela setup, each with its signal and a tripwire; the lessons of the Mac's whole suites are on the page of the roles.
category: lessons
tags: [lessons, setup, testing, delegation]
status: seedling
sources: [tasks/2026-12-14-machine-setup/todo.md, tasks/2026-12-14-machine-setup/dispatch.md]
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

## Setup named a package, not the command that installs it

- **Failure mode.** Criterion 2 asks setup to name the command that installs a missing tool; the remedy said only "Install socat". The brief had taken the service's remedy to be that command, and the drill checked only for the words "Install socat".
- **Signal.** Going through the ten criteria one by one, against what the terminal showed, after the verifier had passed the task.
- **Tripwire.** The remedy names this system's package manager command (`installRemedy`, unit-tested per manager), and the drill puts stand-ins for the package manager and `sudo` on the service's PATH: the command must be named, and neither may run.

## A drill of a criterion searched fewer places than the criterion names

- **Failure mode.** Criterion 5 names arguments and socket requests among the places a typed key must not be; the drill searched the terminal, the log, the database and every file, but neither of those two.
- **Signal.** The verifier of task 5 said so, and the criterion's words were read against the drill's assertions.
- **Tripwire.** The CLI talks to the service through a relay that keeps every byte, and the list of processes is read while the key is typed; breaking setup on purpose so that it sends the key made the drill fail at that assertion.

## Drills that skipped on a Mac left their criteria unchecked there

- **Failure mode.** Every drill of `vigivela setup` and of the question in `init` skipped on a Mac, because the terminal helper used util-linux `script`. The whole suite on the Mac passed, and "the ten criteria on a Mac" would have been ticked with none of the terminal criteria run there. One drill that did run there expected the Linux reason of an unavailable wall and failed.
- **Signal.** The Mac's skip count (51) against Linux's (24), and the one failure, read in the Mac's report.
- **Tripwire.** The helper talks to the BSD `script` through `cat`, and the drills run on both systems (the Mac's skips went from 51 to 43). A criterion is ticked for a system only after the drills that prove it ran there, by name, not only after the suite passed.

## A verifier reported before its own acceptance had ended

- **Failure mode.** A verifier handed back while the whole suite was still running, with a provisional verdict, and its final report was then refused by the harness as a second report.
- **Signal.** The hand-back said the suite was still running; the next notice said a second report was refused.
- **Tripwire.** A verifier's brief says to finish every acceptance command and send one report only; when a final report is lost, the main session reads the suite's own log and asks the verifier for the verdict by message.

## See Also

- [[decisions/machine-setup]]
- [[lessons/agent-coordination]]
- [[lessons/claude-code-roles]]
- [[lessons/mac-wall]]
