# Dispatch table: stage 5, judging roles

Second table, written on 2026-12-14 after slice 1. The first table kept every task in the main session, because the slices form one dependency chain. The user then asked to delegate as much as possible, to spend fewer tokens in the main session (decision J20 in `todo.md`). This table replaces the first from slice 2 on.

Status: **approved by the user on 2026-12-14**, with the Opus retry described under the table.

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Slice 1: the roles at the boundary | main session (done, `9ab0a76`) | lead / Fable | — | done | — | `bun run test`: 374 pass, 0 fail |
| 2 | The specification of each slice, before its worker starts: decisions, recorded sentences, the behaviours a drill must show ("Slice notes" in `todo.md`) | main session | lead / Fable | — | main | `tasks/2026-12-14-judging-roles/todo.md` | — |
| 3 | Slice 2: the resolver at `unblock`, the budget extension | `dispatch-implementer` | scoped / Sonnet | medium | 1 | `src/core/contracts.ts`, `src/project/policy-file.ts`, `src/store/policy.ts`, `src/store/roles.ts`, `src/engine/`, `src/executor/`, `src/service/`, `test/` | `bun run typecheck`; `bun run build`; `bun test test/unit test/integration/drill-resolver.test.ts test/integration/drill-ladder.test.ts test/integration/drill-policy.test.ts` |
| 4 | Slice 4: the contract before work (`negotiate`); built before slice 3 (J22) | `dispatch-implementer` | scoped / Sonnet | medium | 2 | `src/`, `test/` | typecheck, build, the slice's drill and the unit tests |
| 5 | Slice 3: the evaluator judges at `accept` | `dispatch-implementer` | scoped / Sonnet | medium | 3 | `src/`, `test/` | as row 4 |
| 6 | Slice 5: the arbiter at `change` | `dispatch-implementer` | scoped / Sonnet | medium | 4 | `src/`, `test/` | as row 4 |
| 7 | Slice 6: holdout checks | `dispatch-implementer` | scoped / Sonnet | medium | 5 | `src/`, `test/` | as row 4 |
| 8 | Slice 7, in two parts, one after the other: (a) canary cases, `vigivela canaries`, the conditions on the `accept` gate; (b) the sampled audit, `vigivela audits`, a missed defect holds the gate | `dispatch-implementer` | scoped / Sonnet | medium | 6 | `src/`, `test/` | as row 4 |
| 9 | Slice 8: the `clarify` gate | `dispatch-implementer` | scoped / Sonnet | medium | 7 | `src/`, `test/` | as row 4 |
| 10 | Slice 9: the roles of the real executors, with stand-ins | `dispatch-implementer` | scoped / Sonnet | medium | 8 | `src/executor/`, `src/service/`, `test/` | as row 4 |
| 11 | Slice 10: output, spec and plan text, contract tests of every new shape | `dispatch-implementer` | scoped / Sonnet | medium | 9 | `src/`, `test/`, `docs/vigivela-implementation-spec.md`, `docs/vigivela-implementation-plan.md` | as row 4 |
| 12 | Verification of each of rows 3 to 11, right after it: every acceptance command again, the whole suite, and for each behaviour of the slice notes the `path:line` of the assertion that proves it; the diff read line by line | `dispatch-verifier` (never the worker that wrote it) | scoped / Sonnet | medium | after each | none | `bun run typecheck`; `bun run test`; `VERDICT: PASS` |
| 13 | Mutation checks of the new rules: break a rule, see a test fail, restore it | `dispatch-implementer` | scoped / Sonnet | medium | 10 | none kept (every mutation restored) | a table of mutation → failing test; `git status --short` shows no change |
| 14 | Verification of the stage against the 17 acceptance criteria of `todo.md` | `dispatch-verifier` | scoped / Sonnet | medium | 11 | none | `bun run build`; `bun run typecheck`; `bun run test`; `VERDICT: PASS` |
| 15 | Reading for the main session where a long file or log must be summarized | `dispatch-scout` | chore / Haiku | default | any | none | — |
| 16 | A look at the risky parts of each slice (what a role is told, `shadow`, the gates), privacy scans, commits, KB capture, Results | main session | lead / Fable | — | main | `tasks/`, `kb/` | scan reports "canary hits: 2"; KB lint |

- **Splitting.** By the skill's own rule a single dependency chain stays in the main session. The user asked to delegate, so each slice goes to one implementer, one after another. No two workers edit at the same time: they share one working tree and one built executable, and a build by one would invalidate the test run of the other.
- **`dispatch-expert`.** None proposed. When a slice fails verification, the skill's steps are: the same worker once more at effort `high` with the defects; then the main session. Proposed between the two, for the user to approve with this table: one further try with the implementer on Opus, which costs twice Sonnet and half of the main session.
- **Not routed.** Nothing. Slices 3 to 10 have no drill yet: the main session writes the behaviours of each into the slice notes, the implementer writes the drill from them, and the verifier checks that each behaviour has an assertion.
- **Live checks.** No worker runs a live script, a real model or the installed agent. Every drill uses the scripted executor.
- **Retries so far.** Slice 2: the first verification found one latent fault and nine specified behaviours with no test (every command passed). Re-dispatched once at effort `high` with the defects, as the skill says. Slice 4: the first verification found two specified behaviours with no test and three untyped values in the drill (every command passed); re-dispatched once at `high`, tests only. Slice 3: the lead's reading of the report asked for two corrections before verification (a refusal sentence that was no longer true; an evaluator's `deny` listed as referred), and the worker making them found the report written before the conclusion (fixed red first). The first verification then found one specified behaviour with no test and a leak in the policy view that dated from stage 4 (J24); re-dispatched once at `high`.
