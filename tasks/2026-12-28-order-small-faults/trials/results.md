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
