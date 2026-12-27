# Trials before the design was settled (2026-12-27)

On the user's subscription, with their word. No product code was changed. Claude Code 2.1.358, `claude-opus-5-6`.

## 1. A check that takes minutes (`long-check.ts`, Linux)

| Try | Outcome |
|---|---|
| 20 s, with and without `--safe-mode` | the tool is there, the agent gets the output |
| 20 s, `MCP_TOOL_TIMEOUT=5000` | cut off after 5 s: the variable acts on this way of serving a tool |
| **360 s, `--safe-mode`, nothing set** | the agent waited 361.5 s and gave the word that only the check's output holds |

Not tried on the Mac: a real Claude Code behind the wall with the tool. It needs Vigivela's own login there and comes with the live check of slice 1.

## 2. A second wall beside a running agent (`two-walls.ts`, no model)

Linux and macOS 27.2.1: the check sees the agent's newest edit, cannot write, has no network, and `git ls-files` and `git status` answer for the copy. The agent's wall does not show the metadata, and the agent is alive after two checks. The order's worktree and its back pointer are as they were.

## 3. Does the evaluator name every fault? (`bundles.py`, `judge.ts`)

The product's own `ClaudeCodeExecutor.judge`. "Whole" adds to today's question that the worker gets one list a round, and to report every fault that can be shown. "Second" is today's question as the product's second look asks it (effort `high`).

**Planted faults.** Ten deliveries of two files, three small known faults in each, none of them named by a criterion; and their ten twins without planted faults. Every answer: `planted.jsonl` (first line: what was planted).

| Question | Judgments | Planted faults named, of 30 | Deliveries where all three were named | Twins with a finding, of 10 |
|---|---|---|---|---|
| today | 10 | 25 | 5 | 2 |
| today, again | 10 | 24 | 4 | not run |
| whole | 10 | 24 | 4 | 3 |
| second | 10 | 24 | 4 | not run |

The same five faults were missed every time (M52, M53, M71, M81, M202). Neither another wording nor a second look found one of them. All findings on the twins but one name the same place, `resolveCriteria` in `registered.ts`, which drops a criterion without telling the person; that code is still as it was, so they are not inventions.

**A real delivery.** The first delivery of one of the eight orders: 33 files, two faults known, which the real rounds named one after the other, in rounds 2 and 3. In round 1 a check had failed, so nobody read the content.

| Question | Judgments | Fault 1 named | Fault 2 named | Both |
|---|---|---|---|---|
| today | 3 | 3 | 1 | 1 |
| whole | 3 | 2 | 1 | 0 |
| second | 3 | 3 | 2 | 2 |

- Every one of the nine named at least one of the two, so a look in round 1 would have found something.
- A first look (today) and a second one together name both in 7 of the 9 pairs; a first look alone in 1 of 3.
- No finding was anything other than these two.
- Seven of the eight criteria the evaluator judges could not be settled (`cannot_judge`), because their procedure runs tests: the check of those tests had failed, and `bun` was not shown behind this trial's wall (left out by mistake; a real order has it). That holds for all nine alike. For part B3 it means that such points must ask nobody in that round.

**What it says.** The wording is not worth its place. A second look is, on a delivery of real size. The numbers are small: three judgments of each kind, one delivery, one model.

**Cost.** 69 judgments, about 4 points of the weekly limit's percent (0.85 to 0.89), with the other trials.
