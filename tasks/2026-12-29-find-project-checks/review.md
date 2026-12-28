# Check of the first version of the design

By a fresh agent on 2026-12-29, reading the design, the trials, the user's decisions, the specification and the code; it changed nothing. `/cove` itself can only be started by the user. What was found, most serious first, and what became of it:

| | Found | Basis | Now |
|---|---|---|---|
| 1 | Accepting by digest accepts the whole file, also commands in it that nobody looked at | Read, checked again (`handleChecksAccept`) | Corrected, part 2 |
| 2 | Trying takes longer than a request may, and Ctrl-C would not stop the service | Read, checked again | A job that is asked after and cancelled, part 3 |
| 3 | `"."` is understood nowhere today, and would switch off "no check reads a deliverable" at admission | Tried; the second half holds only for an order no evaluator judges (`policy.ts:121`) | Said where it counts and where not, part 3 |
| 4 | `waits: true`, a check that becomes a gate by itself later, collides with the accepted digest and leaves cases open | Read | Dropped for a form the program has already, part 5 |
| 5 | Nothing said what happens where no wall is in force | Read | Nothing is run, part 2 |
| 6 | Several departures from decisions 17 and 22 were not named | Compared with the words | A table of them |
| 7 | "The step's directory is kept" had nothing to land on | Read | `sh -c "cd …"`, as in the trial, part 1 |
| 8 | A gate can fail later for a reason that is not the order's, and the order is blamed | Read | Named as not covered, proposed for the next version |
| 9 | Where results go straight into the directory there is no order's tree | Read | Said in part 3 |
| 10 | Part 6: the evaluator is not always asked, and `dependsOn` would do without new code | Partly tried | The order waits for its owner then; the cost of `dependsOn` is named |
| 11 | A project that starts empty is never told that there is something to find later | Read | `doctor` and the report, part 4 |
| 12 | Four statements went further than the trials or the code | Compared | Corrected |
