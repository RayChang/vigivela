---
title: From an order to a request that the owner merges
summary: Each order works in a worktree and on a branch of its own and is sent with plain git; gh and glab only where named; a merge is recognized by its content, and secrets and pipelines are looked at before anything leaves.
category: decisions
tags: [decisions, delivery, git, security]
aliases: [merge request, pull request, branch delivery, take in]
status: seedling
sources: [tasks/2026-12-23-order-to-request/design.md, tasks/2026-12-23-order-to-request/todo.md]
created: 2026-12-30
updated: 2026-12-30
---

# From an order to a request that the owner merges

Built as 0.3.0. Before, a result was written into the owner's directory and accepted there. A project whose repository allows it now gets a branch for each order, and the owner's part is to merge. → `tasks/2026-12-23-order-to-request/design.md`; the behavior is in the specification.

## A directory of its own, outside the project

An order works in a git worktree in the service's state directory. Inside the project the project's own tools would walk into it (a test runner, a watcher), and what the owner has not committed must stay untouched.

The service runs git outside the wall, on files an agent may have changed. So no hook runs, no file-system monitor is asked, nothing is signed, and only named files are added (`src/engine/repository.ts`; `test/unit/repository.test.ts`, "only the files of the order are committed, once, with no hook of the repository"). The owner's directory is written in one place only, `takeIn`, and git decides there: a fast-forward that would touch uncommitted work is refused by it.

## Plain git, with the login the owner's own push uses

It works with every service that speaks git, and nothing is to be installed. `gh` or `glab` is used only where the owner names it for the project; since 0.8.0 the page proposes one that is installed and logged in ([[decisions/dashboard]]).

- Vigivela pushes its own branches only. It never merges at the remote and never forces.
- Git never asks for a password in the service: it has no terminal. The order waits, finished, and the owner types the password in `vigivela push`, which Vigivela neither sees nor keeps.
- A key held by a program that opens a window for each use counts as "asks a person", so the service does not go to the remote by itself again and again (`asksAPerson`, `src/engine/remote.ts`).

## A merge is recognized by its content

Hosting services rewrite commits, so the branch's own commit may never arrive. `mergedInto` (`src/engine/remote.ts`) looks for it in this order: the commit itself, each commit under another ID (a rebase), one commit that makes the whole change (a squash), and last a commit that names the order.

The name is the weakest sign. It counts only on a line of its own, only for an order that was offered once, and only where the commit changes every file of the order. A verifier had shown that a commit which merely mentioned an order closed it. GitLab's squash keeps the title only, so there the content alone shows the merge.

What the main line held before the branch was sent is no merge of it. The same change made by somebody else afterwards counts as one: git cannot tell the two apart, and nothing is left to merge.

## The order closes when the result is taken in

Not at acceptance. Between the two it waits with the decision `take_in`. Waiting to be merged is no disturbance; a push that needs the owner's login, or a find that looks like a secret, is one ("Ready is not in need" in [[decisions/orders-that-stop]]). It is counted for the audit then, too.

## Before anything leaves the machine

- **Secrets.** The added lines and the text of the request are searched for the values the machine knows and for what has the shape of a key. A find goes back to the worker once, then to the owner. `vigivela push --anyway` clears that very content and nothing after it ([[lessons/sending-results]]). It is a net and no proof: it does not find a secret that was split or encoded.
- **Pipelines.** A hosting service runs files such as `.github` or `.gitlab-ci.yml` with the project's secrets as soon as a branch arrives. An order that may change one does not start by itself (`PIPELINES`, `src/engine/registered.ts`). Not covered: a workflow that is there already and runs what the order changed elsewhere. `init` says so.

## See Also

- [[decisions/delivering-by-itself]]
- [[decisions/order-series]]
- [[delivery/order-lifecycle]]
- [[lessons/sending-results]]
