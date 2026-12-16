# Dispatch: the roles in the basic policy

From `design.md`. Proposed and approved by the user on 2026-12-17 (D2 of `todo.md`).

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | The new basic policy and its drills, red first: the text and its comment; the unit and CLI tests that pin the earlier text; a new drill file for criteria 2 to 7 of `design.md`, with the scripted stand-in and the stand-in of Claude Code | `dispatch-implementer` | scoped / sonnet | high | 1 | `src/project/policy-file.ts`, `test/unit/policy.test.ts`, `test/unit/format.test.ts`, `test/integration/drill-policy.test.ts`, `test/integration/drill-basic-policy-roles.test.ts` (new), `test/helpers/` (only if a drill needs a helper) | `bun run build`; `bun test --timeout 30000 test/unit/policy.test.ts test/unit/format.test.ts test/integration/drill-policy.test.ts test/integration/drill-basic-policy-roles.test.ts`; `bun test --timeout 30000 test/unit test/contract`; `bun run typecheck`; `bun run test` |
| 2 | Task 1 checked by someone who did not write it, the whole suite included | `dispatch-verifier` | scoped / sonnet | medium | after 1 | none | the commands of task 1 → `VERDICT: PASS` |
| 3 | The specification (the paragraph "The basic policy" and the list of what is left for later stages, with the user's agreement given in D1), the knowledge base, the criteria one by one, the whole suite on Linux and on a Mac, Results | main session | default / opus | session | after 2 | `docs/vigivela-implementation-spec.md`, `kb/wiki/`, this folder | `bun run build`, `bun run typecheck`, `bun run test`; KB lint; the Mac's whole suite |

Not split: task 1 is one chain (the text, then the tests that pin it, then the drills that use it), so it goes to one implementer; the main session keeps the design, the brief, the review and the documents. No task is proposed for `dispatch-expert`.

If task 1 fails: the same implementer again at high with the verifier's defects, then the main session with a verifier, then the user is asked about the expert.
