# Keeping the walled agent's subscription login alive

Step 1 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"). Started 2026-12-16 on branch `docs/first-version-plan`; the build gets a branch of its own once the trial below has settled the unknowns.

## Decision

The user, 2026-12-16, taking the recommendation ("這三件事可以採取你的建議"): way (a) of Open item 2 of `tasks/2026-12-14-default-wall-and-agent-login/todo.md`. The unmodified Claude Code renews its login before an order, in a narrow wall of its own: the renewal host only, the login's directory writable, the keychain closed. Vigivela never reads, copies or passes on the login. A trial on the user's Mac with their login comes first, on their word at that time.

## Checklist

- [x] What the documentation says (below)
- [ ] The three unknowns, settled by a trial on the user's Mac (their word first)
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

## Open items

(none)
