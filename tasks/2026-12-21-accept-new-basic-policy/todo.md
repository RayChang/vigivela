# The rest of open item 29: the new basic policy accepted over an earlier one

Branch `test/accept-new-basic-policy`, from `origin/develop` at `f6fb96d` (the basic policy without token limits is on `develop` since then, pushed on the user's word by the session on the home server). Handed over by that session: finish open item 29 to its end, and where the end needs a decision only the user can make, write the question with a recommended default.

The verifier of the first part (`tasks/2026-12-21-basic-policy-token-limits/todo.md`, "Not done, and open") left two notes, and both are this task:

1. No drill accepts the new basic policy over an accepted earlier one from end to end.
2. `standingCommitment` counts 0 for an order without a token limit; right today, but it needs a second look if that ever changes.

## What exists, and what is missing (read at `f6fb96d`)

- `test/integration/drill-basic-policy-roles.test.ts`, criterion 4: the project accepted the earlier basic text (`EARLIER_TEXT`, which names `maxTokens` 400000 and the two token ceilings); `vigivela policy` offers the new text; `doctor` names the policy as attention; `policy accept --basic` puts the new rules in force; both acceptances are on record. It runs no order, so nothing shows that the new rules then decide.
- `test/integration/drill-policy.test.ts`, the basic-policy drill: an order without a token limit widens by itself under the new text, but the project had accepted nothing before.
- The engine reads the latest accepted policy at each gate (`this.rules(projectId)`, `latestPolicySet` in `src/store/policy.ts:20`), so an open order's next gate is decided by the policy accepted last; a decision already waiting for a person stays the person's (drilled for `start` in the edited-policy drill of `drill-policy`).

## Decisions

- **D1. Extend criterion 4 with one order, not add a drill.** Criterion 4 is the acceptance over the earlier text; it gains an order without a token limit that straddles the acceptance. Under the earlier text its first widening goes to a person ("the order has no token limit"); while that waits, the owner accepts the new text; the person approves the widening; the order's second widening is the rules' and the arbiter's, granted by the digest of the new text. One order shows both sides, recorded against two digests, so the change of outcome comes from the acceptance and from nothing else. Why one order: the cheapest form that is end to end (one intake, three work calls, one arbiter call); a second order would add an intake and a negotiation for nothing more. Its criteria are tool checks only, so no judgment is asked at `accept`.
- **D2. `standingCommitment` keeps counting 0 for an order without a token limit, with a comment saying why and when to look again.** Such an order has no limit to count what is left of, which is how the specification puts it ("what the open orders the service started may still spend of their limits", "Ceilings"). The 0 is read only by a policy that names `dailyTokens`, and the service grants an order without a token limit by rule only under a policy that names no token ceiling (`admissionVerdict` and `changeVerdict` escalate it otherwise; `extensionVerdict` never raises its budget). So it is read only for an order granted under an earlier policy that named none, still open when a policy naming `dailyTokens` is accepted.
- **D3. The policy view may carry `null` in the three token fields; no schema change.** The specification the user agreed to on 2026-12-21 says a token field left out or `null` names no limit, and the view shows the rules as stored. The view's shape, nulls included, is asserted in `drill-policy` (the basic policy's admission and ceilings). Check that would prove this wrong: a consumer of `vigivela policy --json` outside the CLI that reads these fields as numbers; none exists today.
- **D4. `scripts/live-roles.ts` keeps `--max-tokens` 400000 for Claude Code when left out.** Open item 29 itself says the executor's limit is off unless the owner sets it, and stays as it is; the script sets it as an owner would, and it bounds what one order of a live run on the user's subscription may spend. Its comment already says the basic policy no longer names it. Taking it out would let a live run spend without a bound, which is the user's call, so the safer reading is kept and named in the report.

## Checklist

- [x] Criterion 4 of `drill-basic-policy-roles` extended (D1).
- [x] The comment at `standingCommitment` (`src/store/policy.ts`) (D2).
- [x] What else of item 29 is left, checked in `tasks/open-items.md`, the first task file and `kb/wiki`; finished or put as a question.
- [x] `bun run typecheck`, `bun test test/unit`, `bun run build`, and `bun test --timeout 30000 test/integration/drill-basic-policy-roles.test.ts`.

## Acceptance

- `bun test --timeout 30000 test/integration/drill-basic-policy-roles.test.ts` → 0 fail, with criterion 4 asserting: the start and the first widening concluded under the earlier digest with "the order has no token limit"; the second widening allowed by the arbiter under the new digest; grants `explicit_approval`, `explicit_approval`, `standing_policy` (`inside-the-project`, the new digest); the order closes `succeeded`.
- `bun run typecheck` → exit 0; `bun test test/unit` → 0 fail; `bun run build` → exit 0.

## Results

Starting commit: `f6fb96d` (`origin/develop`). Worktree `.worktrees/test-accept-new-basic-policy`. Not pushed, not merged.

### What changed

- `test/integration/drill-basic-policy-roles.test.ts`, criterion 4 (D1): an order without a token limit, submitted under the earlier basic text. Its start is concluded `escalate` in shadow and the person approves it; its first widening waits for a person with "No admission rule covers the order (inside-the-project: the order has no token limit)." While it waits, the owner reads `policy` and `doctor` and accepts the new text (the assertions there are unchanged). The waiting widening keeps its state version and the person approves it; the order's second widening is then allowed by the rules and the arbiter under the new digest, made by the service (revision 3 on a `standing_policy` grant of `inside-the-project`), and the order closes `succeeded`. Each conclusion is asserted with the digest it was made under.
- `src/store/policy.ts`: the comment at `standingCommitment` (D2). No code changed.
- `tasks/open-items.md`: item 29 is on `develop` and has nothing else left; item 5 no longer says "once 29 is merged".
- `tasks/2026-12-21-basic-policy-token-limits/todo.md`: the verifier's two notes marked done here; on `develop` since `f6fb96d`; a doubled phrase removed.
- `kb/wiki/decisions/autonomous-delivery.md`: "a gate in `auto` needs all three ceilings" marked outdated; the basic policy without token limits, with the user's decision and how a project moves to it; why an open order without a token limit adds 0 to the day's ceiling. `kb/wiki/lessons/policy-and-rules.md`: the lesson below. `kb/wiki/log/ray-chang.md`: the entry.

### The drill guards the change

With `"maxTokens": 400000` put back into the basic policy's rule for one run (and the build made from it), criterion 4 failed as it should: the order's second widening waited for a person under the new digest, with "the order has no token limit". The file was restored with `git checkout -- src/project/policy-file.ts` (`git diff` empty) and the build made again before every check below.

### A first run of criterion 4 failed, and the cause was mine

The order's steps were written one per call of the order, but the scripted executor counts its steps again for each revision, so revision 3's first call asked for revision 2's agreement again and the service sent it to a person ("It removes or alters a deliverable of the agreement"). Fixed with `when: { revision }`; recorded in `kb/wiki/lessons/policy-and-rules.md`.

### Checks (on the Mac, 2026-12-21)

| Command | Result |
|---|---|
| `bun run typecheck` | exit 0 |
| `bun test test/unit` | 556 pass, 10 skip, 0 fail, 566 tests in 47 files (the skips are `test.skipIf` by platform) |
| `bun run build` | exit 0 |
| `bun test --timeout 30000 test/integration/drill-basic-policy-roles.test.ts` | 12 pass, 0 fail (31 s); criterion 4 alone takes about 2 s |

### Not done, and open

- **The whole suite was not run** (the gate before a merge, run by the session on the home server on both machines): `bun run test`.
- **No question for the user is left in item 29.** Two readings were taken instead of asking, each with the check that would overturn it: the policy view keeps its schema with `null` in the token fields (D3), and `scripts/live-roles.ts` keeps 400000 as its own default for Claude Code (D4).
