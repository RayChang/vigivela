# Vigivela Product Requirements Document (PRD)

**Version** v1.0 draft · **Date** December 10, 2026 · **Audience** Product owners, engineers, and adapter developers

**Purpose.** Define the product boundary, plan the first release, and agree on acceptance criteria. The capabilities and metrics below describe delivery requirements. Implementation status and provider support require separate verification.

## 1. Product promise

A user describes a problem in their own words. A large language model (LLM) uses project context to clarify the request and turn it into a structured `WorkOrder`. A background service schedules authorized work, records progress, and handles interruptions. At closure it returns a structured `DeliveryReport` explaining what was delivered, where to find the evidence, what it cost, and whether the evidence shows an improvement over previous work. Deliverables can include a difference file, analysis, code changes, or a merge request (MR).

**24/7 operation.** After the original conversation closes, the service can still receive, wait for, resume, and deliver work. Progress depends on the machine, inference channel, and required tools being available. The service stays idle when the queue is empty and records why an order is waiting for a person or an execution environment. It recovers unfinished work after a restart. To cover events received while the machine was offline, an external source must support redelivery or catch-up.

**Product independence.** Verify the core in an empty directory outside Git. Develop the engine in its own repository. Projects can use it independently of any particular Git host, issue tracker, model provider, or coding agent. The core requires access to LLM inference through a replaceable channel.

## 2. Users and first-day experience

| Role | What they do | What they can see |
|---|---|---|
| Project owner | Set goals, project rules, permitted actions, and budgets. Compare outcomes. | Which work can proceed automatically, which orders need a decision, and which improvements have evidence. |
| Requester | Submit a request through chat, the CLI, the web UI, or an existing work system. | An order ID they can use from another interface to add information, check progress, or retrieve the report. |
| Operator or reviewer | Investigate blocked work, verify results, and take over or cancel when needed. | The last successful step, the outcome of external actions, and what can happen next. |
| Integration developer | Add a source, model, tool, or host. | Public contracts for submitting or claiming work and a common format for orders and reports. |

Typical journey: install once → run `init` in a project directory → select project context and execution preferences → submit a request → answer questions if needed → close the original interface → open the same order and report in the web UI or CLI. Installing several plugins still yields one order ID.

## 3. Installation, projects, and interfaces

**R01 | One background service per OS user.** The standalone CLI, web UI, and host plugins connect to the same service, which manages SQLite. A project-level or user-level plugin installation determines where its commands are visible. Reinstallation or startup from another interface must rediscover the existing service and orders. The proposed first deployment runs on one machine, for one OS user, with a local web UI.

**R02 | Each project has its own context.** User settings include model connections, local agents, and preferences. Keys belong in a credential store. Project settings include a stable project ID, root directory, prompts and context sources, available skills, tool permissions, executors, and budget. Git hosting and Jira are optional integrations. A subdirectory resolves to its project. Running `init` or `setup` for the same directory from the CLI, web UI, or a plugin retrieves or updates the same registration. Host-specific skill dependencies must be visible before dispatch.

**R03 | Interfaces are interchangeable.** The CLI supports setup, submission, queries, replies, approval, and cancellation. Host plugins expose equivalent actions through slash commands or tools. The first web UI includes a project list, order list, and order detail view. Users can submit requests, answer questions, approve or return work, cancel an order, and inspect evidence. Every interface uses the same service to check authorization and revisions. A stale reply displays the current state so the user can reconsider.

## 4. Intake and admission to execution

| Source | Intake and clarification | When execution may start |
|---|---|---|
| Direct request | Preserve the original wording, requester, and project. The LLM drafts an order and asks about ambiguities that affect delivery. | The contract is complete and an explicit instruction or existing policy covers the action. |
| Jira | Receive new issues, revisions, and cancellations by polling or webhook. Store the source ID, event key, and revision. Recover missed events. | Issue state, identity, and project policy satisfy admission rules. A scope change during execution creates a revision and reopens affected steps for review. |
| Scheduled scan | Look for opportunities under project goals and scanning rules. Attach evidence, current conditions, expected benefit, and cost. Record why a candidate was duplicated or rejected. | Low-risk categories covered by prior authorization may run automatically. Other candidates await a human decision. |
| Sentry (later integration) | Replay de-identified samples before admitting live events. Keep the issue group, environment, version, and evidence of impact. | Investigation may have its own authorization. Repair requires the project's reproduction, acceptance, and permission conditions. |

**R04 | Four sources, one contract.** Source adapters receive events. A shared intake mechanism uses the LLM to turn requests into a `WorkOrder`. Raw events can be saved while the model is offline. Replaying a source event admits it once. Link suspected duplicates across sources and merge only with sufficient evidence, preserving each source. Dispatch considers authorization, impact, priority, waiting time, budget, and capacity. The reason for dispatching or skipping work must be available.

## 5. Submission interfaces and execution options

**R05 | Three execution paths.** The service can call a model with an API key, launch a local coding agent through a verified adapter, or let an open host session claim the original order through its plugin and return results. Once a session has claimed a step, the service must prevent a second executor from doing the same step. The CLI and web UI can submit work to a local agent. A request submitted through a plugin can also run in the background through an API.

| Configuration or condition | Required behavior |
|---|---|
| Project specifies an executor | Use the project preference. If a per-order override is allowed, display and record its authorization. |
| No executor specified and an API connection is available | Use the selected default API provider. Each additional provider must pass the same contract tests. |
| No API key and one available local agent | Show the choice during setup. Subsequent orders may use it automatically. |
| No API key and several available agents | Select and save a preference during setup. Wait for a choice if none exists. |
| Executor offline, login required, quota exhausted, or capability missing | Save the state, cause, next action, and available alternatives. Switching billing methods requires authorization and budget. |

Availability depends on an installed adapter, valid login, tool capabilities, and the required execution mode. For hosts such as Claude Code, Codex CLI, and Copilot CLI, report installation support, interactive claims, verified billing method, and unattended launch support separately. Verify background authorization explicitly. Use the host's supported login channel and report the known source of usage data in the UI and report. A host-specific order waits when its host is unavailable and resumes under the original order ID.

## 6. Orders, execution records, and reports

**R06 | Two versioned public contracts.** The schemas must convey the information below. The implementation specification will define field names and serialization. A draft may be incomplete. Execution requires verifiable authorization and criteria sufficient to judge acceptance.

| Record | Required information |
|---|---|
| `WorkOrder` | Order ID, schema version, order revision, project, source and original request reference. Goal, scope, constraints, deliverables, individual acceptance criteria, required tool capabilities, authorization, budget, stop conditions, and open questions. Register a metric, baseline, and observation window before work when measuring improvement, or record that the baseline is missing. |
| `DeliveryReport` | Order and revision, closure status and rationale, executor, artifact references, evidence for each criterion, exceptions, and human judgments. Include elapsed, execution, and waiting time, retries, model and tool usage, cost, and human effort. Label values as measured, estimated, or unknown. |
| Internal execution record | Run, attempts, current step, executor, state version, pending decisions, external operation keys, and outcomes. Another executor can resume using these records after the original conversation closes. |

Success, failure, and cancellation each produce a formal report. Recoverable work and orders awaiting decisions remain open. The report identifies the data or artifact version actually tested. Effects measurable only after deployment or observation belong in a dated follow-up linked to the report. Answer three questions separately: did the work meet its criteria, did it improve on the baseline, and what did the engine spend? Record an unknown per-order subscription cost when it cannot be determined. Acceptance can pass while evidence of historical improvement remains insufficient.

## 7. Work states and recovery

**R07 | State identifies who acts next.** The main path is received → draft or clarification → authorized and queued → running → acceptance review → closed. A reviewer can return work for correction with a reason. Distinguish waiting for a person, a host, or a retryable external service. When a stop condition is reached, mark the work blocked and let an authorized person decide whether to retry or close. Cancellation prevents further writes and preserves records of external actions already completed.

**R08 | SQLite holds authoritative state. Tools establish external facts.** User actions and host reports change official state through the service. Tie each claim to an execution ID and order revision. A stale report cannot advance work. Before an external write, save the intent and a stable operation key. If a file is published just before a crash, verify it on recovery. Refer ambiguous outcomes to a person. Restarts, redelivered events, and duplicate callbacks must yield a consistent order, artifact, and report.

## 8. The 4 × 6 agent workflow framework

The four columns describe mechanisms. The six rows describe what to examine. Each cell specifies an observable result for a test or release drill. Candidate discovery belongs to triggering. Waiting and stop conditions apply throughout.

| Concern | Trigger | Persist | Recover | Accept |
|---|---|---|---|---|
| Reliability | Replay an event or race two claims. Only one claim is valid. | An interruption during a state write preserves the last complete step and artifact version. | Recover the existing artifact after interruption between publication and recording. | Reject a deliberately incorrect result. |
| Authorization and scope | An unauthorized source can propose a candidate but cannot trigger a restricted action. | Retrieve the authorization and scope in effect at the time. Keep credentials out of reports and records. | Revoking access during interruption prevents further writes by the original worker. | Only an authorized reviewer can approve the specified revision and tested artifact. |
| Human intervention and takeover | Route ambiguity to a decision maker. Pre-authorized work can start automatically. | Save the question, options, evidence, and next action. | Another interface can answer or cancel the original order. Reject stale replies. | Give a reason for returning work, then accept the applicable current evidence after correction. |
| Observability and accountability | Show the source, dispatch reason, and queue reason. | One order ID connects executors, versions, tools, and evidence. | Identify the point of interruption, external verification, new executor, and retry count. | Trace each result back to evidence, approver, and closure time. |
| Cost and value | Insufficient budget triggers a decision. Scans have quotas and expected value. | Record usage, waiting, and human effort. Label unknown costs. | Stop at the retry or budget limit. Obtain authorization before changing billing sources. | Report both results and processing costs. Identify missing baselines. |
| Versioning and improvement | Trial new models or rules on selected categories. | Save order, policy, prompt, model, tool, and workflow versions. | After upgrades, finish old orders under a compatible version or record the migration. | Use the same cases for comparisons. Pause rollout or revert on regression. |

## 9. Five engineering perspectives

| Perspective | Responsibility | Verifiable example |
|---|---|---|
| Prompt | Specify the questions the model answers during intake, execution decisions, and interpretation. | Conflicting acceptance criteria produce a question for a decision maker. |
| Context | Select relevant project rules, order revision, tool output, and previous evidence. | After a host change, the executor can identify verified items and outstanding decisions. |
| Harness | Provide controlled tools, permissions, isolation, verification, and measurement. | The comparison tool writes the difference file only to an authorized location. |
| Loop | Manage queue claims, corrections within an order, and improvements across orders. Give each loop stop conditions. | Idle when empty. Block after repeated lack of progress or budget exhaustion. |
| Graph | Define legal state transitions and decision makers. Use current evidence to choose the next step. | Closing the CLI while approval is pending preserves the wait. |

The LLM interprets requests, chooses actions, and explains results. Tools supply verifiable facts. The service enforces authorization and state rules. TypeScript, LangGraph.js, and SQLite-backed checkpoints have been discussed as implementation options. **SQLite is a product design decision.** Prototype results can guide language and workflow framework selection. A workflow checkpoint and formal acceptance evidence serve distinct purposes.

## 10. Autonomous progress, improvement, and metrics

**R09 | Autonomous progress.** Use project goals, backlog, scheduled signals, and authorization to select the next eligible job. Idle when none qualifies. A scan candidate identifies its beneficiary and a metric to verify its value. Preserve rejection reasons and suppress repeated proposals for the same issue.

**R10 | Continuous improvement.** Turn returned work, repeated retries, unusual costs, or gaps in outcomes into candidate improvement orders. Fix the evaluation set and baseline in advance. Compare versions on held-out cases and trial changes on a limited scope before wider adoption. Increased permissions or budget and relaxed criteria require independent authorization. Known-bad cases should reveal an apparent improvement achieved by deleting a failing check.

| Metric | Measurement |
|---|---|
| Autonomous delivery rate | Among comparable pre-authorized orders, measure the share that pass without human rescue. Count routine required approvals separately. |
| Reliability | Track successful recovery of recoverable interruptions, duplicate external artifacts, false acceptances, and unresolved cases. |
| Delivery time and cost | Break time to acceptance into queue, execution, person wait, and host wait. Report cost per accepted order and share of unknown costs. |
| Improvement | Use the preregistered metrics, baseline, sample, and observation period to classify improvement, no change, regression, or insufficient evidence. |

Set numerical targets once pilots establish a baseline. Any capability that produces duplicate artifacts, unauthorized writes, an unapproved switch to a paid API, or acceptance of a known-bad case in a release drill requires correction and retesting.

## 11. Delivery stages and release acceptance

| Stage | User-facing scope | Release evidence |
|---|---|---|
| **M1 — Single-machine MVP** | Background service, SQLite, local CLI and web UI, project setup, both schemas, one API adapter, and one real host adapter. | Demonstrate two execution paths across scenarios A–E and identify verified capabilities of the first host. |
| **M2 — Multiple sources and overnight operation** | Jira intake, revision, and cancellation. Scheduled scanning, capacity and budget management, backup and restore, and more host adapters. | Recover missed events, link sources, recover offline work, restart the service, upgrade an old order, and complete an actual overnight run. |
| **M3 — Outcome feedback and broader autonomy** | Post-delivery observation, improvement candidates, version comparisons, and Sentry integration once data access is authorized. | Replay an event and trace it to the order, fix, and affected version. Demonstrate a version comparison, limited rollout, and verifiable rollback. |

**Shared case: compare two membership CSV files.** The user supplies one sentence. The LLM clarifies how to identify a member. Conventional code calculates additions, removals, and modifications. The LLM interprets the differences and the service generates an evidence-backed report. The case runs in an ordinary directory and produces a difference file.

| Scenario | Observable pass condition |
|---|---|
| A. Standalone operation | With a model API and comparison tool, go from the original request to an accepted order and report without Git, Jira, or a coding agent. |
| B. Host-only operation | With no engine API key, register the project from the CLI. A configured, available host helps draft, decide, and interpret. Closing the only interactive host exposes the wait reason in the web UI. Reopening it resumes the same order. |
| C. Interface consistency | CLI and plugin setup of the same directory create one project. Submit from a plugin, answer on the web, and read the same report in the CLI. Of two concurrent replies, accept only the one valid for the current version. |
| D. Interruption and billing boundaries | Stop the service after writing the difference file and before recording success. On restart there is one valid artifact and one formal report. Simulate host quota exhaustion: the order waits and API spending is zero. |
| E. Evidence and isolation | Reject known-bad differences. When historical data is missing, mark improvement unknown. A second project submitting identically named files cannot access the first project's data or authorization. |

**Open release decisions.** Select the first OS and background startup mechanism, API provider, and host. Verify per-project and global installation and unattended operation for each host. Define schema field types and migration policy, initial pre-authorized work, budgets, and observation windows. Pilot the decisions with a real adapter, a closed original conversation, and a service restart. The MVP stages and acceptance scenarios are proposals. Implementation and release status require verification.
