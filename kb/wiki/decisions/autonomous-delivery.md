---
title: Autonomous delivery, strict scope and the work copy
summary: A person is the last resort while an order is worked. Executors write only what the work order delivers; one that edits files itself works in a copy the service imports from.
category: decisions
tags: [decisions, execution, authorization, verification]
aliases: ["autonomous delivery", "strict scope", "scope C", "work copy", "import", "control token"]
status: developing
sources: [tasks/2026-12-12-autonomous-delivery-design/design.md, tasks/2026-12-12-autonomous-delivery-design/todo.md, tasks/2026-12-12-isolated-work-and-import/todo.md, docs/vigivela-implementation-spec.md]
created: 2026-12-12
updated: 2026-12-12
---

# Autonomous delivery, strict scope and the work copy

On 2026-12-12 the user stated an aspiration for the product: while an order is worked to completion, a person takes part as little as possible, and a blocked executor gets another line of work that resolves the block instead of a stop. The design that answers it is `tasks/2026-12-12-autonomous-delivery-design/design.md`. The user accepted it the same day by deciding its six questions as recommended. This page records those decisions and what the first built slice decided. What is built so far is the two slices under "Built: import with strict scope" and "Built: control token"; everything else is agreed and not built.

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

**What this slice does not give:** containment. Until the executor process is kept from reaching outside its copy, a `work_copy` executor is trusted to stay there. The spec states this.

## Built: control token

Each time the service starts it writes a new random token into its state directory, readable by its owner only. A request that acts in a person's name must present it, and the CLI and the plugin read the file to do so. (→ `docs/vigivela-implementation-spec.md`, "Control token".)

- **Only reading is open.** The design named decisions, accepting checks, accepting a policy and revoking. Built wider: submitting, observing, accepting the project's sources and stopping the service need the token too. *Why:* once a start gate decides by rules, a submitted order can start without a person, so whoever can submit can start work; an observation is a person's judgment that later measures count. One rule is also checked in one place, before any handler, so a method added later is protected unless it is listed as reading.
- **A refused request is not read.** *Why:* nothing it sends reaches a handler, so nothing can be recorded, and no answer tells it whether its parameters were valid.
- **The token is a file, not a credential-store entry.** *Why:* what must separate a person's interface from an executor is something the walls can hide; a keyring is open to every process of the user's session. The value lives in that one file. The log, the records and the errors name the path.
- **The interface name is recorded on the events a decision wrote.** It comes from the client and is taken only together with the token, so it is worth what the token is worth. The requester name stays a label.
- **No protocol version change.** *Why:* the token is a header an older service ignores, and a version bump would stop `vigivela service stop` from talking to the older service it is meant to stop.

**What this slice does not give:** a barrier against a process of the same user that can read the state directory. For an executor that is containment again: both rest on the executor not reading files outside its walls (design §5.3, "two checks of one barrier").

## Open Questions

- **Open** (2026-12-12) Which mechanism contains an executor process on the first deployment (one Linux machine, one OS user) — needs: the wall experiment of `tasks/2026-12-12-isolated-work-and-import/spike/`, which waits for the user's permission to run.
- **Open** (2026-12-12) Where the first rules of a project come from when it has none — needs: a design before stage 3 (the user's memo, `tasks/2026-12-12-autonomous-delivery-design/todo.md`, Open items D).
- **Open** (2026-12-12) Whether acceptance without a person holds in use — needs: an early test of an evaluator on known-bad cases, and failure thresholds fixed before the pilot (same memo).

## See Also

- [[decisions/command-checks]]
- [[decisions/engine-and-acceptance]]
- [[decisions/acceptance-hardening]]
- [[lessons/isolated-work-import]]
- [[lessons/acceptance-hardening]]
- [[integrations/execution-routes]]
