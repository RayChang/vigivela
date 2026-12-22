# A closure code computed in one place (plan item A3): design draft

Status: draft for the owner, 2026-12-22. Nothing is built. The sentence of `docs/` in section 6 waits for the owner's agreement (AGENTS.md, "Product sources"; plan Open item 10).

## 1. What it is for

Vigilo's run outcomes come from one pure function that the stop decision and the report both read. It was added after a run was closed "completed" with an API untested (`tasks/2026-12-18-vigilo-study`, section 4.2).

Vigivela's report today carries an outcome and free text. To count how orders close, a reader has to read prose. This item adds a closed list that says who closed the order and what held it at that moment, computed by one function. It is an observation and changes no gate, outcome or command (plan principle 1).

## 2. Today (develop `e450c7a`; read at `13f771a`, every cited line unchanged since)

- **The types.** `ClosureOutcome` is `succeeded | failed | cancelled` (`src/core/contracts.ts:1335`). `DeliveryReport` (L1337-1363) has `outcome` and a free `reason`, and nothing that groups closures. `BLOCK_KINDS` (L419-440) lists ten kinds:
  - `out_of_scope`, `protected`, `no_progress`, `needs_decision`, `unverified`;
  - `rounds`, `limits`, `unavailable`, `ambiguous_effect`, `stop_condition`.
- **One way to close.** Every closure goes through `closeOrder` (`src/engine/report.ts:264`). Its input (`CloseInput`, L250-259) carries `outcome`, a free-text `kind`, `actor` and `reason`. It then does three things:
  - it ends every block still open (L269-280);
  - it moves the order (`transition`, one `order_events` row);
  - it stores the report, built once by `buildReport` (L202-248), as JSON in `reports`. The report is not rebuilt later; `getReport` (`src/store/execution.ts:405`) fills defaults for older rows.
- **Four callers, and no other way to close an order:**

  | Path | Where | Outcome | `kind` | Actor |
  |---|---|---|---|---|
  | The review accepts the work | `src/engine/engine.ts:3438-3451` | succeeded | `accepted` | the reviewer (the service) |
  | A person approves | `src/service/decisions.ts:248-261` | succeeded | `approval` | `person:…` |
  | A person cancels | `src/service/decisions.ts:344-348` | cancelled | `cancelled` | `person:…` |
  | A person fails it | `src/service/decisions.ts:365-369` | failed | `failed` | `person:…` |

  - `order.revoke` does not close: it blocks the order (`decisions.ts:372-391`).
  - Automatic stops block too, and do not close.
  - No closure happens at a start or a recovery.
- **The blocks are ended before `closeOrder` sees them.**
  - A person's decision ends the order's blocks first, except the work-loop kinds (`handleDecision`, `src/service/decisions.ts:454-469`).
  - The review's acceptance ends the recovered ones (`recovered()`, `src/engine/engine.ts:3232-3239`).
  - `closeOrder` ends the rest.
  - An ended block keeps its kind, `ended_at`, `ended_by` and `command` (`src/store/blocks.ts:100-108`). The closing step passes one `now` to every end it makes and to `closeOrder`: `handleDecision` and the decision it runs; `recovered()` and `closeOrder` in the review (`src/engine/engine.ts:3232-3451`). So the blocks that held the order are the ones still open when `closeOrder` begins, and those ended at that same `now`.
  - Blocks of different kinds can be open together (`src/engine/blocks.ts:62-84`; `listOpenBlocks`, `src/store/blocks.ts:121-123`).
- **Contracts.** No contract test pins `DeliveryReport`; a literal is in `test/unit/format.test.ts:116-128`. `SCHEMA_VERSION` is 1 (additive changes allowed).

## 3. Design

- **The code.** A closed list, `ClosureCode`:
  - `accepted`: the service's review accepted the work;
  - `approved`: a person approved it;
  - `cancelled`: a person cancelled it;
  - `failed`: a person failed it.

  Each of today's four paths has exactly one code. A new way to close needs a new code. That is an additive change to the list, and the function refuses any pair it does not know.
- **What held it.** `heldBy`: the kinds of the blocks that were open when the closing decision began. The list holds each kind once, in the order of `BLOCK_KINDS`, and is empty where nothing held the order (an ordinary approval at a gate).
- **One function.** `closureOf({ actor, outcome, heldBy })` is a pure function in `src/engine/report.ts`. It maps:
  - the service with `succeeded` to `accepted`;
  - a person with `succeeded` to `approved`;
  - a person with `cancelled` to `cancelled`;
  - a person with `failed` to `failed`;
  - anything else throws.

  `closeOrder` calls it and `buildReport` stores its answer. No caller computes a code itself.
- **Where `heldBy` comes from: `closeOrder` works it out itself**, from what it already has.
  - The kinds of the order's blocks that are still open when it begins, and of those ended at its own `now`: the ones the closing step ended a moment before.
  - No caller changes.
  - This rests on one rule: a closing step passes the same `now` to the ends it makes and to `closeOrder`, as all four paths do today. Equality with that `now` is the rule's only guard. A block ended earlier at an identical timestamp, which only a fixed clock in a test could give, would be counted. In production no other end shares the closing step's `now`: the review takes one `now` (`src/engine/engine.ts:3147`) and ends only the recovered blocks before closing, and `handleDecision` takes one (`src/service/decisions.ts:442`) and ends only its own. The tests in section 7 pin it.
  - The other way, each caller listing the blocks before it ends any and passing them in, would change four call sites and the signature of the decisions table (`src/service/decisions.ts:474`), for the same answer.
- **In the report.**
  - `DeliveryReport.closure: { code: ClosureCode; heldBy: BlockKind[] } | null`.
  - It is `null` in a report stored before it, which `getReport` fills.
  - The readable report shows one line beside the outcome, for example "Closed: approved by a person, held by rounds".
  - `--json` prints the field as stored.
- **What stays as it is.**
  - The three outcomes, the free `reason`, the `kind` of the order event, and who may close an order.
  - No migration: the code lives in the stored report's JSON. B1, when built, adds what it needs to query by.
  - The code says how an order closed, not what it went through. The pilot's order, approved by a person after a return and a retry, reads `approved` with what held it then. Its history is B1's.

## 4. Decisions for the owner, each with a recommended default

1. **The schema version stays 1.** Recommended: yes. The field is additive and nullable, and old reports read `null`.
2. **`heldBy` is a list, not one kind chosen by a precedence.** Recommended: a list. Two kinds can hold an order at once, and choosing one would hide the other.
3. **The sentence of `docs/` in section 6.** Recommended: agree as written.

## 5. What changes

- `src/core/contracts.ts`: `ClosureCode`, `DeliveryReport.closure`.
- `src/engine/report.ts`: `closureOf`; `closeOrder` works out `heldBy` and passes the answer to `buildReport`.
- `kb/wiki/contracts/order-and-report.md`: the new field.
- `src/store/execution.ts`: `getReport` fills `closure: null` for an older report.
- `src/cli/format.ts`: the line in the readable report.

## 6. Sentence of `docs/` (for the owner's agreement)

- `docs/vigivela-implementation-spec.md:92`, after "`outcome` (succeeded, failed, cancelled), `reason`,", add: "`closure` (how the order closed, from a fixed list: `accepted` by the service's review, or `approved`, `cancelled` or `failed` by a person; and `heldBy`, the kinds of block that held the order when that decision was taken; `null` in a report stored before it),".

## 7. Tests: red first, the cheapest level that shows each

- **Unit, `closureOf`:**
  - each of the four pairs;
  - a pair it does not know throws;
  - `heldBy` is kept once per kind, in the list's order.
- **Unit, `test/unit/format.test.ts`:**
  - the line in the readable report;
  - a report with `closure: null` renders as before.
- **Unit, `closeOrder` on a real database** (no test calls it today; a new test in the unit file closest to the report, or a new unit file):
  - a block still open, and one ended at the same `now` by the step before, both reach `heldBy`;
  - a block ended earlier, at a distinct time, does not;
  - the stored report carries the code.
- **One drill, extended: `drill-ladder`, at two decisions it already makes.** Add no new drill file and no new scenario.
  - The `fail` at line 421 closes while an `unavailable` block is open; line 424 already reads the stored report's blocks. Add that `closure` is `failed` with `heldBy` `['unavailable']`.
  - The `cancel` at line 799 closes while an `out_of_scope` block (a work-loop kind, rung 1, which `closeOrder` itself ends) and a `needs_decision` block (which `handleDecision` ends first) are open, as lines 791-797 assert. Add that `closure` is `cancelled` with `heldBy` `['out_of_scope', 'needs_decision']`. This one assertion pins both ways a block ends at the closing step.
- **The shape.** No contract test exists for `DeliveryReport`. The field is pinned by the unit tests above and the literal in `test/unit/format.test.ts`, which departs from the contract test AGENTS.md asks of each shape, as for the other report fields.
- **Upgrade:** a report stored before the field reads `closure: null`.

## 8. Not in this item

- A reason code for blocks; they have their kinds already.
- Grouping or counting closures. That is B1's.
- Any change to closing itself.
