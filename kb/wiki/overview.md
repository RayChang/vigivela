---
title: Vigivela knowledge base overview
summary: How the product connects requests, orders, reports, acceptance evidence, and recovery tied to a specific revision.
category: root
tags: [overview, synthesis]
status: seedling
sources: [docs/vigivela-PRD.md, vigivela-PRD.md, show-me-vigivela.html, SESSION-HANDOFF.md]
created: 2026-12-11
updated: 2026-12-11
---

# Vigivela knowledge base overview

Vigivela turns requests in everyday language into work orders. After the conversation closes, the service advances work within authorization, budget, and available tools. A user can open another interface to supply a decision, check progress, or retrieve the report. This describes the current product design. [PRD, sections 1–3](../raw/sources/vigivela-PRD.md)

For admission to execution, see [[contracts/order-and-report]]. For recovery after interruption, see [[delivery/order-lifecycle]]. For task breakdown and acceptance of a full-stack feature, see [[delivery/task-acceptance]]. Per-task model selection and the use of TDD remain under discussion. [Full-stack example](../raw/sources/show-me-vigivela.html#tasks)

## Where the documents live

- `docs/` holds the maintained documents that implementation follows: the product definition, the PRD, the implementation plan and the implementation spec. They change with the product, so they stay outside `raw/sources/`, and wiki pages cite them by repository path.
- `raw/sources/` holds snapshots and historical documents: the 2026-12-10 PRD draft, the full-stack example page, the original design baseline and session handoff ([[summaries/session-handoff]]) and an early explainer ([[summaries/vigivela-understanding]]).
- `tasks/` in the repository holds each task's checklist and results; the [[decisions/engine-and-acceptance|decision]] and lesson pages here record what they taught.

The project began as `workorder-engine`; the v0.1 design baseline introduced `WorkOrder` and `DeliveryReport`. → raw/sources/SESSION-HANDOFF.md

## See also

- [[product/product-scope]]
- [[decisions/sqlite-record]]
- [[integrations/execution-routes]]
