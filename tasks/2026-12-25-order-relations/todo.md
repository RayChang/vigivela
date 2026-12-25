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

Starting commit `bd6d8b9`. Pending: the verifier, the whole suite on both machines, the user's word on `docs-proposal.md` and on publishing.
