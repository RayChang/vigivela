# Claude Code plays the judging roles

Step 2 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"; the task record of the version is `tasks/2026-12-16-first-version/todo.md` on branch `docs/first-version-plan`). Started 2026-12-16 on branch `feature/claude-code-roles` from `develop` at `9609172`. The design, with the decisions it rests on and the acceptance criteria, is `design.md`.

## Checklist

- [x] The design (`design.md`)
- [x] A reader who did not write it checks it against the design of autonomous delivery and the specification (D2 of the first version): two rounds, 2026-12-16, drift found both times
- [x] The design corrected for every finding of both rounds
- [ ] Dispatch table (`dispatch.md`), approved by the user
- [ ] Slice 1: the service lets a role start a process
- [ ] Slice 2: Claude Code as resolver, arbiter and evaluator at negotiation
- [ ] Slice 3: Claude Code as evaluator at judgment, in two steps
- [ ] Slice 4: the specification, the knowledge base, the whole suite on Linux
- [ ] The whole suite on a Mac
- [ ] Results

## Open items

1. **The resolver's share of tokens with Claude Code** (design section 2, "Tokens"). *For the user.* Claude Code cannot be stopped at a number of tokens, so `limits.resolutionShare` holds only as a check before each call. Recommended: accept it for Claude Code and say so in the specification; on a subscription the excess is plan quota, not money.
2. **The dispatch table** (`dispatch.md`). *For the user.*
3. **Other stores of committed files** (`.jj`, `.hg`, `.svn`) are not left out of a work copy or of the evaluator's view; only `.git` is. Deferred: no project of the user's uses them; a hidden file committed there would reach a role. Recommended: one shared list of such directories, after the first version.
