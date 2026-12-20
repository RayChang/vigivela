# What a call of the model API may cost

Items 3 and 4 of `tasks/open-items.md`. The user agreed on 2026-12-20 to begin this specification ("好", in answer to whether to push the notice of a waiting order and then write it). The specification is [spec.md](spec.md).

Branch `bugfix/model-api-cost-limits`, from `develop` `ac52d8c`.

## Checklist

- [x] A trial against local stand-ins: what arrives, and what is recorded
- [x] The specification
- [x] A fresh reader checks it against the design and the code; every finding answered (two readings, see the notes)
- [x] The user's answer to its question, and their agreement to S1 and S2 (2026-12-20, "把兩個問題都修掉": both faults, with the two sentences)
- [x] The sentences in `docs/vigivela-implementation-spec.md`
- [x] Slice 1: a request is sent once, and a repeat is the service's (`131e2ed`; verifier: PASS)
- [x] Slice 2: the order's token limit holds for every call
- [x] The two pages of the knowledge base named in section 5 of the specification, and a lesson
- [x] A verifier in a fresh context for each slice (both PASS)
- [x] The whole suite on Linux and on a Mac
- [ ] Ask before merging

## Working notes

- **Two statements of the same day were wrong and are corrected here.** The open items said that a turn can arrive up to four times "on Linux", with one usage entry. It depends on the version of Bun and not on the system, and where no answer had begun there is no entry at all. The first trial used the provider's client alone; the product's class and the second version of Bun were measured afterwards.
- **The user's decision of 2026-12-19** to leave the token limits alone touches section 3. It was put to them as a question, with the recommendation to do it, and they said to fix both.

- **The fresh reader's first answer was FAIL** (2026-12-20). They repeated the measurements on both versions of Bun and got the same counts. Two findings were high, both in section 3: the first text did not say how the limit reaches a call, and the obvious way would have changed the recorded digest of every role's request; and "raise the limit and retry" is true only for an intake that has no draft yet. Six were medium: an error inside the stream was in neither kind; the code is on the innermost `cause`; roles do not wait; the waits need to come from outside in a test; "at 50 requests" is wrong for roles; a wait that is cut off has no request to record. All are in the text now.
- **One thing they could not know:** they took the spent monthly cap for something that cannot be told from a busy service. The provider documents a code for it, and the client hands it over (`errorCode`), so it is not repeated.

- **The second reading was FAIL too, narrowly:** no high finding, three medium ones, all in section 3 (what the order does when the review of a draft has nothing left; which block an intake gets; a draft without a budget), and five low ones. All are in the text. **That last text was not read a third time**; the verifier of slice 2 gets it as the thing to check against.
- **The two changes of section 2 together** were measured with the provider's client, and not yet inside the product's class. Acceptance lines 1 to 3 are that measurement.

- **Found while building, and put into the specification:** a later revision has no intake, so the draft's limit matters in an objection round only; where the service's own stop cuts a call, the engine records its one entry of unknown size as for every executor, also when the call was only waiting; the check before an approval is for an adapter that names the limits it was chosen with, so that Claude Code is not touched (section 4 said so, section 3 did not say how).
- **Seen red first.** With a limit of 3500 tokens an intake in an objection round used 52,000 before it ended at its 50 requests.

- **Verifier of slice 2: PASS** with two medium findings, both about what the owner reads, and three low ones. Fixed: the next step of a blocked order named `retry` also where only `fail` and `cancel` are offered (so too for a used-up agreement, from before this task), and the two sentences of the block now say what can be done and name no incomplete command. Kept: two checks for the review of a draft, of which no test sees either alone, because the second covers the first after a restart.

## Follow-ups

- **A draft's limit cannot be raised by its owner.** An order whose draft is on record and whose limit is used up can only be closed and submitted again, and what it used is lost. The same holds for an approved agreement where no rule extends its budget. Whether a person should be able to raise the limit of an order is a decision of the product, not of this fix.

- The provider answers 400, not 429, when a spend limit the owner set at the provider is reached (its page on errors). `failureOf` tells that as "rejected the request" and blocks the order, where the spent cap has it wait. Read in the documentation, not seen. It costs nothing, so it is not in this task.

## Results

From `develop` `ac52d8c`. The code is complete at `a07a63a`; the suites ran on `75fbb2f`, which adds a record only.

**What changed for whoever pays by key.** A request is sent once, and only the service asks again: a turn is sent three times at most, and each request that may have been paid for is on record. The token limit of an order now stops the intake, the evaluator's review of the draft and its judgment too, as it did the work. An order whose limit is used up says what its owner can do. On a subscription nothing changes but that last sentence, which every blocked order shows.

| Check | Result |
|---|---|
| `bun run typecheck`, `bun run build` | pass |
| The whole suite, Linux, Bun 1.3.11 (`bun run test`) | 1289 pass, 25 skip, 0 fail; the checkpointer conformance as the reference |
| The whole suite, Mac, Bun 1.4.5 (`bun run test`, 62 changed files compared by checksum first) | 1264 pass, 50 skip, 0 fail; the same |
| `test/unit/model-api-requests.test.ts` with Bun 1.3.11 and 1.4.5 | 14 pass each |
| Verifier of slice 1, seven breakages | PASS, each seen by a test |
| Verifier of slice 2, fourteen breakages | PASS, twelve seen by a test; the other two are one check made twice |

**Not checked.** The real model service: no request was sent to it, so how it answers, and what it bills for a request whose answer is lost, is taken from its documentation. The two sentences of `a07a63a` were written after the verifier had read the rest: they have tests that were red first, and every place that blocks an order was read for them, but no fresh reader saw them. The skipped tests were not gone through one by one; their number on each system is that of the last whole run.
