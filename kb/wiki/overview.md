---
title: Vigivela knowledge base overview
summary: "What Vigivela is as of 0.8.3: how an order runs from the request to the merge, what keeps it honest without a person, and which page tells each part."
category: root
tags: [overview, synthesis]
status: developing
sources: [docs/vigivela-PRD.md, docs/vigivela-implementation-spec.md, tasks/open-items.md, vigivela-PRD.md, show-me-vigivela.html, SESSION-HANDOFF.md]
created: 2026-12-11
updated: 2026-12-31
---

# Vigivela knowledge base overview

Vigivela turns a request in everyday language into a work order, has a coding agent do the work, checks the result itself and hands over something to merge. A service in the background carries it on after the conversation is closed. The state below is that of version 0.9.0 (2026-12-31); what holds in detail is in `docs/vigivela-implementation-spec.md`.

## The idea

A person sets the goal and the rules before the work and looks at the result after it. In between they are the last resort ([[decisions/autonomous-delivery]]). An owner need not be able to judge code, so nothing may rest on their review of it. What anybody can do is try the finished thing.

## An order from end to end

1. **Placed** from the command line or out of a conversation with a coding agent ([[decisions/agent-order-skill]]). Orders of one feature say what they depend on, and the rest run at the same time ([[decisions/order-series]]).
2. **Drafted**: goal, files, criteria that can be checked. An evaluator may object before the work starts ([[decisions/judging-roles]]). The accepted checks that apply to what the order delivers join its draft ([[decisions/command-checks]]); Vigivela finds them itself ([[decisions/finding-checks]]).
3. **Worked** by Claude Code, Codex CLI or the model API ([[integrations/execution-routes]]), in a directory of its own and behind a wall ([[decisions/sandbox-runtime-wall]]). The worker may have the checks run on the way ([[decisions/worker-runs-checks]]), and is asked for more effort each time the work comes back ([[decisions/step-models]]).
4. **Reviewed** by the service: the checks, then the evaluator, and where nobody is asked a second look at every order ([[decisions/delivering-by-itself]]). A fault goes back to the worker.
5. **Handed over** as a branch or a request at the remote, which the owner merges; Vigivela never does so by itself ([[decisions/order-delivery]]). A project may also have results written straight into its directory; there the order ends once the result is accepted.

Where an order waits, a program of the owner's can tell them ([[decisions/owner-notices]]), and a page in the browser says what to do next and changes a project's settings ([[decisions/dashboard]]). Why orders stopped, and what was changed so that fewer do: [[decisions/orders-that-stop]], [[decisions/orders-under-way]].

## What keeps it honest

- **SQLite is the record.** The graph library only coordinates, and a restart needs no reconciling ([[decisions/sqlite-record]], [[decisions/engine-and-acceptance]]).
- **What an agent says is a claim.** The service reads the files and runs the checks itself; a judge's pass needs a run behind it.
- **What was not confirmed is said.** What is known to fail is never offered.
- **Rules, payer and logins are the owner's word**, accepted by digest or stated by name ([[decisions/machine-setup]], [[decisions/key-stores]]). A later version changes none of them by itself.
- **No wall, no autonomy.** Where the wall cannot be built nothing starts, and with it turned off every gate is a person's.

## Before changing something

The lesson pages hold what went wrong and what now catches it. The widest ones: [[lessons/real-executors]] (agents, logins, versions), [[lessons/mac-wall]], [[lessons/judging-roles]], [[lessons/test-machines]] (what a test must not reach) and [[lessons/agent-coordination]] (working with other agents and the second machine).

## Not built

An installer, a plugin that carries the skill, and learning from closed orders, each with the version it is planned for in `tasks/open-items.md`. Work that comes from anywhere but a person is in no version yet.

## Where the documents live

- `docs/` holds the maintained documents that implementation follows: the product definition, the PRD, the implementation plan and the implementation spec. They change with the product, so they stay outside `raw/sources/`, and wiki pages cite them by repository path.
- `raw/sources/` holds snapshots and historical documents: the 2026-12-10 PRD draft, the full-stack example page, the original design baseline and session handoff ([[summaries/session-handoff]]) and an early explainer ([[summaries/vigivela-understanding]]).
- `tasks/` in the repository holds each task's checklist and results; the decision and lesson pages here record what they taught.

The project began as `workorder-engine`; the v0.1 design baseline introduced `WorkOrder` and `DeliveryReport`. → raw/sources/SESSION-HANDOFF.md

## See also

- [[product/product-scope]]
- [[contracts/order-and-report]]
- [[delivery/order-lifecycle]]
- [[delivery/task-acceptance]]
