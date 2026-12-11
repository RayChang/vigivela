---
title: The work order and delivery report
summary: WorkOrder records the authorized agreement. DeliveryReport identifies each criterion’s evidence, tested artifact version, and cost.
category: contracts
tags: [contracts, acceptance]
status: seedling
sources: [vigivela-PRD.md]
created: 2026-12-11
updated: 2026-12-11
---

# The work order and delivery report

**Before execution.** The intake tool turns the request and project rules into a goal, scope, deliverables, and verifiable criteria. Drafts may carry open questions. At execution, the engine must be able to verify the authorization, budget, and stop conditions for this revision. Schema versions identify the data format. Order revisions identify the scope of work. [PRD, R04 and R06](../../raw/sources/vigivela-PRD.md)

**At closure.** Success, failure, and cancellation all produce a report. Link each criterion to evidence and the version tested. Record the actual executor, waiting time, retries, and resource use. An order can pass acceptance without a historical baseline, in which case improvement is unknown. [PRD, R06](../../raw/sources/vigivela-PRD.md)

**Open decisions.** Field types, serialization, and migration of older orders belong to the implementation specification. [PRD, sections 6 and 11](../../raw/sources/vigivela-PRD.md)

## See also

- [[delivery/order-lifecycle]]
- [[delivery/task-acceptance]]
