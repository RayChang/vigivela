---
title: The wall with a way out (sandbox runtime)
summary: The default wall engine, built on Anthropic's sandbox runtime, hides what the bubblewrap wall hides and lets a process reach only the hosts its adapter names.
category: decisions
tags: [decisions, containment, executors, dependencies]
status: seedling
sources: [tasks/2026-12-12-real-executors/todo.md, docs/vigivela-implementation-spec.md, tasks/2026-12-12-real-agent-wall-spike/spike/results.md, tasks/2026-12-14-mac-wall-engine/todo.md, tasks/2026-12-14-default-wall-and-agent-login/todo.md, tasks/2026-12-23-order-to-request/live/results.md, tasks/2026-12-30-worker-makes-files/design.md]
created: 2026-12-13
updated: 2026-12-30
---

# The wall with a way out (sandbox runtime)

The bubblewrap wall of stage 1 gives a process no network, so a coding agent that calls its model cannot run behind it ([[decisions/claude-code-executor]]). The user decided on 2026-12-12 that the engine of the wall becomes Anthropic's sandbox runtime on every platform, pinned and behind the wall interface, once it passes the wall drills from the compiled program. The second slice of stage 4, built on 2026-12-13, is the Linux half of that. The task file `tasks/2026-12-12-real-executors/todo.md` holds each decision with its reason (S18 to S28); this page is the short form.

## The default on both systems

The user made it the default on 2026-12-14, after it had passed the wall drills on Linux and on a Mac. `VIGIVELA_WALL=bwrap` asks for bubblewrap by itself, which gives no process a network and exists on Linux only. Where the default wall cannot be built the service names what is missing and starts nothing. It does not take bubblewrap instead: what an order can do would then depend on the tools a machine happens to have. Every wall drill of stage 1 runs once for each engine, named (on a Mac, the bubblewrap runs are skipped with that reason); a drill that names no wall runs behind the default.
> **Status: Outdated** (2026-12-14) — was "chosen with `VIGIVELA_WALL=srt`, the bubblewrap wall stays the default".

## It shows what the old wall shows, and no more

The runtime's own way is to show everything that is not denied. This wall denies everything and allows back the same list as the bubblewrap wall: the system directories, the owner's listed paths, the program, and the work copy or the project. That is stricter than the user accepted, never weaker, and it hides what nobody thought to list.

One difference a process can tell: it finds everything where it really is. A work copy is at its own path under the state directory, and the project's path does not exist behind the wall. The runtime cannot give a directory a second name, and a Mac's mechanism cannot at all, so both systems behave alike.

> **Status: Outdated** (2026-12-30) — for a command of the project; see the next section. For an agent's own program it still holds.

## A project's command has a room of its own

Decided by the user on 2026-12-30. A list of what is shown never gets to the end of what the tests of all languages need: of ten small commands in several languages none passed on a Mac. So a command of the project is allowed what does no harm, and what does harm is closed: the owner's files and logins, writing outside, the network, every other program. An agent's own program keeps the narrow room, because it holds a login and a way out; the code refuses to give one process both (`src/engine/command-room.ts`). It is the same for every language and every agent. Tools in the home directory are found by the owner's own terminal and shown at one word of theirs (`src/engine/tool-dirs.ts`).

**Rejected:** opening one rule at a time for each language, which was tried first and got 3 of the ten to pass; the whole home directory shown, which holds logins that nobody can list; the owner's Docker socket for databases, since who has that has the machine.

## What the runtime leaves open is closed on its command

The wall reads the command the runtime builds back into words and adds its own before the program: an empty scratch directory in place of the one the runtime shares between every process it confines, the host's IPC and host name unshared, an empty home directory, the service's own Java option left out, and an empty directory over any directory of the service that lies inside a shown path. The reading accepts only the two ways the pinned version quotes. A command in another form starts nothing, so an upgrade that changes the form fails closed.

## Hosts are per process

An adapter names the hosts its process must reach. The wall registers that list for the one process, under an id nobody else behind a wall can read, and takes it away when the process ends. A proxy in the service decides by host name and port. A process that names nothing reaches nothing.

## The agent's login: shown, read-only, not renewed

The adapter names the file of the login by its path and neither it nor the service opens it; the wall shows it read-only to the agent's process alone. The agent cannot renew a login behind the wall: the host for that is not on its list, and a writable login would let whatever replaces it decide which account the user's later sessions run under. A login that ran out makes the order wait with the cause. How often that happens on a machine nobody uses the program on is an open item for the user.

> **Status: Outdated** (2026-12-30) — was: nothing renews the login; now: Claude Code works on a login of Vigivela's own, which the unmodified program renews in a narrow wall before each walled run ([[decisions/claude-code-executor]]). The agent still finds the file read-only. Codex differs: its own login directory is writable for it and the host of its sign-in is open, because its program renews during the run (`src/executor/codex-launch.ts`, `codexOperationPlan`).

Who pays is asked outside the wall with the variables the call gets, because a model key among the service's variables changes the answer and does not pass the wall.

## The agent runs no commands of its own

> **Status: Outdated** (2026-12-28) — was "The agent still runs no commands". It may now have the project's accepted checks run, by name, behind the inner wall the last sentence asks for: [[decisions/worker-runs-checks]]. For any other command what follows still holds.

The whole agent is behind one wall, so a command it runs finds what the agent finds: the login, and the model's host, which serves every account. A command could hand the login or the project's files to another account there, and the wall cannot tell that from the agent's own calls. With file tools only, nothing behind the wall can send anything except through the agent's model calls. The service runs the registered checks on what the agent delivers, behind a wall with no network. Letting the agent run commands needs an inner wall without the login and without network first; that is the user's to decide.

## The dependency

`@anthropic-ai/sandbox-runtime`, pinned to one exact version. It runs on Bun and inside the compiled executable; two helper files are carried in the program and written to the state directory at start. On Linux it needs `bwrap`, `socat` and `rg` on the machine (a Mac has all it needs), and `socat` must be installed where the wall shows it, because the bridge to the proxy runs behind the wall too; of several on the `PATH` the first that is shown is taken. A killed service leaves its bridge processes; it wrote their sockets down, and the next service ends exactly those.

## On a Mac

The runtime builds a `sandbox-exec` profile instead of a bubblewrap command line. A Mac has no mounts and no namespaces, so the wall does in other ways what Linux does with them (→ `tasks/2026-12-14-mac-wall-engine/todo.md`, Decisions):

- **The profile, extended.** The wall checks the runtime's command word by word and refuses one of another form. It then appends denies, each naming its operations and answering "no such file": the keychain's services and a few others, the routes, process table and hardware identity, everything outside what is shown, the hidden directories inside what is shown, and the runtime's shared scratch directory. The system list is short and found by trial, never `/System` itself. The computer's name was closed as well until 2026-12-24: Node 22 ends at once where it cannot read it, and `npm` with it, so the user opened that one (`tasks/2026-12-23-order-to-request/live/results.md`).
- **Scratch space of its own.** Each process gets a home and a temporary directory in the service's state directory, shown to it alone and removed when it ends. A link in that home leads to a file its adapter needs (the agent's login).
- **What it leaves running ends with it.** A supervisor outside the sandbox starts a reaper inside, and the reaper starts the program. In a sandbox `kill -KILL -1` reaches every process of that sandbox and no other, as long as the profile's rule for signals holds; the reaper tries that first and starts nothing where it does not (→ [[lessons/mac-wall]]). The reaper sweeps at the program's end and when it is stopped. Its watcher sweeps when the lifeline ends: a FIFO only the service holds open for writing. A program can end its reaper, because both are in one sandbox. What it left is then ended by the service from outside. The service asks the system which processes are sandboxed and may read the run's scratch directory but not a directory beside it, and ends them when the run is released, and after a restart for every run left on disk.
- **No bridges.** The runtime's proxies run inside the service's process, so the engine starts no process of its own.
- **The agent's login.** Claude Code keeps its login in the keychain on a Mac, and the wall closes the keychain. Such an agent is reported as needing its login, with the reason, and is not started. The owner decided to keep this stop for now. The next round checks live whether a configuration directory of the agent's own, set with `CLAUDE_CONFIG_DIR`, can hold its login as a file, logged in once while the keychain refuses the write. The wall could then show that file read-only, as on Linux.
  > **Status: Outdated** (2026-12-30) — was: such an agent is not started on a Mac; now: `vigivela login` signs in to a directory of Vigivela's own while the keychain refuses the write, and the file is shown as on Linux ([[decisions/claude-code-executor]], the section "A login of Vigivela's own, renewed before each walled run").

## What stays open

- The Mac half: built in the Mac round. The user decided all four open points:
  - the agent's keychain login was an honest stop at first, and is solved by a login of Vigivela's own;
  - a process that ends the reaper is ended by the service;
  - what a walled process may still learn is accepted;
  - the service lock's race goes to its own branch.
- The agent's login on a Mac. A door in the service that holds a subscription's token was proposed and withdrawn: Anthropic's terms forbid a developer to "collect, store, or intermediate" such credentials. A subscription's login stays with the provider's own program; a door is for API keys (`tasks/2026-12-14-default-wall-and-agent-login/todo.md`, Open item 1).
- Commands of the agent's own choice behind an inner wall. The accepted checks, by name, have one since 0.6.0 ([[decisions/worker-runs-checks]]).
- A stop that arrives while a wall is being built is handled in code and has no drill: the window is a few milliseconds.

## See also
- [[lessons/mac-wall]]

- [[decisions/claude-code-executor]]
- [[decisions/autonomous-delivery]]
- [[lessons/real-executors]]
- [[lessons/isolated-work-import]]
