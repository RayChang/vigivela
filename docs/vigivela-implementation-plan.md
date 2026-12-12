# Vigivela implementation plan

**Start with phase 1.** Build the core in the Vigivela repository and follow its worktree instructions. Read the [implementation specification](vigivela-implementation-spec.md) for command behavior and data ownership. The [PRD](vigivela-PRD.md) defines M1 release scenarios A–E. This plan breaks M1 into five increments. The stages of autonomous delivery are set out after phase 5; three of them come before phase 3. The present deliverables are documents. Each gate below is a test for the future implementation.

## 1. Project registration, orders and the CLI

**Entry.** Start in the Vigivela repository on a development branch. Use a temporary ordinary directory as the test project. This phase requires only local storage and a local service.

**First task for Claude Code.** Bootstrap the TypeScript CLI, service and SQLite schema. Implement `vigivela init` first. Test that two calls in the same directory, including after a service restart, return one project ID. Next add `submit`, `list` and `status`, persist a received order, and look it up from a fresh CLI process. The command names, returned IDs and project lookup rules are in the [CLI contract](vigivela-implementation-spec.md#project-setup-and-cli).

**Deliverables.** Provide the `vigivela` executable, a foreground service entry point and a Linux user service definition. Implement project and order storage, local client discovery and the initial database migration. Discover project context for confirmation without executing it. In phase 1 a submitted request may remain `received`. Return that state honestly. Define package scripts for build, typecheck and automated tests so the first code handoff has repeatable checks.

**Gate.** Run `bun run build`, `bun run typecheck` and `bun run test` in the implementation repository. Include an integration test that launches the foreground service with temporary storage and drives the real CLI from separate client processes. Its sequence should also be repeatable from a shell in an empty project directory:

~~~sh
vigivela init --accept-discovered --json
vigivela init --accept-discovered --json
vigivela submit "Check the project notes for broken links" --json
# In a fresh shell in the same project, use the orderId returned above.
vigivela list --json
vigivela status "<orderId>" --json
~~~

Assert one registered project, one order, the original wording, the same project and order IDs after restart, and a visible pending state. Resolve a command issued from a subdirectory to that same project. Initialize a second directory and verify that querying the first project's order reveals no data. Run this gate without a model key, coding agent, browser, Git repository or Hodmi checkout.

## 2. Background engine and all four core functions

**Entry.** Phase 1 passes. Drive the same service and CLI with a deterministic test executor. Its scripted responses must be able to ask a question, produce a valid artifact, produce an invalid one and fail at a chosen step. Replace only the external executor. Exercise the real storage, authorization, workflow and acceptance checks.

**Deliverables.** Implement LangGraph.js orchestration and the [order lifecycle](vigivela-implementation-spec.md#one-order-through-the-engine). Add version-checked commands for replies, approval, review, retry and closure. Persist claims, external operation intents, evidence for each criterion, first and final reviews, usage and the closure report. Include a tool or reviewer that checks the actual output independently of the executor's assertions.

**Gate.** Automate these drills as service and CLI integration tests. Keep them in `bun run test`.

| Drill | Required observation |
|---|---|
| Clarify and authorize | Known project rules answer an intake question. A genuinely ambiguous request pauses with a specific question. Restart the service, reply to the same order, then approve the completed revision. Execution starts only when its grant is valid. |
| Concurrent decisions | Race two replies against the same displayed state and two executors against the same step. One reply and one claim advance work. Replaying a client request ID returns the original result. |
| First delivery and rework | Supply three criteria. Deliver an artifact that meets two, then a corrected artifact that meets all three. The report shows 2/3 first, 3/3 final and evidence tied to each tested version. Later independent evidence can identify both a missed defect and a wrongly rejected result. |
| Count interventions and usage | Count a corrective intervention and its rework separately from a routine approval or clarification. Recorded call totals of 400, 250 and 100 yield 750. A duplicate callback adds zero. Omit one count and verify the total is unknown. |
| Recover an external effect | Interrupt after artifact publication and before success is saved. Restart and verify one valid artifact and one formal report. An ambiguous external result blocks for review. |
| Stop safely | Exhaust a configured budget or retry limit. Observe a reason and next action. Revoke authorization or cancel during a run and check that an obsolete worker cannot publish further changes or close the order. Failed and cancelled orders retain their evidence and closure reports. |
| Observe impact when requested | Store the requested metric, starting point and observation window. A missing baseline is visible. Confirm that project follow-up can remain open after delivery. |

These tests should work with a small verifiable local artifact. The PRD's membership-file fixture can exercise restart and isolation. The core derives its checks from the work order and supports other project types.

## 3. Real executors, Claude Code first and the model API second

**Entry.** The phase 2 tests pass against the adapter boundary. Share the suite for adapter input, result validation, usage normalization, cancellation, unavailable executors and duplicate delivery. Keep paid or authenticated live drills distinct from the deterministic test suite.

1. **Non-interactive Claude Code.** Add machine connection discovery and project executor selection to `vigivela config`. Check the installed binary and supported login in the service environment. Run PRD scenario B with no open Claude Code conversation and no Vigivela model API key. The CLI submits, the service launches the agent and collects the result, and a fresh CLI retrieves the checked artifact and report by order ID. Record the host version, verified billing source, whether token usage was available, and the tool permissions used.
2. **Model API.** Configure the first provider and model through the CLI, with the key kept in the OS credential store. Run scenario A in a non-Git directory through the model and a real comparison tool. Check the artifact independently and read its report from the CLI. The test environment must not depend on a running coding agent.
3. **Billing and recovery.** Re-run scenario D with host quota exhaustion simulated at the adapter boundary and the API adapter instrumented to count calls. Verify that the order waits, API calls and new API spend stay at zero, and status names the next action. Re-run the interruption drill. Record any live capability that still needs verification.

**Gate.** Both real paths complete a small authorized order. Pass the shared contract suite and the billing drill. A denied or unavailable live credential leaves that individual live check pending. Silent fallback would invalidate the result. Configure the pilot's actual executor, permitted actions, budget and retry limits before admitting live work.

## 4. Claude Code plugin

**Entry.** Either real executor can already complete a CLI-submitted order. The plugin serves as another client of the service.

**Deliverables.** Expose setup, submission, status, replies, review decisions, cancellation and reports inside Claude Code. Reuse the CLI's service client or its JSON interface. Keep the plugin thin so authorization, storage and workflow rules have a single implementation. Verify actual installation scope and document which user-level and project-level configurations worked.

**Gate.** Run scenario C. Initialize the same directory from the CLI and the plugin. Submit through the plugin, close the conversation, answer a pending question from the CLI and retrieve the same report from both interfaces. Confirm one project, one order and the same tested artifact. Reject a stale reply with the current state. Run scenario E against a second project, including identically named artifacts, a known-bad result, a valid result and an executor that omits token usage.

## 5. Hodmi pilot and M1 handoff

**Entry.** The reusable core, both executors and the Claude Code plugin pass their gates. Run the first product pilot in an isolated Hodmi worktree based on `639025b`. Follow Hodmi's own worktree, project and review instructions. Use its historic fix `4d2897d` as a reviewer reference after the trial. Give the executor the user request, approved project context and authorized workspace.

**Pilot request.** “On iPhone, opening the vehicle switcher by touch brings up the keyboard and covers the choices. Keep the switcher usable and preserve search and keyboard navigation.” Limit this order to the vehicle switcher. Have the user submit through Claude Code using their usual language.

| Criterion | Evidence |
|---|---|
| Touch opens the switcher with the choices visible and the software keyboard closed. | Exercise the relevant touch and focus behavior in the web tests. Record the device, browser and tested build for the iPhone observation. |
| Tapping the search field lets the user type and find a vehicle. | Verify the search interaction and confirm on iPhone that the switcher remains usable once the software keyboard opens. |
| Existing keyboard navigation still works. | Check focus and selection when the switcher is opened and used from a keyboard. Keep pointer and keyboard tests separate from device observations. |

Use the historical web package's unit suite (`bun test ./test/unit` from `apps/web`), including the relevant vehicle-switcher tests. Record what ran and which artifact was tested. If an iPhone is unavailable, record the device criterion as pending and identify the person who can verify it. A unit test alone cannot establish whether the iOS software keyboard obscured the choices.

**Gate.** Deliver the work order and report through the same CLI/plugin used in phase 4. The reviewer must be able to trace first and final criterion results, corrections, retries, token usage or missing data, and any unresolved device evidence. Save the pilot as one observation for later comparison. M1 release evidence includes the completed PRD A–E drills plus the pilot's actual results. Jira, scheduled scans, other hosts, cross-order improvement automation and a web interface belong to later work.

## Autonomous delivery stages

The user accepted the autonomous delivery design on 2026-12-12 (`tasks/2026-12-12-autonomous-delivery-design/design.md`; the rules are summarized in the [specification](vigivela-implementation-spec.md#autonomous-delivery)). A person sets the goal and the rules before work and samples the results after it; during the work a person is the last resort. It is built in six stages. Stages 1 to 3 need no real executor and come before phase 3. Each stage is a thin vertical slice that ends in drills in `bun run test`, driven with the scripted executor: no model and no network.

| Stage | When | Builds | Gate: the drill that proves it |
|---|---|---|---|
| 1 Walls and import | Before phase 3 | Work copy, containment, import with strict scope, control token, checks behind walls | A scripted worker writes `a/x` (listed) and `b/y` (not listed): only `a/x` is in the project; the attempt records `b/y` as left out. A link in the work copy that points at a file outside it is left out, and that file's content is nowhere in the project. A deletion outside the deliverables is not applied. A path under a standing check accepted after the approval is left out. A worker process that runs `vigivela approve` gets nothing and records nothing. A process the worker leaves behind is gone when the call returns. A check command cannot write into the project. |
| 1b The wall's engine | Beside stages 2 and 3, before phase 3 | Anthropic's sandbox runtime behind the wall interface, at a pinned version, with the state directory, the runtime directory and the credential stores on its deny list | Every wall drill of stage 1 passes with the sandbox runtime as the engine, started from the compiled program, on Linux and on a Mac. Until then the bubblewrap wall stays. |
| 2 Ladder without a model | Before phase 3 | Block records, rung 1 and its caps, `no_progress`, review-round cap, timed resume, `stopConditions`, the brief, the report's autonomy part | Strict scope, no person: the first attempt writes out of scope and fails a criterion; the second reaches the goal inside the scope; the order closes with no person and the report shows one block ended at rung 1. Three refusals in a row end a call. A retryable failure resumes by itself and stops at its caps. A person's `retry` after the caps grants one round and no more. A `needsDecision` with an unknown category waits for a person. |
| 3 Policy and rules | Before phase 3 | Policy file and acceptance, gate modes, admission and autonomous change by rules alone, `standing_policy`, ceilings, `shadow` records | An order an admission rule covers starts without approval; one outside it waits. A policy with an `auto` gate and no ceilings is refused. A widening inside `change.widenWithin` becomes a new revision with its standing checks and its own authorization, and the earlier revision is unchanged. A proposal that rewords one existing criterion, or drops a stop condition, waits for a person. One that lists a protected file waits for a person. An order that would pass a ceiling waits. In `shadow` the person decides and the system's decision is counted. With no accepted policy every drill of phase 2 passes unchanged. |
| 4 Real executors | Phase 3 | Claude Code and the model API behind the walls | The gate of phase 3, plus: the live agent's out-of-scope edit is left out. |
| 5 Judging roles | After phase 3 | Evaluator (negotiate, judge), arbiter, resolver; holdout checks; canaries; sampled audit | Contract tests: the arbiter request has no field for text an executor wrote. A scripted resolver's approach lets the next attempt pass. An evaluator `pass` without a recorded run is stored as `pending`. A known-bad case that is accepted switches `accept` to `person`. A hidden check's files are absent from the work copy. |
| 6 Learning | After stage 5 | Improvement candidates, replay, `improve`, dial proposals, metrics | An escalation produces a proposed rule; after acceptance the same situation is decided without a person. |
| 7 Next work | After stage 6 | Follow-on orders found from the report of a closed order and admitted by the owner's rules. Not designed yet. | To be set when the stage is designed. |

Before stage 1, a spike chooses the mechanism of the walls and records what it costs. It was run on 2026-12-12 and chose bubblewrap (`tasks/2026-12-12-isolated-work-and-import/spike/results.md`); the wall it leads to has no network, so the path to named hosts that a real executor needs belongs to stage 4. After a real agent was tried behind three kinds of wall on Linux and on a Mac (`tasks/2026-12-12-real-agent-wall-spike/spike/results.md`), the user decided on 2026-12-12 that the engine of the wall becomes Anthropic's sandbox runtime on every platform (stage 1b), that the model key never enters the wall (for the model API route the service calls the model and the commands inside have no network), and that a gate is `auto` only where a wall is in force. With no accepted policy every drill of phase 2 passes unchanged at every stage. The roles of stage 5 go live in `shadow` first.

On 2026-12-12 the user decided three further points (`tasks/2026-12-12-autonomous-delivery-design/design.md`, U11 to U13). A project that has no rules of its own uses the basic, general set that ships with Vigivela; what that set holds and how it comes into force are part of stage 3. Finding follow-on work by itself is stage 7 above. And whether a judge that is a model can stand in for a person at acceptance is tested early, on the known-bad cases this project already has, and not left to stage 5.

Stage 2 was built on 2026-12-12 (`tasks/2026-12-12-ladder-without-model/todo.md`). Its records (blocks, the brief, the report's autonomy part) and the handling of stop conditions hold everywhere. Its caps and the retry by the service hold only where rules are in force, and the source of rules for a real project is the policy of stage 3; until then the drills supply rules through a test-only file. Left for later stages: reviewing again by rule when a criterion could not be checked, waiting for the end of a quota window, and the records of `shadow` mode (stage 3).

Stage 3 was built on 2026-12-12 (`tasks/2026-12-12-policy-and-rules/todo.md`). The rules in force are now the policy the project's owner accepted (`vigivela policy accept`), and the test-only source of rules is gone. For U11, a project without a policy file can accept the basic policy that ships with Vigivela with one command; it never comes into force by itself. Only that half of U11 is built: general checks that run on any project are left for stage 5, with acceptance. Finding the rules a project already has at `init`, and a draft written from them, were to be designed with this stage and were not: the draft needs a model. Also left: raising a budget by rule, a command that withdraws a policy, and stopping running work at the daily ceiling.

Stage 4 is built in slices (`tasks/2026-12-12-real-executors/todo.md`). The first was built on 2026-12-13: Claude Code as the executor of a project. `vigivela config` shows what is installed on the machine and who pays for it, and the project's owner chooses it by agreeing to that billing source. The service starts the program once per call, non-interactively, with its own customizations off and no tool that runs a command; the limits of a proposal are the owner's, and a call on another billing source is not started. On 2026-12-13 the real program (version 2.1.346, a subscription login, no model key in the environment, `Read`, `Glob` and `Grep` at intake and those with `Edit` and `Write` for the work) completed a small order from `submit` to a closed order, in two runs: two calls and about 47,000 tokens each time, usage reported for every call, and the file it wrote outside the deliverables left out. Each time it left one criterion to a person, because no tool check can say that a file's first line is a given text.

That run was made with the wall turned off. The bubblewrap wall gives no network, so behind it the agent is not started and the order waits with the reason. Stage 1b was not built before phase 3, as the table has it; its Linux half is the second slice, built on 2026-12-13: Anthropic's sandbox runtime behind the wall interface, at a pinned version, chosen with `VIGIVELA_WALL=srt`. Every wall drill of stage 1 passes with it from the compiled program on Linux, and it lets a process reach the hosts its adapter names and no others. Behind it the real program (the same version and login, `Read`, `Glob` and `Grep` at intake and those with `Edit` and `Write` for the work) completed the same small order on 2026-12-13: two calls and about 38,000 tokens, the file outside the deliverables left out, one criterion left to a person again. It found its model's host, its own program and the file of its login, read-only, and nothing else of the home directory; the wall refused the one other host the program tried by itself. The bubblewrap wall stays the default: the Mac half of stage 1b is not built or run, and the sandbox runtime wall reports `unavailable` there. Left open by this slice: the agent cannot renew a login that ran out behind the wall, so an order may wait for a person; and the agent runs no commands behind the wall either, because a command would find the agent's login and its model's host. Left after it: the model API, scenario D's billing drill and the interruption drill with each adapter, and the contract suite shared by the adapters. Not observed live: a used-up quota, which cannot be brought about on purpose, and a run started from a plain login shell (the run was started from a shell of a coding-agent session, with that session's variables removed).

## Handoff after each phase

Record the starting version, commands run, results, artifacts, and any failed or pending checks. Run the implementation repository's build, typecheck and test scripts. Advance when the phase gate passes. A failure report should identify the smallest failing drill and the last verified state so another Claude Code session can resume. Begin the first implementation session with the phase 1 `init` test.
