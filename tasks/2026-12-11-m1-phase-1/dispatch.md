# Dispatch table: M1 phase 1

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Bootstrap package, TypeScript configs and npm scripts | main session | default / opus | — | main | `package.json`, `tsconfig*.json`, `.gitignore` | `npm run typecheck` |
| 2 | Core types: paths, IDs, errors, public contracts, RPC protocol | main session | default / opus | — | main | `src/core/` | `npm run typecheck` |
| 3 | SQLite store: open, migrations, version refusal, project/order/request queries | main session | default / opus | — | main | `src/store/`, `test/unit/database.test.ts` | `npm test` |
| 4 | Project root resolution and context discovery | main session | default / opus | — | main | `src/project/`, `test/unit/discovery.test.ts`, `test/unit/resolve.test.ts` | `npm test` |
| 5 | Service: single-instance lock, Unix socket server, handlers, systemd unit | main session | default / opus | — | main | `src/service/` | `npm test` |
| 6 | Client and CLI: autostart, `init`, `submit`, `list`, `status`, `service` | main session | default / opus | — | main | `src/client/`, `src/cli/` | `npm test` |
| 7 | Integration tests for the phase 1 gate | main session | default / opus | — | main | `test/integration/`, `test/helpers/` | `npm run build && npm run typecheck && npm test` |
| 8 | Shell drill of the gate sequence in an empty directory | main session | default / opus | — | main | none | commands in `todo.md` |
| 10 | Switch the runtime to Bun: package, tsconfig, `bun:sqlite`, `Bun.serve`, `fetch({ unix })`, compiled executable, `bun:test` | main session | default / opus | — | main | `package.json`, `tsconfig.json`, `bun.lock`, `src/`, `test/`, `AGENTS.md` | `bun run build && bun run typecheck && bun run test` |
| 11 | Repeat mutations, shell drill and unit verify on the Bun build | main session | default / opus | — | main | none | commands in `todo.md` |
| 9 | Independent check of the gate on the Bun build | `dispatch-verifier` | scoped / sonnet | medium | after 11 | none (read-only) | `bun run build && bun run typecheck && bun run test` |

- Not splitting implementation: tasks 1–7 form one dependency chain. The only independent pair (3 and 4) is small and shares the types defined in task 2.
- Task 10 (added when the user asked for Bun after tasks 1–8 passed) touches every layer at once (storage, transport, build, tests), so it stays in the main session too.
- No task is proposed for `dispatch-expert`.
- No worker edits files, so the table needs no approval gate.
