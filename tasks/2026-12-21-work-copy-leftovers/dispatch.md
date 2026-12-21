# Dispatch table

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Item 7: red unit tests, then `NOT_COPIED` | main session | lead (Opus 5.5) | default | main | `src/engine/workcopy.ts`, `test/unit/workcopy.test.ts`, `test/unit/projectview.test.ts` | `bun test test/unit/workcopy.test.ts test/unit/projectview.test.ts` |
| 2 | Item 8: red drill, then `end(drop)` in `homeSpawn` | main session | lead (Opus 5.5) | default | main | `src/engine/engine.ts`, `test/integration/drill-role-process.test.ts` | `bun run build && bun test --timeout 60000 test/integration/drill-role-process.test.ts` |
| 3 | Fresh verification of 1 and 2 | `dispatch-verifier` | default | default | after 1 and 2 | none | the above, `bun run typecheck`, `bun test test/unit`, `bun run build` |

Not split: both tasks are small, task 2 needs judgment (when a place may go), and a brief would cost more than the work. No row goes to a worker that edits files, so no approval was waited for.
