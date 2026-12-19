# Step 6 of the first version: the Hodmi pilot

Started 2026-12-19 from `develop` at `86c0139`, branch `test/hodmi-pilot-run`. The plan: `docs/vigivela-implementation-plan.md`, "5. Hodmi pilot and M1 handoff", as changed by "The first version" (submitted from the CLI, run on the subscription alone; the Claude Code plugin comes after the first version). The user, 2026-12-19, asked whether the order goes through Claude Code; told that it is submitted with the CLI and that ordering by conversation is the plugin's, they chose to keep the CLI for the pilot ("先維持一吧").

## The pilot as the plan sets it

- **Where:** an isolated Hodmi worktree at `639025b`: `.worktrees/test-vigivela-switcher-pilot` of the Hodmi clone, branch `test/vigivela-switcher-pilot` (local only, made with `agent-worktree`, Hodmi's rule). The historic fix `4d2897d` is the reviewer's reference after the trial; it is not shown to the executor.
- **The request, submitted by the user in their usual language:** "On iPhone, opening the vehicle switcher by touch brings up the keyboard and covers the choices. Keep the switcher usable and preserve search and keyboard navigation." Limited to the vehicle switcher.
- **Criteria for the reviewer** (not given to Vigivela; the pilot looks at what intake drafts from the request alone): touch opens the switcher with the choices visible and the keyboard closed; tapping search lets the user type and find a vehicle, and on iPhone the switcher stays usable with the keyboard open; keyboard navigation still works.
- **Evidence:** the web package's unit suite (`bun test ./test/unit` from `apps/web`), with the vehicle switcher's tests; the iPhone observation with device, browser and build, by the user; pending with a name when no iPhone is at hand.
- **Gate:** the reviewer can trace each criterion's first and final result, corrections, retries, token use or missing data, and any device evidence left open; the pilot is saved as one observation.

## Preparation

- [x] The Hodmi worktree at `639025b`, `bun install --frozen-lockfile` (1262 packages).
- [x] Baseline: `bun test ./test/unit` from `apps/web` at `639025b`: 1716 pass, 0 fail, 171 files, 41 s. The switcher's tests: `apps/web/test/unit/design-system/organisms/vehicle-switcher.test.tsx`.
- [x] Leftover services stopped (2026-12-19): two throwaway services of this session's pre-checks of step 5 (state in the session's temporary folder) and one test service a login renewal drill left on 2026-12-17 (`/tmp/vgv-teJ7xO`, the stand-in Claude Code). The user's own service on each machine untouched.
- [x] The user's Vigivela on this server updated to `develop` (`86c0139`) on their word ("先更新伺服器上的 Vigigela"): their project had no order; their service stopped with `vigivela service stop`; the detached checkout they run moved to `origin/develop` and rebuilt. Not started again from this session: their next command in their own terminal starts it with their environment, as setup did.
- [ ] The user: `vigivela init` in the Hodmi worktree; `vigivela policy accept --basic` (their decision of 2026-12-18); the choice on registering the unit suite as an acceptance check.
- [ ] The user submits; intake, questions, approval, work, acceptance, the iPhone observation, the report.
- [ ] The comparison with `4d2897d`; Results.

## Follow-ups

- **Ordering by conversation** (the user, 2026-12-19: they remembered a skill that defines an order by questions with the user). Neither the PRD, the specification nor the plan describes one: the plugin of phase 4 is a thin client of the CLI. Intake asks its questions asynchronously (`vigivela status`, `vigivela reply`). A conversational intake in Claude Code is a design to make with the plugin, after the first version.
