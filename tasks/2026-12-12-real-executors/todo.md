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

- [ ] A credential reference and where the value is kept on this machine (a decision for the user)
- [ ] The adapter: the service calls the model, the model asks for tool actions through the service's checks
- [ ] Drills against a stand-in for the model service; the live check stays pending without a key

Slice 4, billing and recovery:

- [ ] Quota used up at the Claude Code adapter: the order waits, the API adapter is not called, status names the next action
- [ ] The interruption drill with each adapter

Every slice (slice 1 and slice 2: all four done on 2026-12-13, see Results; the boxes are ticked when the stage is done):

- [ ] `bun run build`, `bun run typecheck`, `bun run test`
- [ ] Independent verification (`dispatch-verifier`, fresh context) → `VERDICT: PASS`
- [ ] KB capture, KB lint
- [ ] Results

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

## Open items

For the user:

1. **Where the model API key is kept** (slice 3). The spec says the OS credential store; this machine is a server without a desktop keyring. Until decided, the model API route is built against a stand-in and its live check stays pending.

2. **The agent's login behind the wall runs out** (S28). Behind the wall the agent can use its login and cannot renew it, so on a machine where nobody uses Claude Code for some hours an order may wait for a person. Three ways: (a) as built: the order waits, using the program once outside renews the login; (b) let the agent renew it behind the wall: the login file writable there and the login host reachable; (c) a long-lived token made once with the program's own command and kept by reference, with the model API key of item 1. Recommended: (a) now, (c) with slice 3. No answer is needed to go on.
3. **Commands for the agent behind the wall** (S27). The agent edits files and runs no commands; the service runs the checks. Letting it run commands needs an inner wall first. Recommended: leave it as built until that inner wall is designed. No answer is needed to go on.

Follow-ups:

- **The agent's environment** (`src/engine/engine.ts`, `spawnFor`). With the wall off the agent is started with the service's whole environment. A service started from inside a coding-agent session passes that session's variables on to the agent. The three probes ran that way and worked; the live drill ran with them removed. Deferred to slice 2, where the environment behind the wall is built from a short list anyway and the billing check must then ask with the same environment the call gets.
- **The Mac round of the new wall** (`src/engine/sandbox-runtime.ts`, `sandboxRuntimeWall`). The engine answers `unavailable` on a Mac. It needs the list of what a process must read there, and the drills run on the user's Mac. Until then the bubblewrap wall stays the default (S18).
- **The runtime's own protected paths inside a work copy** (`src/engine/sandbox-runtime.ts`, `additions`). The runtime keeps some paths of a writable directory read-only (shell start files, Git hooks). When a directory of the service is covered and the work copy is put back over it, the copy is put back whole and loses that protection. It only happens when the owner lists a path that contains the state directory. Deferred: the import decides what enters the project either way.
- **A program that is one file under many names** (`programAt`). A program found on the PATH outside the shown directories is started by its real path, so one that acts by the name it was called with (a multi-call binary) acts as its real name. The bubblewrap wall has the same limit.
- **A state directory under a path named `.claude`** (`src/service/handlers.ts`, `configView`). The agent refuses to write there, so every work copy would be unwritable. Nothing warns of it. Deferred: no default state directory lies there.
- **Criteria only a person can judge** (`src/executor/claude-code.ts`, the intake prompt and `toCheck`). The live order asked for "the first line is exactly …"; no tool check says that, so the agent left it to a person and the order waited. More tool checks (a line, a pattern) would let more orders close by themselves. Deferred to stage 5, with acceptance.
- **The contract suite shared by the adapters** (`test/`). See S14: written with the second adapter.
- **`vigivela config` with more than one executor.** The view lists what the service can find; today that is Claude Code only. The model API joins in slice 3.
- **A call has no token limit of its own** (`src/executor/claude-code.ts`). A call is bounded by its time limit, and the order's token budget is checked between calls, so one call can pass the budget before the service sees it. The program has a limit in money (`--max-budget-usd`), not in tokens. Deferred: needs a decision on what a limit in money means on a subscription.
- **Taking the executor away does not stop a call under way.** The call finishes and its result is recorded; nothing new starts. `vigivela cancel` stops a call.

## Results

### Slice 1 (2026-12-13)

Starting commit: `63e4be9` (`develop`). Branch `feature/connect-real-executors`. Not pushed.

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

Starting commit: `bd5241c` (the last commit of slice 1 on this branch). Branch `feature/connect-real-executors`. Not pushed.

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
