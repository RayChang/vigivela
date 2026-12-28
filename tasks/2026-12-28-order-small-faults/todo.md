# 0.6.1: eight faults that real orders showed

Asked for on 2026-12-28: write the design, then have a fresh agent check it with `/cove`. The design is `design.md`, the trials behind it `trials/results.md`, the check `review.md`.

- [x] Read the code for each of the eight; try what could be tried (`trials/results.md`)
- [x] Write the design
- [x] A fresh agent checked it (`review.md`), and it was corrected by what was found
- [x] `/cove` itself: only the user can start it (`disable-model-invocation`). They began without it
- [x] The user agrees to the design and to the sentences of the specification ("approve", 2026-12-28), with six small orders on the plan's quota for item 7. Pushing and releasing need their word again
- [x] 1 (`3b85279`) · 3 (`55cc466`, `a0504af`) · 2 (`acbc811`) · 8 (`eb7bd04`) · 5 (`6b0e223`) · 4 (`802fc7d`, `3ed8fbb`) · 6 (`34be75f`) · 7 (`53d2aa5` sources left out, `59702c2` skills by name, after the trial)
- [x] Two fresh verifiers, one for items 1 and 3 and one for the others. One fault: a reason kept from before a hiding check was accepted was handed on with its output (item 1; red test in `drill-holdout.test.ts`, fixed). One line of the kept text of a call was wrong about skills (fixed). Nothing else was found; what they did not check: macOS, and `numbersLeftOut` only read (it has unit tests)
- [x] By hand: a whole order on 54,000 files, with a client that asks all the while: the slowest of 3,007 answers took 120 ms (`trials/large-order.ts`)
- [x] The whole suite on both machines, green at `8fc8ee6`. Real orders: the three of the trial of item 7 with the new way, built from this branch before the last fixes
- [x] The release, on the user's word ("approve", 2026-12-28): develop, main, tag v0.6.1, both machines

## Acceptance

- The second request of the trial for item 1 holds nothing of the hidden file, and a verdict of a check is the same as before.
- During a whole order on 54,000 files no answer of the service takes over 1 s; an order cancelled during a copy starts no agent and leaves no copy.
- `bun run build`, `bun run typecheck` and `bun run test` pass on both machines, inside the time budget.

## Working notes

- Files up to 1 MB are copied in one step and larger ones with the asynchronous `copyFile`: the asynchronous one for every file took far longer for tens of thousands of small files, and one large file held the service. `OneAtATime` is exclusive for each directory: a copy and an import of the same one never overlap, two copies of it wait for each other too.
- A comparison also ends at a stop of the service. What was not brought in is done again after the restart from the kept copy.
- What the answer to placing says of the program that tells the owner is read at that moment and not kept with the answer (`withTeller`), so a repeated request is told how it is then.
- A skill's text is compared with what the service's own reader would give at that path in the order's files; the reader for brokered executors is the narrowest one, so it decides for all.
- The program for a Linux desktop (`notify-send`), which the design names for the README, is left out: there is none here to try it on, and it was to be tried before it is printed.
- Trials that let Claude Code write must not lie below a `.claude` directory: it writes nothing there without an approval, and the order stops with a question. Two runs of the trial of item 7 were void for that.
- The whole run on the Mac was over its ceiling (161 s of 156.3 s) without a file that had become slower: the version before took 168 s in the same hour. Bun gives each worker a run of neighbours by name, and the two longest files stood in one. `scripts/test-suite.ts` now hands Bun the measured times of `test/budget.json` (`--timings`), and no ceiling of the whole run was raised.
- A small gap left on purpose: an approach a resolver gave before a hiding check was accepted is handed on in its own words, and those could quote an output. It needs a check set accepted between the resolver's answer and the next attempt, which follows at once.
- Assumption: an order's files lie on a disk without copy-on-write clones on this server (ext4), so the copy cannot be made faster by cloning. To falsify: time `cp --reflink=always`.

## Results

Branch `bugfix/order-small-faults` from `8597fe5` (0.6.0), version 0.6.1, released 2026-12-28.

| Check | Result |
|---|---|
| `bun run typecheck` | clean |
| `bun run test`, Linux, at `8fc8ee6` | 1683 pass, 25 skip, 0 fail, 303.9 s of 350.7 s; time budget ok, exit 0 |
| `bun run test`, Mac, at `8fc8ee6` | 1658 pass, 50 skip, 0 fail, 123.9 s of 156.3 s; time budget ok, exit 0 |
| Skills by name, six small orders on a subscription | no rule missed either way, about half the tokens (`trials/results.md`) |
| An order on 54,000 files with a client that asks all the while | slowest of 3,007 answers 120 ms; an order cancelled while it was copied started no agent and left no copy |
| Notice on a Mac (`vigivela setup --notify me` with the program of the README) | delivered to the notification center and the lock screen, by the Mac's own log; the screen was off, so no banner was seen |
| Two fresh verifiers | one fault, fixed; see the checklist |

Runs before the green ones, and why they were red: a drill that compared the whole answer to `submit` (the new field `toldBy`); the Mac's whole run over its time (the order of the files, mended); another project's tests on the Linux machine at the same time; a test that started twenty programs at once (mended, it failed as often in 0.6.0).

Not tried: Codex and the model API with skills by name; a notice program for a Linux desktop; a real order with a hidden check on this version (drills only); a client and a service of different versions.
