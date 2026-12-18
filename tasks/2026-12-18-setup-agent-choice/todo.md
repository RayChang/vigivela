# Setup's choice of the AI, and two lines of `doctor`

Started 2026-12-18 from `develop` at `269be37`, branch `feature/setup-agent-choice`. The user's decisions after step 5 of the first version (`tasks/2026-12-17-live-subscription-runs/todo.md`, "The user's decisions after the rounds"): open item 1 "好", open items 2 and 4 "修".

## What changes

1. **Setup's question "Which AI does the work?"** lists `1 Claude Code`, `2 Codex CLI`, `3 Model API` (the user, 2026-12-17). Codex CLI has no adapter in this version: it is listed as not available yet, and choosing it says so and asks again. Choosing Claude Code asks who pays next; choosing the model API goes straight to its key, as today's second choice under Claude Code does.
2. **Who pays, under a coding agent:** its subscription only; no second question about a key (the user's decision below). The model API's line says that it takes an Anthropic key in this version.
3. **`doctor` with no wall in force named the wrong payer** (open item 2). Cause, read in the code: `unavailableWall` in `src/engine/wall.ts` builds its environment with `walledEnvironment(env)` and drops the `needs`, so `CLAUDE_CONFIG_DIR` (in `CLAUDE_CODE_INHERIT`) is not passed to the probe's `claude auth status`, which then answers from the program's default login in the service's home. The other walls pass `needs` on. Fix: pass `needs` on; a regression test first.
4. **`doctor`'s advice when Claude Code is not logged in** (open item 4): the detail in `probeClaudeCode` (`src/executor/claude-code.ts`) says to log in with `claude` as the service's user, which points at the owner's own login, set aside by D11 of the login renewal. The probe asks with Vigivela's own login, so the advice becomes: Vigivela's own login is missing or has ended; run `vigivela setup` to sign in. The probe's `auth status` writing `.claude.json` into Vigivela's login place is the program's own doing in its own directory: no change, recorded.
5. **The specification** (`docs/vigivela-implementation-spec.md`, Steps of `setup`, item 2, and What `doctor` says of Claude Code), changed with the code, shown to the user before merge.

## The user's decision on the key (2026-12-18)

Asked what "a key" under Claude Code should mean, the user asked whether the model API calls a Claude key, a Codex (OpenAI) key or another provider's key differently, and decided: "如果你背後呼叫的方式是共用的，那使用者選擇 Claude Code 或是 Codex CLI 的時候就直接使用訂閱登入". The answer given: what Vigivela does around the call is shared (the service calls the model itself, outside the wall, the key stays outside, the same tools, records and checks); how it speaks to the model is the provider's own, and only Anthropic's is connected (`src/executor/model-api.ts` through `@anthropic-ai/sdk`; `src/executor/openai-responses.ts` is a client for OpenAI's Responses API with unit tests, not yet wired into an executor). So:

- A coding agent (Claude Code; Codex CLI when it exists) is paid by its subscription's sign-in only: setup no longer asks "a subscription or a key" under it.
- A key is for the model API only, which in this version speaks to Anthropic only; setup says so on its line.
- The user's yes to this reading and to the dispatch table: "好" (2026-12-18).

## Acceptance criteria

1. A setup test drives the three choices: `1` goes to Claude Code's subscription with no question about a key, `2` says Codex CLI is not available in this version and asks again, `3` asks for the model API's key and its line says Anthropic only; the lines are as written in the specification.
2. A test that went red before the fix: with an unavailable wall, the probe is asked with `CLAUDE_CONFIG_DIR` set to Vigivela's login, and `doctor` names no payer from another login.
3. The not-logged-in detail names `vigivela setup` and no longer tells the owner to log in with `claude` as the service's user; a test reads it.
4. `bun run build`, `bun run typecheck` and `bun run test` pass.

## Checklist

- [x] This file, the cause of item 3 read in the code
- [x] The user's answer on the key, the dispatch table approved (2026-12-18)
- [ ] Batch 1: the setup question; `doctor`'s two lines (parallel)
- [ ] Verifier
- [x] Specification written before the workers (Steps of `setup` item 2; What `doctor` says of Claude Code)
- [ ] Specification shown to the user
- [ ] Full suite; merge on the user's word
- [ ] Results

## Working notes

- No live run, no real `claude`, no model call: the tests use the stand-in Claude Code.
- `test/unit/wall.test.ts` lines 184 and 185 are the privacy scan's canary: a change above them moves them; re-check the scan's count after.

## Follow-ups (not this task)

- **The AI SDK as the model API's common layer** (the user, 2026-12-18: "這部分可以直接使用 Vercel AI SDK 來處理嗎？我記得它有提供共用層"). Read in its documentation (ctx7, `/websites/ai-sdk_dev`): provider packages behind one call, tools, structured output, cached-token counts in `usage.inputTokenDetails`, provider settings through `providerOptions`. Points to settle in a trial before any decision: `createAnthropic`'s `apiKey` "defaults to the `ANTHROPIC_API_KEY` environment variable" (a key Vigivela was not given must never be used: pass the key always and test the empty case); the specification reads a tool call strictly from the text the model sent, where a client reads leniently; Anthropic's newest request settings (the refusal fallback, effort) through `providerOptions`; Bun and the compiled executable; size. Proposed as a task after the first version: a new adapter for other providers on the AI SDK that passes the shared contract suite, Claude's own path kept until it is shown no worse. Also Open item 7 of `tasks/2026-12-12-real-executors/todo.md` (which protocol comes next).

## Results
