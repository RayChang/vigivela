---
title: Task breakdown and acceptance for full-stack work
summary: The assignment example shows how tasks supply evidence and how a reviewer verifies the complete order.
category: delivery
tags: [delivery, acceptance, tdd]
status: seedling
sources: [vigivela-PRD.md, show-me-vigivela.html]
created: 2026-12-11
updated: 2026-12-12
---

# Task breakdown and acceptance for full-stack work

**Documented requirement.** Work needs verifiable criteria before execution. The intake tool clarifies the request using project context. The engine checks concrete evidence and refers judgments to someone authorized to make them. [PRD, R04 and R06–R08](../../raw/sources/vigivela-PRD.md)

**Under discussion.** Consider a manager assigning an owner to a ticket. The database task demonstrates that the same owner is read back. The API task demonstrates that an ordinary member is denied and the original value survives. The UI task displays a save failure correctly. Finally, assign and reopen the ticket on the same version. The end-to-end operation can expose a failure even when each task has its own passing result. [Full-stack example](../../raw/sources/show-me-vigivela.html#tasks)

**Open decisions.** Who reports model availability? Which tasks benefit from TDD or may run in parallel? Which dependent steps need retesting after correction? The example illustrates writing a failing permissions test before implementation as one candidate approach. [Full-stack example](../../raw/sources/show-me-vigivela.html#tasks) · [PRD, sections 6–7](../../raw/sources/vigivela-PRD.md)

## Open Questions

- **Resolved** (2026-12-12) How does a project register its acceptance specification? — [[decisions/command-checks]]

## See also

- [[contracts/order-and-report]]
- [[integrations/execution-routes]]
- [[delivery/order-lifecycle]]
- [[decisions/acceptance-hardening]]
