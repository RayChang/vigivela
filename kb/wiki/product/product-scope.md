---
title: Product promise and release scope
summary: Users can leave the conversation and still track authorized work and its delivery evidence.
category: product
tags: [product, roadmap]
status: seedling
sources: [docs/vigivela-PRD.md, vigivela-PRD.md, tasks/open-items.md]
created: 2026-12-11
updated: 2026-12-30
---

# Product promise and release scope

A requester can open the same order from the CLI, on a page in the browser ([[decisions/dashboard]]) or from a conversation with their coding agent ([[decisions/agent-order-skill]]). Orders are placed from the CLI or a conversation, not on the page. Work can proceed while the machine, inference channel, and tools are available. If it needs a person or a host, the order records why it is waiting. Deliverables vary by project and may include a data file, diagnosis, or code change. [PRD, sections 1–3](../../raw/sources/vigivela-PRD.md)

> **Status: Outdated** (2026-12-30) — was: the CLI or a coding agent plugin, with a web interface deferred beyond the first release; now: the CLI, a page since 0.8.0 and a skill since 0.4.0. A plugin is planned for 0.10.0 and not built.

**The aim** (the user, 2026-12-23): a person is asked as little as possible. Vigivela makes a coding agent better together with it and is no rival of one. What is measured is how many orders end with nobody asked, and how many of those were right (`vigivela numbers`).

**What it does not take over.** It never merges by itself. An owner need not be able to judge code, so no design may rest on their review of it ([[decisions/delivering-by-itself]]).

| Proposed stage | Release evidence |
|---|---|
| M1: Single machine | Background service and database, CLI, one coding agent plugin, a model API adapter and a non-interactive coding agent adapter. Demonstrate both execution options across scenarios A–E, with each order's acceptance evidence and token total (or unknown). |
| M2: Overnight operation | Receive work from Jira and scheduled scans. Exercise catch-up after missed events and actual overnight operation. |
| M3: Improvement | Evaluate versions on comparable order histories and propose improvements; follow up requested project outcomes; trial changes on a limited scope and verify rollback. |

> **Status: Outdated** (2026-12-11) — M1 no longer includes a web UI or an interactive host path; it now names the CLI, one plugin and a non-interactive agent adapter (`docs/vigivela-PRD.md`, section 11).

These stages are the PRD's proposals. Of M1 all but the plugin is built. Of M2 nothing receives work by itself: no match for `jira` or `scheduled scan` in `src/` (searched 2026-12-30). Of M3 the counting is built and the learning is not. What comes in which version is in `tasks/open-items.md`, "Versions".

> **Status: Outdated** (2026-12-30) — was: selection of the first OS, API provider and host remains open; now: Linux and macOS; Claude Code and Codex CLI, for which a subscription is enough, and the Anthropic API with a key ([[integrations/execution-routes]]).

From M1 on, every order keeps its execution, acceptance and usage evidence so similar orders can be compared later. → `docs/vigivela-PRD.md`, sections 10–11

## See also

- [[contracts/order-and-report]]
- [[integrations/execution-routes]]
- [[decisions/delivering-by-itself]]
