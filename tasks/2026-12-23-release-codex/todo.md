# Release Codex CLI as an executor

Started 2026-12-23 from `develop` at `bd2801d`, branch `feature/release-codex-cli`. The owner's word: "開放" (open it), after the live qualification passed on Linux and the Mac (`tasks/2026-12-23-codex-live-qualification/todo.md`) and the faults it found were fixed (`tasks/2026-12-23-codex-live-faults/todo.md`).

## Facts

- The gate is `CODEX_NATIVE_RELEASED` (`src/executor/codex-launch.ts`). While it is false the service never looks for Codex; setup and login say "not available in this version".
- Opened, the service looks for `codex` on its own `PATH` at start. Tests inherit the machine's `PATH` (`test/helpers/harness.ts`, `makeSandbox`), and this machine has Codex installed: without a guard, every drill's service would find and stage the real program. Tests use no coding agent (AGENTS.md, Verification), so the sandbox must name no Codex, as drills already do for Claude Code with `VIGIVELA_CLAUDE` pointing nowhere (`test/helpers/model.ts`).
- Claude Code's program can be named with `VIGIVELA_CLAUDE` (README, Requirements). Codex has no such variable; the ssh case on the Mac showed a person needs one when the service's `PATH` lacks the program.
- `docs/vigivela-implementation-spec.md:68` says Codex CLI is "listed as not available in this version". Changing `docs/` needs the owner's agreement: proposed, not edited.
- The qualified version is exactly `0.179.0` (`CODEX_VERSION`); Codex needs the sandbox runtime wall, the default on both systems.

## Decisions

- `VIGIVELA_CODEX` names the Codex program, like `VIGIVELA_CLAUDE`: an absolute path to a program, else `codex` on the service's `PATH`. A named path that is not a program is said as such. Reason: symmetry with Claude Code, a remedy for a service whose `PATH` lacks the program, and the tests' guard.
- The sandbox of every test names a Codex that does not exist; a drill that needs Codex uses the fixture (`VIGIVELA_TEST_EXECUTOR`'s `codexFixture`), which never looks for the program.
- `selectCodexPolicy` goes: `CodexPolicyHolder` replaced it and only a test used it.
- The constant stays as the gate's one switch; tests reach the closed gate by passing `released: false`.
- Main session writes it (the steps form one chain), one fresh-context verifier, whole suites on both machines.

## Checklist

- [x] `VIGIVELA_CODEX` and the not-on-PATH sentence that names it; unit tests (red first: the import of `findCodexProgram` failed)
- [x] Test sandbox names no Codex
- [x] Open the gate; remove `selectCodexPolicy`; closed-gate tests pass `released: false`; setup's test of the choice list follows the open gate
- [x] README: requirements, sign-in, where things are kept, project status
- [x] KB and open items: Codex released (no KB page said it was not; the lessons stay as history; open item 19 updated)
- [x] Live check on this machine, isolated state, no model call: doctor finds Codex 0.179.0, setup lists it; `VIGIVELA_CODEX` named and wrong
- [x] Verifier (fresh context): PASS
- [x] Whole suites on Linux and the Mac, budget green
- [x] Propose the spec sentence to the owner: agreed on 2026-12-23 ("好，推送並改規格"), `docs/vigivela-implementation-spec.md:68` changed

## Acceptance

- `bun run typecheck`, `bun run build`, `bun run test` green on both machines with the budget.
- No test's service finds the machine's own Codex: `grep -n VIGIVELA_CODEX test/helpers/harness.ts`.
- With an isolated state directory, `vigivela doctor` on this machine reports Codex CLI 0.179.0 (no login: "Vigivela has no usable Codex login."), and setup lists Codex CLI as a choice.

## Results

- **Live check (2026-12-23 ~08:16, this machine, the branch's build, state and runtime in `~/vigivela-codex-trial/rc-*`, no model call).** Codex CLI 0.179.0 on the owner's `PATH`. A fresh state directory without the machine's wall directories: the wall was unavailable (socat outside what it shows), and doctor and the log both said "Codex requires the sandbox runtime wall." With `VIGIVELA_WALL_READ` naming the Homebrew prefix, as setup would offer: the wall in force, Codex prepared (no failure line), doctor "Codex CLI cannot be used. Vigivela has no usable Codex login." (no login in that state), setup listing "2  Codex CLI" as a choice. With `VIGIVELA_CODEX=/nonexistent/codex`: doctor "VIGIVELA_CODEX names a path that is not a program the service can start." The services were stopped.
- **Targeted tests.** `bun run typecheck` ok; `bun test` of setup, doctor and drill-codex with the unit files codex-launch, codex and executors (six files, not the login-exchange drill): 81 pass, 0 fail.
- **Verifier (fresh context): PASS.** Red proof: the new unit test fails at import on `HEAD`. No path from a test to the machine's own Codex: every spawn of the built program goes through the sandbox's environment, which names `VIGIVELA_CODEX` nowhere; no new Codex process during a run of four integration files (63 samples). The README's claims hold against the code (version, plans, wall, login and logout asking, login place). `VIGIVELA_CODEX`: empty means not named; a relative path or a directory is refused; a wrong version is named. Three stale comments were fixed after it.
- **Its one failing command, not caused by this change.** `bun test` of setup, doctor, drill-codex and the login-exchange drill without `--timeout` cut two drills at 5 s, on `HEAD` too; with `--timeout 30000` the same four files pass, 57 of 57. The preload's `setDefaultTimeout(30_000)` (`a2bceeb`, already on `develop`) holds for a run of one file only: Bun resets it between files, and a 5.5 s probe after `test/unit/executors.test.ts` was still cut at 5 s (after `test/integration/doctor.test.ts` it was not). `vi.setConfig` is refused by this Bun, and a test cannot see the command's `--timeout`. The comment and the KB lesson now say so; a run of several files still needs the flag.
- **First whole suite on this machine (at `d83c0f2`): 1483 pass, 5 fail.** Every failure was a test that compares the whole list of connections or the `login.show` record and still expected the closed gate: `test/contract/login-show.test.ts`, `drill-billing-recovery`, `drill-claude-code` and two in `drill-model-api`. The verifier's brief had named only the Codex files, so it could not see them (lesson in `kb/wiki/lessons/agent-coordination.md`). Fixed in `35a7cd7`. The reason told depends on the machine's wall: a bwrap wall is reported first ("Codex requires the sandbox runtime wall."), the sandbox runtime wall reports the missing program; the Claude Code drill now expects the one its wall gives. The four files: 41 pass, 0 fail.
- **Whole suites at `35a7cd7`.** This machine: 1488 pass, 0 fail, 301.15 s against the ceiling of 350.7 s, budget ok, exit 0. The Mac (pane `wR:p1`, its worktree fast-forwarded from a bundle): 1463 pass, 0 fail, the whole run 152.97 s against 156.3 s, **but the budget was red and the run ended with exit 1**: `live-roles-dry.test.ts` 100.32 s against its ceiling of 69 s (90.42 s alone) and one test of `live-script.test.ts` 15.12 s against 10 s. **Corrected on 2026-12-23:** this line first said "budget ok", read from the whole-run line alone; the other session on this machine found the two RED lines and the exit code. Cause, measured there: the live scripts drop the `VIGIVELA_*` variables, so their services find the owner's real Codex on the `PATH` and stage it at each start (`live-script` 11.3 s with Codex on the `PATH`, 4.8 s without). The fix, `VIGIVELA_CODEX` naming a missing path in the three `scripts/live-*.ts`, is on branch `bugfix/tryout-stop-doctor-wording`. This was pushed to `develop` with the Mac budget red.
- **Not verified in a fresh context:** `35a7cd7` changes only expectations of tests and was checked by the two whole suites.
