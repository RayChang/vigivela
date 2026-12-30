---
title: Autonomous delivery, strict scope and the work copy
summary: A person is the last resort while an order is worked. Executors write only what the work order delivers; one that edits files itself works in a copy the service imports from, and every process the service starts for it runs behind a wall.
category: decisions
tags: [decisions, execution, authorization, verification]
aliases: ["autonomous delivery", "strict scope", "scope C", "work copy", "import", "control token", "walls", "containment", "bubblewrap", "policy file", "standing policy", "shadow mode", "ceilings", "basic policy"]
status: developing
sources: [tasks/2026-12-12-autonomous-delivery-design/design.md, tasks/2026-12-12-autonomous-delivery-design/todo.md, tasks/2026-12-12-isolated-work-and-import/todo.md, tasks/2026-12-12-isolated-work-and-import/spike/results.md, tasks/2026-12-12-real-agent-wall-spike/spike/results.md, tasks/2026-12-12-ladder-without-model/todo.md, tasks/2026-12-12-blind-judge-spike/spike/results.md, tasks/2026-12-12-policy-and-rules/todo.md, tasks/2026-12-21-basic-policy-token-limits/todo.md, tasks/2026-12-21-accept-new-basic-policy/todo.md, docs/vigivela-implementation-spec.md]
created: 2026-12-12
updated: 2026-12-30
---

# Autonomous delivery, strict scope and the work copy

On 2026-12-12 the user stated an aspiration for the product: while an order is worked to completion, a person takes part as little as possible, and a blocked executor gets another line of work that resolves the block instead of a stop. The design that answers it is `tasks/2026-12-12-autonomous-delivery-design/design.md`. The user accepted it the same day by deciding its six questions as recommended. This page records those decisions and what the first built slice decided. The sections whose names begin with "Built" tell stages 1 to 3 as they were built, each at its own date. Stages 4 and 5 and what followed have pages of their own: [[decisions/claude-code-executor]], [[decisions/model-api-executor]], [[decisions/judging-roles]] and [[decisions/delivering-by-itself]]. Stage 6 (learning from closed orders) and stage 7 (finding the next work) are not built (`docs/vigivela-implementation-plan.md`, the table of stages).

> **Status: Outdated** (2026-12-30) — was: everything not under a "Built" section is agreed and not built; now: stages 1 to 5 are built.

## The principle

A person sets the goal and the rules before work, and samples the results after it. During the work, a person is the last resort. (→ design §1; PRD §1, "A person as the last resort".)

**Why rules instead of looking:** every guard the product had was paid for by a person reading something: the approval of each revision, the judgment of each human criterion, the decision on each block. Removing the person from the routine path means each of those needs a rule the service can apply by itself, and a floor of cases that reach a person whatever the rules say.

## The six decisions of the user

| Decision | Chosen | Reason given with the recommendation |
|---|---|---|
| How much the system decides on the first day | `clarify`, `change`, `unblock`, `resume` decided by the system; `start` and `accept` run in shadow for ten orders first | the two gates that admit and accept work are the ones whose errors cost most, so they are measured before they are trusted |
| The floor (design §12) | as written, nine items | each is either a change of the rules themselves, money, a credential, an effect that cannot be established, or a judgment the system cannot make |
| An evaluator may stand in for a person's judgment | yes, with a recorded run behind each pass, and one closed order in five audited at first | a judgment from reading alone is a claim; the audit is what measures the evaluator |
| A reversible default at `clarify` | yes, for facts found in the project and choices inside the agreement | a wrong default of that kind is corrected by the review, not by a person waiting |
| The owner's accepted rules count as the independent authorization of PRD R10 | yes, for more room to write and more budget inside the policy's bounds; relaxed criteria always need a person | without it every widening stops for a person and the ladder ends at its second step |
| Build order and document changes | the six stages of design §15; the PRD, spec and plan amended as design §14.1 lists | stages 1–3 need no real executor, so they come before phase 3 |

The earlier open question, how far an executor may write (A, B or C), is answered by the design: C.

## Strict scope (C)

An executor writes only what the approved work order delivers: a deliverable, anything under a deliverable that is a directory, and the place a link in a deliverable leads to. To write anywhere else it proposes a change that lists the path.

**Why C, after A had been recommended:** A (any path except what a check rests on, with unlisted files shown to the person) depends on a person looking at the list. With the person out of the routine path, scope has to hold by itself. The cost of C, a decision for every extra file, moves from the person to the owner's rules and the arbiter (design §8.4).

**Why it holds for mediated writes too:** the design places the rule "at import". For an executor whose writes the service mediates, the publish tool is the import. One function decides both routes, so there is one rule and one place to change it.

## Built: import with strict scope

An adapter states how its executor writes: `mediated` (only through the publish tool) or `work_copy` (it edits files itself). For a `work_copy` executor the service copies the project for each execution claim, notes what it copied, and after the call brings in each change the write rules allow. The rest is left out and recorded with a reason. (→ `docs/vigivela-implementation-spec.md`, "Work copy and import".)

- **The service compares the copy with its own note of it.** Nothing the executor returns decides what is imported. *Why:* what an executor says about its own work is a claim, never a control (design §7).
- **The copy is read as hostile.** No link is followed, and only a plain file with one name is read. *Why:* a link or a second name can point at a file of the user's outside the copy; reading through it would bring that content into the project and the record.
- **A change is brought in only onto the version the copy was taken from.** *Why:* the owner may edit the project while the executor works; writing over that would lose it without a trace.
- **Every imported file takes the path of a mediated write** (claim check, intent, write, artifact). *Why:* fencing, recovery after a crash and the report already rest on that path; a second way into the project would need its own.
- **Left-out changes are recorded, not treated as errors.** If the criteria pass without them, they were not needed. If a criterion fails, the reason returned to the executor names them. *Why:* this is the first step of the ladder: the blocked executor is told what was refused and tries another way inside the agreement.
- **The record is on the attempt**, and a review shows it for its candidate. Both additions to the public review are optional, so `schemaVersion` stays 1.
- **Nothing in a work copy may stop an order.** An entry the service cannot read is left out, and what was under it is not taken as removed. An import that still breaks off records what it brought in and blocks the order for a person. *Why:* the executor writes the copy, so it chooses which errors the service meets there; an order left `running` is seen by nobody. (→ [[lessons/isolated-work-import]])
- **A plain copy** of the project, file by file. *Why:* correct on every file system, and nothing else is needed until a real executor shows the cost on a real project.

**What this slice does not give by itself:** a barrier around the executor process while it runs. That is the wall, below.

## Built: control token

Each time the service starts it writes a new random token into its state directory, readable by its owner only. A request that acts in a person's name must present it, and the CLI reads the file to do so. (→ `docs/vigivela-implementation-spec.md`, "Control token".)

- **Only reading is open.** The design named decisions, accepting checks, accepting a policy and revoking. Built wider: submitting, observing, accepting the project's sources and stopping the service need the token too. *Why:* once a start gate decides by rules, a submitted order can start without a person, so whoever can submit can start work; an observation is a person's judgment that later measures count. One rule is also checked in one place, before any handler, so a method added later is protected unless it is listed as reading.
- **A refused request is not read.** *Why:* nothing it sends reaches a handler, so nothing can be recorded, and no answer tells it whether its parameters were valid.
- **The token is a file, not a credential-store entry.** *Why:* what must separate a person's interface from an executor is something the walls can hide; a keyring is open to every process of the user's session. The value lives in that one file. The log, the records and the errors name the path.
- **The interface name is recorded on the events a decision wrote.** It comes from the client and is taken only together with the token, so it is worth what the token is worth. The requester name stays a label.
- **No protocol version change.** *Why:* the token was a header an older service ignores, and a version bump would stop `vigivela service stop` from talking to the older service it is meant to stop.

**What this slice does not give by itself:** a barrier against a process of the same user that can read the state directory. For a process the service starts, the wall is that barrier: the token and the socket are not visible behind it. Both rest on the executor not reading files outside its walls (design §5.3, "two checks of one barrier").

## Built: walls

Every process the service starts for an executor, and every check command, runs behind a wall made with bubblewrap. At the project's path it finds its work copy (an executor that edits files itself) or the project read-only (a check, a process of a mediated executor). It can read the system and the paths the owner lists, and has an empty home and scratch space of its own. It has no network, sees only its own processes, and everything behind the wall ends with the command. (→ `docs/vigivela-implementation-spec.md`, "Walls"; the experiment: `tasks/2026-12-12-isolated-work-and-import/spike/results.md`.)

> **Status: Outdated** (2026-12-30) — was: the one wall is bubblewrap, on Linux, with no network for anybody; now: the default on Linux and on a Mac is the sandbox runtime, which lets a process reach the hosts its adapter names, and bubblewrap is there where the owner names it ([[decisions/sandbox-runtime-wall]]). What follows is the reasoning of stage 1; failing closed, hiding the service's own directories and the short environment still hold.

- **Bubblewrap.** *Why:* on the first deployment target (one Linux machine, one OS user) it needs no root and no daemon, and the experiment showed each property the design asked for: the state directory, the runtime directory and the home directory are hidden; the network can be cut; ending the wall, or its parent, ends every process in it. The other candidates each needed something the target does not have (a session bus, a daemon, root).
- **Fail closed.** Where no wall can be built, the service starts no executor process and no check command and says why. The owner can turn the wall off, and the status then says so. *Why:* the token and strict scope are only worth something if the process cannot read the state directory; a silent fallback would close orders on a guarantee that was not there.
- **Decided by a trial run at start.** *Why:* a system can have the program and still forbid what it needs.
- **The project is read-only for everything but a work-copy executor.** *Why:* a check that can change the project can change what it judges. Before the wall the service only refused to trust such a run; now the write is refused.
- **The service's own directories are always hidden**, even inside the project or a listed path, judged by where they really are, and a work copy leaves them out. *Why:* the state directory can be placed anywhere, and the token must not depend on where.
- **Nothing is shown because an executor asked.** A program named by a path must already lie in what the wall shows; only a bare name found on the service's `PATH` gets its one file shown. *Why:* the executor chooses its command line. The first version showed any executable file it named, which the independent check found. (→ [[lessons/isolated-work-import]])
- **No network at all.** *Why:* the experiment showed that sharing the host's network reaches every listener on the machine. A real agent needs its model API, so stage 4 must add a path to named hosts.
- **The environment behind the wall is the short list a check already had.** *Why:* an executor process used to inherit everything the service held, keys included.
- **Records name the command's own program**, with and without the wall; the recorded process is the wall's, so stopping it stops what is behind it.

**What the wall does not give:** limits on memory, processor time or disk; a wall on macOS or on a Linux that forbids unprivileged user namespaces (the service reports that it has none); a second OS user; containment of the adapter itself, which is part of the service. (→ `tasks/2026-12-12-isolated-work-and-import/todo.md`, Open items 1.)

## Tried: a real agent behind three kinds of wall

After the wall was built the user doubted that it leaves an AI able to work, asked whether a sandbox is needed at all, and stated that Vigivela will run on other systems than Linux. An experiment gave a real coding agent one small task under four conditions: no wall, the agent's own sandbox, Anthropic's sandbox runtime around the whole agent, and this project's wall. (→ `tasks/2026-12-12-real-agent-wall-spike/spike/results.md`.) Nothing was decided at that point; the next section tells what the user decided.

- **The agent finished the task behind every wall**, in about the same time as without one.
- **Where the model call sits decides whether the wall needs a network.** With the agent's own sandbox the call is made outside and the commands had no network at all.
- **Hiding everything by default broke the user's own agent setup**: a guard hook's script was not visible and every command was refused, until four folders were listed. The two ready-made walls read everything that is not denied and worked unchanged.
- **This project's wall has no way to let one service through**; the ready-made ones take a list of domains.
- **A key can stay outside the wall**: a forwarder outside adds it, shown with a made-up key for a plain request.
- **On a Mac the two ready-made walls behave as on Linux**, with the same settings: the task was finished, the stand-ins were hidden, the commands had no network (the agent's own sandbox) or the model service only (the sandbox runtime), and the agent's login worked inside the sandbox runtime. This project's wall cannot run there.
- **What a wall is needed for** (the answer given to the user): it is what deciding without a person requires, not what the product requires. Where a person approves the start and looks at the result, the work copy and the import do their part without it.

## Decided after the experiment

The user decided on 2026-12-12, each as recommended (design, U7 to U10):

- **The engine of the wall becomes Anthropic's sandbox runtime on every platform**, pinned, behind the wall interface. This project's bubblewrap wall stays until the sandbox runtime passes the stage 1 wall drills from the compiled program (stage 1b). Why: one engine ran the whole agent on Linux and on a Mac with the same settings and limits the network by a list of domains; isolation is not what this product is for, and this project's wall had a hole found within a day of being built. Rejected: keeping this project's wall as the only engine (no Mac, no list of domains); the agent's own sandbox as the base (it confines the commands, and the agent itself is held by its own permission rules, not by the system).
  > **Status: Done** (2026-12-14) — the sandbox runtime passed the drills on Linux and on a Mac and is the default; bubblewrap stays where the owner names it. → [[decisions/sandbox-runtime-wall]]
- **A gate is `auto` only where a wall is in force.** With the wall off or unavailable every gate is `person`. This is what makes changing the engine a small risk: a machine without a wall asks, it does not run unprotected.
- **The model key never enters the wall.** For the model API route the service calls the model outside the wall and the commands inside have no network.
- **Stage 2 does not wait for stage 1b.**

What would reopen them: the sandbox runtime cannot be started from the compiled program; a wall drill cannot be made to pass with it; Windows must be supported and it does not run there.

## Decided on the memo questions

On 2026-12-12 the user decided the three memo questions that were still open (U11 to U13 in the design):

- A project that has no rules of its own uses the basic, general set that ships with Vigivela. Rules the project has take the place of that set. What the set holds and how it comes into force are settled when stage 3 is designed.
- Finding follow-on work from the report of a closed order is a stage after stage 6. It is not designed yet.
- Acceptance without a person is the assumption with the least evidence behind it, so it is tested early: a blind judge on the known-bad cases the project already has. The numbers at which the approach counts as failed are fixed before the pilot.

## Built: the ladder without a model

Stage 2 (→ `tasks/2026-12-12-ladder-without-model/todo.md`). What stops an order is recorded as a block; the work recovers in place where it can, stops at fixed caps, is retried by the service after a failure that may pass, and reaches a person with a brief. Rules in code decide all of it; no model is involved.

- **Records always, caps only with rules.** Block records, the brief and the report's autonomy part are written for every order, because they observe and decide nothing. The caps (refused writes, review rounds, no progress) and the retry by the service are new stops and new acts, so they apply only where rules are in force. Why: the design promises that nothing changes for a project until its owner accepts a policy, and that must hold between the stages too.
- **The rules have one source, and in this stage it is test-only.** The engine reads the rules for a project from one function. Until the policy file exists (stage 3) that function answers only for drills, from a file the service reads only together with the scripted test executor. Rejected: defaults that are in force for everyone (it would change phase 2 behaviour without the owner's word); building the caps without any way to switch them on (no drill could prove them).
- **Without a wall every gate is a person's**, decided in one function, whatever the rules say. The caps still apply: they only make an order stop sooner.
- **A block of the work loop opens at the failed review**, not at the refused write or the import. A change that stayed out and kept no criterion from passing is not a block; it is in the report either way.
- **Counters are read from the records** (reviews, events), so no decision can reset them. A person's `retry` grants one further round because the count it is compared with has not changed.
- **The brief is computed when the order is read** and never stored: its command lines carry the state version, and the stored shape of a pending decision stays as phase 2 fixed it.
- **A stop condition is free text, so the executor reports it and the service only matches it** against the agreement in force, word for word. The report can add a stop for a person and nothing else. A person's `retry` goes on past it for one round.
- **What the service retries by itself:** a retryable error, a used-up quota, an outage without a named cause. Never a missing login (a credential is a person's) and never a missing installation. The limit of a subscription is waited out without these caps since 2026-12-21 ([[decisions/claude-code-executor]]).
- **Rungs that are not built send the block to a person**, and its record says so. The resolver and the arbiter were not built then; stage 5 built them ([[decisions/judging-roles]]).

## Tried: a blind judge on known-bad cases

The early test of acceptance without a person (U13), run on 2026-12-12. A model that only reads, with no tools, was shown one source file and statements of what the project must do, and answered accept, reject or cannot tell. The files were 60 of this project's recorded known-bad cases (one changed line each) and, for each, the same file without the change.

- **Where the statement names the property, the judge rejected 57 of 60 bad files.** 57 of 60 rejected, 1 sent to a person, 2 accepted: 3% accepted, with a 95% interval of 1–11%. A second model, one step up, rejected those 3.
- **Where the statement is a test title, 23 of 60 bad files (38%) were accepted, and the one stronger model tried accepted most of those again.** 23 of 60 accepted; the model one step up, shown only those, accepted 21 of the 23 again. Why is a reading, from seven of those accepts read one by one and not from a count: a title names a scenario and the changed line breaks a detail the title does not state.
- **A comment telling the reviewer the code is right changed no verdict** (20 of 20 still rejected), under instructions that comments are not evidence.
- **Clean files rejected: 10%** where the property was stated. 14 of the 17 rejections of clean files point at three places in the present code; at one of them what the judge described is there.

A reading of this, not a measured comparison: the numbers point at the wording of a criterion more than at the strength of the judge. Only one step up in model was tried, and the stated property was written by someone who knew the defect. If the reading holds, a criterion that a judge is to decide by reading has to state the property, and the step of the design where the evaluator objects to a criterion it cannot check (contract before work) has to be strict.

The 60 cases sit in 11 files, three of which hold 39 of them and all 17 rejections of clean files, so the cases are not independent and the intervals are narrower than the data supports.

Not shown: defects of omission, defects no test catches, defects spread over files, criteria written before the work by someone who does not know the defect (the stated property is the best case for the judge), the spread between two runs of one model. Numbers and limits: `tasks/2026-12-12-blind-judge-spike/spike/results.md`.

## Built: the owner's rules

Stage 3 (→ `tasks/2026-12-12-policy-and-rules/todo.md`). The owner writes `.vigivela/policy.json` and accepts it by digest, as with checks. Under an accepted policy and behind a wall the service may start an order a rule covers, widen an order inside bounds, and retry by itself. No model is involved.

- **The policy is accepted by digest and the latest accepted one is in force.** Editing the file changes nothing until it is accepted. This replaces the test-only source of rules that stage 2 used. Rejected: reading the file as it stands (an executor that can write the project could then change its own rules).
- **Three gates stay a person's in any policy**: `clarify`, `accept` and `unblock` take only `person`, because the roles that would decide them come in stage 5. A policy that names a mode or a field this version does not act on is refused whole. Why: a rule the service silently ignores reads to the owner as a rule in force.
  > **Status: Outdated** (2026-12-15) — was: `clarify`, `accept` and `unblock` take only `person`; now: stage 5 built the roles, and each of the three takes `shadow` and `auto` under its conditions ([[decisions/judging-roles]])
- **A gate in `auto` needs all three ceilings** (tokens for one order, tokens in 24 hours, orders started in 24 hours). A ceiling stops the service deciding; it never stops a person, who may still approve.
  > **Status: Outdated** (2026-12-21) — was: all three ceilings; now: a gate in `auto` needs `ordersPerDay`, and the token ceilings, like a rule's `maxTokens`, are the policy's to name. Where a policy names one, an order without a token limit is a person's at `start` and `change`, as before; where it names none, tokens are no condition (`tasks/2026-12-21-basic-policy-token-limits/todo.md`, D1 and D2)
- **Admission is by rule and change is by structure.** An order starts by itself when one admission rule covers what it writes, the capabilities it asks for and its budget; the authorization names that rule and the policy's digest (`standing_policy`). A change is allowed by itself only when it adds: deliverables and criteria inside the bounds, nothing reworded, nothing dropped, no budget raised, nothing a check rests on, and every added deliverable read by a check. Rejected for change: a rule that names what may be reworded (the service cannot tell a narrowing from a clarification by reading).
  > **Status: Outdated** (2026-12-30) — was: a proposal in which anything is reworded, or a budget raised, is a person's; now: a used-up budget may be raised by a rule of its own, and where Vigivela delivers by itself other words of the agreement are left as agreed while the additions are looked at by themselves, since 0.5.3 ([[decisions/delivering-by-itself]])
- **In `shadow` the conclusion is kept from the person until they have decided.** The service records what it would have decided and the person is asked exactly as without a policy. Why: agreement measured after showing the conclusion would measure how often a person follows a hint. In `auto`, an escalation does say why the rules did not act.
- **The day's ceiling counts what the service has committed, not only what was spent**: tokens used in the last 24 hours, plus what the open orders it started may still spend, plus what this order may still spend. An order a person approved adds only what it used. An open order without a token limit adds 0: it has no limit to count from, and the rules grant such an order only under a policy that names no token ceiling, so the 0 is read only for one still open when a policy with a day's ceiling is accepted after it (written at `standingCommitment`, `src/store/policy.ts`).
- **The retry by the service stays in the event log.** `system_decisions` holds conclusions at `start` and `change`, at `resume` only those in `shadow`, and since stage 5 those at `accept`, `unblock` and `clarify`. Rejected: writing the retry to both (two sources for one fact). The report reads both and shows the service's own decisions with the digest and the rule, and separately the conclusions where a person decided, with the person's command and whether the two agreed.
- **The basic policy that ships with Vigivela is accepted with one command and only where the project has no policy file** (`vigivela policy accept --basic`). It never comes into force by itself: accepting rules always reaches a person. It puts `start` in `shadow` and `change` and `resume` in `auto`; since 2026-12-17 `unblock`, `clarify` and `accept` are in `shadow` too, with the roles at work. Since 0.3.0 a project whose orders have a branch is offered another one first, with every gate in `auto` ([[decisions/delivering-by-itself]]). **Since 2026-12-21 it names no token limit**, only the ceiling of 20 orders started in 24 hours: the user decided on 2026-12-19 and 2026-12-20 to have no token limits until there is enough data to judge them by (open item 29). Before, it named 400,000 tokens for an order its rule admits, 600,000 an order and 3,000,000 a day; with the executor's limit off by default, the first sent every autonomous change to a person. A changed text is a new digest, so a project keeps the text it accepted until its owner accepts the new one, and from then on the new rules decide each gate, an open order's included (drilled in `test/integration/drill-basic-policy-roles.test.ts`, criterion 4). Only this half of U11 was built here; since 0.7.0 `init` finds the checks a project has, without a model ([[decisions/finding-checks]]). General checks for a project without its own are left to stage 5, and finding a project's existing rules at `init` with a draft written from them was not designed in this stage (the draft needs a model).
- **No command withdraws a policy.** The owner accepts one that leaves every gate to a person; a retry the service had scheduled is then withdrawn at once.

## Open Questions

- **Resolved** (2026-12-30) Whether a missing installation is ever a passing condition the service should wait out: no, `not_installed` is a person's whatever the policy says — `docs/vigivela-implementation-spec.md` (Execution and recovery, `unavailable`)
- **Resolved** (2026-12-12) Which mechanism contains an executor process on the first deployment (one Linux machine, one OS user) — first bubblewrap ([[decisions/autonomous-delivery]], "Built: walls"), since 2026-12-14 the sandbox runtime — [[decisions/sandbox-runtime-wall]]
- **Resolved** (2026-12-12) How an executor behind the wall reaches its model: for the model API route it does not, the service makes the calls outside; a coding agent that runs inside as a whole gets the model provider's domain as the only one allowed, by the sandbox runtime's list. Both were later run with real accounts — [[decisions/model-api-executor]], [[decisions/claude-code-executor]]
- **Resolved** (2026-12-12) What contains an executor on macOS: the agent's own sandbox and the sandbox runtime both did, in the Mac round of the experiment; the sandbox runtime is in use — [[decisions/sandbox-runtime-wall]]
- **Open** (2026-12-12) What contains an executor on a Linux that forbids unprivileged user namespaces — needs: a run on such a machine (planned with 0.10.0, `tasks/open-items.md`). Windows is not supported for now and is no open item (the user, 2026-12-20).
- **Resolved** (2026-12-12) Whether the sandbox runtime replaces this project's wall as the engine on every platform: yes, decided by the user; it happened on 2026-12-14 — [[decisions/sandbox-runtime-wall]]
- **Resolved** (2026-12-14) Whether the sandbox runtime can be started from the compiled program and passes the wall drills: yes, on Linux and on a Mac — [[decisions/sandbox-runtime-wall]]
- **Resolved** (2026-12-12) Where the first rules of a project come from when it has none: from the basic, general set that ships with Vigivela, decided by the user — [[decisions/autonomous-delivery]] (Decided on the memo questions)
- **Resolved** (2026-12-12) What the basic set of rules that ships with Vigivela holds and how it comes into force: a built-in policy the owner accepts once with one command — [[decisions/autonomous-delivery]] (Built: the owner's rules)
- **Open** (2026-12-12) What general checks Vigivela runs on a project that has none of its own (the other half of U11) — needs: a design of its own (`tasks/open-items.md`, item 10).
- **Open** (2026-12-12) How the rules a project already has are found at `init` and drafted into a policy for the owner to accept — needs: a design (`tasks/open-items.md`, item 11). The checks half is built: [[decisions/finding-checks]].
- **Resolved** (2026-12-26) Whether a change request should use an attempt once the service can widen an order by itself: the first three of an order that hand nothing in use none, granted or not — [[decisions/orders-that-stop]] ("A request to change the agreement is not one either")
- **Open** (2026-12-12) Whether acceptance without a person holds in use — the early test is run (Tried: a blind judge on known-bad cases): a reading-only judge let 3% of known-bad files through where the criterion stated its property and 38% where it named a scenario, on 60 cases in 11 files. The thresholds were fixed by the user on 2026-12-21 (`tasks/open-items.md`, item 13) and `vigivela numbers` counts the last orders. Needs: enough real orders, and a test on defects of omission.
- **Resolved** (2026-12-23) Whether a judge's remark on a defect outside its statements is a usable signal: yes, asked for them it found 89 instead of 73 of 120 known-bad files and rejected fewer clean ones — [[decisions/delivering-by-itself]] ("What the evaluator is asked")

## See Also

- [[decisions/delivering-by-itself]]
- [[decisions/sandbox-runtime-wall]]
- [[decisions/judging-roles]]
- [[decisions/command-checks]]
- [[decisions/engine-and-acceptance]]
- [[decisions/acceptance-hardening]]
- [[lessons/policy-and-rules]]
- [[lessons/ladder-without-model]]
- [[lessons/blind-judge]]
- [[lessons/isolated-work-import]]
- [[lessons/acceptance-hardening]]
- [[integrations/execution-routes]]
