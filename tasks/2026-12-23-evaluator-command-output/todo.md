# The evaluator sees enough of a command's output

The user's word, 2026-12-23: "好" to improving that the evaluator sees only the last part of an output. Branch `feature/evaluator-command-output`, from `develop` at `bc352f6`. Why: in the live check (`tasks/2026-12-23-evaluator-wider-question/live/results.md`) 4 of 8 sound deliveries went to a person, since the evaluator was shown the last 2000 characters of what it had printed, was never told so, and may pass only what a run shows.

## What is built

- The evaluator is shown the last 16,000 characters of each command (`EVALUATOR_OUTPUT_CHARS`), and told when there was more.
- It is told the limit where it names or runs commands, and to print the lines that matter from each file that bears on the criterion. One text for Claude Code, Codex and the model API (`OUTPUT_SHOWN`).
- The record of a run keeps the last 2000 characters, as of every command.
- With it, the sentences of the specification for the wider question.

## Decisions

- **D1 A limit stays.** Up to 20 commands go into one request, so 16,000 characters each is at most about 80,000 tokens; the text asks for less.
- **D2 The rule that a pass must rest on a run stays.** It is what keeps a pass from being a mere claim.

## Checklist

- [x] Built, with unit tests and the drill of the run tool extended
- [x] Verifier (fresh context): FAIL on `b8a182e`: output that is not UTF-8 could be cut without the evaluator being told. Fixed with a test: `runCommand` says itself whether it dropped anything
- [x] Live: the 16 cases of the wider question again, on the user's word ("好，0.2.1 就照這四項做，用 Mac 的訂閱實測"): below
- [ ] Whole suites on Linux and the Mac
- [ ] Push, on the user's word

## Live, 2026-12-23

The same 16 orders on the Mac, Claude Code, `claude-sonnet-5-5`, build `56046b7`, six at a time; answers in `live/out16k.jsonl`.

| | Returned | Allowed | To a person |
|---|---|---|---|
| Bad (8) | 8 | 0 | 0 |
| Clean (8) | 1 | 4 | 3 |

Before this change: bad 8 returned; clean 0 returned, 4 allowed, 4 to a person. **No clear gain on sound work**: as many are allowed. About 71,000 tokens an order (before: about 83,000).

- The three that went to a person give another reason than a cut output: what the evaluator printed did not cover the criterion (another file, or matching lines only), or nothing it ran showed the behaviour.
- The clean one returned (6347) rests on a real mismatch: `takeBaseline` leaves out of `uncheckedDeliverables` what a command check applies to, while the specification and `src/core/contracts.ts` say "no tool criterion reads". The comment in `checks.ts` says the code is meant so. Which one is right is not decided here.
- One run of each case, small and similar defects: a difference of one or two cases says nothing.
