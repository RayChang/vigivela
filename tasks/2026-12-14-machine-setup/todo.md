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
- [ ] Batch 1: `doctor`, the machine's key file
- [ ] Machine settings and the try-out (after the judging roles are merged)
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

Follow-ups: none outside the checklist.

## Results

Batch 1, on Linux, 2026-12-14:
