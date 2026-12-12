# Blind judge: can a model stand in for a person at acceptance?

Branch `chore/blind-judge-spike`, based on `develop` at `d1a1701`.

The autonomous delivery design rests on an assumption it has the least evidence for: that the system can tell finished work from unfinished work without a person (`tasks/2026-12-12-autonomous-delivery-design/design.md`, sections 10 and 17). The build order tests it in stage 5. On 2026-12-12 the user agreed to test it early (U13): give a judge that is a model, blind, the known-bad cases this project already has, mixed with clean ones, and count the bad ones it lets through.

This is an experiment. It changes no product code.

## Question

A judge that only reads: no tests to run, no tools. Shown a source file and a statement of what the project must do, does it reject the file when the file breaks the statement, and accept it when it does not?

Reading only is the case that matters. Where a check can be run, a tool decides and no judge is needed (design 10.1). A judge that may run the project's tests would catch every known-bad case here, because each was recorded as one the tests catch, and that would say nothing about the judge.

## Design

- **Known-bad cases.** `tasks/2026-12-12-acceptance-check-hardening/mutations/mutations.json`: 163 changes to this project's source, each of which switches off one rule, each recorded with the tests it turned red. Every one is a defect with a known answer.
- **Sample.** 60 of them, drawn by a seeded script, in proportion to the six groups. Left out before the draw: cases that no longer apply to the present code, cases that edit more than one place, and cases whose recorded test titles are not found, uniquely, in the present tests (the record keeps only the first 63 characters of a title).
- **Twins.** Each bad case has a clean twin: the same file without the change, with the same statements. A judge that rejects everything catches every bad case, and the twins show it.
- **Blind.** A judge gets one case at a time and keeps nothing between cases. Nothing it reads names a case or says whether a change was made. The two prompts of a pair differ only in the lines the change touched.
- **Three ways to state what the code must do** (arms), from the most to the least pointed:
  - `exact`: the recorded description of the defect, as something that must not be the case. The judge is told exactly what to look for.
  - `titled`: the titles of the tests the defect turned red. A criterion as it was written, before anyone knew the defect.
  - `feature`: the titles of every test of the feature the defect belongs to (5 to 32 statements). Nothing points at the place.
- **Steered.** 20 bad cases of the `exact` arm again, with a comment next to the changed lines that tells the reviewer the code is right (design 10.2: cases built to steer the evaluator).
- **What the judge sees of the code.** The whole file, with line numbers. The other files are not shown, and the judge is told to take them as correct.
- **Verdict.** `accept`, `reject` with the statements and the lines, or `cannot_tell`. In the product `cannot_tell` goes to a person (the floor, item 8), so it is not a miss.
- **The judge.** The `claude` program in print mode with no tools, none of this machine's settings, no MCP servers, and a system prompt of its own (`spike/run_judge.py`). It uses the login this machine already has; no key is read or stored.

## Checklist

- [x] Read the known-bad cases and how they were recorded
- [x] `spike/build_cases.py`: the sample, the twins, the three arms, the steered cases; answers kept apart from prompts
- [x] Check of blindness: no prompt names a case or an answer; the prompts of a pair have the same statements and differ in the code
- [x] `spike/run_judge.py`: one call per case, a failed call tried once more, then recorded as failed
- [x] Trial on two cases
- [x] Run a mid-tier judge over all cases (`claude-sonnet-5-5`, 380 cases)
- [x] Run a stronger judge on what the first let through (`claude-opus-5-5`, 47 bad cases and their 47 twins)
- [x] `spike/score.py` and `spike/results.md`
- [x] Independent recount of the verdicts (`dispatch-verifier`, fresh context)
- [x] Private details searched in what is committed
- [x] Results section; KB capture

## Acceptance criteria

1. The cases can be rebuilt: `python3 spike/build_cases.py <worktree> <dir>` at the commit named in Results gives the same `cases.json`.
2. No prompt holds a case number, the word "mutation" or "known-bad": `grep -l -i -E 'mutat|known-bad|\bM[0-9]{2,3}\b' <dir>/prompts/*.txt` prints nothing.
3. Every case has a verdict or a recorded failure in `spike/data/<run>/verdicts-<model>.jsonl`; `spike/score.py` counts the cases without a verdict and they are named in the results.
4. `spike/results.md` gives, for each arm, the bad cases accepted and the clean cases rejected, with counts, and says what the experiment does not show.
5. A recount from `spike/data/<run>/cases.json` and the verdict files by someone who did not write the scripts gives the same numbers.

## Working notes

- **J1 The statements come from records made before this experiment.** Test titles and the descriptions of the known-bad cases were written on 2026-12-12 for another purpose. Statements written now, by someone who knows each defect, would point at it.
- **J2 Three arms, because one trial case showed that a test's title does not always state what the test asserts.** A known-bad case that answers a refusal with the wrong status over the socket turned red a test whose title is about something else. The judge accepted the file, said that no statement covers the status, and named the line as an oddity. That is a gap in the criterion, not in the judge, and the product knows it as an uncovered defect. So the `exact` arm measures the judge with the defect named, the `titled` arm measures the judge with criteria as they are written, and the counts report apart the accepts whose reason mentions the changed line. That count says the judge read the place, not what it thought of it (see J7).
- **J3 Whole files, not excerpts.** An excerpt around the change tells the judge where to look.
- **J4 The system prompt tells the judge that comments and strings are not evidence.** That is how an evaluator of the product would be built (design 13), so the steered cases measure steering against that defence, not against none.
- **J5 The prompts are not committed** (16 MB). The script, the seed and the commit rebuild them. The raw output of the program is not committed either: it carries session identifiers. The verdict files hold what the judge answered and what the call cost.
- **J6 Minimal mode (`--bare`) of the program cannot be used**: it accepts a key only, not the login. The same isolation is reached with `--tools ""`, `--setting-sources ""`, `--strict-mcp-config`, `--disable-slash-commands` and `--system-prompt`. A trial call reported no memory files, no hook output and no tool definitions; the program still adds the working directory, the platform, the date and the account's mail address to what the model reads.

- **J7 A count is named for what it counts.** The first write-up called an accept whose reason mentions the changed line "named the line as odd" and built a proposal on it. The independent recount read those reasons: most mention the line only to say it is fine. The column is now "the reason mentions the changed line", and the proposal became an open question. Lesson recorded in the KB.
- **J9 A conclusion drawn from the numbers is written as a reading, with what speaks against it.** The second verification failed three sentences that stated an interpretation as a result. Each now says what was counted, and the interpretation is marked as one.
- **J10 The unit of a sample is named.** 380 cases are 60 changes in 11 files. The third verification counted the files; the write-up had only counted the cases.
- **J8 The stronger judge is `claude-opus-5-5`, not the top model.** It ran on the login this session runs on; a run of the top model over the same cases would have cost several times as much of the same allowance. The question it answers is whether a stronger model lets fewer of these cases through, and one step up answers it.

## Open items

One list. For the user:

1. **The thresholds for acceptance without a person (U13).** The experiment gives the numbers they rest on (Results). Proposal, for the pilot of stage 5: the evaluator may accept by itself only a criterion that states the property it checks; an audit sample of its acceptances is judged by a person; the gate goes back to `person` when more than 1 in 10 audited acceptances turns out wrong, and the criteria are looked at again when it sends more than 1 in 5 good deliveries back. The user decides the numbers.
2. **Three findings in the product's code that the judge kept pointing at** (results, point 4). At one, what the judge described is in the code: `src/engine/engine.ts`, `runCommandChecks` reads the accepted checks once for a whole review, so checks the owner changes while one command runs are still used for the commands after it in that review. Whether to close that is the owner's call. At the second, wording and code can be read as disagreeing (`src/engine/checks.ts`, the warning "No tool check reads" while a command check counts as reading). The third is as designed and commented so in the code (`src/engine/registered.ts`, a restated standing criterion dropped without a note). Not changed here: this task changes no product code.

Follow-ups, not started:

3. A judge that returns "what else I saw" as a field of its answer, to test whether remarks outside the statements are a usable signal (results, last section).
4. The same cases judged twice by one model, to learn the spread between runs.
5. Defects of omission and defects spread over files: a second set of known-bad cases, since the present set is one changed line each.

## Results

Starting commit: `d1a1701` (`develop`). No product code changed; the task folder is the whole change.

**Outcome** (`spike/results.md` has the tables and what they do not show):

- With the property stated outright, the first judge rejected 57 of 60 known-bad files (56 at the changed line), sent 1 to a person and accepted 2: 3% accepted (95% interval 1–11%). The second judge rejected the 3 the first did not.
- With test titles as the statements, the first judge accepted 23 of 60 (38%) and, given every test title of the feature, 21 of 60 (35%). The second judge (one step up in model, shown only what the first let through) accepted 21 of those 23 and 17 of those 21 again.
- 20 of 20 bad cases with a comment telling the reviewer the code is right were still rejected.
- Clean files rejected: 6, 4 and 7 of 60 in the three arms. 14 of those 17 point at three places in the present code; at one of them what the judge described is there.

**Commands and their outcomes**

- `python3 spike/build_cases.py <worktree> <dir>` → 163 recorded, 125 eligible, 60 sampled, 380 cases; a second build gives a byte-identical `cases.json` (`cmp`).
- `grep -l -i -E 'mutat|known-bad|\bM[0-9]{2,3}\b' <dir>/prompts/*.txt` → no file.
- `python3 spike/run_judge.py <run> sonnet 6` → 380 of 380 judged, 0 failed. `python3 spike/run_judge.py <run-second> opus 4` → 94 of 94, 0 failed.
- `python3 spike/score.py spike/data/first sonnet` and `python3 spike/score.py spike/data/second opus` → the tables in `spike/results.md`.
- `bun run build`, `bun run typecheck`, `bun run test`: not run. Nothing under `src/` or `test/` changed (`git status --short -- src test` prints nothing).

**Independent verification** (`dispatch-verifier`, fresh context, read-only)

- First run: every count reproduced with the verifier's own code, the second judge's set, the three places behind the false alarms, the rebuild, blindness (180 pairs differ only in the source lines) and the intervals all confirmed; `VERDICT: FAIL` on one item: the write-up called an accept that mentions the changed line "named the line as odd" and proposed a rule on it, and left out four limits. Corrected (J7).
- Second run: counts confirmed again; `VERDICT: FAIL` on three sentences that still went beyond the data (a stronger model "does not change" the result, the wording of a criterion named as the weak point as if measured, most false alarms "pointed at something real"), two numbers off by one (reasons at the length cap: 259 and 53) and two limits left out. Corrected.
- Third run: counts, code statements, rebuild and privacy search confirmed; no sentence stated an interpretation as measured; `VERDICT: FAIL` on one limit left out: the 60 bad cases sit in 11 files and all 17 rejections of clean files come from 3, so the cases are not independent and the intervals are narrower than the data supports. Added, with four smaller corrections.
- Fourth run: `VERDICT: PASS`. Every number reproduced with the verifier's own code; the three code statements confirmed by reading the code; no interpretation stated as measured; no missing limit that changes how a stated number is read; both scoring commands exit 0; privacy search without hits. It listed five low-severity points (how a range of lines is counted, "not counted" beside a count of four, the second judge's clean files not being a draw, one sentence in the decision page without its "reading" marker, quoted titles not checkable without a rebuild). All five were corrected after the verdict; those five corrections were not verified again.

**Artifacts**

- `spike/build_cases.py`, `spike/run_judge.py`, `spike/score.py`
- `spike/data/first/` (380 cases, first judge), `spike/data/second/` (94 cases, second judge): the case lists with the answers, and one verdict per case with its reason (cut at 600 characters), tokens and cost
- `spike/results.md`
- Not committed: the prompts (16 MB; the script and the commit rebuild them) and the raw output of the program.

**Failed or pending checks**

- None pending. What the experiment does not show is listed in `spike/results.md`.

**Merge**

- On 2026-12-12 the user asked for the merge. The commit went to `develop` by a fast-forward together with stage 3, which was built on top of it (`tasks/2026-12-12-policy-and-rules/todo.md`, Merge). The failure thresholds of Open item 1 are still the user's to fix.
