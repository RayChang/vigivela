# The drill with two revisions: answers by revision

Branch `test/two-revision-answers`, from `origin/develop` at `58369ba`. Handed over by the Claude Code session on the home server (pane wM:pD) at the owner's request, as the second of three tasks: `tasks/2026-12-15-roles-second-live-findings/todo.md`, point 6. A wrong revision in `listWorkAnswers` (`src/store/engine.ts`) or in one of its two callers would pass every test; add the cheapest test that would catch it, extending a drill before adding one; fix red first if it finds a fault. Commit in the branch; no push, no merge. No whole suite.

Off limits (other work changes them): as in the hand-over, including `src/executor/` except `brief.ts`. None was needed; no source file changed.

## What is read where (at `58369ba`)

- `listWorkAnswers(db, orderId, revision)`: the answered questions of the revision that were asked during the work (`return_step = 'execute'`).
- Its callers in `src/engine/engine.ts`: the order's own judgment, `listWorkAnswers(this.db, row.orderId, row.revision)`; the replay of a stored case, `listWorkAnswers(this.db, c.orderId, c.revision)`.
- The one test of the replay's answers (`drill-canaries`, "a replay of a case whose order had an answered question ...") and the one of the judgment's (`drill-judge`) each had one revision, so a revision fixed at 1, the order's current revision in the replay, or no revision at all gave the same answers.

## Decisions

- **D1. Extend the replay test of `drill-canaries`, and only it.** One order covers the three ways to be wrong: revision 1 asks a question (answered "Polite."), delivers, is returned by a person (the case is kept, of revision 1), and asks to change the agreement; a person approves revision 2, which asks another question (answered "Formal."), delivers and is judged; the order is cancelled and the canaries run. The order's judgment of revision 2 must carry "Formal." alone, and each replay "Polite." alone. Why there and not in `drill-judge`: the order's caller and `listWorkAnswers` are reached by both, the replay's caller only by `drill-canaries`, so one extension there is the cheapest that reaches all three. Every check the test had is kept (the answers of the order's own first judgment, the replays equal to it, no text of a question in a replay or in the first judgment).
- **D2. The extension is shown to catch a wrong revision by three mutations, each made in the source, built, run, and taken back** (the code is right, so there was nothing to turn red by itself): the order's judgment asking for revision 1; `listWorkAnswers` reading every revision; the replay asking for the order's current revision. Each turned the test red; the source is unchanged.
- **D3. A question of revision 1's work is in the agreement of revision 2, and that is left as it is, as a question for the owner.** Found by the extension: `workOrderFrom` (`src/engine/engine.ts`) fills `openQuestions` from `listQuestions(this.db, row.orderId, row.revision)`, the revision in force, also when it drafts the next one (`row.revision + 1`, a proposed change). So the agreement of revision 2 lists the questions of revision 1, those of its work included, with their answers, and the evaluator judging revision 2 is given that text inside the work order. The specification does not say what a new revision's `openQuestions` hold. `tasks/2026-12-15-roles-second-live-findings/todo.md` D9 left the questions of intake in the agreement because that text is part of the agreement a person approved; the person approving revision 2 is shown these questions too, and the worker of revision 2 learns the answers of revision 1 only this way (`answeredQuestions` reads the revision in force). Recommended default: keep it, and say it in the specification's `WorkOrder` row ("the questions answered before the revision was approved, those of earlier revisions included"). The other choice, the new revision's own questions only, would drop what revision 1 learned. The drill asserts the rule as it stands: no text of a question of the judged revision's work anywhere in its request, and an earlier revision's question nowhere outside the work order.

## Checklist

- [x] Extend the test (D1).
- [x] Mutations M1, M2, M3 red; source restored (D2).
- [x] `bun run typecheck`, `bun test test/unit`, `bun run build`, `drill-canaries` and `drill-judge`.
- [x] `tasks/open-items.md`: the two-revision bullet of section 5; D3 as a new row.
- [x] A fresh verifier.
- [x] Commit in the branch.

## Acceptance

- `bun test --timeout 60000 test/integration/drill-canaries.test.ts` → 0 fail, with "a replay of a case whose order had an answered question carries the answers of the case's revision, and the order's judgment of a later revision those of its own".
- With any of M1, M2, M3 applied and built, that test fails.
- `bun run typecheck` → exit 0; `bun test test/unit` → 0 fail.

## Results

Starting commit: `58369ba` (`origin/develop`). Worktree `.worktrees/test-two-revision-answers`, branch `test/two-revision-answers`. Not pushed, not merged.

### Runs

- The extended test on the code as it is → 1 pass. Its first run failed on its own assertion that no text of a question is in the request of revision 2: the text of revision 1's question was in `workOrder.openQuestions[0].text` (D3, found by a temporary probe, removed); the assertion now states the rule of D9 for two revisions.
- M1 (`listWorkAnswers(this.db, row.orderId, 1)` for the order's judgment) → 0 pass, 1 fail: the judgment of revision 2 carried `Polite.`.
- M2 (`listWorkAnswers` reading the questions of every revision) → 0 pass, 1 fail: the judgment of revision 2 carried `Polite.` beside `Formal.`.
- M3 (the replay asking for the order's current revision) → 0 pass, 1 fail: the replays carried `Formal.`.
- After each, `git checkout -- src`; `git status` shows only the test file changed, and the program was built again.

### Checks (on the Mac)

- `bun run typecheck` → exit 0.
- `bun test test/unit` → 603 pass, 0 fail.
- `bun test --timeout 60000 test/integration/drill-canaries.test.ts test/integration/drill-judge.test.ts` → 50 pass, 0 fail (103.7 s).
- `dispatch-verifier`, fresh context → `VERDICT: PASS`: typecheck and build exit 0; `drill-canaries` 29 pass, 0 fail; the extended test passed on the code as it is, failed under each of M1, M2 and M3 applied by the verifier itself, and passed again after `git checkout -- src` and a build; nothing under `src/` differs from `58369ba`; every earlier check kept; D3 holds on both points (`openQuestions` from the revision in force at `workOrderFrom`; the specification names the field only).
- Commits: `9a3cb8e` (the test), then this file and `tasks/open-items.md`.

### Not done

- No whole suite (as asked); nothing run on Linux.
- A revision fixed at 1 in the replay's caller would not be caught: the case is of revision 1. Catching it too needs a case of revision 2 and an order that goes on to revision 3; not worth a drill.
- D3 decided by the owner on 2026-12-22 ("照你的建議"): kept as it is, and the specification's `WorkOrder` row now says what a new revision's `openQuestions` hold.

### Usage limit

Not reached during this task: Claude Code showed no usage limit, warning or reset time.
