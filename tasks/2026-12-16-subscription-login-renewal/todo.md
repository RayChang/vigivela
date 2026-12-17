# Keeping the walled agent's subscription login alive

Step 1 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"). Started 2026-12-16 on branch `docs/first-version-plan`; the build gets a branch of its own once the trial below has settled the unknowns.

## Decision

The user, 2026-12-16, taking the recommendation ("這三件事可以採取你的建議"): way (a) of Open item 2 of `tasks/2026-12-14-default-wall-and-agent-login/todo.md`. The unmodified Claude Code renews its login before an order, in a narrow wall of its own: the renewal host only, the login's directory writable, the keychain closed. Vigivela never reads, copies or passes on the login. A trial on the user's Mac with their login comes first, on their word at that time.

## Checklist

- [x] What the documentation says (below)
- [x] Trial 1 on the user's Mac, 2026-12-16: `claude auth status` does not renew (below)
- [x] Trial 2, 2026-12-16: a call naming a model that does not exist renews the login at no cost (below)
- [ ] Trial 3 on 2026-12-17 (allowed, D8 of the first version): the same renewal with its side effects turned off and its lock writable, a day later (done, below), then the live drill once (waits for the user's word in the Mac's pane)
- [ ] The design of the renewal call, with acceptance criteria
- [ ] Built with drills (stand-in program), on Linux and on a Mac
- [ ] A day-long live run on the Mac with no person signing in (step 5 of the first version)

## What the documentation says (2026-12-16)

Read from code.claude.com and the Claude Code changelog by a subagent; quotes as it gave them.

- **Where the login is.** "On macOS, credentials are stored in the encrypted macOS Keychain." "On Linux, credentials are stored in `~/.claude/.credentials.json` with file mode `0600`." "When the Keychain rejects the write, such as when it's locked in an SSH session, Claude Code stores your login in `~/.claude/.credentials.json` … instead." With `CLAUDE_CONFIG_DIR`, the file lies in that directory "and keys the macOS Keychain entry to that directory too" (authentication page, "Credential management"). A way to make a Mac keep the login in a file: not documented beyond that fallback.
- **Renewal.** The access token's lifetime and the renewal host are not documented. "Parallel sessions on one machine share a saved login and coordinate its renewal so that only one process refreshes the token at a time" (troubleshooting page). "Using Claude Code doesn't extend the login"; `claude auth status --text` shows when it ends. For the variable `CLAUDE_CODE_OAUTH_REFRESH_TOKEN`: "A refresh token works once, because the exchange replaces it" (environment variables page). Rotation of a stored login's refresh token is not documented; this sentence makes it likely.
- **A command that renews without work for the model.** Not documented. `claude auth status` reports `loggedIn`, `authMethod` and `loginExpiresAt`; the changelog has "Fixed `claude auth status` exiting before a slow token refresh was saved", which suggests that it can renew. `claude doctor` is "read-only installation and settings diagnostics"; whether it uses the network is not documented.
- **Another program.** "If you run a program other than Claude Code that can use your saved login … quit it and run `/login`." The terms: "developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow" (legal and compliance page). Way (a) starts Claude Code itself, which renews its own login with its own lock; Vigivela neither reads nor holds it.

What the Mac trial of 2026-12-15 already showed: the adapter's probe (`claude auth status --json`, run outside the wall with the keychain open, against the directory of the Vigivela login) said "ready" while the access token had run out, and the login file was unchanged in size and time afterwards. So either `auth status` does not renew a token that ran out, or it renewed it into the keychain, which the walled agent does not see. The trial below tells them apart.

A probe on this server with a made-up expired login in a scratch directory (no real login, all network held at a local logging proxy), to see whether `auth status` tries to renew, was refused by the permission check on 2026-12-16 and was not tried another way.

## The trial on the Mac (allowed by the user on 2026-12-16, D6 of the first version)

With the login directory made on 2026-12-14 (its access token has run out; the login itself should last about four weeks from that sign-in):

1. Note the login file's size and time (never its content).
2. Run `claude auth status --json` once in the narrow wall: the renewal host only, the login's directory writable, the keychain and the authorization service closed. Note whether a keychain dialog came up, the exit status, and the file's size and time.
3. If the file changed: run `scripts/live-claude-code.ts --wall srt` once (one small order on the subscription, about 40,000 tokens). It shows whether the renewed login works behind the wall.
4. Repeat step 2 the next day, and compare the file's size and time again: a renewal that rewrites the file each day is what way (a) needs.

What each outcome means: a changed file and a working order settle unknowns 1 and 3 in way (a)'s favour; an unchanged file means `auth status` does not renew, and the next candidate is a minimal `-p` call in the same narrow wall (it spends a little of the plan); a keychain dialog means unknown 2 must be solved before any of this goes into `setup`.

## Guards added before the trial

The sign-in of 2026-12-14 brought up a keychain dialog with "Reset To Defaults" (`tasks/2026-12-14-default-wall-and-agent-login/todo.md`, step 1). A renewal writes the login as a sign-in does, so the narrow wall also closes the authorization services and refuses every write under `~/Library/Keychains` (a reset then has nothing it can rename), and is tested without the login before it is used. If a dialog still comes up, nobody presses anything but "Cancel"; the Mac's Claude stops its own process and reports.

## What trial 1 showed (2026-12-16)

Run by the Mac's Claude in the Vigivela pane, which the user confirmed there; reported through Herdr. Claude Code 2.1.348 (updated by itself that day); the program still names `https://platform.claude.com/v1/oauth/token` for renewal.

- **The narrow wall it built.** `sandbox-exec` with a local proxy outside it: the proxy lets through `platform.claude.com:443` only and logs host and port only. Writes only to the login directory and a scratch directory (`TMPDIR` and `CLAUDE_CODE_TMPDIR`), every write under `~/Library/Keychains` refused as the profile's last rule. `mach-lookup` refused for `com.apple.SecurityServer`, `com.apple.securityd.*`, `com.apple.authd` (an XPC service inside Security.framework, refused both as a global name and as an XPC service name), `com.apple.security.agent`, `com.apple.security.agent.login`, `com.apple.security.authhost`, `com.apple.security.authtrampoline`, `com.apple.UNCUserNotification` (and its agent), `com.apple.CoreAuthentication.*`, `com.apple.LocalAuthentication.*` and `com.apple.windowserver*`. The environment emptied (`env -i`) but for `HOME`, `USER`, `PATH`, the two scratch variables, `HTTPS_PROXY`, an empty `NO_PROXY` and `CLAUDE_CONFIG_DIR`. Reads of `~/.config/anthropic` refused (next point). Tested without the login first: other hosts refused by the proxy, a direct connection refused by the sandbox, the renewal host reached, a write under `~/Library/Keychains` refused, and `auth status` with an empty directory ended without a dialog (no `SecurityAgent` process before, during or after). The wall's files are kept on the Mac in `~/vigivela-trial-wall/`: `wall.sb`, `proxy.ts` (`bun proxy.ts <host> <hosts log>` prints its port; it lets one host through today) and `in-wall.sh` (`in-wall.sh <config dir> <scratch dir> <port> <program> [arguments]`, finding `wall.sb` beside itself).
- **A second login the program finds by itself.** With an empty `CLAUDE_CONFIG_DIR`, before that directory was hidden, `auth status` answered `loggedIn: true`, `authMethod: oauth_token`. The source was `~/.config/anthropic/credentials/default.json` (found by refusing reads one directory at a time; not opened): the sign-in of Anthropic's `ant` command line, which bills a Console organization, not the subscription. A login file in `CLAUDE_CONFIG_DIR` takes precedence over it; it fills in only where the directory holds no login. So a wall that leaves that directory visible hides a missing login behind a paid one. In Vigivela today: both walls show nothing of the home directory but the login file, so the walled agent cannot reach it; the adapter's probe, which runs outside the wall, would report `oauth_token`, a billing source no project chose, so the call is refused as `billing` (`billingSourceOf`, `src/executor/claude-code.ts`). With the wall off nothing stands between a run and that login: an open item for the design of the renewal.
- **The trial.** Login file before: mode 0600, 699 bytes, modified 2026-12-14 17:50:16. One run of `claude auth status --json` in the wall with that directory: no dialog, exit 0, `loggedIn: true`, `authMethod: claude.ai`, `loginExpiresAt` 2027-01-11T15:54:37Z. The proxy logged no host at all. The sandbox refused `com.apple.SecurityServer` to the program's `security` child four times. After: the same mode, size and time; nothing in the directory changed.
- **So:** `auth status` reads the file and reports the login and its end, without looking at the access token or reaching any host. It renews nothing. The order of step 3 was not run, as agreed.
- **The end of the login itself** is 2027-01-11, about four weeks after the sign-in of 2026-12-14: renewal keeps the access token alive within that, and a person signs in again about once a month whatever the way of renewal. To be said in the plan's gate ("no re-sign-in for more than a day" holds; "never" does not).

## Trial 2 (allowed by the user on 2026-12-16, D7 of the first version)

The same narrow wall with the model's host (`api.anthropic.com`) let through as well, and the same login directory:

1. One call of Claude Code that names a model that does not exist, with no tools and one line of prompt. If the program renews an access token that ran out before it sends a request, the file changes and the request is then refused without any work of the model (no tokens). Note the file's size and time, the hosts tried and the exit status.
2. Only if 1 did not change the file: one call with the smallest model, no tools and a one-line prompt; it spends a few thousand tokens of the plan.
3. If either changed the file: the order of trial 1's step 3 (about 40 to 50 thousand tokens), to see the renewed login work behind the full wall.

## What trial 2 showed (2026-12-16)

Run by the Mac's Claude, which the user confirmed in its pane; reported through Herdr. The wall of trial 1, its proxy letting through `platform.claude.com:443` and `api.anthropic.com:443`, tested again without the login first. Calls were run with stdin from `/dev/null` (`claude -p` otherwise waits three seconds for it). `--max-turns` is accepted though `--help` does not list it.

- **Step 1 renews, at no cost.** `claude -p --tools "" --no-session-persistence --output-format json --model claude-no-such-model-0 "Reply with OK"`: no dialog, exit 1, "There's an issue with the selected model (claude-no-such-model-0). It may not exist or you may not have access to it." (API status 404; stderr `[claude-code:unrecognized_model]`), usage 0 tokens, cost 0. The first host it reached was `platform.claude.com`, once; then `api.anthropic.com` 14 times, `mcp-proxy.anthropic.com` (refused), `api.anthropic.com` 13 times, `http-intake.logs.us5.datadoghq.com` (refused). The login file: before 699 bytes, 2026-12-14 17:50:16; after 699 bytes, 2026-12-16 20:43:04. Renewed, before the model's request failed. Step 2 was not needed.
- **It wrote much else into the login's directory.** `.claude.json` grew from 6,595 to 186,196 bytes (the old one went into `backups/`), and `cache/model-catalog`, `plugins/` (29 entries), `skills/` (367 entries, synced from the account), `projects/` and `sessions/` appeared: 5 entries became 409, 7.1 MB. The call had none of the work call's options (`--safe-mode` and the others), and nothing kept it from traffic beyond the renewal.
- **It ran without its lock.** The wall refused its writes to `<login directory>.lock` (a file beside the directory), to `~/.local/state/claude/locks/` and to `~/Library/Caches/claude-cli-nodejs/`. Renewal is "coordinated" by that lock across processes; a renewal design must let it be taken.
- **It reads the `ant` sign-in even when it has a login.** Reads of `~/.config/anthropic/active_config` and `configs/default.json` were refused while the directory held a login.
- **The keychain stayed closed and quiet.** `mach-lookup` refused to the program (`SecurityServer`, `securityd.xpc`) and to its `security` child (`SecurityServer` 16 times, `com.apple.authd` once). No `SecurityAgent` process came up. Closing `authd` mattered.
- **Renewal does not extend the login.** `auth status` afterwards: `loginExpiresAt` 2027-01-11T15:54:37.166Z, the same day as before. A person signs in again about once a month, whatever the way of renewal.
- **The renewed login works behind the full wall.** `scripts/live-claude-code.ts --wall srt` from a detached checkout of `develop` at `6b84641`: the probe said ready (2.1.348, the subscription), the intake call ran behind the wall and proposed `GREETING.md` with three criteria, which the drill approved. The execute call then failed, and the order was blocked with `executor_error`: "API Error: Opus 5.5's safeguards flagged this message … It looked like a request for Claude's internal reasoning. Asking for its thinking, a context dump or a session transcript can trigger this. … [reasoning_extraction]". No model was named, so the program's default (Opus 5.5) was used. The tokens are not known: the drill ended before the report, and its database went with its directory. The login file was unchanged by the order (the wall shows it read-only). See the first version's open items for the refusal.

So way (a) can work: before an order, when the access token has run out, the service starts the unmodified program once, in a narrow wall, with a call that cannot reach the model; the program renews its own login. Undocumented: that the program renews before a request that fails, and that a model that does not exist costs nothing; both are behaviours of 2.1.348, checked again by a drill of the design against each new version. To find out before the design is settled (trial 3): whether `--safe-mode`, `--strict-mcp-config`, `--setting-sources user` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` keep the directory to the login alone and the hosts to the two; whether a writable lock beside the directory is taken; and whether the renewed login renews again a day later.

## What trial 3 showed (2026-12-17, steps 1 to 3)

Run by the Mac's Claude on the trial message sent at 09:17 (D8); reported through Herdr. Claude Code 2.1.348. The wall of trial 2, with writes allowed to `<login directory>.lock` only (as a file or a directory); tested without the login first: the lock taken and dropped as a directory and as a file, `<login directory>.lockx` refused, writes to the home directory and under `~/Library/Keychains` refused, reads of `~/.config/anthropic` refused, `api.anthropic.com` and `platform.claude.com` reached, `example.com` refused, and the trial command with an empty directory ended "Not logged in".

- **The quiet call renews too.** `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 claude -p --safe-mode --strict-mcp-config --setting-sources user --tools "" --no-session-persistence --output-format json --model claude-no-such-model-0 "Reply with OK" < /dev/null`, about 18 hours after trial 2: no dialog, exit 1, the same unknown-model error (404, `[claude-code:unrecognized_model]`), usage 0, cost 0. The login file went from 2026-12-16 20:43:04 to 2026-12-17 09:18:29, the same mode and size: renewed.
- **Two connections instead of thirty.** `platform.claude.com:443` once, then `api.anthropic.com:443` once, nothing refused (trial 2: 30 connections, two hosts refused).
- **It writes almost nothing else.** Changed: the login file; one file of `plugins/store` rewritten with the same 92 bytes; the modification times of `plugins/store`, `sessions` (something made and removed there despite `--no-session-persistence`) and the directory itself. Still 408 entries and 7,272 KiB; `.claude.json` unchanged.
- **It takes its lock.** `<login directory>.lock` existed as a directory during the call (seen at 01:18:28Z, polled every 20 ms) and was gone afterwards; the home directory's modification time moved with it.
- **What the wall still refused, without harm.** A write to `~/.local/state/claude/locks/2.1.348#<pid>.lock.tmp.<x>` (the program's own version lock, once); `mach-lookup` of `com.apple.SecurityServer` and `com.apple.securityd.xpc` to the program and of `SecurityServer` (17) and `com.apple.authd` (1) to its `security` child. Nothing under `~/Library/Caches/claude-cli-nodejs/`, and no read of `~/.config/anthropic` this time. No `SecurityAgent`.
- **The expiry of the login stays.** `claude auth status --json` in the wall afterwards: exit 0, `loggedIn: true`, `authMethod: claude.ai`, `loginExpiresAt` 2027-01-11T15:54:37.062Z, no host reached, the file unchanged.
- **Step 4, the live drill, waits for the user's word in the Mac's pane.** The Mac's Claude reads the advance consent as covering the trial as announced and asks the user before any order that spends the subscription (about 40,000 to 50,000 tokens). Its report of step 4 follows when it has run.

So the renewal call of way (a) can run with the work call's quiet options and a wall that lets it take its own lock, and nothing else in the login's directory needs to be writable but the files it already holds.

## Open items

1. **Trial 3** (above): allowed for 2026-12-17; the message to the Mac's Claude is to be sent that morning.
2. **Decided (D10 of `tasks/2026-12-16-first-version/todo.md`, 2026-12-17): the recommendation below.** **The `ant` sign-in with the wall off.** A run with the wall off can fall back on `~/.config/anthropic` when the subscription's login is missing or ends during the run, and be paid by a Console organization; nothing in Vigivela notices. Recommended: the renewal's design hides it from the renewal call (as trial 1 did), and `doctor` warns when the wall is off and such a sign-in exists.
