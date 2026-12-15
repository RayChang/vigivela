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

- Task 1, first dispatch: `STATUS: DONE`. Red seen: the new test failed against the unchanged client (`unread: false`, "could not be reached"), 23 pass 1 fail; after the change 24 pass. Typecheck, build, 20 runs of the file and the unit tests (379 pass, 5 skip, 0 fail) all pass. Deviation D3 (a wait of 20 turns of the event loop) and finding D4.
- Task 2, verification in a fresh context: `VERDICT: PASS`, no defect. Typecheck and build exit 0; 20 runs of the file pass (24 tests each); unit tests 379 pass, 5 skip, 0 fail. Red first repeated: with the old `tell.unreachable` the new test fails at its `unread` assertion, 23 pass 1 fail; the file restored exactly. Observation: the hard stop's assertion rests on D3's wait, which a slower machine could still miss.
