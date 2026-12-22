# Bring the Codex executor onto develop, with the README and open item 34

Branch `feature/merge-codex-executor`, from `develop` at `96b8ea9` (the record of release 0.1.0). The owner's words, 2026-12-22: "README 要怎麼改：照你的建議改", "Codex 的分支要不要開始合併：可以", "待辦總表第 34 項：照你的建議". Codex stays unavailable by default; no live run, login, model turn or quota is part of this task.

## Checklist

- [x] README for the repository's front page (`eae1989`, and `060f151` after the fresh reader's finding).
- [x] Open item 34 written into the specification's `WorkOrder` row (`766954d`).
- [x] The twelve commits of `feature/codex-executor-login` (`e8ea7fb..1d186c9`) cherry-picked on top, without conflict.
- [x] A fresh read-only verifier over the move (first branch, `26a5be1`).
- [x] Whole suites of the first branch on both machines → failures in `service stop` (below).
- [x] Cause found by bisection and an experiment; fixed; the failing files green on both machines.
- [ ] Whole suites of this branch on both machines.
- [ ] The owner's word on the push to `develop`, and on moving `main` to the documentation commits only.

## Working notes

**Order of the commits.** The documentation commits come first, the Codex commits after them, so that `main` can be fast-forwarded to the README and the specification alone, leaving the Codex executor on `develop` until a later release.

**The README.** Three sections were added: how an order goes from request to report and where its owner decides, when to use Vigivela, and the project's status (0.x; the list of what is not in this version moved there). Each statement was checked against the specification: the order table, the work copy (Claude Code reads and edits a copy and runs no commands), checks used only after acceptance, the judging roles (a criterion that needs a judgment goes to a person unless the policy lets the evaluator judge, the evaluator being a separate call), the closure report and the policy's floor.

**Open item 34.** `workOrderFrom` (`src/engine/engine.ts`) fills `openQuestions` with `listQuestions(db, orderId, row.revision)`, and `listQuestions` (`src/store/engine.ts`) selects one revision. A first draft of the sentence said the questions "up to the revision in force"; the query showed only the revision in force, and the sentence says so.

**The first branch, `feature/codex-merge-readme` (`26a5be1`).** All twelve Codex commits applied without conflict; six files had changed on both sides. Build, typecheck and the unit tests passed (683 pass, 0 fail). A fresh verifier passed it: the twelve patches are identical to the originals (`git patch-id --stable`), no added line of either side is missing in the six shared files, and the native Codex launch stays behind `CODEX_NATIVE_RELEASED = false` (`src/executor/codex-launch.ts`). It found one statement of the README stronger than the project's rule ("change only by adding to them"); `060f151` says what `AGENTS.md` says.

**The failures.** Whole suites at `26a5be1`: Mac (Bun 1.4.5) 1412 pass, 51 skip, 5 fail; Linux (Bun 1.3.14) 1442 pass, 25 skip, 1 fail. All six were `vigivela service stop` exiting 5. By hand on the Mac, in a throwaway state directory: the service stopped, but the command said `service_unavailable`, "The service closed the connection without an answer."

**Bisection on the Mac** (each commit built, `init` then `service stop` three times): `766954d` (develop with the documentation) 3 ok; the first Codex commit (shared agent tool lifecycle) 3 ok; the second (Codex transport and login lifecycle, `10e6bd6` on the Codex branch) 0 ok, 3 failed; the sixth and the twelfth also 0 ok. That commit added to the stop (`close()` in `src/service/server.ts`), before the listener stops and before the answers under way are awaited, `codexExchanger.stop()`, `codexLogout.stop()` and `await codexAccount.stop()`.

**Experiment.** The same build with only `await codexAccount.stop()` replaced by starting it there and awaiting it after the answers under way are written → 5 of 5 stops answered. Reverted afterwards.

**The fix.** The change of the experiment, with a comment saying why nothing is awaited there. Red: the five files that held the six failures, on the Mac at `26a5be1`, failed (`service.test.ts` alone: 4 pass, 2 fail, twice). Green with the fix: on the Mac, `drill-control-token`, `drill-journal`, `drill-sandbox-runtime`, `drill-stop` and `service.test.ts` → 26 pass, 2 skip, 0 fail. On Linux, the same five files → 28 pass, 0 fail. The Codex branch itself carries the same fault; Codex is told.

## Results
