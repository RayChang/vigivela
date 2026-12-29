# Vigivela Product Requirements Document (PRD)

**Version** v1.0 draft · **Date** December 11, 2026 · **Audience** Product owners, engineers, and adapter developers

**Purpose.** Define the product boundary, plan the first release, and agree on acceptance criteria. The capabilities and metrics below describe delivery requirements. Implementation status and provider support require separate verification.

## 1. Product promise

Vigivela is a CLI tool for managing work within a project. Users can also operate the same orders through a coding agent plugin. The background service keeps track of each order after the user leaves. The [product definition](vigivela-product-definition.md) describes four core functions.

| Function | What Vigivela does |
|---|---|
| Intake and clarification | A large language model (LLM) uses the request and project context to draft a `WorkOrder`. It asks about missing details that affect the result and records the agreed scope and acceptance criteria. |
| Execution and adjustment | The service schedules authorized work. It records progress, uses tool results to adjust the next step, and asks for a decision when a change needs authorization. |
| Acceptance and delivery | Check each criterion against the actual artifact. At closure, return a `DeliveryReport` with the result, evidence, and cost. Deliverables can include a difference file, analysis, code changes, or a merge request (MR). |
| Outcome observation | Record how each order went. Compare similar orders over time to see whether Vigivela makes fewer mistakes, meets more requirements at first delivery, and uses fewer tokens at the same quality. Users can also track the effect of a delivery on their project. |

**24/7 operation.** After the original conversation closes, the service can still receive, wait for, resume, and deliver work. Progress depends on the machine, inference channel, and required tools being available. The service stays idle when the queue is empty and records why an order is waiting for a person or an execution environment. It recovers unfinished work after a restart. To cover events received while the machine was offline, an external source must support redelivery or catch-up.

**A person as the last resort.** A person sets the goal and the rules before work and samples the results after it. While an order is processed, the service enforces the rules itself, tries the ways out of a block in a fixed order before it asks anyone, and turns each occasion on which it had to ask into a proposed rule, check or piece of project knowledge. Some matters always stay with a person: accepting the rules and the checks; spending above the ceilings the owner set; a permission that was not granted; a protected file; a login; a stop condition the order names; and a write whose outcome cannot be established. Two more stay with a person unless the owner's rules let Vigivela deliver by itself: any change to an agreement other than adding room to write or adding criteria, which is then refused while the work goes on inside the agreement; and a criterion that needs a person or a device, which is then delivered as not confirmed, with how to try it. An action outside the project that cannot be undone stays with a person unless the owner's rules name its class. A request made from a branch of Vigivela's own is such a class: the owner names it by choosing, at `vigivela init`, that results go out as requests. Whether that request is merged is always the owner's.

**Product independence.** Verify the core in an empty directory outside Git. Develop the engine in its own repository. Projects can use it independently of any particular Git host, issue tracker, model provider, or coding agent. Delivery as a request at GitHub, GitLab or another Git host is a choice beside delivery on this machine, and needs plain `git` only. The core requires access to LLM inference through a replaceable channel.

## 2. Users and first-day experience

| Role | What they do | What they can see |
|---|---|---|
| Project owner | Set goals, project rules, permitted actions, and budgets. Compare outcomes. | Which work can proceed automatically, which orders need a decision, and which improvements have evidence. |
| Requester | Submit a request through the CLI or coding agent plugin. | An order ID they can use from either interface to add information, check progress, or retrieve the report. |
| Operator or reviewer | Investigate blocked work, verify results, and take over or cancel when needed. | The last successful step, the outcome of external actions, and what can happen next. |
| Integration developer | Add a source, model, tool, or host. | Public contracts for submitting or claiming work and a common format for orders and reports. |

On a new machine, run `vigivela setup` once: it checks the sandbox, lets the user choose which AI does the work and who pays, and tries it. Then run `vigivela init` in the project directory, confirm the project context, and confirm how the service will run work. Submit a request through the CLI or plugin. Keep the order ID to answer questions or retrieve the report later from either interface.

## 3. Installation, projects, and interfaces

**R01 | One background service per OS user.** The first release runs on one machine for one OS user. The CLI and coding agent plugin connect to the same background service and database. A project-level or user-level plugin installation determines where its commands are visible. Reinstallation or startup from another interface must rediscover the existing service and orders.

**R02 | Each project has its own context.** Running `vigivela init` in a project directory registers it in the database and shows the skills and knowledge sources found there. The user can confirm or correct the selection. Repeating setup from the CLI or plugin updates the same project. A subdirectory resolves to its project. The owner can remove a project. Its orders, finished or not, and every record of them are deleted for good, after a warning that counts them. The project's folder, its branches and its requests at a remote are left as they are. One line stays: which account removed a project, when, and how many orders it had.

Skills describe how to carry out work. The project knowledge base supplies rules and background for clarification, execution, and acceptance. The work order records what this request must deliver. Project settings include a stable ID, root directory, prompts, context sources, tools and their permissions, the selected executor, and budget. Required skills must be available to the selected executor before work starts. Git hosting and Jira are optional integrations.

**R03 | The CLI, the plugin and the page work on the same order.** The CLI supports setup, submission, progress checks, replies, approval, returning work for correction, cancellation, and retrieval of results and evidence. The plugin exposes these actions inside the coding agent. All of them use the same project and order IDs and the same service to check authorization and revisions. A stale reply displays the current state so the user can reconsider. A page that the service serves on its own machine shows the projects and their orders, says what to do next where an order waits for a person, takes that decision, and adds or removes a project. Placing an order stays with the CLI and the plugin.

## 4. Intake and admission to execution

| Source | Intake and clarification | When execution may start |
|---|---|---|
| Direct request | Preserve the original wording, requester, and project. The LLM drafts an order and asks about ambiguities that affect delivery. | The contract is complete and an explicit instruction or existing policy covers the action. |
| Jira | Receive new issues, revisions, and cancellations by polling or webhook. Store the source ID, event key, and revision. Recover missed events. | Issue state, identity, and project policy satisfy admission rules. A scope change during execution creates a revision and reopens affected steps for review. |
| Scheduled scan | Look for opportunities under project goals and scanning rules. Attach evidence, current conditions, expected benefit, and cost. Record why a candidate was duplicated or rejected. | Low-risk categories covered by prior authorization may run automatically. Other candidates await a human decision. |
| Sentry (later integration) | Replay de-identified samples before admitting live events. Keep the issue group, environment, version, and evidence of impact. | Investigation may have its own authorization. Repair requires the project's reproduction, acceptance, and permission conditions. |

**R04 | Four sources, one contract.** Source adapters receive events. A shared intake mechanism uses the LLM to turn requests into a `WorkOrder`. Raw events can be saved while the model is offline. Replaying a source event admits it once. Link suspected duplicates across sources and merge only with sufficient evidence, preserving each source. Dispatch considers authorization, impact, priority, waiting time, budget, and capacity. The reason for dispatching or skipping work must be available.

## 5. Submission interfaces and execution options

**R05 | Two execution options.** Use the CLI to configure the model API connections and installed coding agents available on the machine, then select the executor for each project. An API key stays where its owner keeps it: the project's secrets directory, the machine's key file, an environment variable, a program the owner names, or the operating system's credential store. Vigivela's records hold a reference to it, never its value. The background service can call the selected model API or launch a supported coding agent in non-interactive mode, give it the task, and collect its result. This launch works without an open interactive agent session or a separate model API key for Vigivela. An order submitted through either interface uses the project's configured executor. Only one executor can claim a given step at a time.

| Configuration or condition | Required behavior |
|---|---|
| Project specifies an executor | Use the project preference. If a per-order override is allowed, display and record its authorization. |
| No executor specified and the machine has a default | Propose the machine's default when the project is initialized, with who pays. Once confirmed it is the project's own choice: a later change of the machine's default affects new projects only. Each additional provider must pass the same contract tests. |
| No API key and one available local agent | Show the choice during setup and have it confirmed. Subsequent orders of a project that confirmed it use it automatically. |
| No API key and several available agents | Select and save a preference during setup. Wait for a choice if none exists. |
| Executor offline, login required, quota exhausted, or capability missing | Save the state, cause, next action, and available alternatives. Switching billing methods requires authorization and budget. |

Availability depends on an installed adapter, valid login, tool capabilities, and the required execution mode. For hosts such as Claude Code, Codex CLI, and Copilot CLI, verify plugin installation scope, unattended launch, background authorization, and billing method for each supported adapter. Use the host's supported login channel and identify the source of usage data in the CLI and delivery report. A host-specific order waits when its host is unavailable and resumes under the original order ID.

## 6. Orders, execution records, and reports

**R06 | Two versioned public contracts.** The schemas must convey the information below. The implementation specification will define field names and serialization. A draft may be incomplete. Execution requires verifiable authorization and criteria sufficient to judge acceptance.

| Record | Required information |
|---|---|
| `WorkOrder` | Order ID, schema version, order revision, project, source and original request reference. Goal, scope, constraints, deliverables, individual acceptance criteria, required tool capabilities, authorization, budget, stop conditions, and open questions. When the user asks to track project impact, agree on a metric and observation window during intake. Record the baseline or identify it as missing. |
| `DeliveryReport` | Order and revision, closure status and rationale, executor, artifact references, evidence for each criterion, exceptions, and human judgments. Preserve which criteria the first delivery met as well as the final result. Include elapsed, execution, and waiting time, retries, tool and model usage, cost, and human effort. Total tokens cover all attempts, including retries. Mark the total unknown if the executor provides incomplete or no usage data. Label estimates and measurements. |
| Internal execution record | Run, attempts, current step, executor, state version, pending decisions, external operation keys, and outcomes. Record human corrections, rework, and the reason for each intervention. Routine approvals and answers to clarification questions are tracked separately. Another executor can resume using these records after the original conversation closes. |

Success, failure, and cancellation each produce a formal report. Recoverable work and orders awaiting decisions remain open. The report identifies the artifact version actually tested, the acceptance result, and what the engine spent. Record an unknown per-order subscription cost when it cannot be determined. What the usage would cost at the provider's list prices may be shown beside it, named as a conversion and never counted as a cost. Link later evidence of a missed defect or a wrongly rejected result to the original decision and artifact version. When project impact is being tracked, the order can close with a dated follow-up to compare later observations with the intake baseline.

## 7. Work states and recovery

**R07 | State identifies who acts next.** The main path is received → draft or clarification → authorized and queued → running → acceptance review → closed. Where results go to a branch, an accepted result first waits to be taken in: the order closes when the owner takes it in or their merge is seen. A reviewer can return work for correction with a reason. Distinguish waiting for a person, a host, or a retryable external service. When a stop condition is reached, mark the work blocked and let an authorized person decide whether to retry or close. Cancellation prevents further writes and preserves records of external actions already completed.

**R08 | The background service owns the official record.** The service stores projects, orders, authorization, progress, pending questions, and delivery results in its database. For external artifacts it records the location and the version checked. User actions and host reports change official state through the service. Tie each claim to an execution ID and order revision. A stale report cannot advance work. Before an external write, save the intent and a stable operation key. If a file is published just before a crash, verify it on recovery. Refer ambiguous outcomes to a person. Restarts, redelivered events, and duplicate callbacks must yield a consistent order, artifact, and report. Removing a project is the only act that deletes records of orders.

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

The LLM interprets requests, chooses actions, and explains results. Tools supply verifiable facts. The service enforces authorization and state rules. **SQLite is the recommended first-release database** because the single-user, single-machine setup can run without a separate database service. The database choice remains open. TypeScript and LangGraph.js are implementation options. A workflow checkpoint and formal acceptance evidence serve distinct purposes.

## 10. Autonomous progress, improvement, and metrics

**R09 | Autonomous progress.** Use project goals, backlog, scheduled signals, and authorization to select the next eligible job. Idle when none qualifies. A scan candidate identifies its beneficiary and a metric to verify its value. Preserve rejection reasons and suppress repeated proposals for the same issue.

**R10 | Continuous improvement.** Turn returned work, repeated retries, unusual costs, or gaps in outcomes into candidate improvement orders. Fix the evaluation set and baseline in advance. Compare versions on held-out cases and trial changes on a limited scope before wider adoption. Increased permissions or budget and relaxed criteria require independent authorization. Rules the project owner accepted in advance are that authorization for more room to write and for more budget, inside the bounds those rules set; relaxed criteria always need a person. Known-bad cases should reveal an apparent improvement achieved by deleting a failing check.

Starting in M1, keep execution, acceptance, and usage evidence for every order. Use the order's scope, inputs, and agreed criteria to identify other orders of similar kind and difficulty. Assess trends once enough comparable orders exist. Until then, report the individual results.

| Metric | Measurement |
|---|---|
| Execution and adjustment accuracy | Compare how often someone had to correct the executor and how often work had to be redone. Count ordinary approvals and clarification separately. |
| Acceptance accuracy | Compare acceptance decisions with independently checked results. Count both accepted defects and correct results that were rejected. Mark unverified decisions as such. |
| Completeness at first delivery | For the agreed order revision, compare the criteria met at first delivery with all the criteria due. Keep this result when later rework passes. |
| Token use at equivalent quality | Compare total tokens across all attempts on comparable orders that achieve the same delivery quality. Report how many totals are unknown so missing data cannot appear as savings. |
| Autonomous delivery rate | Among comparable pre-authorized orders, measure the share that pass without human rescue. Count routine required approvals separately. |
| Reliability | Track successful recovery of recoverable interruptions, duplicate external artifacts, false acceptances, and unresolved cases. |
| Delivery time and cost | Break time to acceptance into queue, execution, person wait, and host wait. Report cost per accepted order and share of unknown costs. |
| Project impact, when requested | Use the metric, baseline, sample, and observation period agreed at intake to classify improvement, no change, regression, or insufficient evidence. |

Set numerical targets once pilots establish a baseline. Any capability that produces duplicate artifacts, unauthorized writes, an unapproved switch to a paid API, or acceptance of a known-bad case in a release drill requires correction and retesting.

## 11. Delivery stages and release acceptance

| Stage | User-facing scope | Release evidence |
|---|---|---|
| **M1 — Single-machine MVP** | Background service and database, CLI, one coding agent plugin, project setup, both public contracts, one model API adapter, and one real non-interactive coding agent adapter. | Demonstrate both execution options across scenarios A–E. Retrieve each order's acceptance evidence and token total or its unknown status. |
| **M2 — Multiple sources and overnight operation** | Jira intake, revision, and cancellation. Scheduled scanning, capacity and budget management, backup and restore, and more host adapters. | Recover missed events, link sources, recover offline work, restart the service, upgrade an old order, and complete an actual overnight run. |
| **M3 — Outcome feedback and broader autonomy** | Use comparable order histories to evaluate versions and propose improvements. Add follow-up on requested project outcomes and Sentry integration once data access is authorized. | Replay an event and trace it to the order, fix, and affected version. Demonstrate a version comparison, limited rollout, and verifiable rollback. |

**Shared case: compare two membership CSV files.** The user supplies one sentence. The LLM clarifies how to identify a member. Conventional code calculates additions, removals, and modifications. The LLM interprets the differences and the service generates an evidence-backed report. The case runs in an ordinary directory and produces a difference file.

| Scenario | Observable pass condition |
|---|---|
| A. Model API execution | From the CLI, use a model API and comparison tool to complete the order without Git, Jira, or a coding agent. Retrieve the checked difference file and the report showing which criteria it met. |
| B. Non-interactive agent execution | Start with an installed, authenticated agent, no Vigivela model API key, and no open interactive agent session. Register the project and submit the order from the CLI. The service launches the configured agent non-interactively, collects its result, and makes the checked file and report available by order ID. |
| C. CLI and plugin consistency | Initialize the same directory twice, once from each interface. Both return the same project. Submit from the plugin, answer from the CLI, and retrieve the same order and report from both. Of two concurrent replies, accept only the one valid for the current revision. |
| D. Interruption and billing boundaries | Stop the service after it writes the difference file and before it records success. On restart there is one valid artifact and one formal report. Exhaust the agent quota without authorizing a billing change. The order waits and model API spending stays at zero. |
| E. Evidence and isolation | Supply an incorrect difference file, then a corrected one. Verify the first rejection and the later acceptance against the expected differences. Inspect first-delivery criteria, human corrections, rework, and total tokens across attempts. Repeat with usage unavailable and verify the total is unknown. If project impact was requested with no baseline, record insufficient evidence. A second project with identically named files cannot access the first project's data or authorization. |

**Open release decisions.** Select the first OS and background startup mechanism, API provider, and host. Verify per-project and global installation and unattended operation for each host. Define schema field types and migration policy, initial pre-authorized work, budgets, and observation windows. Pilot the decisions with a real adapter, a closed original conversation, and a service restart. The MVP stages and acceptance scenarios are proposals. Implementation and release status require verification.
