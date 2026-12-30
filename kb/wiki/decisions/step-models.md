---
title: A model and an effort for each step
summary: Work gets more effort each time it comes back and another model only last; clear and large orders may go to other models; both looks run at once.
category: decisions
tags: [decisions, executors, roles, review]
aliases: [step models, planningModel, lighterWork, strongerWork, workKind]
status: seedling
sources: [tasks/2026-12-30-step-models/design.md, tasks/2026-12-30-step-models/todo.md, docs/vigivela-implementation-spec.md]
created: 2026-12-31
updated: 2026-12-31
---

# A model and an effort for each step

Agreed with the user on 2026-12-30 and built as 0.9.0. What the service does is in the spec, "What 0.9.0 built"; this page keeps the reasons. All of it stays within the one agent of the order: another provider was set aside on 2026-12-23.

## More effort first, another model last

Work begins at `medium`. Each time it comes back, by a failed review or by a person, the next attempt is asked one level higher: `high`, `xhigh`, `max`. The user set this order, and `max` as the last level for every agent. The maker's own figures bear out the direction as far as `xhigh`; at `max` it warns of overthinking.

- **The step is kept on the attempt** (`meant_for`, `effort`): whose turn it was and the effort asked. Which model that is follows from the choice in force, so a choice changed on the way takes effect at once (`src/engine/steps.ts`).
- **Only a result that came back moves it.** A question, a restart, a limit, an error or a change of the agreement does not.
- **Six attempts and five rounds** are in the new basic policies: four of each for the levels, one for a stronger model, and a sixth attempt so that the resolver is asked before a person. A project that accepted an earlier text keeps it until its owner accepts the new one.

## Other models are the owner's to turn on

- **Clear orders, a lighter model** (`--lighter-work`): one try at `high`, which counts neither as an attempt nor as a round. One try and at `high`, because by the maker's figures a lighter model at `medium` is sent back so often that nothing is saved.
- **Large orders, a stronger model** (`--stronger-work`), which also takes over from the others after `max`, at `high`. It is a switch of its own because on a subscription Fable can bill beyond the plan. With it or without it the owner is told that an order is large and how it could be split; the order does not stop for that.
- **The planning** (`--planning-model`): the draft, its review, the resolver and the arbiter.

The model that drafts the order also says of what kind it is, and the evaluator may object. A model that is not to be had stops nothing: the usual one goes on, and the report says so.

**No look gets weaker by it.** The second look follows from the strongest model at work, a lighter one never lowers it, and a result that only a weaker model than the worker's looked at is not accepted by itself (`src/executor/looks.ts`, `src/engine/two-looks.ts`).

## Both looks at once

In 12 orders on one server judging took about four tenths of the models' time, and the second look always waited for the first, although it is not told what the first found. At once they would have saved at most 36 of 275 minutes. Only the models overlap: the commands of the two take turns, because two runs of a project's tests can meet at a port or a database.

One look after the other stays for Codex CLI, whose login serves one call at a time here, for an order with a token limit, and on a Mac for a project whose page the evaluator may open.

## Not taken

- **A lighter model for the first look.** In the verdicts of 2026-12-23 Sonnet added nothing to what Opus found, and the first look must also find what no point of the order speaks of.
- **An advisor model, and helpers in subagents.** The first is on its way out in Claude Code; the worker here has no tool to start the second.

## Open Questions

- **Open** (2026-12-31) Whether a real draft names the kind of an order rightly, and what the lighter and the stronger model are worth on real orders — needs: the next real orders, read with both switches off first. Nothing of 0.9.0 was tried with a real model before its release.

## See Also
- [[decisions/delivering-by-itself]]
- [[decisions/judging-roles]]
- [[decisions/worker-runs-checks]]
- [[integrations/execution-routes]]
