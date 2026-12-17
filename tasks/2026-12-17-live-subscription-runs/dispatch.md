# Dispatch table: step 5 of the first version, the scripts

Proposed 2026-12-17; approved by the user the same day ("好", after the table was explained in plain words). The plan is `todo.md` in this folder, section "The scripts".

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Extend the live drill of the roles for Claude Code on a subscription: `--executor`, `--policy basic`, scenario `fail` with `return`, the canary run, `--rounds`/`--every`, renewals and its own checks in the record; the header says how to run it | `dispatch-implementer` | default (sonnet) | high | 1 | `scripts/live-roles.ts`, `test/integration/live-roles-dry.test.ts`, and `test/helpers/fake-claude.ts` only if the stand-in lacks a turn the dry test needs | `bun run build`; `bun run typecheck`; `bun test --timeout 120000 test/integration/live-roles-dry.test.ts test/integration/live-script.test.ts` (the model API cases unchanged and passing); the new dry cases red before the script change |
| 2 | Verify task 1 in a fresh context, against `todo.md` and the code | `dispatch-verifier` | default (sonnet) | — | after 1 | none | the acceptance of task 1, plus the whole suite (`bun run test`) |
| 3 | The dry test on the Mac, from a bundle | the Mac's Claude (Herdr) | — | — | after 2 | none | `bun test` of the two files above under `caffeinate -is`, JUnit report |
| main | The rounds' runbook in `todo.md`, the review of task 1's diff, the commits | main session | — | — | between | `tasks/2026-12-17-live-subscription-runs/` | — |

One worker, not a split: the changes sit in one script and its test. No live script, model call, real `claude`, real login directory or `~/vigivela-live-test` for any worker; briefs forbid `pgrep -f` loops and leaving timers or monitors running.
