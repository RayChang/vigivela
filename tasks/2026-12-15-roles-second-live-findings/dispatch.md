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

(None yet.)
