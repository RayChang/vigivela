# Codex live qualification: a real order, the refresh of a stale login, and logout

The owner's word, 2026-12-23: "先安排做還沒驗證的那三件事" (arrange the three checks not yet made). These are the gates that keep Codex unavailable (`CODEX_NATIVE_RELEASED = false`, `src/executor/codex-launch.ts`; open item 19; `tasks/2026-12-21-codex-executor/todo.md`, "Remaining gates"). Each live step spends the owner's ChatGPT quota or touches a real login, so each starts only on the owner's word.

## Facts the plan rests on

- Codex refreshes a ChatGPT login when its access token is within a window of its expiry, or else when the last refresh is more than 8 days old (`proactive_refresh_reason`, `codex-rs/login/src/auth/manager.rs`, `TOKEN_REFRESH_INTERVAL = 8`, read through Context7 on the repository's main of 2026-12-22). The token's own expiry is inside the login file, which is not read; the 8-day bound makes a login stale with certainty without reading it.
- Any call with a login refreshes it if it is stale. A login meant to show the refresh after natural staleness is therefore left untouched until then: no order, no account read, no service running with it.
- Logout ends the login, so it comes after the refresh.
- Both machines run `codex-cli 0.179.0` (checked 2026-12-23), the version the launch policy pins.
- The two independent qualification logins of 2026-12-22 (`~/.local/state/vigivela-codex-qualification-*` on each machine) are untouched since 2026-12-22 05:2x (file times only).
- The release gate stays closed in the repository. The trials run a disposable copy of `develop` with the gate open, in an isolated state directory with its own service and socket, never the owner's own Vigivela service or state.

## Plan

Day 0, on Linux, then on the Mac, each on the owner's word:
1. Disposable copy of `develop` (`6db13c7`) with `CODEX_NATIVE_RELEASED = true`; build; an isolated state directory; a throwaway git project with one small task and one command check; the basic policy without an evaluator, to keep model calls few.
2. `vigivela login`, Codex, through the production path: the owner enters the device code in a browser (the command runs in a Herdr pane the owner can see).
3. A passive quota read before; one real small order on Codex to its closure; a passive quota read after. Record the outcome, the calls, the usage and the quota used.
4. Stop the isolated service. Leave the login untouched.

Day 8 (from the day-0 login time, about 2026-12-31), each machine, on the owner's word:
5. One more small order with the untouched login: the service's managed refresh after natural staleness, inside its wall (`auth.openai.com`, `chatgpt.com`). Record that the login file was replaced (file metadata only) and the order's outcome.
6. `vigivela logout`, Codex: the login is ended; a passive account read afterwards is refused.

After both machines pass: a proposal to open the release gate, with the whole suites, for the owner's decision.

Not in this plan, for the owner later: ending the two qualification logins of 2026-12-22 (still valid at OpenAI until revoked).

## Results

(none yet)
