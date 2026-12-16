# Claude Code plays the judging roles

Step 2 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"; the task record of the version is `tasks/2026-12-16-first-version/todo.md` on branch `docs/first-version-plan`). Started 2026-12-16 on branch `feature/claude-code-roles` from `develop` at `9609172`. The design, with the decisions it rests on and the acceptance criteria, is `design.md`.

## Decisions

- **D1 (the user, 2026-12-16).** "好，四件都照建議進行", to four recommendations put together: the dispatch table (`dispatch.md`) is approved.
- **D2 (the same message).** The resolver's share of tokens (`limits.resolutionShare`) is held for Claude Code as a check before each call only; a call may overrun what was left, and its usage is counted when it ends. The specification says so in slice 4. The recommendation was given with a condition: where the owner has turned on paid usage credits of the subscription, the overrun is money (Open item 5 of `tasks/2026-12-16-first-version/todo.md`); whether the user's account has them on was asked and not answered.

## Checklist

- [x] The design (`design.md`)
- [x] A reader who did not write it checks it against the design of autonomous delivery and the specification (D2 of the first version): two rounds, 2026-12-16, drift found both times
- [x] The design corrected for every finding of both rounds
- [x] Dispatch table (`dispatch.md`), approved by the user (D1)
- [x] Task 1 of `dispatch.md`: the two faults of the model API route, red first (implementer, then verifier `VERDICT: PASS`, 2026-12-16)
- [x] Task 2 of `dispatch.md`: role `spawn` for the order's role calls (implementer, then verifier `VERDICT: PASS`, 9689214, 2026-12-16). A canary run's judge tools refuse `spawn` until task 4 records it on the run (moved there from task 2, so that no half of it ships).
- [x] Task 2b: the verifier's two gaps (tools still usable after their call ended, red first; drills of a call stopped or failing while its process runs), verifier `VERDICT: PASS`, 2026-12-16
- [x] Slice 1: the service lets a role start a process (tasks 1, 2, 2b)
- [x] Slice 2 (task 3): Claude Code as resolver, arbiter and evaluator at negotiation; verifier `VERDICT: PASS` with the whole suite (928 pass, 24 skip, 0 fail; conformance same as MemorySaver), 2026-12-16
- [x] Slice 3 (task 4): Claude Code as evaluator at judgment, in two steps; a canary run's process recorded on the run (migration 17); a judge call's end stops a command in flight (open item 4). Verifier `VERDICT: PASS` with the whole suite (944 pass, 24 skip, 0 fail; conformance same as MemorySaver), d815324, 2026-12-16
- [ ] Slice 4: the specification, the knowledge base, the whole suite on Linux
- [ ] The whole suite on a Mac
- [ ] Results

## Open items

1. **Other stores of committed files** (`.jj`, `.hg`, `.svn`) are not left out of a work copy or of the evaluator's view; only `.git` is. Deferred: no project of the user's uses them; a hidden file committed there would reach a role. Recommended: one shared list of such directories, after the first version.
2. **A test that fails under load.** "retries by the service stop when the next wait would pass the time allowance" (`test/integration/drill-ladder.test.ts`, a `waitFor` timeout in `test/helpers/harness.ts:275`) failed once in the verifier's whole-suite run of task 1 (901 pass, 24 skip, 1 fail; about 24 minutes, alongside other runs) and passed when its file was run alone (26 pass). Not caused by task 1 (retry timing). Deferred to the whole-suite run of slice 4: if it fails again there, it goes to `tasks/2026-12-14-flaky-lock-and-bridge-tests/`. It passed in the two whole-suite runs since (task 3: 928 pass; task 4: 944 pass).
3. **A stop right after a start, under the sandbox runtime on Linux.** Found by the implementer of task 2 and confirmed from the code by its verifier (not reproduced): the runtime starts bwrap with `--new-session --die-with-parent` (`node_modules/@anthropic-ai/sandbox-runtime`, `linux-sandbox-utils.js`), and the wall's `additions` (`src/engine/sandbox-runtime.ts`) keep them. `stopGroup` (`src/executor/process.ts`) signals the recorded group, which holds only the outer bwrap, so a stop within about a second of the start can leave the sandboxed process running with parent 1. It applies to an attempt cancelled at once as well (`src/engine/engine.ts`, the abort listener of `startIn`). The default bwrap wall (`src/engine/wall.ts`, no `--new-session`) is not affected; the Mac's runtime was not read. The scripted executor's `spawnDetached` waits 1.5 s, which keeps the drills clear of it. Deferred: the runtime is not the default wall on Linux, and the first version runs on the Mac's runtime and Linux's bwrap. Recommended: a drill that stops a call at once under `srt`, red first, then the fix, after the first version; meanwhile the Mac's runtime gets the same drill in slice 4's Mac run.
4. **A command still running when its judge call ends.** Found by the verifier of task 2b (from the code): `dispose` of a judge call removes the copy but does not stop an evaluator's command (`run`) that is still in flight; the command goes on in a deleted directory until its own time limit, unless the order is cancelled or the service stops. Only an adapter that answers without waiting for its own `run` meets it. Taken into task 4, which changes the judge's commands: `dispose` stops a command in flight before it removes the copy, with a drill. **Fixed** in d815324 (task 4); the drill runs on both walls.
5. **The billing drills of Claude Code's roles rest on a count of probes** (`test/integration/drill-claude-code-roles.test.ts`, criterion 9): each flips the billing source after a fixed number of `auth status` probes, with a step delayed 4 s. Under heavy load a late flip fails the drill (never a false pass), and a change in the number of work calls before a role needs the counts updated. Kept: they failed on no run so far. If one fails under load, the stand-in should flip by the role it is asked for rather than by count.
6. **A judge call whose role record cannot be settled keeps its copy.** Found by the verifier of task 4 (from the code, present before it): `dispose` returns before it removes the copy when `roles.settle()` fails, so the copy stays until a later cleanup. Not changed: it needs the store to fail, and nothing is exposed (the copy is the service's own, read-only to the roles). Recommended: remove the copy in a `finally`, after the first version.

