# Dispatch table

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | List the durable writes and the log-only errors of `src/engine/engine.ts` and its helpers | `dispatch-scout` | chore / haiku | default | A | none | read-only |
| 2 | List what each CLI command and service request writes, the machine's settings, the login, the log, notices and files | `dispatch-scout` | chore / haiku | default | A | none | read-only |
| 3 | Read the schema, store, contracts, spec and KB; write the inventory | main | default / Opus 5.5 | — | main | `tasks/2026-12-21-audit-trail-inventory/` | `inventory.md` exists, has six sections, and `grep -nE "/home/\|/Users/"` finds nothing in it |

No worker edits files, so the table needed no approval. The analysis and the writing stay in the main session; the scouts only did the bulky reading, and their references were spot-checked before use.
