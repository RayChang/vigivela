---
title: Agent coordination lessons
summary: Pitfalls found while the main session waited on workers, verifiers and the agent on the Mac, each with its signal and a tripwire.
category: lessons
tags: [lessons, delegation, mac, reporting]
status: seedling
sources: [tasks/2026-12-23-release-0.2.0/todo.md, tasks/2026-12-23-release-codex/todo.md, tasks/2026-12-17-basic-policy-roles/todo.md, tasks/2026-12-14-machine-setup/todo.md, tasks/2026-12-19-live-usage-check/todo.md, tasks/open-items.md, tasks/2026-12-21-basic-policy-token-limits/todo.md, tasks/2026-12-23-codex-live-faults/todo.md]
created: 2026-12-17
updated: 2026-12-30
---

# Agent coordination lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. They concern how the main session waits on other agents and reports what they are doing, not the product.

## Waiting loops that searched for their own command line never ended

- **Failure mode.** Three verifiers waited for the whole suite with loops such as `while pgrep -f "bun run test"; do sleep 10; done`. The loop runs inside a shell whose own command line holds the phrase, so `pgrep -f` always found that shell, and the loops ran on for about seven hours after the verifiers had reported. The main session then told the user that no waiting command was running, because it had searched only for test and Herdr processes.
- **Signal.** The user's list of background tasks showed three shells still running; `pgrep -af "bun run test"` listed only the loops themselves.
- **Tripwire.** Briefs forbid `pgrep -f "<phrase>"` loops: a worker waits for a background command's completion notice, or polls its output file for the final summary within a bounded number of rounds. Before saying nothing is running, the main session lists every shell of its own session (`ps --ppid <the session's process>`), not only processes whose names it expects.

## A peer's state was reported as current from a report hours old

- **Failure mode.** The final report said the Mac's SSH agent was locked "now", from the Mac's report at about 02:57. The main session had then asked the Mac not to try again, so nothing could have shown a change; by morning the way back worked.
- **Signal.** The user asked to check whether the problem still existed; `herdr machine status home_server` on the Mac answered `reachable`, and a test message arrived at once.
- **Tripwire.** A report that calls a peer's state current runs the check in the same turn (`herdr machine status`, or a test message) and says when it was checked. When the main session tells a peer to stop trying something, it notes that the peer's silence is no longer evidence.

## A report waited on the Mac for about forty minutes

- **Failure mode.** The Mac was asked to send its suite report back by Herdr. Its send failed at 02:42 because the Mac's SSH agent refused to sign, and the main session, busy with other work and with no check of its own scheduled, read the Mac's pane only at about 03:25.
- **Signal.** The Mac's own record of the night: a first failed send at 02:42, a second at 02:57.
- **Tripwire.** After handing work to the Mac, the main session waits on the Mac's pane (`herdr --machine mac agent wait`, then `agent read`) rather than counting on a message back; a message back is a convenience, not the way the result is collected.

## Two changes were merged before the Mac had run them

- **Failure mode.** The improvement plan asks for the whole suite on Linux and on a Mac before a merge. The task's own criteria named only `bun run test`, so the usage record and the masking fix were merged after Linux alone. The user was told that no Mac had run them, but not that the plan asks for it.
- **Signal.** Rereading the plan's last section for the next step, after both merges. The Mac's suite then passed.
- **Tripwire.** A task of the plan writes "the whole suite on Linux and on a Mac" into its own checklist, and the question to the user whether to merge names both results, or the one that is missing and the rule it breaks.

## What earlier tasks had left open was missing from the plan

- **Failure mode.** The improvement plan was drawn from two studies and the pilot. Nobody read what the implementation plan recommends right after the first version, nor the open items of some thirty earlier task files, so two faults that can cost money and a call that survives its stop were in no order of work. The third had been put off for a reason that was already untrue when it was written (the sandbox runtime "is not the default wall on Linux").
- **Signal.** The user asked whether the work had drifted, and then why things kept being missed (2026-12-20). A sweep of every leftover section found them; a trial of two minutes showed the third.
- **Tripwire.** `tasks/open-items.md` is the one list for the project: read before a plan is made or a next step is proposed, and changed when a task ends with something left. `grep -rnE "^#+ .*(Open items|Follow-ups|Pending)" tasks/ && grep -rn "\*\*Open\*\*" kb/wiki` names every place a leftover can hide. Where an item is put off for a reason, the reason is checked against the code on the day it is written.

## A drill run without the suite's time limit failed as if the product had

- **Failure mode.** Asked to run only the drills a task names, the session ran `bun test <files>` and not the suite's own command, which gives each test 30 seconds (`bun test --timeout 30000`, now in `scripts/test-suite.ts`). A drill of the stand-in of Claude Code took 5.09 seconds, was cut off at Bun's default of 5, and went on after its service was stopped: it failed with "No vigivela service answers", an error that reads like a fault of the product.
- **Signal.** The time beside the failure was just over 5000 ms, and the error came as an "Unhandled error between tests" after the test had ended. With `--timeout 30000` the same files passed, 60 of 60 (`tasks/2026-12-21-basic-policy-token-limits/todo.md`).
- **Tripwire.** A test file run on its own is run with the suite's limit: `bun test --timeout 30000 <files>`. A failure near 5000 ms, or one reported between tests, is first checked against the time limit, before any hypothesis about the product.
- **Repeated on 2026-12-23.** The sentence above did not stop it: a run of four test files without the limit timed out two drills of the Claude login exchange, and one went on to start the program from a temporary directory already removed. Bun reports that as `ENOENT ... posix_spawn '<program>'`, naming the program, not the missing directory. `test/helpers/isolate-home.ts` now calls `setDefaultTimeout(30_000)`, but that holds only for a run of one file: Bun resets it between files, and a 5.5 s probe run after `test/unit/executors.test.ts` was still cut at 5 s, while `vi.setConfig` is refused and a test cannot see the command's `--timeout`. A run of several files still needs `bun test --timeout 30000 <files>`; a failure near 5000 ms is checked against the limit first.

## A cut listing was read as a deleted file

- **Failure mode.** To check whether `dist/vigivela` still existed, the session listed `dist/` through `head -5`. The program sorts after the two report files, so the listing ended before it, and the session told the owner the program had been deleted during a test run. It never was.
- **Signal.** The program was there at the next look, and nothing had rebuilt it; the folder's time matched the session's own build.
- **Tripwire.** Ask about one file with `ls -l <file>` or `test -e <file>`, never a shortened listing of its folder. Before telling the owner that something happened, the command that shows it is one that cannot hide the answer.

## A reviewer reported a path fixed that it had not run

- **Failure mode.** A fresh-context verifier passed the first part of a fix and stated that two more places now carried the new reason. It had read one path and assumed the others; on the machine, both still gave the old sentence. Its report also said a test no longer held a phrase that it still held.
- **Signal.** A live run over ssh after the verdict, and one `grep` of the test file.
- **Tripwire.** A verifier's brief names each consumer to trace and asks, case by case, what a person sees, with the line quoted or the command run. A claim in a report without a quoted line or a run command is checked before it is relayed.

## A verifier's brief named only the files the change was meant to touch

- **Failure mode.** Opening the Codex gate added Codex CLI to every list of connections the service reports and to `login.show`. The verifier's brief named the Codex test files to run, and the verifier passed. The first whole suite then failed five tests elsewhere, in drills and a contract test that compare the whole list. A change to what the service reports reaches every test that compares that report, wherever it lives.
- **Signal.** The whole suite on this machine, before any push.
- **Tripwire.** When a change alters what a record or a list carries, the brief names the field and asks for `grep -rn "<field>" test` and a run of every file that compares it whole (`deepEqual` on the record or the list). The whole suites on both machines stay the gate before a push.

## A Mac suite was reported green from its whole-run line

- **Failure mode.** The Mac's whole suite at `35a7cd7` passed every test, and its whole-run line read "ok". Below that line, two RED lines named a file and a test over their ceilings, and `bun run test` ended with exit 1. The report read the counts and the whole-run line, said "budget ok", and the push to `develop` was asked for on it.
- **Signal.** Another session read the same output and found the RED lines.
- **Tripwire.** A whole suite is green only on its exit code. On each machine, read `exit` and `grep -E "^  RED:|exited with code"` from the saved output before reporting, and quote them in the report. The Mac pane's output is saved with `tee`, and `; echo "exit $?"` is appended to the command.

## An open item was fixed a second time beside a session that had it in hand

- **Failure mode.** Asked to fix open item 33, this session read `tasks/open-items.md` on `develop`, found the row open, and fixed it on a branch of its own, with a test fault, a drill and a verifier under way. Another session on the same machine had fixed the same item, and more, two hours earlier on a branch not yet pushed. The list on `develop` cannot show work on a branch nobody has pushed.
- **Signal.** The owner's next request was to look at that session's Herdr workspace; its branch name held the item's words.
- **Tripwire.** Before starting an item of the open list, list the local branches made since the last push (`git for-each-ref --sort=-committerdate refs/heads --format='%(refname:short) %(committerdate:relative)' | head`) and grep their changes to `tasks/open-items.md` for the item's number. Also read the Herdr workspaces of the project on both machines. Drop the second fix when the first covers it.

## See Also

- [[lessons/machine-setup]]
- [[lessons/claude-code-roles]]
