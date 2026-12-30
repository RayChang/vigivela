---
title: Where a key is kept
summary: A key stays where its owner keeps it and the service holds a reference; the product requires no store over another (a file of the project that init makes, a file of the machine, a variable, a program of the owner's, or an OS store), and the key file's directory is kept from every executor by the means that keep the service's own directories from them.
category: decisions
tags: [decisions, secrets, executors, containment, open-source]
status: seedling
sources: [tasks/2026-12-12-real-executors/todo.md, tasks/2026-12-14-machine-setup/design.md, docs/vigivela-implementation-spec.md]
created: 2026-12-13
updated: 2026-12-30
---

# Where a key is kept

The third slice of stage 4 read the key of the model API from the credential store of an operating system and nowhere else. The fifth slice replaced "the OS credential store" with "where its owner keeps it". The rules are in `docs/vigivela-implementation-spec.md`, under "Where a key is kept".

## No store is required over another

Vigivela is open source, and its user decided on 2026-12-13 that the product must not rest on a store only some people have. A reference `<store>:<name>` names one of six places: `file` (the project's key file), `machine` (the machine's), `env` (a variable of the service's environment), `command` (a program of the owner's), `secret-service` and `keychain`. The first four need nothing installed.

`command:<name>` runs `vigivela-key-<name>` from the service's `PATH`, the convention of the credential helpers of Git and Docker. It is how a password manager is used: the owner's two-line program asks it, and the service does not have to know which one it is.

Rejected: a named password manager as the default, or as a store of its own. It would make one vendor's tool part of the product, and every further tool would need its own store. Rejected: the OS stores alone. A server without a desktop session has neither.

## A file made for Vigivela, not the project's `.env`

The key file is `.vigivela/secrets/keys.env`, made by `vigivela init` without a key in it. The user first thought of the project's `.env` and accepted the reasons against it: an `.env` belongs to the application, so the application's processes, its tooling and an executor that works on the project all read it, and the service could not refuse it for being readable or tracked without breaking the project's own use of it.

A file of its own lets the service be strict. It is used only while it cannot give the key away: a plain file reached without a link, readable by its owner alone, and not tracked by git. Otherwise the order waits with what to do. The mistakes that leak such a file stop the service instead of passing unseen.

It is a directory and not one file because what an editor leaves beside a file while it is edited holds the key too.

## A key kept once for the machine

`machine:<NAME>` names a line of `secrets/keys.env` in the service's state directory. Setting up a machine asks for a key once, before there is any project to keep it in, and any project may name it afterwards. Decided on 2026-12-14 with the design of `vigivela setup`.

- The same reader takes both files, so the machine's file is refused for the same reasons: a link, another owner, readable by others, tracked by git, a damaged line. `src/project/secrets.ts` describes a place (`KeyPlace`); the rules are written once.
- It lies in the state directory, which no walled process is shown, so it needed no new protection. A drill points a check's command at the file behind each wall, and its twin without a wall reads it.
- No message names the directory. It says "the machine's key file" and where `vigivela service status` shows the state directory.
- A project still names the key itself. A key on the machine is not a default that a project falls back to: the reference and who pays are part of what the owner agreed to.

## The directory is kept from every executor

The file lies inside the project, where executors work. The secrets directory of every registered project is on the list of what no executor is given, next to the service's own state and runtime directories, so the means the wall drills already prove carry it: it is not in a work copy, not read or listed for a model, covered by an empty directory behind either wall, and never a context source.

Two things had to be added to those means.

- **No write, whatever is approved.** The rest of `.vigivela` can be written when the approved work order lists it. The secrets directory cannot: a person approving a work order does not hand over the place where the keys are.
- **By real location as well as by name.** The copy compares the list with the path it walks, the walls and the file tools with real locations. A linked configuration directory is met by the copy at its real place, so the engine lists both ([[lessons/real-executors]]).

Every registered project's directory is listed for each call, not only that of the project worked on: a path the owner listed for reading, or a project inside another, may hold one that is not its own.

## Limits

- A secrets directory made while a process of that project already runs behind a wall is not covered for that process. `init` makes it, so it is there before any order.
- A directory named `.vigivela/secrets` anywhere but at the root of a registered project is an ordinary directory.
- With the wall turned off a process runs as the user and reads what the user reads, and an executor's process has the service's environment, the variable of an `env` reference included.
- On a Mac the wall hides the directory as the two Linux engines do, since 2026-12-14 ([[decisions/sandbox-runtime-wall]]).

## See also

- [[decisions/machine-setup]]
- [[decisions/model-api-executor]]
- [[decisions/sandbox-runtime-wall]]
- [[lessons/real-executors]]
