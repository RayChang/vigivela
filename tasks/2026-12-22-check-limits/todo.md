# Say what a check does not show (plan item A2)

Plan: `tasks/2026-12-18-mechanism-improvements/plan.md`, item A2. Design: `spec.md` in this folder.

## Checklist

- [x] Draft the design against develop (2026-12-22).
- [x] Fresh reader, twice: PASS both times; the should-fixes were applied.
- [x] Chain-of-verification of its claims against the code (2026-12-22), on the owner's "那用 /cove 再驗證一次計劃". Each claim went to a reader that saw only the question, not the draft.
- [x] The owner's word, 2026-12-22: "好，照建議同意，開始動工這兩項". Every decision in section 4 as recommended, and the sentences of `docs/` in section 6 as written. The sentences are in `docs/vigivela-implementation-spec.md`.
- [x] Build, red first, as section 7 says: `dispatch-implementer` (Sonnet) from the brief in the job's scratch folder, read first by a fresh reader (FAIL: `drill-command-check` pins the exact shapes and the status line of a tool criterion; the brief then named those assertions). `dispatch-verifier`: PASS.
- [ ] `bun run build`, `bun run typecheck`, `bun run test`; whole suites on Linux and the Mac before a push.

## Acceptance

- `vigivela checks`, `vigivela status` and `vigivela report` show the owner's `doesNotCover` beside its check or criterion, and the fixed sentence beside a tool criterion.
- A planted word in `doesNotCover` appears in no request to a model (the tripwire of section 7 goes red when one renderer prints it).
- A checks file without the key keeps its digest; stored check sets and reports from before read as before.

## Working notes

- What the chain-of-verification found:
  - Confirmed: the digest is over raw bytes; unknown keys are refused; the `expected` cap is 500, checked before the trim; old check sets read `hidden` as empty; the work order prints a command check's command, hidden or not; `.vigivela/checks.json` is not kept from readers.
  - Partly confirmed: no request to a model serializes a work order or a check whole. The model API and Claude Code adapters were read only at their call sites, and the OpenAI client's body was not traced. The tripwire in section 7 was widened to cover them.
  - New: the comment at `src/project/checks-file.ts:55-56` says the whole `.vigivela` directory is given to no executor; the code keeps only its secrets directory. Its correction is in section 5.

## Results

- Built on `174c448` (after the closure code), branch `docs/check-limits-closure-code`.
- Red runs before the code: the parser (the key was an unknown field; the refusals did not happen), the copy into `CommandCheck` (`undefined`), three format lines missing, and the planted-word test with `describeCheck` printing the text. The drill has no red run of the builder's own; the verifier made one (below).
- Builder's and verifier's runs, each 0 fail: `bun run build`; `bun run typecheck`; `bun test test/unit` 713 pass, 5 skip; `bun test test/contract` 11 pass; `drill-command-check` 15 pass; `drill-standing-check` 5 pass.
- The verifier's mutations, each restored: without the comparison in `draftProblems`, `test/unit/command-verdict.test.ts` goes red; without the `does not cover:` line of the report, `drill-command-check` goes red.
- The planted-word test covers 16 renderers. Ten render the work order with the planted text and are real evidence. Five cannot carry it by their input: `checksSection`, `intakeBrief` and `intakePrompt` take offered checks (name, expected, appliesTo); `arbitrateBrief` takes check names only; `roleSystem` is fixed text. `correctionPrompt` does not render the work order.
- After the verifier: a comment in `src/cli/format.ts` moved back beside `criterionLine` (typecheck 0; `test/unit/format.test.ts` 19 pass).
- Pending: the whole suites on Linux and the Mac.
