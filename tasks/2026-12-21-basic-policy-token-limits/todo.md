# The basic policy without token limits (open item 29)

Branch `feature/basic-policy-without-token-limits`, from `origin/develop` at `1109872`.

The user decided on 2026-12-19 and 2026-12-20: no token limits for now, until there is enough data to judge them by. The basic policy names three: 400,000 tokens for an order its admission rule lets in, 600,000 for an order and 3,000,000 a day (`BASIC_POLICY_TEXT`, `src/project/policy-file.ts:345`). They come out of it. The executor's own limit is off unless the owner sets it, and it stays as it is. Handed over by the session on the home server, which runs the whole suite before a merge; this task runs only the files it names.

## What each of the three does today (read before any change, at `1109872`)

### Where an order's token limit comes from

The draft's budget is the one the executor was chosen with: `toProposal` puts `limits.budget` in place of what the intake wrote (`src/executor/brief.ts:50-61`), and `toResponse` takes it from the agreement in force or else from the executor (`src/executor/brief.ts:77`). Setup leaves it without a token limit unless the owner sets one (`src/cli/setup.ts:84-88`; drilled in `test/integration/setup.test.ts:93`, "no token limit"). So with the defaults, every order has `budget.maxTokens: null`.

### What lets the three be written at all

- `admission[].maxTokens` is required, a whole number of at least 1 (`src/project/policy-file.ts:141`).
- `ceilings` must give all three of `orderTokens`, `dailyTokens` and `ordersPerDay` (`src/project/policy-file.ts:169-180`).
- A policy with any gate in `auto` must give `ceilings` (`src/project/policy-file.ts:277-280`). The basic policy has `change` and `resume` in `auto`, so it cannot simply leave `ceilings` out.
- Types: `AdmissionRule.maxTokens: number` (`src/core/contracts.ts:622`), `Ceilings` (`src/core/contracts.ts:643-647`).

### 1. `admission[0].maxTokens`: 400,000 (rule `inside-the-project`)

- **`start` gate**, `shadow` in the basic policy. `uncovered` (`src/engine/policy.ts:65-67`) covers a draft only when its budget has a token limit (66) of at most 400,000 (67). Reached through `covering` (`src/engine/policy.ts:73-82`) from `admissionVerdict` (`src/engine/policy.ts:100-101`), which the engine asks when a draft is complete (`src/engine/engine.ts:1553`). In `shadow` the conclusion is only recorded beside the person's decision. With the executor's limit off, the conclusion is always `escalate`: "No admission rule covers the order (inside-the-project: the order has no token limit)".
- **`change` gate**, `auto` in the basic policy. `changeVerdict` asks the same `covering` for the widened order (`src/engine/policy.ts:197-198`), from `src/engine/engine.ts:2641`. **This is where the limit acts today:** an autonomous change of an order without a token limit, or with one above 400,000, goes to a person with the reason above, and the arbiter is never asked (it is asked only about a change the rules allow).
- **Shown** by `vigivela policy` (`src/cli/format.ts:295`).
- `scripts/live-roles.ts:34-35,187`: the script's `--max-tokens` is 400,000 for Claude Code when left out, "the grant of the basic policy", so that its orders are covered by this rule.

### 2. `ceilings.orderTokens`: 600,000

- **`start`**: a draft whose token limit is above it escalates (`src/engine/policy.ts:106`). Under the basic policy this never decides: a draft above 400,000 is already uncovered by the only rule.
- **`change`**: the same (`src/engine/policy.ts:201`), and for the same reason it never decides under the basic policy.
- **A used-up budget raised by rule**: caps the raised limit (`src/engine/policy.ts:253-260`). The basic policy has no `limits.budgetExtension`, so `extensionVerdict` stops at `src/engine/policy.ts:243-244` first.
- **The arbiter's brief** names it (`src/executor/brief.ts:636,649`), passed by `src/engine/arbiter.ts:70`, typed in `src/executor/roles.ts:215`.
- **Shown** by `vigivela policy` (`src/cli/format.ts:313`).
- So under the basic policy it decides nothing today; it is only shown, to the owner and to the arbiter.

### 3. `ceilings.dailyTokens`: 3,000,000

- **`start`**: what the project used in the last 24 hours, plus what the open orders the service admitted may still spend, plus what this order may still spend, above it escalates (`src/engine/policy.ts:110-115`). The facts come from `spendFacts` (`src/engine/engine.ts:2775-2783`): `projectTokensSince` (`src/store/policy.ts:207-215`, the canary runs included) and `standingCommitment` (`src/store/policy.ts:220-236`, where an order without a token limit counts 0). Under the basic policy `start` is `shadow` and an order without a limit is uncovered before this line, so it only shapes a recorded conclusion for orders with a limit.
- **A used-up budget raised by rule**: `src/engine/policy.ts:262-267`. Not reached under the basic policy (no `budgetExtension`).
- **A canary run**: before each call of the evaluator in a run, the run stops when the project used at least the day's ceiling in the last 24 hours (`src/engine/engine.ts:4826-4832`). **This acts under the basic policy today.**
- **Work already running** is not stopped at it (open item 5; spec, "Left for later stages").
- **The arbiter's brief** and **`vigivela policy`**: as for `orderTokens`.

### What stays

- `ceilings.ordersPerDay` (20) is not a token limit (`src/engine/policy.ts:107-109`).
- `limits.resolutionShare` (0.2 of the order's token limit, `src/engine/ladder.ts:106-125`) depends on the order's own limit and is not one of the three.
- The executor's own limit (setup, `vigivela config`).

### How a project gets a new basic policy

`handlePolicyAccept` (`src/service/handlers.ts:158-177`) puts the basic policy in force only with `--basic` and the digest of this version's text. The service decides from its own stored copy (`src/store/policy.ts:20-46`), so a project that accepted the earlier text keeps it. `policyView` says `upToDate: false` when the accepted basic digest is not this version's (`src/service/handlers.ts:132`). Changing the text changes its digest (`src/project/policy-file.ts:362`). Drilled for an earlier text in `test/integration/drill-basic-policy-roles.test.ts` (criteria 2 to 4).

## Decisions

- **D1. The fields become optional; nothing else is taken out.** `admission[].maxTokens`, `ceilings.orderTokens` and `ceilings.dailyTokens` may be left out (or written `null`), and are then `null` in the rules: no such limit. `ceilings.ordersPerDay` stays required, so "a policy with a gate in `auto` must give ceilings" still holds and still bounds what the service starts by itself. Why: the basic policy keeps `change` and `resume` in `auto`, and leaving `ceilings` out would need that rule dropped for every policy; the user asked to remove the token limits, not the count of orders. The shape follows `Budget.maxTokens: number | null` and `limits.budgetExtension: … | null`.
- **D2. One principle for an order without a token limit:** a policy that names a token limit (the rule's `maxTokens`, or a token ceiling) lets the service decide only for orders that have a token limit, exactly as today; a policy that names none places no condition on tokens. So a rule without `maxTokens` covers an order without a token limit, and at `start` and `change` an order without one escalates only where `orderTokens` or `dailyTokens` is given.
- **D3. A policy that still names the limits is read and applied as today.** Every existing test of such a policy (`test/unit/policy.test.ts` with `policyOf()` and `CEILINGS`, `drill-policy`, `drill-basic-policy-roles` with the earlier basic text) must pass unchanged.
- **D4. The canary run's stop at the day's ceiling** (`src/engine/engine.ts:4826-4832`) applies only where `dailyTokens` is given. This is one condition in `src/engine/engine.ts`, in the canary replay, far from the turns of the engine's calls that the other session is changing; noted for the merge.
- **D5. The policy view's JSON** (`vigivela policy --json`, a record with `schemaVersion`) can now carry `null` in these three fields. No consumer of it exists outside the CLI; no contract test of it exists today (checked: `test/contract/` has none).

## Checklist

- [x] Read what each of the three does, with file:line (above).
- [x] Red: `test/unit/policy.test.ts`, "the basic policy …", asserts that it names no token limit; seen failing before the change (Results).
- [x] `src/core/contracts.ts`, `src/project/policy-file.ts`: optional fields; the basic policy without them; its comment.
- [x] `src/engine/policy.ts`: D2 at `start` and `change`.
- [x] `src/engine/engine.ts`: D4, one condition.
- [x] `src/cli/format.ts`, `src/executor/brief.ts`: say "no token limit" / "no token ceiling" where a field is null. The arbiter's brief says what bounds the tokens instead of "no" (`kb/wiki/lessons/judging-roles.md`, a line that said "no" was read as a ban).
- [x] Unit tests extended, not added beside: parsing (left out, `null`, `ordersPerDay` still required), admission and change with and without token limits, the owner's lines and the arbiter's line.
- [x] Integration assertions of the three numbers updated (`drill-policy.test.ts`), and the drill of the basic policy given an order without a token limit (below).
- [x] `scripts/live-roles.ts` comments that name the numbers of the basic policy.
- [x] `tasks/open-items.md`: items 5 and 29.
- [x] The sentences of `docs/` prepared on the branch, waiting for the user's agreement.
- [x] Checks: `bun run typecheck`, `bun test test/unit`, `bun run build`, then the drills that use the basic policy.

## Acceptance

- `bun test test/unit/policy.test.ts` fails before the change on the new assertion and passes after.
- `bun run typecheck` → exit 0; `bun test test/unit` → 0 fail; `bun run build` → exit 0.
- `bun test test/integration/drill-policy.test.ts test/integration/drill-basic-policy-roles.test.ts test/integration/live-roles-dry.test.ts` → 0 fail (the drills that use the basic policy, found with `grep -ln "'--basic'\|--policy', 'basic'\|'basic'" test/integration`; `drill-audit` and `drill-canaries` match only the key `basic` of the policy view).
- `grep -n "Tokens\|maxTokens" src/project/policy-file.ts` shows no token number in `BASIC_POLICY_TEXT`.

## Results

Starting commit: `1109872` (`origin/develop`). Worktree `.worktrees/feature-basic-policy-without-token-limits`. Not pushed, not merged: the session on the home server runs the whole suite on both machines first.

### Red first

`bun test test/unit/policy.test.ts -t "the basic policy is a valid policy"` before the change → 1 fail, at the new assertion:

```
AssertionError: Expected values to be strictly deep-equal:
+     maxTokens: 400000,
-     maxTokens: null,
(fail) the basic policy is a valid policy of this version, read from the text its digest is taken of
```

After the change it passes (in the unit suite below).

### What changed

- The basic policy (`src/project/policy-file.ts`): its admission rule has no `maxTokens`, its `ceilings` only `ordersPerDay: 20`. Its digest changes, so a project that accepted the earlier text keeps it until the owner accepts this one (the mechanism is unchanged; drilled in `drill-basic-policy-roles`, criteria 2 to 4, with an earlier text that names the limits).
- A policy may leave out, or write `null` for, `admission[].maxTokens`, `ceilings.orderTokens` and `ceilings.dailyTokens`. `ceilings.ordersPerDay` stays required, and a gate in `auto` still needs `ceilings`.
- At `start` and `change` (`src/engine/policy.ts`): a rule without `maxTokens` covers an order without a token limit; an order without one escalates where the policy names `orderTokens` or `dailyTokens`, with the reason "The order has no token limit, and the policy bounds tokens (…)". A policy that names the limits is answered as before: every existing assertion of `test/unit/policy.test.ts` passes unchanged.
- The canary run stops at the day's ceiling only where `dailyTokens` is named (`src/engine/engine.ts`, one condition in the canary replay).
- `vigivela policy` and the arbiter's brief name the token ceilings that exist and say the rest in words; with the limits named, both read as before (asserted).
- `test/integration/drill-policy.test.ts`: the basic policy's admission and ceilings as the service shows them; the refused message for a gate in `auto` without ceilings; and the drill of the basic policy now gives its order no token limit, as an executor has none unless its owner sets one, so it shows the order widening by itself under the new text (under the earlier text that change went to a person).

### Checks (on the Mac, 2026-12-21)

| Command | Result |
|---|---|
| `bun run typecheck` | exit 0 |
| `bun test test/unit` | 553 pass, 10 skip, 0 fail, 563 tests in 46 files (the skips are `test.skipIf` by platform) |
| `bun run build` | exit 0 |
| `bun test --timeout 30000 test/integration/drill-policy.test.ts test/integration/drill-basic-policy-roles.test.ts test/integration/live-roles-dry.test.ts` | 60 pass, 0 fail (105 s) |

The drills were found with `grep -ln "'--basic'\|--policy', 'basic'\|'basic'" test/integration`; `drill-audit` and `drill-canaries` match only the key `basic` of the policy view and were not run.

A first run of the drills failed twice, and both were mine. One assertion still held the old refusal message, which I had changed (fixed). The other was a drill of the stand-in of Claude Code that took 5.09 s and was cut off by Bun's default limit of 5 s, because I ran `bun test` without the suite's `--timeout 30000` (`package.json`); it went on after its service was stopped and failed with "No vigivela service answers". Recorded as a lesson in `kb/wiki/lessons/agent-coordination.md`.

### Not done, and open

- **The whole suite** on the Mac, with the branches of open items 24 and 30 chained after `1109872` (2026-12-21): exit 0, 1317 pass, 50 skip, 0 fail, 1367 tests in 116 files, 1467 s; conformance the same as MemorySaver. On Linux: to be run before the push.
- **A verifier in a fresh context** (on the home server, 2026-12-21): PASS. Its two minor notes are follow-ups: no drill accepts the new basic policy over an accepted earlier one from end to end (the mechanism is covered by the generic drill of an edited policy and by the earlier basic text in `drill-basic-policy-roles`); and the count of 0 in `standingCommitment` is right today, because an order without a token limit runs by rule only under a policy that names no token ceiling, so it needs a second look if that ever changes. **Both done** on the branch `test/accept-new-basic-policy` (`tasks/2026-12-21-accept-new-basic-policy/todo.md`).
- **On `develop` since `f6fb96d`** (2026-12-21), pushed on the user's word by the session on the home server.
- **`docs/vigivela-implementation-spec.md`: the user agreed on 2026-12-21** to the sentences under "The policy file", "The basic policy", "Admission by rule", "The autonomous change by rule", "Ceilings", "A used-up budget" and "Canaries" are rewritten on the branch in a commit of their own, so it can be left out. "Left for later stages" (stopping running work at the daily ceiling) and the plan's "A policy with an `auto` gate and no ceilings is refused" stay true and are unchanged.
- **Open item 5 is not "nobody"**: under the new basic policy nobody meets it, but a project that keeps the earlier basic text (3,000,000 a day) until its owner accepts the new one, and a policy file that names `dailyTokens`, still do. `tasks/open-items.md` says so.
- `standingCommitment` (`src/store/policy.ts:220-236`) counts 0 for an open order without a token limit. Under the new basic policy such an order can run on a grant by rule: after an autonomous change, since `change` is `auto` (and at `start` under a policy of the owner's own that puts it in `auto` with no token limit). If the owner later accepts a policy with `dailyTokens`, those orders are not counted as committed. Left as it is: no such project exists yet, and a fix is a decision on what an unlimited order commits. The reason, and when to look again, are now written at the function (`test/accept-new-basic-policy`).
- `scripts/live-roles.ts` keeps 400000 as the default `--max-tokens` for Claude Code: it is the order's own budget in a live run, and changing it would change what a live run may spend. Only its comments were changed. Its record's note (line 731) speaks of the policy's token ceilings in general and is unchanged.
- The policy view's JSON (`vigivela policy --json`) may now carry `null` in the three fields. No contract test covers that view, before or now.
- `src/engine/engine.ts` changed in one place, the canary replay (D4), away from the turns of the engine's calls that the session building `vigivela login` is changing.
