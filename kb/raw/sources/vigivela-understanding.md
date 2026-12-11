# Understanding Vigivela

December 11, 2026. Based on the v0.1 design baseline and v1.0 draft PRD.

## 1. Who takes responsibility after you hand over the work?

Picture opening an order in the web UI the morning after submitting it in a conversation. If the work is complete, you can see the artifact, the acceptance evidence, and the cost. If it stopped halfway through, you can see the last completed step, who it is waiting for, and which decision would let it continue. You can do this without reopening last night's conversation or explaining the request again.

**Vigivela takes responsibility for the work from request through delivery.** You describe a problem in your own words. A large language model (LLM) uses project context to turn it into something executable and verifiable. The background service preserves the agreement, advances it within authorization and budget, and accounts for the result with evidence. The deliverable could be a membership difference file, a diagnosis, the result of an external operation, a code change, or a merge request. The engine has its own source repository. A project using it can be an ordinary directory outside Git. [Design baseline, sections I–II](SESSION-HANDOFF.md) · [PRD, section 1](vigivela-PRD.md#1-product-promise)

The handoff includes both design documents and the conversation after the directory move. The earlier messages that led to the designs were unavailable. This report relies on requirements traceable to those documents. Milestones and release scenarios are proposals. Section 8 gives my interpretation of an open release decision. [Handoff scope](SESSION-HANDOFF.md#for-codex-cli)

## 2. Follow a membership comparison order

The design baseline proposes testing the first release with a simple request: “Find the differences between these two membership CSV files.” Suppose a member changed their email address. Matching by member ID produces one modification. Matching by email could produce one removal and one addition. Asking how to recognize the same person changes the result delivered to the user.

| Stage | What happens |
|---|---|
| Intake and clarification | The engine saves the original request and project. The LLM identifies a missing decision that affects the result. You can close the original interface and later reply in the web UI that it should match by member ID. |
| Agreement and authorization | The order records the two files, matching key, difference file to deliver, and how to verify additions, removals, and modifications. The engine checks that a person with authority or an existing policy authorized this revision, and that tools and budget are available. |
| Execution and waiting | The comparison tool calculates differences. If it finds duplicate IDs in one file and the order has no rule for them, the engine saves the question and progress. You can decide from another interface and the executor continues the same order. |
| Interruption and takeover | Suppose the tool writes the difference file and the service crashes before recording success. On restart, use the recorded operation identity and artifact version to check what happened. Proceed to acceptance if confirmed, or refer the uncertainty to a person. |
| Acceptance and closure | The engine checks the agreed criteria. The LLM explains the tool's counts. The report identifies which file version passed which checks and how much time and resources were used. If historical manual effort is unavailable, the order can pass with time savings recorded as unknown. |

A reviewer can open the two original files and check the result directly. Another type of work should be able to reuse the same ordering, authorization, recovery, and reporting rules with its own tools and criteria. [Design baseline, section V](SESSION-HANDOFF.md) · [PRD, section 11](vigivela-PRD.md#11-delivery-stages-and-release-acceptance)

## 3. Where work originates, where you operate, and who executes it

**Work sources.** A person can submit a request. Jira can supply an issue, revision, or cancellation. Scheduled scans can propose work based on project goals, evidence of current conditions, expected benefit, and cost. A later integration would allow Sentry events to prompt investigation, with appropriate authorization checked for any repair. Accept a redelivered event once. When two sources appear to describe the same issue, preserve both sets of evidence, link them, and merge only with sufficient justification.

**Interfaces.** The draft proposes one background service per OS user. The CLI, local web UI, and host plugins connect to that service. An order submitted through a plugin can be clarified on the web and retrieved through the CLI. User-level settings hold connections and preferences, with keys in a credential store. Each project has a stable ID, root, context sources, skills, tool permissions, and budget. Setup from a subdirectory or another interface should recognize the project. Identical filenames across projects must still resolve within the order's authorization.

**Execution.** The engine can call a model API, launch a local coding agent through a verified adapter, or let an already open host session claim a step through its plugin. The choice depends on project settings, authorization, login state, and required capabilities. A step has one valid claim. Switching to a paid API after host quota exhaustion requires authorization and budget.

These distinctions let us test where you submit work and what can carry it forward after you close that interface. A web request may select a local agent. An order submitted through a plugin may finish through an authorized, available API. Developers adding a source or host can work against the same order and report contracts. [PRD, sections 2–5](vigivela-PRD.md)

## 4. What must survive a change of executor?

| Record | What it should tell us |
|---|---|
| **WorkOrder**, the public order contract | Where did the request come from? What revision applies? What goal, deliverable, and criteria were agreed? Who authorized which actions, at what cost, and with what stop conditions? What baseline and observation window apply if measuring improvement? |
| **Internal execution record** | Who claimed which revision? What was the last completed step? How many attempts were made? What tool reports, questions, or uncertain external operations remain? What does the next executor need? |
| **DeliveryReport**, the public closure contract | Which artifact version was tested? What supports each criterion? Why did the order succeed, fail, or close as cancelled? What waiting time, execution time, tool and model usage, and human effort were involved? Which values were measured, estimated, or unknown? |

Three versions answer different questions. The **schema version** tells adapters how to read the data. The **order revision** identifies the authorized scope. The **artifact version** identifies the result that was tested. If Jira changes the scope mid-run, the engine saves a new revision and reviews the affected steps. A late success report for the old revision cannot close the new one.

SQLite is a documented design decision. Interfaces and executors submit operations to the service, which updates official state. Large or external artifacts can be recorded by location and version. The LLM can recommend a next step, tools report measurements, and the service checks permissions, transitions, and hard acceptance conditions. An authorized person decides when judgment is needed. TypeScript, LangGraph.js, and the use of workflow checkpoints are implementation candidates. A checkpoint identifies recorded progress. Verifying an external file requires evidence from that operation. [PRD, sections 6, 7, and 9](vigivela-PRD.md)

## 5. What does 24/7 mean during an interruption?

The main path runs from receipt through drafting or clarification, authorization and queuing, execution, acceptance, and closure. The 24/7 promise is most visible when that path cannot advance.

- **Waiting for a person.** Preserve the question, options, evidence, and next step. If two interfaces reply, only a reply valid for the current version can advance the order.
- **Waiting for a host or service.** Identify the unavailable capability and what would allow recovery. During a model outage, the engine can save incoming raw events. Events missed while the machine is offline require redelivery or catch-up from the source.
- **Checking before takeover.** On restart, verify authorization and whether external operations already completed. Cancellation stops later writes and retains the record of completed actions.
- **Stopping and closing.** A failed criterion can return work for correction with a reason. Retry or budget exhaustion blocks work for an authorized decision. Recoverable orders stay open. Success, failure, and cancellation each require a report when the order closes.

The PRD's **4 × 6 framework** turns these requirements into drills. Across trigger, persistence, recovery, and acceptance, examine reliability, authorization, human intervention, traceability, cost and value, and versioning and improvement. For example, revoke permission during an interruption, then see whether the returning executor can still write. To test acceptance reliability, deliberately supply a known-bad difference file and check that the engine rejects it.

The five engineering perspectives describe how this works within a step. With duplicate member IDs, the **prompt** asks the model to identify ambiguity that affects delivery. **Context** supplies the order and the duplicates the tool found. The **harness** restricts file access. The **loop** determines whether to wait or continue. The **graph** specifies permissible states and who can authorize a transition. [PRD, sections 7–9](vigivela-PRD.md)

## 6. How can we tell whether the work passed or the system improved?

For each order, I would look at three results. **Acceptance** depends on the criteria agreed before execution and the evidence for each. **Cost** includes queue, execution, and waiting time, retries, tool and model usage, and human effort. **Improvement** depends on a preregistered metric, baseline, and subsequent observation. When a subscription cannot be apportioned to one order, record the cost as unknown. For delayed benefits, add a dated observation linked to the report as it stood at delivery.

**Autonomous progress** answers who takes the next step. Among backlog and scan candidates, the system can select valuable work it has authorization and capacity to perform. It idles when nothing qualifies. Preserve rejection reasons to avoid proposing the same item the next day.

**Continuous improvement** asks whether a new approach is worth adopting. If several CSV comparison orders are returned because the wrong matching key was chosen, the engine might propose an order to improve clarification. Fix the evaluation cases and baseline first, compare old and new under the same conditions, trial the change on a limited scope, and roll it back if performance declines. Broader permissions, increased budget, or relaxed acceptance require independent authorization. Product metrics include autonomous delivery among comparable orders, successful recovery, duplicate artifacts, false acceptances, and time and cost per accepted order. Targets await pilot baselines. [PRD, section 10](vigivela-PRD.md#10-autonomous-progress-improvement-and-metrics)

## 7. What would demonstrate the first release?

The v0.1 baseline proposes a non-coding order to exercise drafting, authorization, execution, recovery, and reporting. The v1.0 draft specifies a single-machine background service, SQLite, local CLI and web UI, project setup, both public contracts, one model API adapter, and one real host adapter. These are proposed release drills. Results still need to be obtained.

| M1 scenario | Observable outcome |
|---|---|
| A. Standalone | In an ordinary directory, configure the model API and comparison tool and go from one sentence to the difference file and formal report. |
| B. Host only | Work through the host without an engine API key. Close the only interactive host, see the waiting reason on the web, and reopen the host to resume the original order. |
| C. Consistent interfaces | CLI and plugin setup of one directory yield one project. Submit, reply, and read the report across interfaces. Concurrent replies advance the order only when valid for its version. |
| D. Interruption and billing | Stop after artifact publication but before recording success. Recover one valid artifact and report. Exhaust host quota and verify zero API spend without authorization to switch. |
| E. Evidence and isolation | Reject known-bad results and identify missing baselines. A second project with identically named files cannot read the first project's data or authorization. |

**M2** expands to overnight operation with Jira, scheduled scans, capacity and budgets, backup and restore, additional hosts, missed-event recovery, old-order upgrades, and an actual overnight run. **M3** connects post-delivery observation with improvement candidates and version comparisons, adding Sentry once appropriate data access is granted. Both documents first test reliable delivery of a single order, then expand sources and autonomy. [Design baseline, section VI](SESSION-HANDOFF.md) · [PRD release stages](vigivela-PRD.md#11-delivery-stages-and-release-acceptance)

## 8. Which first-release promise still needs clarification?

**What should a local-agent-only user expect to see after closing the conversation for the night?** Scenario B permits the order to wait when the only available host is interactive, provided it records why and resumes when the host returns. The PRD also describes a service that can launch the agent itself. If the first release is expected to complete overnight this way whenever the machine, authorization, and tools are available, that path needs an explicit release test. Close the original conversation and verify launch, claim, billing source, and delivery. This distinction is my reading of the two paths. Test the first host's installation scope, interactive claims, unattended launch, and billing method individually.

| Open decision | What the user will learn |
|---|---|
| First OS, startup mechanism, API provider, and host | Which real configuration supports installation, closing the original interface, restarting the machine, and recovering work. |
| Initial pre-authorized work, budgets, retry limits, and stop conditions | Which work can proceed after submission and when a decision is required. |
| Contract fields, types, and migration policy | How today's order can resume after an engine or adapter upgrade with its authorization and acceptance basis intact. |
| Pilot metrics, baseline, and observation window | Which conclusions about quality, time, and cost the first reports can support. |
