# The design checked (chain of verification, 2026-12-27)

Asked for by the user before they decide on `design.md`. Claims that rest on other programs went to web verifiers that did not see the design; claims about this repository and its records cannot be found on the web, so two readers answered open questions from the code and the documents, also without the design, and the numbers were computed anew from the service's database. What a trial could settle was tried (`trials/`).

| # | Claim of the draft | Tier | Settled by | Outcome |
|---|---|---|---|---|
| 1 | Nine of 14 attempts did not end in an accepted result; three on something a check shows | deep | database, anew | Confirmed. One of the three was before that project had any check registered; another came from missing packages, which the worker cannot cure |
| 2 | 53 of 141 passes rest on reading only | deep | database, anew | **Corrected.** These were single verdicts of both looks, and one order too many. By point, in the last delivery of each of the eight orders: 22 of 59, and all 13 in one accepted order |
| 3 | Tokens 1.9 / 0.8 / 1.0 M; 16 % more for part B | deep | database, anew | **Corrected** to 2.1 / 1.0 / 1.0 M and 13 %: an older trial order had been counted in |
| 4 | Claude Code may give up on a long tool; not known | deep | documents [1], trial | **Settled.** About 28 hours by default, no idle limit for servers of this kind; `MCP_TOOL_TIMEOUT` acts on them (cut off at 5 s when set so) |
| 5 | The agent asks over its control protocol, "tried on 2026-12-23" | deep | documents [2][3][4], trial | Works with 2.1.358, also under `--safe-mode`, but **not documented** for other programs, and the documents say that `--safe-mode` loads no MCP servers. The design now has a way to go on without it |
| 6 | The Codex broker can carry the tool | deep | code; [5][6] | Confirmed in the code. Behind Codex's switch for experimental functions. No time limit of its own: one unofficial source |
| 7 | A copied `.git` pointer answers for the copy | deep | documents [7][8], trial on both systems | Confirmed. Corrected on the way: the pointer would be reported at every import, the agent may change it, and it opens the whole repository to the command, as at a review |
| 8 | A second wall beside the running agent on the Mac | deep | trial | Confirmed, with a stand-in for the agent. Not tried: a real agent behind the wall there |
| 9 | No new consent is needed, since the check runs on the same candidate anyway | shallow | documents of the project | Holds as a reading. The specification nowhere speaks of it, so it is the user's to agree to. The same for A1, narrower than their decision 8 of 2026-12-23 |
| 10 | The second look is told what the first found | shallow | documents of the project; [9] | **Changed.** The second look is on record as independent; nothing found speaks for telling it, and indirect reports speak against it |
| 11 | A second look finds what the first missed | deep | [10], the eight orders, trial | Confirmed on work of real size: 1 of 7 second looks after a clean first one found a fault; in a delivery with two known faults both looks together named both in 7 of 9 pairs, one look in 1 of 3. Nothing gained on small planted faults |
| 12 | Asking for every fault finds more | deep | no study found; trial | **Refuted here** and taken out of the design: 24 of 30 against 25 and 24; 0 of 3 against 1 of 3 |
| 13 | At least two faults told later were in the first delivery | deep | the kept delivery read, and judged nine times | Confirmed: both are in it, and every judgment named at least one |

Counted: 13 claims; 5 confirmed (1, 6, 7, 8, 13), 3 corrected (2, 3, 10), 1 refuted (12), 4 that hold with a limit named in the design (4, 5, 9, 11).

Not checked: the effect of part A on real orders, which only orders can show; a real Claude Code asking for a check behind the wall on a Mac; part C, which rests on a rule and not on a claim.

Found beside it, from reading and not tried:

- A check without hidden paths, run at a review, is shown the order's worktree with the files that another check hides, and its output goes to the worker (`commandChecksOn` calls `view` without the hidden paths). The specification says that only the check's own command reads them. 
- `resolveCriteria` (`src/engine/registered.ts`) drops a proposed criterion under the ID of a standing check without a note, also where it says something else than that check; the specification promises a note. Named by the evaluator in the trials.

Both are in the follow-ups of `todo.md`.

## Sources

1. https://code.claude.com/docs/en/mcp
2. https://code.claude.com/docs/en/agent-sdk/custom-tools
3. https://github.com/anthropics/claude-code/issues/66376 (quotes the reference of `--safe-mode`; `claude --help` of 2.1.358 says the same)
4. https://github.com/anthropics/claude-code/issues/24594
5. https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md
6. https://github.com/openclaw/openclaw/pull/209204
7. https://git-scm.com/docs/git-worktree
8. https://git-scm.com/docs/git-status
9. https://arxiv.org/html/2604.01029v1 (anchoring by a weak draft; read as a search result only)
10. https://github.com/EJRyan89/coding-agent-skills/issues/4845
11. https://arxiv.org/pdf/2612.31867 (read as a search result only)
