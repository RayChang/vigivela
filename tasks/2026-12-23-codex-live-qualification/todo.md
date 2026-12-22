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

### Linux, resumed with the fixes (2026-12-23, about 06:59 to 07:03)

A disposable copy of `bugfix/codex-trial-faults` at `25c0d01` (the three fixes; whole suites green at that commit: Linux 1483 pass 0 fail in 282 s, Mac 1458 pass 0 fail in 132 s, both within their time budgets), the gate opened in the copy only, the same state directory and Codex login as day 0.

- **Finding 1 fixed, seen live.** A fresh state directory, `vigivela setup`: the service could not prepare Codex at its start (no wall yet), the wall was set and looked for again, the log said "codex: the qualified executable was prepared", and the same setup listed Codex CLI as a choice.
- **Passive account read before:** `vigivela doctor`, "Codex CLI 0.179.0 is ready, paid for by subscription:plus". It reads the account and the rate-limit window but shows no used percentage, so no quota figure was read before or after; the usage below is the record's.
- **Check 1, a real order: passed.** The order blocked on day 0 was retried: intake on Codex produced a work order naming the registered check (`greeting`), approved by the owner's stand-in at the gate (no policy accepted), worked, checked by the command, closed `succeeded` by the service's review in about 10 s of execution. `hello.txt` holds the line. Usage on `subscription:plus`, model `gpt-6.3-astra`: intake 2026 in / 168 out, work 4252 in (2746 from cache) / 104 out, 6550 tokens; the day-0 intake refused by the provider is on record with unknown usage (it ended before model work).
- **Check 2, a stale token renewed: passed.** With the service stopped, the access token's JWT expiry was set to a minute ago (`stale-token.py` in the session scratchpad; it printed only yes/no: expiry was in the future before, now a minute ago, other fields unchanged, mode 0600 and inode unchanged). A second order ("bye.txt") then ran: after its first call the login file had been replaced (new inode, mode 0600), the access token and the refresh token were both new, and the new access token's expiry was in the future. The order closed `succeeded` after the owner's stand-in judged the one criterion Codex had given to a person (the file is exactly the line); 8501 tokens over 2 calls.
- **Check 3, logout: passed on this machine.** `vigivela logout`, Codex CLI, confirmed: "Vigivela's Codex CLI login is cleared"; the log says "codex logout: signed out"; `auth.json` is gone and `vigivela doctor` says "Vigivela has no usable Codex login." Whether OpenAI revoked the token server-side was not checked independently (no token is left to try).
- Observation: Codex leaves a `tmp/` directory in the login directory with mode 0775 (the service's umask 002); the enclosing directories are 0700, so nothing is exposed.
- The isolated service is stopped; the trial directory is kept until the Mac is done.

### Mac (2026-12-23, about 07:13 to 07:19)

The same commit `25c0d01`, a copy in `~/vigivela-codex-trial/` on the Mac (outside `~/.claude`), the gate opened in the copy only, setup and logout in the visible test pane, the other commands over ssh.

- **Quota, read with `codex-usage.ts` on the owner's own Mac login:** before, 5-hour window 1% used and weekly 69%, the same values and reset times as on Linux (the same account); after the first order, unchanged; after logout, unchanged. The whole Mac round used under one percent of the 5-hour window.
- **Setup and login: passed.** The wall was in force; Codex listed; device sign-in by the owner; the try-out answered in 7 s and Codex became the machine's default.
- **Check 1, a real order: passed.** Work order naming the registered check, approved by the owner's stand-in, closed `succeeded` by the service's review; 6540 tokens over 2 calls (`gpt-6.3-astra`, 2740 from cache).
- **Check 2, a stale token renewed: passed, by the account read.** With the service stopped, the access token's expiry was set to a minute ago (`stale-token.py`, yes/no only: in the future before, a minute ago after, other fields, mode and inode unchanged). The renewal was made by `vigivela doctor`'s passive account read inside the wall (a Codex process the service starts for the `account` operation), before any order call: afterwards the login file was new (new inode, 0600), the access and refresh tokens were both new, and the expiry was in the future. The second order then closed `succeeded` with the renewed login (8501 tokens over 2 calls) after the owner's stand-in judged the one criterion given to a person. Which process renewed the token on Linux was not told apart.
- **Check 3, logout: passed on this machine.** "Vigivela's Codex CLI login is cleared"; `auth.json` gone; `vigivela doctor`: "Vigivela has no usable Codex login."
- **Not a product fault, but a finding.** A service started by a command over ssh could not prepare Codex: the non-interactive ssh `PATH` lacks `~/.local/bin`, where Codex is installed, so the service did not find it and the order waited for the executor ("Codex CLI has not passed the live login and isolation qualification yet."). Started from the test pane, the service prepared Codex. The log says only "the qualified executable could not be prepared", not why; and the waiting reason names the release qualification, which is not the cause.
- The isolated service is stopped. The Mac's git signs commits with gpg, which is not installed there; the throwaway project's one commit was made with signing off for that commit only.

### Next

Both machines passed. For the owner: push the fix branch to `develop`; then whether to open the release gate (`CODEX_NATIVE_RELEASED`), as its own change with the whole suites.

### Earlier next (done)

Fix findings 2 to 4 in the product (and 1 if cheap), red first, on a branch; then resume day 0 from the first order with a copy of that branch. Findings 3 and 4 also need the provider's rules for strict structured output read from its documentation (which keywords it accepts besides `required` and `additionalProperties`).
