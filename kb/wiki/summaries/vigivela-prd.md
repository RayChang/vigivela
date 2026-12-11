---
source: vigivela-PRD.md
origin: self
ingested: 2026-12-11
sha256: 2807ff6f04350ad1e8d36bffe7ed353d859d0dd3a378339b71a3a4ee1316e7e0
tags: [product, delivery]
---

# Product requirements v1.0 draft

> **Status: Outdated** (2026-12-11) — this raw file is the 2026-12-10 snapshot. The maintained PRD is `docs/vigivela-PRD.md`: M1 is the CLI and one coding agent plugin (web UI deferred), with two execution options, and it adds quality metrics.

- A versioned work agreement connects submission, execution, and closure.
- After interruption, use the SQLite record to verify external outcomes.
- Project settings and authorization constrain executor selection. A billing change requires authorization.
- M1–M3 are proposed delivery stages. The scenarios await testing.

## Key Terms

- WorkOrder records authorized work and acceptance criteria.
- DeliveryReport ties each criterion's evidence to the artifact tested.

## Pages Touched

- [[product/product-scope]]
- [[contracts/order-and-report]]
- [[delivery/order-lifecycle]]
- [[integrations/execution-routes]]
- [[decisions/sqlite-record]]
- [[delivery/task-acceptance]]
- [[overview]]
