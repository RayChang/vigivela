# Dispatch table

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | The suite on a Mac without the wall (harness, platform skips, keychain-store tests) | main session | default / Opus 5.5 | session | main | `test/helpers/*`, `test/unit/credentials.test.ts`, `test/integration/drill-model-api.test.ts` | `bun run test` with the wall off passes on the Mac |
| 2 | The Mac wall (`sandbox-runtime.ts`, `wall.ts`) | main session | default / Opus 5.5 | session | main | `src/engine/sandbox-runtime.ts`, `src/engine/wall.ts` | `bun run build`, `bun run typecheck`, the wall drills |
| 3 | The wall drills and the drills that use a wall on the Mac | main session | default / Opus 5.5 | session | main | `test/integration/drill-*.test.ts`, `test/unit/*` | the listed drills pass with `srt` |
| 4 | New drills (keychain, leftovers, scratch, names in another case, the real agent's login) | main session | default / Opus 5.5 | session | main | `test/integration/drill-mac-wall.test.ts`, `test/helpers/fake-claude.ts`, the code each fix touches | each seen red, then green |
| 5 | Mutation pairs | main session | default / Opus 5.5 | session | main | none kept | each named drill fails with its protection removed |
| 6 | Independent verification | `dispatch-verifier` | scoped / Sonnet 5.5 | medium | after 1–5 | none | `VERDICT: PASS` |

Not split: tasks 1 to 5 form one chain (each needs the one before, and every step needs judgment about what a Mac may show), so they stay in the main session. No worker that edits files is dispatched; the only worker is the read-only verifier.
