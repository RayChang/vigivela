# Dispatch of slices 4 and 5 (`vigivela login`, `vigivela logout`)

Proposed on 2026-12-21. Sections 5 and 6 of `spec.md` (as of this commit) are the briefs' source; a fresh reader passed them on the third reading. Each worker writes its tests first and reports the red run; each is followed by a verifier in a fresh context. One file-editing worker at a time: they share one worktree and one built program.

| # | Task | Route | Tier / model | Batch | Files (main ones) | Acceptance |
|---|---|---|---|---|---|---|
| 1 | 4a, part 1: turns. A turn per attempt, role call, canary case and try-out; counted, with renewals and looks outside a turn counted on their own; nothing held yet | dispatch-implementer | default (Sonnet) | 1 | `src/engine/engine.ts`, `src/service/tryout.ts`, a new module for turns, unit tests | typecheck; unit suite; the drills of roles, canaries, try-out, renewal |
| 2 | Verify 1 | dispatch-verifier | default | after 1 | none | as 1 |
| 3 | 4a, part 2: the exchange. The new place, `login.prepare`/`check`/`replace`/`exchange`/`cancel`, the reservation, the renames and their record (migration), the repair of the files at start, the refusal while a turn is open; `vigivela login` in and outside a terminal; setup through the same steps; the texts that name `vigivela login`; the stand-in's plan per login file and its sign-in variants | dispatch-implementer | default (Sonnet) | 2 | `src/executor/claude-login.ts`, `src/service/server.ts` and a new handler module, `src/store/migrations.ts`, `src/cli/` (a new `login.ts`, `setup.ts`, `main.ts`), `test/helpers/fake-claude.ts`, tests | typecheck; unit suite; acceptance 14, 15, 17, 18 as drills; the setup and renewal drills |
| 4 | Verify 3 | dispatch-verifier | default | after 3 | none | as 3 |
| 5 | 4b: the orders go on. Retries in the signer's name, the hold lifted first, the `shadow` column (migration), the retries at the repair after the engine starts, closed with the record | dispatch-implementer | default (Sonnet) | 3 | the new handler module, `src/engine/engine.ts` (the retry path), `src/store/`, tests | typecheck; unit suite; acceptance 13; the limit and wait drills |
| 6 | Verify 5 | dispatch-verifier | default | after 5 | none | as 5 |
| 7 | 4c: the quiet moment. Held starts and looks, the bound, the break-off, held time not counted, the payer looked at again | dispatch-implementer | default (Sonnet) | 4 | the turns module, `src/engine/engine.ts`, the handler module, tests | typecheck; unit suite; acceptance 16 |
| 8 | Verify 7 | dispatch-verifier | default | after 7 | none | as 7 |
| 9 | Slice 5: `vigivela logout` with the stand-in's `auth logout` | dispatch-implementer | default (Sonnet) | 5 | `src/cli/`, the handler module, `test/helpers/fake-claude.ts`, tests | typecheck; unit suite; acceptance 19 on Linux with the stand-in |
| 10 | Verify 9 | dispatch-verifier | default | after 9 | none | as 9 |
| 11 | Documents (S3, S5), the whole suite on Linux and on the Mac after 4a, after 4b and 4c, and after 5; the trials on the real program, each with the user's consent | main | lead | main | `docs/`, `kb/`, `tasks/` | whole suite 0 fail on both machines |

Split: yes, one task after another (one chain). Task 3 is the largest; if its worker fails twice, the skill's next step is to do it in the main session, then to ask the user about `dispatch-expert`. No task is proposed for `dispatch-expert` now. Each of 4a, 4b, 4c and 5 can be pushed on its own, each on the user's word.
