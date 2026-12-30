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
- [x] The user's word on the three points at the end of the design: all agreed, 2026-12-30 ("三點都同意，先擬規格書的文字")
- [x] The measurement of part D: dropped with the lighter first look, after `/cove`
- [x] Sentences for the specification drafted in `spec-draft.md`; each sentence they replace is once in the specification of `develop` and of `feature/worker-makes-files` (`measure/check_draft.py`)
- [x] Changed at the user's word the same day: a large order is worked by a stronger model or split, and the owner is told ("大型：重構、搬遷、新架構 這類的任務就提醒會用更強的模型去做或拆成小訂單"). How it was read: told before placing, no stop, a switch of its own because of the price
- [x] The user's word on them, 2026-12-30 ("可以，預設關閉，規格書照這份草稿"), with one thing added: work starts at medium effort, gets more as the order goes, and another model last
- [x] Changed at the user's word the same day: all levels up to `max` before another model ("「中等 → 高 → 超高 -> MAX -> Ultra」 最後才換模型", then "那最高就只到 MAX")
- [x] The verifier on that change: FAIL, six findings (below); five worked in, one is the user's to decide
- [x] The user's word: a sixth attempt, so that the resolver is still asked, 2026-12-30 ("好改六次")
- [x] Enter them slice by slice with the code
- [x] `feature/worker-makes-files` is on `develop` (0.8.4, 2026-12-30): this branch rebased on it, the 13 sentences found again, the design looked at against it (the page on a Mac is new)
- [x] A post the user pointed to, read with its sources (design, "Figures of the maker"): the advisor is not taken
- [x] The user's word on the two doubts there: `high` for the stronger model after `max`, and for the lighter model's one try ("可以，兩點都改成高，照分工表開始動工")
- [x] The user's word on `dispatch.md` (the same message)
- [x] Slice 1, both looks at once: built by the main session, 2026-12-30; Codex keeps one look after the other (design, "The login")
- [x] Slice 2, a model for the planning: built by a `dispatch-implementer`, 2026-12-30
- [x] Slice 3, more effort first: built by a `dispatch-implementer`, 2026-12-30
- [x] Slice 4, clear orders by a lighter model: built by the main session, 2026-12-31
- [x] Slice 5, the stronger model: built by a `dispatch-implementer`, 2026-12-31; the verifier's third look: PASS on `d364707`
- [x] Both whole suites after the last slice, and the budgets of the test files, 2026-12-31 (Results)
- [x] The user's word on the merge into `develop`, the release as 0.9.0 and the update of both machines ("approve", 2026-12-31)
- [x] The number of the version: 0.9.0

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

- **When `feature/worker-makes-files` has landed:** it specifies ports and a room of its own for a project's commands. Look then whether the commands of two looks still have to take turns, and run `measure/check_draft.py` again.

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

## Verified at the user's word (`/cove`, 2026-12-30)

Eight questions went to readers who saw only the question, and the design to a verifier who had not seen it. Every number of `measure/` was worked out again and is the same.

Outside sources:

- Confirmed: Sonnet 5.6 costs half of Opus 5.6 in every column; both think at `medium` by default in Claude Code, so `high` is one step more; what the article recommends for most work, for Sonnet, and in which order to go on when a result is not good enough; the four Codex tiers.
- Corrected: the article does say to keep judgment calls and code edits on the main model. Fable named on a subscription can bill beyond the plan without a question. The same model asked twice does find more, by studies.
- Added: what two calls at once do to the login and to the prompt cache.

The code (FAIL, nine findings, all seen in the code):

1. Only a second look's adapter keeps its model on record and forbids another. Rule 1 now.
2. A look could have run out of time while it waited for the other's commands. Twice the limit now.
3. How the end of the lighter try is known, what ends it, and that the service goes on by itself, was not said. A closed list and an event now.
4, 8. Went with the lighter first look, which is no longer in the design.
5. "Your Sonnet limit" is a limit and a missing model. The second wins.
6. `measure/looks.ts` covered Claude Code only. It has Codex, the model API and an unknown name now, and works out the lists instead of having them typed in.
7. The shared login was not named.
9. Small ones: the later of two times, `status`, the tests of slice 1.

**Dropped by it:** the model for the first look and the measurement on the plan's quota (part D). Reasons under "Not taken".

The same verifier read the new text once more: earlier findings settled, no serious one left, two of medium weight and three small ones, all seen in the code and worked in, and not read by it again. A look refused as `login` has a second try already. The switch would have let the service retry in projects whose rules do not let it; it gives no such right now. A call that never began leaves the try open; a condition to stop that the agreement does not have ends it; `notOffered` wins over every reason.

## Verifier on large orders (2026-12-30)

FAIL, no serious finding, six of medium weight and three small ones; worked in and not read by it again. The guard on Fable would have made the switch do nothing on a subscription. A refusal that asks for credits would have waited for a person. What "the work" is in the rule on weaker looks, what becomes of a point that only the weaker look passed, and how the usual model takes over from a stronger one were not said. One event serves both directions now (`other_model_ended`).

## Verifier on the effort of the work (2026-12-30)

FAIL, one serious finding, five of medium weight and one small; worked in and not read by it again. The serious one: the next attempt would have copied the model's name from the last, so that a switch turned off in the middle of an order was not obeyed. The record keeps the step now and the model is looked up anew. The others: what follows a stronger model that is not to be had, a fourth step, which looks are at which effort, what `medium` by name changes for whom, that this comes with the update for everybody, a twelfth sentence of the specification, and two more ways back that do not count.

## Verifier on the steps up to `max` (2026-12-30)

FAIL, one serious finding, three of medium weight and two small ones. The serious one: with five attempts and five rounds the attempts are used up before the resolver is asked; left to the user, with a sixth attempt recommended. Worked in and not read by it again: the steps after the stronger model's first, the effort of the second look in the draft, a number of attempts that was not named is settled at the draft and not at the choice (which also keeps three attempts under the rules of today), and the two doublings of the time limit do not add up.

## Slice 1, both looks at once (2026-12-30)

- **Codex keeps one look after the other.** Not foreseen in the design, which left it to this slice. The reason stands there under "The login".
- Commands take turns in `src/engine/command-turn.ts`; what a call has left is told with each command (`leftSeconds`), so that a wait for the other look's command counts too.
- `scripted.ts` has a step at which two calls meet (`meets`): the drill passes only where both looks are under way at once. Seen red with looks one after the other, and with commands that take no turns.
- **Verifier: FAIL, five findings, each reproduced; four worked in, then one more that the first correction had made.** A model with a limit of its own beside a real refusal made an order wait for the wrong time, and counted as a try. Whoever left the line of `OneAtATime` let the next one begin beside a command that still ran (older than this slice). The wording of the doubled time. Left as it is: a hold on the login beside a refusal is met by the review made anew.
- Tests are to be run as `bun test --timeout 60000` for drills: without it Bun's own limit of five seconds ends them.

## Slice 2, a model for the planning (2026-12-30)

- One event kind serves every model that the order goes on without: `other_model_ended`, payload `{ use, model, step, reason }`, and for the planning the `callId` of the refused call, so that exactly that one is counted nowhere.
- **The model API's fallback for a declined request stays** for a named planning model too. "No other in its place" is so for Claude Code and Codex; the sentence says it.
- Changed after the report: the page's sentence on the two looks is said only of projects that deliver by themselves, which are the ones that have two; `vigivela setup --model` warns of Fable as `config executor` does.
- **Verifier: FAIL, one finding of medium weight and three small ones; all worked in.** The help of `setup` named an option it does not have. A refused call is told apart by the model on its own record now, so an owner who names another planning model meanwhile is not told that the new one was not to be had. The page's sentence on the second look left out that a weaker or missing model of the rules is passed over; it names no model, since which one it is depends on who did the work.
- **Codex opens a thread for any name** (looked at on 2026-12-30 with 0.180.0: `thread/start` answers a made-up model with its own name) and would fail at the turn, in the provider's words. So a model named for the planning is looked up in the account's list first, the hidden ones too; a list that says nothing refuses nothing.
- A planning model that is the usual one is as none: then nothing is of its own.
- Not walked in a browser: the line of the report on the order's page (`vigivela report` is tested with it).
- The verifier again: PASS, with one small point worked in (a draft refused after it had begun is named as the owner named it, not as the program reported it) and one left: who changes the agent or the usual model while a call of the planning is under way may read that the former one was not to be had.

## Slice 3, more effort first (2026-12-30)

- The step of the next attempt is worked out in `src/engine/steps.ts` from the attempts on record and written with the claim (migration 42: `attempts.meant_for`, `attempts.effort`). An attempt from before counts as medium.
- **An order that fails the same points at `max` stops at that review**, the fourth where the model has every level, not the fifth: no higher step is left, and the resolver is asked while attempts are left. The sentence says it.
- A number of attempts that the owner did not name is on record as such (`attemptsNamed: false`), so that it can follow the rules; a change of the agreement keeps the number the draft got.
- A second look that the owner named at the work's own model is asked at the effort it was named with, not raised.
- What `vigivela policy`, `doctor` and the page say of how far an order gets counts every level. A model without some of them reaches its last one sooner; the sentence does not say that.
- `vigivela setup` no longer says "up to 3 attempts" where no number was named: the project's rules say how many.
- `drill-basic-policy-roles` is about what stops an order, so its scripted model has one level of effort.
- **Verifier: FAIL, eight findings, none serious; six worked in.** The list of Codex's models is read once, since reading it waits for a call that is under way, and one order's review would have waited for another order's call. The work's own model is asked for a look as it is again, where that is no less than it worked with and the higher level is not offered. A return at the request for delivery is shown to raise the effort (`drill-order-branch`). An attempt without an effort on record leaves the step where it was. A person's return that meets used-up attempts counts as one. The sentence says that a choice made before this version keeps the number it shows, since nothing on record tells whether it was named.
- Left as they are: under rules of the project's own with several numbers of attempts and `last_step`, an order gets the highest of them, and one that a lower rule covers asks a person; and the sentence on how far an order gets (above).
- After the second look of the verifier (PASS): a model of Codex's that works at `max` or `ultra` by itself is no longer asked for less at its own second look. One record whose shape is pinned (`drill-claude-code`, the choice of an executor) had not got `attemptsNamed`: the file was not among those run for that slice.

## Slice 4, clear orders by a lighter model (2026-12-31)

- **What is clear** is said by the draft (`workKind`) and held against what the service sees (`notClear` in `src/engine/registered.ts`): the named criterion rests on an accepted check that runs a command, nothing a check rests on is changed, and no token is limited. It is asked at each claim, so checks that changed since the draft count.
- **The try** is the attempts with `meant_for = 'lighter'`; its end is the event `other_model_ended` with `use: 'lighter'` and `attemptId`. What is not counted (attempts, rounds, two reviews compared, the step of the usual model) follows from that event and from `meant_for` alone, so nothing had to be added to the database.
- The event is written before what is left of the order's limits is looked at: an order with one attempt goes on with the usual model after the try.
- Where the service may not go on by itself, the order waits as before and the owner's `retry` is the usual model's: the event stands as a note, and the block keeps its own reason.
- `neverBegan` is set by the service where a call was not made at all (no process could start, the copy was gone). Without it such an error would have ended the try.
- The second look after a lighter model is chosen as after the usual one (`workToLookAt`), by the name the owner gave the usual model or by what other calls reported. Where neither is known there is no lighter model either.
- `vigivela numbers` tells the models apart only where there was more than one, and names each order's.
- The machine's default holds no such switch: `vigivela init --use-default-executor` keeps the project's own, as it does the planning's model.
- Seen only by the scripted agent. Whether a real draft calls an order clear, and rightly, is to be watched in the next real orders.
- **Verifier: FAIL, four findings; all worked in.** The second look could be weaker after a lighter model than after the usual one, where a model of Codex's thinks less than `medium` by itself or nothing tells how much: the try of the lighter model now counts there as the usual model's `medium`, with which it would have begun. A switch that could not be saved was refused without its name. The page did not say of what kind an order is where its start is approved. The extension of a budget compared a review with the wrong one before it where the newest had ended a try.
- **It also ran every other drill, which slices 2 and 3 had not,** and found five tests red since then: three records whose shape is pinned (`drill-model-api`, `drill-audit`, `drill-canaries`), the effort of the work at the model API, and the live check of the roles, whose order that is stuck by design had too few attempts to come to the resolver under the new basic policy (`scripts/live-roles.ts` names six there now). From here on every slice runs all of them.
- An order whose result a lighter model made and that clashes with another goes back to the lighter model: a clash is on no list of ends. The first attempt had passed and stays counted.

## Slice 5, the stronger model (2026-12-31)

The switch `--stronger-work` (`strongerWork`): large orders, and orders that still come back after the usual model's last level, are worked by the model one tier above the usual one. Decisions and their reasons:

- **One ladder over all attempts at the work**, without those of a lighter model and those whose model was not to be had. The effort counted is the highest asked, not the last, so that turning the switch off or on between attempts never lowers it. The stronger model's own levels are counted from its attempts once it has one, beginning at `high`; large work begins at `medium`.
- **The step is worked out before the claim**, since the stronger model's adapter and levels must be known by then. A claim made on a state that changed meanwhile is refused.
- **No model named and one for the planning:** the engine needs no case of its own. Before the first call of the work nothing was reported, so `stronger()` answers none; afterwards it acts. The note says so for this switch, while the lighter one is told to do nothing.
- **A refusal that asks for usage credits** is read as a model not to be had only for a call that names a model for a part of the order. For the usual model it stays a limit that does not pass by itself.
- **A weaker look:** the strongest model that any work attempt reported is compared with each look, by the evaluator's own `looks(...).weaker`. For two looks a person decides where no look made is as strong; for one look the conclusion is `escalate`. The second look's fail still sends the work back.
- **`largeWork`** is a new field of the status and the report, only for large work. For an open order it is what the record and the choice tell of the next attempt. For a closed one it says who did the last; why it was the usual model is left out where the choice changed since, because the record does not tell.
- **Verifier: FAIL, eight findings; seven worked in, one written down.** Who works a large order was told wrongly where no model is named and the planning has one of its own (the usual model does the first attempt there), after the owner named the strongest model in the middle, and of a closed order after the switch was changed: it is one pure function of the facts now (`whoWorksLarge`), with a reason of its own for a usual model nobody named (`unnamed`). "It does not get to a stronger model" was false for large orders. A stronger call that was refused after it had used tokens counted as work, so that a person was asked about every later result of that order; it counts only where it wrote a file. `init --use-default-executor` keeps the project's switch and says now that Fable can be billed beyond the plan.
- **Said with a reserve:** whether a Codex account has a model above the usual one is only seen at the first attempt, since the status is read without asking the agent. Until then it says "where your account has one" (`if_offered`).
- **The verifier again: FAIL with one narrow case,** a wrong reason for a closed order after the project went to no agent at all; put right. What a refused call wrote (`leftTheirWork`) it found sound for both ways of writing.
- **The first whole run, on both machines: every test passed, the time budget was red.** `drill-basic-policy-roles` took 47.7 s against 30.2: its new part raises one error on purpose per order, and the service waited its five seconds before the second try, five times. `second_try_ms=200` was there for that; 17.6 s now.
- **A test that failed now and then, also before this branch:** `service.test.ts`, "concurrent clients autostart one service" (2 of 6 times alone, 3 of 6 at the parent commit). The test took the service's lock at once after the stop, while the service that ended could still hold it. It waits for the lock now; 8 of 8 times green. The product tried again already.
- **One look at the accept gate:** in `auto` it is shown by `drill-judge` (the evaluator passed its trial there), in shadow by the drill of the other models.

## Results (2026-12-31)

Starting commit `01b9d90` (`develop`, 0.8.5); the code is `ce3cbee` to `6648ff7` on `feature/step-models`, not pushed. The code ran as `6648ff7` on both machines, each with Bun 1.4.5.

| Check | Linux | Mac |
|---|---|---|
| `bun run typecheck`, `bun run build` | pass | the build, as part of the suite: pass |
| `bun run test`, first run on `d364707` | 1952 pass, 27 skip, 0 fail; exit 1: time budget red | 1928 pass, 51 skip, 0 fail; exit 1: time budget red |
| `bun run test`, second run on `6648ff7` | 1952 pass, 27 skip, 0 fail; budget green (304 s of 351); exit 0 | 1928 pass, 51 skip, 0 fail; budget green (133 s of 156); exit 0 |

Each slice ended with `VERDICT: PASS` of a verifier with a fresh context. The settings page, the approval and the order's page were looked at in a browser on Linux, with the stand-in of Claude Code.

**Not tried, and how to:**

- No real model has worked any of this: no call of Claude, Codex or the model API was made. The first real orders show whether the agents take each level of effort and whether a named model is refused in the words that are looked for.
- Whether a real draft names the kind of an order rightly (`workKind`). Read the kind and its reason in the next real orders, with both switches off, before one is turned on.
- How much time both looks at once save. `measure/timing.py` on the next real orders tells it.

**To tell an owner with the release:** a project that accepted an earlier policy keeps its three rounds, and a choice of executor made before keeps its number of attempts. The work then gets as far as `xhigh`. The new basic policy has to be accepted, and the executor chosen again, for the whole way.
