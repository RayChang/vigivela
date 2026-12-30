# Each step its own model (item 15): the design

Asked for by the user on 2026-12-30 ("開始設計各步驟用不同模型"). The design is `design.md`. Branch `docs/design-role-models`, from `develop` at `86e6a61`.

## Checklist

- [x] Read item 15, the decisions of 2026-12-23, the specification of the two looks and the code
- [x] Measure where time and quota go (`measure/timing.py`) and whether Sonnet and Opus find the same faults (`measure/overlap.py`)
- [x] Write the design
- [x] A fresh `dispatch-verifier` checks the design against the code, the measurements and the earlier decisions: FAIL, twelve findings (below)
- [x] The same verifier again, after the changes: FAIL with five smaller ones, then PASS on those (parts A, B and D)
- [x] Part C, from the two sources the user named: the article on choosing a Claude model and their `dispatch` skill
- [x] The verifier on part C, twice: seven findings, then five, all worked in. The last five were not given to it again; `measure/looks.ts` checks the claim that mattered
- [ ] The user's word on the four points at the end of the design
- [ ] The measurement of part D, after a look at the plan's quota
- [ ] Sentences for the specification, on the user's word
- [ ] Build, after `feature/worker-makes-files` is on `develop`

## Acceptance of the design

1. Every claim about the code can be found at the place named, at `86e6a61`.
2. `measure/timing.py`, `measure/rounds.py` and `measure/overlap.py` give the numbers of the design.
3. Nothing contradicts a decision of the user's on record; where it touches one, the design names it.

## Working notes

- **Dispatch.** One document, one chain: the main session writes it, a fresh verifier checks it.
- **Why part A is in a design about models.** The aim was shorter judging. The numbers say that models save quota and that both looks at once save time.
- **Jev (TypeSafe) was looked at for this first and set aside by the user on 2026-12-30:** it returns no text, and it would be another provider.
- **Decided by the user, 2026-12-30 ("好，維持由規劃的模型分類"): the model that drafts an order also says of what kind its work is.** They had asked whether Jev could. The draft's model has read the project and gives a reason that the evaluator can object to; one more field costs next to nothing, and Jev would be another provider with a key of its own.
- The record was copied before it was read, and the copy deleted. The scripts print numbers only.

## Verifier, first round (2026-12-30)

FAIL. The five serious ones were checked in the code and hold; all twelve are worked in.

1. `limitRow` takes an answered call beside a refused one for the end of the limit. In part A now.
2. A lighter first look could deliver alone where the second came to nothing. Rule 2.
3. "Never the first look over again" was not so, and the tier was counted otherwise than agreed on 2026-12-23. Rule 3, with the one addition named.
4. What takes one model for granted was not listed. The table in part B.
5. A new default contradicted "nothing changes by itself". It is proposed now, not put in place.
6. Waiting for a turn would have counted against a look's deadline. In part A now.
7. The hold on a login, and the one open call that `status` asks for. In part A now.
8. The models and the wording of the experiment were not named. 9 to 12: figures and one sentence on who builds it.

## Verifier, second round (2026-12-30)

FAIL. The twelve are settled; five new ones came with the changes, each checked in the code and worked in.

- A. Two refused looks of one review counted as two tries. They are joined into one call in `callsAsMade`; the counting stays.
- B. A project with nothing set would have lost the early trial of its second look.
- C. `sameChoice` was not named, and `init` would have dropped the two models.
- D. A second look without a clean trial goes to a person already.
- E. The page finds its open call by itself, not through `openRoleCall`.

## Verifier on part C (2026-12-30)

FAIL, seven findings, all worked in.

1. As written, the looks at a lighter model's work would have been weaker than today's, and weaker again with a key or on Codex. Both looks and rules 1 to 3 are measured against "the usual model" now, whoever did the work.
2. Projects name no model by default, so the switch would have done nothing. The draft's call reports the default.
3. Below Sonnet is Haiku: the smallest tier never does the work.
4. A lighter model that is not to be had had no way back. Rule 5.
5. The 47 of 100 rests on conditions, now said; and a lighter model's failure would have used up the order's limits. It is on top of them now.
6. A linter would have made an order "clear". The draft names the point that shows that the work holds.
7. The switch was missing in the list of what is sent along.

## Verifier on part C, second round (2026-12-30)

FAIL, five findings, each checked in the code and worked in. Not read by the verifier again.

- A, B. Counting the second look from the usual model alone made it weaker where the owner changes `model` on the way, or where no model is named. The list of today is kept instead, with two changes (rule 3). `measure/looks.ts` runs the product's `lookChoices` over the cases.
- C. A lighter model that crashed or ran out of time would have been asked again. Any failure moves the work to the usual model now.
- D. The lighter try used up a token limit. Such an order is usual.
- E. A change proposed during the work keeps the kind.
