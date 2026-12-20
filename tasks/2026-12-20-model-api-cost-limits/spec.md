# What a call of the model API may cost

Specification of items 3 and 4 of `tasks/open-items.md`, the two faults of the model API route that `docs/vigivela-implementation-plan.md` recommends right after the first version. Written on 2026-12-20. **Agreed on 2026-12-20** ("把兩個問題都修掉"): both sections 2 and 3, and the sentences S1 and S2 of section 5.

It concerns owners who pay by key. Claude Code on a subscription sends its own requests and is not touched.

## 1. What was found

Measured on 2026-12-20 on Linux with local stand-ins that count what arrives, with and without TLS, five runs of each case, all alike. No key, no model, no host but the loopback.

**One turn of the conversation, sent by the product's own class** (`ModelApiExecutor`), and the usage entries it leaves:

| What happens to the turn | Arrivals, Bun 1.3.11 | Arrivals, Bun 1.4.5 | Usage entries for it | What an intake does |
|---|---|---|---|---|
| The connection drops before any answer, first request of a call | 3 | 3 | 0 | `waiting_for_retry` |
| The same, a later request of the call | 4 | 3 | 0 | `waiting_for_retry` |
| The connection drops within the answer, first request | 1 | 1 | 0 | `waiting_for_retry` |
| The same, a later request | 3 | 1 | 1 on 1.3.11, 0 on 1.4.5 | `waiting_for_retry` |
| Status 529 | 3 | 3 | 0 | `waiting_for_retry` |

Two causes, independent of each other:

1. **The provider's client repeats by itself.** The product makes it with its default of two retries (`makeClient`, `src/executor/model-api.ts`). It repeats after a connection that dropped before any answer, as after a refusal, and tells nobody.
2. **Bun's `fetch` repeats by itself** where the connection was used before. Bun 1.3.11 does and 1.4.5 does not, on Linux. On the Mac only 1.4.5 was tried, with the provider's client alone; it gave the same counts as 1.4.5 on Linux. Where the drop comes within the answer it also joins the second answer to the part of the first. `package.json` allows 1.3.11, and a built executable carries the Bun it was built with.

And a third, which hides them: **a request that got no answer leaves no entry.** `converse` records a request as unmeasured only where the error is not one of the client's own class; a dropped connection is (`APIConnectionError`). The maintained specification says "A request whose answer could not be read is recorded as unmeasured", so an order's total reads as known when it is not.

**The order's token limit** is given to the worker's calls and the resolver's only. The intake, the evaluator's review of the draft and its judgment get none (`tokensLeft: null`): they end at 50, 12 and 12 requests, whatever the owner's limit. The maintained specification says "A call stops when its requests have used what was left of the order's token budget", with no exception. It matters only where the owner set a limit (`--max-tokens`); without one nothing limits any call by tokens, as now. The arbiter makes one request and is not asked when nothing is left: nothing to change.

## 2. A request is sent once, and a repeat is the service's

The client is made with no retries of its own, and every request has a connection of its own (`keepalive: false` for Bun's `fetch`, through the client's `fetchOptions`). Together they gave one arrival in every case on both versions of Bun; neither does alone on 1.3.11. The cost is one TLS handshake for a request that takes seconds.

`converse` then decides whether a turn is asked for again. **A turn is sent three times at most, whatever the reasons.**

| | **Refused or never sent** | **Sent, and no whole answer came** |
|---|---|---|
| When | No connection was made; or an answer with an error status that the provider's rule calls worth repeating: `x-should-retry` where it is given, otherwise 408, 409, 429 and 500 and above | The connection dropped before or within the answer; the answer could not be read; or an error arrived inside the stream after status 200 whose type is `overloaded_error`, `api_error` or `timeout_error` |
| Wait before the next try | What the provider names (`retry-after-ms`, or `retry-after` in seconds or as a date, as its own client reads them), otherwise half a second and then one. More than 60 seconds is not waited: the call ends, and the order waits in its place | None, as for an unreadable answer today |
| Record | None, as today | One entry of unknown size for each request |
| Counts against the call's highest number of requests (50; 12 for a role; 1 for the arbiter) | No, so a call can send more than its highest number by two refused requests for each turn | Yes, as an unreadable answer does today |

- **Never repeated:** a 429 with the code `enforced_spend_limit_reached`. The provider says it fails until the month ends or the cap is raised. An error inside a stream of any other type is not repeated either, and leaves an entry of unknown size, because its request was accepted.
- **How the two kinds are told apart.** The client throws `APIConnectionError` for both, and the code is on its innermost `cause`. `ConnectionRefused`, `ECONNREFUSED`, `ENOTFOUND` and `FailedToOpenSocket` mean that no connection was made. **Every other code, and no code, counts as sent.** A refused certificate and the client's own time limit fall there: an entry too many is the safe mistake, a request that nobody recorded is not.
- **Why ask again at all where it may be paid for twice.** A turn that cannot be finished ends the call, and a new call begins the conversation anew, which costs every turn made so far. `tasks/2026-12-15-openai-dropped-connection/` decided otherwise for the other provider's client ("not made again without a word"). What made that wrong was the silence, and here each repeat is on record.
- **When the last try fails,** the call ends as it does today (`failureOf`) and says what went wrong: "could not be reached" only where no connection was made, otherwise that no whole answer came and the request may have reached the service. This sentence also ends a call whose highest number leaves no further try, as the arbiter's. An intake or work then waits; after a failed role call the order goes the way it goes today, which is to a person or on without the evaluator's agreement.
- **A wait between two tries** ends at once when the order is decided, the service stops or the call's time is up. No request is under way then, so the call leaves no entry for it. (Where the service's own stop cut the call, the engine records one entry of unknown size at the next start, as for every call of every executor: it does not know what was under way.)
- **The try-out makes one request and no second,** as the maintained specification says. What refused it is told to the owner, who can try again.

More entries of unknown size do not stop an order: every rule and ceiling adds up the known tokens only. What changes is that totals read as unknown where they are.

The provider's documentation does not say whether a request that ends in a status of 500 or above is paid for. It is treated here as its own client treats it, as a refusal. That is an assumption, and this sentence is where it is written down.

## 3. The order's token limit holds for every call

- **Which limit.** For the judgment, the approval's. For the intake and the review of the draft, which come before an approval, the limit that the proposal will carry: that of the draft on record where it has a budget, as in an objection round, and otherwise the one the owner chose the executor with (the rule `toResponse` in `src/executor/brief.ts` has already). What the whole order has used is taken off.
- **One function** in `src/engine/claims.ts` works it out for the intake, the review of the draft and the judgment, so that another unit can take the place of raw tokens there. The adapter says which limits it was chosen with; until now only it knew them. Only an adapter that says so is held to a limit before an approval, and of the two a project can choose only the model API does.
- **How it reaches the call.** Beside the request, with the tools the service gives, never in the request. The digest of a role's request is evidence of what the evaluator was asked, and a canary run must ask what an order asks, so neither may change with what is left. For the same reason no evaluator is told what is left: a judgment must not depend on what it costs (principle 1 of `tasks/2026-12-18-mechanism-improvements/plan.md`).
- **The check** is the one that exists: before each request, so a call can pass the limit by one request. Requests of unknown size cannot be counted.
- **The intake.** The engine looks before it asks: with nothing left, the intake is not asked. It looks again where the intake's call failed, so that a call the limit ended is told as that and not as an error of the executor. Either way the order is blocked as `limit_reached` at step `intake`, with no entry in the order's list of blocks, as the other blocks of an intake have none. (`limitsBlock` is for an agreement's limits at work and is not used here.) Where the limit is the executor's, the commands are `retry`, `fail` and `cancel`, and the sentence says that choosing the executor again with a higher `--max-tokens` and then a retry goes on. Where it is a draft's, which a new choice does not change, they are `fail` and `cancel`, as for a used-up agreement today, and the sentence says to cancel and submit the request again. That is also so after a first draft that could not be used: it is on record with its limit.
- **The review of the draft.** With nothing left the evaluator is not asked, and the gate goes on without an agreement, as it does today where the evaluator cannot be asked. The person reads: "The token limit of <n> is used up (<m> tokens recorded), so the evaluator was not asked to review the draft." A call that the limit ends goes the same way with the sentence of today, "The evaluator gave no usable answer", and the reason.
- **The judgment.** With nothing left it is not asked, as today. A call that the limit ends is no usable answer, and a person decides.
- **Canary runs** belong to no order and have no limit but their 12 requests, as now.

## 4. What stays as it is

- Claude Code gets no limit from this: only the model API acts on what is left.
- The client for OpenAI (`src/executor/openai-responses.ts`) is not reachable from the product. It repeats a refusal a bounded number of times and reports a lost answer, but Bun 1.3.11 would repeat under it. It gets `keepalive: false` too, because the fault is the same and the change is one line.
- `vigivela` still gives no token limit by default.
- No record changes its shape.

## 5. Sentences of the maintained documents

For `docs/vigivela-implementation-spec.md`, with the user's agreement, in the paragraph that begins "Usage is one entry per request to the model":

- **S1, after "So is a request that was under way when the call was ended.":** "The service sends each request once, over a connection of its own, and a turn at most three times. Where a request was sent and no whole answer came, it may have been paid for: it is recorded as unmeasured before the turn is asked for again. Where no connection was made, or the provider refused the request for the moment, it is asked for again after the wait the provider names, up to 60 seconds."
- **S2, in place of "A call stops when its requests have used what was left of the order's token budget, at 50 requests, and at its time limit, which ends the request under way.":** "Every call of an order stops when its requests have used what was left of the order's token budget; before an approval that is the limit the proposal will carry, less what the order has used. A call also stops at 50 requests (12 for a role, one for the arbiter), and at its time limit, which ends the request under way."

`kb/wiki/decisions/model-api-executor.md` ("Limits and usage") says the same in its own words and is brought up to date with the code, as is the tripwire in `kb/wiki/lessons/judging-roles.md` that lists the calls no budget stops.

S2 goes with section 3. If the user decides against that section, S2 says instead which calls the limit stops: the work and the resolver.

## 6. The question for the user

**Should the order's token limit be made to hold for the intake and the evaluator now?** On 2026-12-19 the user said to leave the token limits alone for now, because tokens of different models do not cost the same. On 2026-12-20 they agreed to an order of work that has this fault in it, named as one that can cost money. Whether the second answers the first is theirs to say.

- *For:* it concerns only the model API, where one model does all the work of a project today, and only owners who set a limit themselves. The maintained specification says already that it holds. Without it an intake can make 50 requests with the limit long passed.
- *Against:* the limit counts raw tokens, also those read from the provider's cache, which cost a fraction. An order can stop earlier than its price would justify, and now in more places.

Recommended: yes, in the one function of section 3, so that a limit weighted by price can take its place when each role has its own model. If no, section 2 alone is built.

## 7. Acceptance

Each is shown by a test against a stand-in on the loopback, red before the change on the suite's Bun (1.3.11). What Bun's own repeat causes is green on 1.4.5 before and after. The tests of section 2 stand in a file of their own, run by the suite with its Bun and once by hand with the other version (1.3.11 and 1.4.5). The wait between tries is given to the class from outside, so that a test sees how long it would be and does not sleep.

1. For each row of the table in section 1: one arrival for each request the service says it made, and as many entries of unknown size as requests that were sent and got no whole answer.
2. A drop that comes once, before and within the answer: the call goes on to its answer with one entry of unknown size, and the earlier turns are not asked for again. Three in a row: three entries, the order waits for a retry, and the sentence says that no whole answer came and the request may have reached the service.
3. Nobody listens at the address: three tries, no entry, "could not be reached". An address whose certificate is refused: entries, and not that sentence.
4. 408, 409, 429, 503 and 529 that come once: the call goes on, no entry. `x-should-retry: false` is not repeated and `true` is. The three forms of the wait are read; 60 seconds is waited and 61 is not, and the order then waits. The spent cap is asked once.
5. An error inside the stream: `overloaded_error`, `api_error` and `timeout_error` once, the call goes on with one entry of unknown size; `rate_limit_error`, one request, one entry, and the order waits for its executor.
6. Drop, drop, 529: three arrivals and no fourth. A refusal does not count against the highest number of requests and a lost request does. The arbiter that is refused is asked again, and after a drop it is not and says why.
7. Cancelling the order, stopping the service and the call's time limit each end a wait between two tries at once, with no request after it and no entry for it but the engine's one for a call its stop cut short.
8. The try-out makes one request, also where it is refused or dropped.
9. With a limit: an intake, a review of a draft and a judgment make no further request once it is used, also where earlier calls of the order used it, and none at all where nothing was left. What the order does then is asserted for each: the intake's block with its commands and sentence, the gate without an agreement and its sentence, the person at the judgment.
   - Without a draft the executor's limit holds, and after it is raised a `retry` goes on. In an objection round the draft's holds, also where the executor's was raised, and there is no `retry`. (A later revision has no intake: it is made from the work.) A draft without a budget takes the executor's.
   - A limit not reached, and no limit, change nothing.
10. The digest of a role's request is the same with and without a limit, no request but the resolver's and the work's has what is left in its text, and a canary run is as before with a limit set.
11. The client for OpenAI: one arrival for a request whose reused connection drops.
12. `bun run build`, `bun run typecheck`, `bun run test`: 0 fail, on Linux and on a Mac, `test/contract/` before each commit that touches a record.

Not shown by any of it: the real service. A live run costs the owner's money and needs their word; none is asked for.

## 8. Order of building

Two slices: section 2 (with the one line of section 4), then section 3 if the user agrees. Each is checked by someone who did not write it.
