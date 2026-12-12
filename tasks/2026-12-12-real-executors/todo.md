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

- [ ] Anthropic's sandbox runtime behind the wall interface, started from the compiled program
- [ ] Every wall drill of stage 1 passes with it on Linux
- [ ] The live drill again, behind the wall

Slice 3, the model API:

- [ ] A credential reference and where the value is kept on this machine (a decision for the user)
- [ ] The adapter: the service calls the model, the model asks for tool actions through the service's checks
- [ ] Drills against a stand-in for the model service; the live check stays pending without a key

Slice 4, billing and recovery:

- [ ] Quota used up at the Claude Code adapter: the order waits, the API adapter is not called, status names the next action
- [ ] The interruption drill with each adapter

Every slice (slice 1: all four done on 2026-12-13, see Results; the boxes are ticked when the stage is done):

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

## Working notes

### What was found before building

Three small live calls of `claude -p` (2026-12-12, version 2.1.346, the machine's login) and two calls of `claude auth status`:

- `--safe-mode --tools "Read,Edit,Write,Glob,Grep" --permission-mode acceptEdits --permission-prompts none --output-format json --json-schema <schema> --no-session-persistence`, prompt on standard input, works with the login of a subscription. The answer is one JSON object: `subtype`, `is_error`, `structured_output`, `usage` (`input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens`), `permission_denials`, `api_error_status`, `terminal_reason`. No conversation record is left on disk.
- The agent's own rules refuse a write outside its working directory (`permission_denials` names it), and refuse a write under a directory named `.claude` as sensitive. The second matters for where a work copy lies: not under such a directory.
- `claude auth status` reports `authMethod` (`claude.ai`), `apiProvider`, `subscriptionType`. With `ANTHROPIC_API_KEY` in the environment (a made-up value, no model call) it reports `authMethod: api_key` and `apiKeySource`: a variable in the service's environment changes who pays, and the status shows it.

What `--safe-mode` turns off, in the program's own words: "all customizations (CLAUDE.md, skills, installed plugins, hooks, MCP servers, custom commands and agents, output styles, workflows, custom themes, keybindings, and more)".

Assumptions, each with the check that would falsify it:

- A used-up subscription limit reaches the adapter as a result with `api_error_status` 429. Not observed: the limit cannot be used up on purpose. Falsified by the first real limit: the order would then be `blocked` (`executor_error`) instead of `waiting_for_executor` (`executor_quota`), and the message would carry the program's text.
- The billing source `claude auth status` reports is the one a `-p --safe-mode` call bills. Falsified by a setup where safe mode drops what the status counted (an `apiKeyHelper` from settings).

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
- **S7 Dispatch: main session.** One dependency chain through the adapter boundary and `src/engine/engine.ts`; the wall engine and the credential design need judgment (`dispatch.md`).

## Open items

For the user:

1. **Where the model API key is kept** (slice 3). The spec says the OS credential store; this machine is a server without a desktop keyring. Until decided, the model API route is built against a stand-in and its live check stays pending.

Follow-ups:

- **The agent's environment** (`src/engine/engine.ts`, `spawnFor`). With the wall off the agent is started with the service's whole environment. A service started from inside a coding-agent session passes that session's variables on to the agent. The three probes ran that way and worked; the live drill ran with them removed. Deferred to slice 2, where the environment behind the wall is built from a short list anyway and the billing check must then ask with the same environment the call gets.
- **The agent's login behind a wall** (slice 2). Behind a wall the process has an empty home directory, so the login the program keeps under the user's home does not reach it. Slice 2 decides how it is shown to the agent's process and to nothing else.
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
- The live drill behind a wall: needs slice 2.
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
