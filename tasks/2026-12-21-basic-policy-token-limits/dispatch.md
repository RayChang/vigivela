# Dispatch table

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Read what the three limits do, with file:line | main session | lead (session model) | default | main | `tasks/2026-12-21-basic-policy-token-limits/todo.md` | the section exists before any code change |
| 2 | Red test, then optional fields, the basic policy without them, the gates (D1-D4) | main session | lead | default | main | `src/core/contracts.ts`, `src/project/policy-file.ts`, `src/engine/policy.ts`, `src/engine/engine.ts`, `src/cli/format.ts`, `src/executor/brief.ts`, `test/unit/*` | `bun test test/unit`, `bun run typecheck` |
| 3 | Integration assertions, script comments, open items, docs prepared | main session | lead | default | main | `test/integration/drill-policy.test.ts`, `scripts/live-roles.ts`, `tasks/open-items.md`, `docs/vigivela-implementation-spec.md` | `bun run build`, the three drills that use the basic policy |

Not split: the tasks form one dependency chain (the reading decides the change, the change decides the tests and the documents), so no worker is dispatched.
