# Stage 3: the owner's rules

Branch `feature/policy-rules-gates`, based on `develop` at `d1a1701`.

Stage 3 of the autonomous delivery design (`tasks/2026-12-12-autonomous-delivery-design/design.md`, sections 6, 8.1, 8.4, 9 step 4, 11.1, 12; plan, "Autonomous delivery stages", row 3): the policy file and its acceptance, the modes of the gates, admission and the autonomous change by rules alone, the `standing_policy` authorization, the ceilings, and the records of `shadow`. It also settles U11: what a project uses that has no rules of its own.

No model is involved: every decision of this stage is a rule in code. The arbiter, the evaluator and the resolver are stage 5.

## Checklist

- [x] Slice 1: the policy file. `.vigivela/policy.json` validated field by field; `vigivela policy` and `vigivela policy accept [--digest]`; `project_policy_sets`; the rules in force are the latest accepted policy; the test-only source of stage 2 is removed and its drills accept a real policy
- [x] Slice 2: system decisions. `system_decisions`; `shadow` at `resume` (the retry the service makes by itself stays in the event log, P21)
- [x] Slice 3: the `start` gate. Admission by rule, `standing_policy`, the ceilings at admission; `shadow` at `start`
- [x] Slice 4: the `change` gate. The autonomous change by rule: a new revision with its standing checks and its own authorization; what reaches a person; `shadow` at `change`
- [x] Slice 5: the basic policy that ships with Vigivela (U11): `vigivela policy accept --basic`
- [x] Slice 6: `status`, `report`, `policy` output; spec and plan text; contract tests
- [x] `bun run build`, `bun run typecheck`, `bun run test`
- [x] Mutation checks of the new rules
- [x] Independent verification (`dispatch-verifier`, fresh context) → `VERDICT: PASS`
- [x] KB capture (decision page, lessons, log), KB lint
- [x] Results section

## Acceptance criteria

Each is a drill in `bun run test` with the scripted executor, behind the wall, unless it says otherwise.

1. An order an admission rule covers starts without approval, authorized with `standing_policy` (the digest of the policy and the rule are on the authorization); one outside every rule waits for approval as before.
2. A policy with a gate in `auto` and no ceilings is refused, and so is one that names a field or a gate mode this version does not act on.
3. A widening inside what the policy allows becomes a new revision with its standing checks and its own authorization; the earlier revision is unchanged and marked superseded.
4. A proposal that rewords one existing criterion, or drops a stop condition, waits for a person. One that lists a protected file waits for a person.
5. An order that would pass a ceiling waits for a person.
6. In `shadow` the person decides, the system's decision is recorded beside it, and agreement and disagreement are counted.
7. With no accepted policy every earlier drill passes unchanged. Without a wall every gate is a person's whatever the policy says.
8. A project with no policy file can accept the basic policy that ships with Vigivela with one command; a policy file of its own, once accepted, takes its place.
9. A decision the system took is in the report with the policy's digest and the rule.
10. `bun run build`, `bun run typecheck` and `bun run test` pass.

## Working notes

### Invariants

- A gate is the system's only where an accepted policy says so and a wall is in force (U8). Everything else is a person's, as before this stage.
- The floor (design 12) is code. No field of a policy removes an item of it.
- The system never widens what it may do: a rule can admit and can add obligations and room inside bounds the owner accepted; it cannot relax a criterion, drop a stop condition, raise a budget, or touch what a check rests on.
- A shipped migration is immutable; new tables and columns only.

### Decisions

- **P1 The policy file holds what this stage acts on, and nothing else.** `schemaVersion`, `gates`, `admission`, `change`, `ceilings`, `limits`. A field of the design's illustrative shape that is not built (`acceptance`, `import`, `network`, `externalEffects`, `alsoAsk`, the limits of the later rungs) is refused as unknown. A rule the owner reads in an accepted policy must be one the service applies.
- **P2 A gate that no rule can decide yet accepts `person` only.** `clarify`, `accept` and `unblock` need the roles of stage 5. A policy that sets one of them to `auto` or `shadow` is refused, with that reason. Otherwise a later version would start deciding under a policy that was accepted when the word did nothing. `start`, `change` and `resume` accept all three modes.
- **P3 Accepted like the checks.** The same steps and the same refusals: shown with its digest, accepted by the digest the owner reviewed, kept by the service as its own copy, the latest accepted set in force. `vigivela init` accepts nothing.
- **P4 `auto` needs ceilings.** A policy with any gate in `auto` and without all of `ceilings.orderTokens`, `dailyTokens` and `ordersPerDay` is invalid (design 6).
- **P5 A day is the last 24 hours.** `dailyTokens` and `ordersPerDay` count over the 24 hours before the decision, not over a calendar day: no time zone, no burst at midnight. Tokens are the known tokens of every call recorded for the project's orders.
- **P6 A ceiling stops the system from deciding, not a person.** At a ceiling the gate goes to a person (the floor, item 3). An order a person approved runs inside its own budget as before; this stage does not stop running work at the daily ceiling.
- **P7 Admission by rule.** An entry covers a draft when every deliverable lies under one of its `writes` (`"."` is the whole project), every required capability is in its `capabilities`, and the draft's budget has a token limit and is inside the entry's `maxTokens` and `maxAttempts`. A covered draft is still a person's when: it would pass a ceiling; a deliverable is something a check rests on (the floor, item 5); every tool criterion already passes (nothing left to prove, design 9); a criterion cannot be checked as written; the checks file in the project is not the accepted one.
- **P8 The autonomous change by rule.** By structure (design 8.4): every old deliverable and every old criterion is there unchanged, every other field of the agreement is identical, the budget is unchanged. Each added path lies inside `change.widenWithin`, or, where `change.widenBeside` is true, in a directory that already holds a deliverable and is not the project root. The order has had fewer than `maxWidenings` widenings and has made fewer than `maxRequests` change requests. Not a protected path, nothing a check rests on. Anything else is a person's. A raise of the budget by rule (`budgetExtension`) is not built: it belongs to `unblock`.
- **P9 `Authorization.policy` gains `'standing_policy'` inside `schemaVersion` 1** (T3 of the design, for this field). The record was written for it (spec, Versioned records: "A project can later pre-authorize bounded work through the same authorization record"), no reader outside this repository exists before the pilot, and the new value appears only in a project whose owner accepted a policy. `policyDigest` and `ruleId` are new optional fields.
- **P10 Decisions of the system have their own table.** `system_decisions`: gate, mode, decider, verdict (`allow`, or `escalate` when the rules would have asked a person), reason, policy digest, rule, the order and revision, and for `shadow` the person's command and whether it agreed. `autonomy.decisions` of the report keeps its shape (the decisions taken without a person) and gains the digest and the rule; what the rules concluded where a person decided is a new part, `autonomy.referred` (the conclusions in `shadow`, and in `auto` the ones that said a person decides), each with the person's command.
- **P11 The basic policy (U11) is accepted once, like any policy.** It is part of the program, has a version and a digest, and is offered when the project has no policy file: `vigivela policy` shows it, `vigivela policy accept --basic` accepts it. My reading of the user's decision, taken because the floor they accepted (item 1) says that accepting a policy always reaches a person, and because a policy that came into force by itself would give every registered project new autonomy at an upgrade. What would change it: the user says the basic set must be in force with no step at all.
- **P12 What the basic policy holds.** U1 with what this version can decide: `start` in `shadow`, `change` and `resume` in `auto`, the other gates a person's. One admission rule for work anywhere inside the project with the capability to write there. No fixed paths for widening, since a built-in policy cannot know a project's folders: `widenBeside` instead. The ceilings and limits of the design's example.
- **P13 Only the policy half of U11 is built here.** The user spoke of basic, general check conditions. What every project gets with no rules of its own is, today: strict scope at import, protected paths, the wall, and with the basic policy the caps and ceilings. General checks the service could run by itself on any project (no credentials in what is delivered, no conflict markers, data files that parse) need a kind of check that is not a project's command; they are designed with acceptance (stage 5), where the result of the blind-judge experiment belongs too. Recorded in Open items for the user.
- **P14 Dispatch: main session, with a read-only verifier.** One dependency chain through `src/engine/engine.ts`, the store and the shared records (`dispatch.md`).
- **P15 A conclusion in `shadow` is kept from the person until they have decided.** The waiting reason says why the rules did not act only where the gate is `auto`. In `shadow` the person is asked exactly as without a policy; otherwise agreement would measure how often a person follows a hint.
- **P16 What counts against `dailyTokens`.** The known tokens of every call recorded for the project in the last 24 hours, plus what the open orders the service started may still spend of their limits, plus what the order being decided may still spend. An order's own use is in the first term, so only the rest of its limit is added. An order a person approved adds what it used, not what it may still use: the ceiling bounds what the system commits.
- **P17 A change adds nothing to the day.** The budget of a widened order is unchanged, so `change` is checked against `orderTokens` only. A change request uses an attempt, as before this stage (`drill-revision`, "attempt limits count across revisions"): an order that widens twice needs three attempts.
- **P18 At `change`, a criterion that already passes is no objection.** Work is under way, so the project may already hold what the added criterion asks. At `start` it is one: nothing would be left to prove.
- **P19 No command withdraws a policy.** The owner accepts a policy that leaves every gate to a person; a retry the service had scheduled is then withdrawn at once (`rulesChanged`). A command of its own is a follow-up.
- **P20 A standing check that applies to a folder counts as reading a deliverable added there.** This is the baseline's existing rule (`takeBaseline`), used unchanged at the gate. The owner registered that check for everything in the folder. It is the second of the three places the blind judge pointed at (`tasks/2026-12-12-blind-judge-spike` on its branch), so it is in Open items for the user.
- **P21 The retry by the service stays in the event log.** Stage 2 recorded it as the event `resumed`; the report still reads it there and adds the policy's digest from the event. `system_decisions` holds the conclusions at `start` and `change`, and at `resume` only the ones in `shadow`. Writing the retry to both would have meant two sources for one fact.
- **P22 `docs/` on the branch.** As in stage 2, the spec and the plan say what the stage built, and every change is listed in Results. Merging them is the user's agreement.
- **P23 The first admission rule that covers an order admits it.** Rules are tried in the order of the file; the authorization names that one.

## Open items

For the user:

1. **U11, what was built and what was not.** Built: a basic policy that ships with Vigivela, accepted with one command by a project that has no policy file (P11, P12). It is my reading that it must be accepted once and never comes into force by itself. Not built: general checks that Vigivela runs on any project (P13). Not designed either, although the design's U11 row said it would be designed with stage 3: finding the rules a project already has at `init`, and a draft of a policy and checks written from them. The draft needs a model, and this stage has none. Recommended: keep the basic policy as it is; design the general checks with acceptance in stage 5, and the finding and drafting with stage 4, when a real executor is connected.
2. **A standing check counts as reading an added deliverable** (P20). Recommended: keep. The other reading (only a criterion that names the file counts) would send most widenings in a project with folder-wide checks to a person.
3. **A change request uses an attempt** (P17). With autonomous changes an order can run out of attempts without a failed review. Recommended: keep until real executors are tried (stage 4), then decide with data.

Follow-ups, not started:

4. A command that withdraws a policy (P19). `src/cli/main.ts`, `src/service/handlers.ts`.
5. Stopping work that is already running when `dailyTokens` is reached (P6). `src/engine/engine.ts`, where a call's usage is recorded.
6. Raising a budget by rule (`budgetExtension`, P8): belongs to `unblock`, stage 5.
7. General checks for a project with no rules of its own (P13): stage 5.
11. Finding a project's existing rules at `init` and drafting a policy and checks from them (U11 in `tasks/2026-12-12-autonomous-delivery-design/design.md`). Deferred: the draft needs a model; proposed for stage 4.
8. `src/engine/engine.ts` `runCommandChecks` reads the accepted check set once before its loop, so checks accepted while a review runs are not seen by that review. Found by the blind judge (five of its rejections of clean files). Not confirmed as a defect; needs a drill that accepts new checks during a review.
9. `changeVerdict` (`src/engine/policy.ts`) trusts its caller for the list of changed fields. Moving `changedFields` beside it would let it compute the list itself. Deferred: it means moving code out of `src/engine/engine.ts` for no change in behaviour.
10. `changeVerdict` compares criteria with the check's registration included (see Verification 4). Deferred: it errs towards a person, and the right comparison is the one `changedFields` makes, which item 9 would share.

## Results

Starting commit: `d1a1701` (`develop`), with the blind-judge commit `17e3f7d` fast-forwarded underneath so the two branches merge in order. Merged into `develop` (see "Merge").

Commands and what they showed, on the final tree:

- `bun run typecheck` → exit 0.
- `bun run build` → `dist/vigivela` compiled, exit 0.
- `bun run test` → 238 pass, 0 fail, 40 files (run again after the last change to the code; see "Verification").
- The drills of the acceptance criteria: `test/integration/drill-policy.test.ts`, 9 drills, one for each of criteria 1 to 9 (criterion 7's first half is the earlier drills passing unchanged in the whole suite). Unit tests: `test/unit/policy.test.ts`, 15 tests. The version 8 database upgraded in place: `test/unit/database.test.ts`.

Mutation checks (acceptance of the tests themselves): 110 single changes to the new rules, each applied alone and run against the tests named for it, by a script kept outside the repository.

- First run: 104 caught, 6 not. All 35 changes to the engine, the service and the report were caught by the drills.
- The six: five were missing assertions in `test/unit/policy.test.ts` (the day's ceiling gives nothing back for an overspent order; an unknown gate name; a rule ID used twice; agreement counted only for conclusions in `shadow`; an order counted once however many records of its start). Each now has one, and a second run of those five → 5 caught.
- The sixth was a line too many: `paths` in `src/project/policy-file.ts` tested for an absolute path before calling the normalizer, which refuses one itself. The guard is removed; `/etc`, `/` and a value that is not a string are each refused in the unit tests.
- After each run the script's own check found every original line in place, and the build was made again from the unchanged source.

Mistakes found while building, all in the tests and all found before any commit (each is a lesson on `kb/wiki/lessons/policy-and-rules.md`):

- Three drills timed out waiting for closure. The standing check tested one file while other orders delivered other files; an attempt limit of 2 was used up by two change requests; the scripted executor had no step for the second call after a returned change.
- A drill expected "no check reads the added deliverable" in a project whose standing check applies to the folder. That check counts as reading it (P20), so the case moved to a project without one.

### Verification

An independent verifier (fresh context, read-only) ran `bun run typecheck`, `bun run build` and `bun run test` itself (238 pass, 0 fail), named the drill that proves each of criteria 1 to 9, recounted the tests, read the migration (version 9 only adds; versions 1 to 8 untouched), compared the `docs/` list with the diff, checked the mutation numbers against the script's records without running the mutations again, and fed the verdict functions and the parser 34 edge cases of its own → **`VERDICT: PASS`**, with four low-severity points:

1. `touchesConfig` and the parser compared `.vigivela` with regard to case, so `.VIGIVELA/x` was not refused by them. The engine refused it one step earlier (the checks compare paths without regard to case), so nothing was open. Fixed after the verdict, red first: three cases in `test/unit/policy.test.ts` failed, then `src/project/policy-file.ts` folds case as the checks do. This fix was not verified again by a second reader; the whole suite was run after it.
2. `changeVerdict` takes the list of changed fields from its caller. The one caller computes it over every field (`changedFields` in `src/engine/engine.ts`). Left as it is; Open item 9.
3. This file pointed at a section "Verification" that did not exist. It is this section.
4. `changeVerdict` compares a criterion with the registration of its check included, so a criterion resolved again against a newer accepted check set may reach a person where it need not. It errs towards a person. Left as it is; Open item 10.

Not done, and why:

- The follow-ups in Open items 4 to 11.

### Merge

On 2026-12-12 the user asked for the push and the merge, which is also their agreement to the changes in `docs/` listed below. Before the push the whole outgoing change (5 commits against `develop`: the blind-judge experiment and this stage; 11,195 added lines; every commit message) was searched for private details on plain git output saved to a file. The search found the made-up path of `test/unit/wall.test.ts` over the tree, which shows it works, and nothing in the outgoing lines; in the commit messages only the author name and the session trailer every earlier commit carries. The repository was public with no open pull request. `git push origin feature/policy-rules-gates:develop` → a fast-forward, `d1a1701..f49bcbc`.

The three points of Open items 1 to 3 are still the user's to confirm; the merge does not settle them.

### What changed in `docs/`

- `docs/vigivela-implementation-spec.md`: a row for `vigivela policy` in the command table; `authorization` in the `WorkOrder` row (`standing_policy`, `policyDigest`, `ruleId`); `autonomy.decisions` and `autonomy.referred` in the `DeliveryReport` row; the sentence on the test-only source of rules replaced; the withdrawn retry reworded; a new part "What stage 3 built" under "Autonomous delivery".
- `docs/vigivela-implementation-plan.md`: one paragraph after the stage table saying that stage 3 is built and what was left, including the part of U11 that was to be designed with this stage and was not.
