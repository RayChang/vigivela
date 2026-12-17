# Keeping Claude Code's login alive behind the wall: design

Step 1 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"). The way was chosen by the user on 2026-12-16: way (a), the unmodified Claude Code renews its own login in a narrow wall of its own, and Vigivela never reads, copies or passes on the login. Three trials on the user's Mac settled what the program does (`tasks/2026-12-16-subscription-login-renewal/todo.md`, branch `docs/first-version-plan`). Decisions D9 and D10 of `tasks/2026-12-16-first-version/todo.md` (same branch) add two warnings. A fresh reader checked the first draft against the trials, the specification and the code on 2026-12-17; this second draft answers its findings (`todo.md`, "Design check").

## The problem

Behind a wall the agent sees its login read-only and reaches only `api.anthropic.com`. Its access token runs out within about a day (2026-12-15). The program renews it at `platform.claude.com`, which the agent cannot reach. The call then fails as `login`, the order waits, and today a person must run the program once outside the wall. A run on a subscription therefore stops within a day; the first version must run on a subscription without a person (D1 of the first version).

## What the trials settled

All three ran on the user's Mac, behind a wall built by hand for them: `sandbox-exec` with a logging proxy, `env -i`, the real login directory named by `CLAUDE_CONFIG_DIR`. None ran behind Vigivela's own wall, and none on Linux.

- `claude auth status` does not renew (trial 1).
- A print-mode call naming a model that does not exist renews the login before it fails, and costs nothing: exit 1, the unknown-model error (404, `[claude-code:unrecognized_model]` on standard error), usage 0 (trials 2 and 3, Claude Code 2.1.348).
- With the work call's quiet options and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` it makes two connections, `platform.claude.com:443` then `api.anthropic.com:443` (trial 3). In the login's directory it rewrote the login file and one file of `plugins/store`, and made and removed something in `sessions` despite `--no-session-persistence`; nothing was added.
- It takes a lock `<login directory>.lock` beside the directory while it renews (seen as a directory), and drops it (trial 3). With the lock refused it still renewed (trial 2).
- With the keychain's services and the authorization service closed and every write under `~/Library/Keychains` refused, no dialog came up (trials 2 and 3).
- It reads the sign-in of Anthropic's `ant` command, `~/.config/anthropic`, when it finds no login of its own (trial 1) and also while it holds one (trial 2). That sign-in is paid by a Console organization.
- Renewal does not extend the login itself (`loginExpiresAt` stays): a person signs in again about once a month.
- The program updates itself between calls (2.1.348 renewed, 2.1.350 did the work twenty minutes later).
- Documented: "A refresh token works once, because the exchange replaces it", and sessions that share a login "coordinate its renewal so that only one process refreshes the token at a time".

Not known: how long the access token lasts; whether the program renews only when the token has run out or also shortly before; whether renewal works the same on Linux.

## Why a login of Vigivela's own

A login that the owner also uses in their own sessions cannot be renewed safely from behind a wall. The program coordinates renewal by its lock beside the directory. On Linux the wall cannot let a process create a file in the owner's home directory, where `~/.claude.lock` lies, without showing it the home directory. Without the lock, a renewal and one of the owner's sessions can refresh at the same moment with the same single-use refresh token. On a Mac the agent needs its login as a file anyway, and the program keeps a login in the keychain unless a write to it is refused.

So Claude Code's login for Vigivela is a separate sign-in of the same account into a directory of Vigivela's own: `login` inside a directory that holds nothing else but that directory and its lock. The default is `vigivela-claude/login` beside the service's state directory (by default `~/.local/state/vigivela-claude/login`), and `VIGIVELA_CLAUDE_LOGIN_DIR` names another one. Only the service's processes use it, and the service runs one renewal at a time. The renewal's wall can make the enclosing directory writable without showing anything else. The owner's own `~/.claude` is never written by Vigivela.

Where that directory holds no login, nothing changes from today: Claude Code runs with the login the service's environment names (`CLAUDE_CONFIG_DIR` or `~/.claude`). Its login is not renewed behind a wall, and `vigivela doctor` and `vigivela setup` say how to have one that is (§ 4).

## What is built

### 1. The renewal

Before each run of Claude Code behind a wall, the service has the program renew its login, when the login is Vigivela's own and the program's status says a subscription pays (`subscription:<plan>`). The runs are intake, work, each run of a role call (a judgment at `accept` is two runs) and the try-out. The program decides by itself whether the token needs renewing, so the renewal runs every time; it costs no tokens and about a second.

The command:

```
claude -p --safe-mode --strict-mcp-config --setting-sources user --tools "" --no-session-persistence --output-format json --model claude-no-such-model-0 "Reply with OK"
```

It runs with standard input closed, `CLAUDE_CONFIG_DIR` set to the real path of Vigivela's login directory, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, and a time limit of 60 seconds.

The adapter names the command and the outcome it reads. The service does the rest through a new service-mediated action beside `spawn`: it starts the process behind the renewal's wall, records it on the attempt, stops it with the call, and takes the login file's modification time and size before and after. That way the adapter touches no file of the login. The service keeps one renewal at a time per login directory (a queue in the service's process). Processes of other users are not its concern: the directory is Vigivela's own.

### 2. The renewal's wall

The renewal runs only behind the sandbox runtime wall (`srt`), the one wall that lets Claude Code reach a host. The bubblewrap wall gives no process a network and refuses Claude Code (`noNetwork`). Where no wall is in force there is no renewal: the program renews its own login as it works.

What the walls need for it, besides what they do for every process:

- **Writable paths of the user's.** `WallNeeds` and `SpawnOptions` gain `write`: paths of the user's the process must write where they are. Both engines (Linux and Mac) add them to what the process is shown and may write.
- **No project.** The renewal gets an empty directory of its own as its view, as the try-out does, separate from the order's attempt. It sees no project and no work copy.
- **Its paths where they really are.** On a Mac the wall gives each process a home of its own and moves a variable that names a directory of the user's home into it, with a link to the login file. For the renewal that is wrong: a rewrite of the file by renaming would replace the link and never reach the real file. A `write` path is shown and written where it really is, and `CLAUDE_CONFIG_DIR` names it as it is.
- **The closures of the trials' wall, for this process.** On a Mac the profile takes a list of services to close for one process. For the renewal these are `com.apple.authd`, `com.apple.security.agent`, `com.apple.security.agent.login`, `com.apple.security.authhost`, `com.apple.security.authtrampoline`, `com.apple.UNCUserNotification` and its agent, `com.apple.CoreAuthentication.*`, `com.apple.LocalAuthentication.*` and `com.apple.windowserver*`, besides what the wall closes for every process. Every write under `Library/Keychains` of the real home is refused as the profile's last rule.

The renewal's process:

- reaches `platform.claude.com` and `api.anthropic.com` and no other host;
- may write the directory that encloses Vigivela's login directory, and nothing else of the user's; the program's lock lies there;
- reads its own program and that directory, and never `~/.config/anthropic` (D10);
- gets only the variables every walled process gets, the adapter's temporary-directory variables, `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.

The agent's own wall does not change. Its login is the file in Vigivela's login directory, read-only, and its only host is `api.anthropic.com`.

### 3. What the service reads of it, and what follows

The service reads the renewal's exit status, its JSON answer and its standard error. It also takes the login file's time and size; the file is never opened. Where the answer is not the expected one, it asks `claude auth status --json` once more, as the adapter's check before a call does. Outcomes:

| Outcome | How it is told | What follows |
|---|---|---|
| `renewed` | Exit 1 with the unknown-model error, and the login file's time or size changed | The run is made |
| `current` | The same error, and the file unchanged | The run is made |
| `login_ended` | The status asked afterwards says the program is not logged in | No run is made. The order waits as `login`: Claude Code's login for Vigivela has ended; sign in again with the command `vigivela doctor` shows (§ 4) |
| `reached_model` | Exit 0, or any usage above 0 in its answer | No run is made. The usage is recorded on the order under the new phase `renewal`. The order waits as `billing`, a person's cause that the service does not retry: the renewal used the plan with this version of Claude Code, and a person decides how to go on |
| `failed` | Anything else: an authentication failure while the status still says logged in, a rate limit, an outage, a changed error text, a timeout, a wall that refused it | Recorded with the reason, and the run is made: the token may still be good |

A run that then fails as `login`, after a renewal that `failed`, is not a person's at once. Its block is `temporary_failure`, which the service retries where the `resume` gate allows (each retry renews again first). A run that fails as `login` after a renewal that was `renewed` or `current` stays `login`. So a failed refresh, say during an outage of `platform.claude.com`, does not reach a person while the login itself is still good.

Each renewal is an event of the attempt: outcome, the program's version, whether the file changed, and how long it took. A short masked excerpt of its standard error is kept where it was not `renewed` or `current`, as the adapter keeps the program's other output. The usage phase `renewal` and the event are public record shapes: they are added, with contract tests.

### 4. Getting a login of Vigivela's own, and two warnings

- **Signing in.** `vigivela setup`, at its step on the executor, and `vigivela doctor` show the command that signs Claude Code in for Vigivela: on Linux `CLAUDE_CONFIG_DIR=<Vigivela's login directory> claude auth login`. The owner runs it; setup looks again, as it does for every sign-in. On a Mac the sign-in must keep the login in a file, which needs the keychain closed to it. The command for a Mac waits for Open item 1. `vigivela doctor` says, for Claude Code on a subscription behind a wall, whether its login is Vigivela's own (renewed) or not (it runs out within a day), with that command.
- **Usage credits (D9).** Where the executor is Claude Code paid by a subscription, `vigivela doctor` adds a note, and `vigivela setup` says the same when the owner chooses it. The note says: if the account has usage credits turned on, work past the plan's limits is paid for, and Vigivela cannot tell when; they are turned off, or given a monthly limit, at claude.ai.
- **The `ant` sign-in with the wall off (D10).** Where the wall is off, `vigivela doctor` names it for attention, with or without a project, when `~/.config/anthropic/credentials` holds any entry. With the wall off, Claude Code falls back on that sign-in when its own login is missing or has ended, and the sign-in is paid by a Console organization. The remedy names signing out of it (`ant auth logout`) or keeping the wall on. Only the directory's entries are listed; no file of it is opened. Not covered: an `ant` that keeps its sign-in in a Mac's keychain, which Vigivela does not open.

### 5. The specification

- The paragraph "Claude Code" loses "Behind a wall the agent can use its login and cannot renew it … using the program once outside the wall renews it". It gains Vigivela's own login, the renewal, its wall and its outcomes.
- The walls gain the writable paths of a process and the renewal's closures.
- `doctor` and setup's step 2 gain the sign-in and the two warnings.
- The usage phases gain `renewal`.

These edits are made with the user's agreement.

## What holds

1. **Vigivela never reads, copies or passes on the login.** The unmodified program renews its own login with its own lock. The service knows of the file its path, its time and its size.
2. **The owner's own login is untouched.** Vigivela's login is a separate sign-in in a directory only the service uses.
3. **The renewal cannot spend unnoticed.** It names a model that does not exist and has no tools. An answer that reached a model stops the run it was made for, is recorded as usage, and waits on a person, who is not bypassed by a retry.
4. **The renewal's process can do only what renewal needs.** It reaches two hosts and may write the enclosing directory of Vigivela's login, and nothing else of the user's. It sees no project, the `ant` sign-in is hidden from it, and on a Mac the keychain and the authorization service are closed.
5. **The agent's wall is unchanged.**
6. **A login that has ended reaches a person** with the command that signs in again, before any run is made with it; a renewal that failed for a passing reason does not.
7. **Nothing changes elsewhere.** There is no renewal where the wall is off, for the model API, for Claude Code paid by a key, or for a login that is not Vigivela's own.

## Acceptance criteria

All of them run with the stand-in of Claude Code (`test/helpers/fake-claude.ts`), with no network, on Linux and on a Mac.

1. **One renewal before each run.** With a wall in force, Vigivela's own login and a subscription, every run of the program is preceded by exactly one renewal, with the command, standard input and variables above. That covers intake, work, each run of a role call (two for a judgment) and the try-out. There is none with the wall off, for the model API, for Claude Code paid by a key, or with the login in `~/.claude`.
2. **The renewal's process.** It finds its login at the real path. A rename of the login file inside the wall changes the real file, as seen from outside the wall. It creates `<login directory>.lock` at its real place: the drill sees it from outside while the stand-in holds it. It cannot write the home directory or anything else of the user's, cannot read a project, a work copy or `~/.config/anthropic`, and sees no file of the service's state. The agent's process still cannot write its login. The stand-in tries each of these and reports what it was refused.
3. **The hosts.** The renewal's wall is given exactly the two hosts, and the agent's wall only `api.anthropic.com` (unit level, where the wall's needs are built).
4. **The Mac closures.** On a Mac, the renewal's profile closes the services named above and refuses writes under `Library/Keychains` of the real home. The agent's profile is as before. This is checked at unit level on the profile, and by the stand-in's attempts where a Mac runs the drill.
5. **An order survives a token that runs out.** The stand-in's token runs out: its runs fail as a program's whose login ran out do, unless a renewal made since freshened it. An order is then worked to its close with no person signing in. On the code before this task, the same drill waits as `login`; that is the red run.
6. **A login that has ended.** The renewal fails and the status says the program is not logged in. No run is made, and the order waits as `login` with the sentence naming the sign-in command. `vigivela doctor` shows it.
7. **A renewal that reached a model.** The stand-in exits 0 with usage. No run is made, the usage is on the order under phase `renewal`, and the order waits as `billing` with the sentence. The service does not retry it, whatever the `resume` gate says.
8. **A renewal that fails otherwise.** Another error, an authentication failure while the status says logged in, or a renewal that outlasts 60 seconds: each is recorded with its reason, and the run is still made. A run that then fails as `login` blocks as `temporary_failure`. With `resume` in `auto` it is retried, renewed again and worked to its close.
9. **One renewal at a time.** Two orders run at once, and their renewals never overlap; the stand-in logs when each starts and ends.
10. **The login is never opened.** The stand-in's login file holds a made-up marker, which appears in no record, log, report or message. The events carry the outcome, the version, whether the file changed, the time and the masked excerpt only.
11. **The warnings.**
    - `vigivela doctor` and `vigivela setup` show the usage-credits note for Claude Code on a subscription.
    - `vigivela doctor` says whether the login is Vigivela's own, with the sign-in command.
    - `vigivela doctor` names the `ant` sign-in for attention where the wall is off and `.config/anthropic/credentials` in the service's home holds an entry, in a project and outside one. It says nothing of it where the directory is empty or missing, or where the wall is on.
12. **The records.** The renewal's event and the usage phase `renewal` are covered by contract tests.
13. **The specification** says the above.
14. **The checks.** `bun run build`, `bun run typecheck` and `bun run test` pass on Linux and on a Mac.

These criteria prove that the service starts the renewal, walls it and acts on its answers. That the real program renews behind Vigivela's wall is live, on the user's word (step 5 of the first version):

- a renewal on Linux and on a Mac with a real login of Vigivela's own;
- a day-long run on the Mac with no person signing in.

## Not in it

- **The sign-in of a login kept as a file on a Mac.** Open item 1 of `todo.md`.
- **A check against each new version of the program** that the unknown-model call still renews at no cost. A changed program would show the outcomes `reached_model` and `failed`. A drill against a real program needs a login and is live.
- **Fewer renewals**, such as once every few minutes instead of before each run. Until the token's lifetime and the program's renewal rule are known, a run started long after the last renewal could fail partway through.
