# Vigivela implementation plan

**Start with phase 1.** Build the core in the Vigivela repository and follow its worktree instructions. Read the [implementation specification](vigivela-implementation-spec.md) for command behavior and data ownership. The [PRD](vigivela-PRD.md) defines M1 release scenarios A–E. This plan breaks M1 into five increments. The present deliverables are documents. Each gate below is a test for the future implementation.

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

## Handoff after each phase

Record the starting version, commands run, results, artifacts, and any failed or pending checks. Run the implementation repository's build, typecheck and test scripts. Advance when the phase gate passes. A failure report should identify the smallest failing drill and the last verified state so another Claude Code session can resume. Begin the first implementation session with the phase 1 `init` test.
