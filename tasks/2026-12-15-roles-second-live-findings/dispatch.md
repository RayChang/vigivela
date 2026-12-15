# Dispatch table: the findings of the second live run

The routing is the one the user approved for stage 5 (`tasks/2026-12-14-judging-roles/dispatch.md`), extended as for the first findings: well-scoped coding against a written specification goes to `dispatch-implementer`, a fresh `dispatch-verifier` checks it, and the main session keeps the design, the briefs, the review, the commits, the whole suite and the knowledge base. The request for this work reached this session as a relay of the Mac's session (`todo.md`, "Who decided", Assumption A2), so the table was not shown to the user before the work began; it is shown in the report.

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Read the Mac's version and its two rewritten requests; write the specification (G1, G2) and the proposal for the specification document (G3) | main session | lead | - | main | `tasks/2026-12-15-roles-second-live-findings/` | `bun run typecheck`, `bun run build`, the dry test at `a35b002` |
| 2 | G1 and G2 with their tests, red first | `dispatch-implementer` | default (Sonnet) | default | 1 | `src/executor/brief.ts`, `src/executor/roles.ts`, `src/engine/judging.ts`, `src/engine/engine.ts`, `test/unit/`, `test/integration/drill-judge.test.ts`, `test/integration/drill-canaries.test.ts`, `test/helpers/` | typecheck; build; `bun test ./test/unit`; the judge's and the canaries' drills; the resolver's and the model roles' drills and the dry test |
| 3 | Verify task 2 against the specification | `dispatch-verifier` | default | default | 1 | none | the same commands |
| 4 | The whole suite, Results, the knowledge base | main session | lead | - | main | `tasks/`, `kb/` | `bun run typecheck`, `bun run test` |

Splitting: no. Tasks 2 and 3 are one chain, and one worker edits files at a time. The work is dispatched all the same, on the user's standing word that coding and verification go to cheaper models.

Failure ladder, as approved for stage 5: re-dispatch once at effort `high` with the verifier's defects; after two failed verifications one try on Opus; then the main session does it and a verifier checks.

No task is proposed for `dispatch-expert`.

## Retries so far

- **Task 2, first report:** `STATUS: DONE`. Nine files changed (four under `src/`, five tests). The tests of G1 and of items 1 to 3 of G2 were seen red before the change. The two drills were written after the change and then seen red by putting `answers: []` in its place, the canaries' drill also with only the replay's caller changed back. Its counts: unit 355 pass, 5 skip, 0 fail; the judge's and the canaries' drills 50 pass; the resolver's and the model roles' drills and the dry test 67 pass. Its unit run and its run of the two drills began before its last edit (a type annotation in a test), so the verifier runs everything again.
- **Verification 1 of task 2: `VERDICT: PASS`**, no defect. typecheck exit 0; build exit 0; unit 355 pass, 5 skip, 0 fail; the judge's and the canaries' drills 50 pass; the resolver's and the model roles' drills and the dry test 67 pass.
- **Re-plan by the lead (not a failed verification).** The owner asked whether the fixes had drifted from the design. A fresh reader, given the design, the specification and the diffs, found that G2 as specified gave the judge the worker's wording of each question, against the specification and the design, and went past the relayed decision (`todo.md`, D8). The fault was in the lead's specification, not in the worker's build. The whole suite, begun on the first build, was stopped. Task 2 is dispatched again for the narrowed G2, at the default tier, and a fresh verifier checks it.
- **Task 2 for the narrowed G2: `STATUS: DONE`.** Twelve files differ from the last commit (five under `src/`, five tests, the two task files). The three unit tests were seen red before the code changed (3 fail of 47 in the two files). The two drills were rewritten after the code and not seen red by the worker; the lead then broke the code in two places, one at a time, and each drill failed (the store function without its filter on the step: the judge's drill; the replay's caller with an empty list: the canaries' drill), and put both files back, their digests as before. The worker's counts, each from a run after its last edit: typecheck and build pass; unit 355 pass, 5 skip, 0 fail; the judge's and the canaries' drills 50 pass; the other three files 67 pass. It found that the agreement already lists the questions of intake (`todo.md`, D9).
- **Verification of the narrowed G2 and of G1: `VERDICT: PASS`**, no defect; all five commands run by the verifier. The whole suite was then run by the lead (`todo.md`, Results).
