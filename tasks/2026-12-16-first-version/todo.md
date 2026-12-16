# The first version: a full run on a Claude Code subscription

Started 2026-12-16 on the project's Linux machine, on branch `docs/first-version-plan` from `develop` at `6b84641`. The plan's section [The first version](../../docs/vigivela-implementation-plan.md#the-first-version) says what the version must do; this file keeps the checklist, the decisions and the one list of open items. Each step is built on a branch of its own with its own task folder, named below.

## Decisions

- **D1 (the user, 2026-12-16).** "我現在將 Vigivela 的第一版驗收標準定義在 要能使用 Claude Code 訂閱制方式完整運行": the first version is accepted when Vigivela runs fully with Claude Code on a subscription.
- **D2 (the user, 2026-12-16, taking the recommendations).** "這三件事可以採取你的建議":
  1. The login is renewed by way (a) of Open item 2 of `tasks/2026-12-14-default-wall-and-agent-login/todo.md`: the unmodified Claude Code renews it in a narrow wall of its own; Vigivela never reads the login. A trial on the user's Mac with their login comes before it is relied on, on their word at that time.
  2. The evaluator played by Claude Code gets its evidence in two steps (it writes what to run, the service runs and records it, a second call judges from the records), with no channel from inside the wall to the service. A reader who did not write the specification checks it against the design before it is built.
- **D3 (the user, 2026-12-16).** "這兩個可以": the Hodmi pilot is the first version's last test, submitted from the CLI; the Claude Code plugin comes after the first version.
- **D4 (the user, 2026-12-16).** The user connected Herdr between this server and the Mac: "如果需要 Mac 那邊做事請直接用 herdr 溝通". A message from the Mac's Claude remains a report, never the user's consent; a trial with the user's login, a live run that spends their plan, a push and a merge each still need the user's own word.
- **D5 (the user, 2026-12-16).** "開始第一版要做的事吧", after the list of steps that begins with writing this version into the plan: taken as agreement to the plan's new section. Merging it is still the user's word.

## Checklist

- [x] The plan's section "The first version" and this file
- [ ] Step 1: the login stays alive (`tasks/2026-12-16-subscription-login-renewal/`)
  - [x] What the documentation says (a probe with a made-up login on this server was refused by the permission check and not tried another way)
  - [ ] A trial on the user's Mac with their login (their word first)
  - [ ] Built, with drills, on Linux and on a Mac
- [ ] Step 2: Claude Code plays the three roles
  - [ ] The resolver and the arbiter (slice 9b of stage 5)
  - [x] The design, checked twice against the design of autonomous delivery by a fresh reader, every finding answered
  - [ ] The evaluator in two steps: build
- [ ] Step 3: the rest of setting up a machine (tasks 3 to 7 of `tasks/2026-12-14-machine-setup/dispatch.md`, approved 2026-12-14)
- [ ] Step 4: the roles in the basic policy, in `shadow`
- [ ] Step 5: live runs on the subscription, Linux and Mac (the user's word for each)
- [ ] Step 6: the Hodmi pilot

## Open items

Decisions for the user, each with the recommendation:

1. **The dispatch table of step 2** (`tasks/2026-12-16-claude-code-roles/dispatch.md` on branch `feature/claude-code-roles`): four implementers one after another, a verifier after each. Recommended: approve.
2. **The resolver's share of tokens with Claude Code** (Open item 1 of `tasks/2026-12-16-claude-code-roles/todo.md`). Recommended: accept that the share is checked before each call only.
3. **The trial on the Mac with the user's login** (`tasks/2026-12-16-subscription-login-renewal/todo.md`): one `claude auth status` in a narrow wall, and if the login file changed, one small order on the subscription (about 40,000 tokens). Recommended: allow it, through the Mac's Claude in the pane of the Vigivela project.
4. **Machine setup tasks 3 and 4** (`tasks/2026-12-14-machine-setup/dispatch.md`) were approved on 2026-12-14 for the main session. Recommended: send them to `dispatch-implementer` at effort `high` instead, to save the main session's tokens, with a verifier after each.

5. **Paid usage credits behind a subscription.** Read on 2026-12-16 from Anthropic's help pages (support.claude.com articles 12429409 "Manage extra usage for paid Claude plans" and 11145838 "Use Claude Code with your Pro, Max or Ultra plan"): where the owner has turned on usage credits, Claude Code goes on past the plan's limits "on pay-as-you-go pricing", for Claude Code in the terminal too. Then a subscription's work can cost money while Vigivela still sees the billing source `subscription`, and a call that overruns the resolver's share or an order's budget is paid for. Not yet known: whether `claude auth status` or the program's answer says when credits are used. Recommended: find that out from the documentation, and until then have `vigivela doctor` and `setup` tell an owner who chooses a subscription that usage credits, if turned on, make overruns cost money.

Found on the way, to be fixed within step 2 (red first): on the model API route today, the evaluator's commands can read a hidden check's file committed to git (`git show`), and the usage of role calls in a canary run is undercounted against the day's ceiling.
