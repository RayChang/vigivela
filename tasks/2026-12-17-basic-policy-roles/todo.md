# The roles in the basic policy, in shadow

Step 4 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"; record of the version: `tasks/2026-12-16-first-version/todo.md` on branch `docs/first-version-plan`). Branch `feature/basic-policy-roles`, from `feature/machine-settings-tryout` at `9b97d94` (stacked on steps 2 and 3, all unmerged).

## Decisions

- **D1 (the user, 2026-12-17).** "好，照這個做第四步", to the proposal below as it was explained in plain words: the resolver and the evaluator in `shadow`, the review of the draft before work up to two rounds (A) and the arbiter before an autonomous change (B) on, and the specification's paragraph changed accordingly. The explanation said the calls use the subscription's allowance; that on the model API they are the key's money was not said, and is recorded in `design.md` and told to the user with the next report.
- **D2 (the user, 2026-12-17).** "好，照這個分工開工", to the dispatch table in `dispatch.md` as explained in plain words: task 1 to an implementer on the scoped tier at high effort, task 2 to a verifier, task 3 in the main session.

## Why it needs the user first

- Decision J16 of stage 5 (`tasks/2026-12-14-judging-roles/todo.md`) kept the basic policy unchanged: turning the roles on in it, even in `shadow`, makes every project that accepts it spend on calls it did not ask for, and that is the user's to decide. Open item 3 there recommended doing it "after the first live check, as a new version of it that each owner accepts". The plan of the first version puts it before the live runs (step 4 before step 5), and the user took that order on 2026-12-16.
- It changes the specification's paragraph "The basic policy", and `docs/` is edited only with the user's agreement.
- Some of the settings below are not shadow in the strict sense (A and B); they are the user's to choose.

## Proposal (not built)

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
- [ ] Dispatch table, approved by the user
- [ ] Build: the new basic policy text and digest, red first; drills that an owner who accepted the old one keeps it, and that the new one calls every role in shadow with the scripted executor and with the stand-in of Claude Code
- [ ] The specification's paragraph "The basic policy", with the user's agreement
- [ ] The whole suite on Linux and on a Mac
- [ ] Results

## Open items

1. **Corrected (2026-12-17): an owner is told that a newer basic policy exists.** The proposal said nothing told the owner; the fresh reader found that `vigivela policy` says the basic policy of this version differs from the accepted one, which stays in force, and offers it (`src/cli/format.ts`), and `vigivela doctor` names the policy as attention (`src/service/doctor.ts`). Criterion 4 of `design.md` drills it.
