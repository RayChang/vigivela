# Vigivela implementation specification

This is the M1 engineering handoff for Claude Code. Follow one order from intake to closure. The [product definition](vigivela-product-definition.md) supplies the four core functions, the [PRD](vigivela-PRD.md) supplies the release requirements, and the [implementation plan](vigivela-implementation-plan.md) gives the build order. The commands and contracts below describe the intended implementation.

## Runtime and ownership

Use TypeScript on Bun 1.3 or newer, with Bun as package manager and test runner, and ship the CLI and service as one executable built with `bun build --compile`. The first deployment is one Linux machine and one OS user. Use SQLite through `bun:sqlite` for this implementation of the product's recommended local database. Use LangGraph.js for the workflow starting in phase 2. Its prebuilt SQLite checkpointer depends on `better-sqlite3`, which Bun does not support, so keep checkpoints in the service database with a checkpointer written on `bun:sqlite`. Start with a controllable test executor, then integrate Claude Code in non-interactive mode. Use the Anthropic model API as the first API adapter so both real routes can be exercised independently. The model ID and credentials are installation settings.

| Component | Owns |
|---|---|
| CLI and Claude Code plugin | Collect user input, present pending decisions and results, call the same service. A plugin invocation can end as soon as the service returns the order ID. |
| Local service | Project resolution, contract validation, authorization, scheduling, step claims, tools, acceptance decisions and database writes. Run a single service per user. On Linux use a user-level systemd service with restart on failure. Provide a foreground server entry point for development and tests. |
| LangGraph.js workflow | Coordinate clarification, execution, evidence checks, pauses and resumption for an order revision. Store durable checkpoints keyed by order and revision. Reload official state and check the active claim before each effect or transition. A graph node may run again on resume. [LangGraph interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts) |
| Executor adapter | Interpret a request or carry out the assigned step within granted capabilities. Return structured proposals, observations, artifacts, and usage. Only the service can approve a transition or close an order. |
| Project database and artifacts | Keep project registration, order revisions, attempts, state, evidence references, usage, and reports in the service database. Keep artifact bytes in the authorized workspace or project-scoped artifact storage. Save the tested version or content digest. |

The CLI connects over a Unix socket accessible to the current OS user. On first use, start or reconnect to the same service. In tests, launch the foreground service with temporary state and socket directories. Store durable data under the user's XDG state directory and the socket under the user's runtime directory. A second client must discover the existing service. The CLI and plugin both go through the service's project and revision checks.

## Project setup and CLI

`vigivela init` registers the canonical project root. Repeating setup from either interface returns the same project ID. Commands in a subdirectory resolve to the nearest registered enclosing root. Let the user review, add or remove discovered skill and knowledge sources before saving them. Start discovery with project instructions, project-local skills and a KB index when present. Honor project rules about which sources may be used. Store project-relative references and the versions used for an order. A plain directory with no Git metadata, skills or KB is valid.

A skill describes a way to do work. Project knowledge supplies rules and context. The approved order defines what is due. When sources conflict in a way that changes the result, intake records a question. Initialization grants no permission to execute project content.

| CLI command | Observable result |
|---|---|
| `vigivela init` | Confirm root and context sources, then return the project ID. For scripts, `--preview --json` lists discoveries and `--accept-discovered --json` confirms the displayed defaults. An empty directory can be registered with no sources. |
| `vigivela config` | Show or configure available machine connections and the current project's executor, permissions and budget. Keep API secrets in the OS credential store. Display the credential reference and billing source. |
| `vigivela submit "<request>"` | Save the original request and return an order ID immediately, including while inference is unavailable. |
| `vigivela list` / `vigivela status <id>` | Show the current project's orders or a single order with revision, state version, waiting reason, outstanding question and next action. |
| `vigivela reply <id> "<answer>"` / `vigivela approve <id>` | Answer the pending question or authorize the displayed revision. Approval for a human acceptance criterion records the judgment on its tested artifact. When a file the review read has changed since, or is gone, the approval is refused with `artifacts_changed` and records nothing: the person restores the reviewed version or returns the work. The service exposes which decision is pending. |
| `vigivela return <id> "<reason>"` / `vigivela cancel <id> "<reason>"` | Request correction on an open review or stop an open order. Preserve earlier decisions, artifacts and usage. |
| `vigivela retry <id>` / `vigivela fail <id> "<reason>"` | Resume blocked work once the cause has been resolved, or close it with a failure report. Both decisions require the current revision and appropriate authorization. |
| `vigivela report <id>` | Retrieve the closure outcome and criterion-level evidence. For open work, show the current state and what remains before closure. |

All commands support `--json`. Successful submissions include `projectId`, `orderId`, `revision`, `stateVersion` and `state`. For an order decision, send the state version the person actually reviewed. Expose `--at <stateVersion>` for scripts and the plugin. Interactive commands can display and confirm the current decision. Reject stale input with a nonzero exit and the latest state. A client-generated request ID (`--request-id <id>` for scripts) makes retries of the same submission or decision safe. Reusing the same text in an intentional new submission creates a new order.

Revoking an authorization (`order.revoke`) and recording a later observation on a closed order (`order.observe`) are service requests with no CLI command in M1. They use the same state-version, request-ID and authorization checks as the commands above.

## Versioned records

Use UTF-8 JSON at client and adapter boundaries. Public records carry `schemaVersion: 1`. IDs are opaque strings, revisions and state versions are integers starting at one, timestamps are UTC ISO 8601, and token counts are nonnegative integers or `null` for unknown. Keep database migration versions separate from public schema versions. Refuse an unsupported version with a clear error before altering any data. Preserve existing IDs, authorizations, evidence and reports when introducing a migration.

| Record | Fields and meaning |
|---|---|
| Project | `projectId`, `root`, confirmed `contextSources`, `skills`, executor preference, allowed capabilities and budget. Scope all reads, claims, evidence lookups and exports to this project. |
| `WorkOrder` | `schemaVersion`, `projectId`, `orderId`, `revision`, `source`, `originalRequest`, `goal`, `scope`, `constraints`, `deliverables`, `criteria`, `requiredCapabilities`, `authorization`, `budget`, `stopConditions`, `openQuestions`, `baseline`, optional `impactStudy`. Each criterion has a stable ID, expected observable result and check method (tool or human). `baseline` is what the tool criteria say about the project before any work under the revision: one result per tool criterion, the criteria that already pass, and the deliverables no tool criterion reads. It is taken when the revision is proposed, shown with the approval decision, and taken again and kept when the revision is approved. A criterion that already passes does not block approval; the person is told. A draft may lack these details. Dispatch requires a goal, deliverables, checkable criteria, available capabilities and approval covering the revision, executor and limits. |
| Execution record | `orderId`, `revision`, `stateVersion`, `state`, pending decision or waiting cause, `runId`, step, current claim, attempts and intervention history. Each attempt records its executor, model or host version, context and tool versions, timestamps, outcome, artifact references, usage and external operation keys. An attempt that starts a local process also records its process ID, process group, start time and executable, without arguments, and when it ended. Clients see the pending decision and, while a proposed change waits, `proposedWorkOrder`. |
| `DeliveryReport` | `schemaVersion`, `orderId`, `projectId`, `revision`, `outcome` (succeeded, failed, cancelled), `reason`, `executor`, `artifacts`, `baseline`, `firstDelivery`, `finalReview`, `earlierRevisions`, `interventions`, `usage`, `timing` and `closedAt`. `baseline`, `firstDelivery` and `finalReview` belong to the final revision. `earlierRevisions` lists each earlier revision that was approved or superseded, with its approval time and its reviews. A review stores criterion ID, result (pass, fail, pending or unverified), tested version, evidence reference and reviewer where applicable. Include exceptions and unresolved criteria on failure or cancellation. |

A new order initially needs only its identifiers, source, request and initial state. Store each approved revision immutably. Changing scope, executor billing source or acceptance criteria opens a new decision and invalidates affected claims. When the executor proposes a different agreement during execution, the service releases the claim, saves the proposal as the next draft revision and waits for a person with an `approve_change` decision. Approving it authorizes the new revision and marks the earlier one superseded. Returning it keeps the current revision and passes the reason to the executor; it counts as a clarification. Attempt and token limits count across all revisions of the order. Record the actor or policy, time, granted capabilities, limits and revision for each authorization. The initial pilot uses explicit per-order approval. A project can later pre-authorize bounded work through the same authorization record. Reads of an order in another project return no order details.

**Example of a successful submission response.** Both clients receive the same JSON shape. Here the service has saved the request and intake has yet to start.

```json
{
  "projectId": "project_7",
  "orderId": "order_42",
  "revision": 1,
  "stateVersion": 1,
  "state": "received"
}
```

Use `revision` to identify the agreement and `stateVersion` to identify the last recorded state of the order. For example, two clients read revision 1 at state version 6. The first answers a pending question and advances the state to version 7. A different answer submitted with `--at 6` must fail and return the current state so the user can reconsider. Changes to the agreement also advance its revision. Transport retries of the first answer use its original request ID and retrieve the recorded response.

## One order through the engine

| State | Action that advances the order |
|---|---|
| `received` → `draft` | Intake loads the original request, selected project context and rules. The executor proposes the contract. If inference is unavailable, preserve the request and wait for the configured executor. |
| `draft` → `waiting_for_person` or `queued` | Ask only questions that change scope, permissions or the result. Save the question, evidence, expected decision and return step. When the revision is complete and authorized, queue it. |
| `queued` → `running` | In one transaction check the current grant, project, budget, capabilities and state version, and claim one step. Wake the executor with that claim. |
| `running` → `review` | Save the candidate artifacts and versions. A material change pauses for a new decision. Missing login or quota produces `waiting_for_executor`. A temporary service failure can enter `waiting_for_retry`. Each wait records its reason and resume step. |
| `review` → `queued`, `waiting_for_person` or `closed` | Evaluate each criterion on the submitted version. Return correctable work with a reason; it goes back to the queue, so the next attempt passes the same claim check as the first. Request a human judgment where required. Close successfully only when all required criteria pass on the final artifacts and the relevant revision remains authorized. |
| Any open state → `blocked` or `closed` | On exhausted limits or an ambiguous external outcome, block with the evidence and next decision. An authorized reviewer can resume after resolving the cause or close as failed. Cancellation closes as cancelled and revokes outstanding claims. |

Use one command handler for each transition, shared by every caller. In one transaction compare `stateVersion`, validate the actor and active claim, write the change and advance the version. Duplicate requests return the recorded response. An obsolete claim or reply cannot advance a newer revision. Write the closure report in the same transaction as closure and enforce one closure report per order. Record later observations separately and link them to the original report.

### Execution and recovery

Give each adapter the project root and authorized workspace, contract revision, step purpose, claim, permitted tools, remaining limits, context references and expected result shape. It returns one of `result`, `needsDecision`, `unavailable` or `error` with evidence and usage as available. Validate the shape before consuming it. Tool results and independently checked artifacts establish facts. Executor text alone cannot satisfy a tool-checkable criterion.

The Claude Code adapter starts the local executable with an argument vector in non-interactive print mode and requests structured JSON. Verify login, execution permissions and billing source under the service account environment. An installed binary alone establishes only availability of the executable. Use its supported login channel, constrain accessible tools and workspace to the grant, and terminate the child on cancellation. Run work with external writes confined to the authorized workspace or mediated tools. Expose only capabilities the adapter can enforce. The API adapter uses the configured model and credential reference, and requests tool actions through the same service checks. On quota exhaustion or a missing capability, retain the order and show the next action. A change of billing source requires authorization. [Claude Code programmatic execution](https://code.claude.com/docs/en/headless)

Before a write, record intent with an operation key stable across retries of that logical action. Save the resulting artifact version and verification evidence after the write. On restart, reconcile unfinished actions before replacing their claims. If a surviving executor can still write, stop or fence it before reassignment. In M1 the service starts each local executor process as the leader of its own process group. A call returns only after that group has ended. Before a restarted service accepts requests, it stops every recorded group still running, and signals a process only when its start time matches the record. For changes made inside an agent workspace, inspect the recorded workspace and candidate artifacts before rerunning the agent. Verify a known result and reuse it. Retry only when the action is known to be absent or repeatable. An ambiguous result waits for a person. Cancellation stops new writes, records already-completed effects and preserves unresolved ones.

**Recovery example.** A tool publishes `result.txt`, then the service stops before recording success. On restart the order still points to the original operation intent. Verify the existing file against the intended version or expected digest. If it matches, continue to review using that artifact. If it conflicts and the outcome cannot be established, block for a decision. The drill must yield one accepted artifact and one report.

### Acceptance and observation

Freeze the agreed criteria for the revision and save the first submitted candidate's review before any rework. Rerun affected checks after correction and bind the final evidence to the delivered version. A change to the agreement starts a new revision and keeps the earlier review history. Missing human or device evidence stays pending. Later discoveries can mark a specific decision as a missed defect or a false rejection. A missed defect that no criterion covered names no criterion: it is a gap in the agreed criteria, recorded against the final review of an order delivered as succeeded.

**First-delivery example.** An order has criteria A, B and C. The first candidate passes A and B and fails C. A reviewer returns it once, the executor corrects it, and the final candidate passes all three. Report first delivery as 2/3, final delivery as 3/3, one return and one rework. A normal scope clarification or a required approval has its own event type. An accurate rejection of a defective artifact counts as a correct acceptance decision.

**Token example.** Count each distinct model call once across intake, execution, review and retries. If all calls together used 400, 250 and 100 tokens respectively, the total is 750. A missing count produces a `null` total even when some calls are measured. Keep the known breakdown and its source. A duplicate usage callback adds nothing. Use canonical provider totals when available and disjoint usage categories otherwise. Keep monetary cost separate, mark estimates, and record unknown subscription cost as unknown. Track execution, queue, host wait, human wait, retries and reported human effort separately.

Compare orders of similar scope and difficulty using first-delivery completeness, human corrections or rework, and independently verified missed defects and false rejections. Compare tokens at equivalent delivery quality and disclose missing totals. One pilot order contributes a record. Trends require comparable histories. When the user asks about project impact, record the metric, baseline or its absence, and observation window at intake. Link later measurements to the closed order.
