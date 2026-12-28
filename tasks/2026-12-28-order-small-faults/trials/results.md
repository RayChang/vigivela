# Trials for the design of 0.6.1, 2026-12-28

On this server (Linux, Bun 1.4.5), against `8597fe5`. Throwaway projects and state directories; the user's own service was only read (`vigivela doctor`, and counts from its database).

| Trial | Result |
|---|---|
| Hidden check `holdout` (hides `test/holdout`), and a check `suite` that prints every file under `test/` and fails; scripted worker, two attempts | The worker's second request holds the hidden text. Its return reason: `S (suite: exit 1. Its output ends: test/holdout/expect.txt wants: …)` |
| `init` in a repository with `main`, on `develop`, one commit ahead: `--deliver branch` | main line `main` |
| the same with `--main-line develop`, then `--deliver branch` again without it | `develop`, then **back to `main`** |
| Copy, compare and remove 54,000 files of 28 KB (1.5 GB) as today, twice | 15.3 / 5.4 / 1.1 s and 13.8 / 5.7 / 1.0 s, the service held all the while |
| The same walks with a pause after every 25 ms of work, and another process that asked on a socket all the while | Copy 14.1 s, comparison 5.6 s; 784 answers, the slowest 39 ms, 5.2 ms on average |
| The copy as Codex needs it (each file through a checked descriptor), as today and with the pauses (added after the review) | 16.2 s and 16.3 s; with the pauses never more than 30 ms without a turn for others |
| Removal with the asynchronous `rm` | 1.0 s; 99 of about 101 ticks of a 10 ms timer came through |
| `vigivela doctor` on both machines of the user | "ok: No program is named that tells you of a waiting order" on both |

Counts from the database of the service (numbers only; the project is private): 7 documents of 91,734 bytes in each call of its last orders, 4 of them skills with 68,360 bytes. The agreements of its accepted orders held 73 points: 28 `text_contains`, 2 `text_absent`, 5 `file_exists`, 8 commands, 30 for the evaluator or a person. One of 17 work attempts of the machine ended in a question.

## Item 7: is a skill opened when it is needed (`skills.ts`, records in `skills/`)

One small order, three times with the program as it was before the item (`34be75f`) and three times with it, Sonnet on a subscription, Claude Code 2.1.358. Its right result hangs on two rules that stand only in skills: how a refund is computed (the work the order names) and the first line of a test file (work it names in passing). Four other skills, 35 KB, do not matter to it. Written into the script before the first run: the item is left out if either rule is missed once with the new way and never with the old one.

| | Rules kept | Skills opened | Tokens |
|---|---|---|---|
| Whole text, as before | both, 3 of 3 | not needed | 334,443 / 502,573 / 385,058 (mean 407,358) |
| Named, to be opened | both, 3 of 3 | in each of the 21 calls the two that matter, and never one of the other four | 219,659 / 219,168 / 207,141 (mean 215,323) |

One order of the old way was drafted twice (9 calls in place of 7), which is part of its 502,573. Call for call: drafting 68,000 → 30,000, the work 99,000 → 50,000, the evaluators about as before.

All six were right at the first attempt. **The item goes in.** What this does not show: three runs show a gross loss, not a small one; the other two agents were not tried; and the share saved is that of a small order in a small project.

A first pair is void and not counted: the runs lay below a `.claude` directory, where Claude Code writes nothing without an approval, so both orders stopped with a question.

## Item 3 as built: a whole order in a large project (`large-order.ts`)

The built program, this server, 54,000 files of 28 KB (1.5 GB, ignored by git, as installed packages are), an order with a branch of its own, a scripted executor, and a client that asked for the list of orders all the time.

- 3,007 answers from placing the order to its result; **the slowest took 120 ms**, none over 200 ms. As it was before, one stretch held the service for about 15 s.
- The order took 18 s from its approval to its result, nearly all of it copying (once for the order's own files, once for the worker) and comparing.
- A second order was cancelled 1.5 s after its work began, while its copy was being made: no agent was called for it, and no copy was left 0.2 s later.

The functions alone, on 20,000 files and one of 300 MB: copy 5.9 s (longest without a turn for others 28 ms), copy through checked descriptors 6.5 s (34 ms), comparison 2.9 s (27 ms), removal 0.4 s.

