# Telling the owner that an order waits for them

Plan item E1. The user agreed to begin the specification on 2026-12-20 ("Push", in answer to whether to push the plain status and then write it). The specification is [spec.md](spec.md).

Branch `feature/notify-waiting-owner`, from `develop` `888c775`. The user agreed on 2026-12-20 to the sentences S1 to S6, to all four recommendations of section 9 and to the code ("照這個順序開始，再依之前的三個建議和這次補上的「卡住的工單」把主動通知寫進 docs/ 的正式規格並開始寫程式").

## Checklist

- [x] The specification
- [x] A fresh reader checks it against the plan, the design and the code; every finding answered (below)
- [x] The user's answers to its four questions, and their agreement to the sentences S1 to S6
- [x] The sentences in `docs/vigivela-implementation-spec.md`
- [x] Slice 1: `vigivela wait` and the mark in the list
- [x] Slice 2: an error inside the service (section 13)
- [x] Slice 3: the owner's program
- [ ] A verifier in a fresh context for each slice
- [ ] The whole suite on Linux and on a Mac
- [ ] Ask before merging

## Working notes

- **Route.** The slices are one chain and share the engine and the command line, so the main session writes them and a `dispatch-verifier` checks each on a copy. No table: no worker edits files.
- **Two findings of the drills of slice 2**, both in the code and neither foreseen by the specification. (1) An error in the work that passed at the second try and then one in the review within the same run were counted as two in a row, and the reason said that the review had stopped twice. Counted for each step now. (2) An order decided before its pause was on record (after an error there, or by a decision in that moment) paused on the decided state and never went on, not even after a restart. `waitNode` now goes on when the order waits no more.
- **The verifier of slices 1 and 2** (fresh context, commit `b19d437`): PASS, three mutations each turned a test red. Its notes, and what was done: the block left a role's call open and the attempt's work copy on disk (both settled with the block now, two drills); the count of errors outlived a time without an executor (dropped there now); `ask` in `src/cli/wait.ts` takes every unforeseen error for a service that does not answer, so a fault of the program would read "the service has not answered" (left: it ends after 30 seconds with exit 5 and hides no order).
- **The verifier of slice 3** (fresh context, commit `7aa1b8a`): FAIL, for the two contract tests below. Its four mutations each turned a test red. Its other findings, and what was done:
  - A trial could run beside a notice: every run now waits for the one before it (`inTurn`).
  - A trial's process was not on record, so a service killed in a trial left it: a trial has a row in `notices` now. The table's key changed for it, which migration 22 allows only because it is not merged.
  - A notice could be recorded while the service stops and then not be run: none is begun then.
  - Two sentences of `docs/` said less than the code does (waits that are there when a program is named; what `doctor` says with none named). Corrected from section 6 and 7 of the agreed specification; the user is told.
  - Gaps of the drills closed: a trial asked for during a notice, a service killed in a trial, a wait decided before its turn without a condition, names refused at the socket. Both new guards were taken out in copies and the drill went red at the right line each time.
  - Left, with the reason: no drill takes the executor away from a `queued` order with a program named (the same function decides it as for `vigivela wait`, whose drills do that, and the sentence has a unit test); the comparison with and without a program has no role in it (the engine does not read `notices`).
- **The first whole suite on `7aa1b8a` failed two contract tests, on both machines and for one reason:** the records of the machine settings and of `setup --json` had the new field `notify`, which the lists of keys in `test/contract/` did not. Only the neighbouring tests had been run before the commit, not `test/contract/`. The lists now have the field, and a new test fixes the shape of its record.
- A closed order has the actor `person` ("Read the closure report"). Whoever takes a wait from the actor alone announces every finished order.
- A wait begins in more places than a run of the engine: `kick()` returns early with no executor, `config executor none` calls nothing, and accepting a policy withdraws a retry without a kick. Hence a look every 5 seconds and no list of triggers.

## The reading before the user saw it

A reader who did not write the specification found nine defects on 2026-12-20 (verdict: not ready). They did not open the PRD and the design; the writer then read R03, R07, the beginning of R10, section 1 and the tables of section 14, and found nothing there that the specification changes. The corrected text was read again by its writer only.

| Finding | Answer |
|---|---|
| The three moments to look miss at least four beginnings of a wait | A look every 5 seconds over the open orders (section 6); each beginning is in the acceptance |
| `since` has no source for a wait without a change of state | Left out, with the state version: the plan did not ask for either |
| `wait` ended with 0 when all orders had closed by themselves, so `&&` would announce it | Exit 3 (section 3) |
| A notice cut short was run twice, against the plan's "a restart does not repeat it" | The plan's rule is kept: recorded as `cut_short`, not repeated |
| The trial, the flag, `text` and the lines in `doctor` go beyond the plan unsaid | Named as such in section 10 and put to the user |
| No acceptance for "no role request carries a notice" | Point 10 |
| The program's 30 seconds equal the limit of the request that tries it | 15 seconds, as the key programs have |
| Changed public records were not named | Section 7 |
| Two rows of the command table had no sentence; eleven promises had no acceptance point | S3; section 11 rewritten |

## Results

(to be written)
