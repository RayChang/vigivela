# A closure code computed in one place (plan item A3)

Plan: `tasks/2026-12-18-mechanism-improvements/plan.md`, item A3. Design: `spec.md` in this folder.

## Checklist

- [x] Draft the design against develop (2026-12-22).
- [x] Fresh reader, twice: PASS both times; the should-fixes were applied.
- [x] Chain-of-verification of its claims against the code (2026-12-22), on the owner's "那用 /cove 再驗證一次計劃". Each claim went to a reader that saw only the question, not the draft.
- [x] The owner's word, 2026-12-22: "好，照建議同意，開始動工這兩項". Every decision in section 4 as recommended, and the sentence of `docs/` in section 6 as written. The sentences are in `docs/vigivela-implementation-spec.md`.
- [x] Build, red first, as section 7 says: `dispatch-implementer` (Sonnet) from the brief in the job's scratch folder, read first by a fresh reader (FAIL: the label `closed:` was taken by `closedAt`; fixed to `closure:`, with three smaller points). `dispatch-verifier`: PASS.
- [ ] `bun run build`, `bun run typecheck`, `bun run test`; whole suites on Linux and the Mac before a push.

## Acceptance

- Every closed order's stored report carries `closure: { code, heldBy }`, from `closureOf` alone.
- In `drill-ladder`, the `fail` at line 421 reads `failed` held by `unavailable`, and the `cancel` at line 799 reads `cancelled` held by `out_of_scope` and `needs_decision`.
- A report stored before the field reads `closure: null` and renders as before.

## Working notes

- What the chain-of-verification found:
  - Confirmed: four paths close an order, all through `closeOrder`; `order.revoke` blocks and does not close; each closing step passes one `now` to the block ends it makes and to `closeOrder`; an ended block keeps its kind and end time; same-kind blocks merge.
  - Corrected: only the `fail` at line 421 of `drill-ladder` is asserted to close with an `unavailable` block open; the other `fail` decisions were an inference. Section 7 now names line 421 and the `cancel` at line 799, which has two kinds open, ended by both ways.

## Results

- Started from `23f475e` (branch `docs/check-limits-closure-code`, on develop `e450c7a`).
- Red runs before the code: `closureOf` stub giving wrong values (4 fail in `test/unit/closure.test.ts`), the format and `getReport` tests (2 fail), and `drill-ladder` after a build (2 fail on the new `closure` assertions).
- Builder's and verifier's runs, each 0 fail: `bun run build`; `bun run typecheck`; `bun test test/unit` 704 pass, 5 skip; `bun test test/contract` 11 pass; `drill-ladder` 26 pass.
- The verifier's mutation: `heldBy` from open blocks only turns `test/unit/closure.test.ts` red (1 fail); restored, diff identical.
- Pending: the whole suites on Linux and the Mac, run once with A2.
