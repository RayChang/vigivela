---
title: Real executor lessons
summary: Pitfalls found while connecting Claude Code as a project's executor and building the wall with a way out (autonomous delivery stage 4, slices 1 and 2). Each entry names the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, executors, testing]
status: seedling
sources: [tasks/2026-12-12-real-executors/todo.md]
created: 2026-12-13
updated: 2026-12-13
---

# Real executor lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-12-real-executors/todo.md`. The decisions are on [[decisions/claude-code-executor]] and [[decisions/sandbox-runtime-wall]].

## A stage was said to be separable from the wall, and it was not

- **Failure mode.** The user was told that the wall for the Mac could wait while real executors were connected. The wall in force gives a process no network, and a coding agent calls its model itself, so behind that wall the agent cannot run at all. The first slice therefore runs the agent with the wall off, where every gate is a person's, and the new wall engine became the second slice.
- **Signal.** Reading the specification's "What the wall does not do" while planning the slice, before any code.
- **Tripwire.** Before saying that two stages are independent, name what each one's process needs from the other (network, files, login). The drill "with a wall that gives no network the agent is not started" (`test/integration/drill-claude-code.test.ts`) fails the day an agent is started behind a wall that cannot give it its hosts.

## The agent refuses to write under a directory named `.claude`

- **Failure mode.** The first live probe ran in a scratch directory under a path that contains `.claude`. The agent's own rules treat that as a sensitive place and refused the write, with nothing wrong in the request.
- **Signal.** `permission_denials` in the program's result named `Write`, and the file was absent.
- **Tripwire.** A live run uses a project and a state directory under the system's temporary directory (`scripts/live-claude-code.ts` says why). A state directory under such a path would make every work copy unwritable for the agent; nothing checks this yet (follow-up in the task file).

## A variable in the service's environment changes who pays

- **Failure mode.** With `ANTHROPIC_API_KEY` set, the program bills that key and no longer the subscription login. A service started from a shell that happens to hold the variable would spend money the owner never agreed to.
- **Signal.** `claude auth status` with a made-up value in the variable reported `api_key` and the variable's name, with no model call made.
- **Tripwire.** The owner states the billing source when choosing the executor, and each call compares before the agent is started (drill "a changed billing source starts no agent until the owner agrees").

## Twice a drill timed out because the stand-in picked the wrong step

- **Failure mode.** The stand-in for `claude` chooses a scripted scenario for each call. First it kept one counter per scenario position, so a third order matched an earlier scenario at a count that had no step left. Later it matched the scenario's text against the whole prompt, and the work order inside the prompt repeated a word of another scenario, so a call was answered with another order's step. Both times the drill waited for a state that never came, and the product was right.
- **Signal.** The timeout named only what was waited for. The stand-in's own note of its calls (`calls.jsonl`) and the order's status showed which scenario each call had matched and what the order had stopped on.
- **Tripwire.** The stand-in counts per scenario text and purpose, and matches a scenario against the person's request alone, not the whole prompt (`test/helpers/fake-claude.ts`). When a drill with a stand-in times out, read the stand-in's notes and the order's status before the code under test.

## A build that compiles is not a build that type-checks

- **Failure mode.** A small change made after the suite had passed used a function without importing it. `bun run build` compiled it, and the service failed at run time on that line, inside the code that refuses a process; the drill for it then waited for a state that never came.
- **Signal.** The drill's timeout. `bun run typecheck` named the file and line at once.
- **Tripwire.** After any change to `src/`, run `bun run typecheck` before the drills, however small the change. The three commands of the evidence are run again on the final tree.

## A message kept on an order named the program's directory

- **Failure mode.** What the adapter said of a program it could not use quoted the program's whole path, and the cause of a failed start repeated the command line. On a real machine that path lies under the user's home directory, and the message is kept on the order and shown in its brief. The wall's refusal had the same fault and was fixed first; the adapter's own messages were missed until the independent review.
- **Signal.** The verifier read the two message templates. No test had looked at them.
- **Tripwire.** `test/unit/claude-code.test.ts` asserts that no detail of the probe names the directory the program lies in, and that repeated output of the program has keys and addresses masked. When one message of a kind is fixed, search for the others of that kind (`/usr/bin/grep -n 'program}' src/`).

## A check a tool cannot express is left to a person

- **Failure mode.** The live request asked for a file whose first line is a given text. The service has no tool check for "the first line is", so the agent proposed a `human` criterion, and an order that could have closed by itself waited for a person. This is the system working as designed, and it is also a person asked for something a machine could check.
- **Signal.** The live run stopped at `judge_criteria` instead of closing.
- **Tripwire.** None in code. The live script judges that criterion itself by reading the file, and records that it did. Whether to add checks so that fewer criteria fall to a person is recorded as a follow-up.

## The runtime shares a scratch directory between everything it confines

- **Failure mode.** The sandbox runtime gives every process it confines the same directory on the host as writable scratch space, and neither of its deny lists takes it away. A file one order's process left there was on the host and there for the next process.
- **Signal.** A probe wrote a file behind the wall and the file was on the host afterwards.
- **Tripwire.** The wall covers that directory with an empty one of the process's own. `test/integration/drill-sandbox-runtime.test.ts` writes there behind the wall and looks on the host and from a second process; `test/unit/sandbox-runtime.test.ts` pins what the wall adds to the runtime's command.

## Starting the wall ran `npm` in the user's home directory

- **Failure mode.** Inside the compiled program the runtime did not find one of its own files and asked `npm` where its package was installed. Every start of the service ran `npm root -g`, which wrote a log file under the user's home directory.
- **Signal.** A scratch home directory that should have stayed empty held `.npm/_logs` after the service started.
- **Tripwire.** The program carries that file and hands the runtime its path. The hosts drill asserts that the home directory is empty after the wall is built.

## A probe's copy lay under `.claude`, again

- **Failure mode.** The first live call behind the new wall ran in a directory under one named `.claude`. The agent refused to write there, as slice 1 had already recorded, and the call was spent on a refusal.
- **Signal.** The agent's answer said the write needed an approval nobody could give.
- **Tripwire.** `scripts/live-claude-code.ts` makes its directory under the system's temporary directory and says why. A throwaway probe gets its directory the same way.

## A client leaves the proxy out for an address on the loopback

- **Failure mode.** The stand-in agent was to show that the wall refuses another host, using a listener on the loopback as that host. Its HTTP client went around the proxy for a loopback address, so the request failed for a reason that had nothing to do with the wall's list.
- **Signal.** The stand-in reported a refused connection where the wall's own refusal (403) was expected, while a name through the same proxy got the 403.
- **Tripwire.** The stand-in asks the proxy by hand over a socket (`test/helpers/fake-claude.ts`, `ask`), and the drill expects the wall's refusal for both the loopback address and a name.

## Two expectations were written before looking

- **Failure mode.** A new drill expected an empty body from a refused request and two bridge processes. The proxy answers a refusal with a line of text, and this version of the runtime serves both ways out on one socket.
- **Signal.** Both drills failed on their first run with the real values in the message.
- **Tripwire.** The drill now reads the number of bridges from the record the service wrote instead of assuming it.

## A paid call's answer was cut off by the command that showed it

- **Failure mode.** The output of a live probe was piped through a command that kept the last lines only, and the line with the agent's answer was not among them. The call had to be reasoned about from what was left.
- **Signal.** The result line was missing from the output.
- **Tripwire.** What a paid call returns is written to a file before anything is shown. The live script does this with `--out`.

## A reason kept on an order would have named a directory

- **Failure mode.** The new wall's reason for being unavailable named the directory `socat` is installed in. That reason is kept in `health` and on every order that waits for it; the same mistake as the program's directory in slice 1.
- **Signal.** Reading the new messages against the rule of slice 1 before the first run.
- **Tripwire.** The directory goes to the service's log. A drill asserts the exact kept reason and that the log names the directory.

## A drill passed because of the runtime, not because of the line it was written for

- **Failure mode.** The drill of a service that stops stopped it with a signal. On a signal the runtime ends its bridge processes by itself, so the drill passed with the service's own closing of the wall removed. Asked to stop by the ordinary command, where no signal arrives, a service without that line never ends at all, and no drill tried it.
- **Signal.** A mutation check: the line was removed and the drill still passed.
- **Tripwire.** The drill now also stops a service with `vigivela service stop` and waits for it to end; a unit test closes a wall in a process that keeps running and waits until nothing listens on the recorded sockets.

## Runs that are broken on purpose leave behind what the removed line cleaned up

- **Failure mode.** Three mutation checks removed what ends a bridge process. Each of those runs left a `socat` process and its socket on the machine, and nothing said so.
- **Signal.** A look for bridge processes after the whole suite found two that were older than the suite.
- **Tripwire.** After a mutation run, list the bridge processes with their start times (`ps -o pid,lstart,args`), match each to the run that started it, and end those by process id. After the unchanged suite there must be none; the verifier checks that separately.

## See also

- [[decisions/claude-code-executor]]
- [[decisions/sandbox-runtime-wall]]
- [[lessons/isolated-work-import]]
- [[lessons/policy-and-rules]]
