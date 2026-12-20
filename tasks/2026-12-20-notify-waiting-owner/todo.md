# Telling the owner that an order waits for them

Plan item E1. The user agreed to begin the specification on 2026-12-20 ("Push", in answer to whether to push the plain status and then write it). The specification is [spec.md](spec.md).

Branch `feature/notify-waiting-owner`, from `develop` `888c775`. Documents only until the user answers section 9 of the specification.

## Checklist

- [x] The specification
- [x] A fresh reader checks it against the plan, the design and the code; every finding answered (below)
- [ ] The user's answers to its three questions, and their agreement to the sentences S1 to S5
- [ ] The dispatch table
- [ ] Slice 1: `vigivela wait` and the mark in the list
- [ ] Slice 2: the owner's program
- [ ] The whole suite on Linux and on a Mac
- [ ] Ask before merging

## Working notes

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
