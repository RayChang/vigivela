# An order outlasts a used-up subscription limit

Item 26 of `tasks/open-items.md`. **Status: draft, 2026-12-20. Not yet read by a fresh reader, and not yet agreed.** Nothing is built.

## 1. What happens today

Claude Code on a subscription meets one of two limits: a window of five hours, or a week. The adapter reads the failed run as `unavailable` with the reason `quota` (`failedResult`, `src/executor/claude-code.ts`, status 429). Then:

| Where the limit is met | `resume` gate `auto` (the basic policy) | No policy, or the gate is a person's |
|---|---|---|
| Intake | Six retries in about half an hour, then a person, who can retry | A person, who can retry |
| Work under an agreement | Three retries after 30, 60 and 120 seconds, then `limit_reached` with only `fail` and `cancel` | A person; the third call that meets the limit is the last, the next retry ends in `limit_reached` |
| The evaluator's review of the draft, its judgment, the resolver | Not retried; a person | The same |

**Tried on 2026-12-20** for intake and work with the scripted executor, three attempts (the default) and shortened waits: the approved order ended `blocked`, "The attempt limit of 3 is used up.", and `retry` was refused when the executor answered again. The last row was read in the code. The real program was never seen at its limit by Vigivela.

Two causes:

1. `attemptsUsed` (`src/engine/claims.ts`) leaves out only `interrupted`, so a call that the limit refused uses up an attempt of the agreement.
2. `resumePlan` (`src/engine/ladder.ts`) knows only a doubling wait. It does not know when the limit ends, though the program says it in its message.

The design says "a quota wait resumes when the quota window ends" (`tasks/2026-12-12-autonomous-delivery-design/design.md`, the gate `resume`). That was put off because no executor reported the end (`tasks/2026-12-12-ladder-without-model/todo.md`, D10). This task brings the code to the design.

## 2. A call that met the limit uses no attempt

`attemptsUsed` leaves out an attempt that ended `unavailable` with the reason `quota`, whichever executor made it. An attempt is a try at the work; a call that was refused for its limit is not one. What the call used before it was refused stays on record and counts toward the order's token limit.

What bounds it: the service's own retries stay capped by `resumeAttempts` (6) for an order, and a person's retry is a person's. Other reasons (`login`, `billing`, `confinement`, `not_installed`, `other`) and failed calls count as they do now.

An order that already stands at `limit_reached` for this cause is not brought back: the commands it offers are stored with it.

## 3. The wait ends when the limit does

**The answer carries the time.** `unavailable` gains an optional `until`: the time the executor says it can be used again. It is additive; where it is missing everything is as today. The boundary accepts a time that lies ahead and at most eight days ahead (the longest window is a week); anything else is treated as missing, not as a failure.

**Where Claude Code's adapter gets it.** From an event in the program's streaming output, so the adapter changes from `--output-format json` to `stream-json --verbose`. The last line of the stream is the result it reads today. The event is documented ("SDKRateLimitEvent" on the Agent SDK's TypeScript page, read 2026-12-21): `rate_limit_event`, with `rate_limit_info` holding `status` (`allowed`, `allowed_warning`, `rejected`) and an optional `resetsAt`. The page does not give the unit; the trial in section 6 showed seconds since 1970. The time counts where the call ended at the limit and the last event with `rejected` carries it. A missing or odd event never fails a call.

**The text is the fallback**, where no such event came. The official page on errors (read 2026-12-21) gives "You've hit your session limit · resets 3:45pm" and "You've hit your weekly limit · resets Mon 12:00am", the same two forms for the limit of a model family ("Opus limit", "Sonnet limit"), and for a spend limit "· your session limit resets 3:45pm". A real one read "You've hit your weekly limit · resets 1am (Asia/Taipei)". The adapter takes the next such moment after now, in the zone in brackets, or in the machine's own where none is named. A text it cannot read gives no time.

**A refusal that waiting does not end.** An event whose `errorCode` is `credits_required` says that the account has to buy usage credits before it goes on. It gives no time; the order waits for a person, and the message says what the program said.

**Not every 429 is the plan's limit.** The same page describes a short throttle "not your usage limit" and a gateway's own 429. They carry no time and keep the doubling wait.

**The service waits for it.** With `resume` at `auto` and a time given, the retry is due one minute after that time, in place of the doubling wait. It counts as one of the six retries, so a wrong time cannot make an endless loop. It does not count toward `resumeMaxWaitHours` (24), which bounds waiting without knowing: a week's limit can be days away. Without a time the doubling wait stays; since no attempt is lost, the order then waits for a person, who can retry.

**What the owner reads.** Status and list say that the subscription's limit is reached and when the service goes on by itself. Where the retry is a person's, the next step names the time, so that nobody retries too early. A person can retry, fail or cancel earlier, as today.

**Who pays does not change.** Nothing falls back to the model API.

## 3a. Another account

The user said on 2026-12-20 that they wait out five hours, but may change to another subscription account when the week is used up, and asked whether the orders then simply go on. **Today they do not** (read in the code):

- Vigivela keeps a login of its own, so a change of account in the owner's own Claude Code does not reach it.
- `vigivela setup` starts a sign-in only where that login is missing or has ended (`needs`, `src/cli/setup.ts`). The login of an account at its limit still works, so setup offers no change. What is left is the program's own sign-in with Vigivela's login directory named by hand.
- Each order then needs its own `retry`, and one that lost its attempts is past help.

**Two commands, proposed by the user on 2026-12-20** in place of a further question in `setup`. Slice 3:

- **`vigivela login`.** It always asks which coding agent to sign in to, whether or not a login is there (`1 Claude Code`, `2 Codex CLI`, not available in this version), then starts that agent's own sign-in in the owner's terminal, as setup does. The new login takes the place of the one before. No sign-out comes first.
- **`vigivela logout`.** It asks for the agent in the same way and clears Vigivela's login for it, through the program's own sign-out. The owner's own login of the agent is not touched, and the command says so. Orders that need the agent then wait for a login.
- **Setup uses the same step.** Where a login works, setup says who pays and names `vigivela login` for a change.

What the commands have to keep to:

1. **The former login stays until the new one is complete.** The sign-in writes to a directory of its own, the service looks at it there (signed in, who pays), and only then does it take the former one's place. A sign-in that is broken off, or fails, changes nothing.
2. **Not under a running call.** The exchange waits for a renewal of the login that is under way. A call that runs goes on to its end or fails by itself; whether it can keep the former login is to be settled by a trial with a stand-in. `logout` names the orders that are being worked and asks before it goes on.
3. **The waiting orders go on by themselves after `login`.** Those that wait for the subscription's limit and those that wait for a missing login, in both modes of `resume`: signing in is the person's word for it. An order that waits for another reason is not touched.
4. **Who pays.** Vigivela reads the plan and not the account. With the same plan nothing is asked. With another plan (`subscription:max` to `subscription:pro`) `login` shows both and asks once whether the projects that chose the former payer change to the new one; without a yes the new login is kept and their orders wait for `billing`, as today.
5. **No secret passes through.** The sign-in is the agent's own; Vigivela moves the file it wrote and neither prints nor records what is in it. Outside a terminal both commands start nothing and say what they would do.

Open: whether the program's sign-out also ends a subscription's login at the provider, and whether replacing a login leaves the former one valid there. The authentication page (read 2026-12-21) says that signing out "removes and revokes" only of a Console sign-in without an API key; for a subscription it says nothing. Until it is known the commands promise only what they do on this machine.

Needs a row for each command in the specification's table, and a sentence on the retry (**S3**), to be written once the user agrees to the whole.

## 4. What stays as it is

- The evaluator and the resolver: their call is not retried and a person decides. With the first version on a subscription this makes work for a person, so it is the first follow-up.
- Each order meets the limit by itself, with one refused call, and orders that wait for the same time go on at the same time.
- The numbers of the basic policy.

## 5. Sentences for `docs/vigivela-implementation-spec.md` (need the user's agreement)

- **S1**, "The retry by the service", after the sentence with `resumeMaxWaitHours`: "Where the executor says when it can be used again, as Claude Code does at the limit of a subscription, the retry is made one minute after that time instead; it counts toward `resumeAttempts` and not toward `resumeMaxWaitHours`."
- **S2**, the paragraph on `unavailable`: "It may carry the time from which the executor can be used again (`until`). A call that ended `unavailable` for its `quota` uses none of the agreement's attempts."

## 6. A trial at the real limit, which costs nothing then

What print mode returns at the limit was never seen, and it cannot be brought about on purpose. The next time the limit is reached, the owner can run `at-the-limit.sh` beside this file. It asks the program for one word, twice, once in each output format, and keeps the answers outside the repository. It tells: whether the status is 429, the exact text, whether the exact time is there, whether the program ends at once or waits, and whether paid extra usage took over.

**Paid extra usage.** The specification already says, under "What `doctor` says of Claude Code", that work past the plan's limits is paid for where the account has usage credits turned on, that Vigivela cannot tell when, and that they are turned off or limited at claude.ai. `doctor` tells the owner so. (The first text of this section called that open.) The trial shows whether the output of a run tells it, which would let Vigivela notice.

**First run, 2026-12-20, program 2.1.353, shortly before the weekly limit: both requests were answered.** The stream format carried the exact event in an ordinary run: `rate_limit_event`, `rate_limit_info` with `status` (`allowed_warning`), `resetsAt` (seconds since 1970), `rateLimitType` (`seven_day`), `utilization`, `isUsingOverage`, `overageStatus`, `overageEnabled`, and `unifiedWindows` with the use, the reset time and the status of `five_hour` and `seven_day` each. The `json` format carried none of it. What followed, now in section 3:

- The adapter should read the stream format and take the time from this event; the text of the message is the fallback. Of these fields the documentation names `status`, `resetsAt`, `utilization` and `overageEnabled`; the others were only seen.
- A time is known before the limit is met, from the last run that was answered.
- `isUsingOverage` can tell that paid extra usage took over, which Vigivela could not notice until now. It is not documented, so nothing here rests on it; telling the owner is a follow-up.

Not seen yet: the same at a limit that is reached.

## 7. Acceptance

1. `auto`, three attempts, the limit met four times in work, then an answer: the order succeeds, and one attempt is used.
2. The same without a policy: every retry of a person is accepted.
3. A failed call, and each other reason, uses an attempt as before.
4. `auto` with a time given: no call before it, one after it. A restart of the service during the wait changes nothing.
5. A time more than 24 hours ahead is waited for; one more than eight days ahead, in the past or unreadable is treated as none.
6. Six retries that each meet the limit again end with a person, who can retry.
7. The event gives the time where it came with `rejected`; without it the texts above do, across midnight, a change of week and a zone other than the machine's. An unknown text, an odd event or `credits_required` gives none, and the call is still read as today.
8. Status, list and next step name the time, in both modes.
9. The variable that makes the program wait by itself (`CLAUDE_CODE_RETRY_WATCHDOG`) does not reach it from the service's environment, or its effect is shown to be harmless.
10. Intake behaves as work does. The contract suite holds for every executor, and what Claude Code's adapter reads from a run (answer, use, models, failures) is the same from the stream as from the single answer before. Typecheck, build and the whole suite pass on Linux and on a Mac.

11. After `vigivela login` with another account of the same plan, orders that waited for the limit or for a login go on with no further command, in both modes; one that waits for a person's decision does not.
12. `login` asks for the agent also where a login is there, and replaces it. Broken off, failed, or signed in to nothing: the former login is in force, byte for byte.
13. With another plan, one yes changes the projects that chose the former payer and no other; a no leaves their orders waiting for `billing`.
14. `logout` clears Vigivela's login and leaves the owner's own; a running order is named first. Neither command prints, logs or records anything of a login.

## 8. Order of work

Three slices, each of use alone: section 2 (small; it ends the loss of orders), then section 3, then section 3a.

## 9. Decided by the user, 2026-12-20

The service waits by itself until the limit ends, also where that is days away, and asks nobody. A change of account is another way a limit ends: the orders go on at once (section 3a).
