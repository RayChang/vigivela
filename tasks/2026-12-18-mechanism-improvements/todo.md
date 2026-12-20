# Improving existing mechanisms: the two studies and the pilot's follow-ups

Started 2026-12-18 on this Linux machine, on branch `docs/mechanism-improvement-plan` from `develop` at `11dfefa`. The branch also carries the two research notes the plan draws on (`tasks/2026-12-18-vigilo-comparison/`, `tasks/2026-12-18-software-factory-sources/`). The plan is [plan.md](plan.md).

The user's request: "那請根據這兩則研究的結果為 Vigivela 制定一份現有機制的提升計劃 然後想先確認這份計劃適合使用 mattpocock-skills:to-spec 來做嗎？"

On 2026-12-19 the six follow-ups of the Acme pilot were researched against this plan ([pilot note](../2026-12-19-pilot-followups/research.md)) and, at the user's word, written into it. The branch was rebased on `develop` at `61c89a6` the same day.

## Decisions

The user answered four questions on 2026-12-18, each by taking the recommended option.

- **D1. How the plan is written:** "照專案慣例寫進任務資料夾" (in the task folder, as the project does): an English plan and this file; each item later gets its own specification, a fresh reader checks it against the design, and the build goes through the `dispatch` skill. `mattpocock-skills:to-spec` is not used: it writes one feature's specification from the conversation without asking, publishes it to an issue tracker this project has not set up, leaves out file paths, and only the user can start it.
- **D2. When code changes start:** "第一版合併後才動程式" (after the first version is merged), with only documents until then. Met on 2026-12-19, see below.
- **D3. Items that change a recorded decision:** "列入計劃，標為待你決定" (listed, left to the user): the order deadline and the second evaluator call, plan items D1 and D2.
- **D4. A reading version in Chinese:** "要" (yes): a private zh-TW page, its link kept out of the repository; the English plan wins where they differ.

Two more on 2026-12-19:

- **D5. The six follow-ups join the plan:** asked whether to write them into the plan and the reading version, documents only, no code and no push, the user answered "先寫吧". They are layer E and, for the model of each call, A1.
- **D6. Raw tokens are no limit:** during the pilot the user set the token ceiling aside, because tokens of different models cost differently; usage is still recorded, and the model of each call with it (`tasks/2026-12-19-answer-shape-recovery/todo.md`). A1 and B2 follow from it.
- **D7. The way on:** asked whether to push this branch to `develop` and begin the specification of step 1 (A1, the usage record), which also accepts principles 1 to 3, the user answered "好" after reading the plan. Each later step is agreed on its own: the specification first, then the code, then the merge.

D2's condition is met: the first version is on `develop`. Code still starts only on the user's word, item by item.

## Checklist

- [x] The plan, [plan.md](plan.md)
- [x] This file and [dispatch.md](dispatch.md)
- [x] A fresh reader checks the plan against the design and the recorded decisions; every finding answered (below)
- [x] Privacy scan of the outgoing files; a local commit (no push), e5941e9 (27347b6 before the branch was rebased on `develop` at `61c89a6`)
- [x] The private zh-TW reading page (its link is kept out of the repository)
- [x] 2026-12-19: the six follow-ups researched, 56caa92
- [x] 2026-12-19: the follow-ups written into [plan.md](plan.md), every code anchor refreshed to `61c89a6`, D1 and D2 judged again on what the live runs showed
- [x] A fresh reader checks the changed plan against the design and the records; every finding answered (below)
- [x] Privacy scan; a local commit (no push)
- [x] The reading page rewritten as one account and brought in line with the plan

## What the fresh reader found

A read-only reader with no part in writing the plan checked it against `design.md` sections 6 to 14, PRD R10 and section 10, and the decision pages (2026-12-18). First verdict FAIL with two defects and eight notes; each is answered in [plan.md](plan.md):

1. *Defect.* Principle 2 cited the blind-judge lesson for "off by default"; the lesson does not say it. Re-cited to design section 6 (order of evaluation) and judging-roles J9.
2. *Defect.* B1's optional model-written reason was a fifth kind of call beside the four roles, with undefined inputs, no order budget after closure, and a new usage phase (non-additive, design section 14), yet was presented as inside the design. Moved out of B1 to D3, beyond the design, left to the user (Open item 11).
3. *Note.* Principles 1 and 2 are new, not restatements; nothing kept B1's record from the arbiter. Now said so (Open item 12), and B1 requires a contract test that no role request carries the record.
4. *Note.* A2's text on a `hidden` check would tell the worker where the check is blind; the draft rule needed a word. A2 now keeps the text of a hidden check from every model and names the draft rule.
5. *Note.* C5 widens design 11.2, and R10 asks for a baseline fixed in advance. C5 now says both; a baseline used for candidates is frozen with a digest.
6. *Note.* D1 also changes who may close an order, the meaning of block kind `limits` and possibly the outcomes. Added.
7. *Note.* D2 should name design 8.2 and 10.1, and command-checks D6 (no rerun until green) points the other way. Added.
8. *Note.* The relay row misdescribed the login (D11: a login of Vigivela's own) and the PRD metric was paraphrased loosely. Both corrected.
9. *Note.* Layer A adds fields the implementation spec lists, which needs the user's agreement (design 14.1, U6). Said so (Open item 10).
10. *Note.* A1's `subtype` should be a closed list, not the program's text. Added.

Anchors: 14 checked, all matched but one off by one line (`decisions.ts` L251 → L252), fixed.

A second pass by the same reader on the revised plan: PASS, all ten answered, no new defect. Its two remaining notes were taken: the text of a hidden check is not copied into the work order (A2), and B2's own baseline is frozen as C5's is.

### The changed plan, 2026-12-19

Another read-only reader checked the plan with the follow-ups in it: 41 code anchors, 22 quotations and about 25 facts on the pilot and the live runs, all of which matched. Verdict FAIL on two defects, with seven notes; all were taken:

1. *Defect.* A1 filled `role_calls.model` with the model that ran, which would have changed the labels of who decided in stored records. The column stays the model asked for; the model that ran goes into the usage record.
2. *Defect.* E1 named the key programs' convention without saying where it departs from it, nor that the setting is a machine setting behind the control token. Both said.
3. *Notes.* `--verbose` and the spec sentence E3 changes; the control token and PRD R03 for E4 and E1; A2's fixed sentence is shown, not stored; principle 3 is new as well; step 1 also rests on Open item 4; two stale phrases here; one anchor widened.

A second pass by the same reader: PASS. Its one new note was taken: A2's fixed sentence is in the readable output only.

## Open items

Each has a recommended default.

1. **Plan item D1, a deadline on an order.** Recommended: not now (until 2026-12-19: yes, after the first version). The live runs met no limit of the plan, and the pilot waited 4 h 43 min for its owner, which a deadline on the clock would have punished. Revisit when an order first meets a plan limit or runs away in time.
2. **Plan item D2, a second evaluator call before a `fail` blocks an order.** Recommended: not now; no wrong `fail` is on record. Revisit when `false_rejection` observations exist.
3. **What a "kind of order" is** (needed by B2 and by the design's metrics "per project and per kind of order"). Recommended: B2's specification defines it from the PRD's own words (the order's scope, inputs and agreed criteria), starting with the project plus the deliverables' top-level paths plus the check kinds of its criteria, and revisits it with real orders. The pilot confirms that the project belongs in it.
4. **Keeping cache reads apart from fresh input** in the usage records (A1). Recommended: yes, and no longer optional since D6; what counts against the grant does not change.
5. **When C1 to C5 go into `design.md` section 11.2.** Recommended: when stage 6 is designed, as one change the user accepts; until then they live in this plan.
6. **Whether a checks file accepted before `doesNotCover` existed keeps its digest** (A2). Recommended: it does (an absent optional field changes nothing); A2's specification confirms it from the code before the build.
7. **Where the process record of B1 is kept.** Recommended: in the report's autonomy part, so the reviewer finds it where the rest of the order's story is, with what metrics need copied into a column; the contract test of principle 1 then shows that no role request (the arbiter's included) carries it.
8. **The Acme pilot's order has no turn counts and no models**, since it ran before A1 exists. Recommended: B1 and B2 mark them unknown for it.
9. **Pushing and merging.** The push was agreed on 2026-12-19 (D7); removing the two older branches is still to be asked. This branch carries the three research notes and the plan, so it is the only one to push; the branches `docs/vigilo-comparison` and `docs/software-factory-sources` then add nothing. Recommended: fast-forward `develop` to this branch on the user's word, then remove those two local branches and their worktrees.
10. **The spec's field lists for layer A.** A1 to A3 add fields to contracts the implementation spec lists field by field; new optional fields are additive (design section 14), but the spec changes only with the user's agreement (design 14.1, U6). Recommended: agree per item, when its specification is shown.
11. **Plan item D3, a model-written reason for a flagged order.** Beyond the design (a fifth kind of call). Recommended: not now; revisit only if real orders show that B1's counted record cannot point to a fixable cause.
12. **Principles 1 to 3 of the plan are new rules.** Accepted by the user on 2026-12-19 (D7).
13. **E1's command and setting.** `vigivela wait` as the default, the owner's program `vigivela-notify-<name>` as the option; the command is new in the spec's command table and the program a new machine setting, and PRD R03's list of actions may name the command. Recommended: both, the command first.
14. **E3 changes how Claude Code is called** (`stream-json` in place of `json`), which the spec describes. Recommended: yes, once E5 shows that the validated answer still arrives. E5 showed it on 2026-12-19.
15. **What archiving a project does** (E4). Recommended: refuse while an order is open, keep every record, hide its secrets directory as before, and let `vigivela init` at the same root bring it back; the new commands join the spec's table and, if the user wishes, PRD R03.
16. **E5 spends the subscription's allowance.** Recommended: one sitting after A1 is built, asked for then with its size. Done on 2026-12-19 on the user's word, 65 988 tokens (`tasks/2026-12-19-live-usage-check/todo.md`).
17. **Two faults of the model API route that can cost money were left out of this plan.** `docs/vigivela-implementation-plan.md` ("Not in the first version") recommends them right after the first version; neither study nor the pilot brought them up, and this plan did not carry them over. Found on 2026-12-20, when the user asked whether the work had drifted. (a) The order's budget does not stop every call: `negotiate`, `judge` and `arbitrate` are given no token limit (`src/executor/model-api.ts` L255-L266, read on 2026-12-20; Open item 8 of `tasks/2026-12-14-judging-roles/todo.md`). (b) Bun's fetch may send a request twice (Open item 1 of `tasks/2026-12-15-openai-dropped-connection/todo.md`); not checked again since. Neither touches a project on the subscription. Recommended: after E1, before A2 and A3. The full list of what earlier tasks left, made the same day: `tasks/open-items.md`.
