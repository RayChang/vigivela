# Codex live faults (2026-12-23)

Day 0 of the Codex live qualification on Linux (`tasks/2026-12-23-codex-live-qualification/todo.md`, Results) found four faults that the stand-in Codex could not show. No real order can run on Codex until they are fixed. Codex stays switched off in the release (`CODEX_NATIVE_RELEASED = false`) throughout; nobody is affected today.

Owner's word (2026-12-23): "好，開分支修，照分工表派工". Branch `bugfix/codex-trial-faults`, from `chore/test-suite-guards` at `9176c8d` (develop `6db13c7` plus four local docs commits), in the session's own worktree: the harness keeps this session and its workers to that worktree, so a worktree of its own (first tried as `bugfix/codex-live-faults`) could not be written by the workers and was left untouched for the owner to remove.

## Facts the fixes rest on

- **OpenAI strict structured output** (developers.openai.com/api/docs/guides/structured-outputs, read through ctx7 on 2026-12-23): every property is listed in `required`; an optional value stays required and allows `null` (`"type": ["string", "null"]`, and `null` added to an `enum`); `additionalProperties: false` on every object; the root is an object, never `anyOf`; at most 5000 properties and 10 levels of nesting; `allOf`, `not`, `dependentRequired`, `dependentSchemas`, `if`/`then`/`else` are refused. `pattern` is accepted (refused only for fine-tuned models).
- The schemas Codex is given use only `type`, `properties`, `required`, `additionalProperties`, `enum`, `items` and `pattern`, all objects are closed, the roots are objects, the depth is at most 4. The one rule they break: optional properties. INTAKE_SCHEMA, WORK_SCHEMA, JUDGE_COMMANDS_SCHEMA and the roles negotiate and resolve have them; judge, arbitrate and the try-out's schema do not.
- **Codex 0.179.0 notifications**, from `codex app-server generate-json-schema` of the pinned binary (88 kinds). Besides those `runTurn` knows, these may come during a plain turn, each carrying `threadId` and `turnId`: `turn/moderationMetadata` (seen live), `model/safetyBuffering/updated`, `model/verification`, `modelProvider/authRecoveryStarted`, `modelProvider/authRecoveryCompleted` (a login renewal during the turn: the stale-token check of the qualification will meet them), `thread/compacted` (deprecated twin of the `contextCompaction` item) and `model/rerouted` (`fromModel`, `toModel`, `reason`).
- **Failure reasons.** Claude Code's adapter keeps the provider's words in a failure, masked (`src/executor/masking.ts`) and shortened (`short`, `DETAIL_CHARS` in `src/executor/claude-code.ts`); Codex's adapter replaces every reason with "Codex did not return a verified result."
- **Preparing Codex.** `src/service/server.ts` stages the Codex executable once at start (`stageNativeCodexPolicy` needs the sandbox-runtime wall); a failure is final until the service restarts, also after the wall is looked for again and is in force. On a new machine this is the usual order: the first `vigivela setup` starts the service, then sets the wall up.

## Decisions

- Optional fields are converted for Codex only, at the adapter, and the answer is converted back before the shared readers see it: a `null` that stands for an absent optional property is removed. The schemas shared with Claude Code and the model API do not change. Reason: the readers and the other executors stay as they are, and the conversion is lossless as long as no optional property itself accepts `null` (a test holds that).
- The stand-in Codex holds a schema to the provider's rule and answers as strict output does (every key present, `null` where unused). Reason: this fault passed every test because the stand-in accepted what the provider refuses.
- `model/rerouted`: the model that worked is recorded; where the owner named a model and the turn moved to another, the call fails as billing, the rule `thread/start` already applies.
- Workers run one after another, not in parallel: they share one working tree, its build and its drills.

## Checklist

- [x] T1 strict answer formats for Codex, stand-in made strict (red first)
- [x] T2 notifications of 0.179.0 and kept failure reasons (red first)
- [x] T3 the service prepares Codex again after the wall is looked for again (red first)
- [x] Lessons captured in the KB (`kb/wiki/lessons/real-executors.md`, four entries)
- [x] Whole suite on Linux and on the Mac, budget green on both (at `25c0d01`: Linux 1483 pass 0 fail, 282 s, budget 278.6 s of 350.7 s; Mac 1458 pass 0 fail, 132 s, budget 129.9 s of 156.3 s)
- [x] Day 0 resumed on Linux with a copy of this branch: one small order, stale token, logout (all passed; `tasks/2026-12-23-codex-live-qualification/todo.md`)
- [x] The same on the Mac (all passed, 2026-12-23 07:13 to 07:19)
- [x] T4 name why Codex cannot be used (the owner's word, 2026-12-23: "先把剛才那個「原因沒寫清楚」修好"), red first:
  - the holder keeps the reason of a failed preparation and tells whether the gate is closed;
  - a service that cannot find the program says so in Claude Code's words ("not on the PATH of the service") with the remedy;
  - the log line, `login.show`'s reason (and with it doctor, an order's waiting reason and `config executor`) carry that reason; the release gate's sentence stays for a closed gate only, checked first;
  - setup's and login's choice lists say "not available in this version" only for a closed gate, otherwise "cannot be used now" and the reason;
  - a wrong version names the found and the qualified version.
  - found live after the first review: `ExecutorRegistry.connections()` reported Codex only while it was usable, so doctor and `config executor` still fell back to the gate's sentence; now Codex is reported, with its reason, whenever the gate is open.

## Acceptance

- Every schema Codex is given, as sent, has all properties required, every object closed and no refused keyword; each answer converted back equals what the original schema describes (unit test).
- The stand-in refuses a non-strict schema the way the provider does, so `drill-codex` goes red on `9176c8d` and green after T1.
- A turn with `turn/moderationMetadata` and the other notifications above completes (unit test, red on `9176c8d`); a failed turn's record names the provider's reason, masked and shortened.
- A service whose wall was not in force at start offers Codex after the wall is looked for again, without a restart (unit test of the preparation, red on `9176c8d`).
- `bun run build`, `bun run typecheck`, `bun run test` green on Linux and the Mac.

## Follow-ups

- `masked()` (`src/executor/masking.ts`) hides `Bearer` tokens, `sk-` keys and addresses, but not a bare JWT or other opaque token; a provider error that echoed one would pass into a record. Shared with Claude Code's adapter, not introduced here (verifier remark on T2).
- `selectCodexPolicy` (`src/executor/codex-launch.ts`) is now used only by its own unit test; the holder does the same selection. Remove both together (T3 verifier remark).
- `CodexPolicyHolder` does not guard a prepare still in flight when `release` runs; unreachable in the service (stop waits for every answer first), cheap to harden. A retry after a wall look may hold the service up to 5 s (`spawnSync` of `codex --version`), once per look and only while none is held.
- `short` and its 600-character bound now exist in `claude-code.ts`, `model-api.ts` and `codex-protocol.ts`; one shared helper would keep them equal.

## Results

- **T1 (2026-12-23).** `src/executor/codex-schema.ts` (`strict`, `relaxed`); `CodexExecutor.call` sends `strict(schema)` and returns `relaxed(answer, schema)`; the stand-in refuses a non-strict schema with the provider's words and answers with every key. Red: on `9176c8d` with the new stand-in, `drill-codex` 0 pass 2 fail (timeouts); the same base with only the stand-in's strictness check off, 2 pass 0 fail, so the red is the refusal. Green: `bun run typecheck` pass; `test/unit/codex.test.ts` 11 pass; `drill-codex` 2 pass. Verifier: PASS, no defects; remarks: the unit check does not descend into `anyOf` (no schema has one) and an `enum` without a `type` takes the `anyOf` branch (valid).
- **T2 (2026-12-23).** `runTurn` accepts the six informational notifications of 0.179.0, bound to the turn's thread and turn; `model/rerouted` records the new model and fails as billing when the owner named another; every failure keeps a reason Vigivela wrote (`CodexFault`), the provider's words masked and cut at 600 characters, the method only for an unexpected message, fixed sentences for stopped, timed out and foreign errors. The stand-in sends `turn/moderationMetadata`. Red: the two new unit tests failed on the old code; on `0e22d79` with the new stand-in `drill-codex` 0 pass 2 fail, and 2 pass with only that notification removed. A first verifier FAILED it on test gaps (the catch of `CodexExecutor.call`; a non-string or over-long `toModel`); a second worker (high effort) added tests for both and showed each fails when its behaviour is broken. Second verifier: PASS, no defects. `test/unit/codex.test.ts` 15 pass, `drill-codex` 2 pass, typecheck pass.
- **T3 (2026-12-23).** `CodexPolicyHolder` (`src/executor/codex-launch.ts`) holds the prepared Codex executable: prepare once, try again only while none is held, one attempt shared, release once. `CodexAccount` reads the policy through it; `server.ts` prepares at start as before and again after each look for the wall while none is held, and releases through it. Red: the new unit tests could not load (the class did not exist). Green: typecheck pass; `codex-launch` and `codex` unit tests 25 pass; `drill-codex` 2 pass. Verifier: PASS, no defects; it traced the live flow (setup sets the wall, looks for it again, lists the executors) and found Codex listed in the same run (`src/cli/setup.ts:226-228`, `src/service/server.ts:796-806`, `src/service/codex-account.ts:72`); no test drives the server wiring.
- **T4 (2026-12-23).** The holder keeps why preparing failed (Vigivela's own sentence, a system error by its code only, at most 400 characters) and whether the gate is closed; `codexUnusableReason` (`src/service/codex-account.ts`) gives the first cause, the gate's sentence only for a closed gate; `codexChoice` (`src/cli/codex-choice.ts`) words setup's and login's choice; the service says "Codex CLI (the program "codex") is not on the PATH of the service." with the remedy and logs every failed preparation with its reason; a wrong version names both versions; `connections()` reports Codex whenever the gate is open. Red first: the holder tests and the version message 4 failing on the old source, `codex.test.ts` not loading, and the registry test failing with the old `connections()` line. Main session wrote it (one task, no split); two fresh-context verifiers: PASS (the first missed the `connections()` gap and misstated a test; the second traced each consumer case by case). Live on the Mac with a copy of the gate-open trial build and a service started over ssh: the log, a waiting order, doctor outside and inside the project, `config executor codex-cli` and login's choice all name the cause; no model call. Commands: `bun run typecheck` ok; `bun test test/unit/executors.test.ts test/unit/codex.test.ts test/unit/codex-launch.test.ts` 33 pass; `bun test --timeout 30000` doctor, drill-codex, drill-claude-login-exchange, setup and executors: 62 pass, 0 fail. The whole suites on both machines follow.
