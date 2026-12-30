---
title: Mac wall lessons
summary: Pitfalls found while building the sandbox runtime wall for macOS (stage 1b, the Mac round), each with the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, wall, macos, testing]
aliases: ["Mac round lessons", "sandbox-exec lessons"]
status: seedling
sources: [tasks/2026-12-14-mac-wall-engine/todo.md, tasks/2026-12-14-default-wall-and-agent-login/todo.md, tasks/2026-12-23-release-0.2.3/experiments/results.md, tasks/2026-12-30-worker-makes-files/design.md]
created: 2026-12-14
updated: 2026-12-30
---

# Mac wall lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-14-mac-wall-engine/todo.md`; the last entry comes from `tasks/2026-12-14-default-wall-and-agent-login/todo.md`. The design is on [[decisions/sandbox-runtime-wall]].

## A deny for a wildcard does not beat an allow for a named operation

- **Failure mode.** The wall appended `(deny file-read* file-write* ...)` for the runtime's shared scratch directory, trusting that the last rule wins. In a `sandbox-exec` profile a rule that names an operation beats a rule for a wildcard that covers it, whatever their order. The runtime allows `file-write-create` there by name, so a process could still create files in the shared directory, and could `stat` any directory through the runtime's `(allow file-read-metadata (vnode-type DIRECTORY))`.
- **Signal.** A trial deny with `(with errno 2)` changed `cat` but not `touch` or `stat`; reading the runtime's profile showed the named operations.
- **Tripwire.** Every deny in `macAdditions` names `file-read-data`, `file-read-metadata`, `file-write-create`, `file-write-unlink` and `file-write-data` besides the wildcards. The drill "shared scratch directory" in `test/integration/drill-mac-wall.test.ts` shows `/private/tmp` and asserts that creating a file in `/private/tmp/claude` is refused. It fails when the deny keeps only the wildcards.

## A trial against one profile was kept as a rule for another

- **Failure mode.** An early trial, with the runtime's own profile and a deny of the home by path, read a file of the home through `/System/Volumes/Data/Users/<user>/<file>`. That became the rule "never show `/System`" and a lesson that showing it opens the home. Against the wall's final profile, which denies everything outside what is shown, a mutation that adds `/System` broke no drill. A trial then showed why: the system resolves the data volume's path to the real one before the profile is asked, so showing `/System` no longer opens the home that way.
- **Signal.** The mutation pair: the drill meant to catch the change passed with it.
- **Tripwire.** A finding from a trial names the profile it was made against. When the profile changes, repeat the trial, or prove the finding again with a mutation pair. `MAC_SYSTEM_DIRS` still lists `/System/Library` and not `/System`, as a second protection.

## `kill -KILL -1` inside a sandbox also ends the caller

- **Failure mode.** The first reaper ended the processes of its sandbox with `kill -KILL -1` and then could not report the program's status: on macOS the signal reaches the caller too.
- **Signal.** The prototype's supervisor saw the reaper end by `SIGKILL` every time; a trap on `SIGURG` confirmed it.
- **Tripwire.** The reaper writes the status to the supervisor, which runs outside the sandbox, before it sweeps. The three leftover drills fail when the sweep or the lifeline is removed (todo.md, "New drills").

## Opening the rule for signals turns the sweep on the whole machine

- **Failure mode.** To find what a browser lacks behind the wall, an experiment on 2026-12-23 opened several kinds of rules at once, `signal` among them. The reaper's `kill -KILL -1` was kept inside the sandbox by that one rule, `(allow signal (target same-sandbox))`, and by nothing else. It ended every process of the user on a Mac that was in daily use.
- **Signal.** The SSH connection closed in the middle of the run, and every process of the user had a new start time.
- **Tripwire.** The reaper first tries whether it may signal its supervisor, outside the sandbox, and starts nothing unless the system refuses that (unit test "the reaper of a Mac starts nothing where a signal reaches a process outside the sandbox"). Before loosening any rule of a wall, read what the wall runs when it ends; never do it on a machine or an account in use.

## A witness written from behind the wall into a read-only directory proves nothing

- **Failure mode.** A worker's darwin branch had the stand-in's wrapper write what the agent's home held into the stand-in's own directory. That directory is read-only behind the wall, the write failed silently, and the drill asserted that the record was empty, which it always was. The verifier passed it.
- **Signal.** The main session read the wrapper before building on it.
- **Tripwire.** What a process behind the wall saw travels in a deliverable (`seen.json`), never in a file written beside the program. Before trusting an assertion that something is empty, ask where the witness was written and whether it could be.

## The host's process table joins arguments with spaces

- **Failure mode.** A drill looked for its marker among the words of each process's command line. The wall's supervisor carries the program's whole script as one argument, so it matched too, and "exactly one process" never held.
- **Signal.** A drill timed out waiting for one process while the service log showed it running.
- **Tripwire.** `macProcessesWith` in `test/helpers/wall.ts` matches a whole command line `sleep <marker>`.

## The service's own event loop carries the walled process's network

- **Failure mode.** A trial ran a walled process with `spawnSync` from the process that held the runtime's proxy. The proxy could not answer while the event loop was blocked, and the process's request hung until the time limit.
- **Signal.** A trial that ended by `SIGTERM` after 20 s with no output.
- **Tripwire.** Run a walled process that may use the network with `spawn`, never `spawnSync`, from the process that holds the proxy. The wall's own trial run in `macWall` runs `/usr/bin/true` with no hosts.

## A name in another case is the same file, also for `existsSync`

- **Failure mode.** A drill's last check, `existsSync(join(project, 'TEST'))`, answered true on the Mac, and it was taken for a write that got past a protection. On a file system that ignores case, `TEST` exists because `test` does; the write had been refused.
- **Signal.** Reading the drill: the assertion before it, that the write was refused, had passed.
- **Tripwire.** On darwin, a drill that asks whether a name in another case was made compares the names `readdirSync` gives.

## A report of a live call was a stand-in

- **Failure mode.** A scout reported that a test had reached the model API with the key of a key file. The test talks to its own stand-in model on the loopback, with a key it writes itself.
- **Signal.** Reading the test's output before passing the report on.
- **Tripwire.** Check a scout's claim at its cited `path:line` before acting on it or reporting it, as the dispatch procedure asks.

## A check of the keychain search list was compared through two different means

- **Failure mode.** A trial compared the search list it had saved with `$(...)` against the program's output through a pipe. They differ by the last newline, so the check always said "changed", and a "restore" that writes to the user's search list ran.
- **Signal.** The search list afterwards was the system's default, with no preference file. That is very likely as it was, but it is not certain, and the user was asked to confirm.
- **Tripwire.** Compare captured output with captured output, captured the same way and compared byte for byte, as the keychain drill does; never write to the user's search list to repair it. The drill gives the keychain program a home of its own (`CFFIXED_USER_HOME`), whose search list is empty.

## The sandbox judges a path after resolving links

- **Failure mode.** The wall showed its lifeline and scratch space under the state directory as the service was given it. A state directory reached through a link, such as `/var/folders`, which is `/private/var/folders`, was shown under the link. The sandbox judges the resolved path, so the reaper could not open its lifeline, swept at once, and the trial run failed. The service then reported the wall unavailable. The drills never saw it, because the test harness resolves its temporary directories.
- **Signal.** A loop of autostarts in a temporary directory that was not resolved, run while diagnosing another failure, logged "a trial run … failed: it exited with null".
- **Tripwire.** `macWall` resolves its helper directory before using it. The unit test "reached through a link" in `test/unit/sandbox-runtime.test.ts` starts the wall with a state directory behind a link. A failed trial names the signal that ended it.

## A failure in shared code was first taken for the wall's

- **Failure mode.** The full suite failed once, in "concurrent clients autostart one service", and the Mac wall was the first suspect. The cause was the service lock, which this round did not touch: three services starting at once can all lose it.
- **Signal.** The same loop with the wall off: all three services lost the lock 5 times out of 6.
- **Tripwire.** Before blaming a change for a failure, run the failing case without it (here `VIGIVELA_WALL=off`), and check `git diff origin/develop -- <file>` for the code that fails.

## A test of membership needs a mark that only the members lack

- **Failure mode.** The first rule for "a process of this run" was "sandboxed, and may read the run's directory". On this Mac 130 sandboxed processes of the user may read a directory under `/private/tmp`: the system's helpers and the coding agent's own sandboxed tools. Ending them all would have been the service's teardown.
- **Signal.** A trial that counted, before any code, how many processes the rule would match on the real machine.
- **Tripwire.** `runProcesses` also requires that the process may *not* read a directory beside the run (`<state>/wall/elsewhere`), which no run is shown and a broad reader may read. The unit test "may read its directory and not the directory beside it" fails without that condition. The mutation that drops it is never run live, because it would end the system's processes.

## A path that does not exist answers "no" for everyone

- **Failure mode.** The first trial of the rule above used a directory that did not exist as the one beside the run. `sandbox_check` answers "no" for a path that does not exist, so every process passed the second test and the rule seemed to work.
- **Signal.** The count matched a single process only after the directory was made. Before that it matched 130, including processes that could not have been the run's.
- **Tripwire.** The wall makes `<state>/wall/elsewhere` before it asks, and `endRun` returns without ending anything when either directory is missing.

## A timer left running kept every service alive for five seconds

- **Failure mode.** The trial at the wall's start waited for its process with `Promise.race([exited, Bun.sleep(5_000)])`. The race ended at once, but the timer stayed armed, and a Bun process does not exit while a timer is pending. Every service with the Mac wall took five seconds to stop, and the full suite took 1059 s instead of about 270 s. Every test still passed.
- **Signal.** The suite's run time, then timing a service's start and stop with the wall on and off: 5004 ms against 7 ms.
- **Tripwire.** The drill "a service with the wall stops at once" in `test/integration/drill-mac-wall.test.ts` fails above two seconds. A time limit inside a race is a `setTimeout` that is cleared after the race. A suite much slower than its last run is a failure to diagnose, not a pass.

## A list of what changed for the other system was written by hand, and missed one

- **Failure mode.** The round promised that nothing a test asserts on Linux would change, and listed by hand each shared file it touched. The list missed one: a wall test that now sets `JAVA_TOOL_OPTIONS` for the service on Linux too. Three listed changes also loosened or widened a Linux test (two listings compared sorted, one `mkdir` made recursive). The suite passed on Linux all the same, because a passing suite does not show whether an assertion still checks as much as before.
- **Signal.** On the Linux machine, the lines removed from existing tests that do not come back unchanged among the added lines of the same file (indentation ignored) were listed from the diff: 51 of 75. A verifier with a fresh context read each against what replaced it on the Linux path.
- **Tripwire.** When a round must leave another system's tests alone, make that list from the diff, not from memory, and have each line on it read on the other system's path before the merge. Compare two runs of the suite test by test (a report per test, by file and name), not by their totals.

## A test named a system program by the path it has on Linux

- **Failure mode.** A new assertion on the lookup of a program expected `/usr/bin/sh`. On Ubuntu `/bin` and `/usr/bin` are one directory; on a Mac `sh` is only in `/bin`. The test ran on both systems and was written and checked on Linux alone.
- **Signal.** The first run of the suite on a Mac after the change: one failure in 396, in the test and not in the program.
- **Tripwire.** A test of a lookup makes its own directories and its own programs. `grep -rn "/usr/bin/" test` lists each place that names a system program; each must be a string that is only compared, or a program both systems have there.

## A step on the user's own machine brought up a dialog that could have reset their keychain

- **Failure mode.** The user was given a command that signs in to Claude Code with the keychain's services closed, so that the login becomes a file. macOS took the keychain for missing and offered "Reset To Defaults" as the marked button. The instructions did not mention a dialog, and the user pressed it. The command closed the services and left the keychain's files writable, so the reset was able to move the real keychain aside. It had not, as the directory showed afterwards.
- **Signal.** The user sent a picture of the dialog.
- **Tripwire.** Before a command that takes a system service away from a program in the user's own session, ask what the system shows the user when that service is missing. Say in the instructions which windows may open and which button to press, and close the files behind the service too, so that the worst answer changes nothing. What cannot be foreseen is tried on an account that is nobody's.

## The stand-in did not make the directory the real program makes

- **Failure mode.** Every drill of the Mac wall passed, and the real Claude Code ended at its start: it makes `/tmp/claude-<uid>` on a Mac whatever `TMPDIR` says. The stand-in wrote down `TMPDIR` and never used a temporary directory the way the program does.
- **Signal.** The first run of the real agent behind the Mac wall.
- **Tripwire.** `test/helpers/fake-claude.ts` makes that directory at its start behind a wall and ends when it cannot. For a program the wall is to run, read its documented variables for every place it writes to, per system, before calling the wall ready for it.

## A login that worked behind the wall on one day was dead the next

- **Failure mode.** The real Claude Code worked an order behind the Mac wall with a subscription's login kept as a file, and the trial of that day passed. The walled agent cannot renew that login: the wall lets it reach the model's host only (`CLAUDE_CODE_HOSTS` in `src/executor/claude-code.ts`), the program renews at another one (`https://platform.claude.com/v1/oauth/token` in version 2.1.347), and the file is shown read-only besides. A run on the day of a sign-in cannot show this. When the access token runs out is not known; it was dead about 24 hours after the file was last written.
- **Signal.** The same order the next day (2026-12-15, step 5 of the trial in `tasks/2026-12-14-default-wall-and-agent-login/todo.md`): the order waited with the cause `executor_login`, "OAuth access token has expired", and the login file was unchanged in size and time. The service stopped at the first call, as it should.
- **Tripwire.** A login is called usable behind a wall only after the same order has passed again past the access token's lifetime, at the earliest the next day. The renewal host of an installed version is found with `strings "$(readlink -f "$(command -v claude)")" | grep -o 'https://[a-z.]*/v1/oauth/token'`; while it is not among `CLAUDE_CODE_HOSTS`, whatever keeps the login alive has to renew it outside the order's wall.

## Advice in an error message was written for Linux only

- **Failure mode.** When Claude Code's login is refused, the adapter's message (`src/executor/claude-code.ts`, the 401 branch) tells the owner that a login that ran out is renewed by using `claude` once as the service's user. On Linux the login is a file in any case. On a Mac Claude Code's documentation says that once the keychain is writable again it moves the credentials back the next time it writes one: a renewal outside the wall may end the file, and the walled agent then finds no login at all. On the first day a start outside the wall rewrote the file and it stayed a file; why is not known.
- **Signal.** The message of the next-day run, read against that documentation, when the session on the Mac proposed renewing outside the wall as a way forward.
- **Tripwire.** Advice in a message that differs by system is written and tested per system. Here the advice no longer differs: since Vigivela has a login of its own, the message names `vigivela login` on both systems, and `test/unit/claude-code.test.ts` holds it to those words.

## A rule that names services by a pattern let every service through

- **Failure mode.** To open a few services of the system to a browser, a trial allowed `mach-lookup` with `global-name-regex`. The rule let *every* service through, whatever the pattern said.
- **Signal.** The harmful command of the test reached the clipboard and another application, whose services the pattern does not match.
- **Tripwire.** Services are named with `global-name-prefix` or `global-name` only. `test/unit/command-room.test.ts`, "a harmful command of a project reaches nothing of the owner's", asks for each of the services that must stay closed.

## A server behind the wall can be reached from the local network

- **Failure mode.** The room of a project's command lets it start servers on this machine. One that listens on every address answers the local network too. The system asks the sandbox once, at `listen()`, and names no other side; a rule about who connects either refuses every such server or lets nobody in.
- **Signal.** A connection from another machine, tried because the rule looked too good.
- **Tripwire.** None in the rules: it is a limit, written into the design and into the proposed wording of the specification. Try what a rule about the network keeps out from another machine, not from the same one.

## `netstat` tells a compiled program nothing, and no error

- **Failure mode.** The ports in use were read from `netstat`. Started by a program that was compiled with Bun, as the released `vigivela` is, it lists no TCP or UDP port and ends with 0. From the source everything worked.
- **Signal.** The drills with the built program: the wall refused to start a command because it could not read the ports in use. It refuses an empty list; had it taken it, every port would have been open.
- **Tripwire.** `freePorts` (`src/engine/command-room.ts`) takes each port for a moment instead of asking. What a system tool answers is tried from the built program too.

## The rules of a sandbox filled half the room for arguments

- **Failure mode.** The profile travelled as an argument. With a rule for every port it had 517 KB, and all arguments of a process share 1 MB. `ps`, which prints them, failed in a test that has nothing to do with the wall.
- **Signal.** The whole suite on a Mac; no test of the wall itself failed.
- **Tripwire.** The profile is a file, and `test/unit/command-room.test.ts` holds the arguments below 50,000 characters.

## A test wrote into the owner's real clipboard

- **Failure mode.** The harmful command of a test tried to write a word into the clipboard. The rule that should have refused it was wrong (the pattern above), so on a Mac in use the owner's own clipboard was overwritten, and what it held was lost.
- **Signal.** The test said that the clipboard was reached; a look at whether the real one held the test's word showed that it did.
- **Tripwire.** `test/helpers/command-room.ts` only asks whether the service can be reached and sends it nothing. A test of a wall is written for the day the wall is open: it changes nothing that belongs to the person at the machine (clipboard, keychain, settings, running programs), not even to put it back.

## See Also
- [[decisions/sandbox-runtime-wall]]
- [[lessons/real-executors]]
- [[lessons/isolated-work-import]]

## A trial of the wall without the hidden state directory is not the product

- **Failure mode.** 0.8.4 was released with `bun run` broken behind the Mac's wall. The files of a run lie in the service's state directory, which is hidden, and the directories above them answered "not there". Bun looks through the directories above its own for settings, passes over one it may not read, and gives up at one that is not there: `CouldntReadCurrentDirectory`. The trials on real projects had built the wall with nothing hidden, and the tests of the room had their project beside the state directory.
- **Signal.** The owner's first `vigivela checks find` after the update: ten of eleven checks failed with the same words, each in the same few seconds.
- **Tripwire.** The room in `test/unit/command-room.test.ts` has its project in the state directory and runs a script of `package.json`. A trial on a real project goes through the built `vigivela` with a state directory of its own, not through the wall alone. A directory above what is shown is closed as "not permitted", never as "not there" (`macCovers`, `macRoomRules`).

## A run's files are a linked worktree, and tools look for the main one

- **Failure mode.** Turborepo keeps its cache in the main worktree when it runs in a linked one, which is the owner's own checkout. The wall refused the write and the task failed.
- **Signal.** The first real project with Turborepo, taken through the whole of `vigivela checks find`: `failed to create directory .../.turbo/cache` with the path of the project and not of the run.
- **Tripwire.** `walledEnvironment` names a cache in the run's own temporary directory for every command (unit test in `test/unit/wall.test.ts`). When a tool writes to a path of the project itself, read its documentation on worktrees first.

## A test directory with a telling name changes what tools do

- **Failure mode.** Biome reported 12 warnings in a copy below `~/.cache` and none elsewhere: it passes over directories named `.cache`, so it did not see which packages the project uses. It looked like a fault of the wall.
- **Signal.** The same commit and the same version passed on another machine; a copy in a directory named `.cache` failed there too, and one in `.hidden` did not.
- **Tripwire.** Before a difference is laid to the wall, run the command outside the wall in the same place, and in a place shaped like the real one (`~/.local/state/vigivela/work/<run>/tree`).
