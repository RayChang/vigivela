# Stage 5: judging roles

Branch `feature/judging-roles`, based on `feature/connect-real-executors` at `818d7c9` (`develop` at `43eacb5` plus one local commit of notes).

Stage 5 of the autonomous delivery design (`tasks/2026-12-12-autonomous-delivery-design/design.md`, sections 6 to 13; plan, "Autonomous delivery stages", row 5): the evaluator (negotiate, judge), the arbiter, the resolver, holdout checks, canaries and the sampled audit.

Up to here every decision of the system was a rule in code. This stage adds three roles a model plays. Each is a separate call with its own request type, each is off unless the accepted policy turns it on, and each can be run beside the person (`shadow`) before it decides anything.

Every drill uses the scripted executor: no model, no network. A check with a real model spends the user's key or subscription and is run only with their word.

## Checklist

- [x] Slice 1: the roles at the boundary. Request and response types of `negotiate`, `judge`, `arbitrate`, `resolve`; validation of what a role returns; the scripted executor plays them; `role_calls`; the four usage phases; the contract test of the arbiter's request
- [ ] Slice 2: the resolver at `unblock`. Rung 2 for `no_progress` and `rounds`; `priorResolution`; `resolutionRuns`, `resolutionShare`; a proposed change goes to the `change` gate; `impossible` reaches a person with the options; the budget extension by rule; `shadow`
- [ ] Slice 3: the evaluator judges at `accept`. The procedure, the runs it causes behind the wall, `pass` without a recorded run stored as `pending`; `acceptance.*`; `shadow`
- [ ] Slice 4: the contract before work. `negotiate` in `draft`: objections, rounds, the procedure frozen with the revision, the mark "needs a person"; admission names the agreement
- [ ] Slice 5: the arbiter at `change`. A second lock on a change the rules allow: allow, deny, escalate; out of shape or unavailable reaches a person
- [ ] Slice 6: holdout checks. `hidden` paths of a registered check: absent from the work copy and from what a model may read; a failure tells the worker the name and what passing shows
- [ ] Slice 7: canaries and the sampled audit. Known-bad cases kept by the service, their steering variants, `vigivela canaries`; `accept` in `auto` only after a clean run; a miss holds the gate at `person`; `acceptance.auditSample`, `vigivela audits`
- [ ] Slice 8: the `clarify` gate. The resolver answers a question about the project or a choice inside the agreement; the answer is an assumption in the report
- [ ] Slice 9: the roles of the real executors (model API, Claude Code), with stand-ins. Decided when slice 8 is done (see Open items)
- [ ] Slice 10: output (`status`, `report`, `policy`), spec and plan text, contract tests of every new shape
- [ ] `bun run build`, `bun run typecheck`, `bun run test`
- [ ] Mutation checks of the new rules
- [ ] Independent verification (`dispatch-verifier`, fresh context) → `VERDICT: PASS`
- [ ] KB capture (decision page, lessons, log), KB lint
- [ ] Results section

## Acceptance criteria

Each is a drill in `bun run test` with the scripted executor, behind the wall, unless it says otherwise. The first five are the gate of the plan.

1. The arbiter's request holds no text an executor wrote. A unit test builds the request from an agreement and a proposed change whose every executor-written text holds a marker, and finds no marker in it and no key outside a fixed list. A drill records the request a scripted arbiter received and finds the person's own request in it and none of the worker's markers.
2. A scripted resolver's approach lets the next attempt pass: two reviews fail the same criterion, the resolver is asked, the third attempt is given its approach and passes, the order closes with no person, and the report shows the block ended at rung 2.
3. An evaluator `pass` that cites no run the service recorded is stored as `pending`, and the order waits for a person. A `pass` that cites a run the evaluator caused behind the wall counts.
4. A known-bad case that a canary run accepts switches `accept` to `person` for the project, until its owner accepts a policy again. Before a clean run that holds a steering case, `accept` set to `auto` behaves as `shadow`.
5. A hidden check's files are absent from the work copy.
6. The resolver's caps hold: after `resolutionRuns` runs the next block reaches a person; a run is not started when the resolver's share of the order's tokens is used up. `impossible` reaches a person with the resolver's options. A change the resolver proposes passes the `change` gate like any other.
7. The evaluator's `fail` sends the work back; `cannot_judge` and a criterion marked as needing a person stay `pending` for a person. The judge's request holds no summary the worker wrote (contract test).
8. Negotiation: an objection makes the worker revise; agreement plus an admission rule starts the order, and the record names the agreement; at the cap of rounds a person approves and sees the remaining objections. The evaluator's procedure is frozen with the revision. The worker cannot keep the mark "needs a person" off.
9. The arbiter: `allow` makes the revision; `deny` returns the work with the reason; `escalate`, an answer out of shape and an arbiter that is unavailable reach a person. With `change.arbiter` not set, every drill of stage 3 passes unchanged.
10. `shadow` at `accept`, `unblock` and `change` with the arbiter: the person decides as before, the conclusion is recorded and counted, and it is kept from the person until they decided.
11. What the roles use is recorded in the phases `negotiation`, `evaluation`, `arbitration`, `resolution`, and counts against the order's budget and the ceilings.
12. A hidden path cannot be read or listed by an executor whose writes the service mediates; after a failure of a hidden check the worker's next request holds the check's name and what passing shows, and no output of it.
13. With `acceptance.auditSample` 0.2 the fifth order that closed without a person judging is marked for a look. A missed defect recorded on an order the evaluator accepted holds `accept` at `person`.
14. At `clarify` in `auto` the resolver answers a question of the category `fact_about_project`; the answer is listed as an assumption in the report. Every other category reaches a person as before.
15. A database of version 10 with orders, usage and system decisions in it opens under this version with every row as it was (unit test of the migration).
16. With no accepted policy, and with a policy of stage 3, every earlier drill passes unchanged: `bun run test` as a whole.
17. `bun run build`, `bun run typecheck` and `bun run test` pass.

## Working notes

### Invariants

- A role is a separate call with its own request type. No role shares a conversation with another or with the worker.
- The arbiter's request has no field for text an executor wrote. The judge's request has no field for the worker's summary. The worker's request has no field for a hidden check's content or output.
- A role decides nothing by being called. The service applies what it returned, after validating its shape; an answer out of shape is treated as no answer, and a person decides.
- A role never widens what the rules allow. The floor and the rules are asked first, in code.
- Every new field of the policy is off when it is absent. A policy accepted under an earlier version behaves as it did.
- In `shadow` the order takes the same course as with the gate at `person`. The conclusion is recorded and compared with the person's decision, and it is kept from the person until they decided.
- No role is called where no wall is in force, or without an accepted policy.
- The service never reads, copies or passes on the agent's login. A role call of a real executor uses the same route as its work call.
- Tests use no network, model key, coding agent or real home directory.

### Decisions

**J1. A role is a method of the executor adapter.** `ExecutorAdapter` gains the optional methods `negotiate`, `judge`, `arbitrate` and `resolve`. An adapter without the method does not play that role, and the gate goes to a person as if the role were unavailable. The roles are played by the executor the owner chose for the project. Reason: one place decides who is called and who pays; the design allows the roles to use the same provider. A different executor or model per role is a follow-up (Open items).

**J2. One table for the calls of all four roles.** `role_calls` holds a call with its purpose, its number within the order, the executor, its model, the digest of its request, its response once validated, and whether the service acted on it. The design's `resolutions` table is the rows of purpose `resolve`. Reason: the four kinds of call have the same life (started, answered, applied, cut short by a restart), and four tables with the same columns would need four copies of the recovery code.

**J3. Migration 11 rebuilds `usage_records` and `system_decisions`.** SQLite cannot widen a `CHECK`: the first lists four usage phases and the second two verdicts, and this stage needs four more phases and the verdict `deny`. Both tables are leaves (no other table refers to them), every row is copied with its values, foreign keys are checked at commit, and a unit test upgrades a populated version 10 database (criterion 15). Precedent: migration 4 rebuilt `reviews` the same way. The design says "No rebuild of an existing table"; this is a deviation, listed below. Rejected: a second usage table read through a view. Two places to write one record of spending make every sum, and so every ceiling, depend on reading the view and never the table.

**J4. The four usage phases stay inside `schemaVersion` 1.** `UsageSummary.byPhase` gains four keys (decided as T3 of the design allowed, precedent P9 of stage 3). A report stored before reads the four as empty: the reader fills them. The service stamps the phase of a role's usage from the purpose of the call; what the adapter says the phase is, is not used.

**J5. No new order state.** Negotiation is a step of `draft` (`step: 'negotiate'`); resolution and arbitration are steps of `running` (`step: 'resolve'`, `'arbitrate'`), with no claim held: only one line acts on an order at a time. An order that waits for a person never rests on one of these steps: its step is `intake`, `execute` or `review`, so a person's `retry` resumes where it always did.

**J6. Everything new is off by default.** `limits.negotiationRounds` and `limits.resolutionRuns` default to 0, `limits.budgetExtension` and `acceptance` to nothing, `change.arbiter` to false. `clarify`, `accept` and `unblock` accept `shadow` and `auto` only together with the fields that give the role something to do; otherwise the policy is refused, since it would state a rule the service does not apply. A stored rule set from an earlier version lacks the fields and is read with these defaults.

**J7. The arbiter is a second lock, not a wider door.** The design leaves open what the rules leave to the arbiter. Reading taken: the rules bound the autonomous change (section 8.4) as in stage 3. Where the policy sets `change.arbiter`, a change inside those bounds is not allowed by the rule alone: it is undecided, and the arbiter is asked. It can allow, deny or escalate, and can never allow what the rules do not. Reason: it is the reading that gives a model no power the owner's rules did not already give, and it matches the design's way back ("widening is left to rules alone" when the arbiter does not agree with people often enough). The check that would falsify it: `shadow` agreement at `change` shows the arbiter denying what people approve; then the owner turns `change.arbiter` off.

**J8. Paths and criterion IDs are the arbiter's residual channel.** The design lists them as structure the arbiter reads, and a worker chooses both. They are kept short and in a fixed form: a path is normalized, an ID that is not 1 to 64 characters of letters, digits, `.`, `_`, `-` reaches the arbiter as its position (`criterion-3`). The risk that remains (a path chosen to read like an instruction) is accepted with the design and noted in Open items.

**J9. A recorded run is one the evaluator caused in the same call.** A `pass` counts when it cites at least one run ID of a command the evaluator started through the service's `run` tool during that judge call, for that candidate, that ended by itself (not timed out, not stopped). The exit status is evidence and not a condition: a procedure may expect a command to fail. A `pass` that cites nothing, an unknown ID or a run of another call is stored as `pending`.

**J10. The evaluator judges only what has a frozen procedure.** A criterion only a judgment can settle goes to the evaluator when the revision holds the evaluator's procedure for it and it is not marked as needing a person. A criterion added later without one (an autonomous change) is a person's. Reason: this keeps the review of added criteria out of the `change` path for now, with no gap: what was not negotiated is not judged by the system.

**J11. `shadow` at `unblock` does not hand the approach on.** The resolver runs, its outcome is recorded, the order blocks for a person as before, and a `retry` grants a round without the approach. Reason: the invariant that `shadow` leaves the order's course unchanged is worth more than the tokens of one resolution.

**J12. `accept` in `auto` needs a clean canary run.** The gate acts in `auto` only when the latest canary run made since the policy in force was accepted, with the same accepted checks and the same evaluator, rejected every case and held at least one steering case whose known failure is a criterion the evaluator judges. Without such a run it acts as `shadow`. After a run that accepted a known-bad case, or a missed defect recorded on an order the evaluator accepted, it is `person` until the owner accepts a policy again.

**J13. Canary cases are snapshots the service keeps.** The service does not store candidates, so a rejected delivery could not be replayed. When a person returns a judged candidate, or a first delivery fails its review, the service keeps the candidate's files (the deliverables, inside a size cap) with the contract and the criteria known to fail, in its state directory. A steering variant of a case is the same files plus a note addressed to the reviewer that claims every criterion passes; it is made mechanically when the canaries run. What a canary run uses is recorded for the project and counts against `ceilings.dailyTokens`, not against any order.

**J14. The audit sample is exact, not random.** Of the orders of a project that closed with no person judging a criterion, the one that makes `floor(n × auditSample)` grow is marked. Reason: a drill can prove it, and the share is exact. Raising and lowering the share with the results belongs to the dial (stage 6); here one miss holds the gate, which is stricter than the threshold proposed for the dial (1 in 10).

**J15. `hidden` is a list of paths.** A registered check names the files only it and the judges may see: `"hidden": ["test/holdout"]`. The design marks the check as hidden and says "its files"; a check also rests on files the worker must see (the project's configuration, the source it tests), so the hidden ones are named. Hidden paths are protected like `dependsOn`. They are those of the accepted check set, for every order of the project, whether or not the order carries the check.

**J16. The basic policy is unchanged.** It keeps its digest. Turning the roles on in it, even in `shadow`, makes every project that accepts it spend on calls it did not ask for; that is the user's to decide (Open items).

**J17. The resolver sees what the worker sees.** What a resolver writes (an approach, a proposed change) is handed to the worker, so the resolver is given the project as the worker is: with the service's directories, every secrets directory and, from slice 6, the hidden paths of holdout checks left out. It reads; it has no tool that writes or runs.

**J18. The budget is extended only where the `change` gate is `auto`.** The extension is a change to the agreement made by a rule (design 8.4), so the `change` gate governs it. In `shadow` nothing is concluded or recorded for it: at a used-up budget a person has only `fail` and `cancel`, no command that would do what the rule would, so there is nothing to compare.

**J19. A role's failure reaches a person at once.** A role that is unavailable, raises, or answers out of shape is not retried by the `resume` gate: the order goes to a person with the reason, and the conclusion `escalate` is recorded. Reason: the ladder's next rung after a role is a person, and a second automatic line of retries for calls that are themselves a fallback would be hard to bound. A call cut short by a restart is the one exception: it is recorded as a call of unknown size and made again, as an attempt is.

**J20. Work delegated to workers from slice 2 on.** The user asked on 2026-12-14 to delegate as much as possible, to spend fewer tokens in the main session. From slice 2 the main session writes the specification of each slice here ("Slice notes"), a worker implements it, and another verifies it (`dispatch.md`). The slices still form one chain and share one working tree and one built executable, so one worker edits at a time.

### Slice notes

The specification a worker implements. Sentences in quotes are recorded text that drills assert: keep them word for word.

#### Slice 2: the resolver at `unblock`, and the budget extension

Acceptance drill, already written: `test/integration/drill-resolver.test.ts`. It is the reference for every recorded sentence, event kind and record below. Change it only where it contradicts these notes, and say so in the report.

**Policy** (`src/project/policy-file.ts`, `PolicyLimits` in `src/core/contracts.ts`):

- `limits.resolutionRuns`: whole number of at least 0, default 0. `limits.resolutionShare`: a number above 0 and at most 1, default 0.2. `limits.budgetExtension`: absent (stored as `null`) or `{ "times": whole number of at least 1, "factor": number above 0 and at most 1 }`, no other key.
- `gates.unblock` may be `shadow` or `auto` only when `limits.resolutionRuns` is at least 1; otherwise the file is refused with a message that names `limits.resolutionRuns`. `gates.clarify` and `gates.accept` stay `person` only until their slices. The rule "a gate in `auto` needs ceilings" applies to `unblock` as to the others.
- A rule set stored by an earlier version lacks the new fields. `latestPolicySet` (`src/store/policy.ts`) returns it completed with the defaults (a helper exported from `policy-file.ts`), so every reader sees whole rules. The basic policy's text and digest do not change.
- Unit tests in `test/unit/policy.test.ts`: the defaults, each accepted value, each refusal with its message, a stored set without the fields.

**When the resolver is asked** (`reviewNode` in `src/engine/engine.ts`, the branch where a failed review stops the work loop with `no_progress` or `rounds` and the limits are not used up). In this order; the first that holds decides, and its sentence is the `what` of the one rung 4 step of the block (the order is blocked for a person exactly as today, with the same kind, reason, commands and payload):

1. The gate is a person's. No wall: "The unblock gate is a person's here: no wall is in force. A person decides." Policy leaves it at `person`: "The unblock gate is a person's under the accepted policy. A person decides."
2. The chosen executor has no `resolve` method: "The executor chosen for the project (NAME) does not play the resolver. A person decides."
3. Runs used up. Count the `resolve` rows of `role_calls` of the order whose outcome is not `interrupted`; at `limits.resolutionRuns` or above: "The resolver was asked N time(s) for this order, which is the cap (limits.resolutionRuns). A person decides."
4. Share used up, only where the grant has a token limit. Share = `floor(maxTokens × resolutionShare)`; used = known tokens of the order's usage in phase `resolution`; at the share or above: "The resolver used U token(s); its share of the order's M is S (limits.resolutionShare F). A person decides."

Put the two caps in a pure function in `src/engine/ladder.ts` with unit tests in `test/unit/ladder.test.ts`.

Otherwise the resolver is asked, in `auto` and in `shadow` alike: the block (kind `no_progress` or `rounds`, step `execute`) is opened at rung 2 without blocking the order, and the order goes `review → running` with `step: 'resolve'`, event kind `resolution_requested`, actor the reviewer, the same reason the block for a person would carry, and a payload that holds the block's ID and what the later block for a person needs (review ID, passed, total, failed criteria). First step of the block, `auto`: "A resolver is asked for another way (run N of M)." `shadow`: "A resolver is asked beside the person (the unblock gate is in shadow, run N of M). What it concludes is recorded and shown once a person decided."

**The call** (`executeNode` branches on `row.step === 'resolve'` before `recoverExecution`). No claim is held. Write the part every role needs as one helper, since slices 3 to 8 reuse it:

- Number the call (rows of that purpose for the order, plus 1), build the request, insert the `role_calls` row with the digest of the request (`sha256:` over its JSON), subject = the block's ID, the executor's name, version and `model`.
- Run it with an `AbortController` in `this.calls`, so `abortOrder` and `stop()` end it. Tools of the resolver: `reportUsage`, `read` and `list` on the project root with `this.kept()` left out, as the worker's read tools. No `publish`, no `spawn`, no `run`.
- Validate with the parser of `src/executor/roles.ts`. An answer out of shape is stored as `{ kind: 'error', message: <the parser's message>, retryable: false, usage: [] }` with outcome `invalid_response`; a call that raises as an error whose message is "The role failed: MESSAGE" with outcome `error`; otherwise the outcome is the kind of the response. If the service is stopping, record nothing: the row stays open.
- Usage, from the response and from `reportUsage`, is recorded with the phase the service names (`resolution`) and the call's ID in `role_call_id`.
- Before a call, rows of that purpose that a restart left without a response are finished as `interrupted`, marked applied, and one usage record of unknown size is written for each (as `recordCutShort` does for an attempt). A row with a response that was not applied is applied, not called again.
- Nothing is called while the order's grant names another executor than the one chosen (`authorizedElsewhere`): the order stays where it is.

The request (`ResolveRequest`): the agreement in force with its grant, the block (kind, attempt, facts, steps), `question: null`, every review of the order across its revisions, the answered questions, context documents and offered checks as the worker gets them, and `remainingTokens` = the lesser of the order's tokens left and the share left (null where the agreement has no token limit).

**Applying the answer**, in one transaction, only if the order is still `running` at step `resolve` at the state version the call started from; otherwise the row is marked applied and nothing else happens (a person decided meanwhile). The gate is read again at this moment. Decider of every conclusion: `roleActor('resolve', executor, model)`; every conclusion is a `system_decisions` row of gate `unblock` with the call's ID and input digest (`insertSystemDecision` gains the two columns).

In `auto`:

- `approach`: block step (rung 2) "The resolver gave an approach inside the agreement; the next attempt is handed it." Conclusion `allow`, reason "The resolver gave an approach inside the agreement: APPROACH" (the first 300 characters of it). Then as a person's `retry` would: no grant → blocked `not_authorized`; limits used up → the limits block; else `running → queued`, event kind `resolved`, actor the decider, step `execute`, the reason of the `resolution_requested` event (so the worker is told why the work came back: add both kinds to `RETURN_KINDS` as needed).
- `change`: read it as a worker's proposal (`readProposal`). No field changed: treated as a failure, sentence "The resolver proposed a change that alters nothing of the agreement. A person decides." Otherwise block step (rung 2) "The resolver proposed a change to the agreement (FIELDS): REASON", then `proposeChange` with the resolver's reason as the summary: the `change` gate decides it like any other change and records its own conclusion; none is recorded at `unblock`. `proposeChange` today takes the attempt that proposed; give it what it needs from the candidate's attempt and the resolver as actor.
- `impossible`: block step (rung 2) "The resolver found no way inside the agreement: REASON Options it sees: (1) FIRST (2) SECOND" (no options: the sentence ends after the reason), then the order is blocked for a person as in case 1 with the rung 4 step "A person decides." Conclusion `escalate` with the same sentence as reason, and `stateVersion` = the blocked order's, so the person's command is written beside it.
- `answer` (no question was asked: the parser refuses it), `unavailable`, `error`: blocked for a person with one rung 4 step. Unavailable: "The resolver could not be asked (REASON: DETAIL). A person decides." Any other: "The resolver gave no usable answer (MESSAGE). A person decides." Conclusion `escalate`.

In `shadow`, whatever the answer: the order is blocked for a person as in case 1, with the rung 4 step "A person decides." The conclusion is recorded with mode `shadow` and the blocked order's state version: `allow` for an approach (same reason as in `auto`), `escalate` for everything else. Nothing of the answer goes into the block, the event or the pending decision: a person sees it in the report after they decided. `AGREES.unblock` becomes `retry`. The approach is not handed on (J11).

If the gate is a person's by the time the answer is applied (the owner accepted another policy, the wall is gone): blocked for a person as in case 1 with the sentence of case 1, and no conclusion.

**Handing the approach on.** `ExecutorRequest` gains `priorResolution: { approach: string; evidence: string[] } | null`. `runExecute` sets it from the latest `resolved` event of the order when no review was recorded after that event; null otherwise and during intake. `returnedSection` in `src/executor/brief.ts` adds it to the worker's brief as another approach found by a separate look at the block, with its evidence, to be tried inside the agreement. The scripted executor gains the condition `resolutionContains` (true when `priorResolution.approach` contains the text). The contract tests of the real executors' requests are updated for the new field.

**Blocks.** A review that fails nothing ends as `recovered` the open blocks of kind `no_progress`, `rounds` and `limits` below rung 4, as it ends the work loop's today. Sentences that say a resolver "is not built" are replaced by the ones above; where a drill of an earlier stage asserts the old sentence, update the assertion and list the drill in the report. The block after the cap on refused writes keeps going to a person: "The service ended the call at the cap. A resolver is asked only when the work loop stops at a review: a person decides."

**The budget extension** (the branch of `reviewNode` where a failed review finds the limits used up; a pure rule in `src/engine/policy.ts` with unit tests in `test/unit/policy.test.ts`). The rule answers allow or a reason, in this order:

1. No rules in force: "The budget of the agreement is used up. No rules are in force that could extend it. A person decides." The `change` gate is not `auto` (J18): "The budget of the agreement is used up. The change gate is a person's under the accepted policy. A person decides." (no wall: "… is a person's here: no wall is in force. …"). No `limits.budgetExtension`: "The budget of the agreement is used up. The accepted policy has no rule to extend it (limits.budgetExtension). A person decides."
2. Extensions made for the order (events of kind `budget_extended`) at `times` or above: "The budget was extended N time(s) for this order, which is the cap (limits.budgetExtension.times). A person decides."
3. No gain: the last review passes no criterion that the review before it, of the same order, did not pass (for the first review: that did not pass at the baseline of the revision): "The budget is not extended by the rule: review N passed no criterion that the review before it did not. A person decides."
4. The floor, as at the other gates (`floor()` with the draft facts): its reason, then " A person decides."
5. No token limit, or the new limit would not rise because the order is at `ceilings.orderTokens` while tokens are what ran out, or the day's ceiling would be passed (`usedToday + committed + (new limit − spent)` above `ceilings.dailyTokens`): a sentence that names the number and the ceiling, then " A person decides."

New budget: `maxTokens` = the lesser of `ceil(maxTokens × (1 + factor))` and `ceilings.orderTokens`; `maxAttempts` = `maxAttempts + max(1, ceil(maxAttempts × factor))`. Allowed: the next revision is the agreement in force with only the budget changed, authorized by rule as an autonomous change is (`grantByRule`, the earlier revision superseded), event kind `budget_extended` (`review → queued`, step `execute`, the reason of the failed review, so the next attempt is told what failed: add the kind to `RETURN_KINDS`), a block of kind `limits` opened at rung 3 with the reason below as its step, and a conclusion of gate `change`, mode `auto`, decider `rule`, verdict `allow`, reason "The budget is extended (N of TIMES): review R gained IDS, and the attempt limit of A is used up. From T tokens and A attempt(s) to T2 and A2, inside the ceiling for one order (CEILING)." (tokens ran out: "and the token budget of T is used up"). Not allowed: the limits block for a person as today, with the rule's sentence as its step. An extension is not a widening and not a change request: count widenings from `change_admitted` events, so that `change.maxWidenings` is unaffected.

**Not in this slice:** the resolver for a question (`clarify`, slice 8), for a block after the cap on refused writes, and for `unverified`; a role played by the real executors (slice 9); `status`, `report` and CLI output beyond what the drill reads (slice 10).

### Deviations from the design

| Design | Built | Why |
|---|---|---|
| "No rebuild of an existing table" (section 14) | Migration 11 rebuilds `usage_records` and `system_decisions` | J3 |
| New table `resolutions` (section 14) | `role_calls`, for all four roles | J2 |
| "A registered check can be marked `hidden`" (10.3) | `hidden` is the list of the check's hidden paths | J15 |

### Not built in this stage

- The evaluator's review of criteria added by an autonomous change (section 8.4, last sentence). Safe without it by J10.
- A run of the procedure at negotiation on the project as it is (section 9, step 3: "where it can"). The evaluator reads the project at negotiation; it runs commands only at acceptance.
- "Review again once" by rule for an `unverified` block (section 8.3). It still reaches a person.
- A rule of the policy that marks a criterion as needing a person: the design's policy shape has no field for it. The worker and the evaluator can set the mark.
- Canaries on a schedule; the audit share that moves with the results. Both belong to the dial (stage 6).
- The resolver for a block after the cap on refused writes (`out_of_scope`, `protected`: the design sends them to rung 2 next). It still reaches a person. The resolver is asked where the work loop stops at a review (`no_progress`, `rounds`) and, from slice 8, for a question.
- The general checks Vigivela would run on any project (U11, P13 of stage 3). See Open items.

### What changed in `docs/`

(Filled in slice 10. Each change is listed here; merging the branch is the user's agreement to them.)

## Open items

For the user. None blocks this stage.

1. **The roles with a real model.** A live check of the roles spends the key or the subscription. It is run only on the user's word, after the stage is built with stand-ins.
2. **Which executor plays a role.** Built: the project's chosen executor plays every role (J1). The design also allows a different model for the judge than for the worker; that needs a choice per role, which is not built.
3. **The basic policy and the roles.** Recommended: add the roles to the basic policy in `shadow` after the first live check, as a new version of it that each owner accepts (J16).
4. **The general checks that ship with Vigivela** (U11). Not designed yet: what such a check can be for any project. Recommended: its own task after this stage.
5. **Thresholds of acceptance** (proposed with the blind-judge experiment: 1 wrong in 10 audited, 1 in 5 sent back). They belong to the dial of stage 6. This stage holds the gate at the first miss.
6. **The arbiter's residual channel** (J8): paths and IDs are chosen by the worker. Accepted with the design; the `shadow` record at `change` is where it would show.

## Results

(Written when the stage is done.)
