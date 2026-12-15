---
title: Claude Code as a project's executor
summary: How the installed Claude Code works a project's orders — chosen per project with an agreed billing source, started once per call with its own customizations off, and never behind a wall that cannot give it its hosts.
category: decisions
tags: [decisions, executors, billing, containment]
status: seedling
sources: [tasks/2026-12-12-real-executors/todo.md, docs/vigivela-implementation-spec.md, tasks/2026-12-14-default-wall-and-agent-login/todo.md]
created: 2026-12-13
updated: 2026-12-15
---

# Claude Code as a project's executor

Stage 4 of autonomous delivery ([[decisions/autonomous-delivery]]) connects real executors. Its first slice, built on 2026-12-13, connects the Claude Code installed on the machine. The task file `tasks/2026-12-12-real-executors/todo.md` holds each decision with its number.

## The order of the slices

Claude Code with the wall off comes first, then the new wall engine, then the model API, then the billing and recovery drills. The wall in force has no network and the agent calls its model itself, so the agent cannot run behind it. The largest unknown was whether a real agent fills the product's records in the agreed shape, and that could be learned at once where a person decides every gate. Rejected: building the wall engine first, which would have delayed that answer behind the larger piece of work.

## Who pays is agreed, and checked before every call

The owner chooses the executor by stating the billing source the program reports (`subscription:<plan>` or `api_key:<where the key comes from>`). The choice records it. Before each call the adapter asks the program again; on another source the agent is not started and the order waits for the owner. The service reads only the names that make up the source: no account name, address or organization enters a record, and the login itself is never read or passed on. Rejected: recording whatever the program reports at the moment of the choice, which would make the choice an agreement to something the owner may not have seen.

## What the agent is given

One process per call, non-interactive, with the request on its standard input and one JSON answer in a shape the adapter supplies. The agent's own customizations are off, so what it knows of the project is what the service selected as context and what it reads there. It has reading tools at intake and reading and editing tools for the work, in the work copy, and no tool that runs a command. The limits and capabilities of a proposal are the owner's, taken from the choice; the answer's shape has no field for them. A check that runs a command is only ever the name of a registered check.

Why no command tool: with the wall off a command would run as the user with everything the user can reach. Editing tools are held to the working directory by the agent's own rules, and the import brings in only the deliverables whatever was written.

## Two reasons more for an executor to be unavailable

`billing` and `confinement` join `login`, `quota`, `not_installed` and `other`. Neither is retried by the service whatever the policy says: who pays and how the service confines are the owner's. A wall that cannot give a process the hosts it names does not start it, and no wall is weakened to fit a process.

## What stays open

- A used-up quota is mapped from the program's error status and was never observed live.
- Behind the wall with a way out ([[decisions/sandbox-runtime-wall]]) the agent finds its login read-only and cannot renew it, and it runs no commands. Both are open items for the user. The first was seen on a Mac on 2026-12-15: a login that worked behind the wall was dead the next day ([[lessons/mac-wall]]).
- The agent is started with the service's environment. A service started from inside a coding-agent session passes that session's variables on; the live run was made without them.

## Open Questions

- **Open** (2026-12-15) How a subscription's login stays alive for the agent behind the wall; the login itself also ends about four weeks after a sign-in — needs: the user's choice among the four ways in open item 2 of `tasks/2026-12-14-default-wall-and-agent-login/todo.md` (recommended: the unmodified Claude Code renews it before each order in a narrow wall of its own).

## See also

- [[decisions/autonomous-delivery]]
- [[decisions/sandbox-runtime-wall]]
- [[decisions/model-api-executor]]
- [[integrations/execution-routes]]
- [[lessons/real-executors]]
