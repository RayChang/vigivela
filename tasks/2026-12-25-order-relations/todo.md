# Orders that name what they depend on: checklist

Design: `design.md`. Branch `feature/order-relations`, from `bd6d8b9`.

- [x] 1. The form's two parts and `arrange` as a graph (unit tests).
- [x] 2. Migration 33; the line of a series; `standing` over the graph (unit tests, a migrated 0.5.0 series among them).
- [x] 3. Orders of a feature at the same time: begin, move onto the line, review again, join; one request.
      Shown by: a drill with A, B and C after A, D after both, and an independent order: B and C are at work at the same time, D begins after both, the independent one is done meanwhile.
- [x] 4. A clash goes back to the worker of the second one and is put right without the owner. Shown by a drill.
- [x] 5. Several stops; `go-on` and `add` with `--order`.
- [x] 6. `submit --file` with several forms, all or none; refusals.
- [x] 7. The skill writes the two parts and places everything with one command (asked for by the user on 2026-12-25); README; help; version 0.5.1; `docs-proposal.md`.
- [ ] 8. Verifier (fresh context), one round of fixes, then the whole suite on Linux and on the Mac, once each.

## Notes

- 2026-12-25: re-planned. The first draft of the design kept 0.5.0's one line per feature and called the part "After". The user then said what they want in general terms (DAG, dependency, task dependency): branches run in parallel, and only cycles are refused.
- Dispatch: one chain over the same files, so the work is done in the main session; `dispatch-verifier` checks it.

- Two forms with the same name are always refused, not only where one is depended on: the answer and `--look-after` tell the orders apart by their names.
- `test/integration/drill-control-token.test.ts` counts at most sixty refusals: with one method more it reached the bound of a minute (`RefusalBound`).

## Results

Starting commit `bd6d8b9`.

Two verifiers with a fresh context (2026-12-25), one for the engine and one for placing, CLI and texts:

- Red: the list of tables in `test/unit/database.test.ts` lacked `agreement_points`. Put right.
- Put right: a form sent as a text with its hints still in it was refused, since the hint of "Part of" was read as a name (`partIn`); a series of several beginnings printed the branch of the first as if it were the whole feature's; a "no" to the start did not say that others wait for the order; an unknown name did not say "one on a line"; the skill said "all of them" where some wait behind an "after" line.
- Suspected and tried: a result that may hold a secret while another order joins. The owner's word has it put on top, reviewed again and joined, one commit for each order.
- Left: only `.md`, `.markdown` and `.txt` are taken off a file's name; the message lists the names there are.

What they could not try, tried by hand:

- An upgrade in the middle of a series: two series placed and worked with the released 0.5.0, one of them merged, the other with its first order done and the second drafted; the service stopped and started again as 0.5.1. The rest was worked to the end and taken in, one commit for each order.
- A file against a directory of the same name, and a file moved by one order and changed by the other: **the other order's file was lost from the result** (`putOnto`). Red test first, then fixed; the rename option of git was tried on 2.34 (Linux), 2.52 and 2.54 (Mac).

Pending: the whole suite on both machines, the user's word on `docs-proposal.md` and on publishing.
