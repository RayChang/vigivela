# Each step its own model, the work's by the order, and both looks at once

Status: **agreed by the user on 2026-12-30, all three points at the end.** Changed by them the same day: a large order is worked by a stronger model or split, and they are told ("Large orders" in part C); and work that comes back gets more effort first and another model last ("More effort first" in part C). Item 15 of `tasks/open-items.md`. Nothing is built. Branch `docs/design-role-models`, from `develop` at `86e6a61` (0.8.3).

The user, 2026-12-30: "開始設計各步驟用不同模型". What led to it: judging takes about four tenths of the time the models work on an order. Later that day they named two sources for choosing the model of the work, which part C rests on: Anthropic's "Which Claude model should you build with?" (<https://claude.dev/blog/which-claude-model-should-you-build-with/>, 2026-11-09, "the article" below) and the `dispatch` skill they made from it (<https://github.com/RayChang/agent-skills>, `references/tiers.md`). The same day they had the design verified (`/cove`): against the code by a reader who had not seen it, and against outside sources. What that changed is in `todo.md`.

**Measured** means counted from a copy of this server's record (`measure/timing.py`, `measure/rounds.py`, `measure/returns.py`), from the raw verdicts of 2026-12-23 (`measure/overlap.py`), or worked out with the product's own function (`measure/looks.ts`). **Read** means seen in the code at `86e6a61`. **Not known** is said where it holds.

## What it comes to

| | Change | What the owner has of it | What it costs in quality |
|---|---|---|---|
| A | Both looks at a result run at the same time | Shorter orders: at most 36 of 275 minutes in the orders measured | Nothing: the same two looks |
| B | The owner may name a model for the planning, beside the work's | A stronger model where the order is decided, or less quota | Depends on what is named; the looks stay |
| C | The work follows the order and how it goes: it starts at medium effort, gets more when it comes back, and another model last. Clear work may start with a lighter model, large work with a stronger one, or is split | Strength where it is needed and not before | More effort helps as a rule; at `max` its maker warns of overthinking. A lighter model is not known. Other models are off until the owner turns them on; no look gets weaker |

**The first look gets no model of its own.** That is a step less than the item asks for, and the reasons are under "Not taken". **A model for each step mainly saves quota, and only A surely saves time.**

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

## A. Both looks at once

**Today** (`lookTwice`, `src/engine/two-looks.ts`): the first look, then the second, whatever the first found. The second is not told what the first found, and its model follows from the models of the order's attempts and not from the first look's. Each has a copy of the project of its own (`copyHolder`). So nothing of the second waits for the first.

**The change.** `lookTwice` starts both and goes on when both have settled.

- **One call an order is an assumption of the engine.** `calls` holds one stop signal under the order's ID, and `callRole` takes it away when a call ends. Each order gets a set of them: what stops the order stops all, and a call that ends takes away only its own. The places that ask for "the order's call" get the one they belong to.
- **So it is for the limit of a subscription.** What becomes of a refused call (`limitRow` and `limitPlan`, `src/engine/limit-wait.ts`) is worked out by counting calls back from the newest, and an answered one is the sign that the limit was over. Two looks at once would break that: one answered beside one refused hides the limit, and two refused count as two tries, so that a person is asked too soon. **The two looks of one review become one call there:** `callsAsMade`, the only place that puts the list together, joins the calls that one run of `lookTwice` made. They carry a mark of that run for it (a new column of `role_calls`), since a second try after a failed one need not overlap the other look. The joined call is refused if either was, and stands under the ID of the first look that was, which is the one the wait names; where both were, the later of the two times counts. Else it is answered if either was. It counts as cut off if either was. Records without the mark are read as today, and the counting itself stays. Where either look meets the limit, the order waits and the review is made anew, as today. Today a first look that is refused spares the second; at once, the second is made and dropped.
- **Commands of the two looks take turns, one command at a time.** Each look may name up to 20, often the project's own tests. Two test runs of one project at the same time can meet at a port, a database or a temporary directory, and a fault that comes from that would send sound work back. So only the models overlap, which is why the saving stays below 36 minutes. A command's own time limit begins when it starts.
- **Each of two looks at once has twice the time limit of a call** (30 minutes unless the owner set another). A look that runs out of time is lost, and the result could be delivered on the other alone. A look waits only while a command of the other runs, so where each would have ended in time by itself, both end within the double. The longest that a review can take stays what it is today. The timers of the agents stay as they are. What is worked out from the limit of a call (`longestCallSeconds`, `src/service/login.ts`) counts the double.
- **On a Mac, a project whose page the evaluator may open keeps one look after the other.** Since 0.8.4 the evaluator can open the project's page in a browser (`pageFor`, `src/engine/browser.ts`): the page's server runs from the first step until the look ends, at the port the project names. On Linux each wall has a network of its own (`--unshare-net`), so two pages do not meet. On a Mac all share the machine's ports: the second page would not start, and a test of the other look could meet the first. Turns would not help, since a page is held for the rest of a look. So nothing changes for these projects there.
- **An order with a token limit keeps one look after the other.** What is left is counted before each call; two at once would both see the same rest.
- **The login.** Both calls read one login, and Claude Code is known to sign out where two programs renew it at the same moment (reports up to 2.1.334; several causes mended since, the case itself not said to be). Here that cannot happen: two looks are made only behind a wall, there a program cannot renew, and the service renews before each run, one at a time. Measured: 16 pairs of calls of two orders ran at the same time on 2026-12-28, with no login refused; 114 renewals, 5 of them with a new token. Not known: what becomes of a call that is under way when the token changes. If it is refused, the second try that every look has already renews first and gets the new token, so nothing is added for it. **Codex keeps one look after the other**, found in slice 1: Vigivela hands its login of Codex to one call at a time (`acquire`, `src/service/codex-account.ts`), and a call's time begins before that, so the second look would wait for the first and lose its own time. Codex itself reads the login again before it renews and leaves out a renewal that another process has made, but the request to renew is under no lock (read in its public source, 0.179.0 and 0.180.0), so the one-at-a-time rule stays.
- **A hold on the login** is read from the last look only (`twice.by`, where `holdBlock` is called). Both calls are looked at. Where the other look met the limit of the subscription, the order waits for that first, since nothing can be done with the login until then, and the review that is made anew meets the hold.
- **A restart** closes every call left open. `closeLeftJudging` does so for any number already.
- **`status`** tells the time of the newest open call (`openRoleCall`); it takes the older of the two. The order's page needs no change: it names the agent, which is the same, and counts from `workingSince`.

**No quota is lost by it.** Anthropic's prompt cache can be read only once the first answer has begun, so of two calls at once neither reads what the other wrote. The second look reads nothing of the first today either: measured, in the four second looks that had two turns, what was read is the one prefix that each had written itself.

**Not taken: leave the second look out where the first found a fault.** It would save time in those rounds. But both lists go back in one review, so that the worker gets everything at once (0.6.0, agreed on 2026-12-28).

## B. A model for the planning

| What the owner sees | Calls | Where it is set | When nothing is set |
|---|---|---|---|
| Planning | `intake`, `negotiate`, `resolve`, `arbitrate` | new | the usual model |
| Work | `execute` | `model`, as today; part C may take a lighter one | the agent's own default |
| First look | `judge`, look 1 | not set by itself | the usual model, as today |
| Second look | `judge`, look 2 | `acceptance.secondLookModel` in the rules, as today | as today: one tier above the work's, else more effort |

**The usual model** is `model` where the owner named one, else the agent's own default, which is known by what the calls made with it report. It is what does the work today.

"Planning" is whatever settles what is to be done, before the work or when it stops. Its calls go together so that a draft is never reviewed by a weaker model than wrote it.

**No model changes by itself.** With nothing set every call goes to the model it goes to today, and an update sets nothing. The effort of the work does change with the update (part C, "More effort first").

**Where it is kept.** In the settings of the project's executor, beside `model`, as `planningModel`. They are JSON, so there is no migration, and a choice stored earlier reads as "not set". On the command line: `vigivela config executor <name> --planning-model <model>`; as with `--model`, a choice is whole, and what is left out is not set. On the settings page: a row under "Model", and a line that says which models the two looks will have and why. Choosing another agent clears it, as it does `model`.

**Rules that hold whatever is named:**

1. **A named model is on record and nothing takes its place unseen.** Today only the adapter of a second look does that: `ClaudeCodeExecutor` keeps `model` as its own, and forbids the program another one (`NO_OTHER_MODEL`), only where `look` is set. The adapters for the planning and for the lighter and the stronger work do both too. The usual one stays as it is, so its trial and canaries stay valid.
2. **A model that is not to be had stops nothing.** The planning gives way to the usual model, the call that was refused uses no attempt, and the report says so. "You hit your Sonnet limit" is both a limit and a model that is not to be had; the second wins, as it does for the looks.
3. **The second look follows from the strongest model of a list, as today** (`strongest`, `src/executor/looks.ts`). Today the list has the models that every attempt of the order reported, the draft's included, so it holds too where the owner changed `model` on the way. Two things change in it. Where planning has a model of its own, the draft's is left out: Opus that planned is not Opus that worked. Where a lighter model did work (part C), the usual model is put in, so the list never gets weaker by it.
4. **Fable on a subscription is told before it is saved.** On Pro all of it is paid beyond the plan, and on Max what goes beyond half of the weekly limit can be. Claude Code asks nobody in a call that is not interactive. The service takes Fable by itself on no subscription; where the owner names it, for the planning or as `model`, or lets large orders be worked by a stronger model, the command and the page say this first.
5. **Within one agent.** No other provider and no other agent (the user, 2026-12-23).

**What takes one model for granted today** (read), and what becomes of it:

| Where | Today | Then |
|---|---|---|
| `src/service/executors.ts` | One adapter for a project | One more for the planning, one for the lighter and one for the stronger work, where they apply: the same settings, another model, rule 1 |
| `attemptCircumstances` | Records the project's model for every attempt | The model that the attempt was asked for |
| `secondLookers` | Is given the models of all attempts | Is given the list of rule 3 |
| Settings page (`src/web/settings/plan.ts`) | Sends `model` and the limits | Sends the planning model and the switches of part C as they are kept, or a change of anything else would drop them |
| `choiceView`, `config --json` | Tell one model | Tell the planning's and the switches as well (additive) |
| `vigivela setup` and `init` | Compare a project's choice with the machine's by agent, model, payer and key (`projectsWithOtherChoice`, `sameChoice`); `init` may put the machine's in its place (`recordDefault`) | They compare as today, because the machine has no word on these. Where `init` puts the machine's choice in place and the agent stays the same, they are sent along and kept |

The first look's adapter, its trial (`acceptStandingOf`) and the early trials (`tryEvaluators`) stay as they are, because the first look does.

**No setting for how hard a model thinks.** Item 15 names it. An owner cannot weigh such a setting, so the service raises the effort of the work by itself (part C, "More effort first") and asks nobody. The calls of the planning and the looks keep the effort they have today: for a judge, more effort alone found nothing more (2 of 44 against 2 of 44, 2026-12-23).

**What an owner could do with it.** Planning with Opus and the work with Sonnet. It has not been tried on real orders, so the page recommends nothing. The article calls that pair the reverse of its own advice, which keeps code edits on the main model, and says to measure it before making it a default.

## C. The work follows the order

**Both sources choose the model by the kind of work,** not by the step alone, and an order is where Vigivela knows the kind. A model fixed for a project is too strong for its small orders or too weak for its hard ones, and an owner who does not read code cannot say which an order is.

**Off until the owner turns it on**, per project: "Clear orders may be worked by a lighter model" (`--lighter-work`). With that alone the usual model is the most the work gets. The sources do not wholly agree here: the article recommends Sonnet for well-scoped everyday work, such as a feature built against a spec, but where a stronger model leads it says to keep code edits with that one. That is one more reason for "off".

**More effort first, another model last.** The user, 2026-12-30: an order that is usual or in doubt starts at medium effort, the effort is raised step by step as the order goes, and only then the model is changed; a simple and clear one goes to a lighter model at once. They then named the steps themselves: 「中等 → 高 → 超高 → MAX」, and only after `max` another model. That is the article's order too (more effort, then the next model up). Where the stronger model takes over it begins at `high`, and the lighter model has its one try at `high` ("Figures of the maker"). It goes further than the `dispatch` skill, which stops at `high`.

| Attempt | Usual | Clear, with `--lighter-work` | Large, with `--stronger-work` |
|---|---|---|---|
| First | The usual model, `medium` | The lighter model, `high`; one try, not counted | The stronger model, `medium` |
| Came back once | The usual model, `high` | The usual model, `medium` | The stronger model, `high` |
| Twice | The usual model, `xhigh` | On as a usual order from there | The stronger model, `xhigh` |
| Three times | The usual model, `max` | | The stronger model, `max` |
| Four times | The stronger model, `high`, with `--stronger-work`; else `max` again | | `max` again |

A round more (a person's `retry`, a raised budget, a resolver's approach) goes on from there: the stronger model at `xhigh`, then `max`. The last step is the stronger model at `max`, or the usual one at `max` where no stronger one may work; after it every attempt is asked like the last.

**`max` is the last level, for every agent** (the user, 2026-12-30). Codex offers `ultra` for some models, which is `max` with the work handed out to several agents; it is not asked for. Claude has no such level: `ultracode` of Claude Code is `xhigh` with several agents, so less thinking than `max`, and the worker has no tool to start them.

Without its switch a clear or a large order is worked as a usual one.

- **It needs five rounds of review and six attempts, and an order has three of each today.** The sixth attempt is for another way (below). With three it ends at `xhigh`, and neither `max` nor another model is ever reached. So the numbers go up, but only by the owner's word, since the code does not loosen rules that an owner accepted:
  - The two policies that ship with Vigivela get a new text: `maxAttempts` 6 in the admission rule (4 today), `limits.reviewRounds` 5 (3 today, from the default) and `limits.noProgress` `last_step`. A project that accepted an earlier text keeps it until its owner accepts this one, as with every change of that text. The defaults for a policy that names no numbers (`DEFAULT_LIMITS`) stay, or an accepted file would mean something else after an update.
  - A choice of executor in which the owner names no number says so on record from now on (`maxAttempts` null), and the number is settled when an order's draft gets its budget: 6 where the accepted rules set `last_step`, else 3 as today, and never more than the highest `maxAttempts` of the accepted admission rules, where there are any. It cannot be settled when the choice is made: `vigivela setup` asks for the agent before the policy is accepted, and the machine's default has no project. That default is handed on as "not named" too, and not as a number. A choice on record has a number and keeps it.
  - `vigivela policy`, `doctor` and the settings page say in one sentence how far an order gets with the numbers in force ("with 3 attempts: up to extra high; `max` and a stronger model need more"), and what to do for more. With `--stronger-work` on and three attempts, only large orders would ever see the stronger model.
  - A person's `retry` grants one more round as today, and that round takes the next step.
- **What moves it up is work that came back:** a failed review, also one that was made anew because other orders had joined, or a person who sent the result back. Nothing else does, because nothing else says that the model thought too little: a question, a changed agreement or one that was refused, a raised budget, a resolver's approach, a restart, a limit, an outage, an error, a secret that was found in the result, or another order that changed the same place. The one exception is the lighter model, whose try also ends with an error (the closed list below).
- **The record keeps the step, and the model is looked up anew.** Each attempt keeps which model it was meant for (`lighter`, `usual` or `stronger`) and the effort it was asked with, in two new columns of `attempts`. The next attempt takes the step of the last one at the work, over all revisions of the order, and one step more if that one's result came back. Which model a step means is read from today's choice and today's switches, so that an owner who names another model or turns a switch off is obeyed at the next attempt, also in the middle of an order. Else an order could go on with Fable after its owner had taken that word back.
- **It never goes down,** also not after a changed agreement or a person's retry, but for two cases: the switch was turned off, or the stronger model was not to be had. Then the usual model goes on at the highest effort it had reached. A refused call is no step.
- **The stop for "no progress" waits for the last step, where the accepted rules say so** (`limits.noProgress`: `stop` as today, which is the default and joins `DEFAULT_LIMITS`, or `last_step`). Two reviews in a row that fail the same points stop the work today (`reviewStop`), because more of the same is waste. A higher step is not more of the same. Without this the way up would end at the first point that `high` cannot settle either. With `last_step` the order stops for it only when no step is left. The cap of rounds is looked at all the same (`reviewStop` returns before it today), and the resolver is asked where the order stops, as today.
- **`medium` is asked by name, for every agent.** That is the default of the Opus, Sonnet and Fable of today in Claude Code, so nothing changes in the first attempt there. It lowers the first attempt where the default is higher: for the model API, which asks for `high` in every call (its other calls stay so), and for older Claude models that an owner named. With Codex the account's list says what the default of a model is; in the list looked at on 2026-12-30 it is `low` for Sol, Terra and Astra of 6.1 and later, so there the first attempt thinks more than today. A level that a model does not have is passed over (`xhigh` for Opus 4.6).
- **The second look keeps up with the work.** Agreed on 2026-12-23: a tier above, else the same model with more effort, never lower. The table counts "more" from the model's own default today, which would leave a look at `high` for work done at `max`, and for Codex a look at `medium` for work done at `medium`. So where the look is the work's own model, it is asked one level above the highest effort that model worked with in this order, never less than today and never above `max`. `lookChoices` is told that effort for it, and `ultra` and `persistent` are cut from the levels of the account's list. After work at `max` the look is at `max` too: as strong, and no longer stronger. The first look stays as it is; more effort alone found a judge nothing more (2 of 44 against 2 of 44). The rule on weaker looks (under "Large orders") goes by the model and not by the effort.
- **A call at `xhigh` or `max` has twice the time limit of a call,** as each look has in part A. The limit is 30 minutes unless the owner sets another, and the longest of 24 calls for work took 17.9, at the effort of today. Without room a step up would mostly buy a time limit. How long they take is not measured. The two reasons do not add up: no call has more than twice the limit, also a look at `max`. So the double that `longestCallSeconds` is to count for part A is enough.
- **What it costs.** One more round is 3.83 USD at list prices at the effort of today, most of it for the two looks. An order that goes all the way has four more rounds: at least 15.32 on top of its first, where three attempts end at 7.66. That is without what the higher efforts add. For Opus 5.5 `medium` costs 61% to 72% of `high`, and `xhigh` 2.5 to 3 times as much as `high` ("Figures of the maker"); for `max` there is no figure.
- **What the maker says of the top levels** (documentation read on 2026-12-30): for Fable 5.2, most of the gain is there at `high`, `xhigh` is for the hardest work and `max` for the rare task where time and tokens do not matter; for Opus 4.7, `max` adds significant cost for small gains on most work and can lead to overthinking. For Opus 5.6 no such sentence was found. So the last two steps are the user's choice and not the sources' advice. `vigivela numbers` counts how many orders each step got through, and that is what can shorten the way later.
- **How often it would act:** of 11 orders with a review, 5 passed at the first, 4 after one failed review, and 2 had no review without a failure. No review failed the very points of the one before (`measure/returns.py`). So `high` matters, and at most those 2 of 11 would have gone further.

**Another way is looked for before a person is asked: the sixth attempt** (the user, 2026-12-30: "好改六次"). Where the rules set `unblock` to `auto`, a resolver is asked for another approach when the work loop stops, and the next attempt tries it. It needs an attempt for that, and the used-up number of attempts is looked at first (`limits.exhausted` before `stop`, `src/engine/engine.ts:4146`). With as many attempts as rounds, the last failed review always finds the attempts used up, and the order goes straight to a person. With six and five, the fifth failed review stops the order for `rounds` with one attempt left: the resolver is asked, and the sixth attempt tries what it found, one step further up. If that comes back too, a person decides. The sixth attempt also makes up for one that ended in an error; then none is left for the resolver. It costs one more round at most, 3.83 USD at list prices and the effort of today. The resolver has not been asked once on this server so far, so nothing is known of how often it helps.

**The draft says of what kind the work is, with its reason.** The words are the skill's tiers:

| Kind | What it is | Worked by |
|---|---|---|
| Clear | An addition or a repair inside something that exists, the cause known, what is to be done agreed, and how one sees that it is done | One tier below the usual model at first: Sonnet where it is Opus, Terra where it is Sol |
| Usual | Everything else, and whatever is in doubt | The usual model |
| Large | A major refactor, a migration, a new architecture | One tier above the usual model: Fable where it is Opus, Astra where it is Sol; or split into smaller orders. See "Large orders" |

- **A clear text of the order is not enough.** Both sources say so: a migration or work on speed can be written down clearly and still need the stronger model. The instructions for the draft name these, and a fault whose cause is not known.
- **The smallest tier never does the work** (Haiku, Luna). The sources give it search, logs and summaries, where a mistake is cheap to see, and the article calls small models less suited to long work with tools. So where the usual model is Sonnet or Terra the switch does nothing, and the command and the page say so.
- **The model that drafts says it** (the user, 2026-12-30): it has read the project. The evaluator may object to the kind when it reviews the draft; for that the kind becomes one of the fields an objection can name (`WORK_ORDER_FIELDS`). A change that is proposed during the work keeps the kind of the agreement, or leaving it out would count as a change of it (`changedFields`). A draft that does not say one is usual.
- **The draft names the point that shows that the work holds,** and an accepted check that runs something settles it. A linter runs too and shows nothing of the kind. The service cannot tell the two apart, so this is the draft's word and the evaluator's to doubt.
- **The service has the last word, towards the stronger only.** Clear counts where such a point is named and its check is an accepted one, where the order changes nothing that a check rests on (`restedOn`), where the order has no token limit, which the lighter try would use up, and where the usual model is known and has a tier below it that may work. Else the usual model works it.
- **Where no model is named,** the agent's own default is known once a call reports it. The draft's does, unless planning has a model of its own. In that one case the switch asks the owner to name `model`, and until then the usual model works every order. A large order stays large in both cases, so its owner is told all the same.

**Large orders.** The user, 2026-12-30: "大型：重構、搬遷、新架構 這類的任務就提醒會用更強的模型去做或拆成小訂單". Both sources give this work to the strongest tier.

- **The owner is told where it costs nothing yet: before the order is placed.** The coding agent that writes orders by `vigivela skill` shows them to its user first. The skill tells it to say so when an order is large, to offer to write it as several that depend on each other (a series), and to say which model works it if it stays one.
- **An order that arrives large all the same does not stop for it.** The draft names the kind and, in its reason, how the order could be split; the stronger model does the work; `status`, the page and the report say so. Where a person approves the start they read it there, and may split instead. Asking in every case would stop orders that run by themselves.
- **A switch of its own, off until the owner turns it on** (agreed by the user on 2026-12-30): "Large orders, and orders that still come back after `max`, may be worked by a stronger model" (`--stronger-work`). It is their word for the price: Fable costs twice what Opus does for all but what is read from the cache. On a subscription it can also bill beyond the plan, and Vigivela cannot tell when that happens (`USAGE_CREDITS_NOTE`), so the command and the page say this first and name where the credits are turned off. While it is off, the reminder says that the usual model works the order. It is apart from `--lighter-work`, because whoever wants to save quota has not agreed to spend more.
- **The switch lifts the guard on Fable for the work, and for nothing else.** On a subscription the table of models gives no tier above Opus without the owner's word (`mayFable`, `claudeTable`). The switch is that word, so the work's model is looked up with it. The models of the looks are looked up as before.
- **It works every attempt of a large order,** and those of another from the last step on. Where there is no tier above, the usual model does. Where the model is not to be had, the usual model does from then on: the refused call uses no attempt, and the order goes on without the `resume` gate, since nothing failed and the usual model is what the owner agreed to. This goes by the event below. A refusal that asks for usage credits (`credits_required`) counts as not to be had for a stronger model and for the planning's, whatever words come with it; today it is a used-up quota that waits for a person.
- **The second look is as strong as the work without a new rule:** the list of rule 3 has the stronger model in it, so the look is that model with more effort (`measure/looks.ts`).
- **The first look is weaker than the work here,** since it is the usual model's. So one rule is new: **a look by a model weaker than the work accepts nothing by itself.** "The work" is the strongest model that any attempt at the work reported, since the files hold what each of them wrote; the draft's does not count. Where the second look comes to nothing, or where a project has one look only, a person decides, and in `shadow` the conclusion on record says so too. Where the second look leaves a point unsettled that the first passed, that point is delivered as not confirmed; today the first look's pass stands (`afterBothLooks`). Else a result by Fable could be delivered on the word of Opus alone. The rule holds as well where the owner went down with `model` during an order, which is the one case in which something changes for a project that sets nothing.
- **Not measured:** none of the 12 orders was called large, since no draft says it yet.

**The lighter model gets one try. When it fails, the usual model takes over, at `medium`, and the order goes on as a usual one.** What ends the try is a closed list:

| What ends the try | What happens today | Then |
|---|---|---|
| Its review fails, or a person sends its result back | The next attempt, or a person where the caps are reached | The next attempt, by the usual model |
| An error that is not to be tried again: a time limit, an answer that cannot be used, a condition to stop that the agreement does not have | The order waits for a person | The next attempt, by the usual model, where the service may retry by itself; else a person, as today |
| Files it may not write, so often that the service ends the call | The order waits for a person | A person, as today; the next attempt is the usual model's |
| The model is not to be had, or its own share of the plan is used up (`notOffered`, whatever reason comes with it) | Nothing of the kind for work | The next attempt, by the usual model, with the `resume` gate or without |

- **The switch gives the service no right to go on that it does not have.** It retries after an error only where the rules give it the `resume` gate and a wall is in force (`resumeBarred`), and never after refused writes. Where it may, the order goes back to the work in the transaction that records the answer, instead of being blocked.
- **The end is an event of the order** (`other_model_ended`, with the attempt, its model and the reason), written in that transaction, before the attempts that are left are counted. It is the same event for a stronger model that is not to be had, and it says which of the two has ended: an order whose lighter try is over can still come to the stronger model at its last step. An attempt is asked of the one or the other only where the table above and the switch say so and the order has no such event for it. So the end holds across a restart, a changed agreement and a person's retry, and it can come once an order.
- **Everything else leaves the try open and goes as today,** with the lighter model again afterwards: a question, a proposed change, a condition of the agreement to stop that is met, a restart, the limit of the whole subscription, an outage that is tried again, a login, a payer, a program or a wall that stands in the way, a call that never began, a stop by a person.

**The lighter model's try is on top of what an order has.** An order has its attempts, a cap of review rounds, and a stop where two reviews in a row fail the same points (`reviewStop`). Counted there, a lighter model's failure would bring an order to its owner sooner than now. So the attempt that the event names is not counted (`countAttempts`), and its review is left out where the rounds are counted and where two reviews are compared (`reviewStop`, `extendBudget`). The review stays on record, is shown, and its findings go to the usual model as any do.

**One try and not two** departs from the skill, which first lets the same worker try again with more effort. There a second try costs a verifier's run. Here it costs two looks, and the usual model has steps of its own to come. Measured, as a mean of the calls that report a count:

| At list prices | USD |
|---|---|
| A first attempt | 3.63 |
| Half of it, which a lighter model saves if it uses as many tokens | 1.81 |
| A later attempt | 0.94 |
| The looks of one review | 2.89 |

**So it pays only while fewer than 47 of 100 orders need one more round because of the lighter model,** if that model uses as many tokens as Opus, and if Opus repairs its work as cheaply as its own. More tokens or dearer repairs lower the 47. One more round also takes some ten minutes. Today, with Opus, 7 of the 11 orders that were worked had more than one attempt, for whatever reason, so there is not much to give away. Sonnet's list price is half of Opus's in every column (Anthropic's price list, 2026-12-30).

**The looks do not get lighter with the work.** The first is made by the usual model, and rule 3 keeps the second. With a lighter model at work they are the very looks of today, for every agent and way of paying (`measure/looks.ts`).

**What the owner sees.** The order's page and `status` name the kind, the reason, the model and, once it was raised, that it thinks harder. `vigivela numbers` tells the orders worked by each model apart: how many passed at the first review, how many at each step above it, attempts, faults told later, tokens. The article keeps two models only where they beat each one alone, and this is where that shows. With few orders it is a hint and no proof, and the page says from how many it comes.

**What is not known:** whether faults of a lighter model's work pass both looks more often, and how many tokens it uses for an order. The numbers above are of rounds and not of that. It is the reason for the switch, and for naming the model on every order.

## Figures of the maker, and two steps they put in doubt

The user, 2026-12-30, pointed to a post on X about running Sonnet, Haiku and Opus together in Claude Code. Its film shows `claude --model sonnet --advisor opus`: Sonnet does the work, Haiku searches in subagents, and Opus is asked at hard places. What it rests on was read at the source: [Optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence) and [Advisor](https://code.claude.com/docs/en/advisor), both on 2026-12-30.

| Repository tasks graded by their tests | Internal benchmark, 370 tasks | USD per attempt | SWE-bench Pro subset | USD |
|---|---|---|---|---|
| Sonnet 5.5 `medium` | 62.7% | 0.16 | about 7 points below its `high` | 59% of its `high` |
| Sonnet 5.5 `high` | 77.8% | 0.33 | 87.6% | 0.11 per solved task |
| Opus 5.5 `low` | 74.8% | 0.35 | 87.4% | 0.11 |
| Opus 5.5 `medium` | 86.6% | 0.84 | 92.8% | 0.21 |
| Opus 5.5 `high` | 88.4% | 1.38 | 95.3% | 0.29 |
| Opus 5.5 `xhigh` (one run) | 91.1% | 4.11 | 96.7% | 0.74 |
| Fable 5.2 `medium` (one run) | 88.9% | 1.34 | | |
| Fable 5.2 `high` (one run) | 93.5% | 5.39 | 96.3% | 1.39 per solved task |

They are of models one version older than those at work here, and of benchmarks and not of our orders, where 5 of 11 passed at the first review. They show a direction.

- **They bear out the first steps.** `medium` first and only the failures again at `high` solved about 97% for 0.24 USD, against 95.3% for 0.29 with everything at `high`. The page adds that most of the gain is the second try itself, and that a check that lets bad work pass lets these failures through.
- **They bear out more effort before another model,** as far as `xhigh`: Opus at `high` is level with Fable at `medium` for the same money, and on one benchmark Opus at `xhigh` is level with Fable at `high` for about half. `xhigh` is dear: 1.4 to 2.7 points for 2.5 to 3 times the cost of `high`.
- **Doubt 1: the stronger model begins too low after `max`.** Fable at `medium` (88.9%) is below Opus at `xhigh` (91.1%), so the last step as agreed may be a step down. So where the stronger model takes over from the usual one, it begins at `high`. A large order still begins with it at `medium`. Agreed by the user the same day ("兩點都改成高").
- **Doubt 2: the lighter model has one try, at the level where it is much weaker.** Set against our own costs (3.63 USD for a first attempt, 3.83 for one more round), Sonnet at `high` sends 5 to 9 more of 100 orders back than Opus at `medium`, and at `medium` 12 to 24 more. The saving is about the same: 1.77 to 1.87 USD an order at `high`, 2.02 to 2.18 at `medium`. So its one try is at `high`. Agreed by the user the same day.
- **Not taken: the advisor.** In Claude Code it is deprecated and turns off for subscriptions on 2027-01-05; its page recommends one strong model instead. It scored 1.7 points more for 2.1 times the cost, "at the edge of run-to-run noise". Nor can Vigivela limit or force its calls.
- **Not taken: Haiku in subagents.** It fits work that falls into independent parts. With Opus at `medium` it cut the cost by 32% and the pass rate by about 4 points, and the worker here has no tool to start agents.

## Not taken: a lighter model for the first look

An earlier draft had a setting for it and a measurement of 360 calls to see whether to propose it. Everything found since speaks against it:

- **Our own verdicts of 2026-12-23** (`claude-sonnet-5-5`, `claude-opus-5-5`, one file each, nothing run). Of 44 bad files that Sonnet had missed under an older question, Sonnet found 19, Opus 25, and the two together 25: Sonnet added nothing. The set was chosen against Sonnet, so it says little of how good Sonnet is, but it is the hard half that a second pair of eyes is for.
- **The article** gives no advice on a model that judges another's work. It does say to keep "judgment calls on the main model". The skill gives checking to Sonnet, but that worker runs the commands named for it; the first look must also find what no point of the order speaks of.
- **Studies** (preprints, read through a summarising tool, figures not checked against the papers): the same model asked several times finds more, and rejects more that is sound. For Opus 5.5 on 202 functions, three times against once: 78.3% to 86.0% found, 35.9% to 46.1% of the repaired ones rejected (arXiv 2602.17875). None was found that shows a weaker and a stronger model beating the stronger one twice.
- **What it would have saved** is about 12% of an order's cost, for two more rules and a second way through the trials.

It can come back if quota becomes the pressing matter. Then the measurement comes first: the 60 bad files under test titles with their clean twins, looked at by Opus, Opus `high` and Sonnet, with the rule for the answer fixed before it runs.

## Slices

| | Slice | Shows that it works |
|---|---|---|
| 1 | A: both looks at once | A drill with the scripted executor in which each look waits for the other to have begun: it ends only if both run together. Unit tests: commands take turns; a look that waits for the other's commands past the limit of one call still ends well, for each agent; an order with a token limit keeps the order; a cancel stops both; a limit met by one look while the other answers, and by both, which counts as one try with the later time; a hold met by either look; a look refused as `login` renews and is asked again; `status` takes the older call |
| 2 | B: `planningModel` from the command line to the call, and on the settings page in both languages | A drill in which each step's call names the model it was asked with. Unit tests for rules 1 to 4, rule 3 for each agent. The browser walk of `test/integration/dashboard.test.ts` goes through the row |
| 3 | C, more effort first: the step of each attempt, asked and on record, for the three agents; the second look one level above; the new text of the shipped policies, `noProgress`, the number of attempts of a new choice; twice the time at the top | A drill: an order comes back four times under the new policy and is asked at `medium`, `high`, `xhigh`, `max` and `max` (with a stronger model allowed the fifth is that model's, at `high`; slice 5); after the fifth failed review the resolver is asked and a sixth attempt is made, and then a person decides; under the policy of today it stops where it stops today. Unit tests: each thing that moves it up and each that leaves it; it goes down in the two cases only; another model named and a switch turned off in the middle of an order; a model without a level; what each agent is asked with, and never `ultra`; the look's effort for work at each level; an accepted older text and a policy file without numbers mean what they mean today; a new choice under an older rule |
| 4 | C, clear orders: the kind in the draft, the lighter model, the way back to the usual one, the numbers by model | A drill: an order of clear work begins with the lighter model, is sent back and goes on with the usual model, has all its attempts still, and both looks are those of today. Unit tests: each reason for which clear does not count; each row of the closed list, with and without the right to retry, and that it uses no attempt and no round; each thing that leaves the try open; a restart and a person's retry after the end |
| 5 | C, the stronger model: large orders, the last step of the others, `no_progress` after it, the reminder in the skill, `status`, the page and the report | A drill: a large order is worked by the stronger model with the switch on and by the usual one with it off, and says so both times. Unit tests: no tier above; a model that is not to be had; a refusal that asks for credits; the switch on a subscription, where the table gives no tier above without it; a second look that comes to nothing, and a project with one look, bring a person; a point that only the weaker look passed is not confirmed; an order that comes back after `max` goes to the stronger model with the switch and stays without it; a lighter try that ended does not close the last step |

One chain. Who builds it is settled with the `dispatch` skill when the design is agreed; a fresh verifier checks it.

**When.** After `feature/worker-makes-files`, which changes the same places. It is on `develop` since 2026-12-30 (0.8.4, `b565115`), and this branch stands on it. Looked at again then: each command has its own `/tmp`, and on Linux its own ports, but a database or the machine's strength is still shared, so the commands of the two looks still take turns. New is the evaluator's page (part A).

**The number.** Something new to use, so the middle number; which one is the user's word.

## What needs the user's word

1. A goes into the same version, first. *Recommended: yes.*
2. B: the planning gets a model of its own, the first look does not, and there is no setting for how hard a model thinks. *Recommended: yes.*
3. C as a switch that is off, with one try for the lighter model instead of a second one with more effort as in the `dispatch` skill. *Recommended: yes.*

All three agreed on 2026-12-30. Added by the user the same day: large orders go to a stronger model or are split, and the owner is told; the switch for it is off; work that comes back gets more effort first, up to `max` (「那最高就只到 MAX」), and another model last; six attempts, so that another way is looked for before a person is asked.

When agreed, the sentences for `docs/vigivela-implementation-spec.md` are drafted and shown before they are entered.
