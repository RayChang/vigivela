# An order outlasts a used-up subscription limit

Items 26 and 27 of `tasks/open-items.md`. **Status: fourth draft, 2026-12-21. Agreed by the user on 2026-12-21, with the three cases that still ask a person; the sentences of section 8 are in `docs/`, those of the later slices marked as not yet built.** Two fresh readers read the first three; `todo.md` says what became of the findings.

**Decided by the user, 2026-12-20.** The service waits by itself until the limit ends, also where that is days away, and asks nobody. A change of account is another way a limit ends: the orders go on at once.

## 1. What happens today

Claude Code on a subscription meets one of two limits: a window of five hours, or a week. The adapter reads the failed run as `unavailable` with the reason `quota` (`failedResult`, `src/executor/claude-code.ts`, status 429). Then:

| Where the limit is met | `resume` gate `auto` (the basic policy) | No policy, or the gate is a person's |
|---|---|---|
| Intake | Six retries in about half an hour, then a person, who can retry | A person, who can retry |
| Work under an agreement | Three retries after 30, 60 and 120 seconds, then `limit_reached` with only `fail` and `cancel` | A person; the third call that meets the limit is the last, the next retry ends in `limit_reached` |
| The evaluator's review of the draft | Not retried: the draft goes to its approval without a review | The same |
| The evaluator's judgment, the resolver | Not retried; a person decides. Where the gate is in `shadow` (as `accept` is in the basic policy) a person decides anyway, and only the opinion is missing | The same |

Tried on 2026-12-20 for intake and work with the scripted executor, three attempts (the default) and shortened waits. The last two rows were read in the code. A gate is `auto` only with a wall in force.

**What is known of the real program at its limit.** Vigivela never saw it. The documentation says that a run in print mode does not wait for the reset (read 2026-12-21). That it ends with status 429 and the message rests on nine refusals in this machine's own interactive sessions (six at the five-hour limit, three at the weekly one) and on one user's report of a run in print mode.

Two causes: `attemptsUsed` (`src/engine/claims.ts`) counts a call that the limit refused as an attempt at the work; and the service's retries (`resumePlan`, `src/engine/ladder.ts`) end after six, or after 24 hours of waiting in all, though a week's limit can be days away.

## 2. Slice 1: the service waits until the limit ends

**A refusal that passes by itself is marked.** `unavailable` gains an optional field `passes: { until: string | null }`: the executor says that the refusal ends without anybody doing anything, and when, if it knows. Claude Code's adapter gives it with `until: null` for a `quota` where the chosen payer is a subscription (`subscription:…`). The model API never gives it: a key's spending limit may need its owner. The field is additive in both parsers of an answer (`src/executor/adapter.ts`, `src/executor/roles.ts`); without it everything is as today.

**It uses no attempt.** `attemptsUsed` leaves out an attempt whose stored answer is `unavailable` with the reason `quota`, whichever executor made it. The same function feeds the limits of a request, the arbiter's facts and the claim. Two effects to know: such attempts of orders already open stop counting as well; and attempts keep their running numbers, so an order with a limit of 3 can show an attempt 5. Where the two stand together the text says how many count. What a refused call used stays on record and counts toward the order's token limit. An order that already stands at `limit_reached` for this cause is not brought back.

**The service goes on trying until the limit has passed.** With the `resume` gate at `auto` and `passes` given, the next try comes after a wait that starts at `resumeFirstDelaySeconds` (30 seconds), doubles with each refusal in a row, and never grows past one hour. A try that the limit refuses costs nothing of the plan (assumed, not verified; acceptance 8 looks at the recorded use). Neither `resumeAttempts` nor `resumeMaxWaitHours` applies.

- **Refusals in a row** are the latest attempts of the order, at intake and in work, whose stored answers carry `passes`, back to the last one that does not. An attempt cut short by a restart neither breaks nor lengthens the row, and neither does a person's retry during it.
- **The bound is eight days of waiting in one row**, one day more than the longest window of a plan. The waits the service planned are added up, not the time on the clock: a machine that slept, or a clock set forward, does not bring it nearer. There it is not the limit that holds the order (a gateway that always answers 429), or the limit never leaves room for it (other work uses the plan up each time). Then a person decides, with `retry` among the choices, and reads since when every try was refused and the program's last sentence. Their `retry` starts a new row. A suspended or disabled account is not such a case: the program reports it with other errors, which reach a person as today.
- **Work cut off in the middle.** The limit can also end a call that has worked for an hour. Its work copy is dropped, as for every call without a result, and the next try begins anew. Such a try uses no attempt either; but three of them in a row, with nothing finished in between, go to a person: the task may be larger than the plan allows in one window, and each further try would use up another. A try counts as cut off when its recorded use has output tokens; a correction run that was refused counts, because the first run's use is on record. A person's `retry` starts this count anew. Keeping the half-done work is a follow-up.

**These waits are counted apart.** The block keeps `passes` among its facts, and the event `resumed` carries in its payload the planned wait and `passes` (so also, from slice 3 on, the time that was given). `resumesMade` (`src/engine/engine.ts`) leaves them out of both its number and its time, so that a week's wait does not use up the allowance for a later outage.

**A long wait stays one thing to read.** Without an exact time a week makes about 170 tries. Each is an attempt with its answer, and is kept. The report and status show a row of refused tries as one line (from when to when, how many, why), the block keeps the first step and the last, and where the gate `resume` is in `shadow` the conclusion is recorded at the first refusal of the row and at the bound, not at each try.

**A long wait survives sleep and a changed clock.** The time of the next try is stored as today and armed again at a start. A timer is never set for more than an hour (`MAX_TIMER_MS` allows 23 days now): when it fires early it is armed again, so a machine that slept is at most an hour late.

**Where the retry is a person's** (no policy, or the gate says so) it stays a person's: the project chose that. Their retries no longer use up the attempts.

**What the owner reads.** Status and list say that the subscription's limit is reached, that the service goes on by itself, when it tries next, and the program's own sentence, which names the time of the reset. A person can retry, fail or cancel earlier, as today. The program that tells the owner of a waiting order is not run, because nothing waits for them.

**Who pays does not change.** Nothing falls back to the model API.

## 3. Slice 2: the judging roles wait as well

The user's decision holds for the whole of an order, and the limit is as likely to be met between the work and its judgment as in the work itself.

- **Where the role's answer decides or shapes something**, a refusal that carries `passes` makes the order wait as work does, with the same waits, bound and words, and then the same role is asked again. This holds for the evaluator's review of the draft, for its judgment where `accept` is `auto`, for the resolver where `unblock` or `clarify` is `auto`, and for the arbiter where `change` is `auto` and the rules ask it. The order waits at the role's own step; the service's try and a person's retry both ask that role again. The draft is not written again, the work is not made again, and a refused judgment records no review.
  - *Changed while building (2026-12-21).* The arbiter was missing from the list; the user agreed to add it ("Go" to the step that named it). The resolver at `clarify` is the same role at its other gate, and the rule says the same of it. The draft said the way already existed through the hold on Vigivela's login; it does not: that hold has the draft written again before its review, and it sends the judgment and the resolver to a person. The wait at a role's step was built instead.
- **Where the role only gives an opinion** (`shadow`), nobody waits for it: the person decides now, as today, and the record says that the opinion is missing and why.
- The refusals of a role's calls count in the order's row like those of its attempts.
- A refused call uses none of the role's runs (`limits.resolutionRuns`), as a refused attempt uses no attempt.
- The answers of the roles already have room for the mark (`src/executor/roles.ts`, slice 1).

## 4. Slice 3: the exact time

With slice 1 an order goes on at most an hour after the limit ends. The exact time removes that hour and most of the refused calls.

**The source** is an event of the program's streaming output. It is documented (`SDKRateLimitEvent`, the Agent SDK's TypeScript page, read 2026-12-21): `rate_limit_event`, with `rate_limit_info` holding `status` (`allowed`, `allowed_warning`, `rejected`) and an optional `resetsAt`. The page gives no unit; an ordinary run on 2026-12-20 showed seconds since 1970. The event at a limit that is reached was not seen yet.

**What the adapter gives.**

- The time is `rate_limit_info.resetsAt` (not one of the windows listed beside it) of the last event with `status` `rejected` in a run that ended at the limit, as an ISO time like `resumeAt`, in `passes.until`. A number that is not finite or gives no date is null; turning it into a date never fails a call.
- An event whose `errorCode` is `credits_required` says that the account has to buy usage credits. Then no `passes` is given, and it goes as every other refusal does today: some retries, then a person, with the program's own words.
- A missing, odd or cut-off event never fails a call. The text of the message is shown and not read for a time: "resets 1am" under a weekly limit does not say which day.

**What the engine does with the time** (the engine's clock, its option `now`):

- It takes a time that lies ahead and at most eight days ahead. Anything else is as if none were given, and slice 1's wait applies.
- Only the time it took is written: into the event's `limit.until` and the block's `facts.passes.until`; null otherwise. So a wrong time is never shown nor counted as given.
- A try is *made at a given time* when the wait that ended before it had a time (`limit.until` of the `resumed` event that ended the wait after the call before it; the `executor_unavailable` event that began that wait holds the same time). `k` counts the newest refusals of the row, in a row, whose tries were made at a given time.
- With a time taken, the next try is at the later of (that time + one minute) and (now + `resumeFirstDelaySeconds` × 2^(k−1), at most an hour); with k = 0 the second does not apply. So a time that is always wrong cannot make the service spin, and in tests the distance is as short as the policy's first wait.
- The wait to a given time is a planned wait and counts toward the eight days. Where it would pass them, a person decides at once and reads the time.
- Wherever the retry is a person's (section 2: no policy, the gate in `shadow` or left to a person, no wall in force), the time is shown with the block (`facts.passes.until`) and never stored as a retry the service owes. The status says "The limit ends at <time>; retry after it." The conclusion recorded in `shadow` names the time ("at <time>"), not a number of seconds.

**What the change of format touches.** Calls for intake, work, roles, the correction run and the try-out share one set of arguments and one reader (`argvFor`, `resultOf`); both move to `--output-format stream-json --verbose`. The reader takes the last line of type `result`, which carries what the single answer carries today (one result line is a stream of one line). Further:

- **Lines as they come.** `SpawnOptions` (`src/executor/adapter.ts`) gains a handler of standard output's lines, and the engine's spawn passes it to `startChild` (`src/executor/process.ts`), which then keeps standard output and standard error apart: lines go to the handler and are not kept, standard error is kept as today. One line may hold at most 4 MiB; a longer line is dropped whole, and a dropped result line is no result. The adapter keeps only the last result line and the last refusing event. The other lines hold what the agent read and wrote: nothing of them is stored, logged or shown.
- **An error without a result** quotes the end of standard error, masked and cut from its end. Where standard error is empty, it says how the program ended and that no result came. No line of standard output is quoted.
- Five tests expect `--output-format json` for such a call: `test/unit/claude-code.test.ts`, `test/unit/fake-claude.test.ts`, and the drills `claude-code`, `claude-code-roles` and `tryout`. The test of the error that quotes standard output (`test/unit/claude-code.test.ts`) and the fake `spawn` of that file change with it.
- The renewal of the login keeps `json`.
- The stand-in for the program (`test/helpers/fake-claude.ts`) writes a stream: the description of the session, the agent's messages and the results of its tools, carrying the scenario's planted word, then the result. It can play a refusal with and without the event, with `credits_required`, an odd event and a cut-off line.

**How it is tested.** No test waits out the minute or a policy's wait. Unit tests show the plan of the next try (`limitPlan`) and the reading of the stream; drills read the stored `resumeAt` and `until`, and move on with the policy's short first wait where they must go on.

Changed after the reading of 2026-12-21 (a reader who had not written the section): the time that is written is the one taken; when a try counts as made at a given time; the least distance is the policy's first wait; the wait to a time counts toward the eight days; the error quotes standard error only; the seam of the lines and the bound of one line; the words for a person and for `shadow`; how it is tested.

## 5. Slice 4: `vigivela login`

Vigivela keeps a login of its own, so a change of account in the owner's Claude Code does not reach it; and `vigivela setup` offers a sign-in only where the login is missing or has ended. The user proposed a command on 2026-12-20.

**What the owner sees.** `vigivela login` always asks which coding agent to sign in to, whether or not a login is there (`1 Claude Code`, `2 Codex CLI`, not available in this version), then starts that agent's own sign-in in the terminal, as setup does. The new login takes the place of the former; no sign-out comes first. The waiting orders go on by themselves. Outside a terminal it starts nothing and says what it would do. Where a login works, `setup` names this command for a change of account.

**What the command prints.** In a terminal: the orders it waits for while it waits, then per project the orders that went on and those that could not, with the reason. Outside a terminal it starts nothing, says what it would do, and ends with a status other than 0, as `setup` does; with `--json` the same is one JSON object.

**The steps the command and the service take.** The service makes the exchange; the command only starts the sign-in and asks the owner. All requests go under the control token, as every other request of the owner's command.

1. `login.prepare`: the service makes the new place (below) anew, private to its owner, and clears whatever an earlier sign-in left there. It checks that the place lies on the same file system as the login's place, and refuses otherwise, before any sign-in. It reserves the place for this command: a second `login` meanwhile gets `claim_conflict`. It answers with the path. From here on the command asks about its reservation every few seconds (`login.exchange`), also while the owner signs in and while it asks about the payer. The reservation lapses after 60 seconds without such a question (settable for tests), so a command that was killed holds nothing.
2. The command starts the agent's own sign-in with the new place as its configuration directory, as `setup` does today, on a Mac under the profile that keeps the sign-in out of the keychain.
3. `login.check`: the service checks the place, as it checks the login's own (only the login, `.credentials.json`, and the program's lock beside it). It asks the program, with that place named, whether it is signed in and who pays. A login without `.credentials.json` is refused: on a Mac that file is what shows the sign-in stayed out of the keychain. It answers with the payer and with every project whose agreed payer, or the machine's default, differs from it (Who pays, below).
4. `login.replace`, with the reservation and the payer the owner saw: the exchange is wanted. A payer other than the one checked is refused. An exchange that is refused (in step 4a, because something runs) keeps the reservation and the new login; the command offers to try again without signing in again.
5. `login.exchange`: the state of the reservation, which the command asks for from `login.prepare` to the end. Before the exchange it says the reservation holds; then what the exchange waits for; then done with the orders, or ended with the reason. Each question keeps the reservation alive.
6. `login.cancel`: breaking the command off. Nothing changes, held starts go on, and the new place is cleared.

A sign-in that was broken off, failed, or ended signed in to nothing changes nothing. The service clears the new place when the reservation ends in any way, and again at the next `login.prepare`.

**The new place**, not over the former login. It is a directory beside the one around the login, named after it with `-new` (by default `vigivela-claude-new`, also where `VIGIVELA_CLAUDE_LOGIN_DIR` names another place). It is private to its owner and hidden by every wall from the start of the service, as the login's own place is: every wrap reads the hidden list when it runs, so a place that does not exist yet can be on it. In it `login` is the new login and `former` the one that is moved aside. It cannot be inside the directory around the login: the check of that place allows nothing but the login and its lock (`src/executor/claude-login.ts`).

**Turns, and the quiet moment.** Today no one place knows every Claude Code program. Calls pass through `startIn`, a renewal starts a child of its own, and the looks at the login (`auth status`, `--version`) go past both. A running call also looks again before its correction run and before the second run of a judgment.
- So a call holds a *turn* until it settles. An attempt at intake or in work, and a role call, take it where they are prepared (`prepared()`). Each case of a canary run takes its own at the start of the case. A try-out takes it at the first look of its handler (`src/service/tryout.ts`). Renewals and looks inside a turn go through.
- A held turn ends at a stop of the call or of the service, and at a cancel, as the call would have.
- While an exchange is wanted, new turns and looks outside any turn (doctor, config, setup) are held. When no turn is open the exchange is made, and the held starts and looks go on.
- The exchange never waits inside the queue of the renewals. A running call could then wait for the exchange, and the exchange for the call.
- The time a start was held does not count against the time limit of its call. After the hold who pays is looked at again, so that no call runs on another plan than its project agreed to.
- The wait is bounded by the time limit of a call (settable, as all such times). At the bound it ends as a break-off does, and the command says so.

**The exchange is two renames on one file system.** The former login moves into the new place as `former`, not beside the login, where the check would refuse it. The new one takes the login's place. Then the former is deleted. Where no login was there, the first rename is left out. Before the first rename the exchange is recorded, with who signed in, when, and the payer.

**A start after an end in between.** The service's next start, before it checks the login's place, repairs what it finds:
- `former` in the new place and no login in its own: the first rename was made. The former is put back, and the exchange is recorded as not made.
- `former` in the new place and a login in its own: both renames were made. The former is deleted. Where the record says the orders were not yet retried, they are retried now, in the recorded person's name.
- A login in the new place with no `former`: no rename was made. The new place is cleared, and a recorded exchange counts as not made.
- Nothing in the new place, a login in its own, and an exchange recorded and not finished: the exchange was made (a first sign-in leaves out the first rename, and the former may have been deleted before the retries). The exchange counts as made, and the orders are retried.
- Where the former is put back, the new login is cleared too.

The files are repaired first, before the check of the login's place. The retries are made after the engine has started. The record of the exchange is closed in the same transaction as its retries, so that a later start does not retry twice. The repair of the files is one function, with a unit test for each state.

**Which orders go on, in both modes.** Signing in with `vigivela login` is the decision of the person who signed in, for every order that waited for it (S3).
- They are the orders of every project on this machine whose chosen executor is Claude Code and whose open block has one of these causes: `quota` where a subscription pays, `login`, or `billing_hold`. Those at a bound and those whose retry is a person's are included.
- The list is taken after the renames.
- The hold on the login is lifted first, in that person's name, so that no order retried at the same time meets it again.
- Then the service makes for each order the `retry` of that person, through the same steps as the command. The block ends by that person, and an automatic try that was pending falls away. So it counts toward none of the service's caps, the report does not call it a decision by rule, and the rows of section 2 start anew.
- Where the `resume` gate is in `shadow`, such a retry is recorded as made by a sign-in, in a column that a migration adds to `system_decisions` (additive). It is not counted as a person agreeing or disagreeing with the rules' conclusion.
- One order that cannot be retried does not keep the others back.
- An order that waits for a person for any other cause (a question, an approval, a judgment) is not touched.

**Who pays.** Vigivela reads the plan and not the account.
- The whole new payer is compared with each Claude Code project's agreed payer and with the machine's default. Examples of payers: `subscription:max`, `subscription:pro`, `subscription:unknown`, and `api_key:…` after a Console sign-in.
- Where all match, nothing is asked.
- Where any differs, the command names those projects and asks before the exchange. A no clears the new login and changes nothing. A yes makes the exchange; the orders of those projects then wait for `billing`, as today, and the command names `vigivela config executor` for each.
- Changing many projects, and the machine's own default, with one answer is a follow-up.

**Setup.** Its sign-in goes through the same steps; with no login there it is a first sign-in. Where a login works, `setup` names `vigivela login` for a change of account. The texts that send an ended login to `vigivela setup` name `vigivela login` as well.

**No secret passes through.** The sign-in is the agent's own. Vigivela moves the directory it wrote, and neither prints nor records what is in it.

**In three steps**, each of use without the next:
- **4a, a safe change of account.** It holds the new place, the requests, the sign-in, the checks of place and plan, the renames with their record, and the repair at the start. It builds the turns and counts them, with renewals and looks outside a turn counted on their own. The exchange is refused with `claim_conflict` while any is open, as a check followed at once by the renames (as `SwitchableWall.replace` does). It shows acceptance 14, 15, 17 and 18.
- **4b, the orders go on.** The retries in the name of the person who signed in, the hold, `shadow`, and the retries at the repair. It shows acceptance 13.
- **4c, the quiet moment.** Held starts and looks, the bound and the break-off, so that the exchange waits instead of being refused. It shows acceptance 16.

**How it is tested.**
- The stand-in (`test/helpers/fake-claude.ts`) gains several things. It keeps the plan in each login file, so that `auth status` answers per directory. It gains sign-ins that wait until they are broken off, that end with 0 and write nothing, and that write half a login, and it gains `auth logout`.
- The command is driven in a pseudo-terminal (`openTerminal`, `test/helpers/harness.ts`).
- An end between the steps is brought about by a test-only switch that works with the stand-in, besides the unit tests of the repair.
- No test waits out a policy's wait: a long first wait keeps a pending try from firing.
- Only a trial on the real program, with the user's consent, can show these things:
  - that a login made in one directory still works after the rename (its status, a run behind the wall, a renewal), on Linux and on the Mac;
  - the plan of another account;
  - what breaking off a sign-in leaves behind;
  - that the sign-out leaves the owner's own login and keychain as they were.

Changed after the reading of 2026-12-21 (a reader who had not written the section). The requests and the reservation; turns in place of counted programs; the record of the exchange and the repair at the start; which orders go on, read by the user's sentence S3; the hold lifted first; `shadow`; the comparison of payers; setup; what the command prints; the steps 4a to 4c; how it is tested. After its second reading: the reservation kept alive from the start, where the turns of a try-out and a canary case begin, a held turn ends at a stop, the fourth state of the repair and the order of the repair, the column for `shadow`, and a refused exchange keeps the sign-in.

## 6. Slice 5: `vigivela logout`

It asks for the agent in the same way and clears Vigivela's login for it, through the program's own sign-out, in a turn of its own and with the same waiting as the exchange. On a Mac it runs under the profile that keeps the keychain closed, as the sign-in does, and nothing of its output is repeated: it may name the account. It names the open orders of projects whose chosen executor is Claude Code on a subscription, which will then wait for a login, and asks first. The owner's own login of the agent is not touched. That follows from the documentation, which keeps the login of each configuration directory apart, on a Mac also in the keychain; no page says it of signing out. So it needs a trial on both machines before the command says it.

Not known: whether the sign-out also ends a subscription's login at the provider, and whether a login that was replaced stays valid there. The authentication page (read 2026-12-21) says that signing out "removes and revokes" only of a Console sign-in without an API key. One user's report says that a subscription's login stays valid there for some days. Until it is known, both commands promise only what they do on this machine.

## 7. What stays as it is

- **Work shortened at the five-hour limit.** The provider may give a running answer a little more use so that it can reach a stopping point ("Wrap-Up Allowance", Help Center, read 2026-12-21; the page names the terminal, the editors and the desktop app, not print mode). Such a call could end like any other with less than the whole task done. The checks and the review judge it as they judge every result, and it uses an attempt.
- Each order meets the limit by itself, and orders that wait for the same time go on at the same time.
- The numbers of the basic policy, and every other cause of waiting.

## 8. Sentences for the documents (agreed on 2026-12-21)

In `docs/vigivela-implementation-spec.md`:

- **S1**, "The retry by the service", after the sentence with `resumeMaxWaitHours`: "The limit of a subscription passes by itself, so there neither cap applies and nobody is asked: the service tries again after a wait that doubles up to one hour. A person decides only after eight days of such waits without one answer, or when the limit cut off the work three times in a row." With slice 3 it gains: "Where the executor names the time, the try is made one minute after it."
- **S2**, the paragraph on `unavailable`: "It may say that the refusal passes by itself, and when (`passes`). A call that ended `unavailable` for its `quota` is not an attempt at the work and uses none of the agreement's."
- **S3**, the table of commands: "`vigivela login`: sign in to a coding agent for Vigivela, or change the account. The new login takes the place of the former once it is complete, and the orders that waited for a limit or a login go on." and "`vigivela logout`: clear Vigivela's login for a coding agent. The owner's own login is not touched." And at the sentence "A missing login and a missing installation always reach a person": "Signing in with `vigivela login` is that person's decision for every order that waited for it."
- **S4**, with slice 3, the sentence on the form of an answer ("one JSON object as its answer"): "a stream of JSON lines, of which the service reads the result and the state of the plan's limits". The renewal of the login keeps one JSON object.
- **S5**, sentences that would be left wrong. Implementation specification: the row `running` → `review` ("inside the caps of the policy") gains "and, for the limit of a subscription, until it has passed"; "Each retry is recorded … as a decision in the report" gains "a row of tries at the limit as one"; the paragraphs on the evaluator say that it is asked again after the limit; the row of `vigivela setup` names `vigivela login` for a change of account; the paragraph on the place of the login describes the new place. Implementation plan: "waiting for the end of a quota window" leaves the list of what was left for later.

S1 departs from the table in section 8 of the autonomous delivery design (`resumeAttempts` times "and `resumeMaxWaitHours` in all"), which also says that a quota wait resumes when the window ends. Both cannot hold for a week's limit; the user's decision of 2026-12-20 settles it. The PRD's drill D ("Exhaust the agent quota without authorizing a billing change") holds as it is.

## 9. Acceptance

Slice 1:

1. `auto`, three attempts: the limit is met ten times in work, then an answer. The order succeeds, one attempt is used, and no person was asked.
2. The same at intake.
3. Without a policy every retry of a person is accepted, and the agreement's attempts are whole.
4. A failed call, and each other reason, uses an attempt and meets the caps as before. After a long wait for the limit, an outage still has its six retries and its 24 hours.
5. The wait doubles, stops growing at one hour, and starts anew after an answered call. After eight days of planned waits a person is asked and reads since when; their retry starts anew. A machine that slept for six of eight days asks nobody.
   Work cut off by the limit three times in a row reaches a person, with all attempts left; cut off twice and then finished, it does not.
6. A `quota` of the model API goes as today, except that it uses no attempt.
7. A restart during the wait changes nothing, nor does one between the refused answer and its application. An answer stored by an older version takes the old way. With a clock set forward, or a timer that fires late, the try comes at most an hour late; with a clock set back it does not come early.
8. Status, list and next step say what section 2 says. The owner's program is not run. After 170 refused tries status and report show one line for them. The use a stand-in reports for a refused call is recorded as given.

Slice 2:

- With `accept` at `auto`, a judgment that meets the limit is made after it, and no person is asked; in `shadow` the person decides at once. The review of a draft is made after the limit and not left out. The resolver likewise.

Slice 3:

9. `rejected` with a time gives one try, a minute after it, also after a row of tries an hour apart. A time that is wrong again and again leads to waits that double from the policy's first wait. A time in the past, more than eight days ahead, in milliseconds, or no number is as none: slice 1's wait, and nothing of it in the events, the block or what is shown (the stored answer keeps what the executor said). A time whose wait would pass the eight days reaches a person at once, who reads it. Wherever the retry is a person's (section 2), the person reads the time and no retry is owed.
10. `credits_required` reaches a person with the program's words after the retries of today.
11. No event, a cut-off line, a line over the bound, or an unknown event: the call is read as it would be without it.
12. Answer, use, models, turns and failures read from a stream equal those read from the single answer, for intake, work, each role, the correction run and the try-out. Nothing else of the stream is in a log, a record or an error message (looked for with a planted word), also when the call ends without a result.

Slice 4:

13. After `login` with the same plan, orders that waited for the limit or for a login go on in every project and in both modes, also those at a bound and those whose retry is a person's; one that waits for a person for another cause (a question, an approval, a judgment), or is worked by the model API, does not. In `shadow` the retry is not counted as agreeing with the rules. One whose automatic try was pending is tried once and not twice. A hold is lifted.
14. A sign-in that is broken off, fails, or ends signed in to nothing leaves the former login byte for byte.
15. A service killed between each two steps of the exchange starts with one whole login, the former or the new, and the check of its place passes.
16. The exchange waits for a running call, a role's call, a try-out, a canary run and a renewal, also when it is wanted between the two runs of a judgment or between a run and its correction run; no program starts during it. A running call that asks for a renewal while the exchange waits gets it, and both end. Breaking the command off lets the held calls start. A look at the login during the exchange never answers that none is there, and a held call is not ended by its own time limit.
17. With another plan the owner is asked first; a no leaves the former login in force.
18. No call behind a wall can read the new place. Nothing of a login is printed, logged or recorded (planted word).

Slice 5:

19. `logout` clears Vigivela's login and leaves the owner's own, on Linux with a stand-in and on the Mac in a trial with the user's consent. Outside a terminal neither command does anything.

All slices: with `CLAUDE_CODE_RETRY_WATCHDOG` set in the service's environment, the program is started without it, with the wall on and off. The contract suite holds for every executor. Typecheck, build and the whole suite pass on Linux and on a Mac.

## 10. Order of work

The slices in their order; slice 4 in its three steps 4a, 4b and 4c. The first two together carry out the user's decision; each is of use without those after it. Sections 4 to 6 are read once more by somebody who did not write them before their slice is built.
