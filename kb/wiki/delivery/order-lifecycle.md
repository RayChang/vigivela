---
title: Waiting, recovery, and closure
summary: Taking over a step requires checking the order revision, current authorization, and outcomes of external actions.
category: delivery
tags: [delivery, recovery]
status: seedling
sources: [vigivela-PRD.md]
created: 2026-12-11
updated: 2026-12-30
---

# Waiting, recovery, and closure

Clarify and authorize a request before execution and acceptance. Record separate reasons for a pending human decision, an offline host, or a retryable service error. At a budget or retry limit, an authorized person decides whether to continue or close the order. [PRD, R07](../../raw/sources/vigivela-PRD.md)

Before an external write, save the intent and operation key. If the service crashes after publishing a file but before recording success, the next executor first checks the existing artifact. A revoked authorization or a report for an old revision cannot advance the order. [PRD, R08 and section 8](../../raw/sources/vigivela-PRD.md)

**Phase 2 implementation.** Every wait records its reason, the step to resume and the commands that resolve it. A used-up attempt or token limit blocks the order and offers `fail` or `cancel`; since 0.5.3 used-up attempts also offer `retry`, which gives more ([[decisions/orders-that-stop]]). Cancelling or revoking during a run ends the claim, so the worker can neither write nor advance the order. See [[decisions/engine-and-acceptance]].

**What no longer waits for a person.** The owner's rules may retry a failure that passes and raise a used-up budget, the limit of a subscription is waited out ([[decisions/claude-code-executor]]), and a question may be answered by the resolver ([[decisions/judging-roles]]).

**After acceptance.** An order with a branch waits, finished, until its result is taken in, and closes then ([[decisions/order-delivery]]). It is then ready and not in need. An order of a series that passed waits for the others ([[decisions/order-series]]), which needs nobody either, unless the owner asked for a look after it.

## See also

- [[decisions/sqlite-record]]
- [[contracts/order-and-report]]
- [[delivery/task-acceptance]]
- [[decisions/engine-and-acceptance]]
