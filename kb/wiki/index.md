# Vigivela Wiki — Index

> Auto-maintained. Last updated: 2026-12-11

## root

- [[overview|Vigivela knowledge base overview]] — How the product connects requests, orders, reports, acceptance evidence, and recovery tied to a specific revision.

## product

- [[product/product-scope|Product promise and release scope]] — Users can leave the conversation and still track authorized work and its delivery evidence.

## contracts

- [[contracts/order-and-report|The work order and delivery report]] — WorkOrder records the authorized agreement. DeliveryReport identifies each criterion’s evidence, tested artifact version, and cost.

## delivery

- [[delivery/order-lifecycle|Waiting, recovery, and closure]] — Taking over a step requires checking the order revision, current authorization, and outcomes of external actions.
- [[delivery/task-acceptance|Task breakdown and acceptance for full-stack work]] — The assignment example shows how tasks supply evidence and how a reviewer verifies the complete order.

## integrations

- [[integrations/execution-routes|Work sources and executors]] — Several interfaces can submit an order. Project authorization, available capabilities, and budget determine how it can run.

## decisions

- [[decisions/sqlite-record|SQLite holds authoritative state]] — The service writes official state to SQLite so interfaces and executors can resume the same work.
- [[decisions/runtime-and-service|Bun runtime and one local service]] — One Bun-compiled executable; a single per-user service owns the SQLite database and serves the CLI over a Unix socket.

## lessons

- [[lessons/phase-1|Phase 1 implementation lessons]] — Mistakes caught in phase 1, each with its signal and a tripwire against a repeat.

## Sources (2)

- [[summaries/vigivela-prd]] — Product requirements and proposed releases.
- [[summaries/show-me-vigivela]] — A worked example for discussing task breakdown and acceptance.

---
**Total: 9 pages**
