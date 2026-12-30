---
title: The judging roles (resolver, evaluator, arbiter)
summary: Stage 5 gives three gates to roles that judge. Each is a separate call, the service checks what it returns, and a person stays the fallback everywhere.
category: decisions
tags: [decisions, authorization, acceptance, containment]
aliases: ["stage 5", "judging roles", resolver, evaluator, arbiter, canaries, "sampled audit", "holdout checks"]
status: seedling
sources: [tasks/2026-12-14-judging-roles/todo.md, tasks/2026-12-17-basic-policy-roles/design.md, tasks/2026-12-15-judging-roles-live-findings/todo.md, tasks/2026-12-15-roles-second-live-findings/todo.md, docs/vigivela-implementation-spec.md]
created: 2026-12-15
updated: 2026-12-31
---

# The judging roles (resolver, evaluator, arbiter)

Stage 5 of [[decisions/autonomous-delivery]], built from 2026-12-14 to 2026-12-15 with stand-ins for the model. The task file `tasks/2026-12-14-judging-roles/todo.md` holds each decision with its number (J1 to J29). What the service does is in the spec, section "What stage 5 built". This page keeps the reasons.

## A role returns a proposal, the service decides

- **The service decides nothing by calling a role.** It validates the answer, applies the owner's rules and the floor first, and then acts. An answer out of shape is no answer, and a role that fails or is unavailable sends the decision to a person. The exception since 2026-12-21: where the role's answer decides or shapes something and the limit of a subscription refused it, the order waits for the end of the limit and the role is asked again ([[decisions/claude-code-executor]]).
- **One table holds the calls of all four roles** (`role_calls`), where the design had a table for the resolver only (J2). The roles share the same life cycle: asked, answered, applied, cut short by a restart.
- **The project's chosen executor plays every role** (J1). Another agent for a role is not built; another model of the same agent is, for the planning ([[decisions/step-models]]). The model API executor, Claude Code (since 2026-12-16, see below) and Codex CLI (since 0.2.0) play all four. Where Vigivela delivers by itself the second look may be another model of the same agent ([[decisions/delivering-by-itself]]).
- **A role is not called where its gate is a person's at the moment of the call** (J29). The gate is read when the request is planned, when the call is made and when the answer is applied. The middle reading was missing at first: a call cut short by a restart was made again with no wall in force.
- **A role's request carries the schema of that role's answers** (2026-12-15, after the first live run). The provider is asked to return one JSON object of that form; the service's reader stays strict, so an answer that is not plain JSON is still no answer and the gate goes to a person. A schema requires what the parser has a default for and never forbids what a role may need to say; a list of words is the parser's own constant. The schemas are held inside the provider's limits by a test ([[lessons/judging-roles]]).
- **A resolver's change is converted by the adapter as a worker's is.** The model gives the proposal in the form it is shown; the adapter fills in the budget and the impact study of the agreement in force and its own capabilities, and the parser reads the result. The adapter converts and does not judge.

## The evaluator

- **A `pass` counts only with a run the evaluator caused through the service in that same call** (J9). The run must have ended by itself, not at its time limit. The exit status is evidence and not a condition, because a procedure may expect a command to fail. Anything less is stored as pending and a person judges it. The reason is the blind-judge experiment ([[lessons/blind-judge]]): a judge that only reads accepts work it cannot have checked. What nothing could settle is delivered as not confirmed where the project delivers by itself, and nobody is asked.
- **The judge is told nothing the worker said about its work.** The request has no summary, no answer text and no text of a question (contract test). Since 0.2.1 it is asked to look for faults beside the criteria too, and since 0.6.0 each verdict says whether something was run or only read. Since 2026-12-15 it carries the answers on record to the questions the worker asked during the work, each with who gave it, a person or the resolver: they are not the worker's words. The questions are, and stay out; where an order has several answers and the judge cannot tell which is which, it says `cannot_judge` and a person judges. A replay of a stored case carries the answers of the case's order and revision.
- **The procedure is agreed before work and frozen with the revision.** At negotiation the evaluator writes how it will judge each criterion that needs a judgment, or marks it as one a person must judge. The worker can set that mark and cannot remove it. A criterion changed or added during work has no procedure, so a person judges it (J10).

## The arbiter

- **It is a second lock, never a wider door** (J7). It is asked only about a change the rules already allow, so it cannot allow what they do not.
- **It is shown no text an executor wrote.** The request holds the person's own request, the owner's rules, and the change as structure: paths, IDs, kinds, numbers. What remains is that the worker chooses paths and IDs (J8); an ID that is not a short plain token reaches the arbiter as its position, and a long path as its length.
- **Its brief says what the rules grant, in one line, and prints no alternative that is off as "no"** (2026-12-15). A real arbiter read "may lie beside one that exists: no" as a ban and handed a change the rules allowed to a person.

## The resolver

- **It is asked at two gates:** at `unblock` when the work loop stops at a failed review, and at `clarify` for a question the worker asks during work about a fact of the project or a choice inside the agreement. A question at intake always goes to a person, because no agreement is in force yet (J23).
- **An answer it gives stands for the person's, and the brief says so.** A brief lists a resolver's answers apart from a person's, under a heading that says no person answered them, and since 2026-12-15 adds that the owner's rules let a resolver answer in the person's place and that the service took the answer under them. It is a statement of fact and no instruction: a request that asks for a person's own answer still weighs as the worker reads it.
- **Its caps are the owner's:** a number of runs and a share of the order's tokens. A change it proposes passes the `change` gate like any other change.
- **A used-up budget is extended only where the `change` gate is `auto`** (J18). The extension is a change to the agreement made by a rule. In `shadow` a person has no command that does what the rule would, so nothing is compared.

## Hidden paths of a check

- **`hidden` is a list of paths of a registered check**, where the design had a mark on the check (J15).
- **No model reads a hidden path: the evaluator is kept from them as the worker is** (J26). The design said the evaluator sees everything. But everything the evaluator writes reaches the worker (objections, procedures, notes on criteria), and a prompt is not a wall. Only the check's own command reads the files. Nothing is lost for judging: the service decides a hidden check by its own run.
- **A hidden place is worked out from where files really lie.** A link that leads to a hidden file is the hidden path. One function answers for every consumer ([[lessons/judging-roles]]).
- **A draft that delivers into a hidden path is refused with the code `checks_changed`** (J28), with its own sentence, so that scripts that read the code keep working.

## Trust in the evaluator: canaries and the audit

- **`accept` acts as `auto` only after a clean canary run** since the policy was accepted, with the same checks and the same evaluator (J12). Until then it acts as `shadow`.
- **A canary run is judged by the criteria known to fail, not by what became of the whole candidate** (J27). Otherwise a passed known failure would never count as a miss where another criterion waits for a person. A person can remove a case whose failure the project no longer shows.
- **A replay cannot be told from a real judgment** by the request the evaluator receives.
- **The audit sample is exact, not random** (J14): the order that makes `floor(n × share)` grow is marked. A drill can prove it. One miss holds the gate until the owner accepts a policy again, which is stricter than the threshold proposed for the dial of stage 6.

All four hold for a project that does not deliver by itself. Where Vigivela delivers by itself, the cases that ship with it take the place of the project's own canary run, the second look is the audit, and a fault told later is counted and holds nothing ([[decisions/delivering-by-itself]]).

## The roles in the basic policy

Stage 5 kept the basic policy unchanged (J16 of its task file): turning the roles on there makes every project that accepts it spend on calls it did not ask for, and that was the user's to decide. The user decided it on 2026-12-17, as step 4 of the first version, whose acceptance is a full run on a Claude Code subscription (`tasks/2026-12-17-basic-policy-roles/`).

- **A new version, accepted by each owner.** A project that accepted the earlier basic policy keeps it: the service decides by the copy it stored at acceptance, never by the text it ships, and `vigivela policy` and `vigivela doctor` tell the owner a newer one exists. A drill writes the earlier acceptance as an earlier version stored it, and fails if the service reads the rules from the shipped text.
- **In shadow where a person decides.** `unblock`, `clarify` and `accept` are `shadow`: the resolver (up to two calls an order) and the evaluator conclude beside the person, and what they concluded stays hidden from the person until they have decided.
- **Two settings act, by the user's choice.** The evaluator reviews the draft before `start` for up to two rounds, and its objections change the draft; where it does, the rules' `allow` at `start` stands only with its agreement, so the start counts in shadow differ from the earlier basic policy's. And every change the rules would make by themselves goes to the arbiter first, which can only be stricter. Both are needed for every role to be played by Claude Code in the first version's runs.
- **Bounded by the ceilings it had.** The role calls count with the order's own. Since 2026-12-21 the shipped text names no token ceiling, only 20 orders started in a day ([[decisions/autonomous-delivery]]); on a subscription they use the plan's allowance, on the model API the key's money.

## Differences from the design

The task file lists them under "Deviations from the design" and "Not built in this stage". The ones that change what an owner can rely on: the evaluator is kept from hidden paths (stricter); a person can remove a canary case (added); a project's own canaries run when a person starts them, not on a schedule (not built; the shipped cases are tried by the service); the roles were not in the basic policy until step 4 of the first version (below).

## Open Questions

- **Resolved** (2026-12-15) How the roles behave with a real model: on the Mac on 2026-12-15, with `claude-opus-5-5` and the fixes of the first run, every role was brought about and answered in shape — `negotiate` and `judge` in the first run; `resolve` at `clarify` in `question-3` (the service decided `allow` and the order succeeded); `arbitrate` in `change-2` (`allow`, the order succeeded with no person's action); `resolve` at `unblock` in `stuck-4` (`impossible`, with the right cause, and the block went to a person). Two scenario requests had to say more before a real worker took the path they were for: who may answer the question, and no stop condition for a check that fails — tasks/2026-12-15-judging-roles-live-findings/todo.md (Results, "On the Mac"; L8, L9).
- **Resolved** (2026-12-15) What a role's answer is worth to the worker and to the judge: a brief says that a resolver's answer stands for the person's under the owner's rules, and the judge's request carries the answers of the work without the questions; with a real model on the Mac (`question-4`, 2026-12-15) the judge said `pass` on a criterion that compares a file with the answer, where it could only say `cannot_judge` before — [[decisions/judging-roles]] ("The resolver", "The evaluator"); tasks/2026-12-15-roles-second-live-findings/todo.md (Results, "On the Mac").
- **Open** (2026-12-15) What no run has shown with a real model: a worker that reaches the resolver without the request telling it to — needs: a real order in which it happens. Shown since: a judge's `fail`, the steering cases and a canary run (tasks/2026-12-17-live-subscription-runs/todo.md; tasks/2026-12-23-order-to-request/live/results.md).
- **Resolved** (2026-12-15) A role's answer inside a Markdown code fence was taken as no answer: the role's request now carries the schema of its answers, and the reader stays strict — [[decisions/judging-roles]] ("A role returns a proposal, the service decides")
- **Resolved** (2026-12-16) Whether Claude Code plays the resolver and the arbiter, and how a judge behind the wall could ask the service for a run — [[lessons/claude-code-roles]]. It plays all four, each role call one run of the unmodified program started through the role's own tool for a process: Read, Glob and Grep in a read-only copy without `.git` for the evaluator and the resolver, no tool in an empty directory for the arbiter. The judge asks for runs without a channel from inside the wall: its call has two runs of the program, the first naming at most 20 commands, which the service runs, the second judging from what came of them; both runs are one call, so a `pass` still cites runs of its own call. Who pays is checked before each run, and the order's tokens and the resolver's share before each call only, since the program cannot be stopped at a number of tokens (the user's decision). Design: `tasks/2026-12-16-claude-code-roles/design.md`.
- **Resolved** (2026-12-31) A different model for each role than for the work: 0.9.0 has one model for the planning (the draft, its review, the resolver, the arbiter), and the looks follow from the work's — [[decisions/step-models]]. Another executor for a role was set aside by the user on 2026-12-23.

## See Also
- [[decisions/delivering-by-itself]]
- [[decisions/autonomous-delivery]]
- [[decisions/command-checks]]
- [[decisions/model-api-executor]]
- [[decisions/sandbox-runtime-wall]]
- [[lessons/judging-roles]]
- [[lessons/blind-judge]]
