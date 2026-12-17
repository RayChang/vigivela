# Keeping Claude Code's login alive behind the wall: design

Step 1 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"). The way was chosen by the user on 2026-12-16: way (a), the unmodified Claude Code renews its own login in a narrow wall of its own, and Vigivela never reads, copies or passes on the login. Three trials on the user's Mac settled what that needs (`tasks/2026-12-16-subscription-login-renewal/todo.md`, branch `docs/first-version-plan`). Decisions D9 and D10 of `tasks/2026-12-16-first-version/todo.md` (same branch) add two warnings. This file says what is built and how it is accepted.

## The problem

Behind a wall the agent sees its login read-only and reaches only `api.anthropic.com`. Its access token runs out within about a day (2026-12-15), and the program renews it at `platform.claude.com`, which the agent cannot reach. The call then fails as `login`, the order waits, and today a person must run the program once outside the wall. A run on a subscription therefore stops within a day; the first version must run on a subscription without a person (D1 of the first version).

## What the trials settled (Mac, Claude Code 2.1.348)

- `claude auth status` does not renew (trial 1).
- A print-mode call naming a model that does not exist renews the login before it fails, and costs nothing: exit 1, the unknown-model error (404, `[claude-code:unrecognized_model]` on standard error), usage 0 (trials 2 and 3).
- With the work call's quiet options and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` it makes two connections (`platform.claude.com:443`, then `api.anthropic.com:443`) and changes in the login's directory only the login file and two small entries (trial 3).
- It takes a lock `<login directory>.lock` beside the directory while it renews, and drops it (trial 3).
- With the keychain's services and the authorization service closed and every write under `~/Library/Keychains` refused, no dialog comes up (trials 2 and 3).
- It reads the sign-in of Anthropic's `ant` command, `~/.config/anthropic`, when it finds no login of its own (trial 1); that sign-in is paid by a Console organization.
- Renewal does not extend the login itself (`loginExpiresAt` stays): a person signs in again about once a month.
- The program updates itself between calls (2.1.348 renewed, 2.1.350 did the work twenty minutes later).

Not tried: renewal on Linux; how long the access token lasts; whether the program renews only when the token has run out or also shortly before.

## What is built

### 1. The renewal call

Before each call of Claude Code behind a wall that the program's own status says is paid by a subscription (`subscription:<plan>`), the service has the program renew its login. That covers intake, work, every role call (each run of the program) and the try-out. The program decides by itself whether the token needs renewing, so the call is made every time; it costs no tokens and about a second.

The command, started as every executor process is (argument vector, no shell, recorded on the attempt, stopped with the call):

```
claude -p --safe-mode --strict-mcp-config --setting-sources user --tools "" --no-session-persistence --output-format json --model claude-no-such-model-0 "Reply with OK"
```

with standard input closed, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` added to its variables, and a time limit of 60 seconds. The adapter names the command and what it needs; the service runs it.

### 2. The renewal wall

The renewal runs only behind the sandbox runtime wall (`srt`), the one wall that lets Claude Code reach a host; the bubblewrap wall gives no process a network and never starts Claude Code. Where no wall is in force, nothing is renewed: the program renews its own login as it works.

The renewal's process, unlike the agent's:

- reaches `platform.claude.com` and `api.anthropic.com`, and no other host;
- may write the login's directory (`CLAUDE_CONFIG_DIR`, or `.claude` in the home directory) and `<that directory>.lock` beside it, and nothing else of the user's;
- reads its own program and that directory; no project, no work copy, nothing else of the home directory, and in particular never `~/.config/anthropic` (D10);
- gets only the variables every walled process gets, `CLAUDE_CONFIG_DIR` where the service has it, the temporary-directory variables of the adapter, and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`;
- on a Mac, besides what the wall closes for every process (the keychain's two services among them), cannot reach the authorization service and the security agent's services (`com.apple.authd`, `com.apple.security.agent`, `com.apple.security.agent.login`, `com.apple.security.authhost`, `com.apple.security.authtrampoline`, `com.apple.UNCUserNotification` and its agent, `com.apple.CoreAuthentication.*`, `com.apple.LocalAuthentication.*`, `com.apple.windowserver*`), and every write under `~/Library/Keychains` is refused as the profile's last rule. These are the closures of the trials' wall.

The agent's own wall does not change: its login read-only, `api.anthropic.com` only.

### 3. What the service reads of it

The service reads the renewal's exit status, its JSON answer and its standard error, and the login file's modification time and size (a `stat`; the file is never opened). It sorts the answer into one of five outcomes:

| Outcome | How it is told | What follows |
|---|---|---|
| `renewed` | Exit 1 with the unknown-model error, and the login file's time or size changed | The call is made |
| `current` | The same error, and the file unchanged | The call is made |
| `login_ended` | The program says it is not logged in, or its answer is an authentication failure (401) | The call is not made. The order waits as `login`: Claude Code's login has ended; sign in again with `claude` (`/login`) as the user the service runs as, with the same `CLAUDE_CONFIG_DIR` where one is set |
| `reached_model` | Exit 0, or any usage above 0 in its answer | The call is not made, the usage is recorded on the order (phase `renewal`), and the order waits as `other`: the renewal call reached a model with this version of Claude Code, and the service does not use it again for this call |
| `failed` | Anything else: another error, a timeout, a wall that refused it | Recorded with the reason, and the call is made: the token may still be good. If the call then fails as `login`, the order waits with both reasons |

Each renewal is recorded as an event of the attempt with its outcome, the program's version, whether the file changed and how long it took; its standard error and answer are kept as short, masked text as the adapter keeps the program's other output. Nothing the program prints is shown as the program printed it beyond that.

One renewal runs at a time for one login directory: the service waits for one that is running to end before starting the next. The program's own lock coordinates it with any other process of the same user, the owner's own sessions included.

### 4. Two warnings

- **Usage credits (D9).** Where the project's executor is Claude Code paid by a subscription, `vigivela doctor` adds a note, and `vigivela setup` says the same when the owner chooses it: if the account has usage credits turned on, work past the plan's limits is paid for, and Vigivela cannot tell when; turning them off or setting a monthly limit is done at claude.ai.
- **The `ant` sign-in with the wall off (D10).** Where the wall is off and the project's executor is Claude Code, and `~/.config/anthropic/credentials` (or the same under `XDG_CONFIG_HOME`) holds any entry, `vigivela doctor` names it for attention: with the wall off, Claude Code falls back on that sign-in when its own login is missing or has ended, and that sign-in is paid by a Console organization. The remedy names signing out of it (`ant auth logout`) or keeping the wall on. Only the directory's entries are listed; no file of it is opened.

### 5. The specification

The paragraph "Claude Code" loses "Behind a wall the agent can use its login and cannot renew it … using the program once outside the wall renews it" and gains the renewal call, its wall and its outcomes; the paragraph on `doctor` and setup's step 2 gain the two warnings. Edited with the user's agreement.

## What holds

1. **Vigivela never reads, copies or passes on the login.** The unmodified program renews its own login with its own lock. The service knows of the file its path, its time and its size.
2. **The renewal cannot spend.** It names a model that does not exist and has no tools; an answer that reached a model stops the call it was made for and is recorded as usage.
3. **The renewal's process can do only what renewal needs.** Two hosts, the login's directory and its lock writable, nothing of the projects and nothing else of the user's, the `ant` sign-in hidden, the keychain and the authorization service closed on a Mac.
4. **The agent's wall is unchanged.**
5. **A login that has ended reaches a person** with the command that signs in again, before any call is made with it.
6. **Nothing changes elsewhere**: no renewal where the wall is off, for the model API, or for Claude Code paid by a key.

## Acceptance criteria

With the stand-in of Claude Code (`test/helpers/fake-claude.ts`), no network, on Linux and on a Mac:

1. With a wall in force and a subscription, every call of the program (intake, work, each role run, the try-out) is preceded by exactly one renewal with the command, standard input and variables above; with the wall off, for the model API, and for Claude Code paid by a key there is none.
2. The renewal's process can write the login's directory and `<directory>.lock`, and cannot write the home directory or anything else of the user's, read the project or a work copy, or read `~/.config/anthropic`; the agent's process still cannot write its login. The stand-in tries each and reports what it was refused.
3. The renewal's wall is given exactly the two hosts, and the agent's wall only `api.anthropic.com` (unit level, where the wall's needs are built).
4. On a Mac, the renewal's profile closes the services named above and refuses writes under `Library/Keychains` of the process's home (unit level on the profile, and the stand-in's attempts where a Mac runs the drill).
5. The stand-in's token runs out: its work calls fail as a program whose login ran out does, unless a renewal made since freshened it. With that, an order on the basic policy (or with every gate a person decides, where the policy does not matter) is worked to its close with no person signing in; on the code before this task the same drill waits as `login` (the red run).
6. A login that has ended: the renewal answers that it is not logged in, no call is made, and the order waits as `login` with the sentence naming the sign-in command; `vigivela doctor` shows it.
7. An answer that reached a model (the stand-in exits 0 with usage): no call is made, the usage is on the order under phase `renewal`, and the order waits as `other` with the sentence.
8. A renewal that fails otherwise (another error; one that outlasts 60 seconds) is recorded with its reason and the call is still made.
9. Two orders at once: their renewals never overlap (the stand-in logs when each starts and ends).
10. The service never opens the login: the stand-in's login file holds a made-up marker, which appears in no record, log, report or message, and the events carry outcome, version, changed or not, and time only.
11. `vigivela doctor` and `vigivela setup` show the usage-credits note for Claude Code on a subscription; `vigivela doctor` names the `ant` sign-in for attention where the wall is off and `.config/anthropic/credentials` in the service's home holds an entry, and says nothing of it where the directory is empty or missing or the wall is on.
12. The event of a renewal is a public record shape with a contract test.
13. The specification says the above.
14. `bun run build`, `bun run typecheck` and `bun run test` pass on Linux and on a Mac.

Live, on the user's word (step 5 of the first version): a renewal on Linux with a real login, and a day-long run on the Mac with no person signing in.

## Not in it

- **A login kept as a file on a Mac, made by setup.** Behind the Mac wall the agent needs its login as a file, and the program keeps it in the keychain unless a write to the keychain is refused. Today the owner makes such a login by hand (the steps of 2026-12-14 in `tasks/2026-12-14-default-wall-and-agent-login/todo.md`), and macOS may show a dialog whose "Reset To Defaults" must not be pressed. Open item 1 of `todo.md`.
- A check, run against each new version of the program, that the unknown-model call still renews at no cost. The outcomes `reached_model` and `failed` are what a changed program would show; a drill against a real program needs a login and is live.
- Fewer renewals (once per some minutes instead of before each call): until the token's lifetime and the program's renewal rule are known, a call started long after the last renewal could fail midway.
