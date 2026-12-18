# Dispatch table

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Setup's question lists Claude Code, Codex CLI (not available yet), Model API; a coding agent goes to its subscription with no question about a key; the model API's line says Anthropic only | dispatch-implementer | default / sonnet | medium | 1 | `src/cli/setup.ts`, `test/integration/setup.test.ts` | `bun run build && bun run typecheck && bun test --timeout 120000 test/integration/setup.test.ts` |
| 2 | `doctor`: the unavailable wall passes `needs` on (red first); the not-logged-in advice | dispatch-implementer | default / sonnet | medium | 1 | `src/engine/wall.ts`, `src/executor/claude-code.ts`, a test of each (unit or integration, named by the worker) | `bun run build && bun run typecheck` and the new tests, red before the fix |
| 3 | Verify 1 and 2 | dispatch-verifier | default / sonnet | — | after 1 | — | the commands above, then `bun run test` |
| — | Specification, review, commits, the report | main | — | — | main | `docs/vigivela-implementation-spec.md`, this folder | — |

Split: tasks 1 and 2 touch different files and do not depend on each other. Nothing for the expert.

Approved by the user on 2026-12-18 ("好"), after the decision on the key.
