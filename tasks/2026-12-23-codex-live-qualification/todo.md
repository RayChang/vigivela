# Codex live qualification: a real order, the refresh of a stale login, and logout

The owner's word, 2026-12-23: "先安排做還沒驗證的那三件事" (arrange the three checks not yet made). These are the gates that keep Codex unavailable (`CODEX_NATIVE_RELEASED = false`, `src/executor/codex-launch.ts`; open item 19; `tasks/2026-12-21-codex-executor/todo.md`, "Remaining gates"). Each live step spends the owner's ChatGPT quota or touches a real login, so each starts only on the owner's word.

## Facts the plan rests on

- When Codex decides to refresh a ChatGPT login (`proactive_refresh_reason`, `codex-rs/login/src/auth/manager.rs`, read through Context7 on the repository's main of 2026-12-22): if the access token carries an expiry, it refreshes when that expiry is within a window of now, and nothing else counts; only a token without an expiry falls back to "last refresh more than 8 days ago" (`TOKEN_REFRESH_INTERVAL = 8`). A first draft of this plan said the 8-day bound made a login stale with certainty; that was wrong, and was corrected the same day before anything ran.
- A token the server refuses is refreshed too (`RefreshReason::UnauthorizedRecovery`, same file).
- The owner's word, 2026-12-23: make the token stale by hand instead of waiting, as in the Claude Code trial B2 of 2026-12-17 (`tasks/2026-12-17-claude-login-renewal/todo.md`). Only the access token's expiry is set to a minute ago; the refresh token and every other field stay; nothing is printed; the other fields and the file's mode are checked equal afterwards. The difference from a natural expiry: the trigger is the edited time, not the server's; the refresh that follows is the same.
- Both machines run `codex-cli 0.179.0` (checked 2026-12-23), the version the launch policy pins.
- The two independent qualification logins of 2026-12-22 (`~/.local/state/vigivela-codex-qualification-*` on each machine) are untouched since 2026-12-22 05:2x (file times only).
- The release gate stays closed in the repository. The trials run a disposable copy of `develop` with the gate open, in an isolated state directory with its own service and socket, never the owner's own Vigivela service or state.

## Plan

On Linux, then on the Mac, each machine in one sitting, on the owner's word:
1. Disposable copy of `develop` (`6db13c7`) with `CODEX_NATIVE_RELEASED = true`; build; an isolated state directory; a throwaway git project with one small task and one command check; the basic policy without an evaluator, to keep model calls few.
2. `vigivela login`, Codex, through the production path: the owner enters the device code in a browser (the command runs in a Herdr pane the owner can see).
3. A passive quota read before; one real small order on Codex to its closure; a passive quota read after. Record the outcome, the calls, the usage and the quota used.
4. Stop the isolated service. Set the access token's expiry to a minute ago (above).
5. A second small order: the service's managed refresh inside its wall (`auth.openai.com`, `chatgpt.com`). Record that the login file was replaced and its token's expiry is in the future (yes or no only), and the order's outcome.
6. `vigivela logout`, Codex: the login is ended; a passive account read afterwards is refused.

After both machines pass: a proposal to open the release gate, with the whole suites, for the owner's decision.

Not in this plan, for the owner later: ending the two qualification logins of 2026-12-22 (still valid at OpenAI until revoked).

## Results

### Day 0 on Linux (2026-12-23, about 06:20 to 06:35)

Before the trial, at the owner's word, the two Vigivela services left from the live runs of 2026-12-17 (Mac) and 2026-12-19 (Linux) were stopped with their own builds' `service stop`; neither machine starts one by itself (no systemd unit, no LaunchAgent).

Set up: `develop` at `6db13c7` by `git archive` into `~/vigivela-codex-trial/` (outside `~/.claude`, which the Codex login may not overlap), `node_modules` copied, the gate opened in the copy only, built; a wrapper sets `XDG_STATE_HOME` and `XDG_RUNTIME_DIR` to the trial's own directories.

- **Login, production path: passed.** `vigivela setup`, Codex, device sign-in by the owner in a browser; "signed in for Vigivela; the login is kept at <trial>/state/vigivela-codex/login".
- **Finding 1, a service started before the wall is set leaves Codex unavailable.** The service prepares the Codex executable once, at start, through the wall; the wall was not yet set (socat outside what it shows), so "codex: the qualified executable could not be prepared", and setup listed Codex as "not available" after the wall was set and looked for again. A restart of the service mended it.
- **Finding 2, every failure is told as "Codex did not return a verified result."** `CodexAdapter.call` (`src/executor/codex.ts`) replaces each specific reason of the protocol (an unexpected message, a refused request, a turn that did not complete, with Codex's own error) with that one sentence; neither the try-out record nor the log keeps the reason. The diagnosis needed a reason added in the copy.
- **Finding 3, Codex 0.179.0 sends `turn/moderationMetadata` during a turn.** A notification bound to the thread and turn, holding the provider's moderation flags of the prompt; `runTurn` (`src/executor/codex-protocol.ts`) knows no such method and fails the turn. Accepting it in the copy (beside `turn/plan/updated`), the try-out answered: 78 input and 15 output tokens, 7.0 s. The three try-outs before it (one from the interactive setup, two from the copy with reasons added) record no usage; their prompts reached the provider's moderation, so a little may have been spent unrecorded.
- **Finding 4, OpenAI refuses five of the seven answer formats Codex is given.** The first real order blocked at intake: "Invalid schema for response_format 'codex_output_schema': ... 'required' is required to be supplied and to be an array including every key in properties. Missing 'proposal'" (HTTP 400, `invalid_json_schema`), before any model work. A check of each schema (every property required, every object closed): INTAKE_SCHEMA, WORK_SCHEMA, JUDGE_COMMANDS_SCHEMA and the roles negotiate and resolve fail; judge and arbitrate pass; the try-out's passes. So no real order can run on Codex today. The fixture-based tests could not show it: the stand-in does not hold a schema to the provider's rules.
- Stopped there: going on would test changes made in the copy, not the product. The trial directory, its Codex login and the blocked order are kept for the resumption; the isolated service is stopped.

### Next

Fix findings 2 to 4 in the product (and 1 if cheap), red first, on a branch; then resume day 0 from the first order with a copy of that branch. Findings 3 and 4 also need the provider's rules for strict structured output read from its documentation (which keywords it accepts besides `required` and `additionalProperties`).
