# A try-out that cannot be recorded, a start that cannot be recorded, and one misleading sentence

Started 2026-12-23 from `develop` at `bd2801d`, branch `bugfix/tryout-stop-doctor-wording`, beside the release of Codex (`feature/release-codex-cli`), whose files it does not touch except `tasks/open-items.md` (another row). The user's word: "好，開始修三個小毛病".

## The three faults

1. **Row 33 of the open items** (`tasks/2026-12-21-work-copy-leftovers/todo.md`, F1). When the record of a try-out's process end failed, the try-out never finished and a stop of the service waited for it without end. Found while writing the test: when the record of the try-out's *account* failed, which comes first in the same `finally`, the process was not stopped at all and went on running.
2. **F2 of the same task.** A process whose start could not be recorded was stopped without anyone waiting, and never became the call's child, so the call returned and its directory went while the process could still run.
3. **Doctor after a logout on a Mac** (`tasks/2026-12-20-subscription-limit-wait/todo.md`, slice 5). Claude Code answers "logged in" from the owner's keychain while Vigivela has no login file, and the sentence proposed the model API or a run without the wall. Vigivela uses a login of its own in every case, so the remedy is `vigivela login`.

## Decisions

- The steps of the try-out's `finally` are nested, so each is made though the one before it raised. The error is still passed on, as before.
- The process becomes the call's child before its record is written. The end of every call (`settleChild`) then waits for its group, keeps the place of one that could not be stopped, and tells it in the journal. No second list of processes.
- The sentence is changed where it is made (`probeClaudeCode`), so `config`, an order that waits and setup say the same as doctor. It keeps the word "keychain", which setup reads to stop asking for the sign-in again.
- Unit tests over an engine of their own, with triggers in the database that refuse one column. No new test fault in the product and no new drill.

## Checklist

- [x] Red: both cases of the try-out, the start, the sentence
- [x] Fix, green
- [x] `bun run typecheck`, `bun run build`, `bun test test/unit`, the drills that touch these files
- [x] Fresh verifier
- [x] After the Codex release is on `develop`: rebase, then the whole suite on Linux and the Mac with the budget green
- [x] `test/integration/drill-mac-wall.test.ts` (its three assertions of the sentence changed) runs on the Mac only

## Results

- Red at `bd2801d` with the tests only: the stop "waits"; the process of the account case still ran (its start time could be read); "the process outlived its call"; the old sentence did not match. For the start, the test delays the SIGKILL by 200 ms: without that the kernel was quick enough to hide the fault in four of four runs.
- Green: `bun test --timeout 30000 test/unit` → 749 pass, 5 skip, 0 fail.
- `bun test --timeout 60000` of drill-tryout, drill-role-process, drill-executor-process, doctor, drill-codex and setup → 93 pass, 1 skip, 0 fail.
- `bun run typecheck` and `bun run build` → ok.
- A fresh verifier: PASS, no blocking defect. It proved the four new tests red with `src/` reverted; it did not run setup.test.ts.
- Rebased on `36c3759` (the Codex release). First whole suites: Linux 0 fail; the Mac 1 fail, `drill-command-check` "a check runs in the project root", the thin margin known from `tasks/2026-12-22-test-overhaul/todo.md`: PATH pushed the first line out of the 2000 characters kept, in a worktree with a longer name. The check now cuts each line of its output.
- The Mac then had 0 fail and a red time budget: live-roles-dry 99.5 s and live-script 15.1 s, over alone too. The run at `35a7cd7` before this branch had the same two. Cause: the live scripts drop `VIGIVELA_*`, so their services found the machine's Codex and copied it (285 MB) at each start; live-script took 11.3 s with `codex` on the PATH and 4.8 s without. The three scripts now name a Codex that does not exist.
- Final whole suites at `d72222a`: Linux 0 fail, 278.04 s against 350.7 s; the Mac 1467 pass, 0 fail, 144.59 s against 156.3 s; budget green, exit 0 on both.
- The changes after the verifier's PASS (one test's check command, one line in each live script) were checked by those suites, not by a fresh verifier.
- Follow-up, not looked into: a user's service on a Mac with Codex installed makes the same copy at every start. First written here as about 6 s; measured since, it is about 3 s a start (`tasks/2026-12-23-release-0.2.0/todo.md`, Results). The 6 s were the whole of live-script.
- `bugfix/tryout-never-finishes` (`79efeaf`) fixes fault 1 too, made at the same time by the session of release 0.2.0, which keeps it local in favour of this branch.
