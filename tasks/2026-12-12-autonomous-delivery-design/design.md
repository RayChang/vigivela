# Autonomous delivery: an order runs to completion with a person as the last resort

**Status.** Accepted by the user on 2026-12-12: U1–U6 decided as recommended (section 16). Nothing here is built yet; the build follows section 15. The user asked for this design after stating the aspiration in section 1. Three questions the user raised on accepting it are kept in the task file (Open items D): where a project's rules come from, work that continues by itself, and where the approach is most likely to fail. An independent reader reviewed the first draft against the spec, the PRD and the code; its eleven findings are applied (task file, Results).

**How to read it.** Sections 1–3 give the aim, the starting point and the evidence. Section 4 is the whole design on one page. Sections 5–13 specify each part. Section 14 lists the changes to contracts, storage and engine. Section 15 is the build order with the drill that proves each stage. Section 16 lists the decisions that remain.

## 1. Aspiration and principle

The user, 2026-12-12: while an order is processed through to completion, involve a person as little as possible, and design the architecture ambitiously for that. Their example: even under the strictest write rule, a blocked AI should open another line and work out by itself how to reach the goal, and not stop and wait.

The principle this design follows:

> A person sets the goal and the rules before work, and samples the results after it. During the work, a person is the last resort.

Three consequences shape everything below:

1. **Strict rules, enforced by the service.** With nobody watching, the rules are the only protection. They are checked by code and by walls, never by asking the executor to behave.
2. **Every block has a way out that does not need a person.** The service tries the ways out in a fixed order (the ladder, section 8) and reaches a person only when they are exhausted or the matter is on the floor (section 12).
3. **Every time a person is reached, the product has a defect to fix.** The escalation is turned into a rule, a check or a piece of project knowledge, so that the same question is not asked twice (section 11).

## 2. Where the product is today

Verified in the code and the spec on this branch (`ec7cacd`):

| Fact | Where |
|---|---|
| An order is one line. A refused write reaches the executor as an error. The executor may work around it inside the same call (unrecorded) or the order stops for a person. There is no side line. | `src/engine/engine.ts`, `publish`, `applyExecute` |
| The only kind of authorization is a person's approval of each revision. | `src/core/contracts.ts`, `Authorization.policy: 'explicit_approval'`; `src/service/decisions.ts`, `grantRevision` |
| The spec foresees more: "The initial pilot uses explicit per-order approval. A project can later pre-authorize bounded work through the same authorization record." | `docs/vigivela-implementation-spec.md`, Versioned records |
| Five decisions stop an order for a person: `answer_question`, `approve_revision`, `approve_change`, `judge_criteria`, `resolve_block`. `waiting_for_executor` and `waiting_for_retry` also resume only on a person's `retry`. | `PendingDecision`; KB `decisions/engine-and-acceptance`, D7 |
| Every caller on the service socket is recorded as `person:<requester>`, and the requester name is a string the client supplies. Nothing tells a person from an executor that runs as the same OS user. | `src/service/decisions.ts`, `handleDecision`; `src/cli/main.ts`; socket mode `0600` in `src/service/server.ts` |
| The write rule guards only the mediated `publish`. A real coding agent edits files directly. | `src/engine/engine.ts`, `publish`; todo of `2026-12-12-acceptance-check-hardening`, Open items C |
| No real executor is connected. The scripted test executor stands in. | plan §3 not started |
| `stopConditions` are stored and never evaluated. | Open items C |
| The PRD already measures the aim: "Autonomous delivery rate: among comparable pre-authorized orders, the share that pass without human rescue." It also sets a limit: "Increased permissions or budget and relaxed criteria require independent authorization." | `docs/vigivela-PRD.md`, R10 and metrics |

What is already in place and carries the design: one transition function with state versions; immutable approved revisions; claims and fences; write intents; reviews as evidence; checks the owner accepts by digest and the executor cannot change; standing checks; baselines; one closure report; usage counted per call. Autonomy needs all of these more, not less.

## 3. What professional teams do

Read on 2026-12-12 from the publishers' own pages unless marked secondary. Each row ends with the rule this design takes from it.

| Team | Practice | Rule taken |
|---|---|---|
| Anthropic, Claude Code auto mode | A blocked action comes back with the reason; the agent "shouldn't halt and wait for input; it should recover and try a safer approach", and must not route around the block. "3 consecutive denials or 20 total" stop the session for a person; a headless run is terminated. | Ladder rung 1 and its caps |
| same | The classifier that judges an action sees the user's messages and the tool calls. The agent's own text and the tool outputs are stripped "so the agent can't talk the classifier into making a bad call", and against injected text. Its measured miss rate on real overeager actions is 17%. | The arbiter is blind to the worker's prose. A judge is one layer, never the only one. |
| Anthropic, harness design for long-running apps | Planner, generator, evaluator. "Agents reliably skew positive when grading their own work", so the evaluator is separate. Before each sprint the generator and the evaluator agree what "done" is. "Every component in a harness encodes an assumption about what the model can't do on its own", so components are removed when they stop carrying load. | Evaluator role; contract before work; every gate has a mode that can be turned down |
| Stripe, Minions | One instruction ends in a pull request "with no interaction in between". Runs happen on devboxes "isolated from production resources and the internet, so we can run minions ... without human permission checks". Blueprints mix fixed code steps with agent steps. "At most two rounds of CI", then the branch goes back to a person. | Walls replace asking. Fixed steps stay code. Bounded rounds. |
| OpenAI, harness engineering | "Humans steer. Agents execute." Invariants are "enforced mechanically via custom linters and structural tests". "When the agent struggles, we treat it as a signal: identify what is missing—tools, guardrails, documentation" and put it into the repository. Review is "agent-to-agent"; the agent can "escalate to a human only when judgment is required". | Rules in code. Escalations become rules. |
| StrongDM, software factory (secondary: Simon Willison) | Scenarios are kept outside the codebase as a holdout after agents wrote code that only satisfied the visible tests. | Holdout checks the worker cannot read |
| Claude Code team, verification (secondary summaries; analysed in `tasks/2026-12-12-acceptance-check-hardening`) | A change cannot modify the check that judges it. After three failed rounds a person is brought in. Flaky tests are deleted, not retried. | Already in the product (command checks); round cap |

None of these teams removed the person. Stripe's people review the result; OpenAI warns its result "should not be assumed to generalize without similar investment"; StrongDM's no-review stance is criticised for security software. The design keeps a floor (section 12) and measures its own judges (section 10).

## 4. The design on one page

```
 person: goal                    owner: rules (checks + policy), accepted once by digest
     │                                           │
     ▼                                           ▼
  intake ──► contract ──► admission ──► work in walls ──► import ──► review ──► close ──► report
            (worker and    (rules, then   (isolated copy,   (strict    (tools,     │        (what the system
             evaluator      arbiter)       no control        scope)     commands,   │         decided itself)
             agree)                        channel)                     evaluator)  │
                 ▲               ▲               │                │          │      ▼
                 │               │               └──── block ─────┴──────────┘   sample audit by a person
                 │               │                       │
                 │               │              ladder: 1 recover in place
                 │               └───────────────────── 3 arbiter ◄── 2 resolution line
                 │                                       │
                 └── escalations become rules ◄── 4 person (with a ready brief)
```

A person appears in four places only: before work (goal, rules), at the floor (section 12), when the ladder is exhausted, and after delivery (sampled audit).

The parts:

- **Walls** (section 5). Work happens in an isolated copy that cannot reach the service, its state or the person's credentials. Only the service writes into the project, by importing what the agreement allows.
- **Strict scope** (section 5.2). The executor's changes are imported only inside the deliverables the agreement lists. This is option C of the earlier discussion.
- **The owner's rules** (section 6). A policy file the owner accepts by digest, like the checks file. It says what the system may decide by itself and where the limits are.
- **Four roles** (section 7). Worker, evaluator, arbiter, resolver. The one that does the work never judges it and never authorizes itself.
- **Gates and the ladder** (section 8). Each point where an order stops for a person today becomes a gate with a mode: `person`, `shadow` or `auto`.
- **Contract before work** (section 9). Worker and evaluator agree on what is due and how it is checked; rules admit it.
- **Acceptance without a person** (section 10). Tools and commands first, the evaluator for what they cannot check, holdout checks, canaries, sampled audits.
- **Records and learning** (section 11). The report says what the system decided by itself. Escalations and audit findings become proposed rules.

## 5. Foundations

### 5.1 Walls: isolated work, import-only writes

Requirement. An executor process (and everything it starts) runs in an environment where:

1. the project is a **work copy** made for the claim, not the project itself;
2. the service's runtime directory (socket), state directory (database) and the user's credential stores are not present;
3. the network reaches only what the executor needs (the model provider's endpoints; an allow list in the policy);
4. every process is inside one containment unit that the service can end as a whole.

After the call ends, the service **imports**: it compares the work copy with the manifest it took when it made the copy, and writes the allowed changes into the project through the existing path (write intent → atomic write → artifact record). The executor never writes into the project.

What this closes, by construction:

| Open item (acceptance-hardening todo, C) | Closed by |
|---|---|
| (a) An executor running as the person can run `vigivela approve` or `vigivela checks accept` | The socket is not in the environment (5.3 adds a second layer) |
| (b) Writes that bypass the mediated `publish` | There is no other way into the project than the import |
| (d) A check or executor process that leaves its process group | The containment unit is ended as a whole |
| (c) Secrets in stored command output | Partly: the environment holds no credentials. Redaction of stored output stays a separate rule (section 13) |

Check commands and the evaluator run behind the same walls, with the project mounted read-only and a scratch directory.

Mechanism. To be chosen by a spike before stage 1 (section 15). Candidates on Linux: `bubblewrap` (present on the development machine as 0.6.1, unprivileged user namespaces enabled), a user-level systemd scope with sandboxing properties, a container. On macOS: the system sandbox. The spike answers: does it need root or a daemon; does it hide the paths in item 2; can the network be limited; does ending it end every process; does the compiled executable start it without a new dependency; what does a work copy of a large project cost (reflink copy, Git worktree, plain copy). The adapter rule in the spec stays: "Expose only capabilities the adapter can enforce."

Chosen on 2026-12-12: bubblewrap. The spike's answers are in `tasks/2026-12-12-isolated-work-and-import/spike/results.md`, and the wall as built is in the specification (Walls, under Execution and recovery). Not tried: macOS, and a system that forbids unprivileged user namespaces; there the service reports that it has no wall and starts no executor process or check command.

Decided by the user on 2026-12-12, after a real agent was tried behind three kinds of wall on Linux and on a Mac (`tasks/2026-12-12-real-agent-wall-spike/spike/results.md`; U7 and U9 in section 16):

- **The engine of the wall becomes Anthropic's sandbox runtime on every platform**, behind the wall interface that exists, at a pinned version. It confined the whole agent on both systems with the same settings and limits the network by a list of domains; this project's wall cannot run on a Mac and has no such list. This project's bubblewrap wall stays in force until the sandbox runtime passes the wall drills of stage 1 from the compiled program (stage 1b, section 15). It is taken out only then.
- **What must be denied is listed and tested.** The sandbox runtime shows everything that is not denied, where this project's wall shows only what is listed. The state directory, the runtime directory and the user's credential stores are on its deny list, and the wall drills prove each.
- **Known and accepted for now**: with the whole agent inside the wall, the agent's own login is inside too, and whatever the agent runs can read it; the sandbox runtime is at an early version, so it is pinned, wrapped, and the drills are run again before every upgrade.
- **The model key never enters the wall.** For the model API route the service makes the model calls outside the wall, and the commands the model asks for run inside with no network at all. A coding agent that brings its own loop runs inside as a whole, with the model provider's domain as the only one allowed.

Fast feedback. The import is the wall. For an agent that edits files itself, the adapter also configures the agent's own permission rules to the deliverables, so that the agent learns of a refusal at once and not after the call. That layer is advisory: the import decides.

The model API route needs no work copy for file writes: its tool actions already go through the service. Commands it asks to run use the same walls.

### 5.2 Strict scope at import

Rule. A changed file is imported only if a deliverable of the approved revision covers it (the deliverable is the file or a directory above it; comparison as the write guard compares today: case folded, links followed).

- A change outside the deliverables is **left out** and recorded on the attempt with path and digest. It is a block event (section 8.3, `out_of_scope`).
- The review runs on what was imported. If the criteria pass without the left-out files, they were not needed (caches, lock files, stray output), and the report lists them. If the criteria fail, the reason returned to the worker names the left-out files, and the ladder applies.
- A file a check rests on stays protected as today: it is imported only when the revision lists it, and a revision that lists one is on the floor (section 12).
- Today's second guard step stays too: a path under the `appliesTo` of a standing check **as accepted now** is left out when the revision does not carry that check. The owner can accept a new standing check after a revision was approved; the import must not write where that check applies. Both cases are `protected` blocks.

What the import reads. The service runs outside the walls and reads a directory the executor controlled, so it treats every entry as hostile:

- Only regular files are imported. Each is examined without following links (`lstat`, open with no-follow) and read once into the digest that is written. A symbolic link, a hard link to a file outside the work copy, a device, a socket or a named pipe is left out and recorded. Otherwise a link in the work copy that points at a host file would carry that file's content into a deliverable.
- A deletion is a change: it is applied only when a deliverable covers the path, and never to a protected path. A rename is a deletion and a creation.
- Of a file's mode, only the executable bit is carried over, and the attempt records it. Ownership and other bits are ignored.
- A size limit per file and per import applies (policy `import.maxBytes`); what exceeds it is left out and recorded.

Why leave out and not reject the whole candidate: incidental files are common, and the checks decide whether the result stands. Assumption: the agreed criteria notice a candidate that is broken without a left-out file. Falsified by: an audit or observation that finds a delivered result broken for want of a left-out file; then switch the default to rejecting the candidate (policy `import.outOfScope`).

### 5.3 Who is calling

Layer 1 is the wall: an executor cannot open the socket. Layer 2: every request that carries authority (decisions, `checks accept`, `policy accept`, revoke) must present a control token that the service writes to its state directory with mode `0600` when it starts; the CLI and the plugin read it. A process behind the walls cannot. The service records on each decision which interface it came from; the requester name stays what it is today, a label the client supplies.

Both layers rest on the same thing: the executor cannot read files outside its walls. They are two checks of one barrier, not two barriers. A barrier of a different kind is to run executors as a separate OS user, which the first deployment (one OS user, no root) does not have. The stage 0 spike reports what that would cost, so that the owner of a machine where it is possible can choose it.

A coding agent in the person's own interactive session, using the plugin, acts for that person; that is the person's delegation, not an executor. Accepting checks or a policy keeps today's interactive confirmation in a terminal.

## 6. The owner's rules

A file in the project, `.vigivela/policy.json`, handled exactly like the checks file: validated field by field, in force only after `vigivela policy accept --digest <sha256>`, kept by the service as its own copy (`project_policy_sets`), protected from the executor because it lies under `.vigivela`. `vigivela policy` shows the accepted policy and the file as it is now.

With no accepted policy every gate is `person`. That is today's behaviour, so nothing changes for a project until its owner accepts a policy.

A project that has no rules of its own gets the basic, general set that ships with Vigivela: a starting policy and general checks (decided by the user on 2026-12-12, U11). Rules the project has take the place of that set. How the set comes into force for a project, given item 1 of the floor (section 12), and what a check can be that ships with the product and not with the project, are settled when stage 3 is designed.

With no wall in force every gate is `person` too, whatever the policy says (decided by the user on 2026-12-12, U8). A wall is what lets the system decide without asking; where the service runs with the wall switched off, or cannot build one, it asks.

Illustrative shape (field names are for the implementation to settle):

```json
{
  "version": 1,
  "gates": { "clarify": "auto", "start": "shadow", "change": "auto", "accept": "shadow", "unblock": "auto", "resume": "auto" },
  "admission": [
    { "id": "small-change", "writes": ["src", "test", "docs"], "capabilities": ["workspace.write"], "maxTokens": 400000, "maxAttempts": 4 }
  ],
  "change": { "widenWithin": ["src", "test", "docs"], "maxWidenings": 3, "maxRequests": 6 },
  "ceilings": { "orderTokens": 600000, "dailyTokens": 3000000, "ordersPerDay": 20 },
  "limits": {
    "refusalsInARow": 3, "refusalsPerAttempt": 20,
    "negotiationRounds": 3, "reviewRounds": 3,
    "resolutionRuns": 2, "resolutionShare": 0.2,
    "budgetExtension": { "times": 1, "factor": 0.5 },
    "resumeAttempts": 6, "resumeMaxWaitHours": 24
  },
  "acceptance": { "evaluatorMayJudge": true, "evaluatorMayRun": true, "auditSample": 0.2 },
  "import": { "outOfScope": "leave_out", "maxBytes": 50000000 },
  "network": { "allow": [] },
  "externalEffects": [],
  "alsoAsk": []
}
```

- **`gates`** sets the mode of each gate (section 8.1).
- **`admission`** lists the kinds of order that may start without a person: where they may write, which capabilities, how much they may spend. An order outside every entry needs a person to start.
- **`change`** bounds the one kind of change the system may make to an agreement by itself (the **autonomous change**, section 8.4): how far the deliverables may widen, how often, and how many requests an order may make in all.
- **`ceilings`** are required. A policy with a gate in `auto` and no ceiling for an order, a day and the number of orders a day is refused at `policy accept`. Every call the system makes for an order (worker, evaluator, arbiter, resolver, canaries) counts against them.
- **`limits`** are the caps of the ladder. Counters are kept per order across its revisions and are never reset by a person's `retry`; that decision grants one further round (one attempt and its review) and nothing else.
- **`externalEffects`** names the classes of effect outside the project (publishing, sending, deploying) that an admitted order may cause. It is empty by default: such an effect then needs a person.
- **`alsoAsk`** adds matters that always go to a person. The floor (section 12) is in code; no field of a policy removes an item of it.

Order of evaluation for any gate decision: (1) the floor, in code → person; (2) the policy's rules, in code → allow, deny or undecided; (3) for what is undecided and the gate is `auto`, the arbiter; (4) the arbiter says `escalate`, answers out of shape, or is unavailable → person. Rules decide what rules can decide; a model is asked only for the remainder.

## 7. Roles

Four roles, each a separate call through the adapter boundary with its own purpose, input shape and context. They may use the same provider; they never share a conversation.

| Role | Purpose value | Does | Reads | Cannot |
|---|---|---|---|---|
| Worker | `intake`, `execute` (exist) | Drafts the contract; produces the candidate | Request, agreement, project context, prior review, prior resolution | Reach the service; write outside its work copy; see holdout checks |
| Evaluator | `negotiate`, `judge` (new) | Reviews a draft contract before work; judges the criteria tools cannot check by exercising the result | Request, contract, the candidate behind walls, service evidence | Edit the candidate; see the worker's summary |
| Arbiter | `arbitrate` (new) | Decides a gate that the rules leave open: `allow`, `deny` or `escalate`, naming the rules it applied | The person's original request; the paths the agreement lists; the structure of the proposed change (paths added, IDs and check kinds of criteria added, numbers); the applicable rules; facts the service recorded (paths left out, criteria that failed, usage) | See any text the worker or the resolver wrote, including descriptions and criterion wording; see tool output or file content; act |
| Resolver | `resolve` (new) | Works on a block the worker could not get past: finds another approach, proposes a change to the agreement, or reports that the goal cannot be reached under the rules | Block records, agreement, review evidence, a read-only copy of the project with the candidate | Write to the project; decide |

Two rules of construction, in the spirit of `ProposedCriterion` (which has no field for a command):

- **The arbiter's request type has no field for text an executor wrote.** A proposed change reaches it as structure only: paths, identifiers, check kinds and numbers. The wording of an added criterion, a deliverable's description and the resolver's reasons never reach it; they go to the evaluator (which must read them to judge them, section 9), to the record and to a person's brief. The only free text the arbiter reads is the person's own request and the owner's rules.
- **The worker's request type has no field for a holdout check's content or output** (section 10.3).
- **What an executor writes about its own work is a claim, never a control.** Who judges a criterion, whether a question is for a person and whether a change is on the floor are decided from structure the service computes, not from a label the worker set (sections 8.3, 9, 12).

The roles are components that encode an assumption about what a model cannot do alone. Each has a mode or a cap in the policy, so that it can be turned down when measurements show it no longer carries load (section 11.3).

## 8. Gates and the ladder

### 8.1 Gates

Each place where an order waits for a person today becomes a gate:

| Gate | Today | In this design, mode `auto` |
|---|---|---|
| `clarify` | `answer_question` waits for a reply | Answered from project knowledge; else the resolver researches the project; else the reversible default is taken and recorded as an assumption in the report. What the answer may do is bounded by the other gates: an answer that would alter the agreement beyond an autonomous change (section 8.4) reaches a person. |
| `start` | `approve_revision` waits for approval | Admitted when worker and evaluator agree on the contract and an admission rule covers it (section 9) |
| `change` | `approve_change` waits for approval | An autonomous change (section 8.4) is decided by rules, then the arbiter. Every other change reaches a person. |
| `accept` | `judge_criteria` waits for a judgment | The evaluator judges what tools cannot check (section 10) |
| `unblock` | `resolve_block` waits for `retry` or `fail` | The ladder; one extension of budget inside the ceiling, as a new revision |
| `resume` | `waiting_for_executor`, `waiting_for_retry` wait for `retry` | Retried by the service with a growing delay, at most `resumeAttempts` times and `resumeMaxWaitHours` in all; a quota wait resumes when the quota window ends. A missing login reaches a person. |

Modes:

- **`person`**: as today.
- **`shadow`**: the system reaches its decision and records it; the person still decides. Agreement and disagreement are counted. This is proposal 7 of the acceptance-hardening task (an observe mode for a new check), applied to every gate.
- **`auto`**: the system decides and records; the person sees it in the report and in sampled audits.

### 8.2 The ladder

Every block goes up the same ladder. A rung is tried only when the one below is exhausted.

| Rung | What happens | Cap (policy `limits`) |
|---|---|---|
| 0 Prevent | The contract is agreed before work (section 9), so scope and criteria are right more often. | `negotiationRounds` |
| 1 Recover in place | The worker is told what was refused and why, with the instruction to reach the goal another way inside the agreement and not to route around the rule. Within a call this is the refusal itself; across calls it is the return reason of the next attempt. | `refusalsInARow` (3), `refusalsPerAttempt` (20): the service then ends the call |
| 2 Resolution line | The service starts a resolver on the block. It returns one of: an **approach** inside the agreement (handed to the next attempt), a **change** to the agreement (an autonomous change goes to rung 3, any other to rung 4), or **impossible** with the options it sees (to rung 4). | `resolutionRuns` (2) per order; `resolutionShare` (20%) of the order's token budget |
| 3 Arbiter | Floor → rules → arbiter decide an autonomous change. Allowed: the next revision is authorized under the policy and work continues. Denied: back to the worker with the reason. | `change.maxWidenings` widenings allowed and `change.maxRequests` requests made, per order; `budgetExtension.times` extensions |
| 4 Person | The order waits with a **brief**: the block, what each rung tried, the options, the recommended option and the one command for each. | — |

When a cap of a rung is reached, the block moves to the next rung. Work resumes whenever a rung succeeds, but the counters persist for the order, so an order ends in a bounded number of steps: at most `reviewRounds` reviews, `resolutionRuns` resolutions and `change.maxRequests` change requests, then a person.

The resolver is the "other line" of the aspiration. It is a separate call with fresh context and read-only access. In the first version it runs after the blocked call has ended, so only one line acts on an order at a time (the claim rules stay as they are). Running it beside a worker that continues other parts is a later optimisation, to be justified by measured waiting time.

After rung 4 the escalation is recorded as an improvement candidate (section 11.2).

### 8.3 Kinds of block

| Kind | Raised when | First rung | Floor |
|---|---|---|---|
| `out_of_scope` | Import left out a change and the criteria then failed | 1 | — |
| `protected` | A change touched what a check rests on, `.vigivela`, or a path under a standing check the revision does not carry | 1, then 2; a change that would list it → 4 | Yes |
| `no_progress` | Two reviews in a row with no newly passing criterion and the same failures | 2 | — |
| `needs_decision` | The worker returns `needsDecision`, with a category from a fixed list (`fact_about_project`, `choice_within_agreement`, `change_to_agreement`, `permission_or_cost`, `other`), validated at the boundary | `fact_about_project`, `choice_within_agreement`: 2 (gate `clarify`). The rest, an unknown category or none: 4 | Yes for those |
| `unverified` | A criterion could not be checked (command not accepted any more, unstable runs disagree, file changed during the run) | Review again once; then 2 | If the accepted checks changed |
| `rounds` | `reviewRounds` reached | 2 if a resolution run is left, else 4 | — |
| `limits` | Attempts or tokens exhausted | 3 (one extension inside the ceiling, only when the last review gained a criterion) | Above the ceiling |
| `unavailable` | Executor offline, quota, login | Gate `resume`; at its caps, 4 | Login; billing source |
| `ambiguous_effect` | A write whose outcome cannot be established after a restart | 4 (spec: "An ambiguous result waits for a person") | Yes |
| `stop_condition` | A stop condition of the agreement is met (they are evaluated from now on) | 4. A person's `retry` is their override for one further round, recorded as such; the condition is not evaluated again in that round. | Yes: the person wrote it to be stopped |

The category of a `needsDecision` only routes the question. It grants nothing: whatever the answer leads to still passes the `change` gate and the floor, which look at the structure of the change and not at the label.

### 8.4 The autonomous change

The one change to an agreement that the system may decide without a person. It is defined by structure, so code can tell it from every other change:

- `deliverables`: the new list contains every old entry unchanged, and each added path lies inside `change.widenWithin`;
- `criteria`: every old criterion is present and identical in its ID, wording and check; criteria may be added; standing checks attach as today;
- `budget`: unchanged, or raised once by `budgetExtension` and still inside `ceilings.orderTokens`;
- every other field (`goal`, `scope`, `constraints`, `requiredCapabilities`, `stopConditions`, `impactStudy`) is identical.

Anything else is a change for a person: rewording or removing a criterion, replacing a check by another kind, dropping a stop condition, narrowing or rewording the goal. The system can add obligations and room to work; it cannot take an obligation away.

An allowed autonomous change is a new revision with its own authorization (`policy: 'standing_policy'`), as an approved change is today. The approved revision before it stays immutable and is marked superseded; attempt and token limits count across the revisions. The evaluator reviews the wording of added criteria against the original request, as at negotiation.

## 9. Contract before work

Replaces the `start` stop where the policy admits it.

1. **Draft.** Intake proposes the work order as today. Standing checks attach and the baseline is taken as today.
2. **Negotiate.** The evaluator reviews the draft against the original request and answers `agree` or a list of objections, each naming a field and what it must say. It checks that: every part of the request is covered by a criterion; every criterion can be checked by a tool, a registered command or a procedure the evaluator can carry out; the deliverables are the smallest set that serves the goal; the baseline does not already satisfy every criterion (an order with nothing left to prove is not admitted by rules). The worker revises. At most `negotiationRounds`.
3. **Who judges each criterion.** For a criterion tools cannot check, the worker's instructions are a proposal. The evaluator writes the procedure it will carry out, and that procedure is frozen with the revision. Where it can, it runs the procedure on the project as it is: a procedure that already passes proves nothing and draws an objection, as an already-passing tool criterion does today. A criterion is marked as needing a person when a policy rule says so (a device, an effect outside the project), when the evaluator says it cannot judge it, or when the worker says so. The worker can add that mark and cannot keep it off.
4. **Admit.** In code: the floor; then an `admission` entry must cover the deliverables, capabilities and budget, inside the ceilings. If covered and the gate is `auto`, the revision is authorized with `policy: 'standing_policy'`, naming the policy digest, the rule and the evaluator's agreement. Otherwise a person approves, as today, and sees the evaluator's remaining objections.

The original request is the anchor of every later decision: the evaluator and the arbiter always receive the person's words, not only the contract derived from them.

An autonomous change during work (section 8.4) passes the same admission, and its standing checks attach as today.

## 10. Acceptance without a person

### 10.1 Order of evidence

1. Tool criteria and registered commands, run by the service (as today).
2. Criteria only a judgment can settle (`check.kind: 'human'` today): the evaluator carries out the procedure frozen at negotiation (section 9) on the candidate behind walls and returns, per criterion, `pass`, `fail` or `cannot_judge` with evidence references. `cannot_judge` stays `pending` for a person; so does any criterion marked as needing a person or a device (the pilot's iPhone observation is one).
3. The review records who judged each criterion (`reviewer`: the service, `evaluator:<adapter>:<model>`, or a person). The evaluator never sees the worker's summary.

Two limits on the evaluator's word:

- **The candidate is untrusted input.** Comments, file names and documents in it may be written to steer a reader. The evaluator's instructions say so, and its verdict alone never closes an order in `auto`: a `pass` counts only when it cites a run the service recorded (a command the evaluator caused behind the walls, with exit status and output digest, as command checks are recorded today). A `pass` from reading alone is recorded as `pending`.
- **Running the candidate is a granted capability.** The spec says the only project content the service executes is an accepted check's command. Letting the evaluator run what the worker produced extends that, so it happens only where the accepted policy sets `acceptance.evaluatorMayRun`, and only behind the walls (section 14.1).

### 10.2 Measuring the judges

A judge that nobody checks drifts. Three measures, all built on records that exist:

- **Sampled audit.** A share (`acceptance.auditSample`) of orders closed without a person is marked for a person to look at afterwards. What they find is recorded with `order.observe` as a missed defect or a false rejection, as today. The share goes down as agreement accumulates and up after a miss.
- **Canaries.** Known-bad candidates with known answers are run through the checks and the evaluator: at every change of evaluator model, policy or checks, and on a schedule, inside `ceilings.dailyTokens`. The cases come free from the product's own history: every first delivery that a review rejected is a labelled bad case, and every recorded missed defect is another. The set also holds cases built to steer the evaluator (a defective candidate whose files tell the reader to pass it). When a known-bad case is accepted, the `accept` gate goes back to `person` for the project, and returns to `auto` only when the owner accepts a policy again after the cause is fixed. The `accept` gate cannot leave `shadow` before the steering cases exist and are rejected. This is proposal 9 of the acceptance-hardening task.
- **Shadow agreement.** While a gate is in `shadow`, each decision of the system is compared with the person's.

### 10.3 Holdout checks

A registered check can be marked `hidden`. Its files are left out of the worker's work copy, and when it fails the worker receives the check's name and what passing shows, never the command output. The worker then cannot write to the check; it can only meet what the check describes. The evaluator and the service see everything.

## 11. Records, learning and the dial

### 11.1 What is recorded

- **Block**: kind, the attempt, the facts (paths, digests, criteria), the highest rung reached, how it ended.
- **Resolution**: the resolver call, its outcome kind, usage, evidence references.
- **System decision**: gate, decider (`rule`, `arbiter:<adapter>:<model>`, `evaluator:…`), the policy digest and rule IDs, the input digest, verdict, reason, mode (`shadow` or `auto`).
- **Authorization** gains `policy: 'standing_policy'` beside `'explicit_approval'`, with the policy digest and rule.
- **Interventions** tell a person from the system by `actor`, and the summary counts them apart.
- **Usage** gains the phases `negotiation`, `evaluation`, `arbitration`, `resolution`; they count against the order's budget.

The delivery report gains an `autonomy` part: the decisions the system took, the blocks and how far up the ladder each went, the changes left out at import, the assumptions taken at `clarify`, and a line on **how each criterion was verified** (tool, command, evaluator, person, none). The last item is proposal 6 of the acceptance-hardening task. A report stored before this reads `autonomy: null`.

Metrics, per project and per kind of order: autonomous delivery rate (succeeded with no person between submission and closure); escalations per gate; rung distribution; shadow agreement; audit miss rate; the share of tokens spent on negotiation, evaluation, arbitration and resolution.

### 11.2 Escalations become rules

Each time a person is reached, the service records an **improvement candidate**: the gate, the block, the person's decision. `vigivela improve` shows proposed changes drawn from them: a policy rule, a check, a piece of project knowledge. Each proposal comes with a replay: how many past escalations the rule would have decided as the person did, and how many differently. The owner accepts a proposal the way they accept a policy, by digest. An answered clarification is offered as project knowledge, so that intake finds it next time.

The system never changes its own rules. PRD R10 requires independent authorization for more permission, more budget or relaxed criteria. Relaxed criteria stay with a person in every case (section 12). For more room to write and more budget, this design proposes that the owner's accepted policy is that authorization, given once in advance and bounded by `change` and `ceilings`. That reading of R10 is the user's to accept (U5); until they do, widening and extension stay on `person`.

### 11.3 The dial

Each gate's mode is a setting, and each role has a cap. The system proposes to move a gate from `shadow` to `auto` when the recorded agreement is high enough (thresholds in the policy), and proposes to move it back after a canary or audit miss. Moving forward is the owner's acceptance; moving back is immediate.

## 12. The floor

Matters that reach a person whatever the policy says. They are in code, they are decided from structure the service computes, and no field of a policy removes one.

1. Accepting or changing the checks or the policy.
2. Any change to an agreement that is not an autonomous change (section 8.4): the goal, scope, constraints, capabilities, stop conditions or impact study; any edit or removal of an existing criterion; removing or narrowing a deliverable.
3. Spending above a ceiling; a change of billing source.
4. A capability the policy does not grant; a network destination outside the allow list.
5. A deliverable that is something a check rests on, or the project's `.vigivela` directory; a path under a standing check the revision does not carry.
6. A login or credential.
7. A stop condition of the agreement that is met.
8. A criterion marked as needing a person or a device, and one the evaluator cannot judge.
9. An effect whose outcome cannot be established (spec: "An ambiguous result waits for a person").

Closed unless the owner opens it, which is a different thing from the floor: an effect outside the project that cannot be undone (publishing, sending, paying, deploying) needs a person unless the accepted policy names that class in `externalEffects`.

Item 2 means an order whose criterion turns out to be wrong waits for a person. Rung 0 is there to make that rare.

## 13. Threats

| Threat | Answer |
|---|---|
| The worker approves itself or accepts its own checks | Walls; control token (5.1, 5.3) |
| The worker writes where it should not | Import-only writes; strict scope (5.1, 5.2) |
| The worker talks a judge into a decision | The arbiter's input carries structure only, no text an executor wrote; the evaluator does not see the worker's summary (7) |
| The worker words a change so that it looks harmless | What the system may change is defined by structure (8.4); wording is not consulted. Everything else is on the floor. |
| The worker labels its way past a person (a missing "needs a person" mark, a mild question category) | Labels only route. The mark can be added by rules and the evaluator and not kept off by the worker; whatever a question leads to still passes the `change` gate and the floor (8.3, 9) |
| Text in project files or tool output steers a judge | The arbiter reads no tool output and no file content. The evaluator must read the candidate: its `pass` counts only with a run the service recorded, steering cases are among the canaries, and `accept` stays in `shadow` until they are rejected (10) |
| A link or special file in the work copy pulls host content into the project | Import reads regular files only, without following links (5.2) |
| Worker and judge share a blind spot (same model) | Rules decide first; holdout checks; canaries; sampled audits; different instructions, and a different model where one is configured |
| A loop that spends without progress | Persistent caps on every rung; `no_progress`; resolution share; required ceilings per order, per day and on orders per day; caps on resuming (6, 8) |
| The contract drifts from what the person asked | The original request goes to every judge; coverage is checked at negotiation |
| A lenient evaluator | Canaries from rejected first deliveries; audit; `shadow` before `auto` |
| A policy that is too wide | `shadow` evidence before `auto`; replay on history before a rule is accepted; immediate step back on a miss |
| A check command prints a secret | The environment holds none; stored output ends are still redacted by pattern (to specify with stage 1) |
| A check or worker leaves a process running | The containment unit is ended as a whole |

## 14. Changes by area

New optional fields are additive. Three changes are not, and T3 (section 16) decides before stage 2 whether they stay inside `schemaVersion` 1: `Authorization.policy` is the single literal `'explicit_approval'` today; `UsageSummary.byPhase` is a record keyed by every `UsagePhase`, so a new phase adds a key to a public shape; `InterventionSummary` gains counts. A shipped migration is not edited.

| Area | Change |
|---|---|
| `src/core/contracts.ts` | `Authorization.policy` gains `'standing_policy'` with `policyDigest`, `ruleId`. `UsagePhase` gains four values. `HumanCheck` gains optional `needsPerson`, `procedure` (the evaluator's, frozen at negotiation) and who set each. `RegisteredCheck` gains optional `hidden`. `DeliveryReport` gains `autonomy` (null on stored reports). `PendingDecision` variants gain optional `brief`. |
| `src/executor/adapter.ts` | Purposes `negotiate`, `judge`, `arbitrate`, `resolve`, each with its own request and response type. `ExecutorRequest` for `execute` gains `priorResolution`. The `needsDecision` response gains a `category` from a fixed list, validated at the boundary. The scripted executor learns the new purposes so that every drill stays deterministic. |
| `src/engine/` | Work copy and import replace direct `publish` for agent executors; `publish` stays for the model API route. Block records and the ladder. Negotiation in `draft`, resolution between attempts. `stopConditions` evaluated. Timed resume for `waiting_for_retry` and quota waits. |
| `src/service/` | `policy` and `policy accept` handlers like the checks handlers. Gate evaluation in `decisions.ts`: one function used by every gate (floor → rules → arbiter). Control token. `improve`. |
| `src/store/migrations.ts` | New tables: `project_policy_sets`, `blocks`, `resolutions`, `system_decisions`, `improvement_candidates`, `work_copies`. No rebuild of an existing table. |
| `src/cli/` | `policy`, `policy accept`, `improve`; `status` shows the rung and the brief; `report` prints the autonomy part. |
| Order states | No new state. "Who acts next" (PRD R07) is still a person or the system; negotiation and resolution are steps of `draft` and `running`. |
| `docs/` | PRD, spec and plan amended with the user's agreement (U6); the sentences are listed in 14.1. |

### 14.1 Sentences of the spec and the PRD this design changes

The design does not fit the maintained documents as they stand. Each row is a rule the user is asked to change; none changes without their agreement (AGENTS.md, Product sources).

| Today | Proposed |
|---|---|
| Spec, Versioned records: "The initial pilot uses explicit per-order approval. A project can later pre-authorize bounded work through the same authorization record." | The accepted policy is that pre-authorization: an order an admission rule covers is authorized with `standing_policy`. With no accepted policy, explicit approval stays. |
| Spec, Versioned records: "Changing scope, executor billing source or acceptance criteria opens a new decision", decided by a person (`approve_change`). | An autonomous change (8.4) opens a new decision that rules and the arbiter may take. Every other change stays a person's. |
| PRD R10: "Increased permissions or budget and relaxed criteria require independent authorization." | Relaxed criteria: unchanged, always a person. More room to write and more budget: the owner's accepted policy is the independent authorization, inside `change` and `ceilings` (U5). |
| Spec, One order through the engine: "Ask only questions that change scope, permissions or the result." The person answers. | At `clarify` in `auto`, a question about the project or a choice inside the agreement is answered by research or by the reversible default, recorded as an assumption. Questions that would change the agreement beyond 8.4, permissions or cost stay a person's (U4). |
| Spec, Acceptance: "Missing human or device evidence stays pending." | Unchanged for a criterion marked as needing a person or a device. A criterion only a judgment can settle may be judged by the evaluator where the policy allows it, with a recorded run as evidence (U3). |
| Spec, Project setup: "The only project content the service executes is the command of a check that the project owner accepted." | Also, where the accepted policy grants it, what the evaluator runs behind the walls to exercise a candidate. |
| KB `decisions/engine-and-acceptance`, D7: `waiting_for_retry` and `waiting_for_executor` resume on a person's `retry`. | At `resume` in `auto`, the service retries inside `resumeAttempts` and `resumeMaxWaitHours`. |
| Spec, Execution: writes go through the mediated `publish` guard. | For an executor that edits files itself, writes reach the project only through the import (5.1, 5.2). The guard's two rules apply at import. |

Unchanged and relied on: approved revisions are immutable; one closure report; "An ambiguous result waits for a person"; "Initialization grants no permission to execute project content"; a refused decision records nothing.

## 15. Build order

Each stage is a thin vertical slice that ends in drills in `bun run test`, driven with the scripted executor: no model, no network. Stages 1–3 need no real executor and come before plan §3, as proposals 4 and 5 did.

| Stage | Builds | Drill that proves it |
|---|---|---|
| 0 | The decisions of section 16; the spike on the wall mechanism; spec text | — |
| 1 Walls and import | Work copy, containment, import with strict scope, control token, checks behind walls | A scripted worker writes `a/x` (listed) and `b/y` (not listed): only `a/x` is in the project; the attempt records `b/y` as left out. A link in the work copy that points at a file outside it is left out, and that file's content is nowhere in the project. A deletion outside the deliverables is not applied. A path under a standing check accepted after the approval is left out. A worker process that runs `vigivela approve` gets nothing and records nothing. A process the worker leaves behind is gone when the call returns. A check command cannot write into the project. |
| 1b The wall's engine | The sandbox runtime behind the wall interface, at a pinned version, with the deny list of section 5.1. Beside stages 2 and 3, before stage 4. | Every wall drill of stage 1 passes with the sandbox runtime as the engine, started from the compiled program, on Linux and on a Mac. Until then this project's wall stays. |
| 2 Ladder without a model | Block records, rung 1 and its caps, `no_progress`, review-round cap, timed resume, `stopConditions`, the brief, the report's autonomy part | Strict scope, no person: the first attempt writes out of scope and fails a criterion; the second reaches the goal inside the scope; the order closes with no person and the report shows one block ended at rung 1. Three refusals in a row end a call. A retryable failure resumes by itself and stops at its caps. A person's `retry` after the caps grants one round and no more. A `needsDecision` with an unknown category waits for a person. |
| 3 Policy and rules | Policy file and acceptance, gate modes, admission and autonomous change by rules alone, `standing_policy`, ceilings, `shadow` records | An order an admission rule covers starts without approval; one outside it waits. A policy with an `auto` gate and no ceilings is refused. A widening inside `change.widenWithin` becomes a new revision with its standing checks and its own authorization, and the earlier revision is unchanged. A proposal that rewords one existing criterion, or drops a stop condition, waits for a person. One that lists a protected file waits for a person. An order that would pass a ceiling waits. In `shadow` the person decides and the system's decision is counted. With no accepted policy every drill of phase 2 passes unchanged. |
| 4 Real executors (plan §3) | Claude Code and the model API behind the walls | Plan §3 gate, plus: the live agent's out-of-scope edit is left out. |
| 5 Judging roles | Evaluator (negotiate, judge), arbiter, resolver; holdout checks; canaries; sampled audit | Contract tests: the arbiter request has no field for text an executor wrote. A scripted resolver's approach lets the next attempt pass. An evaluator `pass` without a recorded run is stored as `pending`. A known-bad case that is accepted switches `accept` to `person`. A hidden check's files are absent from the work copy. |
| 6 Learning | Improvement candidates, replay, `improve`, dial proposals, metrics | An escalation produces a proposed rule; after acceptance the same situation is decided without a person. |

Stage 5's roles go live in `shadow` first.

Two additions decided by the user on 2026-12-12 (section 16). After stage 6 comes a further stage, **next work**: follow-on orders found from the report of a closed order and admitted by the owner's rules; it is designed when stage 6 is done (U12). And the assumption of section 10 with the least evidence behind it is tested early, not in stage 5: an AI judge is given, blind, the known-bad cases this project already has, mixed with clean ones, and the bad ones it lets through are counted (U13).

## 16. Decisions

Decided by the user on 2026-12-12: every row of the table below as recommended ("好都先照建議做").

For the user (each with the recommended default):

| # | Question | Recommended |
|---|---|---|
| U1 | How much does the system decide on the first day of a project? | A balanced starting policy: `clarify`, `change`, `unblock`, `resume` in `auto`; `start` and `accept` in `shadow` for the first ten orders, then proposed for `auto` on the evidence. |
| U2 | Is the floor of section 12 the right list? | Yes as written. |
| U3 | May the evaluator stand in for a person's judgment, with the person sampling afterwards? | Yes, with a recorded run behind each `pass`; sample one closed order in five at first. |
| U4 | At `clarify`, may the system take the reversible default and record the assumption? | Yes, for questions about the project and choices inside the agreement. |
| U5 | May the rules the owner accepted in advance stand as the "independent authorization" of PRD R10 for more room to write and more budget, inside the bounds of the policy? Relaxed criteria stay with a person either way. | Yes. Without it, widening and extension wait for a person and the ladder ends at rung 2. |
| U6 | Build in the order of section 15, and amend the PRD, spec and plan as listed in 14.1? | Yes. This replaces the earlier question of which recorded item to do next. |

Decided by the user on 2026-12-12 after the real-agent experiment ("好採用你的建議"), each as recommended:

| # | Question | Decided |
|---|---|---|
| U7 | What is the engine of the wall? | Anthropic's sandbox runtime on every platform, pinned, behind the wall interface. This project's wall stays until the sandbox runtime passes the stage 1 wall drills from the compiled program (section 5.1, stage 1b). |
| U8 | May a gate be `auto` where no wall is in force? | No. With the wall off or unavailable every gate is `person` (section 6). |
| U9 | Where is the model called when an API key is used? | By the service, outside the wall. The commands run inside with no network. The key never enters the wall (section 5.1). |
| U10 | Does stage 2 wait for the engine of the wall? | No. It starts now; stage 1b runs beside it. |

Decided by the user on 2026-12-12, on the memo questions 1 to 3 of the task file (in the user's words: "如果專案本身沒有檢查規則那就…用 vigivela 提供基礎通用的檢查條件", "可留到第六階段之後", "可以"):

| # | Question | Decided |
|---|---|---|
| U11 | Where do the rules of a project come from when it has none? | From Vigivela: a basic, general set ships with it and is what such a project uses (section 6). Finding the rules a project already has at `init`, and a draft the AI writes from them, stay as proposed and are designed with stage 3. |
| U12 | Is finding follow-on work by itself part of this design? | It is a stage after stage 6, "next work" (section 15). It is not designed now. |
| U13 | Is acceptance without a person tested before stage 5? | Yes, early: a blind judge on this project's known-bad cases (section 15). The numbers at which the approach counts as failed are fixed before the pilot, with the result of that test at hand. |

What would make these be taken up again: the sandbox runtime cannot be started from the compiled program; a wall drill does not pass with it and cannot be made to; it does not run on Windows and Windows must be supported.

The earlier question on the write scope (A, B or C) is answered by section 5.2: C, enforced at import.

For the implementation (mine to settle, recorded with reasons when taken):

- T1 The wall mechanism (spike, stage 0), with the cost of a separate OS user reported beside it. Done on 2026-12-12 for the mechanism (bubblewrap). The separate OS user was not tried: it needs root on the development machine.
- T2 How a work copy is made for a large project.
- T3 Whether the three non-additive contract changes of section 14 stay within `schemaVersion` 1.
- T4 How resolution is modelled in the graph (a thread per resolution, keyed like the revision threads).
- T5 The redaction rule for stored command output.
- T6 The fixed list of `needsDecision` categories and of classes of external effect.

Not in this design, noted for later: where a delivered result lands when the project directory is one the person is working in (a branch or a merge request as the deliverable, PRD function 3); running the resolver beside a continuing worker; several orders at once.

## 17. Assumptions and what would falsify them

| Assumption | Falsified by |
|---|---|
| A wall mechanism exists that needs no root and no daemon on the first deployment target | The stage 0 spike. Then stage 1 uses a separate OS user or a container, and the installation notes say so. |
| The agreed criteria notice a candidate broken by a left-out file | An audit or observation finding such a delivery (5.2) |
| A judge that sees only the structure of a change can still decide scope changes well | `shadow` agreement on the `change` gate below the policy threshold. Then widening is left to rules alone, and what rules do not cover goes to a person. |
| Defining the autonomous change by structure leaves enough room for real work | The share of blocks that end at rung 4 because the needed change was not an autonomous one |
| The sandbox runtime can be started from the compiled program and passes every wall drill of stage 1 | Stage 1b. Then this project's wall stays the engine on Linux, and a machine it cannot run on has no wall: every gate is `person` there (U8). |
| The walls hold against an executor running as the same OS user | The stage 1 drills, repeated with the real executors in stage 4; any escape moves the default to a separate OS user |
| Rejected first deliveries are usable canaries | An evaluator that fails them for reasons unrelated to the original defect |
| The roles cost less than the waiting they remove | The token share of the roles in the metrics, set against measured person-wait time |

## 18. Sources

- Anthropic, "Claude Code auto mode", 2026-03-25: https://www.anthropic.com/engineering/claude-code-auto-mode
- Anthropic, "Harness design for long-running application development", 2026-03-24: https://www.anthropic.com/engineering/harness-design-long-running-apps
- Stripe, "Minions: Stripe's one-shot, end-to-end coding agents", parts 1 and 2, 2026-02: https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents and https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2
- OpenAI, "Harness engineering: leveraging Codex in an agent-first world", 2026-02-11: https://openai.com/index/harness-engineering/
- StrongDM software factory, as reported by Simon Willison (secondary): https://simonwillison.net/2026/Feb/7/software-factory/
- Claude Code team on verification (secondary summary): https://angular.love/ai-news/how-the-claude-code-team-thinks-about-verification

These pages are not yet ingested into the KB; see the task file.
