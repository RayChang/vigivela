# Open items 7 and 8: what a work copy leaves in, and what a role call leaves behind

Branch `bugfix/work-copy-leftovers`, from `origin/develop` at `58369ba`. Handed over by the Claude Code session on the home server (pane wM:pD) at the owner's request: open items 7 and 8 of `tasks/open-items.md`. Commit in the branch; no push, no merge (that needs the owner's own word). No whole suite now.

Left alone, because other work is changing them: `src/service/log-file.ts`, `src/cli/main.ts`, `src/core/test-times.ts`, `test/integration/service.test.ts`, `src/service/login.ts`, `src/cli/login.ts`, `src/core/protocol.ts`; and the limit trial in pane wP:p4.

## The two faults (read at `58369ba`)

- **7.** `NOT_COPIED` (`src/engine/workcopy.ts:20`) holds `.git` only. `createWorkCopy` copies `.jj`, `.hg` and `.svn` into every work copy (the worker's, and the copy a judging role's commands and processes run in), and `readProjectFile` / `listProjectDir` (`src/engine/projectview.ts`, the model API's view) read and list them. These are stores of committed files: `.svn/pristine` holds the text of every file as committed, `.hg/store` and `.jj/repo/store` hold its history. A hidden path of a holdout check is kept out of a role's view, but its committed text in such a store is not. First recorded in `tasks/2026-12-16-claude-code-roles/todo.md`, open item 1.
- **8.** A role call's `dispose` gives back the copy it ran in only when `settle` answers true: `if (!(await roles.settle())) return; holder.drop();` (`judgeToolsOn`), and the same pattern in `projectSpawn`, `emptySpawn` and `runTryout`. `settleChild` answers false when the process group could not be stopped, and then keeping the copy is right: something may still run in it. But it throws when the group is gone and the record of its end cannot be written (`home.ended`, a transaction on the store): the throw leaves `dispose` before the copy is dropped, and the copy stays until the next start removes leftover work copies (`engine.ts`, "removed the leftover work copy"). First recorded in `tasks/2026-12-16-claude-code-roles/todo.md`, open item 6.

## Decisions

- **D1. One list of version control stores: `.git`, `.hg`, `.jj`, `.svn`, at the project's root, as `.git` is today.** All the places that read `NOT_COPIED` (the copy, the diff, the model API's view) take it unchanged, so one change of the set closes the item for every role and the worker. Kept at the root only, like `.git`: a directory of that name below the root is the project's own (the existing test of `src/.git` says so). `.svn` of Subversion before 1.7 sits in every directory; that format is out of support since 2014 and a project that old is not met. Check that would prove this wrong: a project whose deliverable lives under a root directory of one of these names; none known.
- **D2. The diff reports such a directory the worker made as irregular, as it does `.git`.** The same rule, so nothing written into a store reaches the project.
- **D3. `homeSpawn` gains `end(drop)`; every `dispose` uses it.** `end` stops what the call started and records its end (`settleChild`), and gives back what it ran in once nothing of the call runs there: the group is gone when the call's entry has left `this.children`, which `settleChild` does after `stopGroup` succeeded and before `home.ended`. So the place goes also when the record fails, and that error is passed on after the drop, as today (the step fails, is tried again after `second_try_ms`, a person decides at the second error). A group that could not be stopped keeps its place, as today. Decided on the real state (`this.children`) rather than on where a throw came from, so a throw before `stopGroup` succeeded never removes a place something runs in. `settle` then has no caller and goes.
- **D4. The try-out is moved to `end` as well, and nothing else of it changes.** Its `finally` also skips `this.tryouts.delete` and `finished()` when the record of its end throws; that is older than this task and out of its scope (follow-up F1).
- **D5. Red first at the cheapest level.** Item 7: unit tests in `test/unit/workcopy.test.ts` and `test/unit/projectview.test.ts`, beside the `.git` ones. Item 8 has no unit seam (the engine is driven only through the built program), so a drill in `test/integration/drill-role-process.test.ts`, beside the judge-call drill that leaves no copy behind, with a new test fault `role_process_end_error` raised where a role call's process end is recorded (`roleHome.ended`). Test faults are honored only with the scripted test executor (`loadFaults`, `src/service/server.ts`).

- **D6. The evaluator's instructions say what its commands no longer see.** The two sentences of `src/executor/brief.ts` that said "without its .git … must not rely on git" now name the four stores and "version control"; otherwise an evaluator in a Mercurial project would write a procedure on `hg log` that can only end in `cannot_judge`. The assertion in `test/integration/drill-model-roles.test.ts` follows. The comments that named `.git` alone (`engine.ts`, `roles.ts`) now name `NOT_COPIED` or version control metadata.

## Checklist

- [x] Red: the unit tests of item 7 fail at `58369ba` for `.hg`, `.jj`, `.svn`.
- [x] Red: the drill of item 8 fails at `58369ba` plus the fault point only (a copy is left in `work/`).
- [x] Fix item 7 (`NOT_COPIED`, its comment).
- [x] Fix item 8 (`end` in `homeSpawn`, the four disposes, the fault point and its comment).
- [x] Green: the same tests pass.
- [x] `bun run typecheck`, `bun test test/unit`, `bun run build`, the drills that touch these files.
- [x] A fresh verifier (`dispatch-verifier`).
- [x] `tasks/open-items.md` rows 7 and 8; the KB tripwires that name these items.
- [x] Commit in the branch.

## Acceptance

- `bun test test/unit/workcopy.test.ts test/unit/projectview.test.ts` → 0 fail, with `.hg`, `.jj` and `.svn` at the root neither copied, read, nor listed, and reported irregular when made in a copy.
- `bun test --timeout 60000 test/integration/drill-role-process.test.ts` → 0 fail, with the new drill: the fault is raised once at the judge call's process end, the order goes on to the judgment, and `work/` is empty.
- `bun run typecheck` → exit 0; `bun test test/unit` → 0 fail; `bun run build` → exit 0.

## Follow-ups

- **F1.** `runTryout` (`src/engine/engine.ts`): when the record of the try-out's process end throws in its `finally`, `this.tryouts.delete(tryoutId)` and `finished()` are skipped, so `stop()` would wait on a promise that never settles. Older than this task; needs the store to fail. Recommended: run them in a `finally` of their own.

- **F2.** Found by the verifier, read and confirmed: when `home.record` throws in `startIn` (`src/engine/engine.ts`, the store fails as a process is recorded), the process is stopped by an unawaited `stopGroup(record, 0)` and never enters `children`, so a later `end` drops the place while that stop may still be under way (up to about two seconds). Not a regression: the code before this task also dropped it (no child, `settle` true). Needs the store to fail at a start. Recommended: keep the stop in a set that `end` waits for.

## Usage limit

The session is also meant to run the Mac's Claude subscription (Pro) into its five-hour limit. If Claude Code stops with a usage limit, its exact words, the reset time and the window it names go here, with where the work stands.

Not reached while this task ran (2026-12-21): no usage limit, warning or reset time was shown by Claude Code from the start of the task to its end.

## Results

Starting commit: `58369ba` (`origin/develop`). Worktree `.worktrees/bugfix-work-copy-leftovers`, branch `bugfix/work-copy-leftovers`. Not pushed, not merged.

### Commits

- `4f528c4` 🔒 item 7: `NOT_COPIED` = `.git`, `.hg`, `.jj`, `.svn`; the evaluator's instructions (D6); unit tests extended.
- `2779745` 🐛 item 8: `end(drop)` in `homeSpawn`, used by `projectSpawn`, `emptySpawn`, `judgeToolsOn`, `runTryout`; test fault `role_process_end_error`; a drill in `drill-role-process`.
- The commit after them: this file, `dispatch.md`, `tasks/open-items.md` (rows 7, 8, new row 33), `kb/wiki/lessons/claude-code-roles.md`, `kb/wiki/log/ray-chang.md`.

### Red before, green after

- `bun test test/unit/workcopy.test.ts test/unit/projectview.test.ts` at `58369ba` plus the extended tests → 16 pass, 3 fail: the manifest held `.hg/store/data/a.txt.i`, `.jj/repo/store/extra/a`, `.svn/pristine/3f/3f78.svn-base`; the view did not refuse their reads; the diff read what the worker wrote in `.hg/config` as a change. After the change → 19 pass, 0 fail.
- `bun test --timeout 60000 test/integration/drill-role-process.test.ts -t "end cannot be recorded"` with the fault point and without the fix → 0 pass, 1 fail at "a copy of the project was left behind" (every earlier assertion held: the fault was raised, the step was tried again, the first call's process was recorded and its end was not). After the fix → 1 pass, 0 fail.

### Checks (on the Mac, sandbox runtime wall; the bubblewrap variants are skipped here)

- `bun run typecheck` → exit 0.
- `bun test test/unit` → 603 pass, 10 skip, 0 fail (613 tests, 50 files, 24.4 s).
- `bun run build` → exit 0.
- `bun test --timeout 60000` on `drill-role-process`, `drill-model-roles`, `drill-claude-code-roles`, `drill-arbiter`, `drill-tryout`, `drill-holdout`, `drill-import-scope` → 125 pass, 16 skip, 0 fail (141 tests, 245.5 s). The 16 skips are the bubblewrap variants and the skips these files had before, plus the new drill's bubblewrap variant.
- KB lint (`bun .agents/skills/kb-wiki/scripts/lint.ts`) → no finding on the page changed here. It wrote a new report and pruned `lint-report-2026-12-15.md`; both side effects were undone, as they are not this task's.
- `dispatch-verifier`, fresh context → `VERDICT: PASS`: it re-ran typecheck, the unit suite, the build and `drill-role-process` with `drill-model-roles` (19 pass, 13 skip, 0 fail), found the seven files of other work untouched since `58369ba`, and no path where `end` removes a place while a process of the call may still run in it; its one residual note is F2.

### Not done

- No whole suite (as asked). Not run on Linux, so the bubblewrap variants of the new drill and of the drills above did not run.
- F1 and F2 are left as follow-ups (F1 is row 33 of `tasks/open-items.md`).
