# The live check: the judging step with a real model

2026-12-23, on the Mac, with the subscription of the account signed in there, at the user's word ("好，用 Mac 的訂閱小規模試一次"). Claude Code 2.1.355, `claude-sonnet-5-5`.

**What was real:** the service, the wall (sandbox runtime), the login and its renewal, both runs of the judgment and the commands the evaluator named, and what the service concluded. **What was played from files:** the worker (draft and delivery) and the negotiation. `accept` was in `shadow`. The project is this repository at `f5333f3` without its tests, task records and knowledge base; each order asks for one source file, and the delivery is that file as it was (clean) or with one small defect of the 2026-12-12 experiment (bad). The criteria are the titles of the tests the defect once turned red.

| | bad: returned | bad: to a person | bad: passed | clean: returned | clean: to a person | clean: passed | tokens an order |
|---|---|---|---|---|---|---|---|
| 0.2.0 | 3 of 8 | 5 | 0 | 0 of 8 | 7 | 1 | 44,000 |
| the wider question | 8 of 8 | 0 | 0 | 0 of 8 | 4 | 4 | 83,000 |

- Every one of the eight returns names the planted defect and its lines (read one by one against the case). In three (9339, 7824, 9508) no criterion was failed by its own verdict: the finding alone returned the work.
- **Found by the check, and fixed:** the run that judges had 6 turns. With them, 2 of the first 8 judgments ended at the cap with no answer (`data/new-6-turns.jsonl`; that run was stopped there). It has 12 now, as every other role; none of the 16 ended at the cap. The table's second row is with 12.
- **Seen, not changed:** the evaluator often cannot pass sound work, in both versions, because the service shows it only the end of a command's output and a pass must rest on a run. Asked to print a file, it gets its last lines. The procedure used here ("print the parts that bear on this criterion") invites it. For the open items.

## Limits

- 16 orders of each kind of evaluator, each asked once: too few for a rate.
- The defects are of one kind (small, local, in the delivered file), and the wider question was written by someone who knew that kind.
- The two versions differ in the turns too (6 and 12), so not all of the difference need come from the question. No judgment of 0.2.0 ended at its cap.
- Only Claude Code was tried. Codex and the model API get the same text and are not measured; the model API's evaluator has 12 requests for commands and reading together.

## Run it again

`build.py` makes the cases (with `prompts/` of the 2026-12-12 experiment beside its `cases.json`), `claude.sh` stands in for the program and hands the judgment to the real one named in the file `real`, `run.ts` runs the orders, `score.py` puts the answers beside the truth.
