# The worker runs the project's checks, all faults in one round, and honest words

Status: **agreed by the user on 2026-12-28,** after the check in `cove.md` and the trials in `trials/results.md`. Branch `feature/worker-runs-commands`, from `develop` at `5684760` (0.5.3).

## Why

Eight orders of one real project, 2026-12-25 to 27, read from the service's database. The project is private: only numbers are given here.

| What was seen | Number |
|---|---|
| Work attempts that did not end in an accepted result | 9 of 14 |
| of these, on something a check of the project shows (one of them before that project had registered any) | 3 |
| of these, on a question whose cause was missing packages | 1 |
| of these, on a refused request for two more files (put right in 0.5.3) | 1 |
| of these, on a fault found by the evaluator | 4 |
| Judgments that found a fault, and how many faults each named | 4, one each |
| Faults reported in a later round that were in the first delivery already | at least 2 |
| Points judged by the evaluator in the last delivery of each order, and how many of them both looks settled from printed files alone (`cat`, `awk`, `grep` and the like) | 59, 22 of them; in one accepted order all 13 |
| One run of all four checks of that project | about 80 s |
| Tokens: a work attempt, a first look, a second look (averages, mostly cache reads) | 2.1 M, 1.0 M, 1.0 M |

An order has three attempts, so a round that tells one fault of three uses it up.

This is the case the plan of 2026-12-23 named: "the agent could not try its own work -> commands for the agent".

## Part A. The worker runs the project's checks

**A1. Which commands: the checks the owner accepted, by name, and no others.** The tool is `run_check {name}`. The command comes from the accepted check set, as at the review. This needs no new consent: the same command runs on the same candidate behind the same wall a few minutes later anyway, and code the worker writes in a test file is run by it there today. **This is narrower than what the user decided on 2026-12-23** (decision 8 of `tasks/2026-12-23-direction/todo.md`: "The agent may run commands", any command, with the network closed but for the places packages come from). Why the smaller step first: the three failures above were all in what the checks show, a whole run takes 80 s, and any command and the installing of packages open questions of their own. To be opened again when real orders show that the worker needs more.

- What it does not cure: **missing packages.** The worker finds out in its first attempt and not after it, which saves one attempt of two, but it can install nothing and still has to ask.

- A check with `hidden` paths is not offered: its output could tell what it hides.
- A check whose accepted definition changed meanwhile is not run (`stillAccepted`), as at a review.

**A2. How the request travels.** The agent asks on its own standard input and output, and the service, outside, runs the command behind a second wall. No wall gets an opening.

| Agent | Way |
|---|---|
| Claude Code | A tool served over its control protocol (`--input-format stream-json`, an `sdk` server in `--mcp-config`). Tried on Linux on 2026-12-23 with 2.1.357 and on 2026-12-27 with 2.1.358 |
| Codex CLI | One more function of the broker it has (`src/executor/agent-tools.ts`), which its evaluator already uses for commands |
| Model API | One more tool in its loop, as its evaluator has |

**Claude Code's way is not documented for other programs;** the documents describe it as a part of the Agent SDK only, and say of `--safe-mode`, which Vigivela always sets, that MCP servers do not load. Tried: this kind of server does load under it. An update of Claude Code can change both, and it updates itself. So:

- The first line of the program's stream names its tools. Where `run_check` is not among them, the work goes on as today, without it; the attempt is marked, and the report and `vigivela doctor` say so.
- The way around, should it go away: the Agent SDK, which is documented and can be told how to start the program. It would be a new dependency, so it is not taken now.
- Codex's tools of this kind stand behind its switch for experimental functions, which Vigivela already sets.

The three share one function in the engine, taken out of `judgeToolsOn`, so that limits, records and stopping are the same code.

**A3. Where it runs.** On the work copy as it is at that moment, read-only, no network, no login: the view of a check at a review. The agent waits for the answer.

**A4. Version control must be in reach of the command.** Found on 2026-12-27 by running that project's four checks in a copy as the worker has it: three passed and one failed only because its test asks `git ls-files` and a work copy has no `.git`. At the review the same check passes, since the order's worktree has its metadata in reach. Without this the worker would chase a fault that is not there.

- For an order with a worktree of its own, the copy gets the worktree's `.git` file (one line that names the metadata directory), and the wall of the *command* shows that directory read-only, as `runCommandChecks` does. The wall of the *agent* does not show it.
- Tried behind the real walls on Linux and on the Mac (`trials/two-walls.ts`): `git ls-files` and `status` answer for the copy, the metadata cannot be written, the agent's wall does not show it, and the order's own worktree and its back pointer stay as they were.
- On a Mac `git` is found only where the owner lists its directory for the wall, as at a review.
- `.git` is never brought back from a copy (`NOT_COPIED`), but it would be reported as left out at every import: the service's own pointer is not reported. The agent may write in its copy, so the pointer is written anew before each run.
- The metadata is that of the whole repository, with every branch. A check at a review has the same in reach today; new is that more of the output reaches the model (16,000 characters, not 2,000). (Added 2026-12-28, tried by the verifier: a check runs what the agent wrote, its tests included, so the agent can have it print any part of the history, a secret in a deleted file too.)
- Where any accepted check hides a path, the metadata is **not** shown, because `git show` would print a hidden file that is committed. The worker is then told that a check that asks git may fail here only.

**A5. Limits.** 20 runs a call, as the evaluator has; each check's own time limit, and Claude Code's limit for a tool (`MCP_TOOL_TIMEOUT`, about 28 hours when unset) set above the longest of them; the last 16,000 characters of the output. The time counts in the call's 30 minutes: the longest work attempt took 18. A cancelled order stops the run.

**A6. What the worker is told.** Which checks there are and what each shows; to run them before it answers and put right what they find; to say in its report which it ran and which still fail, and why. Its word counts for nothing: the review runs every check again.

**A7. Record.** Each run is a row of `check_runs` on the attempt, marked as asked for by the worker (a new column, additive). `vigivela report <order> --calls` shows it among what the agent did.

## Part B. All faults in one round

**B1. The question stays as it is.** The draft wanted to tell the evaluator to name every fault. Tried on 2026-12-27 (`trials/results.md`): it found no more, neither of 30 planted faults (24 against 25 and 24) nor in a real delivery with two known ones (both named in 0 of 3 judgments, against 1 of 3 with today's question). Dropped.

**B2. The second look is made also where the first found a fault.** Today it is made only where the first found none (0.3.0: "It runs when everything else passed"), so this changes a point the user agreed to in principle; no reason for it is on record. It is **not** told what the first found: that independence is on record too, and nothing was found that speaks for giving it up. Both lists go back in one review; where both fail the same criterion, both notes are kept, and a fault that both name is told once per look, since the service cannot know that two texts mean the same. In the trial's real delivery a first and a second look together named both faults in 7 of 9 pairs, a first look alone in 1 of 3. On small deliveries with planted faults the second look added nothing.

**B3. Both looks are made also where a check of the project failed.** Today nobody reads the content then. A check that could not be run at all (`unverified`) still goes the way it goes today. The evaluator is told which check failed: today its first sentence says that all passed.

- In the real delivery of the trial a check had failed in round 1, and each of nine judgments of it named at least one of the two faults that the real rounds told only in rounds 2 and 3.
- A point whose procedure runs the tests of the failed check cannot be settled then (`cannot_judge`: 7 of 8 in the trial). In such a round it asks nobody and goes back to nobody; the failed check stands for it, and the next round judges it.

**B4. Cost.** In the eight orders the further looks of B2 and B3 would have been about 7 M tokens more on 51 M, 13 %, of which 4 M after failed checks, which part A should make rare. One round less saves about 4 M and, what matters more, an attempt.

**B5. Unchanged:** what the second look fails twice and the first passes stays open for the owner; the rounds are capped as today; an evaluator needs its clean trial.

## Part C. The request says what was run and what was only read

Three groups in place of two:

| Heading (zh, en) | Holds |
|---|---|
| 實際跑過、確認沒問題的 / Confirmed by running it | tool checks, the project's checks, and judgments that rest on a run of the work |
| 只讀過程式、沒有實際跑過的 / Judged by reading only | judgments that rest on printed files; a test that was written and not run stands here |
| 還沒確認的 / Not confirmed | as today |

- **C1.** The evaluator says for each pass whether it ran the thing or read it. The service takes "ran" only where a cited run started something other than a program that prints files; otherwise it is "read". The service so makes the word more careful and never less. (Corrected 2026-12-28: "a wrong word can only make the text more careful" was too much. An evaluator that prints a file with an interpreter and says it ran the work is believed.)
- **C2.** A point stands in one group only. What a check does not cover follows the point itself; today the same point stands under both headings.
- **C3.** The report carries it as an optional field beside `by`; no value of a public record changes.

## Not in this version

A command of the worker's own choice; installing packages; a web server or a browser; opening the result as a user does. From the same review, each small and none begun: a question costs an attempt; packages that are missing before the work starts are found only by a failed attempt; the title of a request is cut; "needs you" for what only waits to be merged; the warning "more than 1 in 10" on two results; `submit` and `doctor` do not say that no notification is set up. They go to `tasks/open-items.md` when this version is agreed.

## Risks, and what would show them

| Risk | How it is settled |
|---|---|
| Claude Code gives up on a tool that takes minutes | Settled: a check of 6 minutes was waited for, and `MCP_TOOL_TIMEOUT` acts on it |
| An update of Claude Code takes the way of A2 away | The service sees it in the first line and goes on without the tool; a live check before each release |
| The second wall beside a running agent on the Mac | Settled with a stand-in for the agent; with a real one in slice 1. No profile of the wall is changed |
| Two looks at a faulty delivery name the same fault twice, in other words | The worker is told that both lists speak of the same files; to be read from the next orders |
| The gain of part B is smaller than the trial says: one real delivery, three judgments a kind | The next orders: faults named a round, and later faults that an earlier delivery held already |
| The worker runs the same failing check again and again | The cap of 20 and the call's 30 minutes; the runs are on record |
| "No progress" stops an order that did make some: another fault in the same file has the same name | As today (D3 of 2026-12-23). Longer lists should make it rarer; to be read from the next orders |

## Slices

0. **Trials, no product change.** Done on 2026-12-27: `trials/results.md`.
1. **Part A with Claude Code**, end to end, with a live check on Linux and on the Mac.
2. **Part A with Codex CLI and the model API.**
3. **Part B.**
4. **Part C.**
5. Fresh verifier, both suites once, one real order, then release on the user's word.

## Sentences of the specification that change (with the user's agreement)

- *The evaluator's judgment at `accept`*: "once every tool and command criterion of the review passes" no longer holds where both looks are made by the service itself.
- *Claude Code* and *Codex CLI*: the worker's tools gain `run_check`; standard input stays open for the call.
- *Hidden paths of a check*: such a check is not offered to the worker, and version control is out of reach of its runs.
- `kb/wiki/decisions/sandbox-runtime-wall.md`, "The agent still runs no commands": to be marked outdated.

## How we will know

From the next orders of the same project, by the same reading: attempts lost to something a check shows (3 of 14 now, 0 wanted; missing packages are not among them, see A1), faults named a round where there is one (1 now), and rounds until an order is accepted.
