# One sitting with the real Claude Code: usage fields, correction run, streaming, schema pattern

Item E5 of `tasks/2026-12-18-mechanism-improvements/plan.md`. Branch `test/live-usage-check` from `develop` at `a3a77e7`. The user agreed on 2026-12-19 ("Go") to two things in this order: the whole suite on the Mac, then, when it passes, these four checks on their subscription, estimated at 100 000 to 200 000 tokens with cached input counted.

## Questions

1. What does the real program write into `modelUsage`, `num_turns`, `duration_ms` and `subtype`, and is the order's total, taken from `usage`, lower than what the models add up to (Open item 1 of `tasks/2026-12-19-usage-record/todo.md`)?
2. Does the correction run mend a refused answer, and is the usage of both runs kept?
3. Does `stream-json` with `--json-schema` still give the checked answer in the last event? (E3 rests on it.)
4. Does the program's check of the answer accept a `pattern`, and hold the model to it?

## Checklist

- [x] The whole suite on the Mac at `a3a77e7`: the plan asks for Linux and a Mac before a merge, and the usage record and the masking fix were merged on Linux alone
- [x] `scripts/live-claude-code.ts` records the new fields of every call, and `--misnamed-check` brings about the pilot's fault; a dry test against the stand-in
- [x] `probe.ts` for questions 3 and 4, tried against a stub
- [x] The four checks, each once
- [x] The answers written down; what follows from them is below, for the user to decide
- [ ] Ask before merging

## Rules of the sitting

- Each check runs once. One that does not bring about what it looks for is recorded as such and not tried again without the user's word.
- The login is Vigivela's own, named by `VIGIVELA_CLAUDE_LOGIN_DIR`; its file is never opened. The orders run in a service and a project of their own in a temporary directory, behind the sandbox runtime wall.
- Nothing of the login, the plan or a path of the machine goes into a record.

## Results

### The Mac, 2026-12-19, at `a3a77e7`

`bun run build`, `bun run typecheck` and `bun run test` in a detached checkout, run over SSH: 1188 pass, 49 skip, 0 fail, 1237 tests in 102 files, 20 minutes; checkpointer conformance: same results as MemorySaver. The skips read were those of bubblewrap and of other Linux-only cases. So the usage record and the masking fix have now run on both systems, after their merge and not before it as the plan asks.

### The four checks, 2026-12-19, 13:57 to 13:58 UTC, Linux, Claude Code 2.1.353

Each ran once. 65 988 tokens in all with cached input counted, against an estimate of 100 000 to 200 000. Records: `live/order.json`, `live/correction.json`, `live/probes.json` (the expiry time of the login, which the program puts into its result, was taken out of the last).

| Run | Tokens | Added up from its models | Turns | Duration | End |
|---|---|---|---|---|---|
| Order, intake | 14 038 | 14 038 | 3 | 7.9 s | success |
| Order, work | 25 531 | 25 531 | 5 | 4.9 s | success |
| Misnamed check, intake | 14 653 | 14 653 | 4 | 9.1 s | success |
| Misnamed check, correction | 5 444 | 5 444 | 2 | 7.1 s | success |
| Probe, streaming | 3 066 | 3 066 | 2 | 1.4 s | success |
| Probe, pattern | 3 256 | 3 256 | 2 | 2.5 s | success |

1. **The fields are what the specification took them to be, and no total was too low.** `modelUsage` has one entry per model with `inputTokens`, `outputTokens`, `cacheReadInputTokens` and `cacheCreationInputTokens`. In all six runs it named one model and added up to exactly what `usage` gives. The program used no second model of its own here. These runs were small: a long run, which may be compacted or use a smaller model inside, was not seen.
2. **The correction run works with the real program.** The first answer named `check:total`, the service refused it with `proposal.criteria[0].check.name must be the name of a registered check`, the second run gave the same proposal with `total`, and it became the order's proposal. Both runs are on record with their usage, and the refused answer is kept and shown by `vigivela status`.
3. **`stream-json` works with `--json-schema`.** Five events: `system/init`, the assistant's message, `rate_limit_event`, the tool result, and `result/success`, which carries `structured_output`, `usage` and `modelUsage` as the `json` format does. The first came after 1.0 s, the last after 2.3 s.
4. **A `pattern` is accepted, and the model kept to it.** Asked in so many words for `check:total`, it answered `total` and gave the pattern as the reason. It did so in its first message, so whether the program would send back an answer that breaks the pattern was not seen.

Also seen: `modelUsage` gives each model a `canonicalModel` and a `provider`, which would settle the differing names of one model (Open item 3 of the usage record) without a table of our own.

### The script, after the sitting

A verifier that did not write it found the records and the figures above right, and one fault in `--misnamed-check`: an order that came to no proposal, with no answer refused, was recorded as "the first answer was in shape" and passed. It also took the mending of any fault for the one asked for. Both are fixed, the first seen red. Neither touches the run above: there the refusal named the check, and the corrected answer became the proposal.

The dry test then failed on the Mac, all of it, where it had passed on Linux. Its temporary directory made the path of the service's socket too long there, which is a lesson already on record (`kb/wiki/lessons/judging-roles.md`) and was not followed. It also showed an older fault of `scripts/live-claude-code.ts` and `scripts/live-model-api.ts`: where the service does not start, the script waited for an end that had already come and wrote no record. Both scripts are fixed; the first has a test, seen red on Linux. The second has the same lines and no test of its own for this. The helper for a short directory is now shared (`test/helpers/harness.ts`).

A second verifier checked both fixes: PASS, no defects. With either fix put back to its old text, the test for it failed. It read the block in `scripts/live-model-api.ts` and did not run it. Left as they were, both older than this task: the two scripts wait without a limit for a service that ignores SIGTERM, and they do not handle a service that cannot be spawned at all (`scripts/live-claude-code.ts`, `scripts/live-model-api.ts`; deferred, since they are run by hand and watched).

### The whole suite at `7254970`, 2026-12-19

`bun run build`, `bun run typecheck` and `bun run test`, on both systems at the same time; checkpointer conformance on both: same results as MemorySaver. Nothing under `src/` differs from `a3a77e7`.

| System | Pass | Skip | Fail | Tests | Duration |
|---|---|---|---|---|---|
| Linux | 1217 | 25 | 0 | 1242 in 103 files | 35 min |
| Mac | 1193 | 49 | 0 | 1242 in 103 files | 19 min |

On the Mac the five changed files of `scripts/` and `test/` were copied over the checkout of `a3a77e7`; their checksums were the same on both machines.

### What follows, for the user to decide

- **The order's total stays as it is.** Both figures are recorded with every call, so a difference in a later, longer order shows itself in its report.
- **The pattern for check names goes into the schema of a proposal**, so that the pilot's fault is prevented in the first run and the correction run stays as the backstop. Small. Both executors share the schema. The documentation of the model API (structured outputs, read 2026-12-19) accepts simple patterns with character classes and `*`, `+`, `?`, and says that `{n,m}` with a large range may be refused with a 400. `CHECK_NAME` ends in `{0,63}`, so the schema gets its characters only (`^[a-z0-9][a-z0-9._-]*$`) and the service goes on checking the length. The model API itself was not called.
- **E3, progress while Claude Code works, can be built** as planned; it changes a sentence of the maintained specification (Open item 14 of the plan).
