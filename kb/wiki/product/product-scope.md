---
title: Product promise and release scope
summary: Users can leave the conversation and still track authorized work and its delivery evidence.
category: product
tags: [product, roadmap]
status: seedling
sources: [docs/vigivela-PRD.md, vigivela-PRD.md]
created: 2026-12-11
updated: 2026-12-29
---

# Product promise and release scope

A requester can open the same order from the CLI or the coding agent plugin; a web interface is deferred beyond the first release. Work can proceed while the machine, inference channel, and tools are available. If it needs a person or a host, the order records why it is waiting. Deliverables vary by project and may include a data file, diagnosis, or code change. [PRD, sections 1–3](../../raw/sources/vigivela-PRD.md)

> **Outdated in part since 0.8.0** ([[decisions/dashboard]]): the service serves a page on its own machine, which shows the orders and takes decisions. Orders are still placed from the CLI or a conversation.

| Proposed stage | Release evidence |
|---|---|
| M1: Single machine | Background service and database, CLI, one coding agent plugin, a model API adapter and a non-interactive coding agent adapter. Demonstrate both execution options across scenarios A–E, with each order's acceptance evidence and token total (or unknown). |
| M2: Overnight operation | Receive work from Jira and scheduled scans. Exercise catch-up after missed events and actual overnight operation. |
| M3: Improvement | Evaluate versions on comparable order histories and propose improvements; follow up requested project outcomes; trial changes on a limited scope and verify rollback. |

> **Status: Outdated** (2026-12-11) — M1 no longer includes a web UI or an interactive host path; it now names the CLI, one plugin and a non-interactive agent adapter (`docs/vigivela-PRD.md`, section 11).

These stages are release proposals. Selection of the first OS, API provider, and host remains open. From M1 on, every order keeps its execution, acceptance and usage evidence so similar orders can be compared later. → `docs/vigivela-PRD.md`, sections 10–11

## See also

- [[contracts/order-and-report]]
- [[integrations/execution-routes]]
