# Each step its own model, the work's by the order, and both looks at once

Status: **draft of 2026-12-30, for the user's word.** Item 15 of `tasks/open-items.md`. Nothing is built. Branch `docs/design-role-models`, from `develop` at `86e6a61` (0.8.3).

The user, 2026-12-30: "開始設計各步驟用不同模型". What led to it: judging takes about four tenths of the time the models work on an order. Later that day they named two sources for choosing the model of the work, which part C rests on: Anthropic's "Which Claude model should you build with?" (<https://claude.dev/blog/which-claude-model-should-you-build-with/>, 2026-11-09, "the article" below) and the `dispatch` skill they made from it (<https://github.com/RayChang/agent-skills>, `references/tiers.md`, checked there on 2026-11-10).

**Measured** means counted from a copy of this server's record (`measure/timing.py`, `measure/rounds.py`) or from the raw verdicts of 2026-12-23 (`measure/overlap.py`), or worked out with the product's own function (`measure/looks.ts`). **Read** means seen in the code at `86e6a61`. **Not known** is said where it holds.

## What it comes to

| | Change | What the owner has of it | What it costs in quality |
|---|---|---|---|
| A | Both looks at a result run at the same time | Shorter orders: at most 36 of 275 minutes in the orders measured | Nothing: the same two looks |
| B | The owner may name a model for the planning and for the first look, beside the work's | Less of the plan's quota, or a stronger model where it counts | Depends on what is named; bounded by the rules below |
| C | The work's model follows the order: clear work may go to a lighter one, and comes back to the usual one when a review sends it back | Less quota, perhaps less time | Not known. Off until the owner turns it on; both looks stay those of today |
| D | A measurement, before a lighter first look is proposed to anyone | A proposal that rests on numbers | It uses quota; needs the user's word |

**A model for each step mainly saves quota, and A surely saves time.** That was not expected when the item was written, and it is why A is in here.

## Where time and quota go

Measured: the 12 orders on this server, 2026-12-19 to 2026-12-28, all with Claude Code at its own default (`claude-opus-5-6` in every call that names a model). One of the 12 never began. The cost is a conversion at list prices for comparing; nobody paid it.

| Step | Calls | Minutes | Share of the cost |
|---|---|---|---|
| Draft (`intake`) | 14 | 20.9 | 10% |
| Review of the draft (`negotiate`) | 14 | 13.6 | 6% |
| Work, later attempts included | 24 | 134.2 | 41% |
| First look | 18 | 57.0 | 23% |
| Second look | 13 | 49.0 | 20% |
| Resolver, arbiter | 0 | 0 | 0% |
| **All** | | **274.8** | |

- Of the 57.0 minutes of the first look, 34.0 are on record as the model's and 15.7 as commands that the service ran for it. 4 of its 36 runs have no time on record. For the second look: 37.8 and 7.1.
- In all 13 reviews with two looks the second began after the first had ended. The shorter of the two adds up to 36.0 minutes, which is the most that A can save.
- A model at half the price for the first look saves about 12% of the cost, if it uses as many tokens. Sonnet's list price is half of Opus's in every column (`src/core/prices.ts`). Whether it is also faster in the product is not known.

## A. Both looks at once

**Today** (`lookTwice`, `src/engine/two-looks.ts`): the first look, then the second, whatever the first found. The second is not told what the first found, and its model follows from the models of the order's attempts and not from the first look's. Each has a copy of the project of its own (`copyHolder`). So nothing of the second waits for the first.

**The change.** `lookTwice` starts both and goes on when both have settled.

- **One call an order is an assumption of the engine.** `calls` holds one stop signal under the order's ID, and `callRole` takes it away when a call ends. Each order gets a set of them: what stops the order stops all, and a call that ends takes away only its own. The places that ask for "the order's call" get the one they belong to.
- **So it is for the limit of a subscription.** What becomes of a refused call (`limitRow` and `limitPlan`, `src/engine/limit-wait.ts`) is worked out by counting calls back from the newest, and an answered one is the sign that the limit was over. Two looks at once would break that: one answered beside one refused hides the limit, and two refused count as two tries, so that a person is asked too soon. **The two looks of one review become one call there:** `callsAsMade`, the only place that puts the list together, joins the calls that one run of `lookTwice` made. They carry a mark of that run for it (a new column), since a second try after a failed one need not overlap the other look. The joined call is refused if either was, and stands under the ID of the first look that was, which is the one the wait names. Else it is answered if either was. It counts as cut off if either was. Records without the mark are read as today. The counting itself stays as it is. Where either look meets the limit, the order waits and the review is made anew, as today. Today a first look that is refused spares the second; at once, the second is made and dropped.
- **Commands of the two looks take turns, one command at a time.** Each look may name up to 20, often the project's own tests. Two test runs of one project at the same time can meet at a port, a database or a temporary directory, and a fault that comes from that would send sound work back. So only the models overlap, which is why the saving stays below 36 minutes. A call has one deadline for all it does (30 minutes unless the owner set another), and a look must not run out of time because it waited for the other: the time waited comes back with the command's result and is added to the deadline. A command's own time limit begins when it starts.
- **An order with a token limit keeps one look after the other.** What is left is counted before each call; two at once would both see the same rest.
- **A hold on the login** is read from the last look only (`twice.by`, where `holdBlock` is called). Both calls are looked at.
- **A restart** closes every call left open. `closeLeftJudging` does so for any number already.
- **`status` and the page** show one open call: `status` asks for one (`openRoleCall`), and the page takes the newest without an end (`src/web/order/panel.tsx`). Both say that the result is being looked at, and count the time from the older of the two.

**Not taken: leave the second look out where the first found a fault.** It would save time in those rounds. But both lists go back in one review, so that the worker gets everything at once (0.6.0, agreed on 2026-12-28).

## B. A model for the planning and for the first look

**Four steps, not seven.** With the two looks counted apart there are seven kinds of call. An owner who does not read code cannot weigh seven, and two of them never ran in the orders measured.

| What the owner sees | Calls | Where it is set | When nothing is set |
|---|---|---|---|
| Planning | `intake`, `negotiate`, `resolve`, `arbitrate` | new | the usual model |
| Work | `execute` | `model`, as today; part C may take a lighter one | the agent's own default |
| First look | `judge`, look 1 | new | the usual model |
| Second look | `judge`, look 2 | `acceptance.secondLookModel` in the rules, as today | as today: one tier above the work's, else more effort (rule 3) |

**The usual model** is `model` where the owner named one, else the agent's own default, which is known by what the calls made with it report. It is what does the work today.

"Planning" is whatever settles what is to be done, before the work or when it stops. Its calls go together so that a draft is never reviewed by a weaker model than wrote it.

**Nothing changes by itself.** With nothing set every call is made as today, and an update sets nothing.

**Where it is kept.** In the settings of the project's executor, beside `model`, as `planningModel` and `firstLookModel`. They are JSON, so there is no migration, and a choice stored earlier reads as "not set". On the command line: `vigivela config executor <name> --planning-model <model> --first-look-model <model>`; as with `--model`, a choice is whole, and what is left out is not set. On the settings page: two rows under "Model", and a line that says which model the second look will have and why. Choosing another agent clears them, as it does `model`.

**Rules that hold whatever is named:**

1. **The model of the first look counts only where two looks are made** (`judgeTwice`), which is where Vigivela delivers by itself on a branch. Where there is one look (`judgeReview`) it stays the usual model, whose canaries speak for it. The command and the page say so when it is saved.
2. **A first look weaker than the usual model never stands alone.** Today a second look that fails or finds no model leaves "no fault was found, by one evaluator only", and the result is delivered. Where the one that did look is weaker than the usual model, the usual model looks once more in its place; where that comes to nothing too, a person decides, as where nobody could look. A second look whose trial was not clean brings the order to a person already, and that stays so. A model whose tier is not known is not taken for weaker, as today.
3. **The second look follows from the strongest model of a list, as today** (`strongest`, `src/executor/looks.ts`). Today the list has the models that every attempt of the order reported, the draft's included, so it holds too where the owner changed `model` on the way. Two things change in it. Where planning has a model of its own, the draft's is left out: Opus that planned is not Opus that worked. Where a lighter model did work (part C), the usual model is put in, so the list never gets weaker by it. **One addition to what was agreed on 2026-12-23:** where the second look would be the very model that made the first, at the same effort, it gets more effort if there is any. Without it, Opus named for the first look where Sonnet is the usual model would be Opus twice, alike. Where the model has no more effort to give it is the same again, as today.
4. **Every evaluator is tried before it is believed.** Trials are kept by model and effort already, so a model named for the first look gets one of its own.
5. **A model that is not to be had stops nothing.** The planning, the first look and a lighter model for the work (part C) give way to the usual model, the call that was refused uses no attempt, and the report says so. For the looks the way is there (`notOffered`): `first` becomes a list of ways, as `second` is. For the draft, the other planning calls and the work it is new.
6. **Within one agent.** No other provider and no other agent (the user, 2026-12-23).

**What takes one model for granted today** (read), and what becomes of it:

| Where | Today | Then |
|---|---|---|
| `src/service/executors.ts` | One adapter for a project | One for each step that names a model: the same settings, another model |
| `attemptCircumstances` | Records the project's model for every attempt | The planning's for an attempt of kind `intake`, the lighter one for work it does |
| `acceptStandingOf` | Looks for the trial of the project's model | For that of the first look, where two are made |
| `tryEvaluators` | Works out the second look from the model that answered the first one's trial, which is the work's too | The same where no model is named for the first look. Where one is, from the usual model if the owner named it (`model`); if not, the second is tried when the first order needs it, because the agent's own default is not known before |
| `secondLookers` | Asks the first look's adapter, with the models of all attempts | Asks the usual model's, with the list of rule 3 |
| Settings page (`src/web/settings/plan.ts`) | Sends `model` and the limits | Sends the two models and the switch of part C as they are kept, or a change of anything else would drop them |
| `choiceView`, `config --json` | Tell one model | Tell the two and the switch as well (additive) |
| `vigivela setup` and `init` | Compare a project's choice with the machine's by agent, model, payer and key (`projectsWithOtherChoice`, `sameChoice`); `init` may put the machine's in its place (`recordDefault`) | They compare as today, because the machine has no word on the two. Where `init` puts the machine's choice in place and the agent stays the same, the two and the switch are sent along and kept |
| Model API | One key, one model | The same key and payer |
| Codex CLI | The list of the account | The same list. A name that is not on it is as in rule 5 |

**No setting for how hard a model thinks.** Item 15 names it. The article gives a default for each model, which Claude Code and Codex are left to use already (the model API always asks for `high`), and an order of steps when a result is not good enough: let the model check its own work, raise the effort by one, then take the next model up. The first is there since 0.6.0. The second look raises the effort where there is no model above. For a judge, more effort alone found nothing more (2 of 44 against 2 of 44, 2026-12-23). An owner cannot weigh such a setting, so the service uses effort where a rule says so and asks nobody.

**No conversation is paid for twice.** The article warns that the first turn on another model writes the whole conversation to the cache anew. Every call of Claude Code here starts a program of its own that keeps no session (`--no-session-persistence`), so between two steps there is none to carry over.

**What an owner could do with it.** Planning and looks with Opus and the work with Sonnet; or all as it is and a lighter first look. Neither has been tried on real orders, so the page recommends none. The article says the same of planning with Opus and carrying out with Sonnet: measure it before making it a default.

## C. The work's model follows the order

**Both sources choose the model by the kind of work,** not by the step alone, and an order is where Vigivela knows the kind. A model fixed for a project is too strong for its small orders or too weak for its hard ones, and an owner who does not read code cannot say which an order is.

**Off until the owner turns it on**, per project: "Clear orders may be worked by a lighter model" (`--lighter-work`). The usual model is then the most the work gets, as it is what the owner agreed to.

**The draft says of what kind the work is, with its reason.** The words are the skill's tiers:

| Kind | What it is | Worked by |
|---|---|---|
| Clear | An addition or a repair inside something that exists, the cause known, what is to be done agreed, and how one sees that it is done | One tier below the usual model: Sonnet where it is Opus, `terra` where it is `sol` |
| Usual | Everything else, and whatever is in doubt | The usual model |
| Large | A major refactor, a migration, a new architecture | The usual model. The draft says that a stronger one, or a series of smaller orders, would suit it. It is told and never taken: the skill lets no costlier model be taken unasked, and Fable can bill beyond a subscription |

- **A clear text of the order is not enough.** Both sources say so: a migration or work on speed can be written down clearly and still need the stronger model. The instructions for the draft name these, and a fault whose cause is not known.
- **The smallest tier never does the work** (Haiku, `luna`). The sources give it search, logs and summaries, where a mistake is cheap to see, and the article calls it less suited to long work with tools. So where the usual model is Sonnet or `terra` the switch does nothing, and the command and the page say so.
- **The model that drafts says it** (the user, 2026-12-30): it has read the project. The evaluator may object to the kind when it reviews the draft; for that the kind becomes one of the fields an objection can name (`WORK_ORDER_FIELDS`). A change that is proposed during the work keeps the kind of the agreement, or leaving it out would count as a change of it (`changedFields`). A draft that does not say one is usual.
- **The draft names the point that shows that the work holds,** and an accepted check that runs something settles it. A linter runs too and shows nothing of the kind. The service cannot tell the two apart, so this is the draft's word and the evaluator's to doubt.
- **The service has the last word, towards the stronger only.** Clear counts where such a point is named and its check is an accepted one, where the order changes nothing that a check rests on (`restedOn`), where the order has no token limit, which the lighter try would use up, and where the usual model is known and has a tier below it that may work. Else the order is usual.
- **Where no model is named,** the agent's own default is known once a call reports it. The draft's does, unless planning has a model of its own. In that one case the switch asks the owner to name `model`, and until then every order is usual.

**The lighter model gets one try. When it fails, the usual model does the work from then on.** A failure is whatever ends the try without a result that passes: a review that sends it back, an error, a time limit, an answer that cannot be used, files it may not write. None of these is a question, a proposed change of the agreement, a restart or the limit of a subscription; after those the same model goes on, as today.

This departs from the skill, which first lets the same worker try again with more effort. There a second try costs a verifier's run. Here it costs two looks. Measured, as a mean of the calls that report a count:

| At list prices | USD |
|---|---|
| A first attempt | 3.63 |
| Half of it, which a lighter model saves if it uses as many tokens | 1.81 |
| A later attempt | 0.94 |
| The looks of one review | 2.89 |

**So it pays only while fewer than 47 of 100 orders need one more round because of the lighter model,** if that model uses as many tokens as Opus, and if Opus repairs its work as cheaply as its own. More tokens or dearer repairs lower the 47. One more round also takes some ten minutes. Today, with Opus, 7 of the 11 orders that were worked had more than one attempt, for whatever reason, so there is not much to give away.

**The lighter model's try is on top of what an order has today.** An order has three attempts, a cap of review rounds, and a stop where two reviews in a row fail the same points (`reviewStop`). Counted there, a lighter model's failure would bring an order to its owner sooner than now. So its failed try uses no attempt (`countAttempts`) and its review no round, and that review is not compared with the one after it. It stays on record and is shown. It happens once an order at most.

**The looks do not get lighter with the work.** The first is made by the model named for it, else by the usual one, and rule 3 keeps the second. With nothing else named they are the very looks of today, for every agent and way of paying.

**What the owner sees.** The order's page and `status` name the kind, the reason and the model. `vigivela numbers` tells the orders worked by each model apart: how many passed at the first review, attempts, faults told later, tokens. The article keeps two models only where they beat each one alone, and this is where that shows. With few orders it is a hint and no proof, and the page says from how many it comes.

**What is not known:** whether faults of a lighter model's work pass both looks more often, and how many tokens it uses for an order. The numbers above are of rounds and not of that. It is the reason for the switch, and for naming the model on every order.

## D. Before a lighter first look is proposed

**What is known** comes from the experiment of 2026-12-23: `claude-sonnet-5-5` and `claude-opus-5-5`, which read one file each and ran nothing. The question was today's wider one in the experiment's wording; the product words it differently. Sonnet at its default effort found 89 of 120 bad files and rejected 6 of 120 clean ones. For Opus there are only the 44 bad files that Sonnet had missed under an older question, so a harder set and one chosen against Sonnet.

| On those 44 | Found |
|---|---|
| Sonnet | 19 |
| Opus | 25 |
| Sonnet or Opus | 25 |

The skill gives checking to Sonnet (`dispatch-verifier`), which runs the commands named for it. The article, as read on 2026-12-30, has no advice of its own on a model that judges another's work. The first look here has the harder half too: finding what no point of the order speaks of.

**All that Sonnet found there Opus found too.** On those files a look by Sonnet added nothing to one by Opus. Whether Opus twice, as now, finds more than Opus once is not known. If it does, a lighter first look loses faults, and this is the number that is missing.

**The measurement.** The 60 bad files under test titles, with their 60 clean twins and the experiment's wording, each looked at three ways: Opus 5.6 at its default, Opus 5.6 at `high`, Sonnet 5.6 at its default. 360 calls. Going by what the calls of 2026-12-23 cost at list prices, with a third more for `high`, that is about 40 USD, the quota of about four of the orders measured. With 8 at a time and 10 to 15 s a call it takes about ten minutes.

**Decided before it runs:** Sonnet is proposed for the first look of work by Opus only if Sonnet and Opus `high` together find at most 2 of the 60 fewer than Opus and Opus `high` together, and reject no more clean files. Otherwise B is a setting only, and nothing is proposed.

**Proposed, not put in place.** A new project gets it as the filled-in answer. One that exists keeps what it has until its owner says otherwise.

**What it will not show:** the 60 bad files are one changed line each in 11 files of this project, the judge reads one file and runs nothing. It says little about faults of design or omission.

## Slices

| | Slice | Shows that it works |
|---|---|---|
| 1 | A: both looks at once | A drill with the scripted executor in which each look waits for the other to have begun: it ends only if both run together. Unit tests: commands take turns; an order with a token limit keeps the order; a cancel stops both; a limit met by one look while the other answers, and by both, which counts as one try; time waited for a turn is not the look's own |
| 2 | B: `planningModel` and `firstLookModel` from the command line to the call | A drill in which each step's call names the model it was asked with. Unit tests for rules 1 to 5 |
| 3 | B on the settings page, both languages | The browser walk of `test/integration/dashboard.test.ts` goes through the two rows |
| 4 | C: the kind in the draft, the lighter model, the way back to the usual one, the numbers by model | A drill: an order of clear work begins with the lighter model, is sent back and goes on with the usual model, has its three attempts still, and both looks are those of today. Unit tests: each reason for which clear does not count; each way a try fails, and that it uses no attempt; a lighter model that is not to be had; no model named |
| 5 | D, then the proposal for new projects if the numbers allow it | The results file, with the rule above applied |

One chain. Who builds it is settled with the `dispatch` skill when the design is agreed; a fresh verifier checks it.

**When.** `feature/worker-makes-files` changes the same places (the evaluator's tools and the engine, among more than a hundred files) and is not on `develop` yet. Building before it lands would mean merging the hardest part twice. So: after it. The measurement of D needs no code of the product and can run before.

**The number.** Something new to use, so the middle number; which one is the user's word.

## What needs the user's word

1. A goes into the same version, first. *Recommended: yes.*
2. The four steps as in B, without a setting for how hard a model thinks, and with the one addition to the second look (rule 3). *Recommended: yes.*
3. C as a switch that is off, and a failed try going straight to the usual model instead of trying again with more effort as in the `dispatch` skill. *Recommended: yes.*
4. The measurement of D on the plan's quota. *Recommended: yes, after a look at how much of the five hours is left.*

When agreed, the sentences for `docs/vigivela-implementation-spec.md` are drafted and shown before they are entered.
