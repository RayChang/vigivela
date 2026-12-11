---
title: Work sources and executors
summary: Several interfaces can submit an order. Project authorization, available capabilities, and budget determine how it can run.
category: integrations
tags: [integrations, executors]
status: seedling
sources: [docs/vigivela-PRD.md, vigivela-PRD.md]
created: 2026-12-11
updated: 2026-12-11
---

# Work sources and executors

Requests may come from people, Jira, scheduled scans, and later Sentry. Use source event keys to deduplicate replays. Preserve the evidence from each source when different events appear to refer to the same issue. [PRD, R04](../../raw/sources/vigivela-PRD.md)

> **Status: Outdated** (2026-12-11) — the 2026-12-10 draft had a third path, an open interactive host session claiming the work; the maintained PRD drops it.

Each project selects one of two executors, configured from the CLI: the service calls the model API, or it launches an installed coding agent in non-interactive mode, gives it the task and collects the result. This needs no open interactive session and no separate model API key. Only one executor can claim a step at a time. Verify plugin installation scope, unattended launch, background authorization and billing method for each adapter. A host-specific order waits while its host is unavailable and resumes under the same order ID. Changing billing methods requires the corresponding authorization and budget. → `docs/vigivela-PRD.md`, R05 and scenarios B and D

## See also

- [[product/product-scope]]
- [[delivery/order-lifecycle]]
