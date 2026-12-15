# Dispatch table

Approved by the user on 2026-12-15 ("好，照表派工修，Mac 複驗通過再合併").

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | The stand-in's hard stop, and "dropped after sending" in the client (red first) | `dispatch-implementer` | default / sonnet | default | 1 | `src/executor/openai-responses.ts`, `test/helpers/openai.ts`, `test/unit/openai-responses.test.ts` | criteria 1 to 5 of `todo.md` |
| 2 | Verification | `dispatch-verifier` | default / sonnet | default | after 1 | none | the same |
| 3 | Whole suite, records, KB | main session | lead | — | after 2 | `tasks/`, `kb/` | criterion 6 on Linux |
| 4 | The Mac's check | the Mac's session, on the user's word | — | — | after push | none | criteria 2 and 6 on macOS |

One chain of steps; no split. Failure ladder as in stage 5: re-dispatch once at effort `high`; then the main session does it and a verifier checks.

## Retries so far

(none)
