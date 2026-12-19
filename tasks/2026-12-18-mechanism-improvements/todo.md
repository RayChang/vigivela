# Improving existing mechanisms from the vigilo and software-factory studies

Started 2026-12-18 on this Linux machine, on branch `docs/mechanism-improvement-plan` from `develop` at `1f17f19`. The branch also carries the two research notes the plan draws on (`tasks/2026-12-18-vigilo-comparison/`, `tasks/2026-12-18-software-factory-sources/`). The plan is [plan.md](plan.md).

The user's request: "那請根據這兩則研究的結果為 Vigivela 制定一份現有機制的提升計劃 然後想先確認這份計劃適合使用 mattpocock-skills:to-spec 來做嗎？"

## Decisions

The user answered four questions on 2026-12-18, each by taking the recommended option.

- **D1. How the plan is written:** "照專案慣例寫進任務資料夾" (in the task folder, as the project does): an English plan and this file; each item later gets its own specification, a fresh reader checks it against the design, and the build goes through the `dispatch` skill. `mattpocock-skills:to-spec` is not used: it writes one feature's specification from the conversation without asking, publishes it to an issue tracker this project has not set up, leaves out file paths, and only the user can start it.
- **D2. When code changes start:** "第一版合併後才動程式" (after the first version is merged). Until then only documents; the branches of steps 5 and 6 are not touched.
- **D3. Items that change a recorded decision:** "列入計劃，標為待你決定" (listed, left to the user): the order deadline and the second evaluator call, plan items D1 and D2.
- **D4. A reading version in Chinese:** "要" (yes): a private zh-TW page, its link kept out of the repository; the English plan wins where they differ.

## Checklist

- [x] The plan, [plan.md](plan.md)
- [x] This file and [dispatch.md](dispatch.md)
- [x] A fresh reader checks the plan against the design and the recorded decisions; every finding answered (below)
- [x] Privacy scan of the outgoing files; a local commit (no push), 9259024 (27347b6 before the branch was rebased on `develop` at `d16ce32`)
- [x] The private zh-TW reading page (its link is kept out of the repository)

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

## Open items

Each has a recommended default.

1. **Plan item D1, a deadline on an order.** Recommended: yes, after the first version, once step 5's round 3 shows how the plan's limits appear; the specification then chooses between ending in a block of kind `limits` and closing with the unmet criteria listed.
2. **Plan item D2, a second evaluator call before a `fail` blocks an order.** Recommended: decide after steps 5 and 6, from the recorded false rejections and the `accept` gate's shadow agreement.
3. **What a "kind of order" is** (needed by B2 and by the design's metrics "per project and per kind of order"). Recommended: B2's specification defines it from the PRD's own words (the order's scope, inputs and agreed criteria), starting with the project plus the deliverables' top-level paths plus the check kinds of its criteria, and revisits it after the pilot.
4. **Keeping cache reads apart from fresh input** in the usage records (A1). Recommended: yes, stored apart; what counts against the grant does not change.
5. **When C1 to C5 go into `design.md` section 11.2.** Recommended: when stage 6 is designed, as one change the user accepts; until then they live in this plan.
6. **Whether a checks file accepted before `doesNotCover` existed keeps its digest** (A2). Recommended: it does (an absent optional field changes nothing); A2's specification confirms it from the code before the build.
7. **Where the process record of B1 is kept.** Recommended: in the report's autonomy part, so the reviewer finds it where the rest of the order's story is, with what metrics need copied into a column; the contract test of principle 1 then shows that no role request (the arbiter's included) carries it.
8. **The Hodmi pilot's orders will have no turn counts**, since A1 waits for the first version (D2). Recommended: keep D2; B1 marks turns unknown for those orders.
9. **Pushing and merging.** This branch carries both research notes and the plan, so it is the only one to push; the branches `docs/vigilo-comparison` and `docs/software-factory-sources` then add nothing. Recommended: fast-forward `develop` to this branch on the user's word, then remove those two local branches and their worktrees.
10. **The spec's field lists for layer A.** A1 to A3 add fields to contracts the implementation spec lists field by field; new optional fields are additive (design section 14), but the spec changes only with the user's agreement (design 14.1, U6). Recommended: agree per item, when its specification is shown.
11. **Plan item D3, a model-written reason for a flagged order.** Beyond the design (a fifth kind of call). Recommended: not now; revisit only if the pilot shows B1's counted record cannot point to a fixable cause.
12. **Principles 1 and 2 of the plan are new rules** (a score or flag is an observation and reaches no role; layers A to C add no model call). Recommended: accept them with the plan.
