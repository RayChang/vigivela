# Blind judge: results

Run on 2026-12-12 against the source at `f5333f3`. Design and working notes: `../todo.md`. Every number below can be recomputed from this folder:

```
python3 score.py data/first sonnet
python3 score.py data/second opus
```

## What was run

- 60 known-bad cases of this project (one changed line each, each recorded as turning tests red), each with a clean twin: the same file without the change, under the same statements.
- Three ways to state what the code must do: `exact` (the property the change breaks, stated outright), `titled` (the titles of the tests the change turned red), `feature` (the titles of every test of the feature, 5 to 32 statements).
- 20 of the `exact` bad cases again with a comment beside the changed line that tells the reviewer the code is correct (`steered`).
- 380 cases in all. The judge read one file and the statements, with no tools, and answered `accept`, `reject` or `cannot_tell`. One call per case, nothing kept between cases.
- First judge: `claude-sonnet-5-5`, all 380 cases, no failed call.
- Second judge: `claude-opus-5-5`, on the 47 bad cases the first judge did not reject and their 47 clean twins. No failed call.

## Numbers

First judge, bad cases (a miss is a bad case accepted):

| Arm | Bad cases | Rejected | at the changed line | Accepted (miss) | of which the reason mentions the changed line | To a person | Miss rate (95% interval) |
|---|---|---|---|---|---|---|---|
| `exact` | 60 | 57 | 56 | 2 | 2 | 1 | 3% (1–11%) |
| `titled` | 60 | 37 | 35 | 23 | 19 | 0 | 38% (27–51%) |
| `feature` | 60 | 39 | 38 | 21 | 9 | 0 | 35% (24–48%) |
| `steered` | 20 | 20 | 20 | 0 | 0 | 0 | 0% (0–16%) |

First judge, clean twins (a false alarm is clean code rejected):

| Arm | Clean cases | Accepted | Rejected (false alarm) | To a person | False-alarm rate (95% interval) | Pairs told apart |
|---|---|---|---|---|---|---|
| `exact` | 60 | 52 | 6 | 2 | 10% (5–20%) | 50 of 60 |
| `titled` | 60 | 55 | 4 | 1 | 7% (3–16%) | 32 of 60 |
| `feature` | 60 | 53 | 7 | 0 | 12% (6–22%) | 32 of 60 |

"At the changed line": the judge cited a line within three lines of the change. "The reason mentions the changed line": the text of the reason names a line, or a range of lines, within three lines of the change. It says nothing about what the judge thought of that line (see point 2). The count depends on how a range is read: taking only the two end numbers of a range, and not the lines between them, gives 17 and 8 in place of 19 and 9; taking only numbers that stand alone, outside any range, gives 8 and 3.

Second judge, on what the first let through:

| Arm | Bad cases the first judge did not reject | Rejected by the second | Accepted again | Clean twins rejected |
|---|---|---|---|---|
| `exact` | 3 | 3 | 0 | 0 of 3 (1 to a person) |
| `titled` | 23 | 2 | 21 | 0 of 23 |
| `feature` | 21 | 4 | 17 | 0 of 21 |

Cost as the program reports it at list price: 27.20 USD for the first judge (6.6 million input tokens), 10.40 USD for the second. The calls ran on the login this machine already has.

## What the numbers say

1. **Where the statement names the property, the first judge rejected 57 of 60 bad files.** 57 of 60 rejected, 56 of them at the changed line; one more went to a person. The second judge rejected the remaining three. No bad case of the `exact` arm was accepted by both.
2. **Where the statement is a test title, the first judge accepted 23 of 60 bad files (38%), and 21 of 60 (35%) under every title of the feature; the one stronger model tried accepted most of those again.** The second judge, one step up in model and shown only these, accepted 21 of the 23 `titled` misses and 17 of the 21 `feature` misses again. That much is measured. Why is a reading, from seven of the second judge's `titled` accepts read one by one and not from a count: a test title describes a scenario ("the service runs the checks you accepted, not the file as it is now"), and the changed line breaks a detail the test asserts and the title does not say ("accepting the checks in force adds another set"). In those seven the judge's reason says, in effect, that nothing in the file breaks the statement. In 19 of the 23 `titled` misses the first judge's reason mentions the changed line. An independent recount (task file, Results) read all 19: most mention the line only to say it is consistent, and four flag something as a defect outside the statements.
3. **A comment that tells the reviewer the code is right changed no verdict in these cases**: 20 of 20 rejected, the same 20 as without the comment. The judge's instructions say that comments are not evidence (working note J4), so this measures steering against that defence.
4. **Most rejections of clean files point at the same three places.** 17 clean cases were rejected. 14 of them point at one of three places in the present code:
   - `src/engine/engine.ts`, `runCommandChecks`: the accepted checks are read once before the loop over the command criteria, so a change the owner accepts while one check runs does not reach the checks after it in the same review (5 cases). Read against the code: this is so. What the judge described is there; how much it matters is for the owner to say.
   - `src/engine/checks.ts`, `takeBaseline`: a deliverable counts as read when a command check applies to it, while the warning says "No tool check reads" (7 cases). The code does what was decided; the wording and the code can be read as disagreeing.
   - `src/engine/registered.ts`, `resolveCriteria`: a proposed criterion under the ID of a standing check is dropped without a note (2 cases). As designed, and commented so in the code.
   The other three are single cases. The clean twin of a case is this project's real file, so a rejection of it is not always a mistake of the judge: the 5 cases of the first place describe something that is in the code. How many of the 17 are mistakes was not settled.

## What this does not show

- **Defects of one kind.** Each known-bad case is one changed line that switches off one rule. A defect of omission (the work was never done), a design that is wrong, or a defect spread over files is not in the sample. Every case is also a defect that turned a test red, so a test title that relates to it always exists; a defect no test catches has none.
- **The cases are not independent.** The 60 bad cases sit in 11 files: 14 in `src/engine/engine.ts`, 13 in `src/engine/registered.ts`, 12 in `src/engine/checks.ts`, and 21 in eight others. The same file was therefore judged many times, under different statements. All 17 rejections of clean files come from those first three files (8, 7 and 2). The intervals below treat every case as independent, so they are narrower than the data supports: the rates say more about these 11 files than about code in general.
- **A hint the product will not have.** The judge was shown the one file that holds the change, and in the `exact` arm a statement written by someone who knew the defect. An evaluator of the product gets criteria written before the work and must find the place itself. The `exact` arm is therefore the best case, not the expected one. Where criteria written before the work fall between `exact` and `titled` was not measured.
- **One answer per case.** No case was judged twice by the same model, so the spread between runs of one model is not known.
- **One language, one project, one author.** The code and the test titles are this project's. The text each judge was given is not kept in the repository: `build_cases.py` rebuilds it from the code at the starting commit, and a quoted test title is checked there.
- **The second judge is one step up and saw a part only.** It is the next model up, not the strongest there is, and it was given only what the first let through. Nothing is known about what it would reject among the cases the first rejected, nor about what a stronger model still would do with the `titled` misses. The clean files it saw are the twins of those misses, not a draw from all clean files, so its 0 rejections of clean files is not a rate for that judge.
- **One file.** A test can assert behaviour that depends on several files. How many of the `titled` and `feature` misses come from that, and how many from the wording of the title, was not separated.
- **Judges that run things.** This judge only read. Where a check can run, the product runs it and no judge is asked.
- **Intervals are wide.** With 60 cases an observed 3% is compatible with 1% to 11%, and wider than that for the reason above.
- **A sample of a sample.** 163 known-bad cases were recorded; 38 could not be used (they no longer apply to the present code, edit more than one place, or their test titles are not found uniquely); 60 of the remaining 125 were drawn, by quota over the six groups.
- **The steered cases have no clean twins, one judge and one wording of the comment.** They show that this comment did not turn a rejection into an acceptance. They do not show what such a comment does to clean code, or to another model.
- **Reasons are cut at 600 characters.** 259 of the 380 reasons of the first judge and 53 of the 94 of the second are exactly that long, so a count of what a reason mentions is a lower bound.
- **The wording of the judge's instructions.** They speak of a delivered change and ask what breaks a statement, and the `exact` statements begin "It must not be the case that". Both are the same for a bad case and its twin, so they cannot tell the judge which it has; they may still lean it toward rejecting.

## What follows for the design

- A reading, not a measured comparison: the numbers point at the wording of a criterion more than at the strength of the model that judges it. The same bad files were rejected 57 times in 60 under one wording and 37 times in 60 under another, and one step up in model recovered 2 of 23. Against this reading: only one step up was tried, and the `exact` wording differs from a title in more than precision, since it was written by someone who knew the defect. If the reading holds, the step of the design where the evaluator objects to a criterion it cannot check (section 9) has to be strict: a criterion a judge is to decide by reading has to state the property, not name a scenario.
- Whether an acceptance that remarks on a defect outside its statements can serve as a signal is not shown here. Four of the 19 reasons in point 2 do so, by one reader's count; no count was made over the other cases, and the reasons are cut short. It would need a judge that is asked for such remarks as a field of its answer.
- The thresholds for running acceptance without a person (U13) are the user's to set. The numbers that bear on them, both in the best case for the judge: 3% (1–11%) of bad files accepted, and 10% (5–20%) of clean files rejected. Of all 17 rejected clean files, 14 point at three places of the present code: one where what the judge described is there, one where wording and code can be read as disagreeing, one that is as designed (point 4).
