# The roles in the basic policy, in shadow

Step 4 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"; record of the version: `tasks/2026-12-16-first-version/todo.md` on branch `docs/first-version-plan`). Branch `feature/basic-policy-roles`, from `feature/machine-settings-tryout` at `4b1b251` (stacked on steps 2 and 3, all unmerged).

## Decisions

- **D1 (the user, 2026-12-17).** "好，照這個做第四步", to the proposal below as it was explained in plain words: the resolver and the evaluator in `shadow`, the review of the draft before work up to two rounds (A) and the arbiter before an autonomous change (B) on, and the specification's paragraph changed accordingly. The explanation said the calls use the subscription's allowance; that on the model API they are the key's money was not said, and is recorded in `design.md` and was told to the user with the dispatch table.
- **D2 (the user, 2026-12-17).** "好，照這個分工開工", to the dispatch table in `dispatch.md` as explained in plain words: task 1 to an implementer on the scoped tier at high effort, task 2 to a verifier, task 3 in the main session.

## Why it needs the user first

- Decision J16 of stage 5 (`tasks/2026-12-14-judging-roles/todo.md`) kept the basic policy unchanged: turning the roles on in it, even in `shadow`, makes every project that accepts it spend on calls it did not ask for, and that is the user's to decide. Open item 3 there recommended doing it "after the first live check, as a new version of it that each owner accepts". The plan of the first version puts it before the live runs (step 4 before step 5), and the user took that order on 2026-12-16.
- It changes the specification's paragraph "The basic policy", and `docs/` is edited only with the user's agreement.
- Some of the settings below are not shadow in the strict sense (A and B); they are the user's to choose.

## Proposal (built as `design.md` says)

A new version of the basic policy. It changes nothing for a project until its owner accepts it (`vigivela policy accept --basic --digest <sha256>`), as the specification already says of every later version.

| Setting | Now | Proposed | What it does |
|---|---|---|---|
| `gates.unblock`, `gates.clarify` | person (left out) | `shadow` | The resolver is asked when the work is stuck and when the worker asks a question it may answer; the person decides as before and sees the resolver's answer only afterwards. |
| `limits.resolutionRuns` | 0 | 2 | At most two resolver calls per order (and `resolutionShare` 0.2, the default). |
| `gates.accept` | person | `shadow` | The evaluator judges the criteria that need a judgment; the person judges as before, and the two are compared. |
| `acceptance.evaluatorMayJudge`, `evaluatorMayRun` | false | true | The evaluator may judge, and may run commands on the candidate through the service (the two steps of step 2); a pass must cite a run the service recorded. |
| A. `limits.negotiationRounds` | 0 | 2 | The evaluator reviews the draft contract before `start`, up to two rounds; its objections go back to the worker. Not shadow: it can change the draft. The person still approves every draft (`start` stays `shadow`) and reads any objection left. Needed for "every role played by Claude Code" in the gate of the first version. |
| B. `change.arbiter` | false | true | A change the rules would make by themselves (`change` is `auto` in the basic policy) is first shown to the arbiter, which may allow it, refuse it, or leave it to a person. Only stricter: it never allows what the rules do not. |
| `acceptance.auditSample` | 0 | 0 | No order closes without a person while `accept` is `shadow`. |
| `start`, `change`, `resume`, admission, ceilings | | unchanged | |

What it costs: each order gains up to two reviews of its draft, one judgment per review that reaches the evaluator, up to two resolver calls, and one arbiter call per autonomous change. On a subscription these use the plan's allowance, and money only where the owner has turned on paid usage credits (Open item 1 of the first version, not answered yet).

## Checklist

- [x] The user agrees to the proposal (D1)
- [x] The design with acceptance criteria (`design.md`)
- [x] A reader who did not write it checks it against the design of autonomous delivery, the specification and the code (2026-12-17): claim 1 holds in the code; four findings changed the design (the specification's second sentence on the basic policy, the two settings that are not shadow and the order of the work said plainly, what the person reads at `start` and how its counts change, criteria for the limits, the ceilings and the way to the new version)
- [x] Dispatch table, approved by the user (D2)
- [x] Build: the new basic policy text and digest, red first; drills that an owner who accepted the old one keeps it, and that the new one calls every role with the scripted executor and with the stand-in of Claude Code (task 1, `VERDICT: PASS` from a fresh verifier)
- [x] The specification's paragraph "The basic policy" and the list of what is left for later, with the user's agreement (D1)
- [x] The whole suite on Linux
- [x] The whole suite on a Mac
- [x] Results

## Open items

1. **Corrected (2026-12-17): an owner is told that a newer basic policy exists.** The proposal said nothing told the owner; the fresh reader found that `vigivela policy` says the basic policy of this version differs from the accepted one, which stays in force, and offers it (`src/cli/format.ts`), and `vigivela doctor` names the policy as attention (`src/service/doctor.ts`). Criterion 4 of `design.md` drills it.
2. **The stand-in of Claude Code is not drilled as resolver at `clarify`, nor at the resolver's cap.** The fresh verifier of task 1 found these weak points of `test/integration/drill-basic-policy-roles.test.ts:757-831`. They did not block it. The cap is the engine's and the same for every executor; the scripted drills and `drill-resolver` prove it. Add them if the live runs of step 5 show a difference between executors.
3. **No drill of the basic policy has a block as the third call to the resolver.** The third call is drilled for a question, and for a block and a question together.
4. **What changes for an executor that does not play the evaluator.** Under the new basic policy, `start` is concluded `escalate` for it, not `allow`, because negotiation is on and the evaluator cannot agree. That follows the specification. It changes the shadow counts at `start` for a project whose executor plays no role. Every executor of this version plays the roles; the scripted executor plays them only when its script does.

## Results

Starting commit `4b1b251`; built at `e8f02ad`; recorded at `ab29bf9` and after. The documents: `1607771`, `7fa5ca4`, `280abe1` (task), `1cca8f3` (specification), `85b97e6` (lessons of waiting on other agents).

| Check | Result |
|---|---|
| Fresh reader of the design, against the specification, the design of autonomous delivery and the code | Claim 1 holds in the code; four findings changed the design |
| Red run, the earlier text with the new tests (`bun test --timeout 30000 test/unit/policy.test.ts test/unit/format.test.ts test/integration/drill-policy.test.ts test/integration/drill-basic-policy-roles.test.ts`) | 41 pass, 20 fail. Each criterion fails on its own assertion. Criteria 3 and 4 fail only on there being no newer text |
| Mutation by the main session: the service reads a basic acceptance's rules from the shipped text | The criterion 3 drill fails at `accepted?.rules.change.arbiter` (true !== false); restored, compared with `cmp`, rebuilt |
| Task 1 verifier: `bun run build`; the four files; `bun test --timeout 30000 test/unit test/contract`; `bun run typecheck`; `bun run test` | `VERDICT: PASS`. 61 pass, 0 fail; 395 pass, 5 skip, 0 fail; typecheck clean; whole suite 1024 pass, 24 skip, 0 fail (1048 tests, 93 files); conformance the same for both savers |
| Criteria 1 to 7 of `design.md` | Each has a drill named in the verifier's report; the weak points are Open items 2 and 3 |
| Criterion 8, the specification | `1cca8f3` |
| Criterion 9 on a Mac, e8f02ad from a bundle in its review checkout | `bun run build` and `bun run typecheck` exit 0; the four files 61 pass, 0 skip, 0 fail; `caffeinate -is bun run test` 1005 pass, 43 skip, 0 fail, no unhandled error (1048 tests, 93 files, 894 s, 08:22 to 08:37); conformance the same for both savers; no sleep, wake or dark wake in the pmset log. Report on the Mac: `~/.claude/jobs/0fae599d/tmp/suite/suite-e8f02ad.txt` |
