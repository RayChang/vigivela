---
title: Work sources and executors
summary: Several interfaces can submit an order. Project authorization, available capabilities, and budget determine how it can run.
category: integrations
tags: [integrations, executors]
status: seedling
sources: [vigivela-PRD.md]
created: 2026-12-11
updated: 2026-12-11
---

# Work sources and executors

Requests may come from people, Jira, scheduled scans, and later Sentry. Use source event keys to deduplicate replays. Preserve the evidence from each source when different events appear to refer to the same issue. [PRD, R04](../../raw/sources/vigivela-PRD.md)

The service may call a model API, launch a local agent through an adapter, or let an open host session claim the work. Verify plugin installation, interactive claims, and unattended launch separately. When the only available interactive host closes, the original order can wait for it to return. Changing billing methods requires the corresponding authorization and budget. [PRD, R05 and scenarios B and D](../../raw/sources/vigivela-PRD.md)

## See also

- [[product/product-scope]]
- [[delivery/order-lifecycle]]
