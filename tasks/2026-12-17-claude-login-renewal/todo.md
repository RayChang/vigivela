# Keeping Claude Code's login alive behind the wall

Step 1 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"; record of the version: `tasks/2026-12-16-first-version/todo.md`, and of the trials: `tasks/2026-12-16-subscription-login-renewal/todo.md`, both on branch `docs/first-version-plan`). Branch `feature/claude-login-renewal`, from `feature/basic-policy-roles` at `9a719e1` (stacked on steps 2 to 4, all unmerged). The design is `design.md`.

## Decisions

- **The way (the user, 2026-12-16).** Way (a): the unmodified Claude Code renews its login before an order in a narrow wall of its own; Vigivela never reads, copies or passes on the login ("這三件事可以採取你的建議").
- **D9 of the first version (the user, 2026-12-17).** Paid usage credits are off on the user's account; `doctor` and `setup` add a note for every owner who chooses a subscription; no per-call spend cap in the first version.
- **D10 of the first version (the user, 2026-12-17).** The renewal never sees the `ant` sign-in; `doctor` warns where the wall is off and the machine holds one.
- **The renewal before every call, not once per order (main session, 2026-12-17).** An order's calls can be hours apart and the token's lifetime is not known; the program decides by itself whether to renew, and the call costs no tokens. To be revisited when the lifetime and the program's rule are known (`design.md`, "Not in it").

- **D11: Vigivela's own login, and only it (the user, 2026-12-17).** A login shared with the owner's own sessions cannot be renewed safely from behind a wall. The program's lock beside `~/.claude` cannot be given on Linux without showing the home directory, and a refresh token works once. So Claude Code signs in for Vigivela separately, through its own sign-in, into a directory only the service uses. The user then said that this is what they had meant from the start: Vigivela signs in with the Claude account and uses the plan. They did not mean reusing the login already on the machine, which the main session had assumed without asking. They agreed that Claude Code uses Vigivela's own login always, with no fallback to the machine's own login. A sign-in by Vigivela itself (its own OAuth) is not allowed: "developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow" (legal and compliance page, recorded 2026-12-16).
- **D12: trial 4 on the Mac (the user, 2026-12-17).** Agreed: signing in for Vigivela behind the closures, and the renewal with the renewal host alone (Open item 1).
- **D13: the dispatch table (the user, 2026-12-17).** Agreed: `dispatch.md`, six implementer tasks in order, each checked by a verifier, then the main session.
- **D14: the renewal reaches both hosts, and names a model of no provider (the user, 2026-12-17).** Trial 4 showed that with the renewal host alone the program renews and then never ends by itself, so the service would have to stop it on every renewal, perhaps while it writes its own files. The user agreed to open `api.anthropic.com` as well: the call ends by itself with "no such model", in about 1.5 s and at no cost (trial 4, B2 control). Two follow-ups:
  - The model's name becomes `vigivela-renewal-not-a-model`. The user's idea was a name no Claude model can ever have; the main session chose one that holds the project's name, so that no provider (Anthropic, OpenAI, Google) will ever ship it and the same name serves any later agent. Trial 4, B3 confirmed that the program still renews and still sends the call with it.
  - A renewal that reached a model (`reached_model`) pauses every Claude Code order on this login, not only its own, so the spending can happen once. `doctor` shows it until the owner decides. The design and its criteria are to be rewritten for this before task 5.
- **D15: setup's step 2, choosing who works and signing in (the user, 2026-12-17).** The user agreed to this flow:
  1. Setup lists what the service finds and Vigivela supports. The owner always ticks one, also when only one is found. Today that is Claude Code, and the model API with a key; Codex appears once it has an adapter.
  2. For a coding agent the owner then chooses an API key or a subscription's sign-in, each shown with who pays.
  3. **A key.** The owner types it at a prompt without echo, or names where it is kept. Setup says where it was put: the machine's key file, `<state directory>/secrets/keys.env` (`~/.local/state/vigivela/secrets/keys.env` by default). A key found in the environment is named and not used for being there.
  4. **A subscription.** Setup guides the sign-in itself: it starts the provider's own, unmodified sign-in in the owner's terminal, which shows an address and takes the code the owner pastes back, as in trial 4. On a Mac it closes the keychain to that program, so the login is kept as a file. Vigivela never reads the sign-in, the code or the login. Setup says where the login is kept: `~/.local/state/vigivela-claude/login` by default, and later `vigivela-codex` beside it for Codex.

  The owner first asked whether the key should live in `~/.config/vigivela`. The main session advised against it: `~/.config` is often backed up or synced as dotfiles, while the state directory is the owner's alone and hidden from every walled process. The user agreed to the flow with those places. The specification's step 2 ("setup shows the command and looks again, and never signs in") changes with it in task 8, shown to the user before the merge.

## Design checks (2026-12-17)

Two readers who wrote none of it, each fresh.

### First reader, on the first draft (544356c)

Its findings, and how the second draft (0878ccc) answers them:

1. Where the renewal and the stat live: a service-mediated action beside `spawn` runs it and takes the stat; the adapter names the command and reads the outcome.
2. The trials ran behind a hand-built wall, not Vigivela's; the `ant` sign-in is read while a login exists too; what changed in the directory: corrected in "What the trials settled".
3. The machinery: `write` paths in `WallNeeds` and `SpawnOptions` for both engines; an empty view as for the try-out; on a Mac a `write` path is not moved into the process's own home and `CLAUDE_CONFIG_DIR` names it as it is (a rename would replace the link); per-process closures on a Mac; the lock beside `~/.claude` cannot be given on Linux, answered by a login of Vigivela's own whose enclosing directory may be writable.
4. `reached_model` as `other` would be retried by the service: now `billing`. A 401 after a failed refresh is no longer `login_ended`: that needs the status to say not logged in, and a run failing as `login` after a renewal that failed blocks as `temporary_failure`. The usage phase `renewal` is a contract change, made additively.
5. D10 no longer needs a project or Claude Code as the executor; `XDG_CONFIG_HOME` dropped as unsupported; the Mac keychain case named as not covered.
6. "Per run", not "per call"; the queue per login directory is in the service's process.
7. Criteria for the lock at its real place and the rename reaching the real file; the live checks named as what the stand-in cannot prove.

### Second reader, on the second draft (0878ccc)

Six findings changed the design. Its findings, and how the third draft answers them:

1. **The login of Vigivela's own was said, not wired.** The check before a run, `claudeCodeNeeds`, setup's look and the agent's wall all go by the service's own `CLAUDE_CONFIG_DIR` (`src/service/server.ts:332`, `src/executor/claude-code.ts:94-102`, `:255`, `src/cli/setup.ts:375-381`). Answer: "When it is used" sets `CLAUDE_CONFIG_DIR` to Vigivela's directory for every process of the program the service starts; criterion 2 checks each.
2. **The override was unchecked and nothing made the directory private.** Answer: an override must be absolute, outside the state and runtime directories, and its enclosing directory must hold only it and its lock. The enclosing directory is created 0700 and kept from every other walled process, including through a wall directory of the machine. This is criterion 3.
3. **"`~/.claude` is never written" was too wide.** Answer: reworded. With the wall off the agent is unconfined with the login in force, as the owner chose.
4. **`claude auth status` probably does not notice a refresh token that is no longer accepted** (trial 1: it reads the file without looking at the token). So the `temporary_failure` rule could hide an ended login. Answer: three renewals in a row that fail with 401 or 403 are `login_ended`, whatever the status says. A run that fails as `login` is renewed once more, and that renewal decides the block. Its sentence names `vigivela setup`.
5. **The Mac closures.** The trials closed `com.apple.authd` both as a global name and as an XPC service name, and also closed `com.apple.securityd.*`. Answer: both forms, and the securityd services added.
6. **Two hosts against the user's "the renewal host only".** No trial tried `platform.claude.com` alone. With the model's host closed, a renewal could not reach a model at all. Answer: the model's host is opened only if trial 4 shows that renewal needs it (Open item 1).

Also added, from the same report:
- `billing` widened in the specification, for the case where a renewal reached a model, and a try-out's usage kept in the try-out's record (`usage_records.order_id` is NOT NULL).
- A migration for the usage phase, since `usage_records.phase` has a CHECK list (`src/store/migrations.ts:554`).
- `renew` offered wherever `spawn` is, and its process recorded apart from the attempt's.
- A renewal after a run that fails as `login`, which covers a token that runs out mid-run.
- `vigivela doctor` names no directory, by its own rule (`src/service/doctor.ts:4`). It points to `vigivela setup` for the sign-in command.
- The criteria now say what only the live checks prove.

Checked by the main session against the code: the usage table's CHECK list and NOT NULL order, and doctor's rule.

### Third reader, on the third draft (eafb2a0)

Four findings had to change. Its findings, and how the fourth draft answers them:

1. **"What holds" 4 still said two hosts.** Answer: it now says one host, with the second only if trial 4 decides. The constant is named: `CLAUDE_CODE_RENEWAL_HOSTS`.
2. **dispatch.md named test files that do not exist** (`test/unit/doctor.test.ts`, `test/unit/setup.test.ts`). `bun test` takes a missing path as a filter, so such a command can pass while running nothing. Answer: the real paths, new files named, and verifiers told to check that the files exist and their tests ran.
3. **Nothing added the login's enclosing directory to the hidden directories** (`src/service/server.ts:286`). Answer: the service adds it, and a path a process needs is shown inside a hidden directory. That is the agent's file and the renewal's `write` path. Tasks 2 and 3 say so.
4. **A `login` result is a person's block in the engine.** `temporary_failure` comes only from a retryable `error` (`src/engine/engine.ts:4943-4951`; `src/executor/adapter.ts:155`). Answer: the adapter renews within its own call and returns `error` with `retryable`, so the engine's failure path does not change. The refused-login sentence at `src/executor/claude-code.ts:594` changes with it.

Also taken:
- the count of authentication failures is kept in memory, reset by `renewed`, `current`, a new sign-in or a restart;
- 400 `invalid_grant` counts, and "Not known" says how a refused refresh is reported;
- the directory checks run at start and before each renewal, any other entry fails, and the default is defined from the state directory's parent;
- the try-out record gains a usage field (`src/store/tryouts.ts`);
- task 1 names the criteria it is the test base of.

Checked by the main session: the two test files are missing; the `login` and `temporary_failure` paths in the engine and adapter are as the reader says.

### Fourth reader, on the fifth draft (afb3b1b)

It found six things that had to change. All are answered in the design and in `dispatch.md`, except the first, which is the user's (Open item 2).
1. **Setup cannot start the sign-in.** The specification says setup "shows the command and looks again, and never signs in", and setup runs no process: it only asks the service. A process the service starts cannot have the owner's terminal. Answer: the design goes back to the specification's rule. On Linux the command shown is enough. How a Mac signs in with the closures is put to the user, and task 6 waits.
2. **A person's retry never reaches the adapter.** So the hold could not be lifted there. Answer:
   - the hold is kept by the service in a table of its own;
   - the renewal's queue checks and sets it;
   - the engine lifts it on a person's retry of a block marked as caused by the hold;
   - the try-out's handler lifts it before it runs.
3. **"Lifted by a person's retry" was not defined.** Answer:
   - A lift allows the next renewal, whoever's it is.
   - A retry of an order that only met the hold is a lift too.
   - A retry of a `billing` block not caused by the hold lifts nothing.
   - The other held orders stay waiting until retried.
   - Runs paid by a key, the model API and the wall off are never held.
4. **"Spends at most once" could fail.** Answer:
   - The hold is checked when a renewal's turn in the queue comes, not when it joins.
   - The usage and the hold are written in one transaction before the next renewal starts.
   - The claim is now "at most once that the service can see": a renewal stopped by its time limit gives no answer to read.
5. **The hold needed a table and a migration.** Neither `gate_holds` (per project) nor `machine_settings` (an executor's settings) fits. Answer: a new table, `login_holds`, whose rows are only added, with a migration. Criterion 14 names it, and asks that the usage table's rebuild keep its IDs, indexes and references.
6. **Doctor names the order or try-out of the hold, and no directory.** Answer: in criterion 9.

Worth considering, also taken:
- `reached_model` is now any sign of a model reached: exit 0, an answer that is not an error, any usage, or any cost.
- The stand-in's old model name is renamed in task 5, and none may be left.
- The sign-in on Linux is marked untried.
- Tasks 4 and 5 split the hold: task 4 owns the table, its writer and its reader; task 5 calls them.
- Criterion 9 checks that a held order with `resume` in `auto` is neither retried nor counted.

## Checklist

- [x] The design with acceptance criteria (`design.md`)
- [x] A reader who did not write it checks it against the design of autonomous delivery, the specification, the trials and the code (four readers; see Design checks)
- [x] Dispatch table, approved by the user (D13)
- [x] Build, red first: the renewal call and its wall, the outcomes, the event, the two warnings; drills with the stand-in (tasks 1 to 6, Build log)
- [ ] The specification, with the user's agreement (written in 6eb3b9a; to be shown to the user before merge)
- [x] The whole suite on Linux and on a Mac (Results)
- [x] Results

## Build log

- **Task 1, the stand-in (2026-12-17).** An implementer built it red first. The red run had 2 tests passing and 15 failing; the output is in the session's scratch folder, `task1/red.txt`. A verifier who did not write it gave `VERDICT: PASS`:
  - build: pass;
  - `test/unit/fake-claude.test.ts`: 17 pass;
  - unit and contract tests: 412 pass, 5 skip, 0 fail;
  - typecheck: pass;
  - the existing Claude Code drills: 55 pass.

  The main session corrected two lines of its header after the verifier's notes: the lock is taken only by a renewal that renews, and the probe runs only on the unknown-model answer. The verifier also named weak spots, left for the drills of task 5 to cover: the status and count of a not-logged-in run, the probe's `rename: null`, `renewal` without `tokens`, and a probe combined with a failing step.

- **Task 2, the walls (2026-12-17).** An implementer built it red first: 9 failing tests. It took three verifiers:
  - **First verifier: FAIL.** A hidden directory inside a `write` directory came uncovered when that `write` directory lay inside another hidden directory. The implementer fixed it, red first (`task2/red2.txt`: 41 pass, 5 fail).
  - **Second verifier: FAIL**, on two cases where a `write` path is related to the work copy:
    - one that holds the work copy made it writable;
    - one inside a read-only work copy ended read-only.

    Following the failure ladder, the main session fixed these by refusing the arrangement rather than ordering more mounts. The new `writeApart` in `src/engine/wall.ts` refuses, before anything is made, a `write` path that holds or lies within the work copy, a helper of the wall, the Java agent, the program's directory, or (on a Mac) the scratch root. The renewal's directory is apart from all of them. Red first: `task2-main/red.txt`.
  - **Third verifier: FAIL** on one point. The refusal named the program by its full path, so the message kept on the order held a directory. Fixed with `basename`, red first (`task2-main/red3.txt`). The same verifier then gave `VERDICT: PASS`:
    - build: pass;
    - typecheck: pass;
    - wall and sandbox-runtime tests: 48 pass, 1 skip;
    - unit and contract tests: 431 pass, 5 skip, 0 fail;
    - eight integration files: 135 pass, 6 skip, 0 fail, run before the last two-line fix.

    It also probed the real Linux wall with `touch` over every allowed arrangement and found nothing wrongly writable or wrongly read-only.
  - **Left open:**
    - The Mac rules (`macAdditions`, `macEnvironment`, `linkNeeded`) are checked as profile text only, here. Task 8's Mac suite must run them under `sandbox-exec`.
    - A `write` path that holds the wall's sockets is not refused. That is unlikely for a directory of the user's, and it is left as is.

- **Task 3, Vigivela's own login (2026-12-17).** An implementer built it red first (`task3/red.txt`: the new drill 0 pass, 3 fail; the new unit test would not load).
  - **How it works.**
    - `src/executor/claude-login.ts` holds the place and its check.
    - At start, the service sets its own `CLAUDE_CONFIG_DIR` to Vigivela's login directory, or deletes it when the check fails. The engine starts processes from the service's environment, and the wall passes that variable to Claude Code only (`CLAUDE_CODE_INHERIT`).
    - The enclosing directory joins the hidden directories.
  - **First verifier: FAIL.** The code was right, but some tests were too loose, and a few things would have failed on a Mac:
    - no drill of `VIGIVELA_WALL_READ` naming the enclosing directory's parent;
    - the Mac helper and a Mac branch still used `~/.claude`;
    - the hiding drill never looked from inside the wall;
    - the first drill accepted any login failure;
    - the live script fell back to a default with no login;
    - `login` itself was not checked.

    The same implementer fixed all of them (`task3/red2.txt` for the last). The main session pointed the Mac-only drill in `drill-mac-wall.test.ts` at Vigivela's login.
  - **Second verifier: `VERDICT: PASS`.**
    - build: pass;
    - typecheck: pass;
    - unit and contract tests: 434 pass, 5 skip, 0 fail;
    - six integration files: 90 pass, 0 fail.
  - **Left open:**
    - The Mac branches are checked by reading only. Task 8's Mac suite runs them.
    - No walled drill reads the value of `CLAUDE_CONFIG_DIR` inside the wall, only that it is present and that the login is found at the named path.
    - The doctor message for a refused place comes in task 6, from `checkClaudeLogin`'s reason. Task 5 calls the check again before each renewal.

- **Task 4, the records (2026-12-17).** An implementer built it red first (`task4/red.txt`: both new test files failing on the missing module).
  - **What it added.**
    - Migration 20:
      - rebuilds `usage_records` so its phase list takes `renewal`, keeping every row with its key (`order_id`, `call_id`) and rowid;
      - adds `tryouts.usage`;
      - creates `login_holds`, whose rows are only added and which refuses update and delete.
    - The public event `login_renewal` (`LoginRenewalEvent`, `RENEWAL_OUTCOMES`), and a `usage` field in the try-out record.
    - `src/store/login-holds.ts`:
      - `activeHold`, the newest row by rowid;
      - `setHold`, the usage and the `set` row in one transaction;
      - `liftHold`, which writes nothing with no hold standing;
      - `renewalEventPayload`, which masks and cuts the excerpt;
      - `recordRenewalEvent`.
    - A try-out's usage stays in the `set` row's cause and in `tryouts.usage`, because a usage record needs an order. That matches the specification's "counts against no project".
  - **Three one-line edits outside its list,** approved by the main session: `usage: []` in `src/service/tryout.ts`, and the table and phase lists in two unit tests.
  - **The verifier: `VERDICT: PASS`.**
    - build: pass;
    - typecheck: pass;
    - unit and contract tests: 443 pass, 5 skip, 0 fail;
    - three integration files: 49 pass.

    It migrated a version-19 database with every usage column filled, by its own script. Every row was kept with its rowid, and the references were unchanged.
  - **For task 5:**
    - `resumesMade` (`src/engine/engine.ts` around 4720) measures a wait against the event just before `resumed`. A `login_renewal` event written there would shorten the wait it reports.
    - No test yet reads an old try-out row (usage NULL) back as `[]`, or stores a try-out's usage and reads it back.
    - Tokens of 20 to 31 characters without a known prefix are not masked. The design asks only for long ones.

- **Task 5, the renewal and its outcomes (2026-12-17).** An implementer built it red first:
  - criterion 7's drill at the committed code waited as `login` (`task5/red-c7.txt`);
  - the new drill had 1 pass and 16 fail (`task5/red.txt`).
  - **How it works.**
    - The adapter names the command, the hosts (`CLAUDE_CODE_RENEWAL_HOSTS`, both), the Mac closures, and the pure functions `renewalExpected` and `readRenewal`. It renews before intake, work, each role run and the try-out, and again after a run that fails as `login`.
    - The engine's `renewLogin`/`renewTurn` keep one queue per login path, and check the hold when a renewal's turn comes. The renewal's wall has an empty view, `write` limited to the enclosing directory, and the closures.
    - They take the file's time and size before and after, ask the status when the answer was not the expected one, keep the 60 s limit and the count of authentication failures, set the hold before the next renewal, and write a `login_renewal` event.
    - A block caused by the hold gets the cause `billing_hold`, which `mayResume` never resumes. `liftIfRetried` lifts the hold on a person's retry of such a block. The try-out lifts it only where a renewal follows.
  - **First verifier: FAIL.**
    - Two drills went stale: one listed event kinds, one listed usage phases. The second was left over from task 4, whose verification missed it.
    - Canary runs got no renewal.
    - No drill counted renewals for role calls.
    - A hold met in a role call left no block a person could retry.
    - A 404 carrying only `modelUsage` was not counted as reaching a model.
    - The lift by an order that only met the hold was untested.
    - The try-out lifted the hold for any executor.

    The same implementer fixed them all (`task5/red2.txt`).
  - **Second verifier: `VERDICT: PASS`.**
    - build: pass;
    - typecheck: pass;
    - unit and contract tests: 456 pass, 5 skip, 0 fail;
    - the whole integration suite, 56 files: 659 pass, 19 skip, 0 fail.
  - **Left open:**
    - **No block to retry in two paths.** A hold met in the arbiter's call, or in the resolver's clarification, leaves no block, because a person there approves or replies rather than retries. The hold then stands until another held order is retried or a try-out is run. Task 6's doctor line must name both ways.
    - **A held review of the draft returns through intake,** so the draft is made again after a retry: one extra intake call.
    - **The renewal's process is tracked in memory only.** The wall ties it to the service (bubblewrap's `--die-with-parent`; the Mac lifeline), so a crash leaves none running.
    - **Mac only.** The Mac closures and `write` are checked by reading only, until task 8's Mac suite.
    - **No red run on record** for two drills: the count of role renewals, and the lift by an order that only met the hold.

- **Task 6, the warnings and setup's sign-in (2026-12-17).** An implementer built it red first (`task6/red.txt`).
  - **Doctor.** New findings:
    - the D9 note for a subscription;
    - Vigivela's login missing or its place refused, with the check's reason, pointing to `vigivela setup`, no directory, the wall on or off;
    - the hold, naming where it was set and both ways to lift it;
    - D10's `ant` sign-in with the wall off.

    They reuse the checks `executor` and `wall` with subjects of their own, because `DoctorFinding.check` is in contracts.ts.
  - **The read request `login.show`.** It gives setup Vigivela's login directory and the result of its check.
  - **Setup's step 2 follows D15.**
    - The list is always ticked. For Claude Code, the owner then chooses a subscription or a key.
    - A typed key: setup names the key file's place.
    - A subscription: setup starts `<program> auth login` in the owner's terminal, with `CLAUDE_CONFIG_DIR` naming Vigivela's directory; on a Mac, under a `sandbox-exec` profile that closes the keychain. It then looks again, names the place, and shows the D9 note.
    - Outside a terminal it starts no sign-in and names the one it would start.
  - **The stand-in** gains `auth login`.
  - **Defects I found before verification.** The implementer fixed them (`task6/red2.txt`).
    - The sign-in started only behind a wall and only for a missing login file. That contradicts D11, and left an ended login with no way to sign in again: the loop's remedy named `vigivela setup` itself.
    - Doctor and `login.show` created the enclosing directory; `checkClaudeLogin` gained `create: false`.
    - The key option's wording.
  - **Assumption: a key under Claude Code means the model API.** A key never enters the wall, so Vigivela makes the calls itself. Setup says so, and the default saved is the model API with that key. Falsified if the user wants the key option left out under Claude Code; it was told to the user on 2026-12-17.
  - **Verifier: `VERDICT: PASS`.**
    - build: pass;
    - typecheck: pass;
    - unit and contract tests: 460 pass, 5 skip, 0 fail;
    - the six named integration files: 110 pass, 1 skip (the Mac sign-in);
    - the other 50 integration files: 463 pass, 19 skip, 0 fail.
  - **Left open:**
    - the Mac sign-in under `sandbox-exec` runs only in task 8;
    - doctor's hold wording for a canary run has no test;
    - `LoginShowResult.walled` is answered but no longer read.

## Open items

1. **Trial 4 on the Mac: signing in for Vigivela, and the renewal host alone.** Two questions only the real program answers, both in one trial on the user's word.
   - On a Mac, Vigivela's own login must be kept as a file, and the program keeps a login in the keychain unless a write to it is refused. The sign-in of 2026-12-14 did that with the keychain's two services closed, and macOS showed a dialog whose "Reset To Defaults" must not be pressed (`tasks/2026-12-14-default-wall-and-agent-login/todo.md`, step 1). The renewal's closures (the authorization service and the security agent closed too) kept every dialog away in trials 2 and 3. Recommended: run `claude auth login` into a new directory behind those closures. If no dialog comes up, `vigivela setup` shows that command on a Mac.
   - Run the renewal call with `platform.claude.com` as its only host. If it still renews, the model's host stays closed to the renewal, and a renewal cannot reach a model at all.

   The live runs on a Mac (step 5) need this trial. The build with the stand-in does not.

   A consequence to settle after the trial. With the model's host closed, the renewal call can no longer end in the unknown-model error, which is the answer that tells `renewed` and `current` apart from `failed` in § 3 of `design.md`. A fresh token makes no renewal, and the call then fails on the refused model host. A stale one is renewed, and the call then fails the same way. So with one host, the outcome would rest on the login file's change and on the program's text for a refused host. Trial 4 records that text (B1, fresh; B2, stale). § 3 is rewritten from it before task 5 is built.
   Sent to the Mac's Claude on 2026-12-17 as `~/vigivela-transfer/trial-4.md` (sha256 `1913bd9c…6f0`). Part A and B1 run now with the user at the Mac. B2 runs once the token has gone stale, about 12 hours later.

   **What parts A and B1 showed (2026-12-17).** Run by the Mac's Claude with the user signing in from a remote computer. The report is `~/vigivela-transfer/trial-4-report.md` on the Mac, sha256 `e2a57ad3…`. Claude Code 2.1.350.
   - **A, the sign-in, succeeded.** The run was `claude auth login` with `CLAUDE_CONFIG_DIR=~/.local/state/vigivela-claude/login`, behind the trial's closures: every keychain and authorization service was closed as a global name and as an XPC service name, and writes under `~/Library/Keychains` were refused. The proxy allowed every host and logged them.
     - It exited 0. It printed a `https://claude.ai/oauth/authorize?...` URL and asked for a code. The user opened the URL elsewhere and pasted the code, and no local callback was needed.
     - `login/.credentials.json` is a regular file, mode 0600, made by the program. The program made `login/` with mode 755.
     - No dialog process appeared (the processes were polled every 0.2 s). The user could not see the screen, so their own answer is not evidence.
     - Hosts: `platform.claude.com` once, then `api.anthropic.com` twice.
     - Refused: keychain lookups only, by `security` and by the program. No file was refused.
     - Nothing appeared beside `login`. The status says logged in, `max`, with the login ending 2027-01-15.
     - LaunchServices was not closed, and the program ran `open`, so a browser tab probably opened on the Mac unseen.
   - **B1, the renewal call with a fresh token and `platform.claude.com` alone.** The program never tried `platform.claude.com`. It went straight to `api.anthropic.com` and kept retrying it with back-off: 9 tries in 111 s.
     - It gave no answer and was stopped at the limit after 124 s (the trial's limit was miscounted).
     - Standard error held only `[claude-code:unrecognized_model] {"model":"claude-no-such-model-0","query_source":"sdk"}`, which is written before any connection.
     - The login file was unchanged and no lock appeared.
     - Other entries changed in `login/`: `.claude.json` was rewritten, with a backup, and `.last-cleanup`, a `plugins/store` file and an empty `sessions/` appeared.
     - Refused: 71 removals under `~/Library/Caches/claude-cli-nodejs/`.
   - **What B1 means for the design.** With the renewal host alone, a renewal with a fresh token never ends by itself: it runs to the time limit. Before every run it would cost the whole limit, and it would end as a timeout. Two ways, to be put to the user once B2 shows what a stale token does:
     - open the model's host as well, as in trial 3. The answer then comes in about a second, with the outcomes of § 3, and with the small risk of reaching a model that § 3 already stops;
     - keep the renewal host alone, and give the call a short limit. A file that changed is `renewed`, and the call is stopped at once. A call that runs out the limit with the file unchanged is `current`. A refresh that failed then shows only in the run that follows.
   - **Outside the trial.** Before it, the user ran `claude auth login` by hand without `CLAUDE_CONFIG_DIR`, which signed in the Mac's own Claude Code; the trial directory stayed empty. The first scripted attempt failed in the script (Bun cannot use kqueue on `/dev/tty`) and contacted no host.
   - **B2, with a token made stale by hand (2026-12-17).** The user asked for it, so as not to wait for the token to run out. It was for the test only and changed no rule. Section 5 of the same report, sha256 `71129b21…`.
     - **The change.** The Mac's Claude set the login file's one `expiresAt` (`claudeAiOauth.expiresAt`, in milliseconds) to a minute ago, with `jq` into a temporary file and `mv`. No value was printed. The other fields, the key paths, the size and the mode were checked equal, as true or false only.
     - **With `platform.claude.com` alone:**
       - `platform.claude.com` was allowed at +0.27 s, and `login.lock` appeared as a directory and went away.
       - The login file was replaced by rename at +0.72 s, with `expiresAt` in the future.
       - Then `api.anthropic.com` was refused 7 times with back-off, until the 60 s limit stopped the call (exit 143, no answer). Standard error held only the unrecognized-model line.
     - **With both hosts, the control:**
       - The file was renewed at +0.80 s, and `api.anthropic.com` was reached once at +0.86 s.
       - The call ended in 1.4 s: exit 1, `api_error_status` 404, `total_cost_usd` 0, all usage 0.
     - **In both runs**, only keychain lookups were refused. `loginExpiresAt` was unchanged, 2027-01-15.
   - **What this settles.** The program renews when its token is stale, with the renewal host alone too; afterwards it never ends by itself unless the model's host answers. With one host the service would have to stop the program on every renewal:
     - at once once the file changed and the lock is gone;
     - or after a short limit when no lock appeared.

     Stopping it every time risks catching it mid-write of its own files. Put to the user on 2026-12-17: open both hosts (about 1.5 s, a clear answer, the program ends by itself), or keep one host and stop it each time.
   - **B3, a model name of no provider (2026-12-17, Claude Code 2.1.350).** The user agreed in the Mac's pane, as a test, to the same change of `expiresAt` as in B2, and asked that the version be recorded. Section 6 of the report, sha256 `e6f4c8a0…`.
     - **B3a, stale:**
       - `platform.claude.com` at +0.25 s; the lock taken and dropped; the file rewritten at +0.75 s;
       - `api.anthropic.com` at +0.78 s;
       - exit 1 after 1.24 s: `api_error_status` 404, `terminal_reason` `api_error`, cost 0, all usage 0.
     - **B3b, fresh:** only `api.anthropic.com`, at +0.16 s; no lock; the file unchanged; exit 1 after 0.85 s with the same answer and no usage.
     - **Standard error** in both held only `[claude-code:unrecognized_model] {"model":"vigivela-renewal-not-a-model",…}`. That is a local notice, not a refusal.
     - **Refused:**
       - B3a: keychain lookups (SecurityServer 18, authd 1);
       - B3b: one keychain lookup, one write under `~/.local/state/claude/locks/`, and one run of a set-user-ID program, besides SecurityServer 4.

       The Mac's Claude also corrected B1: it had one refused set-user-ID run, missed at first.
   - **What this settles:** D14 holds, and the design's fifth draft takes it in, with the hold. How a Mac signs in is Open item 2.
   - **The natural B2** (the token running out by itself): seen, in Vigivela's own renewals rather than with `b-call.sh`. When the reminder fired at 2026-12-18 09:07, round 3 of step 5 (`tasks/2026-12-17-live-subscription-runs`) was running on the Mac, so the look was made by stat only and nothing renewed by hand, as agreed with the user the evening before: the login file 0600, 699 bytes, last changed 2026-12-17 20:58:40 local. The renewals that ran out by themselves:
     - Round 2 on the Mac, 2026-12-17 12:58:41Z: the token of B3 (11:22 local), about 9.6 hours old, renewed in 1.6 s.
     - Round 3 on Linux, 2026-12-17 19:07Z: the token of step 5's sign-in (round 1), still current at 13:07Z, renewed before round 3's second order.
     - Round 3 on the Mac, 2026-12-18 01:11:37Z: the token of 20:58 local, about 12.2 hours old, renewed in 1.4 s, the login file's time moved to 09:11:36 local, size unchanged; the order succeeded.
     No hold, no keychain dialog, no person in any of them.
2. **How a Mac signs Claude Code in for Vigivela: decided, D15.** Setup guides the sign-in itself, on both systems. What follows is the question as it was put. On a Mac a plain `claude auth login` puts the login in the keychain, where Vigivela's agent cannot use it. Trial 4 kept it as a file by signing in behind the closures. The specification says setup only shows a command and never signs in (fourth reader, finding 1). Ways:
   - (a) A small command of Vigivela's, such as `vigivela claude-login`. The owner runs it in their own terminal. It starts the unmodified `claude auth login` there, with the keychain closed and the login directory named. The terminal is handed straight to the program, so Vigivela sees nothing of the sign-in. It needs a new command in the specification. This is the main session's recommendation.
   - (b) Setup prints a `sandbox-exec` line with the closures for the owner to copy. No new command, but the line is long and easy to get wrong.

   Task 6 waits for this.

3. **On a Mac, a login of Vigivela's own outside the service's home leaves the agent unable to write beside it.**
   - **What the Mac wall does.** It moves an inherited variable that names a directory of the service's home (here `CLAUDE_CONFIG_DIR`) into the process's own home. There it links the login file, and the process may write beside it.
   - **Outside the home, nothing moves.** The wall shows only the login file where it is, so the directory around it can be neither listed nor written (`src/engine/sandbox-runtime.ts`, `inOwnHome`). By default the login lies in the home (`~/.local/state/vigivela-claude/login`), so the default is not affected. A state directory or `VIGIVELA_CLAUDE_LOGIN_DIR` outside the home is.
   - **How it was seen.** The real program writes files beside its login on every call (trial 4: `.claude.json`, `backups/`, `sessions/` and others). What it does when it cannot is untried.
   - **The drill.** The Mac's run of 331dc77 showed it: drill-claude-code keeps the login outside the test's home. The drill now states the Mac's behaviour, `ownWritable` false, with this item named.
   - **Ways:**
     - (a) the Mac wall moves such a directory into the process's own home as well, under a fixed name, and links the needed files there;
     - (b) `vigivela doctor` warns on a Mac when the login lies outside the home;
     - (c) leave it, since the default is not affected.
   - **Recommended: (a).** It keeps the agent's view the same wherever the owner keeps state. It changes a rule of the Mac wall (today `FAR_DIR` stays, `test/unit/sandbox-runtime.test.ts:301`), so it needs the user's word.
4. **A file the tests left on the Mac.** Before 331dc77, the Mac's test helper resolved the relative login directory of a doctor drill against the checkout. That left `relative/login/.credentials.json` (a made-up line, 26 bytes) as an untracked `relative/` in the Mac's review checkout `.worktrees/review-claude-code-roles`. 331dc77 stops the helper from writing there. Closed (2026-12-17): the user asked the Mac's Claude in the Mac pane to delete it; it checked that `relative/` was untracked and held only that file, removed it, and the review checkout's `git status --short` is empty at `fe44c80`.

## Results

Starting commit: `9a719e1`, on top of the basic policy roles (`e8f02ad`). The branch is `feature/claude-login-renewal`. The code is in `cc7ceb5`, `89a5300`, `3b33101`, `60518b2` and `2c3780a`; the specification in `6eb3b9a`; the knowledge base in `d3ed8da`; the Mac fixes of the tests in `331dc77` and `fe44c80`.

**The criteria.**

| Criterion | Evidence |
|---|---|
| 1, one renewal before each run | `drill-claude-login-renewal`: intake, work, the two runs of a judgment, the review of the draft, the try-out and a canary run; none with the wall off or a key (task 5) |
| 2, the login in force | `drill-claude-login` (task 3) |
| 3, where the login may be | `drill-claude-login`, `doctor.test.ts` (tasks 3 and 6) |
| 4, the renewal's process | `sandbox-runtime.test.ts`, `wall.test.ts`, `drill-claude-login-renewal` (tasks 2 and 5) |
| 5, the hosts | `claude-code.test.ts` (task 5) |
| 6, the Mac closures | unit tests of the profile; the Mac's run of the setup drill under `sandbox-exec`, where the stand-in's write under `Library/Keychains` was refused |
| 7, a token that runs out | the first drill of `drill-claude-login-renewal`; red at the code before task 5 (`task5/red-c7.txt`) |
| 8, a login that ended | `drill-claude-login-renewal`, `claude-code.test.ts` |
| 9, a renewal that reached a model, and the hold | `drill-claude-login-renewal`: the hold met in a second order, two orders spending once, a retry by either order, a retry that lifts nothing, the try-out, the hold in a role call; `doctor.test.ts` for doctor |
| 10, other failures, and a token that runs out during a run | `drill-claude-login-renewal` |
| 11, one renewal at a time | `drill-claude-login-renewal` |
| 12, the login never opened | the marker searched in the log, the database and its WAL, status and report |
| 13, the warnings | `doctor.test.ts`, `setup.test.ts` (task 6) |
| 14, the records | `test/contract/login-renewal.test.ts`, `login-holds.test.ts`, the migration check (task 4) |
| 15, the specification | `6eb3b9a`, to be shown to the user before merge |
| 16, the checks | below |

**Mutation check.**
- **The outcome function.** Each of 12 changes to `readRenewal` and `renewalExpected` turned `test/unit/claude-code.test.ts` red. The changes: exit 0, a non-error answer, the cost, `modelUsage`, the output tokens, a timeout, the 404, renewed and current swapped, the third failure off by one, the status, 403, `invalid_grant`.
- **The engine.** A hold not met at the renewal's turn turned 4 drills of `drill-claude-login-renewal` red. A retry that never lifts turned 5 red.
- Output: `mutation/result.txt` and `mutation/engine-result.txt`, in the session's scratch folder.

**Linux.** At `d3ed8da`, the code of `2c3780a`:
- `bun run build`: exit 0.
- `bun run typecheck`: exit 0.
- `bun run test`: 1133 pass, 25 skip, 0 fail; 1158 tests in 99 files, 1967 s. Conformance gave the same results as MemorySaver.

The test files changed in `331dc77` and `fe44c80` change nothing on Linux. They were run again there:
- the five files of `331dc77`: 64 pass, 1 skip, 0 fail;
- `drill-claude-code` at `fe44c80`: 13 pass, 0 fail.

**The Mac**, run by the Mac's Claude in its review checkout from bundles:
- **At `2c3780a`.** build and typecheck exit 0. `caffeinate -is bun run test`: 1100 pass, 49 skip, 9 fail. All nine came from the Mac's test helper: it made a login for every drill, including the drills of a missing login. Fixed in `331dc77`.
- **At `331dc77`.** The five files: 60 pass, 4 skip, 1 fail. `caffeinate -is bun run test`: 1108 pass, 49 skip, 1 fail, 0 unhandled errors; 1158 tests in 99 files, 1024 s.
  - Conformance, run alone, gave the same results as MemorySaver.
  - The failure was `drill-claude-code`: on a Mac the agent cannot write beside a login that lies outside the home (Open item 3). The drill states that in `fe44c80`.
  - The keychain drill of setup ran and passed.
  - The skips new since `e8f02ad` are six, each by an explicit condition: the bubblewrap engine, and a real wall on Linux.
- **At `fe44c80`.** build and typecheck exit 0. `drill-claude-code`: 12 pass, 1 skip (the bubblewrap engine), 0 fail, 0 unhandled. Since `331dc77` only this test file and the task file changed, so the Mac's whole suite passes but for nothing.

**Pending.**
- The specification, shown to the user before merge.
- The merge, on the user's word.
- The live checks of step 5 of the first version: a renewal with a real login of Vigivela's own on Linux and on a Mac, and a day-long run on the Mac.
- ~~The natural B2 on the Mac~~: seen in step 5's renewals (Open item 1).
- Open item 3 (item 4 closed).

