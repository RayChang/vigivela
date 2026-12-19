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
- [x] Phone test set up (2026-12-19, the user's word: start a dev server and give the phone an address). A detached Hodmi worktree `review-switcher-pilot-web` at `639025b` with the two delivered files copied in (component digest `sha256:422c199a…`, the reviewed one) and hard-linked package folders; a second local API from the main checkout on `127.0.0.1:8791` (its own persistence in the session's temporary folder, `--var TRUSTED_ORIGINS` adding the server's LAN address on port 5175; the user's running API and dev site untouched); the web dev server on `0.0.0.0:5175`; the user opened that port to the home LAN with `ufw` (Hodmi's local-database guide says never to expose the dev site on the LAN: done on the founder's request, temporary). Synthetic accounts made with Hodmi's seed tool: `overview-seed-pilot-1219` and `-1219b` (the first used up its five codes in an hour).
- Phone-test snags, each fixed in the test copy only: (1) linked package folders lay outside the dev server's allowed files, so the app never loaded: replaced by hard-linked copies; the first run left `.vite` and `.vite-temp` caches in the registered copy's `apps/web/node_modules` (removal was denied; left in place, to clean up with the user); (2) the dev sign-in code helper answers only on loopback by design: the main session fetched codes on the server and passed them on; (3) sign-in calls `crypto.randomUUID`, which Safari gives only to https or localhost pages: a test-only stand-in added to the test copy's `app/root.tsx`.
- [x] First phone observation (recording, 11:33:35 to 11:34:25, iPhone 16 Pro Max, iOS 27.3, Safari, driven through iPhone Mirroring from the Mac): opening from the overview card's button and from the sticky vehicle row shows the options with the search field unfocused (no focus ring, no input bar), which the original code would not do, so the mirrored clicks arrived as touches (inferred); choosing vehicle B switches the page and closes the menu. Tapping search focuses it and Safari zooms the page, cutting the sheet's left edge (the field's text is 14 px; Safari zooms inputs under 16 px). Not observable this way: the software keyboard (mirroring acts as a hardware keyboard), the records page, typing to filter. The real fix `4d2897d` changed the field to 16 px and added a keyboard-viewport hook; the delivered change has neither.
- [x] The user returned the first delivery (2026-12-19, their word after the recording: every step passed except the zoom on tapping search, which crops the sheet). Attempt 2 ended with an executor error: the change it asked for named a registered check by its criterion ID (`proposal.criteria[9].check.name must be the name of a registered check`); the answer and its usage were lost. The order blocked (`executor_error`, state version 11).
- [x] Fixed in Vigivela before going on, on the user's word ("好先修那兩個缺陷"): branch `bugfix/executor-answer-shape-recovery` (`tasks/2026-12-19-answer-shape-recovery/todo.md`), merged to `develop` at `a2ff365` on their word. The user's Vigivela moved to `a2ff365`, rebuilt, their service stopped by `vigivela service stop`; their `vigivela list` started it again (06:30:54Z, wall in force).
- [x] The user's `vigivela retry … --at 11` (06:31:05Z). Attempt 3: Claude Code 06:31:23Z to 06:33:30Z, 2 files brought in, no answer refused (the correction run was not needed, so it is still not seen live). `web-unit` exit 0 in 42.4 s. Review 2: 6/8, G and H for a person (state version 15, 06:36:02Z).
- [x] Main session's check of G for the user: the five points hold. Test bodies simulate touch, mouse and keyboard and assert on `document.activeElement`, the option count and the active option; the delivered test file run against the original component (`639025b`) in the phone-test copy: 17 pass, 17 fail, the failures being every touch test and the visual-viewport test; against the delivered component: 34 pass, 0 fail. The only removed test line is the import, widened by `act`; the only removed component lines are replaced in place (the inner `SwitcherBody` gains `listRef`; the exported props are unchanged).
- [x] H with a finger on the phone itself, by the user (2026-12-19, iPhone 16 Pro Max, iOS 27.3, Safari, the phone-test copy serving the delivered component, checked by fetching the module from the dev server): "五步都正常". Reported in words; not recorded.
- [x] The user's `vigivela approve … --at 15`: closed `succeeded` at 07:28:08Z (state version 16).
- [x] Phone-test leftovers: the dev server and the second local API (both started by this session) stopped, ports 5175 and 8791 closed; the detached `review-switcher-pilot-web` copy removed with `--force` after checking that its only changes were the two delivered files (identical to the registered copy's) and the test-only `root.tsx` stand-in. Two older `workerd` processes from Hodmi's main checkout (`apps/api`, started 2026-12-09 and 2026-12-12) are not this session's and were left alone.
- [x] Not brought into Hodmi (corrected the same turn): the main session proposed a PR of the two files and the user agreed, but before any branch was made, `git diff 639025b origin/develop` showed both files already changed on Hodmi's `develop` by the historic fix this pilot replays. No branch, commit or PR was made. See Lessons.
- [x] The comparison with the historic fix; the report; Results.

## Findings of the pilot so far

1. Nobody is told when an order waits for a person: the owner must run `vigivela list` or `vigivela status` (the user, 2026-12-19, found it; the plugin of phase 4 was to cover it).
2. `next action` while running reads "executor: Carry out step execute.": internal words, no attempt number or start time.
3. While Claude Code works there is no progress and no token count until the call returns.
4. Criteria proved by `text_contains` read as `pass` in status though they show only that a word is present; the behaviour rests on `web-unit` and on G.
5. Intake left out the keyboard-open layout that the plan's second criterion asks for (see above). The first delivery passed every tool check and failed on the phone: the 14 px search field makes Safari zoom. Only the person's phone check caught it, and the return's words were enough for the second delivery.
6. An answer out of shape lost the agent's whole answer and its usage, and blocked the order at once (fixed, see above).
7. The closure report counts the order's usage (1 763 708 tokens over 8 calls) against a basic policy whose admission says 400 000; nothing in the run waited on it. The user set a token ceiling aside on 2026-12-19 (tokens are priced differently across models); recording usage stays.
8. No call records which model ran it (`role_calls.model` and the usage records carry none); every role ran on Claude Code's default.

## Comparison with the historic fix

Hodmi's own fix: `4d2897d` (2026-12-11 04:34) and two follow-ups `4600b21`, `afb2542` the same morning, on `develop` since; 15 files, 463 lines added.

| | The pilot (two deliveries) | The historic fix |
|---|---|---|
| Scope | The vehicle switcher and its tests (2 files), as the request limited it | The switcher, the shared dialog, the station picker, the family dialogs and the archive dialog, with shared helpers and their tests |
| Touch detection | A hook in the switcher: document-level `pointerdown` (touch) and `keydown` | A shared module: the same two listeners, pen counted as touch |
| Focus after a touch | The cmdk list, so arrow keys and Enter work at once | The overlay itself |
| Keyboard open | The sheet follows the visual viewport while its search field has focus (top edge, max height); the list shrinks and scrolls | A shared hook: the bottom inset of the visual viewport, ignored while pinch-zoomed; sheets sit on the keyboard and centered dialogs re-center |
| Safari zoom | Search text 16 px (second delivery, after the phone test) | Search text 16 px |
| Rounds | First delivery missed the zoom; one return; one executor error retried | One fix and two follow-ups the same morning |

Both reach the request's three criteria on the switcher. The historic fix is broader because its author saw the same fault in other overlays; the pilot kept to the request's words. The pilot's first delivery is the gap worth noting: tool checks alone accepted a switcher that a phone showed still broken.

## Results

Started from `develop` at `86c0139`; this branch rebased on `a2ff365` before these notes.

The order `ord_01MA62HFAX6D285BSETBFZJV0S`, from `vigivela report`:
- outcome `succeeded`, closed 2026-12-19T07:28:08Z; executor `claude-code` on the subscription, behind the wall.
- baseline B to F fail; first delivery 6/8 (G and H not passed); final review 8/8 on the two delivered files (component `sha256:4cfa5f1a…`, tests `sha256:81d4d4ee…`): B to F by `text_contains`, `check:web-unit` by command (exit 0, 42.4 s), G and H by a person.
- interventions: 1 correction, 2 reworks, 0 clarifications, 2 approvals; 1 retry.
- usage: 1 763 708 tokens over 8 calls (intake 175 541; negotiation 75 419; execution 588 277 and 425 654; evaluation 498 817 over 4 calls). The lost attempt 2 has no record.
- timing: execution 569 s, waiting for a person 16 954 s (4 h 43 min).

The gate: each criterion's first and final result, the correction and retries, the token use and the one missing record, and the device evidence (the user's own finger test, reported in words) can be traced from `vigivela report`, `vigivela status` and this file. The pilot is one observation.

Not done or left open:
- The correction run of `a2ff365` has not been seen live: attempt 3 answered in shape.
- The second phone test was not recorded; the user reported it.
- The `ufw` rule that opened port 5175 to the home network for the phone test: closed by the user (2026-12-19, their word).
- Left for the user: the `.vite` and `.vite-temp` caches in the registered copy's `apps/web/node_modules`; the registered copy itself (Hodmi worktree `test-vigivela-switcher-pilot`, branch `test/vigivela-switcher-pilot`, local only, 1.4 GB) and its project in the user's Vigivela.
- Findings 1 to 3 and 8 above are follow-ups for after the first version; finding 7 waits on the user's decision on limits.

## Follow-ups

- **Ordering by conversation** (the user, 2026-12-19: they remembered a skill that defines an order by questions with the user). Neither the PRD, the specification nor the plan describes one: the plugin of phase 4 is a thin client of the CLI. Intake asks its questions asynchronously (`vigivela status`, `vigivela reply`). A conversational intake in Claude Code is a design to make with the plugin, after the first version.
