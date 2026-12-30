---
title: The work order and delivery report
summary: WorkOrder records the authorized agreement. DeliveryReport identifies each criterion’s evidence, tested artifact version, and cost.
category: contracts
tags: [contracts, acceptance]
status: seedling
sources: [vigivela-PRD.md, tasks/2026-12-12-acceptance-check-hardening/todo.md]
created: 2026-12-11
updated: 2026-12-30
---

# The work order and delivery report

**Before execution.** The intake tool turns the request and project rules into a goal, scope, deliverables, and verifiable criteria. Drafts may carry open questions. At execution, the engine must be able to verify the authorization, budget, and stop conditions for this revision. Schema versions identify the data format. Order revisions identify the scope of work. [PRD, R04 and R06](../../raw/sources/vigivela-PRD.md)

**At closure.** Success, failure, and cancellation all produce a report. Link each criterion to evidence and the version tested. Record the actual executor, waiting time, retries, and resource use. An order can pass acceptance without a historical baseline, in which case improvement is unknown. [PRD, R06](../../raw/sources/vigivela-PRD.md)

**Closure (added 2026-12-22).** The delivery report carries `closure: { code, heldBy }`. `code` says who closed the order (`accepted` by the service's review; `approved`, `cancelled` or `failed` by a person; since 0.3.0 `taken_in`, where the owner took the result in) and `heldBy` lists the kinds of block that held it when that decision was taken. One function, `closureOf`, computes it; it changes no gate or outcome, and a report stored before it reads `closure: null`.

**What a check does not cover (added 2026-12-22).** A command criterion's check may carry `doesNotCover`, the owner's words on what passing it does not show; it is frozen with the revision, a draft is compared on it, and the report's `autonomy.verification` entry for that criterion carries it. Older records lack it and read it as absent. No request to a model carries it, and nothing changes a verdict. The CLI's fixed sentences about tool checks are not stored. See [[decisions/command-checks]].

**Baseline (added 2026-12-12).** A work order carries a `baseline`: what its tool criteria said about the project when the revision was proposed and, once approved, when it was approved. It lists one result per tool criterion, the criteria that already pass and the deliverables no tool criterion reads. The delivery report copies the baseline of the delivered revision. Records stored earlier read with `baseline: null`. The reasons are on [[decisions/acceptance-hardening]]. (Task file `tasks/2026-12-12-acceptance-check-hardening/todo.md`, Results, item 2.)

**What was confirmed, and how.** Beside a criterion that rests on the evaluator the report says whether it ran something or only read (`how`, since 0.6.0), and it lists what is not confirmed ([[decisions/delivering-by-itself]]).

**Where the fields are fixed.** Field types, versions and the reading of older records are in `docs/vigivela-implementation-spec.md`, "Versioned records", with a contract test for each shape under `test/contract/`.

## See also

- [[delivery/order-lifecycle]]
- [[delivery/task-acceptance]]
- [[decisions/acceptance-hardening]]
