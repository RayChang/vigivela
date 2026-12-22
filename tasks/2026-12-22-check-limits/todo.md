# Say what a check does not show (plan item A2)

Plan: `tasks/2026-12-18-mechanism-improvements/plan.md`, item A2. Design: `spec.md` in this folder.

## Checklist

- [x] Draft the design against develop (2026-12-22).
- [x] Fresh reader, twice: PASS both times; the should-fixes were applied.
- [x] Chain-of-verification of its claims against the code (2026-12-22), on the owner's "那用 /cove 再驗證一次計劃". Each claim went to a reader that saw only the question, not the draft.
- [x] The owner's word, 2026-12-22: "好，照建議同意，開始動工這兩項". Every decision in section 4 as recommended, and the sentences of `docs/` in section 6 as written. The sentences are in `docs/vigivela-implementation-spec.md`.
- [ ] Build, red first, as section 7 says.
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

Not built yet.
