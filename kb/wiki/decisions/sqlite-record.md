---
title: SQLite holds authoritative state
summary: The service writes official state to SQLite so interfaces and executors can resume the same work.
category: decisions
tags: [decisions, persistence]
status: seedling
sources: [docs/vigivela-PRD.md, vigivela-PRD.md]
created: 2026-12-11
updated: 2026-12-30
---

# SQLite holds authoritative state

**Recorded design decision.** SQLite stores official state. The background service handles submissions, claims, and reports. A decision entered on the page and progress shown by the CLI refer to the same order. A restarted service uses that record to determine its next action. [PRD, R01, R08, and section 9](../../raw/sources/vigivela-PRD.md)

> **Status: Outdated** (2026-12-11) — the 2026-12-10 draft named a web interface here; the maintained PRD defers it beyond M1, so the CLI and the plugin share the order (`docs/vigivela-PRD.md`, R01 and R03).
> **Status: Outdated** (2026-12-30) — was: the CLI and a coding agent plugin; now: the CLI, a page in the browser since 0.8.0 ([[decisions/dashboard]]) and a conversation through a skill ([[decisions/agent-order-skill]]). No plugin is built.

A progress record alone cannot establish that an external operation succeeded. The next executor checks the artifact and version. The PRD listed TypeScript and LangGraph.js as candidates. [PRD, R08 and section 9](../../raw/sources/vigivela-PRD.md) Phase 1 settled the runtime: TypeScript on Bun with `bun:sqlite`, and LangGraph.js from phase 2. See [[decisions/runtime-and-service]]. In phase 2, LangGraph checkpoints live in the same database. The order tables stay authoritative, and the graph only coordinates. See [[decisions/engine-and-acceptance]].

## See also

- [[delivery/order-lifecycle]]
- [[integrations/execution-routes]]
- [[decisions/runtime-and-service]]
- [[decisions/engine-and-acceptance]]
