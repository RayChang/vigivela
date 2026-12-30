---
title: Real executor lessons
summary: Pitfalls found while connecting Claude Code, the model API and Codex as a project's executors and building the wall with a way out (autonomous delivery stage 4, slices 1 to 5). Each entry names the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, executors, testing]
status: seedling
sources: [tasks/2026-12-12-real-executors/todo.md, tasks/2026-12-14-flaky-lock-and-bridge-tests/todo.md, tasks/2026-12-14-default-wall-and-agent-login/todo.md, tasks/2026-12-14-openai-executor/todo.md, tasks/2026-12-15-openai-dropped-connection/todo.md, tasks/2026-12-19-answer-shape-recovery/todo.md, tasks/2026-12-19-usage-record/todo.md, tasks/2026-12-19-slow-answer-masking/todo.md, tasks/2026-12-23-codex-live-qualification/todo.md, tasks/2026-12-23-codex-live-faults/todo.md, tasks/2026-12-24-codex-minimum-version/todo.md]
created: 2026-12-13
updated: 2026-12-30
---

# Real executor lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-12-real-executors/todo.md`. The decisions are on [[decisions/claude-code-executor]], [[decisions/sandbox-runtime-wall]] and [[decisions/model-api-executor]].

## A stage was said to be separable from the wall, and it was not

- **Failure mode.** The user was told that the wall for the Mac could wait while real executors were connected. The wall in force gives a process no network, and a coding agent calls its model itself, so behind that wall the agent cannot run at all. The first slice therefore runs the agent with the wall off, where every gate is a person's, and the new wall engine became the second slice.
- **Signal.** Reading the specification's "What the wall does not do" while planning the slice, before any code.
- **Tripwire.** Before saying that two stages are independent, name what each one's process needs from the other (network, files, login). The drill "behind a wall that gives no network the agent is not started, and the order says why" (`test/integration/drill-claude-code.test.ts`) fails the day an agent is started behind a wall that cannot give it its hosts.

## The agent refuses to write under a directory named `.claude`

- **Failure mode.** The first live probe ran in a scratch directory under a path that contains `.claude`. The agent's own rules treat that as a sensitive place and refused the write, with nothing wrong in the request.
- **Signal.** `permission_denials` in the program's result named `Write`, and the file was absent.
- **Tripwire.** A live run uses a project and a state directory under the system's temporary directory (`scripts/live-claude-code.ts` says why). A state directory under such a path would make every work copy unwritable for the agent; nothing checks this yet (follow-up in the task file).

## A variable in the service's environment changes who pays

- **Failure mode.** With `ANTHROPIC_API_KEY` set, the program bills that key and no longer the subscription login. A service started from a shell that happens to hold the variable would spend money the owner never agreed to.
- **Signal.** `claude auth status` with a made-up value in the variable reported `api_key` and the variable's name, with no model call made.
- **Tripwire.** The owner states the billing source when choosing the executor, and each call compares before the agent is started (drill "a billing source other than the one the owner agreed to starts no agent; the order waits until it is back or agreed to").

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

## A named pipe in the project stopped the whole service

- **Failure mode.** The service reads a project file for the model. Opening a named pipe for reading waits for a writer, and the service is one process: every order of every project would have waited with it. The import of a work copy already opened without blocking; the new reader did not.
- **Signal.** The unit test for "anything that is not a plain file is refused" never returned and was ended by an outer time limit.
- **Tripwire.** `test/unit/projectview.test.ts` reads a named pipe and expects a refusal at once. The rule: a path opened for an executor is looked at first without following it (`lstat`), opened without following a link and without blocking, and looked at again once open.

## The provider's client takes more from the environment than a key

- **Failure mode.** The client was given the key and the address in code, which stops it reading a key or an address from the environment. It still read two other variables of the service: one adds headers to every request, and an `Authorization` among them replaced the key the owner chose; the other sets a log level, and at its most detailed the client wrote every request, the project's text included, to the service's output.
- **Signal.** Reading the client's constructor while writing the drill "a key among the service's variables is not used", then an experiment against a listener on the loopback.
- **Tripwire.** The drill "the key is a reference everywhere but in one request header" (`test/integration/drill-model-api.test.ts`) starts the service with both variables set and expects the stored key at the listener and no request in the service's output. Before adopting a client of a provider, read what its constructor takes from the environment, not only what its documentation lists.

## The header that carries the key was guessed

- **Failure mode.** The drill expected the key in `x-api-key` and a path with a query. This version of the client sends `Authorization: Bearer` and a plain path. The drill failed on the guess, not on the product.
- **Signal.** The first run of the drill.
- **Tripwire.** The drill now looks for the value in every header and expects it in exactly one, whatever its name. Look at what is sent before writing what must be sent (see also "Two expectations were written before looking").

## Tool input cut off in the middle read as valid input with less in it

- **Failure mode.** The client reads a tool call's input leniently. Text that stopped in the middle (`{"path": "REA`) came back as an empty object, and no error was raised; a cut-off file body would have come back as a shorter body and been written as if whole. The adapter had checked the fields of what the client parsed, which catches a missing field and not a shortened one.
- **Signal.** A drill that expected "the answer could not be read" saw the conversation go on to a second turn. The provider's own guidance says not to rely on an exception; it had been read, and the code relied on the client's parsing all the same.
- **Tripwire.** `inputOf` reads the text as it was sent, strictly, and `test/unit/model-api.test.ts` lists the cut-off forms; the drill's "cut short" case expects the model to be told what it sent and nothing to be done. When a client offers both the raw text and its reading of it, act on a strict reading of the raw text.

## The executor was told it had one attempt more than it had

- **Failure mode.** The request told the executor "N attempt(s) after this one" with the number the service counts as left, which includes the attempt under way. On its last attempt an executor was told one more would follow. In the product since the first slice; the unit test had the same wrong number in it.
- **Signal.** The contract suite, whose expectation was written from the agreement (two attempts agreed, the first under way, so one left) and not from the code.
- **Tripwire.** `test/integration/contract-executors.test.ts` asserts the sentence for both adapters. Write an expectation from what was agreed with the person, then run it.

## A retry after a change of executor ended in a block with no way back

- **Failure mode.** An order was authorized for the agent, the agent ran out of quota, and the owner chose the model API for the project. A person's retry was accepted, and the claim then blocked the order because its authorization named the other executor. That block offered only `fail` and `cancel`: choosing the agent again did not bring the order back, and the agreement was lost. With one executor the case could not arise, so no test had it.
- **Signal.** The billing drill, written to follow what a person would do next after the order waited.
- **Tripwire.** `test/integration/drill-billing-recovery.test.ts` retries such an order after the change, expects it to stay queued with the cause `executor_not_authorized`, and expects it to go on by itself when the agent is chosen again. When a second way of doing something is added, drill what happens to work that was under way with the first.

## An interrupted call cost something and counted as nothing

- **Failure mode.** After a restart, an attempt that was cut short was closed without a usage record. With the scripted executor that was harmless. With a real one the call had been paid for: the agent reports what it used only when it ends, and a request to the model that had not returned reported nothing. The order's total was then a sum that left the call out, shown as if it were complete.
- **Signal.** The interruption drill with each real adapter, which asked for the order's total after the restart.
- **Tripwire.** The same drill expects one record without a count for the call that was cut short, and an unknown total. A stand-in that costs nothing hides what a real call costs: when a drill moves from a stand-in to the real thing, ask again what each failure path leaves unpaid or uncounted.

## A verifier's first verdict rested on the author's own description

- **Failure mode.** The independent verifier ran the three commands itself and returned a pass. For most criteria its "yes" rested on the names of the tests and on the Results section, and it had not read the two fixes of the slice. The brief had asked whether each test's assertions prove its criterion, and had not asked for the line that does. A pass built on the author's words is the author's opinion a second time.
- **Signal.** The verifier's own report, which said what it had not read. It was asked to read those parts, and then found an assertion that was missing: an order approved after the change of executor was shown to be authorized for the new one only by its closing.
- **Tripwire.** A verifier brief asks, for each criterion, for the `path:line` of the assertion that proves it, and for a line-by-line reading of every fix. A report without them is sent back before its verdict is recorded. See also "A verifier brief pre-accepted the deviations" on [[lessons/phase-2]].

## A vendor's tool was recommended as the product's default

- **Failure mode.** Asked where the model API's key should be kept, the answer was the password manager this server happens to use. It answered "where does this machine keep its key" and presented it as "where does the product keep keys". The product is open source: a default that needs one vendor's tool is a default most people cannot use. The slice before had the same shape in the code, with the two stores of an operating system as the only ones.
- **Signal.** The user: not everyone has that tool, and the project is open source.
- **Tripwire.** `test/unit/credentials.test.ts` expects `file`, `env` and `command` among the stores the service can read on any machine, and the drills of `test/integration/drill-key-file.test.ts` run each of them with nothing installed. When recommending where something is kept or which tool is used, say the product's default and this machine's own setup as two separate things; a default works with nothing installed. See [[decisions/key-stores]].

## A guard that an approved work order lifts would have let an order write the key file

- **Failure mode.** The task file said the configuration directory "was already protected from every import and can never be a deliverable", and the key file was put inside it on that word. The rule is another one: a protected path is written when the approved work order lists it or a directory above it. An order whose proposal listed `.vigivela`, approved by a person who read "the configuration", could have replaced the key file.
- **Signal.** Writing the drill for "nothing an executor does changes the directory" and reading the write rule to find the text it would be refused with.
- **Tripwire.** `test/unit/protected-paths.test.ts` ("nothing in the secrets directory is written, whatever the work order lists") and the model drill in `test/integration/drill-key-file.test.ts`, whose approved work order lists `.vigivela`. Before resting a new protection on an existing guard, read the guard's exceptions, not its name.

## A kept directory was compared by name where a link led to it

- **Failure mode.** The list of what no executor is given has several readers. The walls and the file tools compare it with real locations; the work copy compares it with the path it walks. With the configuration directory a link to another directory of the project, the copy met the secrets at their real place, which was not on the list, and would have copied the key file.
- **Signal.** Reading the readers of the list side by side while planning the drills; no test had a linked configuration directory.
- **Tripwire.** The drill "a secrets directory reached through a linked configuration directory is not copied for an executor either" in `test/integration/drill-key-file.test.ts`; the engine lists each directory by name and by real location, and the key file is refused when a step to it is a link. A list of protected places means what each of its readers compares it with: check every reader when something new goes on the list.

## Two guards for one thing, and the drill wrote where both refuse

- **Failure mode.** A write into a secrets directory is refused twice: by the path's name, and by where the write really lands (another project's directory inside this one, a linked configuration directory). The drill wrote to `.vigivela/secrets/` of its own project, which both refuse, so the second guard could be removed with every test still passing. The cases only it covers, replacing the key file of a project that lies inside the one worked on, were unproven.
- **Signal.** The mutation checks, which remove one guard at a time. Removing both was noticed; removing the second alone was not.
- **Tripwire.** In `test/integration/drill-key-file.test.ts` the per-wall drills deliver the directory of the project inside and expect the files put into its secrets directory to be left out as `protected`, and the linked drill does the same for where a linked configuration directory really lies. When two guards overlap, drill a case that only each of them covers, and check it by removing them one at a time.

## A message kept a promise for the line and broke it for a part of the line

- **Failure mode.** The key file's reader promises never to repeat a line that is not `NAME=value`, because it may be a key somebody pasted by itself. The message for a name that stands twice did repeat the name. A key that holds a `=` (padded base64), pasted by itself, is read as a name followed by a value, so pasted twice its first part would have gone into a message, a log and an order's wait reason.
- **Signal.** The independent verifier's line-by-line reading of the reader, as a remark beside a passing verdict. No test had a value with a `=` in it, and the unit test's helper only looked for the whole made-up value in a message.
- **Tripwire.** `test/unit/secrets.test.ts` pastes a value that ends in `=` by itself on two lines and expects a message with line numbers only. No message about the key file carries anything read from it: a line is named by its number, and the only name in a message is the one of the owner's own reference. A rule about what a message may repeat is checked against every part the parser cuts the input into, not only against the whole.

## The brief forbade a wait by process name, and the checker did it again

- **Failure mode.** The verifier's brief said to run the acceptance commands in the foreground and never to wait by looking for a process name ([[lessons/isolated-work-import]] has the first case). It still started `until … && ! pgrep -f "bun run test"; do sleep 5; done` in the background. The pattern matched the loop's own command line, so the loop never ended. Its first report came through; the report of the follow-up check was held back, because an agent with background work still running hands back one report only. The same loop of a verifier of stage 3 had been running for a day, and was the cause of a completion notice that kept coming back.
- **Signal.** A notice that the agent "stopped with background work of its own still running", twice, and a follow-up report that did not arrive. `ps` showed two shells of this session sleeping in such a loop.
- **Tripwire.** A sentence in a brief does not stop it. After every verifier's report the main session lists its own session's shells that hold `pgrep -f` or a `sleep` loop (`ps -eo pid,ppid,etimes,cmd`), stops a stuck one by its process id, and only then sends a follow-up. A notice about background work still running after a report is the same signal: look before asking again.

## A stand-in's child looked like the stand-in for a moment

- **Failure mode.** The test of the bridges a killed service left behind used `sh -c 'sleep 300' UNIX-LISTEN:<socket>,fork` as a bridge. The shell forks before it runs `sleep`, and until the child calls exec it carries the shell's arguments. The test called `endLeftoverBridges` as soon as the shell existed. When the process table was read in that moment, two processes carried the argument, both were ended, and the test saw two log lines where it expects one. The code under test was right: a real bridge forks a process for each connection.
- **Signal.** One failure in four full runs on Linux, with two pids two apart in the assertion, on a branch that had not changed the code under test. A probe then started the same command line 300 times and found two processes carrying the argument in 218 of them.
- **Fix and tripwire.** The test waits until exactly one process carries each socket's argument before it acts. A test that finds processes by their arguments waits for that count to settle, not for a pid to exist. A flaky test is run in a loop with every core kept busy, before and after its fix, and both counts go into the task file.

## A way to handle a login was proposed before its provider's terms were read

- **Failure mode.** The user was asked to agree to a door in the service that holds a Claude subscription's token and puts it into the agent's requests. It worked in a trial, and Anthropic publishes a setup like it for organizations that run agents for themselves. Anthropic's terms forbid a developer to "collect, store, or intermediate" such a token. The user had agreed before this was known.
- **Signal.** The user asked whether the same way works for GPT and Gemini. Comparing the providers led to their pages on terms.
- **Tripwire.** Before proposing that Vigivela handles a credential, read the provider's page on terms and quote the sentence that allows it in the task file. A published technique shows that it works, not that a product may do it. Subscription logins and API keys have different rules.

## A test that cut a stream into pieces cut nothing

- **Failure mode.** The test of the OpenAI client's reader had the stand-in send its stream a few bytes at a time, so that a cut would fall inside a character. The listener's server joined the small pieces before they went out, and the reader got the stream whole. The test passed with a reader that breaks such characters.
- **Signal.** A mutation check: the reader was made to decode each piece by itself and no test failed.
- **Tripwire.** `test/unit/openai-responses.test.ts` hands the reader the pieces itself ("a stream is read the same wherever it is cut"). When a test depends on how something arrives, not only on what arrives, show that the code under test saw it that way, or break the code once to see the test fail.

## A stand-in's dropped connection was merged without a run on the Mac

- **Failure mode.** The OpenAI client and its tests were merged into `develop` after the whole suite passed on Linux only. On a Mac one test failed every time: the stand-in dropped its connection so early there that `fetch()` itself failed, and the client said the service "could not be reached". The first fix, a raw listener in front of the stand-in, then lost a request about once in sixteen runs on the Mac: the front handed back the inner server's head without `connection: close`, so the client reused a connection the front was closing.
- **Signal.** The Mac's full run after the merge (1 fail, 10 of 10 alone), then its loop of 33 runs of the file (2 fails in two other tests). Both causes were found with a small probe on the Mac, not by reasoning on Linux.
- **Tripwire.** A test that depends on how a connection ends is run in a loop on both systems before a merge (40 runs on the Mac here), and the merge waits for it. A stand-in that answers in front of another server states `connection: close` in every head it writes; `test/unit/openai-responses.test.ts` ("every answer of the stand-in tells the client that the connection closes") reads the heads over a raw socket.

## A failure before the answer was told as a service never reached

- **Failure mode.** The client reported every failure of `fetch()` as "could not be reached", with the answer marked as read. A connection dropped after the request was sent is the same failure to `fetch()`, and that request may have been worked on and paid for.
- **Signal.** The Mac's report on the failing test pointed it out as a second point.
- **Tripwire.** Only a refused or unknown address counts as never connected; every other failure of `fetch()` is an answer that did not arrive, of unknown size (`test/unit/openai-responses.test.ts`, "a connection dropped after the request was received and before any answer may have been paid for"). Bun's `fetch` may also send a request again by itself on a reused connection (open item 1 of the task).

## One malformed field threw away the agent's whole answer

- **Failure mode.** Any answer out of shape was a failed call. In the Acme pilot (2026-12-19) the person returned the first result, and the work call answered with a change whose proposal named a registered check by the ID the service gives its standing criterion (`proposal.criteria[9].check.name must be the name of a registered check`). The whole answer was dropped and the order blocked for a person within a minute. The agent was never told, nothing kept what change it asked for, and the run's usage was lost: the engine's catch around its own parser built the error with `usage: []`.
- **Signal.** The pilot's watch saw `blocked` with `executor_error`. `vigivela status` showed only the parser's message, and the database had no usage row and no answer for the attempt.
- **Tripwire.** Claude Code's intake and work calls get one correction run, without tools, for a structured answer that is out of shape, keeping its outcome; every refused answer is kept masked and cut and shown by `vigivela status`; the engine and the model API keep theirs, with their usage (`tasks/2026-12-19-answer-shape-recovery/todo.md`). Drills: "a change that names a check wrongly is corrected in the same call…" and "an answer that cannot be read is asked for once more…" (`test/integration/drill-claude-code.test.ts`), the engine's own parser in `test/integration/drill-model-api.test.ts`, and the guard that no judging role is given a kept answer in `test/integration/drill-claude-code-roles.test.ts`. A boundary that refuses what an agent wrote keeps it, and records what the refused call used. The name itself now has its form in the schema (`CHECK_NAME_PATTERN`), held to the service's own rule by a test in `test/unit/role-schemas.test.ts`.

## A worker wrote the regression test after the fix

- **Failure mode.** A Sonnet implementer was told to go red first and wrote the drill and the unit test after the code, so nobody had seen them fail.
- **Signal.** Its own report said so.
- **Tripwire.** Before a slice is accepted, the main session runs the new tests on a detached copy of the commit before the code, with only the test files and helpers copied in, using the junit reporter. Here both drills failed for the expected reasons.

## A shared contract test kept the old rule, and only the full run found it

- **Failure mode.** The briefs for the correction run named the test files to change and to run. `test/integration/contract-executors.test.ts`, which holds the same expectation for every executor, also asserted that a half answer at intake fails at once. The implementer and both verifiers ran only the named files, and the full suite found it 34 minutes later.
- **Signal.** The full `bun test` run: 1 fail, `fake claude: no intake step 2 for this prompt`.
- **Tripwire.** Before a brief changes a behavior, grep the tests for the old message (here `not in the agreed shape`) and list every file that asserts it; the shared contract test of the executors is always on the list when an executor's answer handling changes.

## A call that was paid for left no record

- **Failure mode.** A run of Claude Code stopped at its time limit, or one that ended without a result, returned a failure with no usage. The order's total was then shown as complete, although a paid call was missing from it. Only a call cut short by a restart was recorded as unknown.
- **Signal.** A probe written for the specification, before any code: a role's call stopped at 3 seconds left one record, of intake, and a total of 3 250 tokens.
- **Tripwire.** Every path on which a started run ends leaves exactly one entry. Drills: "a run that was started and was stopped at the time limit or gave no result leaves an entry of unknown size…" (`test/integration/drill-claude-code.test.ts`), "judgment: a run of the program that was started and stopped…" (`test/integration/drill-claude-code-roles.test.ts`) and the two of an orderly stop of the service in `test/integration/drill-billing-recovery.test.ts`. A new path that returns a failure after a start is listed with its record.

## A test of what roles are shown compared its own literals

- **Failure mode.** A worker proved "no role is given the new observations" by listing the keys of requests that the test file itself builds. It would pass whatever the engine put into a real request.
- **Signal.** The main session read what the test compares, not its name.
- **Tripwire.** What a role is shown is tested from its side: plant a marker at the source (here a model name and a turn count in the worker's results), check that it reached the store, and look for it in the whole input of every role's run ("an answer the service could not read is kept, and no role called afterwards…", `test/integration/drill-claude-code-roles.test.ts`).

## A pattern that masks held the whole service up

- **Failure mode.** The rule that takes addresses out of a program's words began with `[characters]+@`. On a long text with no space and no `@`, it is tried again from every character and reads to the end each time: 80 000 letters took 14.6 seconds, and the service answers nobody meanwhile. A second rule, for tokens in a renewal's words, did the same on a text with many dashes.
- **Signal.** A unit test with 70 000 letters took 22 seconds alone and went over its 30-second limit beside others. It had been slow since it was written, and passed.
- **Tripwire.** `test/unit/masking.test.ts` gives every masking rule 40 000 characters of twelve shapes and allows a second for each, and compares the changed rules with the plain pattern on every short text. A new masking rule is added to both. A unit test that takes seconds is looked into and not only given a longer limit.

## Two layers below the product repeated a paid request, and nothing was on record

- **Failure mode.** The provider's client repeats a failed request up to twice by default, and Bun 1.3.11's `fetch` once more where a kept connection drops. One turn arrived up to four times with no usage entry, because only an answer that could not be read was recorded and a dropped connection was not. The open item had first been put off as not reachable from the product, which was true of the other provider's client only.
- **Signal.** A stand-in on a bare socket that counts what arrives, driven through the product's own class. A first trial with the provider's client alone had missed that no entry was kept, and had taken a difference between two versions of Bun for one between Linux and the Mac.
- **Tripwire.** `test/unit/model-api-requests.test.ts` compares arrivals with entries for each way a turn can fail. It is run with the suite's Bun and with a newer one. Before a client library or Bun is upgraded, this file is what says whether the number of requests is still the service's own. A trial of a cost goes through the class the product uses, and looks at the records too.

## The stand-in Codex accepted answer formats the provider refuses

- **Failure mode.** Every Codex test passed through a stand-in that took any answer format (JSON schema). OpenAI's strict structured output, which Codex uses, requires every property to be listed as required; five of the seven formats Vigivela gives Codex had optional properties, so the provider refused them before any model work, and no real order could run. The qualification logins of 2026-12-22 proved the sign-in only, never a turn, so nothing real had touched the formats before the release gate was to be opened.
- **Signal.** The first real order of the live qualification (2026-12-23) blocked at intake with HTTP 400 `invalid_json_schema`, "'required' is required to be supplied and to be an array including every key in properties", read only after reasons were added in a disposable copy (see the next two entries).
- **Tripwire.** The stand-in (`test/helpers/fake-codex.ts`) holds a format to the provider's rule and refuses one that breaks it with the provider's words, so `test/integration/drill-codex.test.ts` goes red on a non-strict format; `test/unit/codex.test.ts` checks every format Codex is given, as sent, at every depth. A stand-in for an outside service enforces each documented rule of that service the product relies on, read from the service's documentation, and a live check runs one real turn before a gate opens.

## A new version of Codex sent a notification the protocol did not know

- **Failure mode.** Codex 0.179.0 sends `turn/moderationMetadata` during every turn. The protocol fails a turn on any method it does not know, which is the safe default, but the list of known methods had been written from what the stand-in sends, not from the version that is pinned.
- **Signal.** The try-out of the live qualification failed with "Codex did not return a verified result."; the method appeared only once the disposable copy recorded the last message received.
- **Tripwire.** The stand-in sends `turn/moderationMetadata`, and a unit test runs a turn through each informational notification of 0.179.0. The list comes from the pinned binary itself: `codex app-server generate-json-schema --out <dir>` writes `ServerNotification.json` (88 kinds in 0.179.0). Since 2026-12-24 no version is pinned (next entry): an unknown notification is passed over, unless its name says that something acts.

## Codex was held to the one version it had been tried with

- **Failure mode.** Vigivela took Codex 0.179.0 and no other. Codex updates itself, and does so every few days, so an owner who kept it up to date could not use it, one day after the release that brought it. The version stood in for what a call really needs, though each call checks that itself: the isolated thread, the kinds of item in a turn, the requests of the server. Beside it, the running service went on naming the version it had found at its start.
- **Signal.** The user, setting up a second Mac on 2026-12-24: "Codex CLI 0.172.0 is not the qualified version 0.179.0", seen after an update to 0.180.0.
- **Tripwire.** `test/unit/codex-launch.test.ts` takes versions above the lowest one and tries again once the program behind the name is another; `test/unit/codex.test.ts` passes over a notification no version had before, and still refuses one that tells of an action. A program that updates itself gets a lowest version, never an exact one. To compare a new version by hand: its schema from `codex app-server generate-json-schema --experimental --out <dir>`, and a whole turn of the real client against a stand-in for the provider (`openai_base_url`), which needs no login and no quota.

## Every Codex failure was told as one sentence

- **Failure mode.** The Codex adapter replaced each reason (a refused request, an unexpected message, a turn that failed with the provider's own error) with "Codex did not return a verified result.", and neither the record nor the service log kept the reason. Both faults above were hidden behind it; the Claude Code adapter had kept the provider's words, masked and shortened, from the start.
- **Signal.** Diagnosing the live failures needed reasons added by hand in a disposable copy of the product.
- **Tripwire.** `test/unit/codex.test.ts` drives the executor through each failure path and checks that the record names the reason Vigivela wrote, masked, with fixed sentences only for a stop, a time limit and a foreign error. A new adapter is held to the same: its failure record names the reason.

## Codex was prepared once, before the wall that preparing needs

- **Failure mode.** The service prepares the Codex executable at its start, behind the sandbox-runtime wall. On a new machine the first `vigivela setup` starts the service and only then sets the wall up, so the preparing failed, and nothing tried again: setup listed Codex as "not available in this version" until the service was restarted.
- **Signal.** The first step of the live qualification; the service log said "codex: the qualified executable could not be prepared" before the wall was in force.
- **Tripwire.** `CodexPolicyHolder` tries again after each look for the wall while nothing is held, and `test/unit/codex-launch.test.ts` shows a failed preparing followed by one that holds. Anything the service prepares at start that depends on the wall, a login or a program is prepared again when that dependency changes, not only at start.

## Why Codex could not be used was told as the release gate's sentence

- **Failure mode.** While Codex could not be used, every place a person reads gave the release gate's sentence ("Codex CLI has not passed the live login and isolation qualification yet.") or "not available in this version", whatever the cause; the service log said only "could not be prepared". And `ExecutorRegistry.connections()` reported Codex only while it was usable, so doctor said nothing of it and the choice of executor fell back to the same sentence. On the Mac the cause was a service started over ssh, whose `PATH` lacked the program.
- **Signal.** The live qualification on the Mac: an order waited with the gate's sentence though the gate was open in that copy. After the first part of the fix, a reviewer reported the choice of executor fixed without running it; a run over ssh showed doctor and `config executor` still giving the old sentence.
- **Tripwire.** `test/unit/codex.test.ts` (`codexUnusableReason`, `codexChoice`), `test/unit/codex-launch.test.ts` (the holder keeps the reason, a system error by its code only) and `test/unit/executors.test.ts` (Codex is reported with its reason while the gate is open, and not at all while it is closed). A status that is reported only when things work hides the reason exactly when it is needed: report the unusable state with its cause, and keep the gate's sentence for the gate.

## See also

- [[decisions/claude-code-executor]]
- [[decisions/sandbox-runtime-wall]]
- [[decisions/model-api-executor]]
- [[decisions/key-stores]]
- [[lessons/isolated-work-import]]
- [[lessons/policy-and-rules]]
- [[lessons/phase-2]]
