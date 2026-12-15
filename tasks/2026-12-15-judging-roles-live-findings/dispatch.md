# Dispatch table: fixes found by the first live run of the roles

The routing is the one the user approved for stage 5 (`tasks/2026-12-14-judging-roles/dispatch.md`): an implementer writes, a fresh verifier verifies, the worker that wrote never verifies, one file-editing worker at a time, and after two failed verifications one try on Opus before the main session takes over. No task goes to `dispatch-expert`.

These fixes are work of stage 5 that came after that table was approved, as slice 11 did (its row 14a), and they are routed the same way. The request for them reached this session through the Mac's session and not in the user's own words here (assumption A1 of `todo.md`); the table is shown to the user in the report of this task, and nothing of it is pushed or merged before they say so.

| # | Task | Route | Tier / model | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|
| 1 | F3, F4, F5: the live script and the socket path | main session (it wrote the last version of the script in slice 11; three small changes) | lead | main | `src/core/paths.ts`, `test/unit/paths.test.ts`, `scripts/live-roles.ts`, `test/integration/live-roles-dry.test.ts`, the slice's section of `tasks/2026-12-14-judging-roles/todo.md` | typecheck; build; the unit test; the dry test |
| 2 | F1, F2: the schemas of the roles' answers and the arbiter's sentence | `dispatch-implementer` | default / sonnet | 1 | `src/executor/brief.ts`, `src/executor/model-api.ts`, `test/unit/model-api.test.ts`, `test/unit/role-schemas.test.ts`, `test/helpers/schema.ts`, `test/helpers/model.ts`, `test/integration/drill-model-roles.test.ts`, `test/integration/live-roles-dry.test.ts` | typecheck; build; the unit tests; the drills of the roles; the dry test |
| 3 | Verification of 1 and 2 | `dispatch-verifier` | default / sonnet | 2 | none | the commands of 1 and 2 |
| 4 | The whole suite, Results, the knowledge base | main session | lead | main | `tasks/`, `kb/` | `bun run typecheck`, `bun run test` |

Splitting: task 2 is well-scoped coding against written decisions, so it goes to a worker; task 1 stays with the main session, which knows the script line by line. They run one after the other, since both need the one built program.

## Retries so far

- **Task 2, first report:** `STATUS: DONE`. Both red-first tests seen red (`roleRequestFor` without a format; the arbiter's line), then green; typecheck and build pass; unit 344 pass, 5 skip; the two integration files 28 pass.
- **Verification 1 (tasks 1 and 2): FAIL**, with every command passing. One defect: the resolver's schema takes a change in the form the system text shows, and the role's parser refuses that form (L5). The fault is older than this task and was hidden by a test that converted the example by itself; the specification of F1 had not seen it. Observations taken up: the mask left `person:<account>.` as it was (the lead's code; fixed red first by the lead); a required field where the parser has a default (kept, L6).
- **Task 2 re-dispatched once at effort `high`**, as the skill says, with the defect, the decision L5, and the test of the provider's limits (L7) added to the specification as items 7 and 8 of F1.
- **Task 2, second report:** `STATUS: DONE`. The conversion is `parserAnswer` in `src/executor/model-api.ts`. Four tests were red before it (the two new ones, and two existing ones that no longer convert the example by themselves), each with "proposal.budget must be an object"; after it typecheck and build pass, unit 350 pass, 5 skip, and the three integration files (the roles' drill, the resolver's drill, the dry test) 67 pass. The counts of the limits: intake 7 and 1, work 9 and 1, negotiate 3 and 0, judge 0 and 0, arbitrate 0 and 0, resolve 12 and 1.
