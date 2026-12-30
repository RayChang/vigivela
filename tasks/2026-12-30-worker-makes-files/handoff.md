# Handoff of 0.8.4, 2026-12-30

The user asked on 2026-12-30 that this work and the discussion around it go to another session, which was already looking into why an evaluator on the Mac could not run a project's tests. The session that wrote the design does nothing more on it.

## Where it stands

- **A design and trials, no code.** Branch `feature/worker-makes-files` in `.worktrees/feature-worker-makes-files`, from `develop` at `f43cae6`, committed locally and not pushed. `design.md`, `trials/results.md`, `todo.md`; the row 0.8.4 in `tasks/open-items.md`.
- The design was read against the code twice by one reader: 14 findings, then 8, all taken. The last 8 corrections were not read again.
- The packages are installed in the worktree. Nothing was built or tested there.

## What the user has said, and what not

| Matter | State |
|---|---|
| The intent (top of `design.md`) | Agreed: "符合" |
| Placed before "Easy to install" | Agreed; they said 0.8.1, which was taken, so first 0.8.3; 0.8.4 since the project settings page took 0.8.3 the same day |
| The design itself; on by default for every project; the exceptions where a person is still needed | **Asked, not answered.** Do not take the handoff for a yes |
| The sentences of `docs/vigivela-implementation-spec.md` | To be put to the user in their new wording before a merge |
| End-to-end tests as the item after it | **Proposed, not answered** |
| Push, merge, release, a live run on the subscription | Each needs the user's word |

## End-to-end tests: "can the same mechanism let the worker run them?"

The answer given: the running is the same mechanism, the rest is missing. A typical suite is one command that starts the servers, tests and stops them, which fits "nothing outlives its command". A whole suite can take longer than the 600 s of one command and most of the 30 minutes of a call, so the worker would run the few files that concern its order.

| Needed | Linux | Mac |
|---|---|---|
| A server on this machine's own address | Works in the wall (2026-12-23) | The wall closes `localhost` too; with one port opened by rule it worked |
| Headless Chromium | Works, about 0.4 s | Ends with `SIGTRAP`, also with the port open; which rule it lacks is not known |
| A database such as Postgres | Not tried; the Docker socket is not in reach, and should not be: who can use Docker can do nearly anything on the machine | Not tried |

Basis: `tasks/2026-12-23-release-0.2.3/experiments/results.md`, part 2. A throwaway database inside the wall is the way proposed, not tried. No real end-to-end suite was run behind the wall. A trial on the Mac that opens a rule of the wall needs the user's word first: such a trial ended every process of the user there once (`kb/wiki/lessons/mac-wall.md`).

## Close to it, and not part of the design yet

What the receiving session found that day, told here as it was seen on its screen and not checked again: on a Mac where the wall is shown no further directory, an evaluator's commands did not find `bun`, `mktemp` could make no directory, the project had no accepted checks, and `doctor` still ended with "Ready". The trials here agree on the first point: a program that a command names itself (`bash -c "bun ..."`, or `#!/usr/bin/env node`) is not found there, while the program the command starts with is. So the design's D3 matters more than it says: it should cover the evaluator's commands and `bun` as well as the worker's and `node`, and what `doctor` calls ready.

## To know before starting

- The checkout's Bun is 1.3.11, which the project does not support. Put a Bun 1.4.5 first on the `PATH`, and leave `~/.bun` as it is.
- `AGENTS.md`: tests red first, the time budget green on both machines before a merge. On the Mac it was red for 0.8.2 (168.59 s of 156.3 s, no failing test), allowed by the user for that release only.
- The repository is public: no name of a customer or a private project, no personal path or address.
