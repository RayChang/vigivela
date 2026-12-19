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
- [x] The user's `vigivela doctor` (their terminal, 2026-12-19): service 0.1.0 up, wall in force (sandbox runtime), Claude Code 2.1.353 on `subscription:<plan>` able to work behind the wall, "Ready: orders can run"; attention only for the model API's missing key (not used) and the usage-credits note. The service it started carries no `CLAUDE*` or `ANTHROPIC*` variable (names checked, no values read).
- Notes for the run:
  - The worker has no tool that runs a command, so without a registered check no test runs on a delivery unless the evaluator asks the service to run one. A check's argument vector has no working-directory field; `bun --cwd apps/web test ./test/unit` from the Hodmi root runs the web suite with `apps/web/bunfig.toml`'s preload (outside the wall: 1716 pass, 0 fail, 41 s; it reported 172 files and 6860 expect calls against the baseline's 171 and 6861: unexplained, watch it). `bun` is a bare name, so the wall shows that one file from the service's `PATH`.
  - The Hodmi copy is 1.4 GB, 215 MB without `node_modules`; every work copy and every judging role's copy takes all of it (95 GB free on the disk).
  - The basic policy admits work up to 400000 tokens and 4 attempts; the step 5 orders on a small project used about 70000 tokens each, and intake on Hodmi reads far more. Passing the ceiling makes the order wait for a person: record it if it happens.
- [x] The user's `vigivela init` (2026-12-19): project registered; of the eight sources found they left out the `dispatch` and `kb-wiki` skills on the main session's advice (dispatch hands work to subagents, which the walled agent has none of; kb-wiki maintains the KB, unrelated and long). Kept: `AGENTS.md`, `CLAUDE.md`, `kb/wiki/index.md`, skills `building-components`, `design-system`, `shadcn`. Init made the empty key file and added its line to the copy's `.gitignore`. Executor: Claude Code on the machine's default subscription, recorded as the project's own choice.
- [x] `.vigivela/checks.json` written by the main session after the user went on to `vigivela checks` (2026-12-19): one check `web-unit`, run `bun --cwd apps/web test ./test/unit`, 600 s, `appliesTo` `apps/web`, `dependsOn` `apps/web/test`, `apps/web/bunfig.toml`, `apps/web/package.json` (a write there needs a listed deliverable). Read back by `vigivela checks`: valid, not accepted.
- [x] The user accepted the basic policy (`sha256:2d6bf35c…`, 02:33:43Z) and the checks file (`sha256:3c80866a…`, 02:34:22Z) on 2026-12-19; `vigivela checks` says the file in the project is the accepted one. `vigivela policy accept --basic` (their decision of 2026-12-18); the choice on registering the unit suite as an acceptance check.
- [x] Submitted by the user at 02:36:49Z in the plan's words (in Chinese): `ord_01MA62HFAX6D285BSETBFZJV0S`.
- [x] Intake 02:36:51Z to 02:37:31Z, no question. Goal, scope (the shared switcher, both variants, every touch opening including the overview's sticky row through the controlled `open` prop), two deliverables (the switcher and its test file), constraints, three stop conditions, 3 attempts. Criteria B to H plus the standing `check:web-unit`; baseline B to F fail. Scope leaves out the layout once the keyboard shows after tapping search, which the plan's second criterion asks for on the iPhone (the real fix `4d2897d` has a keyboard-viewport part and also touched other dialogs: 12 files).
- [x] The evaluator agreed in round 1 (02:37:51Z to 02:38:18Z). Approval request named the test file as something `web-unit` rests on.
- [x] The user approved at state version 4 (02:55:51Z). Attempt 1: work copy 17 s (1.4 GB), Claude Code 02:56:08Z to 02:58:09Z, 2 files brought in, nothing left out.
- [x] Review 1 (02:58:09Z to 03:00:37Z): `web-unit` exit 0 in 42.6 s; B to F pass by `text_contains` (a word in the component, the test names in the test file); the evaluator ran `cat`, `cat`, `bun`, `grep` and its verdict on G is kept from the person (shadow). Waiting: `judgment_pending` for G (person) and H (iPhone), state version 8.
- [x] Main session's own check of G (for the user's judgment): the diff adds a document-level `pointerdown`/`keydown` listener that remembers whether the last press was a touch, and `onOpenAutoFocus` on both the sheet and the popover focuses the cmdk list (`tabIndex -1` in cmdk, so focusable in a browser) after a touch; keyboard and mouse keep Radix's default. The test file has only additions (149 lines, 20 tests); public props unchanged. Run against the original component in a detached review copy of `639025b` with the new test file: the 14 touch tests fail, the keyboard and mouse tests pass (whole suite 1722 pass, 14 fail; `bun --cwd apps/web test <file>` runs the whole suite, the file argument is not applied). With the change all pass. Review copy removed.
- [ ] H on an iPhone: how to reach the change from the phone is open (the server's firewall admits no web port from the LAN).
- [ ] The comparison with `4d2897d`; the report; Results.

## Findings of the pilot so far

1. Nobody is told when an order waits for a person: the owner must run `vigivela list` or `vigivela status` (the user, 2026-12-19, found it; the plugin of phase 4 was to cover it).
2. `next action` while running reads "executor: Carry out step execute.": internal words, no attempt number or start time.
3. While Claude Code works there is no progress and no token count until the call returns.
4. Criteria proved by `text_contains` read as `pass` in status though they show only that a word is present; the behaviour rests on `web-unit` and on G.
5. Intake left out the keyboard-open layout that the plan's second criterion asks for (see above).

## Follow-ups

- **Ordering by conversation** (the user, 2026-12-19: they remembered a skill that defines an order by questions with the user). Neither the PRD, the specification nor the plan describes one: the plugin of phase 4 is a thin client of the CLI. Intake asks its questions asynchronously (`vigivela status`, `vigivela reply`). A conversational intake in Claude Code is a design to make with the plugin, after the first version.
