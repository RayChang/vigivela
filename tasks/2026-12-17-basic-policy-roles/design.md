# The roles in the basic policy, in shadow: design

Step 4 of the first version. The user agreed to the proposal in `todo.md` on 2026-12-17 (D1 there). This file says what is built and how it is accepted.

## What changes

The text of the basic policy (`BASIC_POLICY_TEXT`, `src/project/policy-file.ts`) becomes:

```json
{
  "schemaVersion": 1,
  "gates": { "start": "shadow", "change": "auto", "resume": "auto", "unblock": "shadow", "clarify": "shadow", "accept": "shadow" },
  "admission": [
    { "id": "inside-the-project", "writes": ["."], "capabilities": ["workspace.write"], "maxTokens": 400000, "maxAttempts": 4 }
  ],
  "change": { "widenBeside": true, "maxWidenings": 3, "maxRequests": 6, "arbiter": true },
  "acceptance": { "evaluatorMayJudge": true, "evaluatorMayRun": true },
  "limits": { "negotiationRounds": 2, "resolutionRuns": 2 },
  "ceilings": { "orderTokens": 600000, "dailyTokens": 3000000, "ordersPerDay": 20 }
}
```

Left at their defaults, and so not written: `limits.resolutionShare` (0.2), `acceptance.auditSample` (0), `limits.budgetExtension` (none), the caps of stage 2. Its digest changes. In the program only the comment above the text changes with it (it describes the earlier contents): every behaviour the text turns on was built in stage 5 and in step 2 and is already reached by a policy file that says the same, and what `vigivela policy` prints of the roles is made from the rules. A fresh reader confirmed this from the code on 2026-12-17.

## What holds

1. **An owner who accepted the earlier basic policy keeps it.** The service keeps its own copy of each accepted policy (rules and digest), so a project that accepted the earlier text decides by it until its owner accepts the new one. Nothing is migrated, and no role is called for that project's orders.
2. **Only an owner's acceptance brings it in force**, with the digest of the new text; the digest of the earlier text is refused at `policy accept --basic` as any digest that is not the one shown.
3. **Shadow, with two exceptions the user chose.** At `unblock`, `clarify` and `accept` a person decides as without a policy, and what the role concluded is recorded and kept from the person until they have decided. Two settings are not shadow, and so differ from "Stage 5's roles go live in `shadow` first" (`tasks/2026-12-12-autonomous-delivery-design/design.md`) and from the plan's words for step 4; the user chose both (D1 of `todo.md`):
   - The evaluator reviews the draft contract before `start`, up to two rounds, and its objections make the worker revise the draft. The person approving the draft at `start` reads the procedures the evaluator wrote into the criteria and any objection left. Where negotiation is on, the rules' `allow` at `start` stands only with the evaluator's agreement, in `shadow` too, so the conclusions recorded at `start`, and the counts of agreement `vigivela policy` shows for it, can differ from what they were under the earlier basic policy.
   - An autonomous change is first put to the arbiter, in `auto` since `change` is `auto`: it may allow it, refuse it or leave it to a person; it is never asked about what the rules do not allow, nor for an order with no tokens left.

   The order of the work also differs from Open item 3 of `tasks/2026-12-14-judging-roles/todo.md`, which recommended this after the first live check (J16 kept the basic policy unchanged until the user decided): the plan of the first version, which the user took on 2026-12-16, puts it before the live runs, and the user confirmed it on 2026-12-17.
4. **A role is asked only where it can be.** As the specification already says: no role without a wall in force, without an executor that plays it, or past the order's limits; a person decides then.
5. **What it costs is bounded by the ceilings it already had.** The role calls use the order's tokens (the resolver within 0.2 of them), under the same `orderTokens`, `dailyTokens` and `ordersPerDay`. The roles are played by the project's chosen executor: on a subscription the plan's allowance, on the model API the key's money.

## Acceptance criteria

1. The new text parses as a policy of this version, with its gates, `change`, `acceptance` and `limits` as above and the defaults named above for what it leaves out.
2. A project with no policy file is offered the new text and digest by `vigivela policy`; `policy accept --basic --digest <new digest>` accepts it; the earlier digest is refused and nothing is accepted.
3. A project whose accepted policy is the earlier basic text (its stored rules written as an earlier version wrote them, without the fields added since) keeps it in force after the service of this version starts, with a wall in force and an executor that plays every role: its rules in force have `change.arbiter` false, `limits.resolutionRuns` and `limits.negotiationRounds` 0 and `acceptance.evaluatorMayJudge` false; `vigivela policy` names the earlier digest as the one in force; and an order is worked to its close with no role asked.
4. The same project is told of the new one and can take it: `vigivela policy` says the basic policy of this version differs from the accepted one, which stays in force, and offers it with its digest; `vigivela doctor` names the policy as attention; after `policy accept --basic --digest <new digest>` the new rules are in force.
5. With the new basic policy accepted, a wall in force and an executor that plays the roles (the scripted stand-in, and the stand-in of Claude Code), one order shows each role at work:
   - the evaluator reviews the draft before `start`, an objection makes the worker revise it, and the person approving the draft reads the evaluator's procedures and, where it still objected at the cap of two rounds, the objections left; the `start` conclusion is `allow` only with the evaluator's agreement;
   - the resolver is asked at `unblock` or `clarify`, the person decides, and the resolver's answer reaches neither the person before they decided nor the worker; after two runs the next block or question goes to a person with no resolver call;
   - an autonomous change goes to the arbiter first, and a change the rules do not allow does not;
   - the evaluator judges at `accept` with a `pass` that cites a run the service recorded, and the person judges;
   - each recorded conclusion appears beside the person's decision in the report, and the usage of every role call is counted in the order's tokens.
6. With the new basic policy accepted and no wall in force, an order is worked with no role asked, and a person decides at every gate. That an executor that does not play a role is never called, and that the resolver stays within its share of the tokens, hold for any accepted policy and are drilled in stage 5 (`drill-negotiate`, `drill-resolver`, `drill-arbiter`, `drill-judge`); this task does not repeat them.
7. `vigivela policy` prints what the new basic policy gives the evaluator and the roles.
8. The specification says the new contents in its paragraph "The basic policy", says that a project that accepted the earlier version keeps it until its owner accepts this one, and no longer lists "the roles in the basic policy" among what is left for later stages.
9. `bun run build`, `bun run typecheck` and `bun run test` pass on Linux and on a Mac.

## Not in it

- Any role in `auto`, a canary run, or an audit sample.
- A run with the real Claude Code: step 5, on the user's word for each.
