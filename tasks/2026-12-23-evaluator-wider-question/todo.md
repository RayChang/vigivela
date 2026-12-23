# The evaluator looks beyond the criteria

The user's word, 2026-12-23: "好，開始把新問法加進檢查步驟". Branch `feature/evaluator-wider-question`, from `develop` at `030e821`. Why: measured in `tasks/2026-12-23-audit-thresholds/measure/results.md` (branch `docs/audit-threshold-design`, not on `develop` yet): asked only whether the criteria hold, Sonnet found 73 of 120 known-bad files with vague criteria; asked also whether anything is broken, 89, and rejected 6 of 120 clean files against 11.

## What is built

- The evaluator at `accept` is told, after the criteria, to look for what is broken in the files of the candidate beside them, and answers with `findings`: the file, the criterion it stands nearest to, and which lines go wrong and when. One text for Claude Code, Codex and the model API (`src/executor/brief.ts`).
- A finding in a file of the candidate fails the criterion it stands nearest to, whatever its verdict (`judgedReviews`). So everything that follows a failed criterion today follows: the worker reads the note, the round is counted, the caps hold, a person can record a false rejection. The evidence keeps the evaluator's own verdict and names the files (`args.beside`).

## Decisions

- **D1 A finding elsewhere only goes into the note.** The worker may not change a file outside the work, so it would send the work back without end.
- **D2 It makes no canary case.** A criterion that failed only for a finding is not known to fail, and a case holds the gate when it is missed.
- **D3 It is a new fault for the work loop** after the criterion's own failure or a finding in another file (`reviewStop`). Found by the drill: the loop stopped as "no progress" when a criterion failed and then a finding stood beside it. A second finding in the same files stops the loop as before, since two wordings of one fault cannot be told apart.
- **D4 No setting.** It costs no further call.
- **D5 The answer may leave `findings` out** (answers on record, and the rule that no schema is narrower than its parser). The text asks for it always.
- **D6 A finding is not lost over how it is written.** The verifier found both: a whole path (which Claude Code's tools show), or one with a line number, made a fault in the candidate "only noted"; and a finding filed under a criterion that was not judged refused the whole answer. Now the places the project stood at are taken off the path (`findingsInProject`), and a stray finding goes to the first criterion judged.
- **D7 The run that judges has 12 turns, not 6.** Found by the live check: with 6, two of the first eight ended with no answer.

## Not done

- Measured small, with Claude Code only: `live/results.md` (8 of 8 bad deliveries returned against 3 of 8 with 0.2.0; no clean one returned in either; about twice the tokens a judgment).
- At `accept` in `shadow` a finding is part of the recorded conclusion, as any failure is.
- Proposed for the specification, agreed and added on 2026-12-23, *The evaluator's judgment at `accept`*, after "A `fail` fails the criterion and sends the work back with the evaluator's note, which the worker's next request holds in the review.": "The evaluator also looks beyond the criteria: a finding names a file of the candidate, the criterion it stands nearest to and what goes wrong, and fails that criterion whatever its verdict; the evidence keeps the verdict and the files. A finding in another file is only noted. A criterion that failed only for a finding makes no canary case."

## Checklist

- [x] Built, with unit tests and one step in the drill of a failed judgment
- [x] Verifier (fresh context): FAIL on `9bd28ba` with the two faults of D6; PASS on the fix `d04f84b`. Left as remarks: a project directory that vanishes while its path is resolved loses that judgment (from reading, not reproduced); "src/a.ts (line 3)" and "src/a.ts#L4" are only noted
- [x] Whole suites at `d04f84b`: Linux 1499 pass, 25 skip, 0 fail, 302.6 s of 350.7 s; Mac 1474 pass, 50 skip, 0 fail, 146.39 s of 156.3 s; both exit 0
- [x] Live check on the Mac (`live/results.md`)
- [x] Whole suites again after D7, at `1128ac7`: Linux 1499 pass, 25 skip, 0 fail, 297.97 s; Mac 1474 pass, 50 skip, 0 fail, 145.38 s; both exit 0
- [x] Pushed to `develop` on the user's word ("測試通過就公開到 develop")
- [x] The sentences of the specification agreed by the user ("好", 2026-12-23), added in branch `feature/evaluator-command-output`
