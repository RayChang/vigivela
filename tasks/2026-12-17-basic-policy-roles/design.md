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

Left at their defaults, and so not written: `limits.resolutionShare` (0.2), `acceptance.auditSample` (0), `limits.budgetExtension` (none), the caps of stage 2. Its digest changes. Nothing else in the program changes for it: every behaviour it turns on was built in stage 5 and in step 2 and is already reached by a policy file that says the same.

## What holds

1. **An owner who accepted the earlier basic policy keeps it.** The service keeps its own copy of each accepted policy (rules and digest), so a project that accepted the earlier text decides by it until its owner accepts the new one. Nothing is migrated, and no role is called for that project's orders.
2. **Only an owner's acceptance brings it in force**, with the digest of the new text; the digest of the earlier text is refused at `policy accept --basic` as any digest that is not the one shown.
3. **Shadow, with two exceptions the user chose.** At `unblock`, `clarify` and `accept` a person decides as without a policy, and what the role concluded is recorded and kept from the person until they have decided. The two exceptions: the evaluator's review of the draft contract before `start` (up to two rounds) changes the draft, and the person approving it at `start` reads any objection left; and an autonomous change is first put to the arbiter, which may allow it, refuse it or leave it to a person, and is never asked about what the rules do not allow.
4. **A role is asked only where it can be.** As the specification already says: no role without a wall in force, without an executor that plays it, or past the order's limits; a person decides then.
5. **What it costs is bounded by the ceilings it already had.** The role calls use the order's tokens (the resolver within 0.2 of them), under the same `orderTokens`, `dailyTokens` and `ordersPerDay`. The roles are played by the project's chosen executor: on a subscription the plan's allowance, on the model API the key's money.

## Acceptance criteria

1. The new text parses as a policy of this version, its rules equal those of the text its digest is taken of, and its gates, `change`, `acceptance` and `limits` are as above.
2. A project with no policy file is offered the new text and digest by `vigivela policy`; `policy accept --basic --digest <new digest>` accepts it; the earlier digest is refused and nothing is accepted.
3. A project whose accepted policy is the earlier basic text (stored as an earlier version accepted it) keeps it in force after the service of this version starts: `vigivela policy` names the earlier digest as the one in force, and an order runs with no role asked.
4. With the new basic policy accepted, a wall in force and an executor that plays the roles (the scripted stand-in, and the stand-in of Claude Code), one order shows each role at work in shadow: the evaluator reviews the draft before `start` and the person approves the draft; the resolver is asked at `unblock` or `clarify`, the person decides, and the resolver's answer reaches neither the person before they decided nor the worker; an autonomous change goes to the arbiter first; the evaluator judges at `accept` with a `pass` that cites a run the service recorded, and the person judges. Each recorded conclusion appears beside the person's decision in the report.
5. With the new basic policy accepted and no wall in force, an order is worked with no role asked, and a person decides at every gate.
6. `vigivela policy` prints what the new basic policy gives the evaluator and the roles.
7. The specification's paragraph "The basic policy" says the new contents, and that a project that accepted the earlier version keeps it until its owner accepts this one.
8. `bun run build`, `bun run typecheck` and `bun run test` pass on Linux and on a Mac.

## Not in it

- An owner told that a newer basic policy exists (Open item 1 of `todo.md`).
- Any role in `auto`, a canary run, or an audit sample.
- A run with the real Claude Code: step 5, on the user's word for each.
