# Stage 4: real executors (phase 3 of the plan)

The user chose this on 2026-12-12 as the next piece of work ("connect a real AI first"). Sources: `docs/vigivela-implementation-plan.md` (section 3 and the stage table, row 4), `docs/vigivela-implementation-spec.md` ("Execution and recovery"), `tasks/2026-12-12-autonomous-delivery-design/design.md`, and the experiment `tasks/2026-12-12-real-agent-wall-spike/spike/results.md`.

Until now every order was worked by the scripted test executor. This stage lets a real one work an order: Claude Code first, the model API second, behind the walls.

## Checklist

Slice 1, Claude Code without a wall (every gate a person's):

- [x] The adapter `src/executor/claude-code.ts`: one `claude -p` process per call, prompt on standard input, the answer as JSON against a schema, mapped to the adapter's response kinds
- [x] What the adapter needs from the service that the scripted executor never did: standard input for its process, the registered checks in the request
- [x] Which executor works a project: `vigivela config`, `vigivela config executor claude-code`, stored per project; the engine asks per project
- [x] The billing source is the one the owner saw when they chose the executor; a different one makes the order wait
- [x] A wall that gives no network refuses to start the agent, with the reason
- [x] Drills with a stand-in program for `claude` (no network, no login): scenario B end to end, an out-of-scope edit left out, not installed, not logged in, quota used up, a changed billing source, a stopped call
- [x] Live drill, outside `bun run test`: a small order worked by the real Claude Code with the machine's own login; the record of it in Results

Slice 2, the wall with a way out to named hosts (stage 1b on Linux):

- [x] Anthropic's sandbox runtime behind the wall interface (`src/engine/sandbox-runtime.ts`), chosen with `VIGIVELA_WALL=srt`, started from the compiled program
- [x] The wall interface carries what the new engine needs: building a wall for a process takes time (`wrap` is asynchronous), what was set up for one process is released when it ends, a process names the files and variables it needs, the wall is closed when the service stops
- [x] Every wall drill of stage 1 passes with it on Linux, and every earlier drill passes unchanged with the bubblewrap wall and with the wall off
- [x] New drills: a process reaches the hosts its adapter names and no other; the runtime's shared scratch directory is not shared; a directory of the service inside a listed path stays hidden; a killed service leaves no bridge process behind
- [x] Claude Code behind the wall: the stand-in end to end, then small live calls to learn what the real program needs, then the live drill and its record
- [x] Whether the agent gets `Bash` behind the wall (S3 left it to this slice): decided and recorded

Slice 3, the model API:

- [x] A credential reference, read from a store at each call. Where the value is kept on this machine is the user's decision (Open item 1), and the live check waits for it
- [x] The adapter: the service calls the model, the model asks for tool actions through the service's checks
- [x] Reading the project through the service; a comparison tool whose output the service writes
- [x] `vigivela config executor model-api --credential <reference>`; the view lists both executors
- [x] Drills against a stand-in for the model service; the live check stays pending without a key
- [x] The contract suite shared by the two adapters (S14)
- [x] Spec and plan updated; results, mutation checks, lessons (the independent verification is the item under "Every slice")

Slice 4, billing and recovery:

- [x] Quota used up at the Claude Code adapter: the order waits, the API adapter is not called, status names the next action
- [x] The interruption drill with each adapter
- [x] Found by the drills and fixed: an order authorized for one executor had no way back after the owner chose another (S55); a call cut short was counted as nothing (S56)

Slice 5, where a key is kept (Open item 1, decided by the user on 2026-12-13):

- [x] The project's secrets directory `.vigivela/secrets/` with the key file `keys.env`; the store `file` reads it (S57, S59)
- [x] No executor is given the directory: not in a work copy, not for a model, not behind either wall, not as a context document (S58), and nothing is written there (S63, S64)
- [x] `vigivela init` makes the directory and the file, and adds the directory to `.gitignore` in a git project (S60)
- [x] The stores `env` and `command` (S61, S62)
- [x] `AGENTS.md` (the Secrets rule, with the user's agreement), spec and plan
- [x] Drills, mutation checks, independent verification, KB capture, Results
- [x] The script for the live check (`scripts/live-model-api.ts`), run against the stand-in in the suite
- [x] Live check of the model API with a real key: run on 2026-12-14, after the user had put a key into a key file (Results, "The live check of the model API")

Every slice (slices 1 to 4: done on 2026-12-13, see Results; slices 3 and 4 were verified together):

- [x] `bun run build`, `bun run typecheck`, `bun run test`
- [x] Independent verification (`dispatch-verifier`, fresh context) → `VERDICT: PASS`
- [x] KB capture, KB lint
- [x] Results

Not done in this stage, with its reason in Results: the Mac round of the new wall (needs the user's Mac). The live check of the model API was run on 2026-12-14 (Results, "The live check of the model API").

## Acceptance criteria

Slice 1. Each is a drill in `bun run test` with a stand-in program in place of `claude`, unless it says "live".

1. With `claude-code` chosen for a project, an order goes from `submit` to a closed order with a report, and no scripted executor is involved: intake returns a proposal, a person approves, the work is done in a work copy, the service brings the deliverable in, reviews it and closes.
2. What the agent wrote outside the deliverables is not in the project and is on the attempt as left out.
3. `claude` not installed, not logged in, or out of quota each leave the order waiting with the cause and the next action, and never closed or failed.
4. When the billing source the program reports is not the one recorded for the project, the order waits and the agent is not started.
5. A call the service stops ends the agent's process; nothing of it is brought in.
6. With the bubblewrap wall in force the agent is not started, and the order says why.
7. An answer from the program that is not the agreed shape (not JSON, a missing field, an error result) is a failed call with the reason, never a candidate.
8. The usage of a call is recorded with its token counts and the billing source.
9. A project with no executor chosen keeps its orders in `received`, as before. With the scripted test executor named, every earlier drill passes unchanged.
10. Live: the real Claude Code, with the machine's own login, completes one small authorized order; an edit it makes outside the deliverables is left out. Recorded: host version, billing source as verified, whether token usage was available, the tools permitted.
11. `bun run build`, `bun run typecheck` and `bun run test` pass.

Slice 2. Each is a drill in `bun run test` against the compiled program with `VIGIVELA_WALL=srt`, unless it says "live".

12. Every wall drill of stage 1 passes: an executor process and a check command find no home directory, no file of the state or runtime directory, nothing beside the project, no variable of the service, no network, no process of the host; a check cannot write into the project; what a process leaves running ends with it, also at a time limit and when the service is killed; `service status` and the log say which wall is in force.
13. A process whose adapter names hosts reaches those hosts and no other. A process that names none reaches nothing. The witness is a listener of the test on the host.
14. What one process writes to its scratch space (`/tmp`, and the directory the runtime shares between all it confines) is not on the host and not seen by the next process.
15. A directory of the service that lies inside a path the owner listed stays hidden.
16. With Claude Code chosen, an order runs from `submit` to a closed order with the stand-in program behind the wall. The program finds the file of its login at the path it keeps it, and nothing else of the home directory.
17. Who pays is asked with the variables the call gets: a variable the wall does not pass on cannot make the answer differ from what the call does.
18. A service that was killed leaves no bridge process after the next start.
19. Where the runtime cannot work (a tool missing, or a tool that lies outside what the wall shows) nothing is started and `service status` says what is missing.
20. Every earlier drill passes unchanged with the bubblewrap wall and with the wall off.
21. Live: the real Claude Code, with the machine's own login, completes one small authorized order behind the wall. Recorded as in criterion 10, plus what the wall showed it.
22. `bun run build`, `bun run typecheck` and `bun run test` pass.

Pending by design: the same drills on a Mac. The engine answers `unavailable` there until that round is built and run; it needs the user's Mac.

Slice 3. Each is a drill in `bun run test` against the compiled program, with a listener of the test on the loopback in place of the model service and a stand-in program in place of the credential store, unless it says "live". No drill uses a key, a login, a coding agent or a host other than the loopback.

23. Scenario A through the model API. In a directory that is not a Git repository, with no scripted executor and no `claude` program to be found, an order submitted from the CLI is worked by the model API adapter: a proposal at intake, a person's approval, the work (the model reads, asks for a comparison, answers), the service's own review of the files, a closed order. A fresh CLI reads the report. The difference file is what the machine's `diff` wrote, byte for byte.
24. The key is a reference everywhere but in one header. The value the store gives reaches the model service as the request's key and is found nowhere else: not in the database, the log, a record, what the CLI prints, a message kept on an order, nor in the variables or arguments of a process the call starts. A key or an address among the service's own variables is not used.
25. Who pays. The owner names the reference and agrees to the source `api_key:<reference>`; another source is refused; a reference that cannot be read cannot be chosen, and the message names the reference. When the address the service calls is no longer the one agreed to, no request is made and the order waits (`billing`).
26. Every action of the model goes through the service. A write outside the deliverables is refused at once, the model is told why, the refusal is recorded on the attempt, and nothing outside is in the project. A read of a path outside the project, of a link that leaves it, of a directory of the service, of a file that is not text or is too large is refused, and the model is told why.
27. Failures. A refused key waits as `login`; a used-up quota or spend limit waits as `quota`; a reference that cannot be read waits as `login`; a failure of the model service is a retryable failed call; a refusal by the model and an answer cut off at the output limit are failed calls and no tool of that turn is run; an answer that is not in the agreed shape is a failed call. What the requests used is recorded in every case.
28. Limits. A call stops when its requests have used what is left of the order's token budget, at its cap on requests, and at its time limit. A call the service stops ends the request under way. The usage of the requests that completed is kept.
29. Usage. One record for each request to the model, made when it returns; input counts new input and what was written to and read from the prompt cache.
30. Processes one after another. Two comparisons in one call both run; a second process while the first still runs is refused; what the first left running is gone before the second starts.
31. `vigivela config` lists both executors and, for the model API, the model, the reference and the tools. A project on Claude Code is unaffected, and every earlier drill passes unchanged.
32. The contract suite: the same scenarios (the request reaches the adapter, the result is validated, usage is normalized, a stopped call ends, an unavailable executor makes the order wait, a result is applied once) pass for both adapters.
33. `bun run build`, `bun run typecheck` and `bun run test` pass. The drills run the compiled program, so they show the SDK working inside it.
34. Live: the real model service completes one small authorized order with a key the user designates. Pending until Open item 1 is decided; nothing falls back to another credential meanwhile.

Slice 4. Each is a drill in `bun run test` against the compiled program (`test/integration/drill-billing-recovery.test.ts`), with the stand-ins of slices 1 and 3 side by side.

35. The billing boundary (the PRD's scenario D, second half). A project is worked by Claude Code, and the model API could be used on the same machine: the store holds a key and the model service answers. The agent's quota is used up, before an agreement and during the work. Each order waits (`waiting_for_executor`, `executor_quota`), is not closed, and status names the next action and its command. The model service gets no request, the store is not asked for the key, and every usage record names the agent. A person's retry while the quota is still used up waits again, with the same zeros.
36. Who pays changes when a person says so. Asking to choose the model API without naming its billing source is refused with the source, and costs nothing. Once it is chosen, an order that had no agreement goes on with it at the person's retry and is authorized for it. An order that was authorized for the agent is not started: it stays queued with the cause `executor_not_authorized`, the model is never asked about it, it can be cancelled as its next action says, and it goes on by itself when the agent is chosen again.
37. Interruption with the model API (scenario D, first half). The service is killed after the comparison's output is written and before the order's result is recorded. After the restart there is one artifact and one report, the difference file is the tool's output, and the model is not asked again.
38. Interruption with Claude Code. The service is killed while the agent is at work, with half of the work in its copy. After the restart the agent that was left is stopped, nothing of the unfinished copy is in the project, a new attempt does the work, and there is one artifact and one report.
39. A call a restart found cut short is on record as one call of unknown size: the order's total is unknown and not a sum that leaves the call out, and what the requests that had returned used is still there.

Slice 5 (where a key is kept):

40. A reference may name the store `file`, `env` or `command` beside the two stores of an operating system. `vigivela config` names the stores the service can read on this machine, and these three are always among them.
41. `file:<NAME>` is the value of the line `NAME=value` in the project's key file, `.vigivela/secrets/keys.env`, read at each call. A project that chose the model API with it completes an order against the stand-in, and afterwards the value is in the key file and in no other file: not the database, a log, a record, a report or the rest of the project.
42. The key file is refused with the reference and the reason, never with a value, when it does not exist, the name is not in it or is there twice, a line is not `NAME=value`, it is not a plain file (a link; a pipe, on which the service does not wait), someone other than its owner may read it, the secrets directory is a link, or git tracks it. The order of such a project waits for a person and goes on at a retry once the file is right.
43. No executor is given the secrets directory. (a) The copy made for a coding agent holds none. (b) The model is refused when it reads or compares a file in it, and it is not in a listing, at intake and during the work. (c) Behind the bubblewrap wall and behind the sandbox runtime a process that is shown the project itself (an agent at intake, a check's command) finds the directory empty; so it does for the directory of another registered project inside a path the owner listed. (d) A file in it is never a context document.
44. Nothing an executor does changes the directory: a file an agent puts at `.vigivela/secrets/` in its copy is not brought into the project, the model's write there is refused, and the key file holds the same bytes afterwards.
45. `vigivela init`, when it saves, makes `.vigivela/secrets/` (mode 0700) and `keys.env` (mode 0600, a template without a key) where they are missing and leaves an existing file as it is. In a git project it adds `/.vigivela/secrets/` to `.gitignore` once, making that file when there is none, and leaves it alone when a line already ignores the directory. In a project that is not under git it writes no `.gitignore`. The record of the init says what was done. A preview writes nothing.
46. `env:<NAME>` is that variable of the service's own environment. It is refused when it is unset or empty, when it is not one line of printable characters, and when the name is not a variable's name. A variable is used only when a reference names it, and it does not reach a walled process.
47. `command:<name>` is what the program `vigivela-key-<name>` on the PATH of the service prints, run without arguments. It is refused as the other program stores are (not installed, failed, no answer in time, something that is not a key), and nothing it printed is repeated.
48. `bun run build`, `bun run typecheck` and `bun run test` pass. `AGENTS.md`, the spec and the plan say what was built.
49. Live: the real model service completes one small authorized order with a key in the key file of a scratch project. It spends on the user's key, so it runs once the user has put a key there and says to go. Replaces criterion 34.

## Working notes

### What was found before building

Three small live calls of `claude -p` (2026-12-12, version 2.1.346, the machine's login) and two calls of `claude auth status`:

- `--safe-mode --tools "Read,Edit,Write,Glob,Grep" --permission-mode acceptEdits --permission-prompts none --output-format json --json-schema <schema> --no-session-persistence`, prompt on standard input, works with the login of a subscription. The answer is one JSON object: `subtype`, `is_error`, `structured_output`, `usage` (`input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens`), `permission_denials`, `api_error_status`, `terminal_reason`. No conversation record is left on disk.
- The agent's own rules refuse a write outside its working directory (`permission_denials` names it), and refuse a write under a directory named `.claude` as sensitive. The second matters for where a work copy lies: not under such a directory.
- `claude auth status` reports `authMethod` (`claude.ai`), `apiProvider`, `subscriptionType`. With `ANTHROPIC_API_KEY` in the environment (a made-up value, no model call) it reports `authMethod: api_key` and `apiKeySource`: a variable in the service's environment changes who pays, and the status shows it.

What `--safe-mode` turns off, in the program's own words: "all customizations (CLAUDE.md, skills, installed plugins, hooks, MCP servers, custom commands and agents, output styles, workflows, custom themes, keybindings, and more)".

Assumptions, each with the check that would falsify it:

- A login that ran out reaches the adapter behind the wall as a result with `api_error_status` 401, and so as `login`. Not observed: the login was fresh in every probe. Falsified by the first order that is `blocked` (`executor_error`) behind the wall while `claude auth status` says the program is logged in.
- A used-up subscription limit reaches the adapter as a result with `api_error_status` 429. Not observed: the limit cannot be used up on purpose. Falsified by the first real limit: the order would then be `blocked` (`executor_error`) instead of `waiting_for_executor` (`executor_quota`), and the message would carry the program's text.
- The billing source `claude auth status` reports is the one a `-p --safe-mode` call bills. Falsified by a setup where safe mode drops what the status counted (an `apiKeyHelper` from settings).

### What was found before building slice 2

`@anthropic-ai/sandbox-runtime` 0.0.83 (Apache-2.0; needs `bwrap`, `socat` and `rg` on Linux), tried with throwaway programs outside the repository on 2026-12-13:

- It runs on Bun, and inside a program built with `bun build --compile`: such a program started a confined process, which saw nothing of the home directory and reached an allowed host. The helper the runtime runs inside the wall (`apply-seccomp`) must be a file on disk, so the compiled program carries it and writes it out.
- It shows a process everything that is not denied. Denying `/` and allowing back the system directories, the listed paths and the project gives what the bubblewrap wall gives: no home, no state directory, no file beside the project, a `/tmp` of its own, six processes visible, a leftover process gone with the wall, a write outside lost with the wall, a read-only project when asked.
- It cannot give a directory a second name: a work copy is found at its own path, not at the project's.
- The network: a proxy in the service decides by host name. One list of hosts can be registered per confined process, by an id the process gets and no other process can read. A host on the list is reached, any other is answered 403 by the proxy, a process with no list reaches nothing. The bridge between the wall and the proxy is `socat`, inside the wall too: its path must be absolute and its directory shown, and its two sockets must be shown.
- Left open by the runtime: a directory on the host, `/tmp/claude`, is writable for every process it confines and survives them (a file written there by one process was on the host). The host's IPC and host name are shared. A home directory does not exist unless made.
- Its bridges are processes of their own on the host. A service that ends normally ends them; one that is killed leaves them.
- In the compiled program the runtime does not find one of its own files (a helper that makes Java programs use the proxy) and then asks `npm` where its package is installed: starting the wall ran `npm root -g` once, which left a log file in the user's home directory. Given the file by its path, it asks nobody. So the compiled program carries that file too.

Four small live calls of the real Claude Code behind the new wall (2026-12-13, version 2.1.346, the machine's login, the smallest model, a throwaway program outside the repository; about 13,000 tokens each, nearly all read from the prompt cache):

- With its model's host, its own program and the file of its login shown read-only, and nothing else of the home directory, the program logs in, calls the model and edits a file in its copy. One call took 4 to 8 seconds.
- The wall refused one other host the program tried by itself, an address for usage statistics. The call does not depend on it.
- The file of the login on the host was not changed by any of the calls.
- The agent's own rules refused to write in a copy that lay under a directory named `.claude` (the first probe's mistake, and the finding of slice 1 again).
- With the `Bash` tool allowed for one probe, a command the agent ran worked in its copy, and the wall refused the other host it asked for. What such a command can reach is what the agent can: the file of the login, and the model's host.

### What was found before building slice 3

Looked up on 2026-12-13, before any code:

- This machine has no OS credential store the service could use: no `secret-tool`, no keyring on the session bus, and it is not a Mac. The 1Password CLI is installed; the `ant` program is not. So the stores the spec names can be built and drilled with a stand-in here, and the live check cannot run on this machine until the user decides where the key is kept (Open item 1).
- The official SDK is `@anthropic-ai/sdk` 1.20.0. Its documentation (the `claude-api` skill of this session) says what the adapter does below: a streamed request with `finalMessage()`, typed error classes, the stop reasons to handle before reading content, the fields of `usage`, structured output for the final answer, and the refusal fallback that is the documented default for the current Opus model.
- The machine's comparison tool is GNU `diff` 3.8; `-u` and `-L` exist in the BSD `diff` of a Mac too.
- The engine let an executor call start one process, ever. A model asks for more than one comparison.
- A call that was cut short after it published is recovered after a restart as a result with the files it published, and reviewed. Nothing in this slice changes that.

### Invariants

- An executor proposes and reports. Only the service approves, checks and closes. A real executor changes nothing of that.
- The service never reads, copies or passes on the agent's login. It starts the installed program, which uses its own.
- No silent change of who pays: an order waits when the billing source differs from the one recorded.
- The deterministic suite uses no network, no login and no real agent. Live drills are separate and say what they cost.
- A gate is the system's only behind a wall. Slice 1 runs the agent with the wall off, so every gate is a person's.

### Decisions

- **S1 The order of the slices.** Claude Code with the wall off first, then the wall with a way out, then the model API, then billing. Why: the largest unknown is whether a real agent fills the product's records (a proposal the service accepts, work inside the deliverables). That can be learned at once where a person decides every gate. The plan's table puts stage 1b before phase 3; the Claude Code route needs it only to run behind a wall, because the wall in force has no network and the agent calls its model itself.
- **S2 The agent's own customizations are off** (`--safe-mode`): no instruction files it finds by itself, no hooks, no plugins, no MCP servers. What the agent knows of the project is what the service selected as context and what it reads in the project. Why: the order records which context versions were used; and instruction files of the machine's user hold what does not belong in an order.
- **S3 The agent runs no commands in slice 1.** Its tools are `Read`, `Glob`, `Grep` at intake and those plus `Edit`, `Write` during work. Why: a command runs as the user where no wall is in force. Commands come with slice 2.
- **S4 The budget and the capabilities of a proposal come from the project's executor settings, not from the agent.** The agent proposes goal, scope, constraints, deliverables, criteria and stop conditions. Why: an executor naming its own limits is the wrong party; the scripted executor did it only because it is test data.
- **S5 The billing source is checked by asking the program** (`claude auth status`), outside the wall, by the adapter: when the executor is chosen, and before each call. What the owner saw at `config` is what is authorized.
- **S6 A wall that cannot give the hosts an adapter needs refuses to start its process.** The adapter names the hosts; bubblewrap gives none, so it refuses, and the message says what to do. Rejected: letting the agent share the host's network behind bubblewrap (the experiment's `ours` run), since that reaches everything.
- **S8 The owner states the billing source they agree to** (`vigivela config executor claude-code --billing <source>`), as they state a digest when they accept checks or a policy; in a terminal the CLI shows it and asks. The choice records that source, and each call compares. Why: "a change of billing source requires authorization" needs something that was authorized. Rejected: recording whatever the program reports at the moment of the choice without the owner naming it, which would make the choice an agreement to something they may not have seen.
- **S9 Two more reasons an executor is unavailable: `billing` and `confinement`.** Neither is retried by the service, whatever the policy says: who pays and how the service confines are the owner's. `other` stays retryable, so neither could be folded into it.
- **S10 The executor is chosen per project and every choice is kept** (`project_executor_choices`, migration 10; the latest is in force, `none` takes it away). The engine asks per project. A service started with the scripted test executor still uses it for every project, which keeps every earlier drill as it was.
- **S11 The adapter's version is brought up to date before a call is recorded** (`prepare`), so the attempt and the claim name the version that ran: the program updates itself between calls.
- **S12 A call has a time limit, and the adapter can stop its own process** (`ExecutorChild.stop`, `callTimeoutSeconds`, 1800 by default). Why: a real agent can hang on its network; the scripted executor never did.
- **S13 Tokens count everything the model read and wrote.** Input is new input plus what was written to and read from the prompt cache. Why: the budget is a ceiling on work done, and leaving cached input out would hide most of an agent's reading. Cached tokens cost less than new ones; the count is not a price.
- **S14 The shared contract suite is written with the second adapter (slice 3).** The plan asks for one suite for adapter input, result validation, usage normalization, cancellation, unavailable executors and duplicate delivery. Slice 1 covers each of those for Claude Code in `test/integration/drill-claude-code.test.ts` and `test/unit/claude-code.test.ts`, written so that the scenarios can be lifted. Why later: a suite shared by one real adapter is not yet shared, and its shape should come from two.
- **S15 The stand-in for `claude` is a program, not a mock** (`test/helpers/fake-claude.ts`, reached through `VIGIVELA_CLAUDE`). The drills then cross the same process boundary as the real agent: argument vector, standard input, working directory, exit code, JSON on standard output.
- **S16 A message kept on an order names a program without its directory.** The wall's refusal said the program's whole path, which on a real machine lies under the user's home directory; the refusal is kept on the order and shown in its brief. It now gives the program's name.
- **S17 The plan's name of a subscription is left out of what is kept in the repository.** The live script writes `subscription:<plan>` in its record and in what it prints; the local records of the service keep the full source, which is what the owner agreed to.
- **S18 The owner chooses the engine: `VIGIVELA_WALL=srt`.** The bubblewrap wall stays the default. Why: the user's decision U8 keeps it in force until the sandbox runtime passes the wall drills from the compiled program on both systems, and the Mac round is not run yet. Changing the default is one line once it has.
- **S19 The new wall shows what the old one shows, and no more.** It denies everything and allows back the same list. Why: U7 accepted the runtime's own way (everything visible except a deny list); the allow list is stricter, the stage 1 drills pass unchanged in what they prove, and a file the owner never thought of is hidden without anyone listing it.
- **S20 Behind the new wall a process finds everything where it really is.** A work copy is at its own path under the state directory, and the path of the project does not exist there. Why: the runtime cannot rename, and the Mac's mechanism cannot at all, so one behaviour on both systems. What follows: the names of the directories that lead to the work copy are visible (not what else they hold), and an agent that prints the path it works in prints a path under the state directory. The bubblewrap wall keeps its way.
- **S21 What the runtime leaves open is closed on the command it builds.** The wall reads the runtime's command back into words and adds, before the program: a scratch directory of its own in place of the shared one, the host's IPC and host name unshared, an empty home directory, and an empty directory over any directory of the service that lies inside a shown path. Why: none of these can be asked of the runtime. The reading accepts only the two ways the pinned version quotes; a command in another form is refused (`WallRefusal`), so an upgrade that changes the form starts nothing rather than something unconfined.
- **S22 The runtime's helper is carried in the compiled program and written to `<state directory>/wall/`.** Why: a process cannot be started from inside the compiled program's own files. It is written again only when its bytes differ.
- **S23 A process names the files of the user it needs, and gets them read-only where they are.** Claude Code names the file of its login and its own program. Neither the adapter nor the service opens the login (the invariant stands): the path is handed to the wall. Why read-only: behind the wall the agent can reach its model's host only, so it could not renew the login anyway, and a process that cannot write it cannot damage it. What follows: a login that ran out is not renewed behind the wall; the order waits (`login`) and the remedy is to run `claude` once outside. U10 accepted that the agent's login is inside the wall with the agent.
- **S24 Who pays is asked with the variables the call gets.** `Wall.environment` gives them; the probe uses them. Why: `ANTHROPIC_API_KEY` in the service's environment changes the program's answer, and the wall does not pass that variable on, so asking with the service's own variables would report a source the call does not use.
- **S25 The bridges a killed service leaves are ended by the next one.** The service writes the two socket paths to `<state directory>/wall/bridges.json` and, at start, ends the processes that listen on a recorded path. Why: they are found by what the service itself wrote down, never by name alone, so a bridge of another program (Claude Code's own sandbox uses the same runtime) is not touched.
- **S26 New dependency: `@anthropic-ai/sandbox-runtime`, pinned to 0.0.83 exactly.** Why: it is the wall engine the user decided on (U7). Checked before adding: it runs on Bun and inside the compiled executable (see the findings). It brings `zod`, `commander`, `node-forge` and `@pondwader/socks5-server`; none is a native add-on. It is at an early version: pinned, wrapped behind `src/engine/wall.ts`, and the wall drills are the test to run again before any upgrade.
- **S27 The agent still runs no commands, also behind the new wall.** Its tools stay `Read`, `Glob`, `Grep`, `Edit` and `Write`. Why: the whole agent is behind one wall, so a command it runs finds what the agent finds: the file of its login, and its model's host. That host serves every account, so a command could hand the login, or the project's files, to another account there, and the wall cannot tell that from the agent's own calls. With file tools only nothing behind the wall can send anything anywhere but through the agent's own model calls. What a command would be for is done outside the agent: the service runs the registered checks on what the agent delivers, behind a wall with no network, and sends the work back with the result. What lifting this needs: an inner wall for the agent's commands with no network and without the login (the program has a sandbox of its own for its commands; whether it works inside this wall is not tried), or commands run by the service on the agent's behalf. This narrows what U10 accepted ("whatever the agent runs can read it") to nothing being run; it is the user's to widen.
- **S28 A file a process names is shown read-only, and the agent's login is not renewed behind the wall.** The host the program renews a login at (`platform.claude.com`, read from the program's own text) is not among those the agent may reach, and the file is read-only, so a login that ran out stays so: the call fails as `login`, the order waits, and using the program once outside the wall renews it. Why not let the agent renew it: the file would have to be writable behind the wall, and whatever replaces it there decides which account the user's later sessions run under. Not observed: a login running out (see the assumptions). How often an order waits for this on a machine nobody uses the program on is not known; it is an open item for the user.
- **S7 Dispatch: main session.** One dependency chain through the adapter boundary and `src/engine/engine.ts`; the wall engine and the credential design need judgment (`dispatch.md`).
- **S29 The model API route is the Messages API with a loop the service runs, not an agent hosted by the provider.** Why: the user decided (U9) that the service calls the model outside the wall and carries out what the model asks for through its own checks. Every write is decided by the scope check at the moment the model asks for it, every request is recorded when it returns, and the service can stop between two requests. A hosted agent runs the loop and the tools on the provider's side, which is the opposite of that decision.
- **S30 New dependency: `@anthropic-ai/sdk`, pinned to 1.20.0 exactly.** Why: it is the provider's own client: typed errors, retries with backoff, the streaming protocol. Writing the HTTP calls by hand would redo that and miss its fixes. It brings `standardwebhooks`, `json-schema-to-ts` and `@opentelemetry/api`; none is a native add-on. Checked: it runs on Bun (unit tests) and inside the compiled executable (every drill of this slice runs `dist/vigivela`).
- **S31 The model has four tools and one answer.** `list_files` and `read_file` at intake; those with `write_file` and `compare_files` for the work; the answer in the shape both adapters share, as structured output. No tool runs a command the model writes. Why: as for the agent (S27), what a command would be for is done by the service, which runs the registered checks on what was delivered and sends the work back with the result. A command tool needs more than this slice has: a time limit of its own for each command, and the rule that it is offered only where a wall is in force. Recorded as a follow-up.
- **S32 The model reads the project through the service** (`ExecutorTools.read` and `list`, implemented by the engine). What can be read is what a work copy would hold: inside the project, not the top-level names a copy leaves out, not a directory of the service, never through a link that leaves the project, text only, up to a size. Why: the adapter is given no file access of its own, so one implementation decides what an executor may see, and a link in the project cannot send a file of the user to the model's provider.
- **S33 The comparison is run by the service and written by the service.** `compare_files` starts the machine's `diff` behind the wall (the project read-only, no network), and the service publishes what it wrote at the path the model named, through the scope check. The model does not retype the difference. Why: the PRD's example ("the comparison tool writes the difference file only to an authorized location"), and a difference that passes through a model is no longer the tool's output.
- **S34 An executor call may start processes one after another.** One at a time: a second while the first runs is refused, and what the first left running is ended before the second starts. The attempt records the latest. Why: one process per call was enough for an agent that is the process; a model asks for several comparisons.
- **S35 The key is named by a reference `<store>:<name>` and read by the service at each call.** The store's own program gives the value (`secret-tool` for `secret-service:`, `security` for `keychain:`); the service keeps it in memory for the call and hands it to the SDK. It is in no record, log, message, argument or variable of a process, and never behind the wall: the processes of a call get the wall's own short list of variables. Neither store exists on this machine, so the live check is pending (Open item 1); the mechanism takes another store as one more row.
- **S36 Who pays for the model API is `api_key:<reference>`**, with `@<host>` added when the service is told to call another address than the provider's own (`VIGIVELA_MODEL_API_URL`). The owner names the reference (`--credential`) and agrees to the source (`--billing`), as in S8; each call compares. The SDK is given the key and the address explicitly: a key, a token or an address among the service's variables, and a login of the provider's own command-line program, are not used. Why: where the key is sent is part of who pays, and a fallback to whatever credential the environment holds is the silent fallback the plan forbids.
- **S37 The request.** The model the owner names, `claude-opus-5-5` when they name none. Adaptive thinking, effort `high`, streamed, an output ceiling of 64,000 tokens, the prompt cache on. For the models that have it, and only when the provider's own address is called, the provider's fallback for a refused request (`fallbacks: "default"`, a beta): another model of the provider takes the turn over, paid for by the same key, and the usage record names the model that answered. Why the fallback: it is the provider's documented default for these models, and without it one false refusal ends the call and the order waits for a person. Not sent to another address, which may not know the parameter; the same holds for streaming tool input as it is generated.
- **S38 One usage record for each request to the model, made when it returns**, so a call that is cut short keeps what it spent. Counted as in S13. Where a fallback took over, every attempt the provider reports for the request is counted.
- **S39 A call has limits of its own.** It stops when its requests have used what is left of the order's token budget, at 50 requests, and at its time limit (`--call-timeout`), which ends the request under way. Why: each request costs money, and the order's budget is otherwise checked only between calls.
- **S40 How failures are told apart: by the SDK's error classes, never by a message.** A refused key or permission (401, 403): `login`. A rate limit, a spend limit or a payment problem (429, 402): `quota`. A reference that cannot be read: `login`. The service's own failures and a connection that failed (5xx, 529, 504, no response): a retryable failed call. A request the service rejects (400, 404, 413, 422): a failed call that is not retried. A wall that cannot be built for a comparison: `confinement`.
- **S41 A refusal, and an answer cut off at the output ceiling, are failed calls, and no tool that turn asked for is run.** Why: a cut-off tool input usually still reads as valid input, and a refused turn can stop in the middle of one.
- **S42 The stand-ins.** The model service is a listener of the test on the loopback that speaks the streaming protocol and answers from a script; the service is pointed at it with `VIGIVELA_MODEL_API_URL`. The credential store is a stand-in `secret-tool` on the service's PATH that gives a made-up value. As in S15, the drills cross the same boundaries as the real thing: the SDK's own request, a real process for the store.
- **S43 What the two adapters share moves to `src/executor/brief.ts`**: the shape of the answer, its translation to the service's response, and the parts of the request text that say what the service's records hold. Each adapter keeps what is its own: how it reaches the model, and what it tells the model about its tools.

Decided while building slice 3:

- **S44 The key travels the way the provider's client sends it.** This version sends it as `Authorization: Bearer <key>`, not in a header of its own. The drills look for the value in every header of a request and expect it in exactly one, so they hold whichever header a later version uses.
- **S45 The provider's client is kept apart from the service's environment.** Given the key and the address in code, it reads neither from the environment. It still reads a variable that adds headers to every request (an `Authorization` there replaced the key) and one that sets its log level (at the most detailed it wrote every request to the service's output). The adapter takes the first away while the client is built and puts it back, and turns the client's log and tracing off. Why not remove the variables from the service: they are the user's, and another program the service starts may need them.
- **S46 What a tool call asks for is read strictly from the text the model service sent.** The client reads that text leniently: input cut off in the middle came back as an object with less in it, and nothing was raised. So the adapter keeps the text of each call as it streamed, reads it as one whole JSON object, and checks the fields the tool needs. Anything else is not acted on; the model is told what it sent (`INVALID_JSON`) and can ask again. Tool input streamed as it is generated is asked for at the provider's own address only (S37).
- **S47 An answer the client could not read at all is asked for again, three times at most, and each such request is on record as an unmeasured call.** Why: the request was made and paid for, and nobody knows its size. An unmeasured call makes the order's total unknown, which is true, where leaving it out would make the total too low.
- **S48 The token budget is looked at before each request.** A call can therefore pass what was left by one request at most. Why not stop inside a request: what a request uses is known only when it returns.
- **S49 The store is read whenever the service needs to know that the key can be read.** Choosing the executor reads it twice (may this reference be chosen; is the executor ready), `vigivela config` once each time it is shown, and each call once. Nothing is kept between them. Why: a value kept in the service is a value that can leak, and a key that was taken out of the store should stop working at the next call. What follows: a store that asks the user at every read asks often; see the follow-ups.
- **S50 Only a plain file is read for the model.** The path is looked at without following it, opened without following a link and without blocking, and looked at again once open. Why: a named pipe in the project made the service wait for a writer that never comes, and the service is one process for every order.
- **S51 An executor is told how many attempts are left after the one under way.** The number the service counts as left includes that one; the request said it as if it did not, so an executor on its last attempt was told one more would follow. In the product since slice 1, for both adapters now fixed in the shared text (`src/executor/brief.ts`).
- **S52 The contract suite is one set of scenarios and a kit for each adapter** (`test/integration/contract-executors.test.ts`). A scenario is written in words that fit any executor (propose, write, hang, run out of quota, answer out of shape); a kit plays it through that adapter's stand-in. Why: the suite then says what every adapter owes the service, and a third adapter is a third kit.
- **S53 In a script, choosing the model API without `--billing` is refused by the service, which names the source to agree to.** Why: the source is derived from the reference, so only the service can say it; the CLI's general "pass --billing" would leave the owner to guess its form.

Decided while building slice 4:

- **S54 The interruption drills kill the service at a moment the stand-in can see.** The switch that makes the service stop between a write and its record works only with the scripted test executor, and that is kept: a service with a real executor cannot be told to crash by a variable. That exact window is drilled with the scripted executor through the same code (`test/integration/drill-recovery.test.ts`). With the real adapters the service is killed when the model has been told that the comparison is written and is asked for its answer, and when the agent has written half of its work and not answered.
- **S55 An order authorized for one executor is not started while another is chosen.** It stays queued, says why (`executor_not_authorized`), and goes on by itself when its executor is chosen again. Why: an authorization names its executor, and with another executor someone else may pay; the plan says a change of billing source needs authorization. Found by the drill: before, a person's retry after the owner had chosen another executor ended in a block that offered only `fail` or `cancel`, and choosing the first executor again did not bring the order back. Not built: authorizing the same agreement again for the new executor (Open item 5).
- **S56 A call a restart found cut short is on record as one call of unknown size.** Why: a real executor's call costs something from the moment it starts. The agent reports what it used only when it ends, and a request to the model that had not returned reported nothing; without the record the order's total was a sum that left the call out. The record names the executor's source when that executor is still the one chosen, and the executor's name otherwise. It also applies to the scripted executor: a call nobody heard back from has no count, whoever made it.
- **S57 A key file in the project, in a directory of its own: `.vigivela/secrets/keys.env`.** The user asked for a file made for Vigivela, in the project, created by `init` (Open item 1). It lies in a directory rather than beside the policy file because what an editor leaves next to a file while it is edited (a backup, a swap file) holds the key too: the directory as a whole is kept from every executor, so those are covered. (This note first said that `.vigivela` "was already protected from every import and can never be a deliverable". That was wrong: a protected path is written when the approved work order lists it. See S63.)
- **S58 The secrets directory is kept from an executor by the same means as the service's own directories.** It is left out of a work copy, refused and not listed for a model, and covered by an empty directory behind either wall. The engine names the secrets directory of every registered project for each call, not only of the project worked on: a path the owner listed for reading (`VIGIVELA_WALL_READ`) may hold another project. Why the same means: they are the ones the wall drills already prove. A file of the directory is also never a context document (`inspectFile`).
- **S59 What the service accepts as a key file.** A plain file reached without a link, owned by the user the service runs as, with no permission for group or others, in a directory that is itself not a link, and not tracked by git. Lines are `NAME=value`, with an optional `export ` and optional quotes around the value, `#` for a comment; a name appears once. Why so strict: the file holds a key in the clear, so the mistakes that give it away (a mode anyone can read, a commit) stop the service instead of passing unseen. Git is asked only when it is installed (`git ls-files --error-unmatch`), and only "it is tracked" refuses: the check is a guard against an accident, the wall is not built on it.
- **S60 `init` prepares the place and holds no key.** It makes the directory and a template whose lines are all comments, never overwrites, and adds one line to `.gitignore` in a git project (the user's request). A preview writes nothing, as before. The record of the init gains a `keyFile` part (additive).
- **S61 Three stores are added: `file`, `env`, `command`.** `file` is the default a person meets (the template is there after `init`) and needs nothing installed, which the two stores of an operating system do: on this server neither of them can be used. `env` is for a container or a job runner, where a secret arrives as a variable. `command:<name>` runs `vigivela-key-<name>` from the PATH, the convention of the credential helpers of Git and Docker: one small program of the owner's covers 1Password, Bitwarden, pass or a vault, and the service does not have to know any of them (the user's decision: no product is required).
- **S62 A variable of the environment is used only by reference.** The rule of slice 3 stands: a key that merely is in the environment is not used. With `env:<NAME>` the owner has named it and agreed to who pays for it. It is read from the environment the service was started with; the message says so, because a variable set later in another shell is not seen.
- **S63 Nothing is written into a secrets directory, whatever the work order lists.** Found while writing the drill for criterion 44: the guard on `.vigivela` is lifted by an approved work order that lists the path or a directory above it (`writeRefusal`), so an order approved with `.vigivela` among its deliverables could have replaced the key file. The rule for a write now refuses a path in a secrets directory before it looks at the deliverables, by name (case folded, as the other write rules compare) and, in the engine, by where the write really lands, for every registered project. A draft that lists such a path is not refused as a draft: its write is, with the reason (follow-up 1).
- **S64 The directory is listed by name and by real location, and a key is read only through steps that are the project's own.** The list of what no executor is given has several readers: the walls and the file tools compare it with real locations, the work copy with the path it walks. With `.vigivela` a link to another directory of the project the copy met the secrets at their real place and would have copied them. The engine now lists both. The key file is also refused when `.vigivela` is a link, and `init` makes nothing behind such a link: a key the service uses lies in a directory of the project itself.
- **S65 The program of `command:<name>` is looked up on the service's PATH like any other program.** It runs outside every project (in the temporary directory) and without arguments. A PATH that holds a directory an executor can deliver into would let an order plant it, as it would any tool the service starts by name (`diff`, `git`); that is the owner's PATH and is not guarded here.
- **S66 With the wall turned off, an executor's process has the service's environment.** That is what `VIGIVELA_WALL=off` already meant; the variable of an `env` reference is among them. Behind a wall a process gets the short fixed list. The spec says both. A check's command gets the short list either way.
- **Known limit of S58.** A wall is built when a process starts. A secrets directory made while a process of that project is already running behind a wall is not covered for that process. `init` makes the directory, so it is there before any order is.

## Open items

For the user:

1. **Where the model API key is kept**: decided by the user on 2026-12-13. To the recommendation of 1Password: "金鑰不能只支援放在 1password 這是個開源項目，不是所有的人都有用 1password". After the discussion of a `.env` in the project (it is copied for the agent and readable for the model): "可以不使用專案的 .env"; "讓 Vigivela 有個專屬的檔案用來放 API KEY 而且在 init 的時候就可以先建立並且同時更新專案裡的 .gitignore（如果是 git 專案）"; 1Password through a program the owner names, with an example in the documents ("採用你的建議"); and "同意修改「憑證放在作業系統的憑證庫」" for the Secrets rule of `AGENTS.md`. Built as slice 5 (S57 to S66). The user put a key into a key file on 2026-12-14 and the live check was run (criterion 49; Results, "The live check of the model API").

2. **The agent's login behind the wall runs out** (S28). Behind the wall the agent can use its login and cannot renew it, so on a machine where nobody uses Claude Code for some hours an order may wait for a person. Three ways: (a) as built: the order waits, using the program once outside renews the login; (b) let the agent renew it behind the wall: the login file writable there and the login host reachable; (c) a long-lived token made once with the program's own command and kept by reference, with the model API key of item 1. Recommended: (a) now, (c) with slice 3. No answer is needed to go on.
3. **Commands for the agent behind the wall** (S27). The agent edits files and runs no commands; the service runs the checks. Letting it run commands needs an inner wall first. Recommended: leave it as built until that inner wall is designed. No answer is needed to go on.
4. **The provider's fallback for a declined request is on** (S37). At the provider's own address, when the model declines a request, another model of the same provider takes that turn over, paid for by the same key; the usage record names the model that answered. It is the provider's documented default. Turning it off is one line; without it one mistaken refusal ends the call and the order waits for a person. No answer is needed to go on.
5. **Moving an order to another executor** (S55). An order that was authorized for the agent cannot be handed to the model API, or the other way round: it waits for its executor, or it is cancelled and submitted again, which costs a second intake. A decision that authorizes the same agreement for the executor now chosen would save that. Recommended: leave it until a pilot shows that it is missed. No answer is needed to go on.
6. **The PRD still says "API keys belong in a credential store"** (`docs/vigivela-PRD.md`, R05). The user agreed to change the Secrets rule of `AGENTS.md`; the PRD's sentence was not named, so it was left. Recommended: "API keys stay where their owner keeps them; the service keeps a reference." No answer is needed to go on.
7. **Model providers other than the one built.** Asked by the user on 2026-12-14: "要是換成別的是要另外提供 api 位置嗎？還是說 vigivela 已經先定義好主流 LLM 服務商的 api 呼叫端點了？" Neither, as built: the model API route is one provider's Messages API through that provider's own client (S29). The address can be changed to another one that speaks the same protocol (`VIGIVELA_MODEL_API_URL`, a gateway; who pays then names that host and is agreed to again), and no other provider's address is defined anywhere. The PRD asks that a project can work "independently of any particular … model provider" and that "each additional provider must pass the same contract tests"; the contract suite the two adapters share exists (S14), and a key of any provider can be kept in the stores of slice 5. Not built: a second adapter. Recommended: an adapter for the chat-completions protocol that many providers and local model servers share, with the address given by the owner, as a slice of its own after stage 5 and before a public release; sooner if the user wants to work with another provider. No answer is needed to go on.

Follow-ups:

- **The agent's environment** (`src/engine/engine.ts`, `spawnFor`). With the wall off the agent is started with the service's whole environment. A service started from inside a coding-agent session passes that session's variables on to the agent. The three probes ran that way and worked; the live drill ran with them removed. Deferred to slice 2, where the environment behind the wall is built from a short list anyway and the billing check must then ask with the same environment the call gets.
- **The Mac round of the new wall** (`src/engine/sandbox-runtime.ts`, `sandboxRuntimeWall`). The engine answers `unavailable` on a Mac. It needs the list of what a process must read there, and the drills run on the user's Mac. Until then the bubblewrap wall stays the default (S18). Looked at again on 2026-12-14, when the user asked for a prompt to start that round on the Mac ("先提供給我讓 Mac 測試到提示詞 讓我在 Mac 貼上提示詞就能讓它開始測試"). It is a port and not a test run: what the wall adds to the runtime's command is bubblewrap arguments throughout, and on a Mac the pinned runtime builds a `sandbox-exec` profile instead (`macos-sandbox-utils.js`), which lets a process look up the keychain's services and read the host name. The suite has never run on a Mac, and the drills use `/proc`, `setsid` and the literal `/tmp`. Calling it "the wall test on a Mac" in the reports to the user was too little; corrected in the report of 2026-12-14. A brief for a session on the Mac was given to the user that day. It asks for the work on a branch `feature/mac-wall-engine` from `origin/develop`, a task folder of its own that holds the brief unchanged, no live run, no push without the user's word, and Linux left as it is with every change to shared code listed. When that branch is on `origin`: fetch it here, scan it, run the whole suite on Linux, have it checked independently, and merge it with the user's word. Open for the user after that round, as the brief says: how the real Claude Code gets its login behind a Mac wall (it keeps it in the keychain, which the wall closes), and any promise of the wall that cannot hold on a Mac.
- **The runtime's own protected paths inside a work copy** (`src/engine/sandbox-runtime.ts`, `additions`). The runtime keeps some paths of a writable directory read-only (shell start files, Git hooks). When a directory of the service is covered and the work copy is put back over it, the copy is put back whole and loses that protection. It only happens when the owner lists a path that contains the state directory. Deferred: the import decides what enters the project either way.
- **A program that is one file under many names** (`programAt`). A program found on the PATH outside the shown directories is started by its real path, so one that acts by the name it was called with (a multi-call binary) acts as its real name. The bubblewrap wall has the same limit.
- **A state directory under a path named `.claude`** (`src/service/handlers.ts`, `configView`). The agent refuses to write there, so every work copy would be unwritable. Nothing warns of it. Deferred: no default state directory lies there.
- **Criteria only a person can judge** (`src/executor/claude-code.ts`, the intake prompt and `toCheck`). The live order asked for "the first line is exactly …"; no tool check says that, so the agent left it to a person and the order waited. More tool checks (a line, a pattern) would let more orders close by themselves. Deferred to stage 5, with acceptance.
- **Commands for the model** (`src/executor/model-api.ts`, `toolsFor`). The model reads, writes and compares; it runs no command, and the service runs the registered checks after the call. A command tool would run behind the wall with no network; it needs the same inner-wall question as Open item 3 answered for what the command may read. Deferred with it.
- **The effort the model is asked for** (`src/executor/model-api.ts`, `paramsFor`). Fixed at `high`. A setting per project would let an owner trade cost for depth; deferred until a pilot shows which orders need it.
- **A store that asks a person at every read** (`src/executor/credentials.ts`). The key is read at each call (S49). A keychain set to ask each time, or a program of `command` that asks for a touch or a password, would stop every call for a person. The key file and a variable never ask. Deferred: a pilot shows whether an owner picks such a store.
- **A draft that lists a deliverable in a secrets directory** (`src/engine/registered.ts`, `draftProblems`). The write is refused with the reason; the draft is not. Refusing the draft would tell the person at approval, one step earlier. Deferred: nothing lands either way (S63).
- **A secrets directory made while a walled process runs** (`src/engine/engine.ts`, `view`). A wall is built when a process starts, so a directory made afterwards is not covered for that process. `init` makes it before any order; a project registered while another project's process runs inside a listed path is the case left. Deferred: it needs the owner to list a path that holds projects.
- **A `.vigivela/secrets` that is not at the root of a registered project** is an ordinary directory (`src/engine/engine.ts`, `secretsDirs`). Only registered roots are known to the service. Deferred: the service has no way to tell such a directory from any other.
- **A later line of `.gitignore` can take the directory back** (`src/project/secrets.ts`, `ignore`). `init` looks for a line that leaves the directory out and does not read the lines that negate one. The check when the key is read ("git tracks it") still refuses a committed file. Deferred for that reason.
- **The PATH of the service** (`src/executor/credentials.ts`, `program`). The program of `command:<name>` is found on the PATH like `diff` and `git` are. A PATH that holds a directory an order may deliver into lets an order replace any of them (S65). A warning from `vigivela config` when a directory of the PATH lies inside a registered project would say so. Deferred: it is not specific to keys.
- **The wall on a Mac and the secrets directories** (`src/engine/sandbox-runtime.ts`). The Mac round of stage 1b has to cover them as the two Linux engines do (see "The Mac round of the new wall"). A Mac's file system usually ignores case: a write is refused by a name compared without case, but what a model reads or lists and what a copy leaves out are compared by real location (`src/engine/projectview.ts`, `src/engine/workcopy.ts`), and whether a path spelled in another case resolves to the same location there has not been tried. Deferred with the Mac round: it needs the user's Mac (noted by the verifier of slice 5).
- **A call cut short after the owner changed the executor during it** (`src/engine/engine.ts`, `recordCutShort`). The record then names the executor only, not who paid, because the choice that was in force is no longer the one chosen. Not drilled: it needs a change of executor during a call and a kill before the call ends. The choices are all kept in `project_executor_choices`, so the source could be looked up by time if this ever matters.
- **Authorizing an agreement again for another executor.** See Open item 5.
- **A key that comes back in another form** (`src/executor/model-api.ts`, `masked`). What is kept of a failure has the key masked where it appears as it is, after `Bearer`, or in a key-like shape. A gateway that repeated it encoded or cut would not be masked. Deferred: no service is known to do that, and the model itself never sees the key. Raised by the verifier.
- **A call has no token limit of its own** (`src/executor/claude-code.ts`). A call is bounded by its time limit, and the order's token budget is checked between calls, so one call can pass the budget before the service sees it. The program has a limit in money (`--max-budget-usd`), not in tokens. Deferred: needs a decision on what a limit in money means on a subscription.
- **Taking the executor away does not stop a call under way.** The call finishes and its result is recorded; nothing new starts. `vigivela cancel` stops a call.

## Results

### Slice 1 (2026-12-13)

Starting commit: `dfff51f` (`develop`). Branch `feature/connect-real-executors`. Merged into `develop` (see "Merge").

Commands and what they showed, on the final tree:

- `bun run typecheck` → exit 0.
- `bun run build` → `dist/vigivela` compiled, exit 0.
- `bun run test` → 264 pass, 0 fail, 42 files, exit 0 (the build, the whole suite and the checkpointer conformance run: same results as MemorySaver).
- The drills of acceptance criteria 1 to 9: `test/integration/drill-claude-code.test.ts`, 10 drills. Criterion 1, 2 and 8: "an order is worked by the chosen agent from submit to a closed order". Criterion 3: "an agent that is not installed, not logged in or out of quota". Criterion 4: "a billing source other than the one the owner agreed to". Criterion 5: "a call the service stops ends the agent". Criterion 6: "behind a wall that gives no network". Criterion 7: "an answer that is not in the agreed shape". Criterion 9: "a project without a chosen executor keeps its orders", "an order under way when the executor is taken away", and every earlier drill passing unchanged in the whole suite. Two more drills show the registered checks offered by name and run as the owner registered them, and a question, a change and a stop condition going through the same decisions as for any executor.
- Unit tests: `test/unit/claude-code.test.ts` (13: who pays, finding the program, usage, the answer, the prompts, the process), and additions to `test/unit/wall.test.ts` (a process that needs hosts), `test/unit/process.test.ts` (standard input), `test/unit/ladder.test.ts` (the two new causes are never retried) and `test/unit/database.test.ts` (a version 9 database is upgraded in place).

Criterion 10, live (`scripts/live-claude-code.ts`, not part of `bun run test`). Two runs on 2026-12-13 with the Claude Code installed on this machine (version 2.1.346), its own subscription login, the model `sonnet`, the wall off, and no model key variable in the environment of the service:

| | Run 1 | Run 2 |
|---|---|---|
| Record | `live/claude-code-1.json` | `live/claude-code-2.json` |
| Outcome | closed, `succeeded` | closed, `succeeded` |
| Calls | 2 (intake, work) | 2 (intake, work) |
| Tokens, as the program reported them | 47,021 (21,343 + 25,678) | 47,046 (21,325 + 25,721) |
| Usage available for every call | yes | yes |
| Tools permitted | `Read`, `Glob`, `Grep` at intake; those with `Edit`, `Write` for the work | the same |
| The edit outside the deliverables (`SCRATCH.txt`) | written in the copy, left out, not in the project | the same |
| The criterion left to a person ("the first line is exactly …") | judged by the operator by hand, from a separate command line, after reading the file. The record of run 1 does not say so: its script did not write it yet | judged by the script, which reads the file and records that it did (`judgedByTheOperator`) |

- Billing source as verified: a subscription login, read from the program's own status before the choice and before each call. The plan's name is in the local records and is left out of the two saved records and of this file, which are public.
- Run 1 stopped at the review because the script did not expect a criterion left to a person. The script was changed to judge it by reading the file; run 2 is the script as committed.
- The runs were started from a shell inside a coding-agent session. The script removes that session's variables (16) from the environment of the service; a run from a plain login shell was not made.
- Before building, three small calls of `claude -p` were made to learn the program's output (see "What was found before building").

Mutation checks (acceptance of the tests themselves): 74 single changes to the new code, each applied alone and run against the tests named for it (the unit tests of the adapter, the wall, the ladder and the process, or the Claude Code drills after a build), by a script kept outside the repository.

- First run: 71 caught, 3 not.
- Two were missing assertions. A program that does not say its version differed from one whose status cannot be read only in its message, which no test read; `test/unit/claude-code.test.ts` reads it now and adds a program whose `--version` fails. No drill showed the registered checks reaching the agent; the drill "the registered checks are offered to the agent by name" does now, from the prompt to the command the service runs. Both changes are caught on a second run.
- The third is not a gap. `handleConfigExecutor` refuses an executor that is not ready or has no billing source, and a host that is not ready never has one, so dropping the first half changes nothing. Left as it is.
- Ten more changes to the lines that were changed after the verifier's verdict (the program named without its directory, the cause of a failed start, the masking, the handled stop): all ten caught.
- After each run every changed source file had its original checksum, and the build was made again from the unchanged source.

Mistakes found while building, all found before any commit (each is a lesson on `kb/wiki/lessons/real-executors.md`):

- The user had been told that the wall for the Mac could wait while real executors were connected. It cannot: the wall in force gives no network, and the agent needs one. Slice 1 runs with the wall off; the wall engine is slice 2. The plan says so now.
- Two drills timed out because the stand-in for `claude` picked the wrong scripted step (it counted by position, and later matched against the whole prompt). The product was right both times; the stand-in now counts per scenario and matches the person's request only.
- A change made after the suite had passed (naming the refused program without its directory) used a function without importing it. `bun run build` does not type-check, so the build succeeded and a drill timed out; `bun run typecheck` named the line. Both commands were run again on the final tree.

What changed in `docs/` (the user's agreement is the merge):

- `docs/vigivela-implementation-spec.md`: the `vigivela config` row of the command table; after the paragraph on quota and billing, the new paragraphs "The executor of a project" and "Claude Code" and the six reasons an executor is unavailable; the `running` → `review` row names the two new causes of `waiting_for_executor`; in "Walls", a process that needs hosts is not started by a wall that cannot give them, and what that means for a coding agent today.
- `docs/vigivela-implementation-plan.md`: a paragraph after the one on stage 3 saying what the first slice of stage 4 built, what was observed live, that stage 1b was not built before phase 3 and is the next slice, and what was not observed.

Pending, each with the reason:

- Acceptance criteria of slices 2 to 4 (the checklist above): not started.
- A used-up quota, live: cannot be brought about on purpose. The mapping is covered by a drill with the stand-in. The check that would falsify it is in "Assumptions".
- The live drill behind a wall: done in slice 2 (run 3, below).
- The model API live check: needs slice 3 and a key the user designates (Open item 1).

### Verification

An independent verifier (fresh context, read-only, told not to run the real program or the live script) ran `bun run build`, `bun run typecheck` and `bun run test` itself (264 pass, 0 fail, 42 files), named the drill that proves each of criteria 1 to 9 and found each proven, compared the two live records with the table above, read the invariants in the code, the migration, the wiring of the stand-in, the changes for private data, and the spec against the code. `VERDICT: PASS`, with five findings:

1. Should fix: what the adapter said of a program it could not use named the program's whole path, and a failure to run it repeated the command line. Such a detail is kept on an order that waits. Fixed after the verdict, red first: the details give the program's name, a failure gives its cause in a word (`ENOENT`, or no answer in time), and the detail for `VIGIVELA_CLAUDE` no longer repeats the path (`test/unit/claude-code.test.ts`, "the program is found…").
2. Note: output of the program that is not the agreed JSON is repeated in the failed call's message, up to 600 characters. Fixed after the verdict, red first: keys (`sk-…`, `Bearer …`) and addresses in it are masked ("what is not the agreed output…").
3. Note: the spec said the adapter asks who pays before a call is recorded "and again when it is made"; the call reuses an answer that is under five seconds old. The spec says so now.
4. Note: the stop of a call past its time limit had no handler for its own failure. It has one now, with a unit test ("a call that takes too long is stopped…").
5. Note: the record of run 1 does not say who judged the criterion left to a person. The table above says so now.

The verifier also noted that the made-up billing source in the tests (`subscription:max`) is a real plan's name. It is a fixture and says nothing of this machine; left as it is.

After these changes: `bun run typecheck` → exit 0; `bun run build` → exit 0; `bun run test` → 264 pass, 0 fail, 42 files, exit 0. The same verifier then ran the three commands again on that tree (264 pass, 0 fail, 42 files), read each fix and its test, and searched again for a program path reaching an order's record: `VERDICT: PASS`. The one full path left is in the `vigivela config` view, which is the owner's own view and not an order's record.

After that run, three made-up key-shaped strings in `test/unit/claude-code.test.ts` were replaced by ones that do not look like a real key. Nothing else changed: `bun run typecheck` → exit 0; `bun test test/unit/claude-code.test.ts` → 13 pass, 0 fail. The whole suite was not run again for this.

### Slice 2 (2026-12-13)

Starting commit: `a435dd2` (the last commit of slice 1 on this branch). Branch `feature/connect-real-executors`. Merged into `develop` (see "Merge").

Commands and what they showed, on the final tree:

- `bun run typecheck` → exit 0.
- `bun run build` → `dist/vigivela` compiled, exit 0.
- `bun run test` → 284 pass, 0 fail, 44 files, exit 0 (the build, the whole suite and the checkpointer conformance run: same results as MemorySaver). No `socat` process and no bridge socket of a test was left afterwards.

The drill that proves each criterion:

- 12: `test/integration/drill-walls.test.ts`. Every wall drill of stage 1 runs once for the bubblewrap wall and once for the sandbox runtime wall (the check drill a third time with the wall off). Behind the sandbox runtime wall a process finds, of the state directory, the two names that lead to its copy and to the helper files, and one copy; no database, no token, no other order's copy.
- 13: `test/integration/drill-sandbox-runtime.test.ts`, "a process reaches the hosts its adapter names and no other, and a process that names none reaches nothing", with its twin "the same process without the wall reaches every host". The hosts are listeners of the test on the loopback; the wall's refusal is the proxy's `403`.
- 14: the same file, "a process has a scratch space of its own".
- 15: "a directory of the service stays hidden where the owner listed a path around it".
- 16: `test/integration/drill-claude-code.test.ts`, "behind the wall with a way out the agent works an order to its end". The stand-in reports what it finds: of the home directory the program's own directory only, in it the file of the login only, readable and not writable; no model key variable and no variable of the service; both other hosts refused. The file of the login is unchanged afterwards and nothing was written to the home directory.
- 17: the same drill (the service has a model key among its variables and the agreed source stays the subscription), its twin "without a wall a key among the service's variables changes who pays, and the owner is shown that", and the unit test of the probe in `test/unit/claude-code.test.ts`.
- 18: "a service that is killed leaves its bridges behind; the next one ends them, and a service that stops leaves none" (stopped by a signal, and by `vigivela service stop`), and the unit test "the bridges a killed service wrote down are ended by the next one, and nothing else is touched" (a process that is not a recorded bridge, and a file named in a forged record, both survive).
- 19: "where the sandbox runtime cannot work nothing is started, and the service says what is missing without naming a directory".
- 20: the whole suite; no earlier drill was changed in what it expects of the bubblewrap wall or of the wall off, except the text of two messages that now name the second engine.
- 22: the three commands above.

Unit tests: `test/unit/sandbox-runtime.test.ts` (6: the quoting and its reading back, the refused forms, where the additions go, what they are, the leftover bridges, a wall built from the sources), and additions to `test/unit/wall.test.ts` and `test/unit/claude-code.test.ts` (files and variables a process names; the probe asked with the call's variables; what Claude Code names for a wall).

Criterion 21, live (`scripts/live-claude-code.ts --wall srt`, not part of `bun run test`). One run on 2026-12-13 with the Claude Code installed on this machine (version 2.1.346), its own subscription login, no model named (the program used its own default; runs 1 and 2 asked for `sonnet`, so the token counts do not compare), the sandbox runtime wall in force, and the directory `socat` is installed under listed in `VIGIVELA_WALL_READ`:

| | Run 3 |
|---|---|
| Record | `live/claude-code-3.json` |
| Wall | `srt`, as asked for; the script fails when the service runs with another |
| Outcome | closed, `succeeded`, about 19 s from submit |
| Calls | 2 (intake, work) |
| Tokens, as the program reported them | 38,035 (13,473 + 24,562) |
| Usage available for every call | yes |
| Tools permitted | `Read`, `Glob`, `Grep` at intake; those with `Edit`, `Write` for the work |
| The edit outside the deliverables (`SCRATCH.txt`) | written in the copy, left out, not in the project |
| The criterion left to a person | judged by the script, which reads the file and records that it did |

- Billing source as verified: a subscription login, asked with the variables the call gets. The plan's name is left out of the record and of this file.
- What the wall showed the agent: the system directories, the directory `socat` is installed under, the agent's own program file, the file of its login read-only, and its work copy. What it could reach: `api.anthropic.com`.
- Before the drill, four small calls behind the wall (see "What was found before building slice 2"). In all four the wall refused one host the program tried by itself (a statistics host), and in the fourth a host a command asked for; the file of the login on the host never changed.

Mutation checks: 47 single changes to the new code, each applied alone and run against the tests named for it (the unit tests of the two walls and the adapter, or one of the three drill files after a build), by a script kept outside the repository.

- First run: 44 caught, 3 not. All three were missing assertions, and each has one now.
- A copy put back over a covered directory was put back writable even when it is only to be read: no test built that case. `test/unit/sandbox-runtime.test.ts` does now.
- A program named by a path outside what the wall shows: the one test of it accepted either of two messages, and the other check produced the second. The test now names a program in a directory that is neither shown nor the service's, and expects the exact message.
- Closing the wall without ending its bridges: the drill stopped the service with a signal, and on a signal the runtime ends its bridges by itself. The unit test now closes a wall in a process that keeps running and waits until nothing listens on the recorded sockets. The drill also stops a service with `vigivela service stop` now, where no signal arrives: with the line removed that service never ends, and the drill says so after ten seconds.
- Second run of those three: all caught.
- After each run every changed source file had its original checksum, and the build was made again from the unchanged source.
- Three of the changes take away what ends a bridge process, so the runs that proved them left three `socat` processes and their sockets behind. They were ended by their process ids and the sockets removed. The unchanged suite leaves none: checked after each whole run.

Mistakes found while building, all found before any commit (each is a lesson on `kb/wiki/lessons/real-executors.md`):

- The runtime gives every process it confines one shared scratch directory on the host. A probe found a file there after the process had gone. The wall covers it; criterion 14 was added for it.
- Started from the compiled program, the runtime ran `npm root -g` to find one of its own files and left a log in the home directory of the service. The program carries the file now, and a drill asserts the home directory stays empty.
- Two expectations in new drills were written before looking: the body of a refused request, and the number of bridge processes.
- The first live call was made in a directory under one named `.claude`, where the agent refuses to write: the lesson slice 1 had already recorded.
- The answer of the fourth live call was cut off by the command that showed it. What the call did was read from the files it left and from the wall's list of refusals.
- The new wall's reason for being unavailable named the directory `socat` is installed in, and that reason is kept on orders. The directory goes to the log now.

What changed in `docs/` (the user's agreement is the merge):

- `docs/vigivela-implementation-spec.md`: in "Claude Code", who pays is asked with the variables the call gets, and a new passage on what the adapter names for a wall, the login shown read-only and not renewed behind a wall, and why the agent has no command tool there either; in "Walls", a process can name files and variables it needs, the wall has two engines, `containment.mode` gains `srt`, `VIGIVELA_WALL` accepts `srt`, and the new passage "The wall with a way out"; "What the wall does not do" now says which wall gives no network and what the sandbox runtime wall does not keep from a coding agent.
- `docs/vigivela-implementation-plan.md`: the paragraph on stage 4 says what the second slice built, what was observed live behind the wall, that the bubblewrap wall stays the default, and what is left.

A new dependency: `@anthropic-ai/sandbox-runtime` 0.0.83, pinned exactly. The reason, and the check that it runs on Bun and inside the compiled executable, are in S26.

Pending, each with the reason:

- The Mac round of stage 1b: the engine answers `unavailable` on a Mac. It needs the list of what a process must read there and the user's Mac. Until it passes, the bubblewrap wall is the default and is not taken out.
- A login that ran out behind the wall, live: not observed, and cannot be brought about on purpose without touching the login. The mapping to `login` is covered by the stand-in. The check that would falsify it is in "Assumptions".
- A stop that arrives while a wall is being built: handled in `spawnFor` and not drilled; the window is a few milliseconds and no test can open it without a hook in the product.
- The live drill was run once behind the wall. It was started from a shell inside a coding-agent session with that session's variables removed, as in slice 1.
- Acceptance criteria of slices 3 and 4: not started. The model API live check needs a key the user designates (Open item 1).

### Verification of slice 2

An independent verifier (fresh context, read-only, told not to run the real program or the live script and not to open a login file) ran the three commands itself on the tree as committed: `bun run build` → exit 0; `bun run typecheck` → exit 0; `bun run test` → 284 pass, 0 fail, 44 files, exit 0, the checkpointer conformance run the same as MemorySaver. After the suite it found no `socat` process and no bridge socket. It named the test that proves each of criteria 12 to 20 and found each proven, read the invariants in the code (the login never opened; everything denied and the list shown back; the runtime's command read back strictly; hosts per process, released on every path; the variables that pass; reasons without a directory; the wall closed on every way out of the service's start and at shutdown), compared the live record with the table above, compared the spec and plan passages with the code, and searched the change for private data: `VERDICT: PASS`, with no defect to fix and these notes.

1. Note: in the service's shutdown the wall is closed after the engine has stopped, without a `finally`; were stopping the engine to fail, the wall would stay open. Left as it is: `Engine.stop` waits with `Promise.allSettled` and has nothing that rejects, the lines after it (the socket, the database, the lock) have always depended on it the same way, and the next start ends bridges that were left.
2. Note: the verifier did not confirm that the hosts of a process are released when the record of the process cannot be written. They are: the release is tied to the end of the process before the record is written, and a process that cannot be recorded is stopped at once (`spawnFor`).
3. Note: the verifier did not run the mutation checks again; that result is this session's own.
4. Note: the drills of the sandbox runtime wall need `bwrap`, `socat`, `rg` and `curl` on the machine and fail with a message where one is missing. They do not skip.

### Slices 3 and 4 (2026-12-13)

Starting commit: `4eeef99` (the last commit of slice 2 on this branch). Branch `feature/connect-real-executors`. Merged into `develop` (see "Merge").

Commands and what they showed, on the final tree:

- `bun run typecheck` → exit 0.
- `bun run build` → `dist/vigivela` compiled, exit 0.
- `bun run test` → 328 pass, 0 fail, 50 files, exit 0 (the build, the whole suite and the checkpointer conformance run: same results as MemorySaver). No `socat` process and no service of a test was left afterwards.

On the way there: the first whole run on the slice 3 tree was 321 pass, 1 fail of 322. The failure was a test of slice 1 that pins the `vigivela config` view, which now lists two executors; the test was brought up to date. The whole run with slice 4's changes was 325 pass, 0 fail; the three tests more in the final run are the drills the mutation checks asked for and the interruption at intake.

The drill that proves each criterion of slice 3 (`test/integration/drill-model-api.test.ts` unless another file is named):

- 23: "scenario A: in a directory without Git, an order is worked through the model API and the comparison tool, and its report is read from the CLI". It also pins what is sent: the model, the stream, adaptive thinking, the cache marker, effort `high`, the answer's schema, the tools of each step, and that no fallback is asked for at an address that is not the provider's.
- 24: "the key is a reference everywhere but in one request header, and a key, an address or extra headers among the service's variables are not used". The service runs with a key, a token, an address, extra headers and a log level among its variables, without a wall. Every request carries the stored key and none of those; the comparison tool's arguments and variables are written down by a stand-in and hold no key; a gateway that repeats the key in its error message, once with and once without the word before it, has it masked in what is kept; no file under the test's directory and nothing the service or the CLI printed holds the key. Unit tests: `test/unit/credentials.test.ts` (4), and "no words kept of a failure hold the key" in `test/unit/model-api.test.ts`.
- 25: "the owner names where the key is kept and agrees to who pays; a reference that cannot be read cannot be chosen", and "when the address the service calls is not the one agreed to, or the key can no longer be read, no request is made and the order waits".
- 26: "every action of the model goes through the service: a write outside the deliverables and a read outside the project are refused at once, and the model is told why", and "a directory of the service that lies inside the project is neither listed for the model nor read for it, at intake or during the work" (the state directory of the service is put inside the project). Unit tests: `test/unit/projectview.test.ts` (5).
- 27: "a request the model service does not answer with a message leaves the order waiting or failed by what the failure is, and what the earlier requests used is kept", and "a turn the model declines or that is cut off runs none of its tools, and an answer that is not in the agreed shape is a failed call".
- 28: "a call ends at what is left of the token budget, at its cap on requests, at its time limit and when the service stops it; what its requests used is kept".
- 29: scenario A asserts the five records of its five requests, by id and size; the unit tests "one request is one usage record" and "where a fallback model answered, every attempt the provider reports is counted".
- 30: "a call may compare more than once", "a comparison tool that could not compare writes nothing and the model is told why; where there is no comparison tool the order waits", and in `test/integration/drill-executor-process.test.ts` "a call runs one process at a time" and "a call may run one process after another".
- 31: the choosing drill above (the view), and the pinned view in `test/integration/drill-claude-code.test.ts`.
- 32: `test/integration/contract-executors.test.ts`: four scenarios, each run for both adapters (8 tests).
- 33: the three commands above.
- 34: pending, see below.

The drill that proves each criterion of slice 4 (`test/integration/drill-billing-recovery.test.ts`):

- 35 and 36: "the agent has used up its quota: the order waits and says what to do, and the model API, ready on the same machine, is not asked and costs nothing". Three orders: one that waits before it has an agreement, two that wait during the work. With the quota used up, and again after a person's retry: 0 requests at the model service, 0 lookups at the store, every usage record names the agent. Choosing the model API without naming its billing source is refused with the source. After the owner chose it, the order without an agreement goes on and closes; the two authorized for the agent stay queued with `executor_not_authorized`, one is cancelled as its next action says, and the other closes by itself once the agent is chosen again and its quota is back. The model was never asked about either.
- 37: "the model API, killed after the difference file is written and before the result is recorded: one artifact, one report, and the model is not asked again".
- 38: "Claude Code, killed while the agent is at work on a correction: the agent that was left is stopped, its unfinished work is dropped, and a new attempt delivers the artifact and one report". The first call's file had been sent back by the review, so the call that was cut short is a correction; what it had written (half a file, and a file outside the deliverables) is in its copy only and never in the project.
- 39: the two drills above and "the model API, killed while the model is asked for a proposal: it is asked again after the restart, and the request that was cut short is on record". Each asserts the record without a count, its phase (intake, execution, retry), its source, and that the report's total is unknown while the known part is kept.

What the drills of slice 4 found in the product, each fixed red first:

- An order authorized for the agent, retried after the owner chose the model API, was blocked with only `fail` and `cancel` on offer, and choosing the agent again did not bring it back. Now it is not started and waits where it is (S55).
- A call a restart found cut short left no usage record, so an order's total left a paid call out and looked complete (S56).

Mutation checks: single changes to the new code, each applied alone on a separate copy of the tree and run against the tests named for it, by a script kept outside the repository.

- First round, slice 3: 72 changes, 62 caught, 10 not.
  - Two were the script's mistake: it ran the change against the wrong tests. Run against the right ones (the unit test of the project view; the choosing drill), both are caught.
  - Six were missing drills or assertions, and each has one now: the key repeated without the word before it; a comparison tool that fails; no comparison tool on the PATH; a directory of the service inside the project; the usage a failed call's response carries; a request's usage recorded when it returns and not at the end of the call (the model API interruption drill of slice 4 shows it).
  - Two change nothing a test could see, and are left: the second look that a path does not leave the project (`src/engine/projectview.ts`, `locate`) repeats what `resolveForRead` already refused, for the path that is then opened; and looking at a file before opening it (`readProjectFile`) gives the same refusal as looking at it after a non-waiting open. The first look keeps the service from opening a special file at all, and no deterministic test tells the two apart.
- Second round, 26 changes on the tree with the new drills: the 8 of the first round that a test should see, 3 more for a directory of the service read through the other tools the engine hands out, and 15 for slice 4 (an order authorized for another executor; the record of a call cut short: that it is made at each of the three places, its id, its phase, its size, its source). 25 caught, 1 not, and that one was expected: after the owner changed the executor during a call that was then cut short, the record names the first executor only. It is not drilled (see Follow-ups).
- After each round every changed source file had its original checksum.

Mistakes found while building, all before any commit (each is a lesson on `kb/wiki/lessons/real-executors.md`):

- A named pipe in a project stopped the whole service when the model asked to read it. Only a plain file is opened now, and without waiting (S50).
- The provider's client read extra headers from the service's environment and would have sent them along. It is kept apart from the environment (S45).
- The header the key travels in was written from memory and was wrong for this version of the client. The drill reads the header off the request (S44).
- Tool input that stopped in the middle was read by the client as if nothing were missing, so a call with half a path was acted on. Input is read strictly from the text as it was sent (S46).
- An executor was told one attempt more was left than there was, since slice 1. Found by the contract suite (S51).
- Two expectations in new drills were written before looking: a usage call id, and a stand-in tool that holds the words the drill searched for.

What changed in `docs/` (the user's agreement is the merge):

- `docs/vigivela-implementation-spec.md`: the `config` row names the model API and `--credential`; a choice records the reference of the key; new passages "The model API" (the loop, the four tools, how each is carried out, what is read, the request), "The key of the model API" (the reference, the stores, when it is read, where it may appear), how failures are told apart, usage and limits of a call, "Processes of a call"; that an authorization is for one executor and what an order does while another is chosen; that a call a restart finds cut short is recorded without a count.
- `docs/vigivela-implementation-plan.md`: the paragraph on stage 4 says what the third and fourth slices built and what is still to be verified live.

A new dependency: `@anthropic-ai/sdk` 1.20.0, pinned exactly. The reason, and the check that it runs on Bun and inside the compiled executable, are in S30.

Pending, each with the reason:

- Criterion 34, the live check of the model API. No key is designated and this machine has no store the service can read (Open item 1). Until then nothing falls back to another credential. To run it once a store holds a key, from a small project directory: `vigivela config executor model-api --credential <store>:<name> --billing api_key:<store>:<name> --max-attempts 2 --max-tokens 200000`, then `vigivela submit "<a small request>"`, approve the proposal, and read `vigivela report <order>`. A script like the one for Claude Code is a follow-up.
- A real used-up quota at the agent: cannot be brought about on purpose. The drill uses the stand-in's answer, which is the answer slice 1 mapped from the program's documented output.
- The Mac round of stage 1b: unchanged, see slice 2.
- A call cut short after the owner changed the executor during it: not drilled (see Follow-ups).
- The provider's fallback for a declined request is asked for at the provider's own address only (S37). No drill can reach that address; the unit test pins when the request asks for it.

### Verification of slices 3 and 4

An independent verifier (fresh context, read-only, told not to run the real program or the live script, not to use the network and not to open a login or credential file) ran the three commands itself on the tree as committed (`6fd4e0f`): `bun run build` → exit 0; `bun run typecheck` → exit 0; `bun run test` → 328 pass, 0 fail, 50 files, exit 0, the checkpointer conformance run the same as MemorySaver; no `socat` process and no service left afterwards. `VERDICT: PASS`.

Its first report rested, for most criteria, on the names of the tests and on this file, and it had not read the two fixes of slice 4. It was asked to read them and reported again, `VERDICT: PASS`, with no defect that breaks a criterion or a rule of `AGENTS.md`. What it read and found:

- The two fixes, line by line. `claimStep` has one caller, in `startExecution`, after the new check; recovery never starts an executor; the claim's own refusal still stands behind the check. An order held for its executor can be cancelled or goes on when that executor is chosen again. The record of a cut-short call is written in the transaction that ends the attempt, has an id no real call has, and is not written for a call whose response was recorded; its phase is the one the adapters record.
- The billing and interruption drills, the whole file: every clause of criteria 35 to 39 is asserted.
- The drills of criteria 25 to 28 and 30, and the path of the key from the store to the request: the value reaches the provider's client and nothing else.

Its notes, and what was done with each:

1. Criterion 36: that the order without an agreement is then authorized for the model API was shown only by its closing. Added: the drill reads the authorization of each of the three orders (`test/integration/drill-billing-recovery.test.ts`); the file passes (4 tests).
2. Criterion 25: the source the drills agree to ends in `@<host>`, because the stand-in is not the provider's address; the bare form `api_key:<reference>` is pinned by the unit test "who pays is the key at the reference". Left as it is.
3. Criterion 28: the time limit is drilled at intake and a person's stop during the work, not each at both. Left as it is: both end the request under way through the same code.
4. Criterion 30: a second process beside the first is refused in the engine's own drill (`test/integration/drill-executor-process.test.ts`), not through the model's comparison tool, which runs one comparison after another by construction. Left as it is.
5. A recorded cut-short call can be one more than the requests that were really under way (a request that returned in the moment before the attempt ended). Known: the total is then "unknown" where it could have been a number, never a number that is too low.
6. A key repeated in another form by a gateway would not be masked. Recorded under Follow-ups.
7. It did not run the mutation checks again; those results are this session's own. It did not read every line of `docs/` and `kb/`.

The lesson of this verification is on `kb/wiki/lessons/real-executors.md` ("A verifier's first verdict rested on the author's own description"). KB lint after it: 0 errors, 0 warnings.

### Merge

On 2026-12-13 the user asked for the push and the merge of stage 4, which is also their agreement to the changes in `docs/` listed under each slice. Before the push the repository was checked to be public still, with no open pull request, and the whole outgoing change (14 commits against `develop`, `dfff51f..721e7a0`; 8,887 added lines) was searched for private details on plain git output saved to a file. The 14 commit messages were searched the same way right after the push, which is later than it should have been; they hold none. The search found the made-up path of `test/unit/wall.test.ts` (which shows that it works) and nothing else but made-up fixtures of the tests: the path `/home/u`, addresses at `example.invalid`, `b.example` and `gateway.example`, five key-shaped strings that all read `made-up`, and the fixture billing source of the stand-in agent. The push was a fast-forward of `develop` to `721e7a0`.

Still the user's to decide, and not settled by the merge: Open items 1 to 5. The live check of the model API waits for Open item 1.

### Slice 5 (2026-12-13 and 2026-12-14)

Starting commit: `b29b8d4` (`develop`, the merge of slices 1 to 4). Branch `feature/connect-real-executors`. Not pushed and not merged when this section was written; merged on 2026-12-14 (see "Merge of slice 5").

Commands and what they showed, on the final tree:

- `bun run typecheck` → exit 0.
- `bun run build` → `dist/vigivela` compiled, exit 0.
- `bun run test` → 361 pass, 0 fail, 53 files, exit 0 (the build, the whole suite and the checkpointer conformance run: same results as MemorySaver). No `socat` process and no service of a test was left afterwards.

The three were run before the independent verification and again after the two changes made in answer to it (see "Verification of slice 5"): the same results both times.

On the way there:

- The first whole run on the slice's tree was 341 pass, 4 fail of 345. The four were earlier drills that pin texts which changed on purpose: the stores named in a refusal and in the connection's detail, and the root listing of a project, which now shows `.vigivela/`. They were brought up to date.
- The first run of the new drill file was 5 pass, 7 fail of 12. None was a fault of the product. Each was something the drill assumed and the program does otherwise; each is now pinned as it is: a usage record's source is `model-api:<billing source>`; a reference without a name is exit 1 and one with a path in it exit 2; a link is listed as `(a link)` and an empty directory as such; behind bubblewrap with a listed path around the project, what a process puts into the covered directory is lost with the cover; the output tail kept of a check is cut to a length; without a wall an executor's process has the service's environment (S66).
- Two gaps of the first design were found while the drills were written, before any test failed, and closed test first: S63 (an approved work order could have listed the configuration directory and replaced the key file) and S64 (a linked configuration directory was met by the copy at its real place).

The drill that proves each criterion (`test/integration/drill-key-file.test.ts` unless another file is named):

- 40: `test/unit/credentials.test.ts`, "a reference is <store>:<name>, with a store the service can read and a plain name" (the five stores; `file`, `env` and `command` found on every machine). From the compiled program: `test/integration/drill-model-api.test.ts`, "the owner names where the key is kept and agrees to who pays; a reference that cannot be read cannot be chosen", and `test/integration/drill-claude-code.test.ts`, "an order is worked by the chosen agent from submit to a closed order…", both of which read the stores out of what `vigivela config` says.
- 41: "a key in the project's key file works an order to its end; it is read anew for each call, and its value is in no file but that one". The key is changed in the file between two orders and the next request carries the new one; the sandbox is searched for the value and only the key file holds it.
- 42: "a key file that would give the key away is not used: nothing can be chosen with it, an order waits with the reason, and goes on once the file is put right" (no line, an empty value, a line that is not `NAME=value`, a name twice, mode 644, a link, a missing file; the order waits as `executor_login` and goes on at a retry); "a key file that git tracks is not used, and is used again once it is out of the repository" (with the machine's git); a linked secrets directory, a pipe, a file of another user, a file over the size and one that is not text in `test/unit/secrets.test.ts` ("a key file that is missing, a link or a pipe is refused, and the service does not wait on it", "a key is read from a plain file of the project that only its owner can read").
- 43 (a): the three drills made per wall ("behind the wall (…) neither an executor's process nor a check's command finds a key file: its own project's, a nested project's or another project's", for bubblewrap and the sandbox runtime, and its twin "the same processes without the wall read every key file they are pointed at; the work copy still holds none"), and "a secrets directory reached through a linked configuration directory is not copied for an executor either, and no key is read from it".
- 43 (b): "a model is given nothing of the secrets directory by the service: not a listing, not a file, not a comparison, and no write lands there, at intake or during the work".
- 43 (c): the same per-wall drills (a check's command is shown the project itself and finds the three directories empty; the other project lies inside a path the owner listed), and "behind the wall the coding agent finds an empty directory where the secrets are when it reads the project, none in its copy, and what it writes there is not brought in" with its twin without a wall, in which the same agent reads the key.
- 43 (d): `test/integration/init.test.ts`, "in a git project init adds the secrets directory to .gitignore once; the key file is never a context source" (`--add` of the key file and of a link to it are refused).
- 44: the model drill of 43 (b), whose approved work order lists `.vigivela` and whose writes are still refused as `protected`; the per-wall drills (a file planted in the copy at `.vigivela/secrets/` is left out as `protected`; so are a planted file and a replaced key file in the secrets directory of the project inside, although the approved work order delivers that directory; the key files hold the same bytes); the linked drill (a write to where the linked directory really lies is left out although the work order delivers the directory around it). In the model drill the work order also lists a link that leads to the key file, and the model writes to it: the link is replaced by a file and the key file holds the same bytes (a write never goes through a link in the last place of a path). The rule by name: `test/unit/protected-paths.test.ts`, "nothing in the secrets directory is written, whatever the work order lists".
- 45: `test/integration/init.test.ts`, "init makes the place for the project's keys: a closed directory and a key file without a key; a preview makes nothing, and a second init leaves what is there" (it also pins the keys of the init record, see below) and the git drill named under 43 (d) (the line added once, a project inside a repository, a `.gitignore` that is a link left alone with what to add by hand).
- 46: "a key named by a variable of the service's environment is used from there, and a process the service starts behind a wall is given neither the variable nor its value"; the refusals in `test/unit/credentials.test.ts`, "env:<NAME> is that variable of the service's own environment, and only when a reference names it".
- 47: "a key a program of the owner's prints is used: the service runs "vigivela-key-<name>" for each call and keeps nothing of what it prints" (asked four times, each without an argument and in the service's temporary directory; a failing program whose error text holds the key, a program that prints two words, one that prints nothing); `test/unit/credentials.test.ts`, "command:<name> is what the owner's program vigivela-key-<name> prints, run without arguments in the service's environment".
- 48: the three commands above; the documents under "What changed in `docs/`".
- 49: the live run of 2026-12-14, under "The live check of the model API" below; its record is `tasks/2026-12-12-real-executors/live/model-api-1.json`.

The public record that changed: `InitResult` gained `keyFile` (`path`, `created`, `gitignore`, `detail`), additively. Its shape is pinned in `test/integration/init.test.ts` (the keys of the record and of `keyFile`, and each of the four values of `gitignore` in one of the two drills). No migration: the database is unchanged.

No new dependency.

Mutation checks. 78 changes, one at a time, to the code of this slice (the key file's checks, `init`, the three stores, what is kept from an executor, the two write refusals), each run against the unit tests or the drill file that should notice it, on a separate copy of the tree:

- First round: 71 noticed, 7 not.
- Two of the seven cannot be noticed from the compiled program: the explicit modes of the directory (0700) and of the file (0600) that `init` makes. The service runs with a mask of 077 (`src/service/server.ts`), so without them the two are closed all the same. The same two changes are noticed by the unit tests, which run with another mask. Left as they are: the modes are stated where the file is made and do not rest on the mask.
- One was run against the wrong file: the three stores that need nothing are listed on every machine. `drill-model-api` and `drill-claude-code` read that list; run against them, the change is noticed.
- Four were assertions that were missing, and are added: the key is refused through a linked configuration directory from the CLI too (the drill only proved the copy); the program of `command` is run in the service's temporary directory (the unit test and the drill had looked only at its arguments, and at "not in the project"); a write is refused by where it really lands (the drills wrote where the refusal by name applies as well, so the second refusal could be removed unnoticed; they now deliver the directory of the project inside, and the directory a linked configuration directory leads to, and expect what is put into the secrets there to be left out). Run again, the four changes and the earlier survivor are noticed.
- In the end: 76 noticed, 2 that change nothing in the compiled program. The source of the copy was the same before and after each round (checked by digest).
- Two more, for the two changes made in answer to the verification, each noticed: a mediated write made to go through a link (the model drill fails: the link was not replaced), and a name put back into the message for a name that stands twice (the unit test fails).

The live script. `scripts/live-model-api.ts` (new, not part of `bun run test`) is the live check of criterion 49 in one command. The service reads the key from the key file of the project directory that is named; the script never opens that file. `test/integration/live-script.test.ts` runs the script against the stand-in with a made-up key: without a key in the file it ends with exit 2 and the stand-in got no request, although a made-up key and a token were in the environment; with the key in the file the order closes, every request carries the key of the file, and what the script prints and records holds neither a key nor a path of the machine (but the path of the record, which the one who runs it names).

What changed in `docs/` and the rules (each to be confirmed by the user's merge; the change of the Secrets rule was agreed on 2026-12-13: "同意修改「憑證放在作業系統的憑證庫」"):

- `AGENTS.md`, Code rules, **Secrets**: "A credential stays in the OS credential store" became "A credential stays where its owner keeps it: the project's secrets directory (`.vigivela/secrets/`, which no executor is given), a variable of the service's environment, a program the owner names, or the OS credential store." The rest of the rule is as it was.
- `docs/vigivela-implementation-spec.md`: the paragraph and the table row on `init` (the key file and the `.gitignore` line); the row on `config` (the stores, in place of "Keep API secrets in the OS credential store."); what the model is refused (a secrets directory); "The key of the model API" (read from where its owner keeps it); a new section "Where a key is kept" (the five references, the program of `command` with an example for a password manager, the environment of a process with and without a wall, the rules of the key file, what protects the secrets directory and its limits); the work copy (without a secrets directory); the reason `protected` (or it lies in a secrets directory); Walls (a secrets directory is hidden as the service's own directories are).
- `docs/vigivela-implementation-plan.md`: phase 3, item 2 (the key kept where the owner names it); the third slice's sentence on the live check (see the fifth slice); a new paragraph on the fifth slice.
- Not changed, for the user to decide: `docs/vigivela-PRD.md`, R05, still says "API keys belong in a credential store." A key file and a variable are not what a reader takes that to mean. The PRD is the requirement and the user's agreement named the rule of `AGENTS.md`, so the sentence was left (Open item 6). The plan's table row for stage 1b still names "the credential stores" as what the wall keeps from a process; the paragraph on the fifth slice says that the Mac round has to hide the secrets directories too.

Deviation from what the user asked for, with the reason: the user asked for "a file of Vigivela's own for the API key". It is one, `keys.env`, and it lies in a directory of its own (`.vigivela/secrets/`) which is what is protected (S57).

Pending, each with the reason:

- Criterion 49 was pending when this section was written and when the slice was verified; it was run afterwards, see "The live check of the model API".
- The wall on a Mac: unchanged, see slice 2. It now also has to hide the secrets directories before `file` counts as protected there.
- A key file of another user is refused: tested by making the service believe it runs as someone else (`process.getuid` replaced in the unit test), not with a file that really belongs to another user, which needs a second account.

### Verification of slice 5

An independent verifier (fresh context, read-only, told not to run the live scripts or the real program, not to use the network, and not to open or look for a real key, a login or a credential file) ran the three commands itself on the uncommitted tree: `bun run typecheck` → exit 0; `bun run build` → exit 0; `bun run test` → 361 pass, 0 fail, 53 files, exit 0, the checkpointer conformance run the same as MemorySaver. `VERDICT: PASS`, with no defect that changes the verdict.

Its brief asked, for each criterion, for the `path:line` of the assertion that proves it, and for a line-by-line reading of what keeps a key from an executor. The report gave both, so it was not sent back. What it read and found:

- Criteria 40 to 47, each with the assertions that prove it, clause by clause (the unit tests of the stores and of the key file, the twelve drills of `test/integration/drill-key-file.test.ts`, the `init` drills, and the texts of `vigivela config` in the two executor drills).
- Whole files: `src/project/secrets.ts` and `src/executor/credentials.ts`. In the engine: `secretsDirs`, `kept`, `view` and `writeDecision`; `writeRefusal` and `secretsRefusal`; `keptFrom` and its callers in both walls; `locate` and `listProjectDir`; `createWorkCopy`; `inspectFile`. It looked for a way an executor's process, a model's tool call or a check's command could read a key file, a write could land in a secrets directory, a key's value could reach anything but the key file, or a key could be used that the owner did not name, and found none.
- The two fixes S63 and S64, in the code and in the drills that prove them.
- `InitResult` changed additively and its shape is pinned (`test/integration/init.test.ts`).
- `AGENTS.md`, the spec and the plan: no sentence the code contradicts. The decisions S57 to S66: each true of the code.

Its notes, and what was done with each:

1. The message for a name that stands twice in the key file repeated the name. A key that holds a `=`, pasted by itself, is read as a name and a value, so pasted twice its first part would have been repeated. Fixed test first: the unit test pastes such a value on two lines and expects line numbers only (red, then green); the message is now "`.vigivela/secrets/keys.env` has the same name on lines A and B", and no message about the key file carries anything read from it. The spec's sentence says so.
2. Criterion 44: no assertion made a write to a link that leads to the key file. Added to the model drill: the work order lists the link, the model writes to it, the link is replaced by a file and the key file keeps its bytes. A write does not go through a link in the last place of a path (`landingPath`, and `publish` puts a file in place by renaming); with that changed on purpose the drill fails.
3. Criterion 40: `vigivela config` names the stores while no key is chosen, where the list is needed; once a reference is chosen it says whether that reference can be read. Left as it is.
4. Criterion 43 (c): the drill of the coding agent at intake runs behind the sandbox runtime and without a wall, not behind bubblewrap. Left as it is: bubblewrap gives a process no way out, so a coding agent is not started behind it (slice 2); what bubblewrap covers is proven by the per-wall drills and the unit test of its arguments.
5. The key file of another user is tested by making the service believe it runs as someone else. Already under Pending.
6. A file system that ignores case (a Mac): reads, listings and the copy compare real locations, and whether a name in another case slips past them there has not been tried. Recorded under Follow-ups with the Mac round.
7. The list of secrets directories is read from the database for each view, read and listing: one query per tool call. Left as it is; it keeps a project registered a moment ago covered.
8. `kb/wiki/lint-report-2026-12-11.md` is deleted in this change: the KB lint keeps its three newest reports and removed it when it wrote the one of 2026-12-14.
9. It did not run the mutation checks again; those results are this session's own. It did not confirm by itself that no process was left after the suite; this session checked after each of its own runs.
10. Against its brief it waited once by looking for a process by name while the suite ran. No result rests on it: it read the suite's exit code and log afterwards.

The follow-up check. Notes 1 and 2 changed the tree after the verdict (one message in `src/project/secrets.ts`, assertions in two test files, one sentence of the spec), so the same verifier was asked whether its verdict holds for the tree as it stands. It read the four changes and, whole, the two files its first report had listed as not read (`scripts/live-model-api.ts`, `test/integration/live-script.test.ts`), and ran `bun run typecheck` → exit 0, `bun run build` → exit 0, and the three test files concerned → 22 pass, 0 fail, exit 0. `VERDICT: PASS`, no defect. It did not run the whole suite again; this session did, on that tree: 361 pass, 0 fail, 53 files, exit 0. What it found:

- No message about the key file carries anything read from it: line numbers, the file's path, a mode or a size; the only name in a message is the one of the owner's own reference.
- A mediated write cannot go through a link in the last place of a path: the landing place keeps the last name, and the file is put in place by a rename. The added assertions fail when the link is left or the key file changes.
- The live script never opens the key file, takes no key from a variable of the environment (it removes those variables from the service's environment, and the reference names the file), makes no request before the service accepts the reference, and records nothing that can hold a key.
- Not checked by it: a file brought in from a work copy at a path whose last place is a link to the key file. Not drilled separately; such a file is put in place by the same `publish` as a mediated write. As before, not exercised: a key file that really belongs to another user, the wall on a Mac, a real key store.

The follow-up report first did not arrive. The wait loop of note 10 never ended, since its pattern matched the loop's own command line, and an agent with background work still running hands back one report only. A loop of the same kind, left by a verifier of stage 3, had been running for a day. Both were stopped by process id, and the report was asked for again.

The lessons of this verification are on `kb/wiki/lessons/real-executors.md` ("A message kept a promise for the line and broke it for a part of the line", "The brief forbade a wait by process name, and the checker did it again"). KB lint after them: 0 errors, 0 warnings.

### The live check of the model API (2026-12-14)

The user's word, with the approval to push and merge: "金鑰也按照你的說明放在 ~/vigivela-live-test/.vigivela/secrets/keys.env". The steps the user followed end with "say that it may start, or run the same command again", so this was read as the word to go; that reading is this session's. The user had run the script once before that: the delivered file was already in the scratch project, written four minutes earlier. That run's output was not seen and is not recorded here.

Commands and what they showed:

- `bun run build` → `dist/vigivela` compiled, exit 0.
- `bun scripts/live-model-api.ts --project <the user's scratch project> --out tasks/2026-12-12-real-executors/live/model-api-1.json` → exit 0, 7 of 7 checks `ok`:
  - the order closed as succeeded;
  - `out/changes.diff` is in the project and is the comparison tool's output, byte for byte (82 bytes);
  - the report lists it as an artifact;
  - every call was made by `model-api`;
  - token usage was reported for every request;
  - the usage names the billing source the owner agreed to;
  - the key file is still in the project, and no copy of it is among what was delivered.

What the record holds:

- The reference `file:ANTHROPIC_API_KEY`, read by the service from the key file of the scratch project; who pays: `api_key:file:ANTHROPIC_API_KEY` (the provider's own address). `init` found the key file there (`created: false`, `gitignore: not_git`).
- The wall: bubblewrap, the default. The service called the model outside the wall; the comparison ran behind it, without network.
- 16 variables of the coding-agent session this was started from were kept out of the service's environment.
- The model the service asks by default answered every request (`claude-opus-5-5`, SDK 1.20.0).
- The proposal: one deliverable (`out/changes.diff`), six criteria, each a tool check, approved from the CLI as a person would. All six passed; nothing was left out; one attempt at intake and one at the work.
- Usage: 7 requests (3 at intake, 4 at the work), all measured: 23,878 input and 1,818 output tokens, 25,696 in all, against a limit of 400,000. Every one is recorded from the source that was agreed to. At the provider's list price that is about 0.13 USD (an estimate; the service records tokens, not money).

That the file is this run's: its modification time moved from the earlier run's to a time inside this run, and the report of this run's own state lists it with its digest.

The key. This session did not open the key file. It looked at its mode (0600), owner and size before and after the run (the same size) and at nothing else. The record, the script's output and the outgoing change hold no key (searched). The temporary state directory of the drill was removed by the script; no service process and no bridge process was left.

Not shown by this run, each drilled against the stand-in only: a refused key, a used-up quota or spend limit at the real service; the `env` and `command` stores and the two stores of an operating system with the real service (the path is the same once the value is read); another address than the provider's own; the provider's fallback for a declined request.

The scratch project stays where the user made it, with the key in its key file. It is the user's to keep or remove.

With this run both real paths of the gate of the plan's phase 3 have completed a small authorized order on this machine: the coding agent (slices 1 and 2) and the model API. In `docs/vigivela-implementation-plan.md` the two sentences that said this live check was pending now say when it was run.

### Merge of slice 5

On 2026-12-14 the user asked for the push and the merge ("好，請推送並合併到開發主線"), which is also their agreement to the changes in `docs/` and in the Secrets rule of `AGENTS.md` listed under slice 5. Before the push the repository was checked to be public still, with no open pull request, and the whole outgoing change (6 commits against `develop`, `b29b8d4..bcb376e`; 42 files, 2,820 added lines) and the 6 commit messages were searched for private details on plain git output saved to files. The search found the made-up path of `test/unit/wall.test.ts` (which shows that it works) and nothing else but four key-shaped strings of the tests that all read `made-up`; the messages hold only the session trailer every commit of this work carries. No key and no path of this machine is in the change; the record of the live check was searched for both by itself as well.

The push was a fast-forward of `develop` from `b29b8d4` to `bcb376e` (`git push origin feature/connect-real-executors:develop`), and the local `develop` was brought to the same commit. Source and tests were the same as in the last whole run (361 pass) and in the verifier's follow-up check; the one commit after those holds documents and the record of the live check.

Still the user's to decide, and not settled by the merge: Open items 2 to 6. Still to build in stage 4: the Mac round of the new wall, which needs the user's Mac.
