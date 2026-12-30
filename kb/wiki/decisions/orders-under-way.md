---
title: What reaches an order that is under way
summary: "A check accepted later is added beside the agreement, a check that writes runs in a copy, installed packages are compared with the lock file, and a busy service is waited for; with the reason for each."
category: decisions
tags: [decisions, orders, acceptance, verification]
status: seedling
sources: [tasks/2026-12-28-real-order-followups/todo.md]
created: 2026-12-30
updated: 2026-12-30
---

# What reaches an order that is under way

Six small faults left from the real orders, built as 0.6.2. Three are about what changes while an order is open and has to reach it without its agreement being touched; the others are about waiting, the journal and names. → `tasks/2026-12-28-real-order-followups/todo.md`

## A check accepted later is added beside the agreement

An approved agreement is not altered; a trigger of the database guards it. A standing check that the owner accepts meanwhile is written beside it as an agreement point, before the next attempt or review (`takeOverChecks`, `src/engine/later-checks.ts`). The owner's acceptance is their word for it, so nothing is asked again and no revision is made.

A result that was made before stays as it was judged. It is held to the new check only when it is returned: that is said to the owner, not changed behind their back.

## `"writes": true` is a flag and no list of paths

A check sees the project read-only. One that has to write runs in a copy that is thrown away afterwards (`copyForRun`, `src/engine/engine.ts`). A list of writable paths was left: macOS cannot lay a writable directory over a read-only one, so a copy is needed in any case.

The flag is read from the accepted checks when the command starts and is not frozen with the revision. It says where a check runs, not what it shows. The cost: a copy holds the installed packages too, so in a project of 1.8 GB every run of such a check copies them where the file system has no clones.

## Packages that differ from the lock file are named, and stop nothing

An order may not need the package that is out of date. It is told when the order is placed, because the owner is still there then, and beside a check that fails (`src/project/packages.ts`). Only what a package of the project asks for itself is compared, and only by version.

An order's directory is made once, with the packages of that moment. Installing them afterwards would not have helped it, so before a try or a review it gets the project's packages anew where those fit its lock file better (`renewPackages`, `src/engine/ordertree.ts`).

## "In a session of", never "by the agent"

The journal notes the coding agent in whose session a command was started, by the variables that Claude Code and Codex CLI set (`agentSession`, `src/client/client.ts`). A command the owner types there with `!` looks the same, and a terminal multiplexer started there hands the variables on. It is what the client reports and no proof, so nothing may be decided by it.

## Nothing listening and a slow answer are two things

The system says at once that nothing listens. A service that listens and is slow is waited for like any other request; before, a command gave up after two seconds on a machine under load, with nothing wrong. Known and accepted: a service that takes the connection and never answers now holds a command for 30 s.

## A title is no part of the agreement

The intake writes it with the draft, and a change of it is no change request. An order without one is named by its goal (`nameOf`, `src/engine/request-text.ts`).

## See Also

- [[decisions/orders-that-stop]]
- [[decisions/command-checks]]
- [[decisions/worker-runs-checks]]
- [[lessons/checks-behind-the-wall]]
