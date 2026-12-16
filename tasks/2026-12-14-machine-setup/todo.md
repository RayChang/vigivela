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
- [ ] Machine settings and the try-out (task 3, then task 4; implementers at effort high per D6, on `feature/machine-settings-tryout` from `feature/claude-code-roles`)
- [ ] `setup` and the question in `init`
- [ ] The ten acceptance criteria of `design.md`, on Linux
- [ ] The same on a Mac

## Working notes

Decided while batch 1 was built:

- `doctor` is ready in a project when the wall is not `unavailable` and the project's executor can be used on the payer agreed to. Missing checks or a missing policy are `attention`: orders run, and a person decides more.
- With no wall an order on the model API still gets as far as it needs no process. `doctor` therefore says what is not started (no coding agent, no check, no comparison) and "Not ready", not that no order can run. `design.md` is corrected the same way.
- `doctor` shows who pays with the address of a custom endpoint, as `vigivela config` does: "as agreed" without it would hide what was agreed to.
- A service of another version answers `doctor` in one of two ways: it does not know the request, or it does and its findings stand. Both name the version and what to do.
- The writer of the machine's key file refuses a line that would make the file larger than its reader takes.
- The prompt without echo (`src/cli/secret-prompt.ts`) and the writer (`src/project/machine-keys.ts`) have no command yet: `setup` is their first user. Until then an owner writes the file by hand.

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
