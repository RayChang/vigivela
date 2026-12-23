# Stage 1b on a Mac: the wall's engine on macOS

Started 2026-12-14 on a Mac, on branch `feature/mac-wall-engine` from `origin/develop` at `43eacb5`. The brief below was prepared on the project's Linux machine and is kept unchanged. Where it and the repository disagree, the working notes say so.

## Checklist

- [x] Baseline on this Mac: `bun install`, `bun run build`, `bun run typecheck`, `bun run test`, counts and every failure recorded (Results, "Baseline")
- [x] Reading: design 5.1 and U7 to U10; the real-executors task file (criteria 12 to 20, invariants, S16, S18 to S28, S57 to S66, the two Mac follow-ups); the KB pages; the wall code and drills
- [x] Trials with `sandbox-exec` on this Mac: what the runtime's profile leaves open, the system list (Working notes, "What the trials found")
- [x] The test suite on a Mac without the wall: tests that assume Linux get a darwin branch or an explicit platform skip; no test reaches the user's keychain
- [x] The Mac wall in `src/engine/sandbox-runtime.ts`, behind `process.platform === 'darwin'`: the runtime's command taken apart and checked, the profile with this wall's additions, the environment, a scratch directory per process, the reaper and its lifeline, the hidden directories
- [x] The wall drills and the drills that use a wall pass with `srt` on the Mac
- [x] New drills, each seen red first: the keychain, leftovers in three cases, scratch space, names in another case, the real agent's login
- [x] Mutation pairs: each protection removed once, the named drill fails
- [x] `bun run build`, `bun run typecheck`, `bun run test` on this Mac
- [x] What should change in `docs/` (written here, not done), KB capture, Results
- [x] Independent verification (`dispatch-verifier`, fresh context) → `VERDICT: PASS`
- [x] Linux check on the project's Linux machine: build, typecheck and the suite on the branch and on develop, compared test by test (Results, "Linux check")

## Acceptance criteria

The brief's "Acceptance" section, items 1 to 7, unchanged. In addition:

8. No test run on a Mac starts the system's `security` program against the user's keychains (`grep -rn "security" test/` shows each use behind a stand-in or behind the drill's own keychain, and the drill of the keychain checks the user's search list before and after).
9. On Linux nothing a drill asserts changes: every Linux assertion that this round touches is kept on the Linux path verbatim, and Results lists each shared file this round changed, for the Linux machine to check.

## Working notes

### Invariants

- The wall denies everything and allows back what a process needs; nothing is opened to make a drill pass.
- Linux paths are unchanged: what is new runs only where `process.platform === 'darwin'`.
- Nothing of this machine or its owner goes into the repository (the brief's last section). Outputs of trials were masked before they were looked at where they could hold a name.
- No test, trial or drill reads, lists or changes an item of the user's keychains, or leaves the user's search list changed.

### What the trials found

The runtime's own macOS profile (0.0.83), measured with `sandbox-exec` on this Mac (macOS 27.2.1, arm64):

- `(deny default)`, then: any program may be executed; signals and process information only for processes of the same sandbox **instance** (a second `sandbox-exec` with a byte-identical profile cannot signal the first); `kill -KILL -1` inside reaches only the processes of its own sandbox, also those that left their group and session (tried with `SIGURG` and a host process that traps it: not reached).
- Reads: everything is denied except what is allowed, but `(allow file-read-metadata (vnode-type DIRECTORY))` lets a process `stat` any directory of the machine (its existence, owner and times, not its listing).
- **Allowing `/System` opened the data volume, in an early profile.** In a trial with the runtime's own profile and a deny of the home by path, `cat /System/Volumes/Data/Users/<user>/<file>` read a file of the home directory, because `/System/Volumes/Data` is where the data volume is mounted. The Mac list therefore never holds `/System` itself. With the wall's final profile (everything outside what is shown denied), a later trial found that showing `/System` does not open a file of the home that way, and that `/System/Volumes/Data/private/etc/hosts` is readable without `/System` shown: the system resolves the data volume's path to the real one before the profile is asked. Leaving `/System` out is now a second protection, and no drill can catch its removal (T5, mutation 6).
- Writes: the runtime always allows `/private/tmp/claude` (shared by every process it confines) and a few device files.
- The environment: the runtime prefixes `env` with its proxy variables and `TMPDIR=/tmp/claude`, and composes `JAVA_TOOL_OPTIONS` with the service's own value.
- Mach services it allows include the keychain's (`com.apple.SecurityServer`, `com.apple.securityd.xpc`), LaunchServices, power management, distributed notifications and system sounds.
- What a process learns about the machine with the runtime's profile: the host name (`hostname`, `uname -n`, `os.hostname()`, via `kern.hostname`), every network interface with its IP and MAC address and the routing table (`ifconfig`, `netstat -rn`, via `net.routetable.*`), and the machine's serial number and hardware UUID (`ioreg -l`, via IORegistry properties). Denying `kern.hostname`, `net.routetable.*` and `iokit-get-properties` closes all three; `uname -s/-m/-r` and Bun still work (`os.hostname()` answers `unknown`), `uname -n` and `uname -a` fail.
- Setuid programs cannot be started inside (`/bin/ps`, `/usr/bin/top`: "Operation not permitted"), so a drill counts its processes another way.
- The system list found by trial for the drills: `/usr`, `/bin`, `/sbin`, `/System/Library`, `/private/etc` and the link `/etc`, `/private/var/select` (`/bin/sh` reads it to pick its shell), `/private/var/db/timezone` (the local time zone) and the link `/var`. `/usr/bin/git`, `make` and `python3` are stubs that need the active developer directory (`/Library/Developer/CommandLineTools`); it is not in the list, and an owner who wants them lists it.

- **Rules for a named operation beat rules for a wildcard, whatever their order.** The runtime's `(allow file-read-metadata (vnode-type DIRECTORY))` wins over a later `(deny file-read* ...)`, and its `(allow file-write-unlink file-write-create (subpath "/private/tmp/claude"))` wins over a later `(deny file-write* ...)`: a process could still create and remove files in the shared scratch directory. Every deny this wall adds therefore names `file-read-data`, `file-read-metadata`, `file-write-create`, `file-write-unlink` and `file-write-data` besides the wildcards.
- **A deny can answer "no such file".** `(with errno 2)` on a deny makes the call fail with `ENOENT` instead of `EPERM`. Without it a process tells a file that exists (`EPERM`) from one that does not (`ENOENT`) anywhere on the machine, and can `stat` any directory (owner, times). With it, everything outside what is shown answers as if it did not exist; only the directories that lead to something shown (`/private`, `/private/tmp`, the parents of the work copy) can be `stat`ed, and listing them is refused.
- Denying `file-read-data` on `/` makes every program abort (`SIGABRT`): the names in `/` (`Applications`, `Library`, `System`, `Users`, `Volumes`, `opt`, …) stay listable.
- A compiled program reads the whole process table of the machine through `sysctl` (`kern.proc.all`: 1177 processes); `ps` cannot start, but the table is readable. Denying `kern.proc.all`, `kern.proc.pgrp.*` and `kern.proc.pid.*` closes it; Bun, perl and the shell still run.
- The user's name stays readable (`id -un`, `whoami`, `logname`) through Open Directory, as on Linux through `/etc/passwd`. `dscl`, `scutil --get ComputerName`, `sysctl hw.model`, `sysctl kern.uuid` and `who` give nothing with this wall's additions.

- Bun writes its transpiler cache into the home directory it is given (`~/Library/Caches/bun/@t@/…` on a Mac) when it runs a source file. Behind this wall that home is the process's own scratch home, so a drill that lists the home sees `Library` the process made itself, not anything of the user's.
- S1 (the scout's run of the drills, 2026-12-14): 27 failures from Linux-only test mechanics (`/proc`, the bubblewrap engine, Linux messages, `Read-only file system`), 2 from the Mac's answer for the state directory (listing refused instead of two names), 3 others (listing order, the Bun cache above, a drill that relied on the default wall). drill-standing-check:219 looked like a protection that failed, and is not: the write to `TEST/unit.sh` was refused (the assertion before it passed, and `test/unit.sh` kept its content); the drill's last check, `existsSync(join(project, 'TEST'))`, answers true on a case-insensitive file system because `test/` exists. Corrected on 2026-12-14 after reading the drill; it goes to T4 as a darwin branch that compares the names `readdirSync` gives.

### Decisions

1. **Where it is built.** On a Mac `sandboxRuntimeWall` hands over to `macWall` (end of `src/engine/sandbox-runtime.ts`). The runtime builds its profile and proxy as on Linux; this wall takes the runtime's command apart (`env NAME=VALUE... /usr/bin/sandbox-exec -p PROFILE /bin/sh -c COMMAND`), checks it word by word, and refuses with `WallRefusal` when it has another form. Reason: the runtime's command is the only interface to its profile, and a form this wall does not know could drop a protection.
2. **The profile.** The runtime's profile, then this wall's additions (`macAdditions`), all denies but the metadata of the directories that lead to something shown. Every deny names the specific operations (see the trials) and answers `ENOENT`. Closed: the keychain's services and the other services in `MAC_CLOSED_SERVICES`, distributed notifications, `kern.hostname`, `net.routetable.*`, `kern.proc.*`, every IORegistry property, POSIX shared memory and semaphores, the runtime's shared scratch directory, everything outside what is shown, and the hidden directories inside what is shown (state, runtime, every registered project's `.vigivela/secrets`), except the process's own copy, scratch directory, lifeline and the runtime's agent for Java. Reason: S19 (show what Linux shows and no more) and U8.
3. **The system list** (`MAC_SYSTEM_DIRS`) is what the trials needed: `/usr`, `/bin`, `/sbin`, `/System/Library`, `/private/etc` and the link `/etc`, `/private/var/select`, `/private/var/db/timezone`, the link `/var`, and the device files a program reads. Never `/System` (it names the data volume). The developer tools (`/Library/Developer/CommandLineTools`, which `/usr/bin/git`, `make` and `python3` need) are not in it: an owner who wants them lists the path in `VIGIVELA_WALL_READ`. Reason: kept as short as the drills allow (point 1).
4. **Scratch space (point 5).** Each process gets `<state>/wall/scratch/<id>/home` as `HOME` and `<state>/wall/scratch/<id>/tmp` as `TMPDIR`, mode 0700, shown to that process and to no other. `release` removes both when the process ends; a service that was killed leaves them, and the next start of the wall removes the whole scratch area. The shared temporary directories (`/tmp`, `/private/tmp`, `/var/folders`) are not shown at all, and the runtime's shared `/private/tmp/claude` is closed for reading and writing. **What holds in place of "not on the host":** the files are on the host's disk, in the service's state directory, while the process runs; another process of the wall cannot reach them, the next process never sees them, and a process of the user outside the wall can (as it can read the state directory). Reason: a Mac has no private mounts.
5. **A file the program needs under the home directory** (a coding agent's login, from `needs.read`) is found where the program looks: the process's own home holds a link to it, and what the link leads to is shown read-only. Reason: the same as Linux's `saw.home`; the file never leaves where its owner keeps it.
6. **The environment.** `walledEnvironment` as on Linux, plus the runtime's proxy variables. `TMPDIR` is the process's own, not the runtime's shared `/tmp/claude`; `JAVA_TOOL_OPTIONS` carries the runtime's agent and not the service's own value. Reason: point 2 (no variable of the service beyond `walledEnvironment`).
7. **What a process leaves running (point 4).** The service starts a supervisor (`/bin/sh`, outside the sandbox) that starts the reaper (`/bin/sh`, inside), which starts the program and waits for it. In a sandbox `kill -KILL -1` reaches every process of that sandbox and no other, also those that left their group and session, and the reaper itself. Normal end: the reaper reports the status on descriptor 3, then sweeps; the supervisor exits with that status or re-raises its signal. Time limit or cancel: the service's `TERM` to the group reaches the reaper, which sweeps. The service killed: the lifeline, a FIFO only the service holds open for writing (`r+`), reaches its end, and the reaper's watcher sweeps; `release` closes it too. Reason: a Mac has no process namespace; the prototype passed all five cases.
8. **No bridges on a Mac.** The runtime's proxies run inside the service's own process and its log monitor is off: the Mac engine starts no process of its own, so criterion 18 does not apply. The bridges drill is skipped on a Mac with this reason.
9. **The default wall stays bubblewrap.** On a Mac it reports itself unavailable with the remedy `Run the service with VIGIVELA_WALL=srt for the wall this system has`, not "Install bubblewrap"; the sandbox runtime wall's own remedy on a Mac is `Fix what the service log names`. Reason: point 7 and the rule that the default engine does not change.
10. **Tests on a Mac.** The harness sets `VIGIVELA_WALL=srt` on darwin (a drill that asks for another wall still gets it); the bubblewrap engine's drills are skipped on darwin by `engineMissing` with this file as the reason; Linux-only mechanics get darwin branches from `test/helpers/wall.ts` (`SETSID`, `COUNT_PROCESSES`, `macProcesses`); the terminal tests use the BSD `script`. Reason: no silent skips, Linux assertions unchanged.
11. **Delegation.** The remaining work is split per `dispatch.md` (re-planned at the user's request).

12. **The real agent's login on a Mac: an honest stop now, the rest the user's.** Behind the Mac wall, a Claude Code that says it is logged in while it has no login file is reported as `login_required` with a message that says its login is in the keychain, which no walled process reaches, and names what the owner can do (the model API with a key, or `VIGIVELA_WALL=off`). The agent is not started, the order waits for a person (`executor_login`), and no message names a directory or a tool to install. Before this, the agent was started and the order was blocked with `executor_error: Claude Code ended with success: Not logged in · Please run /login`, which tells a logged-in owner to log in. Reason: the brief asks for an honest stop and not to decide for the user; the options for going further are open item 1.
13. **"The existing stand-in drills must pass behind the Mac wall"** is read as: the drills that run the stand-in behind a wall. They pass (drill-claude-code's walled drill, drill-key-file's, and on a Mac every drill that keeps the default wall). Forcing every drill of drill-claude-code behind the wall gave 3 pass and 8 fail, all from the drills' design and not from the Mac: some assert that there is no wall (`off`), and the others read the stand-in's record of its calls, which it writes into its own directory, read-only behind any wall (on Linux too). Falsified by: a drill of drill-claude-code that fails behind the Mac wall for a reason the Linux wall would not give.

14. **What outlives a reaper is ended by the service, from outside its sandbox (the user's decision on open item 2).**
    - A process of a run is a process of this user that is sandboxed, may read the run's scratch directory, and may not read `<state>/wall/elsewhere`, a directory no run is shown. The system answers both questions through `sandbox_check`, called with `bun:ffi`. On arm64 the variadic path is passed as the ninth argument, which lands on the stack where a variadic callee reads it.
    - The second test is needed. On this Mac, 130 sandboxed processes of the user (the system's helpers, and the coding agent's own sandboxed tools) may read a directory under `/private/tmp`. All of them but the run's process may also read the directory beside it.
    - The service ends a run's processes when it releases the run, for every run directory left when the wall starts or closes, and in a trial at start. A wall that cannot find the processes of a trial run reports itself unavailable, rather than promising a teardown it cannot do.
    - The record of a run that was under way is its scratch directory, which the service writes before the run starts. It is per process, and checks have one as well, where an order has none.
    - The reaper, its watcher and the lifeline stay: they end everything when nothing has ended the reaper.
    - The time limit adds no case. While the reaper lives, the service's signal reaches it and it sweeps. Once a program has ended its reaper, its run ends at once, because the supervisor reads no status, and is released.
    - Falsified by: a process of a run that the query does not find (the drills fail), or an unrelated process it finds (the unit test fixes the rule; the trial counted the system's own).

### Shared code changed (for the Linux machine to check)

- `src/engine/wall.ts`, `detectWall`'s bubblewrap branch: a darwin-only early return before `findProgram('bwrap')`. Linux: unchanged path.
- `src/engine/sandbox-runtime.ts`, `sandboxRuntimeWall`: a darwin branch before the platform check; the message for other systems now says "built for Linux and macOS". `programAt` takes only the options it reads (type change, same behaviour). Linux: same path, same messages.
- `test/helpers/harness.ts`: `VIGIVELA_WALL=srt` added to the sandbox env on darwin only; a BSD `script` branch on darwin only.
- `test/helpers/wall.ts`: `bridgePrefix` returns `[]` on darwin; new Mac helpers. Linux: same values.

- `src/executor/claude-code.ts`, `probeClaudeCode`: a third parameter `{ loginAsFile }`, false by default. `src/service/server.ts` passes `loginAsFile: process.platform === 'darwin' && wall.containment.mode === 'srt'`. Linux: always false, same path.
- `test/helpers/claude.ts`: on darwin a made-up `.claude/.credentials.json` in the drill's home unless the script says `login: 'keychain'`. `test/helpers/fake-claude.ts`: a `login: 'keychain'` mode (only behind the runtime's wall) and a `library` field in what it saw (empty on Linux unless a home holds `Library`). `test/integration/drill-claude-code.test.ts`: `mkdir(..., { recursive: true })` for the login's directory.
- `test/integration/drill-key-file.test.ts`: two listing comparisons sorted on both systems, same expected values.
- `src/engine/wall.ts`: new `foldPath` and `samePath`, which are the identity off darwin. `within` compares folded paths. Linux: the same comparison.
- `src/project/secrets.ts` (`isSecretsDir`), `src/engine/workcopy.ts` (the skip of a hidden directory), `src/engine/projectview.ts` (the listing filter) and `src/project/discovery.ts` (`inspectFile`, still `isWithin`, with both arguments folded): each compares through `foldPath`/`samePath`. Linux: the same comparison.
- `test/integration/drill-standing-check.test.ts:219`: a darwin branch. The Linux assertion is unchanged.
- `test/unit/secrets.test.ts`: a new test, on systems other than darwin, that `isSecretsDir` matches the exact case only.
- `test/unit/credentials.test.ts`, `test/integration/drill-model-api.test.ts`, `test/helpers/model.ts` (T2):
  - On darwin, a stand-in `security` comes first on the PATH, and the keychain assertions take a darwin branch.
  - The Linux assertions ("the macOS Keychain is not on this machine", and `storesFound` without `keychain`) moved unchanged into the `else` branch.
  - On Linux the PATH prefix is empty, and `ModelDrill.security` is `null`.
- `test/integration/live-script.test.ts`: `--wall srt` is added on darwin only.
- `test/integration/drill-sandbox-runtime.test.ts`, `drill-walls.test.ts`, `drill-key-file.test.ts`, `drill-claude-code.test.ts`, `unit/sandbox-runtime.test.ts`, `unit/wall.test.ts` (T3a, T3c, T5b):
  - On Mac they take darwin branches, or skips with a reason.
  - The Linux strings and assertions stay on the side that is not darwin, as the final verifier checked line by line.
- `test/unit/sandbox-runtime.test.ts`, the wall test (added by the Linux check, which found it unlisted): it sets `JAVA_TOOL_OPTIONS=-Dservice=1` for the service on Linux too and restores it afterwards, and it closes the `none` wall at its end. The Linux assertion is unchanged and now proves more (Results, "Linux check").

## Open items

Each waits for the user's decision; the round passes only when each is decided.

1. **The real agent's login on a Mac.** *Decided by the user (2026-12-14): option (a) in this round, the honest stop already built (`167c640`). The live check of option (d), a dedicated configuration directory whose login is a file, comes in the next round, with the user's consent at that time.* Claude Code keeps its login in the keychain on a Mac, and this wall closes the keychain to every walled process (point 3, U8). A walled `claude` therefore finds no login. Options:
   - (a) *An honest stop* (recommended for this round). When the agent's login is not a file in its configuration directory, the Claude Code executor reports itself unavailable for the reason `login`, with a message that says the login is in the keychain, which no walled process reaches, and names what the owner can do (the model API executor with a key, or this executor without the wall). No hang, no retry, no message about a missing installation. A drill runs the stand-in in a mode where its login is not a file.
   - (b) *Open the keychain to the agent.* That means the keychain's services and the login keychain's file. A profile cannot open one item: the agent could ask for every item of that keychain. Under S27 only the agent itself runs behind the wall, but U8 would no longer hold for it. Not recommended.
   - (c) *A token for the agent.* The service would read a token made with `claude setup-token` from a store and pass it into the wall. That is passing on a coding agent's login, which the invariant forbids. Not possible without changing the invariant.
   - (d) *A login file for the agent.* Claude Code's documentation (code.claude.com/docs/en/authentication, "Credential management") says:
     - On macOS it keeps the login (subscription or Console) in the login Keychain.
     - It writes `~/.claude/.credentials.json` (mode 0600, plaintext) only when the Keychain rejects the write, as in an SSH session where the Keychain stays locked. That is the storage it uses on Linux.
     - A different `CLAUDE_CONFIG_DIR` still keys a Keychain entry to that directory.
     - On this Mac `~/.claude/.credentials.json` does not exist (only its existence was checked; no keychain item was touched).
     - Whether a logged-in Claude Code on a Mac uses such a file when it is present, and how the owner would make one on purpose, needs a live check, which this round does not make.
     - A shape for that check, taken as a concept only from a tool the user showed that runs Claude Code under several accounts. The user does not want that tool used, installed or depended on, so Vigivela would hold such a directory itself. The owner would log in to it with Claude Code's own command, `CLAUDE_CONFIG_DIR=<dir> claude auth login`.
       - Each account is a `CLAUDE_CONFIG_DIR` profile, and on a Mac each profile's login is a Keychain item keyed to the profile's directory (`Claude Code-credentials-<first 8 hex of sha256(dir)>`). So a profile alone still keeps its login in the Keychain.
       - A profile for Vigivela alone, logged in once while the Keychain refuses the write (for instance behind a profile that closes the Keychain's services, as this wall does), might keep its login as `<profile>/.credentials.json`.
       - The wall would show that file read-only, and the owner's own login in the Keychain would never be reached.
       - To check live:
         - that the login falls back to the file;
         - that later runs read it;
         - how token renewal behaves with a read-only file (a renewal it cannot save might be repeated on each run, or might fail if the refresh token is replaced);
         - that the probe and the wall follow `CLAUDE_CONFIG_DIR`. Worth trying in a later round; if it works, (a) becomes a remedy the owner can follow.
2. **A process that ends the reaper.** *Decided by the user (2026-12-14): option (d), the service's teardown, in this round. Built in `bc7d352` and `28dee57`; see Results, "The service's teardown".* The reaper and the program are in one sandbox, so the program can signal the reaper and its watcher. A process that kills both first, then leaves its group and session, outlives the end of its run. It stays confined (no file outside its own scratch path, no network once `release` withdraws its hosts) until the machine restarts or someone ends it. Options:
   - (a) Record it as a residual (recommended for this round). It needs a process that sets out to do it; the drills cover every process that does not.
   - (b) Try a second sandbox around the program inside the first, so that the program cannot signal the reaper. Whether `sandbox-exec` can be nested, and whether the reaper can still end what is in the inner one, is not tried.
   - (c) Have the service find the leftovers itself (by a mark in each process's environment or arguments). A process can drop such a mark, so this narrows the gap but does not close it.
   - (d) *The user's proposal: the service tears down at the end of each run, and after a restart for every run its records say was under way, finding a run's processes by the sandbox they cannot leave.*
     - The service is outside the sandbox, so no walled process can stop it.
     - A trial on this Mac (macOS 27.2) used a small C program calling `sandbox_check(pid, "file-read-data", SANDBOX_FILTER_PATH, <path>)`. Two sandboxes each showed only their own mark directory. In each, a process forked, called `setsid` and was left behind: its parent became launchd and it led its own session. Asked from outside about A's mark directory:
       - A's process answered "sandboxed, allowed";
       - B's process answered "sandboxed, not allowed";
       - an ordinary process answered "not sandboxed".
     - The run's scratch directory is shown to that run alone, so it can serve as the mark.
     - What is not settled:
       - `sandbox_check` is not a documented API.
       - It takes variable arguments, which `bun:ffi` does not call directly. It would need a trial in the compiled program, or a small helper built with the system's compiler.
       - A drill must show a process that ends the reaper and escapes being ended at normal end, at a time limit, and after a killed service.
3. **What a process can still learn about the machine.** *Changed by the user on 2026-12-24: the host name is open, because Node ends at once without it (`tasks/2026-12-23-order-to-request/live/results.md`, 5). Decided by the user (2026-12-14): option (a). The list below is what a walled process may know; the drill "names the machine" fails the day a closed one opens.* The user's name (`id -un`; on Linux `/etc/passwd` gives the same); the kind, version and architecture of the system (`uname -s -r -m`, `sw_vers`); the local time zone; the names in `/` (listing `/` cannot be refused without breaking every program); that the directories leading to what is shown exist; the time and its own process ID. Closed: the host and computer names, network interfaces, addresses and routes, the serial number and hardware identity, the model, the process table, the user list, the home directories, and whether any other file or directory exists. Options: (a) accept the list as what a walled process may know; (b) close more of it, such as the user name, by giving the process a made-up user database, or `sw_vers` by hiding its file, at the cost of programs that need them; (c) leave the decision for the Linux and Mac walls together. Recommended: (a). Linux shows the same kind of facts, and the drill "names the machine" fails the day any of the closed ones opens.

4. **Concurrent autostarts can leave no service (pre-existing, shared code).** *Decided by the user (2026-12-14): option (a), a separate bugfix branch after this round. Follow-up: `src/service/lock.ts` (`acquireServiceLock`) and the client's autostart; regression test `test/integration/service.test.ts` "concurrent clients autostart one service", made deterministic.* *Done on 2026-12-14 and merged: `tasks/2026-12-14-flaky-lock-and-bridge-tests/todo.md`.* `src/service/lock.ts` takes the lock with `BEGIN EXCLUSIVE` and `busy_timeout = 0`. When three services start at once, each can see the others' shared lock and give up, so no service runs and every client fails after 10 s with `service_unavailable`. On this Mac this happened 5 of 6 times with the wall off. `service.test.ts` "concurrent clients autostart one service" fails when it happens.
   - Options:
     - (a) A separate bugfix branch: retry the lock for a short time, or have a client that finds no service after the losers exited start one again. The test then passes deterministically.
     - (b) Fix it in this round. It touches shared code that Linux runs, so Linux behavior changes.
     - (c) Leave it and accept a flaky test.
   - Recommendation: (a). It is not part of the Mac wall, and the brief keeps shared code identical on Linux.

5. **A stand-in bridge can be counted twice (pre-existing, Linux test code).** *Decided by the user (2026-12-14): option (a), in the bugfix branch of item 4, after this round. Follow-up: `test/unit/sandbox-runtime.test.ts`, the test named below and its `fakeBridge` stand-in.* *Done on 2026-12-14 and merged: `tasks/2026-12-14-flaky-lock-and-bridge-tests/todo.md`.* Found by the Linux check (Results, "Linux check"). In `test/unit/sandbox-runtime.test.ts`, the test "the bridges a killed service wrote down are ended by the next one, and nothing else is touched" calls `endLeftoverBridges` as soon as the stand-in's shell exists. For a moment the shell's child carries the same arguments, so two processes can be ended where the test expects one. It failed once in four full runs on Linux, on develop. The code under test is right to end both.
   - Options:
     - (a) Fix it in the bugfix branch of item 4: before calling `endLeftoverBridges`, the test waits until exactly one process carries each socket's argument (the file's own `listeners` helper counts them).
     - (b) Fix it in this round. It is test code only, but this round changes nothing a Linux test does.
     - (c) Leave it and accept a flaky test.
   - Recommendation: (a). It does not come from the Mac wall, and it sits beside the other flaky test.

## Results

### Baseline (2026-12-14, before any change)

- Starting commit: `43eacb5` (`origin/develop`). macOS 27.2.1 (build 26B131), arm64. Bun 1.4.5 (the `bun` on the PATH; the copy in `~/.bun/bin` is still 1.3.5 and is not used).
- `bun install` → exit 0, 101 packages. `bun run build` → exit 0. `bun run typecheck` → exit 0.
- `bun run test` → exit 1: 303 pass, 2 skip, 56 fail, 361 tests in 53 files, 571 s. The conformance script did not run (the script stops at the first failing step).
- Skipped: the two terminal tests (`init.test.ts` "interactive init …", `drill-command-check.test.ts` "in a terminal, accepting checks …"): `script --version` fails with the BSD `script` of macOS.
- Failed, by file (count): `drill-walls` 14, `drill-ladder` 10, `drill-policy` 8, `drill-key-file` 5, `drill-sandbox-runtime` 5, `drill-model-api` 4, `drill-claude-code` 2, `drill-import-scope` 2, `unit/sandbox-runtime` 2, `drill-billing-recovery` 1, `drill-standing-check` 1, `live-script` 1, `unit/credentials` 1. The causes:
  - The default wall is bubblewrap, which a Mac does not have, so every drill that starts a process with the default wall times out or finds the wall unavailable (`drill-ladder`, `drill-policy`, `drill-import-scope`, `drill-model-api` scenario A and its comparisons, `drill-billing-recovery`, `drill-standing-check`, `drill-key-file`, `live-script`, the bubblewrap half of `drill-walls`).
  - The sandbox runtime wall answers `unavailable` on darwin (the `srt` half of `drill-walls`, `drill-sandbox-runtime`, `drill-claude-code`, `drill-key-file`).
  - `/proc` (`drill-walls` "when the service is killed …", `unit/sandbox-runtime` bridges) and Linux-only messages ("Read-only file system", "Install bubblewrap").
  - The keychain store: `unit/credentials` and `drill-model-api` expect "the macOS Keychain is not on this machine", and on a Mac `/usr/bin/security` is on their PATH. **These two tests ran the system's `security` program against the user's keychains**, asking for an entry of service `vigivela` with account `team` and `test-key` (neither exists). Nothing was read, listed or changed; the tests are changed so that it cannot happen again (acceptance criterion 8).

### Batch 1 (T1, T2) — dispatch-verifier: VERDICT: PASS

- T1 (`ca4962a`): the BSD `script` refuses the socket pair Bun gives as standard input ("tcgetattr/ioctl: Operation not supported on socket"); the darwin branch feeds it through a real pipe that stays open until the CLI ends. `bun test test/integration/init.test.ts test/integration/drill-command-check.test.ts -t terminal` → 2 pass, 0 skip.
- T2 (`5414276`): a stand-in `security` (`test/helpers/fake-security.ts`) first on the PATH on darwin; `bun test test/unit/credentials.test.ts` → 7 pass; `bun test test/integration/drill-model-api.test.ts` → 11 pass; `grep -rn /usr/bin/security test` → only the Mac drills' own keychain.

### New drills (`00387a3`, `test/integration/drill-mac-wall.test.ts`), each seen red first

Each was run against a build with its protection removed (`src/engine/sandbox-runtime.ts` changed, `bun run build`, the drill run, the file restored with `git checkout`), then against the restored build: 5 pass.

| Drill | Protection removed | Result with it removed |
|---|---|---|
| the keychain | `com.apple.SecurityServer` and `com.apple.securityd.xpc` taken out of `MAC_CLOSED_SERVICES` | fail: the walled process read the item |
| leftovers, normal end | the reaper's final sweep **and** its lifeline watcher (either alone is enough: `release` closes the lifeline right after the end) | fail: the leftover outlived its run |
| leftovers, time limit | the reaper's `trap sweep TERM INT HUP` | fail |
| leftovers, service killed | the lifeline watcher | fail |
| scratch space | `release` keeps the scratch directory | fail: the scratch area was not empty |
| scratch space | `TMPDIR` left at the runtime's shared `/tmp/claude` | fail |

The keychain drill makes its keychain with `CFFIXED_USER_HOME` and `HOME` set to a directory of its own (the keychain program's search list is then that home's, empty), reads its item outside the wall as a control, deletes the keychain in `finally`, and compares the user's search list (`security list-keychains -d user`, captured the same way before and after) byte for byte.

### Batch 2 (T3a, T3c) — dispatch-verifier: VERDICT: PASS

- T3a (`6b2d357`): drill-walls, drill-sandbox-runtime, unit/sandbox-runtime, unit/wall → 27 pass, 9 skip (bubblewrap engine, bridges, socat, a stand-in bwrap; each with its reason), 0 fail.
- T3c (`7541e03`): drill-claude-code, drill-key-file, live-script → 22 pass, 3 skip (bubblewrap), 0 fail.
- Found afterwards by the main session, missed by the worker and the verifier: T3c's wrapper wrote what the home's Library held into the stand-in's directory, read-only behind the wall, so its record was always empty and the check proved nothing. Fixed in `0407f37` (the stand-in lists Library in what it delivers).

### Batch 3 (T4, names in another case: `102271b`, `36841e0`) — dispatch-verifier: VERDICT: PASS

- Seen red first, before the fix:
  - `test/unit/workcopy.test.ts`: a secrets directory kept on disk as `.Vigivela/Secrets` was copied into the work copy (`actual: [ ".Vigivela/Secrets/keys.env" ]`).
  - `test/unit/secrets.test.ts`: `isSecretsDir` did not know `.VIGIVELA/SECRETS` or `.Vigivela/Secrets`.
- Already held before the fix, now covered: the model's tools, the write guard, context documents, and the wall (6 spellings, by relative and absolute path, `find -iname`). Bun's `realpathSync` gives the name on disk, and the engine lists both the typed and the real directory. These are in `test/integration/drill-case-names.test.ts` and the unit tests for discovery and the project view.
- The fix: `foldPath` (NFC and lowercase on darwin, the path as it is elsewhere) in `within`, `isSecretsDir`, the work copy's skip, the project view's filter and `inspectFile`. `inspectFile` keeps `isWithin` with both arguments folded, so Linux compares exactly as before.
- `drill-standing-check.test.ts:219`: on darwin, `readdirSync` names in place of `existsSync`. The Linux assertion is unchanged.
- Verifier: `bun run typecheck` → exit 0. `bun test test/unit` → 159 pass, 3 skip, 0 fail. Six integration files → 45 pass, 7 skip, 0 fail.

### What a process can learn about the machine (`ae0dee3`)

- New drill "names the machine" in `drill-mac-wall`. Behind the wall it finds:
  - no host name (`hostname`, `uname -n`), no network address and no route;
  - no hardware identity (`ioreg`) and an empty process list;
  - POSIX shared memory refused;
  - a file of the home "No such file" through the data volume's path.
  - What remains to it: `uname -s/-r/-m`, the user name, `sw_vers`, the time zone, and the names in `/` (open item 3).

### Batch 4 (T5, mutation pairs)

Each mutation was applied once (its pattern matched once), built, run, then restored and run again. At the end `git status --short` was empty, the build was rebuilt from clean `src/`, and `drill-mac-wall` → 7 pass, 0 fail. M stands for `drill-mac-wall` "names the machine".

| # | Protection removed | Drill | With the mutation | Restored |
|---|---|---|---|---|
| 1 | `kern.hostname` | M | fail (host name shown) | pass |
| 2 | `net.routetable.` | M | fail (addresses 4, routes 26) | pass |
| 3 | the `kern.proc` prefixes | M; drill-walls "works in its copy" | fail; fail | pass |
| 4 | `iokit-get-properties` | M | fail (hardware 4) | pass |
| 5 | POSIX shm/sem | M | fail (`opened`) | pass |
| 6 | `/System` added to the system list | M | pass: not caught (see "What the trials found": the data volume's path is resolved first; a second protection) | pass |
| 7 | the read deny outside what is shown | drill-walls "works in its copy" | fail | pass |
| 8 | the write deny outside what is shown | four drills | pass: not caught (T5b) | pass |
| 9 | named operations in the shared scratch deny | two scratch drills | pass: not caught (T5b) | pass |
| 10 | the hidden-directory deny | drill-sandbox-runtime "directory of the service stays hidden" | fail | pass |
| 11 | `macCommandParts` checks | unit tests | pass: not caught (T5b) | pass |
| 12 | `JAVA_TOOL_OPTIONS` rebuilt | unit/sandbox-runtime | pass: not caught. It fails when the test process itself has the variable (T5b) | pass |
| 13 | the login link writable | drill-claude-code "with a way out" | fail (`loginWritable` true) | pass |
| 14 | `loginAsFile` ignored | drill-mac-wall "keychain is not started" | fail (`ready`) | pass |
| 15 | `foldPath` the identity on darwin | unit/workcopy | fail | pass |

The six mutations of "New drills" above (keychain services, the trap, the watcher, scratch kept, shared TMPDIR, final sweep with the watcher) complete the list.

### T5b: four protections no test caught (`9956d89`)

Each new test was seen to fail with its protection removed, and to pass restored (`m2.sh` in the scratchpad: mutate once, build, run, restore, rebuild, run).

| Protection removed | Test | With the mutation | Restored |
|---|---|---|---|
| the write deny outside what is shown | drill-mac-wall "write outside" | fail ("Operation not permitted" where "No such file or directory" was expected) | pass |
| named operations in the shared scratch deny | drill-mac-wall "shared scratch directory" (run with `/private/tmp` shown) | fail (the file was created) | pass |
| `macCommandParts` checks | unit/sandbox-runtime "any other form" (nine malformed commands) | fail | pass |
| `JAVA_TOOL_OPTIONS` rebuilt | unit/sandbox-runtime "confines a process" (now sets the variable in `process.env`, where the runtime reads it) | fail | pass |

The shared scratch drill must name `/private/tmp/claude/...`. A process cannot read the link `/tmp`, so `/tmp/claude/x` answers "No such file" with or without the protection. `/private/tmp/claude` already existed on the host. The drill writes one name of its own there and removes only that name.

### The full suite on this Mac

- First run (`bun run build`, `bun run typecheck`, `bun run test`): build → exit 0. typecheck → exit 0. test → exit 1: 367 pass, 13 skip, 1 fail.
  - The failure was `service.test.ts` "concurrent clients autostart one service". Alone it failed 2 of 3 times.
  - Diagnosis: all three services lost the lock (`service.log` holds three "already holds" lines), so no service started and the clients waited 10 s.
  - It happens with `VIGIVELA_WALL=off` as well: in a loop of six runs of three concurrent `init` with autostart, all three services lost the lock 5 of 6 times with the wall off and 2 of 6 with `srt`.
  - `src/service/lock.ts` is unchanged on this branch (`git diff --stat origin/develop -- src/service/lock.ts src/cli` is empty). Its `BEGIN EXCLUSIVE` with `busy_timeout = 0` lets every contender lose.
  - Not caused by this round: open item 4.
- The same diagnosis found a bug of the Mac wall, fixed in `7bb78b0`, seen red first:
  - A state directory reached through a link (`/var/folders` is `/private/var/folders`) made the trial run fail, and the service reported the wall unavailable.
  - The sandbox judges the resolved path, so the reaper could not open its lifeline and swept at once.
  - The red test is unit/sandbox-runtime "reached through a link": `mode: 'unavailable'`, "it exited with null".
  - A failed trial now names the signal that ended it.
- After the first run, one service of the suite was still running, from `drill-policy` (its state directory said so). Its wall was unavailable after a failed trial.
  - I ended it (it was started by my own run). `drill-policy` alone, twice, left nothing (9 pass each).
  - The cause is not established. The link bug is one way to reach that state.
  - A trial ruled out another: `kill -KILL -1` in one sandbox does not reach a second sandbox, whether its profile is the same or different.
- Second run, after `7bb78b0`:
  - `bun run typecheck` → exit 0.
  - `bun run test` → exit 0: 369 pass, 13 skip, 0 fail, 382 tests in 55 files, 273 s. Then `checkpointer conformance: same results as MemorySaver`.
  - No service or `sandbox-exec` process was left afterwards.
- With the wall off (acceptance 5). This was a one-off run: the harness's default on darwin was changed from `srt` to `off`, not committed, and restored with `git checkout -- test/helpers/harness.ts` afterwards. A drill that names its wall keeps it.
  - Command: `bun test --timeout 30000 test/` → exit 1: 347 pass, 13 skip, 22 fail, 395 s. No service was left afterwards.
  - Every failure is a drill that needs a wall in force, or the lock race:
    - `drill-ladder` 10: retries by the service, which only a wall allows; with the wall off every gate is a person's.
    - `drill-policy` 8: the rules start an order only behind a wall.
    - `drill-walls` 1: it asserts "wall: in force (sandbox runtime)".
    - `drill-model-api` 2: they assert that the comparison ran behind a wall.
    - `service.test.ts` 1: the lock race of open item 4.
  - Everything else passes with the wall off.

- The 13 skips on a Mac, each with its reason (none is silent; each runs on Linux):
  - `drill-walls` 188, 289, 418, 442 and the `bwrap` case of 360; `drill-key-file` the `bwrap` case of 348, and 606; `drill-claude-code` 337. These are the bubblewrap engine, which a Mac does not have (`engineMissing('bwrap')`).
  - `drill-sandbox-runtime` 230 and `unit/sandbox-runtime` 114: the bridges, which exist only on Linux.
  - `drill-sandbox-runtime` 266: what the Linux runtime needs (`bwrap`, `socat`, `rg`).
  - `unit/wall` 244: a wall that gives no hosts, which is the bubblewrap wall.
  - `unit/secrets` 280: exact-case names on a file system that respects case.

### The service's teardown (`bc7d352`, `28dee57`), seen red first

- Three new drills in `drill-mac-wall`. In each, a program ends its reaper and its watcher. It finds them by their pids: the reaper is its parent, and the watcher started just before it, and a signal reaches nothing outside the sandbox. The program leaves a process in a session of its own.
  - "is ended by the service when the run ends";
  - "… when the check ends";
  - "ended its watcher, and its reaper once the service was killed, is ended by the next service".
- Against the build before the change:
  - The first two failed: the leftover was still running 5 s after the run ended.
  - The third, in its first form (only the watcher ended), passed. The next service's ending of the run's process group reached the living reaper, whose trap swept the sandbox. In its final form the reaper is ended after the service is killed, and it failed (the leftover was still running 5 s after the next service started).
- After the change: `drill-mac-wall`, `drill-sandbox-runtime` and `unit/sandbox-runtime` → 25 pass, 3 skip, 0 fail.
- Mutation pairs, with `m3.sh` in the scratchpad (mutate once, build, run, restore from HEAD, build, run):

| Protection removed | Test | With the mutation | Restored |
|---|---|---|---|
| the teardown when a run is released | the two "when the run ends" and "when the check ends" drills | fail, fail | pass |
| the teardown of runs left at start | "once the service was killed" | fail | pass |
| the test of the directory beside the run | unit/sandbox-runtime "may read its directory and not the directory beside it" | fail | pass |

  The third protection is proven with a stand-in for the system's answers, not live. Without that test the service would end the system's own sandboxed helpers.

### The full suite after the teardown, and a slow stop it found

- `bun run typecheck` → exit 0. `bun run test` → exit 1: 372 pass, 13 skip, 1 fail (the lock race of open item 4), 386 tests, 1059 s. No service was left afterwards.
- 1059 s against about 270 s before. Timing the compiled service showed the cause: ready in about 300 ms (130 ms more than before, for the trial of the query), but stopped in 5004 ms with `srt`, against 7 ms with the wall off.
  - The trial's `Promise.race([exited, Bun.sleep(5_000)])` left its timer armed, and the process waited for it before it exited.
  - One pass of the query itself takes about 2 ms (1176 processes, 791 of them sandboxed).
- Seen red first: the new drill "a service with the wall stops at once" took 5011 ms (`1f9d15b`).
- Fixed in `7fcefea`: the timer is cleared after the race. After the fix, the service stopped in 7 to 16 ms, and `drill-mac-wall` → 13 pass, 0 fail.
- The full suite again, after the fix: `bun run typecheck` → exit 0. `bun run test` → exit 1: 373 pass, 13 skip, 1 fail, 387 tests in 55 files, 304 s, and no service left. The one failure is the lock race again (open item 4, decided: its own branch). `bun test test/integration/service.test.ts` on its own, right after:
  - the whole file → 4 pass, 1 fail (the same test);
  - that one test three more times → pass, fail, pass.
  - It fails about half the time on this Mac, with the wall on or off, and waits for its own branch.

### Verification of the teardown and the decisions (since `945372f`) — dispatch-verifier: VERDICT: PASS

- `bun run build` → pass. `bun run typecheck` → pass.
- `drill-mac-wall`, `drill-sandbox-runtime` and `unit/sandbox-runtime` → 27 pass, 3 skip, 0 fail.
- `bun run test` → 374 pass, 13 skip, 0 fail, 387 tests in 55 files, 295 s. The lock race did not occur in this run. Conformance gave the same results as MemorySaver.
- `git diff 43eacb5..HEAD -- src/service/lock.ts src/cli` is empty.
- Checked by reading:
  - The teardown's rule, the place of `elsewhere`, the early returns, and that pid 1 and the service are never signalled. The loop is bounded. The arm64 argument lands on the stack; x64 is untested.
  - The three escape drills and the stop drill.
  - Every change to `src/` is behind darwin, and no Linux assertion changed.
  - The four decisions and decision 14 match the code.
- Public repository: none of the following appear in `git log -p 945372f..HEAD`, besides the author header git keeps:
  - home path, host name or user name;
  - an address other than noreply;
  - a key;
  - the name of the user's tool.
- Residual risks the verifier named, not defects:
  - A pid could be reused between listing and signal, which is a very small window.
  - A sandbox of another program that may read the run's directory and not `elsewhere` would match. That needs a profile built to allow exactly that run's directory.

### Final verification — dispatch-verifier: VERDICT: PASS

- `bun run build` → exit 0. `bun run typecheck` → exit 0.
- `bun run test` → 368 pass, 13 skip, 1 fail. The failure was the lock race of open item 4. `bun test test/integration/service.test.ts` on rerun → 5 pass, 0 fail.
  - `git diff 43eacb5..HEAD -- src/service/lock.ts src/cli` is empty.
- Checked:
  - The 13 skips match the list above.
  - Every change to `src/` is behind darwin or `foldPath`, or is listed under "Shared code changed".
  - No Linux assertion changed. The verifier found that T2's test files were missing from that list; they are listed now.
  - The default engine is unchanged, and bubblewrap is kept.
  - The new drills are present. Two mutation claims were checked against the code.
  - The Mac remedies name no directory or Linux tool.
  - The login is linked read-only, and no key enters the wall.
  - `git log -p` holds no home path, host name, user name, address or key. The only e-mail is the commit trailer's noreply, besides the author metadata git keeps.
- The round passes only when the user decides open items 1 to 4.

### The real agent's login (`167c640`), seen red first

The drill (`drill-mac-wall`, "an agent whose login is in the keychain is not started behind the wall") was run against the build before the change: it failed at its first assertion (the executor was `ready`). A throwaway run of the old build showed the order blocked with `executor_error: Claude Code ended with success: Not logged in · Please run /login` after the agent was started. With the change: drill-mac-wall 6 pass; every drill that uses the stand-in (drill-key-file, contract-executors, drill-billing-recovery, drill-claude-code, drill-mac-wall) → 39 pass, 3 skip, 0 fail; unit/claude-code passes.

### What should change in `docs/` (written here, not done: this round changes no document of `docs/`)

- `docs/vigivela-implementation-spec.md`, "The wall with a way out":
  - "It is built for Linux so far. On another system the service reports `unavailable`." → it is built for Linux and macOS. On a Mac it uses `sandbox-exec` and needs no other program.
  - Add the Mac's differences:
    - anything not shown, or hidden, answers "no such file";
    - the scratch space is a home and a temporary directory of the process's own in `<state>/wall/scratch/`, removed when the process ends;
    - no IPC, host name, routes, process table or hardware identity;
    - no bridges and no `bridges.json`;
    - the keychain is closed;
    - the reaper and its lifeline end what a process leaves running.
  - "Of the state directory a process sees the names that lead to its copy and to the wall's two helper files" holds on Linux. On a Mac the process sees no names: listing such a directory is refused.
  - "the scratch space is held in memory" (What the wall does not do): on a Mac it is on disk, in the state directory, while the process runs.
  - The bubblewrap wall on a Mac reports `unavailable` with the remedy `VIGIVELA_WALL=srt`.
- `docs/vigivela-implementation-spec.md`, "The bubblewrap wall stays the default until the sandbox runtime wall has passed the wall drills on a Mac as well (stage 1b of the plan)": record the Mac result and the user's decision on the default, once both exist.
- `docs/vigivela-implementation-spec.md`, the Claude Code executor:
  - On a Mac behind the wall, an agent whose login is in the keychain is reported as needing its login and is not started.
  - Whatever the user decides for open item 1.
- `docs/vigivela-implementation-plan.md`, stage 1b: the Mac half built, with the drills that passed and the open items.

### Incident: a trial with a keychain before the drill existed

During the trials, a keychain was made in the session's scratch directory with `security create-keychain`, with `CFFIXED_USER_HOME` set, to see whether that changes the user's search list. The check that followed was wrong. It compared `printf %s "$saved"` with the program's output through a pipe; the two differ by the last newline, so it always said "changed". It then ran a "restore" (`security list-keychains -d user -s ...` through `eval`), which may or may not have changed the list. Afterwards the user's search list held the login keychain only, which is the system's default. No preference file of the keychain program exists, and the domain `com.apple.security` is not found, so the list is very likely as it was. The user is asked to confirm it in Keychain Access. The trial keychain file was left in the scratch directory and has been removed (it was never in the user's search list). Lesson and tripwire: compare captured output with captured output, through the same means, byte for byte (the keychain drill does), and never write to the search list to repair it.

The user looked at their keychains in Keychain Access on 2026-12-14 and found the list as they expect. The incident is closed.

### Linux check (2026-12-14, on the project's Linux machine)

- Checked: the branch at `847ef10` against `origin/develop` at `43eacb5`, each in a worktree of its own. Ubuntu 22.04, x64, Bun 1.3.11, with `bwrap`, `socat` and `rg` on the PATH.
- On the branch: `bun install` → exit 0 (102 packages). `bun run build` → exit 0. `bun run typecheck` → exit 0. The same three on develop → exit 0.
- `bun run test`, once in each tree:
  - branch → exit 0: 365 pass, 22 skip, 0 fail, 387 tests in 55 files, 545 s. Conformance: same results as MemorySaver.
  - develop → exit 0: 361 pass, 0 skip, 0 fail, 361 tests in 53 files, 546 s. Conformance: the same.
- Test by test. Bun prints only the totals when an agent runs it, so the suite ran a second time in each tree with a report per test (`bun test --timeout 30000 test/ --reporter=junit --reporter-outfile=<file>`), and the two reports were compared by file and test name:
  - branch → exit 0: 365 pass, 22 skip, 0 fail. develop → exit 1: 360 pass, 0 skip, 1 fail (see below).
  - Each of develop's 361 tests is in the branch under the same name. None of them is skipped there and none fails.
  - The branch has 26 more tests. 22 are skipped, each behind a darwin-only condition: `drill-mac-wall` 13, `drill-case-names` 4, and one each in `unit/discovery`, `unit/projectview`, `unit/sandbox-runtime` ("reached through a link"), `unit/secrets` ("in any case of letters") and `unit/workcopy`. The skips are develop's 0 plus these 22.
  - The other 4 run on Linux and pass: `unit/sandbox-runtime` "the runtime's command on a Mac is taken apart …", "a command of the runtime in any other form is refused" and "a run's processes are the sandboxed ones that may read its directory and not the directory beside it"; `unit/secrets` "elsewhere a directory is the secrets directory by its exact name only".
- The lock race (open item 4) was not seen on this machine: `service.test.ts` "concurrent clients autostart one service" passed in the four full runs (two in each tree), and alone on the branch 10 times of 10 (`bun test --timeout 30000 test/integration/service.test.ts -t 'concurrent clients autostart one service'`).
- One failure, on develop only, which this round did not cause. In the second run on develop, `unit/sandbox-runtime` "the bridges a killed service wrote down are ended by the next one, and nothing else is touched" failed at its first assertion: two "ended a bridge process" lines where it expects one, for pids two apart.
  - Cause: the stand-in `fakeBridge` starts `sh -c 'sleep 300' UNIX-LISTEN:<socket>,fork`. The shell (dash on this machine) forks before it runs `sleep`, and until the child calls exec it carries the shell's arguments. When `endLeftoverBridges` reads the process table in that moment, it finds two processes with the argument and ends both. The test waits only for the two shells to exist.
  - Shown by a probe: the same command line started 300 times, with the shell's pid and the five after it read at once. In 218 of the 300, two processes carried the argument at the same moment.
  - `fakeBridge` is the same on develop and on the branch, the test differs only by `test.skipIf(MAC)`, and `endLeftoverBridges` is unchanged. It failed once in four full runs. → Open item 5.
- Another session ran its own tests on the machine during parts of these runs (seen during both runs on the branch; not watched during the runs on develop), which makes a run slower and a race more likely. No test timed out.
- Read against "Shared code changed", the diff of `src/` outside the Mac section:
  - `foldPath` returns its argument off darwin, so `within`, `samePath`, `isSecretsDir` and the three comparisons through them are the comparisons they were.
  - `detectWall` and `sandboxRuntimeWall` return early on darwin only.
  - `probeClaudeCode` is given `loginAsFile: false` on Linux.
  - `dlopen` (`bun:ffi`) is called only inside `querySandboxes`, which only the Mac wall reaches. Importing the module loads no library.
  - `engineMissing` is false on Linux for both engines, so it skips no Linux drill.
- Independent reading of the test diff (`dispatch-verifier`, fresh context, read-only). A passing suite does not show that an assertion still checks as much as before, so the changed lines were read. This round removed 75 lines from existing tests; 24 come back unchanged, and the verifier read the other 51 against what replaced them on the Linux path. Its brief counted any difference, and its verdict was `VERDICT: FAIL`:
  - `bun run typecheck` → pass. `bun test --timeout 30000 test/unit/wall.test.ts test/unit/sandbox-runtime.test.ts test/unit/credentials.test.ts test/unit/secrets.test.ts` → 36 pass, 2 skip, 0 fail.
  - 48 of the 51 are the same on Linux. Every darwin condition is false, `SETSID` is `setsid`, `COUNT_PROCESSES` is the old line, the "bwrap is not installed" patterns are the old ones character for character, and each `skipIf` condition is false with the title and body unchanged.
  - Different on Linux, all in test code:
    - `drill-key-file.test.ts:298` and `:301`: the two listings are compared sorted, so their order is no longer asserted (listed under "Shared code changed").
    - `drill-claude-code.test.ts:372`: `mkdir` with `recursive: true`, so the test no longer fails if the directory is there already (listed).
    - `unit/sandbox-runtime.test.ts:150` (not listed until this check): the test sets `JAVA_TOOL_OPTIONS=-Dservice=1` for the service on Linux too, and restores it. The Linux assertion is unchanged, and it now shows that the service's own option is not passed on, which the test did not exercise before. `await none.close()` was added at the end of the same test.
  - The main session's judgment, not the verifier's: accepted. None of the four changes what the product does on Linux. The order of a directory listing is the file system's, not the product's. The last one makes a Linux test stricter, and it passes. Changing any of them back is the user's to ask for.
- Nothing was left running afterwards: no service of either tree, and no stand-in.
- Result: every test that passes on develop passes on the branch, and the only skips are the Mac-only tests. Criterion 9 holds on Linux with the four exceptions named above, which are in what tests check and not in what the product does.

### Merge

On 2026-12-14, after the Linux check and with the five open items decided, the user asked for the merge. Before the push the repository was checked to be public still, with no pull request. The whole outgoing change (32 commits against `develop`; 2,405 added lines; every commit message) was searched on plain `git` output saved to a file for home paths, e-mail addresses, IP addresses, key formats, host names and machine names. The search found none besides the author header git keeps, which is the one `develop` already carries, and the commit trailer's noreply address. It found the made-up path of `test/unit/wall.test.ts` when run over that file.

The push was a fast-forward of `develop` from `43eacb5` to `53b66ab` (`git push origin HEAD:develop`), and the local `develop` was brought to the same commit. Source and tests are those of `847ef10`, which the Mac verified last and the Linux check ran; the two commits after it change only this task folder.

The two flaky tests (open items 4 and 5) follow in a bugfix branch of their own.

## Brief

# Brief: the Mac round of stage 1b (the wall's engine on macOS)

You are in the Vigivela repository on a Mac. This work was prepared on the project's Linux machine on 2026-12-14. It cannot be done there: it needs a Mac to build on and to run the drills on. Where this brief and the repository disagree, trust the repository and say so in the task file.

## Start

1. Read `AGENTS.md` at the repository root and follow it throughout (task file, red first, stop the line, evidence, deterministic tests, public contracts). This brief adds to it and replaces nothing in it.
2. Run `git fetch origin`. Base the work on `origin/develop`, which must contain commit `43eacb5`. Work on a new branch `feature/mac-wall-engine` in a worktree of its own, the way this machine's rules say. Never commit on `develop` or `main`.
3. The project needs Bun 1.3.11 or newer (`bun --version`). On 2026-12-12 this Mac had 1.3.5. If it is still older, stop and ask the user to run `bun upgrade`. Install or upgrade nothing yourself; for any tool you find missing, say which command would install it and wait.
4. Create `tasks/<today's date>-mac-wall-engine/todo.md` as `AGENTS.md` describes, and put this brief into it unchanged under a heading "Brief".
5. Before changing anything, record the baseline on this Mac: `bun install`, `bun run build`, `bun run typecheck`, `bun run test`, read from the full output (not through a wrapper that shortens it). Keep the counts and every failing or skipped test with its reason in the task file. Nobody has run this suite on a Mac, so expect failures that have nothing to do with the wall.

## Goal

With `VIGIVELA_WALL=srt`, the service on a Mac confines executor processes and check commands with Anthropic's sandbox runtime (`@anthropic-ai/sandbox-runtime`, pinned to 0.0.83) behind the wall interface that exists, and the wall drills prove it against the compiled program.

This is the Mac half of the gate of stage 1b in `docs/vigivela-implementation-plan.md`: "Every wall drill of stage 1 passes with the sandbox runtime as the engine, started from the compiled program, on Linux and on a Mac." The Linux half passed on 2026-12-13.

## What exists

- `src/engine/sandbox-runtime.ts` is the wall built on the runtime. `sandboxRuntimeWall` answers `unavailable` on every system but Linux. Everything it adds to the runtime's command (`additions`, `hardened`) is a bubblewrap argument, and what it requires (`bwrap`, `socat`, `rg`, the seccomp helper, the bridges) exists on Linux only.
- On a Mac the pinned runtime builds `env … /usr/bin/sandbox-exec -p <profile> <shell> -c <command>` (`node_modules/@anthropic-ai/sandbox-runtime/dist/sandbox/macos-sandbox-utils.js`: `generateSandboxProfile`, `wrapCommandWithSandboxMacOS`). Its profile starts from `(deny default)` and shows a process only the processes of its own sandbox. It needs none of the three Linux tools. It lets a process look up the keychain's services (`com.apple.SecurityServer`, `com.apple.securityd.xpc`) and read the host name (`kern.hostname`).
- `src/engine/wall.ts` has the interface (`Wall`, `WallView`, `WallNeeds`), `SYSTEM_DIRS` (a Linux list), `walledEnvironment` (it sets `TMPDIR=/tmp`), `detectWall`, and `unavailableWall` (its remedy says to install bubblewrap).
- Linux is assumed in more places. In `src/`: `/proc` in `src/executor/process.ts` (with a `ps` fallback that has never run) and in `endLeftoverBridges`. In the drills: `/proc`, the `setsid` program, the literal `/tmp`, and `ENGINES = ['bwrap', 'srt']` in `test/helpers/wall.ts`. `test/helpers/harness.ts` skips the terminal tests where `script --version` fails, which it does with a Mac's `script`.
- Differences that may bite outside the wall: the temporary directory is a long path under `/var/folders`, which is a link to `/private/var/folders`; a Unix socket's path is limited to 104 bytes; the file system usually ignores the case of names.
- The earlier experiment on this Mac (`tasks/2026-12-12-real-agent-wall-spike/spike/results.md`, "The Mac round, second try") ran a whole agent inside the runtime with the runtime's own defaults: the model service was the only host it reached, no other process was visible, and 76 entries of the home directory were. This wall must show none of them.

## Read first

- `tasks/2026-12-12-autonomous-delivery-design/design.md`: section 5.1 and the decisions U7 to U10.
- `tasks/2026-12-12-real-executors/todo.md`: acceptance criteria 12 to 20; the invariants; decisions S16, S18 to S28 and S57 to S66; under Follow-ups, "The Mac round of the new wall" and "The wall on a Mac and the secrets directories".
- `kb/wiki/decisions/sandbox-runtime-wall.md`, `kb/wiki/decisions/key-stores.md` and `kb/wiki/lessons/real-executors.md` (and `kb/schema.md` before any KB edit).
- The code and the drills named above, and `test/integration/drill-key-file.test.ts`.

## What must hold

Weaken none of these to make something pass. Where one cannot hold on a Mac, do not hide it and do not stop the whole round: keep its drill, marked as not yet passing on a Mac with the reason; record what you found, what holds instead, and the options with a recommendation as an open point for the user; go on with the rest. The round passes only when the user has decided each such point.

1. The wall shows what the Linux wall shows and no more (S19). It denies everything and allows back: the system directories a process needs, the owner's listed paths, the program, and the work copy (writable) or the project (read-only). Find the Mac's system list by trial and keep it as short as the drills allow.
2. A walled process finds no file of the user's home directory, of the service's state and runtime directories (also where they lie inside a listed path), of any registered project's `.vigivela/secrets/`, or of anything beside the project. It gets no variable of the service beyond what `walledEnvironment` passes. It reaches no network except the hosts its adapter names, through the runtime's proxy; another listener on the same machine stays out of reach. It sees no process of the host.
3. The user's credential stores are out of reach, and a drill proves each (U8). On a Mac that includes the keychain, which is reached through system services and not through files: close them for every walled process. Prove it with a keychain and an item that the drill makes for itself and removes. Never read, list or change an item of the user's keychains, and leave the user's keychain search list as it was.
4. What a process leaves running ends with it: at its normal end, at a time limit, and when the service is killed. A Mac has no process namespace, so this needs a mechanism of its own. The drill must show a process that left its group and its session ended in all three cases.
5. Scratch space is the process's own: what it writes there is gone when it ends and the next process never sees it, and it cannot write to the shared temporary directories. A Mac has no private mounts, so say in the task file exactly what holds in place of "not on the host".
6. The service never reads, copies or passes on a coding agent's login (the invariant), and the model key never enters the wall (U9).
7. A message kept on an order or shown by `service status` names no directory of the machine (S16), and on a Mac no remedy tells the owner to install a Linux tool.
8. Linux stays as it is. You cannot run the Linux drills here. Put what is new behind a platform condition. Where you must touch shared code, keep its behaviour on Linux identical and list each such change in the task file, so that the Linux machine can check exactly those. Do not change what a drill asserts on Linux. Do not change which engine is the default, and do not remove the bubblewrap wall: that step follows on Linux once this round is verified.

## Questions to settle, each recorded as a decision with its reason

- **The real agent's login.** Claude Code keeps its login in the keychain on a Mac, while its adapter names a file (`src/executor/claude-code.ts`, the `read` list of what it needs). With the keychain closed (point 3) the real agent finds no login behind the wall. Do not open the keychain for it, and do not decide this for the user. Read from the code what happens then, when the question of who pays was answered outside the wall and the call inside finds no login, and make it an honest stop with a reason a person understands: no hang, no misleading message, no retry loop. Cover it with a drill that uses the stand-in program (`test/helpers/fake-claude.ts`) in a mode where its login is not a file. The existing drills with the stand-in, which keeps its login in a file, must pass behind the Mac wall as they do on Linux. Put the ways you see to let the real agent work behind a Mac wall into the task file, with a recommendation; S27 (the agent runs no commands) matters when weighing them.
- **What a process can still learn about the machine**, such as the host name: list it, close what can be closed, record the rest.
- **Names in another case.** On a file system that ignores case, is `.vigivela/secrets` spelled in another case read, listed, copied or written past the protections of S57 to S66? Red first, then fix.
- **The tests that need a terminal.** Make them run on a Mac if a small change does it; otherwise record them as skipped, with the reason.

## Acceptance

1. On this Mac `bun run build`, `bun run typecheck` and `bun run test` pass. No test is skipped silently: one that cannot run on a Mac (the bubblewrap engine) is skipped by an explicit platform condition, and the task file lists each with its reason.
2. Every drill that runs with `srt` on Linux runs with `srt` on the Mac against the compiled program and passes: the wall drills (`drill-walls`, `drill-sandbox-runtime`) and the drills that use a wall (`drill-executor-process`, `drill-command-check`, `drill-standing-check`, `drill-claude-code`, `drill-key-file`, `drill-ladder`, `drill-policy`). Criterion 18 (bridges left by a killed service) applies only if the Mac engine starts a process of its own.
3. New drills cover what is new on a Mac: the keychain (point 3), leftover processes in the three cases (point 4), scratch space (point 5), names in another case, and the real agent's login. Each was seen red before its fix.
4. For each protection the Mac wall adds, a one-off change that removes it makes a named drill fail. The task file lists the pairs.
5. With the wall off, the rest of the suite passes on the Mac.
6. An independent check in a fresh context (`dispatch-verifier`, if it is installed on this machine) returns `VERDICT: PASS`. The session that wrote the code does not verify it. If no such checker exists here, say so in the report.
7. The Results section of the task file is complete: the starting commit, each command with its outcome, the Mac's system version and Bun version, every decision, every change to shared code (point 8), and every failed, skipped or open point.

## Not in this round

- No live run. Do not run `scripts/live-claude-code.ts` or `scripts/live-model-api.ts`, do not start the real `claude` for this work, and use no model key and no login. A live run on the Mac is a later step that needs the user's word.
- No change to `docs/`: write what should change there into the task file. Changes to `kb/` follow `kb/schema.md`.
- No new dependency, unless the wall cannot be built without one; then stop and ask.

## The repository is public

Nothing of this machine or its owner goes into a file, a commit message or a record: no user name, home path, host name, e-mail address, IP address, serial number, token, or name of a keychain item. Write `~` or `<home>` for the home directory.

Before every commit, save the plain output of `git diff --cached` to a file outside the repository (call `/usr/bin/git` itself, not a wrapper that shortens output) and search that file for the user name, the home path, the host name, `/Users/`, `/var/folders/`, `@` addresses and key-like strings. Check that the search works by finding a string you know is in the diff. Do the same for the commit messages before any push.

## Handing back

Commit each finished item locally, with the commit format this project uses. Do not push without the user's word, and never to `develop` or `main`.

When the acceptance criteria are met, or when you are blocked, report to the user in Traditional Chinese, in plain everyday words: what they must do first, what was verified and how, what was not verified, and what waits for their decision. Then ask whether to push the branch `feature/mac-wall-engine` to `origin`. The Linux machine fetches it from there, runs the Linux suite, checks it independently and merges it.
