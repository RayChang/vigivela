# Keeping Claude Code's login alive behind the wall: design

Step 1 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"). The way was chosen by the user on 2026-12-16: way (a), the unmodified Claude Code renews its own login in a narrow wall of its own, and Vigivela never reads, copies or passes on the login. Three trials on the user's Mac settled what the program does (`tasks/2026-12-16-subscription-login-renewal/todo.md`, branch `docs/first-version-plan`). Decisions D9 and D10 of `tasks/2026-12-16-first-version/todo.md` (same branch) add two warnings. Three fresh readers checked the drafts against the trials, the specification and the code on 2026-12-17; the fourth draft answered all three (`todo.md`, "Design checks"). This fifth draft takes in trial 4 on the Mac and the user's decision D14 (`todo.md`, Decisions).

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

Trial 4 (2026-12-17, Claude Code 2.1.350, `todo.md` Open item 1) used a login of Vigivela's own, behind a hand-built wall with the closures of § 2:
- **The sign-in.** `claude auth login` with `CLAUDE_CONFIG_DIR` naming Vigivela's directory, behind the closures, kept the login as a file (0600), not in the keychain. It showed an address and took a pasted code; no local callback was needed. It reached `platform.claude.com`, then `api.anthropic.com`.
- **A fresh token** is not renewed: the call goes straight to the model's host.
- **A stale token.** The token was made stale by hand, as a test. The program renewed it at `platform.claude.com`, taking and dropping `<login directory>.lock` and replacing the file by a rename, all within 0.8 s.
  - With the model's host closed, it then retried that host with back-off and never ended by itself.
  - With both hosts open it ended in about 1.3 s with the unknown-model error, at no cost.
- **A model name of no provider.** `vigivela-renewal-not-a-model` gives the same: a local notice `[claude-code:unrecognized_model]`, not a refusal. Then the renewal when stale, the call, the 404, and no usage.
- **Refusals.** Behind the wall it also tried a few things, and each was refused without changing the outcome: keychain lookups, a write under `~/.local/state/claude/locks/`, and running a set-user-ID program.

Not known:
- how long the access token lasts;
- whether the program renews only when the token has run out, or also shortly before;
- whether renewal works the same on Linux;
- whether `claude auth status` notices a login whose refresh token is no longer accepted. It reads the file without looking at the access token (trial 1), so probably not;
- how the program reports a refused refresh: as 401 or 403, as 400 (`invalid_grant`), or in words only.

## Why a login of Vigivela's own

A login that the owner also uses in their own sessions cannot be renewed safely from behind a wall. The program coordinates renewal by its lock beside the directory. On Linux the wall cannot let a process create a file in the owner's home directory, where `~/.claude.lock` lies, without showing it the home directory. Without the lock, a renewal and one of the owner's sessions can refresh at the same moment with the same single-use refresh token. On a Mac the agent needs its login as a file anyway, and the program keeps a login in the keychain unless a write to it is refused.

So Claude Code's login for Vigivela is a separate sign-in of the same account into a directory of Vigivela's own: `login`, inside an enclosing directory that holds nothing else but that directory and its lock.

- **Where it is.** The default is `<parent of the state directory>/vigivela-claude/login`: `~/.local/state/vigivela-claude/login` for the default state directory. `VIGIVELA_CLAUDE_LOGIN_DIR` names another one.
- **What is checked.** The service checks the directory when it starts and before each renewal. A directory is accepted only if:
  - it is absolute, and lies outside the state and runtime directories;
  - its enclosing directory holds no entry but `login` and `login.lock` (by the entries' names; any other name, made by anyone, fails);
  - the enclosing directory's mode is 0700. The service creates it so when it is missing.

  A directory that fails is not used: the service has no login of Vigivela's own, and `vigivela doctor` names why.
- **Who may see it.** The service adds the enclosing directory to the directories every walled process is kept from, with the state and runtime directories. A path a process needs is still shown inside it, as the wall shows a needed path today. That covers the agent's login file, read-only, and the renewal's `write` path. A wall directory of the machine (`VIGIVELA_WALL_READ` or the machine's settings) that holds the enclosing directory does not show it.
- **When it is used: always (D11).** Claude Code uses Vigivela's own login and no other, with the wall on or off. The service sets `CLAUDE_CONFIG_DIR` to Vigivela's login directory for every process of the program it starts:
  - the check of version and payer before a run (`probeClaudeCode`), and the look of setup and doctor that goes through it;
  - the agent's runs, and what the agent's wall is told to show (`claudeCodeNeeds`);
  - the renewal and the try-out.

  The service's own `CLAUDE_CONFIG_DIR` and `~/.claude` no longer choose Claude Code's login. Where Vigivela's directory holds no login, or fails its checks, the program is not logged in for Vigivela. The check before a run then says `login`, the order waits on a person, and `vigivela doctor` and `vigivela setup` give the sign-in (§ 4). A machine set up before this change needs that one sign-in.
- **Who else touches it.** Only the service's processes use Vigivela's login, and the service runs one renewal at a time. The renewal's wall can make the enclosing directory writable without showing anything else. No process of Vigivela's is pointed at the owner's own login. With the wall off the agent is unconfined, as the owner chose, so nothing but the owner's choice keeps it from the owner's files.

## What is built

### 1. The renewal

Before each run of Claude Code behind a wall, the service has the program renew its login, when the login is Vigivela's own and the program's status says a subscription pays (`subscription:<plan>`). The runs are intake, work, each run of a role call (a judgment at `accept` is two runs) and the try-out. The program decides by itself whether the token needs renewing, so the renewal runs every time; it costs no tokens and about a second.

The command:

```
claude -p --safe-mode --strict-mcp-config --setting-sources user --tools "" --no-session-persistence --output-format json --model vigivela-renewal-not-a-model "Reply with OK"
```

It runs with standard input closed, `CLAUDE_CONFIG_DIR` set to the real path of Vigivela's login directory, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, and a time limit of 60 seconds.

The adapter names the command and the outcome it reads. The service does the rest through a new service-mediated action, `renew`, offered wherever `spawn` is: the work tools, the role tools and the try-out's tools. It:
- starts the process behind the renewal's wall;
- records it apart from the attempt's process, which it does not replace, and stops it with the call or when the service restarts;
- takes the login file's modification time and size before and after.

`renew` returns the exit status, the answer, a masked excerpt of standard error, whether the file changed, and, where the answer is not the expected one, what `claude auth status --json` says afterwards. The service asks the status as it does for the check before a run. The adapter decides the outcome from these and returns what the engine already knows:
- a run's result;
- `unavailable` with `login` or `billing`;
- or `error` with `retryable` (§ 3).

That way neither the engine's failure path nor the adapter's view of the login changes in kind, and the adapter touches no file of the login. The service keeps one renewal at a time per login directory, in a queue in the service's process. Processes of other users are not its concern: the directory is Vigivela's own.

### 2. The renewal's wall

The renewal runs only behind the sandbox runtime wall (`srt`), the one wall that lets Claude Code reach a host. The bubblewrap wall gives no process a network and refuses Claude Code (`noNetwork`). Where no wall is in force there is no renewal: the program renews its own login as it works.

What the walls need for it, besides what they do for every process:

- **Writable paths of the user's.** `WallNeeds` and `SpawnOptions` gain `write`: paths of the user's the process must write where they are. Both engines (Linux and Mac) add them to what the process is shown and may write.
- **No project.** The renewal gets an empty directory of its own as its view, as the try-out does, separate from the order's attempt. It sees no project and no work copy.
- **Its paths where they really are.** On a Mac the wall gives each process a home of its own and moves a variable that names a directory of the user's home into it, with a link to the login file. For the renewal that is wrong: a rewrite of the file by renaming would replace the link and never reach the real file. A `write` path is shown and written where it really is, and `CLAUDE_CONFIG_DIR` names it as it is.
- **The closures of the trials' wall, for this process.** On a Mac the profile takes a list of services to close for one process. Each is closed as a global name and as an XPC service name, as the trials closed `com.apple.authd`. For the renewal these are `com.apple.securityd.*`, `com.apple.authd`, `com.apple.security.agent`, `com.apple.security.agent.login`, `com.apple.security.authhost`, `com.apple.security.authtrampoline`, `com.apple.UNCUserNotification` and its agent, `com.apple.CoreAuthentication.*`, `com.apple.LocalAuthentication.*` and `com.apple.windowserver*`, besides what the wall closes for every process. Every write under `Library/Keychains` of the real home is refused as the profile's last rule.

The renewal's process:

- reaches `platform.claude.com` and `api.anthropic.com` (D14). With the model's host closed the program renews and then never ends by itself (trial 4), so the service would have to stop it on every renewal, perhaps while it writes its own files. With both open it ends by itself with "no such model". The model's name is one that no provider will ship, so the call cannot reach a model unless the program changes how it treats an unknown name; § 3 stops that at the first time. The hosts are one constant, `CLAUDE_CODE_RENEWAL_HOSTS`, beside `CLAUDE_CODE_HOSTS` in `src/executor/claude-code.ts`;
- may write the directory that encloses Vigivela's login directory, and nothing else of the user's; the program's lock lies there;
- reads its own program and that directory, and never `~/.config/anthropic` (D10);
- gets only the variables every walled process gets, the adapter's temporary-directory variables, `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.

The agent's own wall does not change. Its login is the file in Vigivela's login directory, read-only, and its only host is `api.anthropic.com`.

### 3. What the service reads of it, and what follows

The adapter reads what `renew` returns (§ 1); the login file itself is never opened. Outcomes:

| Outcome | How it is told | What follows |
|---|---|---|
| `renewed` | Exit 1 with the unknown-model error (404, an error, no usage, no cost), and the login file's time or size changed | The run is made |
| `current` | The same error, and the file unchanged | The run is made |
| `login_ended` | The status asked afterwards says the program is not logged in; or this is the third renewal in a row for this login directory that failed with an authentication error (401, 403, or 400 with `invalid_grant`), however the status answers | No run is made. The adapter returns `unavailable` with `login`, and the order waits on a person: Claude Code's login for Vigivela has ended; sign in again with the command `vigivela setup` shows (§ 4) |
| `reached_model` | Anything that shows the call reached a model: exit 0, an answer that is not an error, any usage above 0, or a cost above 0 | No run is made, and the login is held (below). The adapter returns `unavailable` with `billing` and the usage under the new phase `renewal`; it is recorded on the order, or for a try-out in the try-out's record, which gains a usage field. The order waits as `billing`, a person's cause that the service does not retry. The specification's `billing` widens from "who would pay is not the source the owner chose" to "who would pay, or for what, is not what the owner chose", and the sentences said for it name this case |
| `failed` | Anything else: an authentication failure (the first or second in a row), a rate limit, an outage, a changed error text, a timeout, a wall that refused it | Recorded with the reason, and the run is made: the token may still be good |

**The hold.** A renewal that reached a model means the program now treats the unknown name differently, so every renewal would. To keep the spending to once, it puts a hold on Vigivela's login.
- **What it covers.** Only the runs a renewal would come before: Claude Code behind a wall, with Vigivela's own login, paid by a subscription. A run paid by a key, the model API, and a run with the wall off are not held.
- **Where it is kept.** In a new table of the service, `login_holds`, by rows that are only added: a `set` row (when, and a cause naming the order or try-out and its usage), then a `lift` row (when, and which person's action lifted it). The hold stands while the newest row is a `set`. A restart keeps it. The table comes with a migration, forward-only.
- **Who sets it.** The service, in the renewal's queue. The adapter gives the service, with the command, the way to read the answer: a function of the answer, so the adapter still opens no file and the service still reads no login. When it reads `reached_model`, the service writes the renewal's usage and the `set` row in one transaction, before it lets the next renewal start. A renewal stopped by its time limit gives no answer to read; it ends as `failed`. So the hold covers every spending the service can see.
- **Who meets it.** Each renewal checks the hold when its turn in the queue comes, not when it joins the queue. Two orders whose renewals wait together therefore spend at most once between them.
  - A renewal that meets the hold starts nothing, and answers `held`.
  - The adapter turns `held` into `unavailable` with `billing`, marked as caused by the hold. The order that set the hold is marked the same way.
  - The engine keeps the mark with the block. `recommend` then gives a sentence of its own: a renewal of Claude Code's login reached a model (in the order or try-out named); a retry allows one more renewal; if that renewal also reaches a model, the login is held again; this version of Claude Code needs a changed Vigivela.
  - The service never retries such a block, whatever the `resume` gate says (`billing` is not in `mayResume`).
- **Who lifts it.** A person, in one of two ways:
  - **`vigivela retry` of an order whose block is marked as caused by the hold.** That covers the order that set it and an order that only met it. The engine writes the `lift` row, naming that order, before it calls the adapter again. A retry of a `billing` block not caused by the hold lifts nothing.
  - **Running the try-out.** The try-out's handler writes the `lift` row before it runs.

  A lift allows one renewal: the next one in the queue, whoever's it is. If it reaches a model, a new `set` row is written. Other held orders stay waiting until a person retries them; while no hold stands, their retry is an ordinary one.
- **Where it shows.** `vigivela doctor` shows the hold while it stands. It names the order or try-out where it was set and the two ways to lift it, and no directory.

The count of authentication failures in a row is kept per login directory in the service's process, not stored. Any `renewed` or `current` resets it, and so does a change of the login file's time or size between two renewals (a new sign-in). A restart resets it too, which the service's caps on retries bound.

A token can also run out during a run, or a refresh can fail just before it. So when a run fails as `login` (the program reports 401 or 403), the adapter calls `renew` once more within the same call, and that renewal decides:
- `renewed`, or `failed` without reaching three authentication failures in a row: the adapter returns `error` with `retryable`, and the engine blocks it as `temporary_failure` as it does any retryable error. The service retries it where the `resume` gate allows, and each retry renews again first. The message says that if it lasts the login may have ended, and names `vigivela setup`.
- `current`: the login was not stale, so the failure is the login's: `unavailable` with `login`, as today.
- `login_ended` or `reached_model`: as in the table.

The adapter's sentence for a refused login changes with it. Today it says that behind a wall the agent cannot renew its login.

A failed refresh, say during an outage of `platform.claude.com`, therefore does not reach a person while the login itself is still good. Where a person decides `resume`, as without a policy, a person sees it as today. A login whose refresh is no longer accepted reaches a person after three renewals, however the status answers. If the program reports a refused refresh in a way not counted here, the renewals end as `failed`. Then the service's caps on retries (`resumeAttempts` and the wait allowance) bring the order to a person, later and with the sentence that names `vigivela setup`.

Each renewal is an event of the attempt: outcome, the program's version, whether the file changed, and how long it took. A short masked excerpt of its standard error is kept where it was not `renewed` or `current`, as the adapter keeps the program's other output. The usage phase `renewal` and the event are public record shapes. They are added, with contract tests. The phase also needs a migration, because the usage table's phase column is checked against a list (a rebuild of that table, forward-only, keeping every row).

### 4. Getting a login of Vigivela's own, and two warnings

- **Signing in.** `vigivela setup`, at its step on the executor, shows the command that signs Claude Code in for Vigivela. On Linux it is `CLAUDE_CONFIG_DIR=<Vigivela's login directory> claude auth login`, with the directory written out. The owner runs it, and setup looks again, as it does for every sign-in. On a Mac the sign-in must keep the login in a file, which needs the keychain closed to it (trial 4). Setup guides the sign-in itself (D15):
  - **Who starts it.** At step 2, once the owner has chosen Claude Code and a subscription, setup, the CLI in the owner's own terminal, starts the unmodified `claude auth login`. It runs with `CLAUDE_CONFIG_DIR` naming Vigivela's login directory, and the terminal is handed to it as it is. The program shows its address and takes the code the owner pastes back. Setup reads none of it, and then looks again through the service, as it does for every sign-in.
  - **The directory.** It comes from the service, whose environment counts, together with the check of its place (task 3). The enclosing directory is made 0700 first.
  - **On a Mac** the program runs under `sandbox-exec` with a profile that allows everything else. That profile closes the keychain's services and the authorization service (the list of § 2), and refuses writes under `Library/Keychains` of the real home. So the login is kept as a file, as in trial 4. No network limit is needed: the owner is there, and this is the provider's own sign-in.
  - **On Linux** no profile is needed. A sign-in on Linux is untried.
  - **Where things are.** Setup says where the login is kept. For a key typed at its prompt, it says the key file's place.

  The specification's step 2 changes with it (§ 5). Where the executor is Claude Code and Vigivela's login is missing, or its directory fails a check, `vigivela doctor` says so. It points to `vigivela setup` for the command and does not name the directory itself, because no finding of doctor names a directory of the machine.
- **Usage credits (D9).** Where the executor is Claude Code paid by a subscription, `vigivela doctor` adds a note, and `vigivela setup` says the same when the owner chooses it. The note says: if the account has usage credits turned on, work past the plan's limits is paid for, and Vigivela cannot tell when; they are turned off, or given a monthly limit, at claude.ai.
- **The `ant` sign-in with the wall off (D10).** Where the wall is off, `vigivela doctor` names the sign-in for attention, with or without a project, when `~/.config/anthropic/credentials` holds any entry. With the wall off, Claude Code falls back on that sign-in when its own login is missing or has ended, and the sign-in is paid by a Console organization. The remedy names signing out of it (`ant auth logout`) or keeping the wall on. Only the directory's entries are listed; no file of it is opened. Not covered: an `ant` that keeps its sign-in in a Mac's keychain, which Vigivela does not open.

### 5. The specification

- The paragraph "Claude Code" loses "Behind a wall the agent can use its login and cannot renew it … using the program once outside the wall renews it". It gains Vigivela's own login, the renewal, its wall and its outcomes.
- The walls gain the writable paths of a process, the renewal's closures, and Vigivela's login kept from every other process.
- The failure kind `billing` widens as above, and the retry by the service names the run that failed as `login` and was renewed.
- `doctor` and setup's step 2 gain the sign-in and the two warnings. Step 2 becomes D15's flow: the owner ticks who works, then a key or a subscription. For a subscription, setup starts the provider's own sign-in in the owner's terminal, and says where the login or the key is kept. "Setup runs nothing" and "never signs in" change with it; "never holds or passes on that login" stays.
- The usage phases gain `renewal`.

These edits are made with the user's agreement.

## What holds

1. **Vigivela never reads, copies or passes on the login.** The unmodified program renews its own login with its own lock. The service knows of the file its path, its time and its size.
2. **Vigivela never uses the owner's own login.** Vigivela's login is a separate sign-in, in a directory only the service uses, and every process of the program that the service starts is pointed at it. With the wall off, the agent is unconfined, as the owner chose.
3. **The renewal cannot spend unnoticed, and spends at most once that the service can see.** It names a model that no provider ships, and has no tools. An answer that reached a model stops the run it was made for, is recorded as usage, holds the login for every order and try-out, and waits on a person. Only a person lifts the hold, one renewal at a time.
4. **The renewal's process can do only what renewal needs.** It reaches `platform.claude.com` and `api.anthropic.com`. It may write the enclosing directory of Vigivela's login, and nothing else of the user's. It sees no project, the `ant` sign-in is hidden from it, and on a Mac the keychain and the authorization service are closed.
5. **The agent's wall is unchanged.**
6. **A login that has ended reaches a person** with the command that signs in again, by the status or after three authentication failures in a row. A refresh that failed for a passing reason, before or during a run, is retried by the service where the `resume` gate allows.
7. **No renewal where it is not needed.** There is no renewal where the wall is off, for the model API, or for Claude Code paid by a key.

## Acceptance criteria

All of them run with the stand-in of Claude Code (`test/helpers/fake-claude.ts`), with no network, on Linux and on a Mac.

1. **One renewal before each run.** With a wall in force, Vigivela's own login and a subscription, every run of the program is preceded by exactly one renewal, with the command, standard input and variables above. That covers intake, work, each run of a role call (two for a judgment) and the try-out. There is none with the wall off, for the model API, or for Claude Code paid by a key.
2. **The login in force.** Where Vigivela's login exists, the stand-in reports `CLAUDE_CONFIG_DIR` naming it in the check before a run, in each of the agent's runs, in the try-out and in setup's look. The agent's wall shows that login file read-only and not the one in the service's environment. The service's own `CLAUDE_CONFIG_DIR`, set to a directory with a login, is passed to none of them. Where Vigivela's login does not exist, the check before a run says `login` with the sentence naming `vigivela setup`, and no run is made.
3. **Where Vigivela's login may be.** An override inside the state directory, one that is not absolute, or one whose enclosing directory holds anything else, is refused: the service has no login of its own, and `vigivela doctor` names why. The enclosing directory is created 0700. A check command run with `VIGIVELA_WALL_READ` naming the enclosing directory's parent cannot read the login.
4. **The renewal's process.** It finds its login at the real path. A rename of the login file inside the wall changes the real file, as seen from outside the wall. It creates `<login directory>.lock` at its real place: the drill sees it from outside while the stand-in holds it. It cannot write the home directory or anything else of the user's, cannot read a project, a work copy or `~/.config/anthropic`, and sees no file of the service's state. The agent's process still cannot write its login. The stand-in tries each of these and reports what it was refused.
5. **The hosts.** The renewal's wall is given `platform.claude.com` and `api.anthropic.com`, and the command names `vigivela-renewal-not-a-model`; the agent's wall only `api.anthropic.com` (unit level, where the wall's needs are built).
6. **The Mac closures.** On a Mac, the renewal's profile closes the services named above, as global names and as XPC service names, and refuses writes under `Library/Keychains` of the real home. The agent's profile is as before. This is checked at unit level on the profile, and by the stand-in's attempts where a Mac runs the drill.
7. **An order survives a token that runs out.** The stand-in's token runs out: its runs fail as a program's whose login ran out do, unless a renewal made since freshened it. An order is then worked to its close with no person signing in. On the code before this task, the same drill waits as `login`; that is the red run.
8. **A login that has ended.** The renewal fails and the status says the program is not logged in; and separately, the status says logged in while three renewals in a row fail with 401. A `current` between them, or a change of the login file, starts the count again. Each time no run is made, and the order waits as `login` with the sentence naming `vigivela setup`. `vigivela doctor` shows it without naming the directory.
9. **A renewal that reached a model.** The stand-in exits 0 with usage. No run is made, the usage is on the order under phase `renewal`, and the order waits as `billing` with the sentence for this case. The service does not retry it, whatever the `resume` gate says. In a try-out, the try-out fails with the reason and its record holds the usage. The hold:
    - A second order, started then, makes no renewal and waits as `billing`, marked as caused by the hold, with the hold's sentence naming the first.
    - Two orders whose renewals join the queue before either starts, with the stand-in answering with usage: they spend once between them.
    - A held order with `resume` in `auto` is not retried by the service and is not counted against `resumeAttempts`.
    - The hold outlasts a restart of the service, and `vigivela doctor` shows it, naming the order and the ways to lift it.
    - A person's `vigivela retry` of either held order lifts it and allows one renewal. With the stand-in still answering with usage, the hold returns. With it answering as before, that order is worked to its close, and the other order stays waiting until it is retried.
    - A retry of a `billing` block not caused by the hold lifts nothing.
    - Running the try-out lifts it in the same way.
    - A run paid by a key, and the model API, are not held.
10. **A renewal that fails otherwise, and a token that runs out during a run.** Another error, a first authentication failure while the status says logged in, or a renewal that outlasts 60 seconds: each is recorded with its reason, and the run is still made. A run that then fails as `login`, or whose token the stand-in lets run out partway through, is renewed again. If that renewal is `renewed`, the block is `temporary_failure`; with `resume` in `auto` it is retried, renewed again and worked to its close. If it is `current`, the block is `login`.
11. **One renewal at a time.** Two orders run at once, and their renewals never overlap; the stand-in logs when each starts and ends.
12. **The login is never opened.** The stand-in's login file holds a made-up marker, which appears in no record, log, report or message. The events carry the outcome, the version, whether the file changed, the time and the masked excerpt only.
13. **The warnings.**
    - `vigivela doctor` and `vigivela setup` show the usage-credits note for Claude Code on a subscription.
    - `vigivela setup`, at step 2 with Claude Code on a subscription, starts the stand-in's sign-in in the terminal it was given, with `CLAUDE_CONFIG_DIR` naming Vigivela's login directory. On a Mac it does so under a profile that closes the keychain, and the stand-in's attempt to reach it is refused. Setup reads nothing of the sign-in, looks again, and names where the login and a typed key are kept; and `vigivela doctor` says when Vigivela's login is missing or its directory fails a check, and points to setup, naming no directory.
    - `vigivela doctor` names the `ant` sign-in for attention where the wall is off and `.config/anthropic/credentials` in the service's home holds an entry, in a project and outside one. It says nothing of it where the directory is empty or missing, or where the wall is on.
14. **The records.** The renewal's event, the usage phase `renewal` and the try-out record's usage field are covered by contract tests. The table `login_holds` is covered by unit tests of its writer and reader. A database of the version before this one is migrated: every usage row kept with its ID, the usage table's indexes and references as before, and `login_holds` added.
15. **The specification** says the above.
16. **The checks.** `bun run build`, `bun run typecheck` and `bun run test` pass on Linux and on a Mac.

These criteria prove that the service starts the renewal, walls it and acts on its answers. They do not prove what the real program does: that it renews behind Vigivela's wall, writes its file by a rename that reaches the real file, takes its lock where the wall lets it, and spends nothing. Those checks are live, on the user's word: trial 4 on the Mac (Open item 1), and in step 5 of the first version:

- a renewal on Linux and on a Mac with a real login of Vigivela's own;
- a day-long run on the Mac with no person signing in.

## Not in it

- **A check against each new version of the program** that the unknown-model call still renews at no cost. A changed program would show the outcomes `reached_model` and `failed`. A drill against a real program needs a login and is live.
- **Fewer renewals**, such as once every few minutes instead of before each run. Until the token's lifetime and the program's renewal rule are known, a run started long after the last renewal could fail partway through.
