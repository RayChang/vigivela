---
title: SQLite holds authoritative state
summary: The service writes official state to SQLite so interfaces and executors can resume the same work.
category: decisions
tags: [decisions, persistence]
status: seedling
sources: [vigivela-PRD.md]
created: 2026-12-11
updated: 2026-12-11
---

# SQLite holds authoritative state

**Recorded design decision.** SQLite stores official state. The background service handles submissions, claims, and reports. A decision entered on the web and progress shown by the CLI refer to the same order. A restarted service uses that record to determine its next action. [PRD, R01, R08, and section 9](../../raw/sources/vigivela-PRD.md)

A progress record alone cannot establish that an external operation succeeded. The next executor checks the artifact and version. Language and workflow framework selection remain open. The PRD lists TypeScript and LangGraph.js as candidates. [PRD, R08 and section 9](../../raw/sources/vigivela-PRD.md)

## See also

- [[delivery/order-lifecycle]]
- [[integrations/execution-routes]]
