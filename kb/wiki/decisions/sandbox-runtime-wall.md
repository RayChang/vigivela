---
title: The wall with a way out (sandbox runtime)
summary: A second wall engine built on Anthropic's sandbox runtime — chosen with VIGIVELA_WALL=srt, it hides what the bubblewrap wall hides and lets a process reach the hosts its adapter names; the agent behind it finds its login read-only and runs no commands.
category: decisions
tags: [decisions, containment, executors, dependencies]
status: seedling
sources: [tasks/2026-12-12-real-executors/todo.md, docs/vigivela-implementation-spec.md, tasks/2026-12-12-real-agent-wall-spike/spike/results.md]
created: 2026-12-13
updated: 2026-12-13
---

# The wall with a way out (sandbox runtime)

The bubblewrap wall of stage 1 gives a process no network, so a coding agent that calls its model cannot run behind it ([[decisions/claude-code-executor]]). The user decided on 2026-12-12 that the engine of the wall becomes Anthropic's sandbox runtime on every platform, pinned and behind the wall interface, once it passes the wall drills from the compiled program. The second slice of stage 4, built on 2026-12-13, is the Linux half of that. The task file `tasks/2026-12-12-real-executors/todo.md` holds each decision with its reason (S18 to S28); this page is the short form.

## Chosen by the owner, not yet the default

`VIGIVELA_WALL=srt` selects it. The bubblewrap wall stays the default until the same drills pass on a Mac, where the engine answers `unavailable` today. Every wall drill of stage 1 runs once for each engine.

## It shows what the old wall shows, and no more

The runtime's own way is to show everything that is not denied. This wall denies everything and allows back the same list as the bubblewrap wall: the system directories, the owner's listed paths, the program, and the work copy or the project. That is stricter than the user accepted, never weaker, and it hides what nobody thought to list.

One difference a process can tell: it finds everything where it really is. A work copy is at its own path under the state directory, and the project's path does not exist behind the wall. The runtime cannot give a directory a second name, and a Mac's mechanism cannot at all, so both systems behave alike.

## What the runtime leaves open is closed on its command

The wall reads the command the runtime builds back into words and adds its own before the program: an empty scratch directory in place of the one the runtime shares between every process it confines, the host's IPC and host name unshared, an empty home directory, the service's own Java option left out, and an empty directory over any directory of the service that lies inside a shown path. The reading accepts only the two ways the pinned version quotes. A command in another form starts nothing, so an upgrade that changes the form fails closed.

## Hosts are per process

An adapter names the hosts its process must reach. The wall registers that list for the one process, under an id nobody else behind a wall can read, and takes it away when the process ends. A proxy in the service decides by host name and port. A process that names nothing reaches nothing.

## The agent's login: shown, read-only, not renewed

The adapter names the file of the login by its path and neither it nor the service opens it; the wall shows it read-only to the agent's process alone. The agent cannot renew a login behind the wall: the host for that is not on its list, and a writable login would let whatever replaces it decide which account the user's later sessions run under. A login that ran out makes the order wait with the cause. How often that happens on a machine nobody uses the program on is an open item for the user.

Who pays is asked outside the wall with the variables the call gets, because a model key among the service's variables changes the answer and does not pass the wall.

## The agent still runs no commands

The whole agent is behind one wall, so a command it runs finds what the agent finds: the login, and the model's host, which serves every account. A command could hand the login or the project's files to another account there, and the wall cannot tell that from the agent's own calls. With file tools only, nothing behind the wall can send anything except through the agent's model calls. The service runs the registered checks on what the agent delivers, behind a wall with no network. Letting the agent run commands needs an inner wall without the login and without network first; that is the user's to decide.

## The dependency

`@anthropic-ai/sandbox-runtime`, pinned to one exact version. It runs on Bun and inside the compiled executable; two helper files are carried in the program and written to the state directory at start. It needs `bwrap`, `socat` and `rg` on the machine, and `socat` must be installed where the wall shows it, because the bridge to the proxy runs behind the wall too. A killed service leaves its bridge processes; it wrote their sockets down, and the next service ends exactly those.

## What stays open

- The Mac half: the list of what a process must read there, and the drills on a Mac.
- Renewing the agent's login without a person.
- Commands for the agent behind an inner wall.
- A stop that arrives while a wall is being built is handled in code and has no drill: the window is a few milliseconds.

## See also

- [[decisions/claude-code-executor]]
- [[decisions/autonomous-delivery]]
- [[lessons/real-executors]]
- [[lessons/isolated-work-import]]
