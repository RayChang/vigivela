---
title: Work sources and executors
summary: Several interfaces can submit an order. Project authorization, available capabilities, and budget determine how it can run.
category: integrations
tags: [integrations, executors]
status: seedling
sources: [docs/vigivela-PRD.md, vigivela-PRD.md]
created: 2026-12-11
updated: 2026-12-30
---

# Work sources and executors

**Planned.** Requests may come from people, Jira, scheduled scans, and later Sentry. Use source event keys to deduplicate replays. Preserve the evidence from each source when different events appear to refer to the same issue. [PRD, R04](../../raw/sources/vigivela-PRD.md)

**Built.** Requests come from people: typed or as a file with `vigivela submit`, several at once ([[decisions/order-series]]), or out of a conversation ([[decisions/agent-order-skill]]). No match for `jira`, `scheduled scan` or a Sentry source in `src/` (searched 2026-12-30).

> **Status: Outdated** (2026-12-11) — the 2026-12-10 draft had a third path, an open interactive host session claiming the work; the maintained PRD drops it.

Each project selects one of three executors, from the CLI or on the page: Claude Code or Codex CLI, which the service launches without a conversation, gives the task and takes the result from, or the model API, which the service calls itself. The agents need no open interactive session and no separate model API key; a subscription is enough. Only one executor can claim a step at a time. Verify plugin installation scope, unattended launch, background authorization and billing method for each adapter. A host-specific order waits while its host is unavailable and resumes under the same order ID. Changing billing methods requires the corresponding authorization and budget. → `docs/vigivela-PRD.md`, R05 and scenarios B and D

> **Status: Outdated** (2026-12-30) — was: one of two executors; now: three, Codex CLI since 0.2.0. It is held to a lowest version (0.179.0), not to an exact one, because it updates itself ([[lessons/real-executors]]).

Where results go is a choice beside this one: into the project, onto a branch, or as a request at the remote ([[decisions/order-delivery]]).

## See also

- [[decisions/claude-code-executor]]
- [[decisions/model-api-executor]]
- [[product/product-scope]]
- [[delivery/order-lifecycle]]
