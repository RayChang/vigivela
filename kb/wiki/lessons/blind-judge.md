---
title: Blind judge experiment lessons
summary: Pitfalls found while testing a reading-only judge on known-bad cases. Each entry names the signal that caught it and the tripwire against a repeat.
category: lessons
tags: [lessons, verification, testing]
status: seedling
sources: [tasks/2026-12-12-blind-judge-spike/todo.md, tasks/2026-12-12-blind-judge-spike/spike/results.md]
created: 2026-12-12
updated: 2026-12-12
---

# Blind judge experiment lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-12-blind-judge-spike/todo.md`. What the experiment found is on [[decisions/autonomous-delivery]].

## A count was named for more than it counts

- **Failure mode.** The scoring script counted the accepts whose reason mentions a line near the changed one. The write-up called that column "named the line as odd" and proposed a rule on it: send an acceptance that mentions an oddity to a person. The count only shows that the judge read the place. Read one by one, most of those reasons mention the line to say it is fine.
- **Signal.** The independent recount. It reproduced every number and failed the write-up on the label, after reading the reasons behind the count.
- **Tripwire.** A column is named for the test the script applies, in the script and in the write-up alike. Before a conclusion is drawn from a count of text matches, a sample of the matched texts is read and the reading is reported beside the count. The brief of a verifier asks for both: the recount, and whether each sentence goes beyond the data.

## An interpretation was written as a result

- **Failure mode.** After the first correction the write-up still said that a stronger model "does not change" the outcome and that the wording of a criterion, "not the strength of the model", is the weak point. One model one step up had been tried, on the first judge's misses only, and the two wordings differ in more than precision.
- **Signal.** A second independent check, briefed to quote every sentence that goes beyond the data.
- **Tripwire.** In a results file each bold lead states a count. A conclusion is written as a reading, in a section of its own, with what speaks against it. A verifier is asked for the sentences that go beyond the data, not only for the recount.

## Cases were counted, files were not

- **Failure mode.** The write-up gave rates with intervals over 60 cases. The cases are 60 changed lines in 11 files, 39 of them in three files, and every rejection of a clean file came from those three. The intervals treat the cases as independent.
- **Signal.** A third independent check, which counted the distinct files behind the cases.
- **Tripwire.** A results file states the unit of its sample and how the cases cluster (by file, by author, by feature) beside every interval. The scoring script prints the number of distinct files.

## A test title is not a criterion

- **Failure mode.** The first trial used the titles of the tests a defect turned red as the statements the judge checks. A title names a scenario; the test asserts details the title does not say. The judge accepted a file with a wrong status code, correctly by its instructions, because no statement spoke of the status.
- **Signal.** A trial on one pair before the full run: both files of the pair were accepted, and the judge's reason said that no statement covers the changed line.
- **Tripwire.** An experiment on a judge has one arm in which the statement names the property under test, so that a miss of the judge can be told from a gap in the statement. Run two cases end to end and read both answers before paying for the full run.

## The clean half of a pair is not known to be clean

- **Failure mode.** Each known-bad file was paired with the project's real file as the clean one, and a rejection of the real file was counted as a false alarm. The real file is not known to be free of defects: 14 of 17 such rejections pointed at three places in the code, and at one of them what the judge described is there.
- **Signal.** Reading the reasons of the rejected clean cases: the same line numbers came back in case after case.
- **Tripwire.** A false-alarm rate measured against real code is reported with what the rejections point at, grouped by place, and is not called the judge's error rate until each place has been read.

## See Also

- [[decisions/autonomous-delivery]]
- [[decisions/acceptance-hardening]]
- [[lessons/acceptance-hardening]]
