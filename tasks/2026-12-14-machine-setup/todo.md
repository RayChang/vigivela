# Setting up a machine

Started 2026-12-14 on branch `docs/machine-setup-design`, on top of `feature/default-sandbox-runtime-wall`. The user, 2026-12-14: "那請根據專業的軟體開發團隊的經驗來設計 setup 的流程" (design the setup flow from the experience of professional software teams). The design was agreed the same day; the code is on branch `feature/machine-setup-command`.

## Checklist

- [x] What happens today, tried in a throwaway project
- [x] What mature command line tools do, from their own pages
- [x] The design with acceptance criteria and slices (`design.md`)
- [x] The user agrees to the flow (2026-12-14)
- [x] The specification, the plan, the PRD and the product definition say it
- [x] Dispatch table (`dispatch.md`)
- [x] The user approves the dispatch table (2026-12-14)
- [x] Batch 1: `doctor`, the machine's key file, on Linux
- [x] Batch 1 on a Mac: the whole suite, with the checkpointer conformance
- [x] Machine settings and the try-out (task 3, then task 4; implementers at effort high per D6, on `feature/machine-settings-tryout` from `feature/claude-code-roles`). Task 3: first verifier FAIL (a failed rebuild left the reported wall stale), fixed by the same implementer, second verifier `VERDICT: PASS` (whole suite 961 pass, 24 skip, 0 fail), 01522e3. Task 4: verifier `VERDICT: PASS` (whole suite 992 pass, 24 skip, 0 fail), 2026-12-17
- [x] `setup` and the question in `init` (task 5, implementer at medium as approved, verifier `VERDICT: PASS` with the whole suite: 1008 pass, 24 skip, 0 fail), 2026-12-17
- [x] The ten acceptance criteria of `design.md`, on Linux (task 7, 2026-12-17: two gaps found and closed, below; the whole suite 1011 pass, 24 skip, 0 fail)
- [x] The same on a Mac (2197c62, 2026-12-17: 992 pass, 43 skip, 0 fail; the drills that talk to a terminal now run there too)

## Working notes

Decided while batch 1 was built:

- `doctor` is ready in a project when the wall is not `unavailable` and the project's executor can be used on the payer agreed to. Missing checks or a missing policy are `attention`: orders run, and a person decides more.
- With no wall an order on the model API still gets as far as it needs no process. `doctor` therefore says what is not started (no coding agent, no check, no comparison) and "Not ready", not that no order can run. `design.md` is corrected the same way.
- `doctor` shows who pays with the address of a custom endpoint, as `vigivela config` does: "as agreed" without it would hide what was agreed to.
- A service of another version answers `doctor` in one of two ways: it does not know the request, or it does and its findings stand. Both name the version and what to do.
- The writer of the machine's key file refuses a line that would make the file larger than its reader takes.
- The prompt without echo (`src/cli/secret-prompt.ts`) and the writer (`src/project/machine-keys.ts`) have no command yet: `setup` is their first user. Until then an owner writes the file by hand.

Decided while task 3 was built (2026-12-17, by the implementer, checked by two verifiers):

- `VIGIVELA_WALL_READ` counts as set whenever the service's environment defines it, an empty value included; the machine's wall directories are then not used, and the two lists are never merged. Answers say which source is in force (`readFrom`, `health.wallReadFrom`).
- A machine default refuses a `file:` credential: `file:<NAME>` names a line of a project's key file, which no machine default can mean.
- A look for the wall closes the old wall before it builds the new one (the sandbox runtime has one instance per process). When the build throws, the wall in force is one that starts nothing, the look answers `internal` with the cause, and everything that reports the wall says so; a later look mends it.
- A look is refused (`claim_conflict`) while any process of a call runs, by two signals: leases taken by every `wrap`, and processes still recorded as open in the database.
- `machine.change` writes a row for every explicit change, also an identical one, so the person who agreed is on record; taking away a default that does not exist writes nothing.

Decided while task 4 was built (2026-12-17, by the implementer, checked by a verifier):

- `tryout.run` (control token) takes a candidate default in the shape of `machine.change` and whether to save it. A candidate the machine cannot honour (another payer, no login, a key that cannot be read, no program) is a failed try-out of that kind, recorded, and starts nothing; a request that is wrong in itself records nothing.
- Both executors are sent "Reply with the single word: ready". Claude Code runs with no tool, one turn and no schema, in an empty read-only directory behind the wall in force; the model API makes one request from the service with an output limit of 64 tokens. The limit is the candidate's call limit, at most 120 s.
- Only an answered try-out asked to save writes a `machine_settings` row, carrying the try-out's ID; `machine.show` says whether the default in force was tried. A later change of the wall directories alone leaves it tried.
- A try-out's process is recorded on its row (migration 19, table `tryouts`), stopped when it ends, when the service stops, and after a crash; one cut short by a crash ends as `failed`/`error`.

Decided while task 5 was built (2026-12-17, by the implementer, checked by a verifier):

- `setup` is scripted when it gets any flag, `--json`, or no terminal. Scripted, `--executor` needs `--billing` and an explicit `--try` or `--no-try`, so a script never spends the plan by default; `--wall-dir` adds to the saved directories. A key is never a flag.
- With no wall in force, Claude Code can still be chosen; the try-out is skipped, the default is "set, not tried" and the result "not ready".
- Run again, `setup` shows the default and asks "Keep it? [Y/n]"; keeping a default that was tried skips the try-out.
- A project's choice differs from the machine's default when the executor, model, payer or credential differ; limits do not count. `machine.show` lists such projects (`projectsWithOtherChoice`), and `setup` names them whenever there are any.
- `init` asks about the default only in a terminal; a script without `--use-default-executor` gets a hint with the exact command, and `init --json` is unchanged.
- The model API asks one question more than Claude Code: after the key is named or typed, "Agree to that payer? [Y/n]".

Follow-ups:

- On a Mac the line of Claude Code says "cannot be used (login required)" and then "Claude Code is logged in, but its login is not a file": both are true, and together they read as a contradiction (`src/service/doctor.ts`, `claudeFinding`). Deferred to the decision on the agent's login on a Mac (`tasks/2026-12-14-default-wall-and-agent-login/todo.md`, Open item 1), which changes what the line has to say.

## Results

Batch 1, on Linux, 2026-12-14, commits "keep a key once for the whole machine" and "add vigivela doctor", on top of the fix of the test that failed on a Mac:

- `bun run typecheck` → exit 0. `bun run test` → exit 0: 420 pass, 22 skip, 0 fail, 442 tests, 601 s; checkpointer conformance: the same results as MemorySaver.
- The tests were written after the code, so the code was broken on purpose in twelve places. Ten were noticed. The other two (no wall with a project on the model API; a key that cannot be read reported as no key) got a test each, which notices them.
- The prompt in a real terminal (a pseudo-terminal, a made-up key): nothing typed is shown, echo is off while typing and on afterwards; Enter, Ctrl-C and a bracketed paste behave.
- `dispatch-verifier`, fresh context, typecheck, ten test files and `doctor` in a throwaway state → `VERDICT: PASS`, no defects.
- `test/integration/doctor.test.ts` first linked `/usr/bin/sh`, which a Mac does not have: found by looking for the failure the Mac had just shown in another test, and corrected before it ran there.

On a Mac, 2026-12-14, `4a8dc71`, reported by the user:

- `bun run test` → exit 0: 427 pass, 15 skip, 0 fail, 442 tests, about 334 s; checkpointer conformance: the same results as MemorySaver. The run listed no names for the skips.
- `vigivela doctor` in a throwaway state, outside a project: the service `ok`, the wall `ok` (sandbox runtime), Claude Code a `problem` (its login is in the keychain, which no walled process reaches; use the model API with a key), the model API `attention` (no key), "Not ready". No account and no directory in it. Its exit code was not captured.

Merged: the user said so on 2026-12-14, after the check on the Mac. `develop` went from `d651898` to `10e451b` by a fast-forward, with the default wall, its fix and this batch. Since `4a8dc71`, which both systems tested, only task files changed.

Routes: both tasks `dispatch-implementer`, no second dispatch. Task 1 stopped once because the table lacked `src/service/server.ts`; task 2 stopped at three assertions outside its files, which the main session changed. The main session corrected the texts of `doctor` after its review.
- Done in task 7: the spec's "Walls" paragraph named only `VIGIVELA_WALL_READ` for the wall's extra directories; it now names the machine settings, and "Machine settings" gives the precedence and "never merged".
- `machine.change` stores the wall directories without checking that they exist; a missing one is logged and skipped at the next look. `setup` (task 5) should say so when a directory is missing.
- The drill of a failed look (`test/integration/machine-settings.test.ts`) catches a stale wall, but not a stale source of the directories, since it starts with none: taken into task 4.
- `wallStatus` (`src/service/handlers.ts`) works out the wall's inputs from `ctx.executors.env`, the service from `process.env`; the same object today. Taken into task 4: one source.
- The try-out prompt is written twice (`TRYOUT_PROMPT` in `src/executor/claude-code.ts`, `MODEL_API_TRYOUT_PROMPT` in `src/executor/model-api.ts`); one constant would keep them alike.
- A try-out ended by a crash is recorded as `error`, with no kind of its own; `setup` reads it as failed, which is what matters.
- Claude Code's check of the payer just before the start (`ready()`) has no drill for a payer that changes between the first check and the start: the stand-in cannot change its answer between two probes.
- Done in task 7: a drill that a machine change with no payer names the payer and writes no row (`test/integration/machine-settings.test.ts`). Still open: the interactive payer is found by sending `machine.change` with no payer and reading its refusal, so a write request serves as a question; a read-only request for the payer is recommended later.
- Done in task 7: a key pasted at the question "Where is the key kept?" was sent to the service as a reference and repeated in the refusal. The refusal no longer repeats what was given, and `setup` checks the form before sending it.
- Done in task 7: the drill of criterion 5 searched the terminal, the log, the database and every file, but not the socket requests or process arguments. It now passes every request through a relay that keeps it, and reads every process's arguments while the key is typed.

Tasks 3 to 7, on Linux, 2026-12-17, branch `feature/machine-settings-tryout` (stacked on `feature/claude-code-roles`, rebased onto its `e89bec1` after the run below; the rebase brought only the roles' Mac test fix and records):

- Task 7 found two gaps after task 5's verifier had passed. Criterion 2: the remedy named the package ("Install socat"), not the command that installs it; it now names this system's package manager command, and the drill checks with stand-ins for the package manager and `sudo` that neither ran. Criterion 5: the drill did not search socket requests or arguments; it does now, and setup broken on purpose to send the key made it fail at that assertion.
- The criteria and their drills: 1 `setup.test.ts` (1); 2 `setup.test.ts` (2), (2, 6); 3 `setup.test.ts` (3) twice; 4 `setup.test.ts` (4, 10) and `init.test.ts` (the default does not change a project); 5 `setup.test.ts` (5) twice; 6 `setup.test.ts` (6) three times; 7 `setup.test.ts` (7) twice; 8 `doctor.test.ts` (doctor changes no row and no file); 9 `drill-tryout.test.ts` (the payer, the time limit, the wall) and `setup.test.ts` (6, a try-out that fails); 10 `setup.test.ts` (4, 10) and `init.test.ts` (`--use-default-executor`). The drills that talk to a terminal skip on a Mac, whose BSD `script` lacks what the helper needs.
- `bun run build` → exit 0. `bun run typecheck` → exit 0. `bun run test` on `b49559b` → exit 0: 1011 pass, 24 skip, 0 fail, 1035 tests in 92 files, 1715 s; checkpointer conformance: same results as MemorySaver.
- On `2197c62` (after the rebase and the two Mac fixes below): `bun run test` → exit 0: 1011 pass, 24 skip, 0 fail, 1035 tests in 92 files, 1710 s; checkpointer conformance: same results as MemorySaver.

On a Mac, 2026-12-17, run by the Mac's Claude with the machine kept awake (`caffeinate -is`):

- `4fb0771`: 983 pass, 51 skip, 1 fail. The failure, also alone: `drill-tryout.test.ts` expected the Linux reason of an unavailable bubblewrap wall; on a Mac that wall refuses first because it is built for Linux. Fixed in 2197c62. The drills that talk to a terminal had skipped: the helper used util-linux `script`. The Mac's Claude probed the BSD `script`: it passes the command's exit status on, takes the command after the file, and reads its input when that stays open (it types ^D at the end of the input, ahead of what it has not read). The helper now feeds it through `cat` (0ca5732).
- `2197c62`: `setup.test.ts`, `init.test.ts`, `drill-tryout.test.ts` → 44 pass, 2 skip (the drill of a missing socat, which needs Linux, and the one of a tool the wall does not show, which needs a machine with such a tool), 0 fail. The whole suite → exit 0: 992 pass, 43 skip, 0 fail, no unhandled error, 1035 tests in 92 files, 865 s; checkpointer conformance: same results as MemorySaver. No sleep while it ran.
- Left on the Mac: the detached checkout `.worktrees/review-claude-code-roles` at 2197c62, for the user to remove or keep.

Not done here, and why: merging is the user's word (this branch is stacked on `feature/claude-code-roles`, which is unmerged too). The follow-ups above that are not marked done stay open.

