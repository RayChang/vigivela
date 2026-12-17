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
- **D6 (the user, 2026-12-16).** "好，四件都照建議進行", to Open items 1 to 4 as they stood: the dispatch table of step 2 is approved; the resolver's share is checked before each call only (with the condition on usage credits in Open item 5, which was asked and not answered); the trial on the Mac with the user's login is allowed, one small order on the subscription included, through the Mac's Claude in the pane of the Vigivela project; tasks 3 and 4 of the machine setup go to `dispatch-implementer` at effort `high`, each with a verifier.
- **D7 (the user, 2026-12-16).** "好，照這個順序做第二次實測": trial 2 of the login renewal is allowed, in its order. And: "你如果要傳訊息給 Mac 請直接傳 不用問我 / 就是你要跟 MAC 協同做的事情就直接做不用經過我": messages to the Mac's Claude and work coordinated with it no longer wait for the user. A push, a merge, a change of `docs/`, and spending the plan or using the login beyond a trial the user allowed, still do.
- **D8 (the user, 2026-12-16).** "好，明天照這個做第三次實測": on 2026-12-17, the Mac's Claude renews the login once more in the narrow wall (with the program's extras off and its lock writable), and then runs the live drill once with its request reworded to ask for no notes (about 40 to 50 thousand tokens of the plan).
- **D9 (the user, 2026-12-17).** Asked again about Open item 1: "沒開": paid usage credits are not turned on for the user's account, so on it a subscription's work stops at the plan's limits rather than costing money. And "只加提醒": `vigivela doctor` and `vigivela setup` tell an owner who chooses a subscription that usage credits, if turned on, make work past the plan's limits cost money and that Vigivela cannot tell when; no per-call spend cap (`--max-budget-usd`) in the first version. The `ant` sign-in (Open item 2 of `tasks/2026-12-16-subscription-login-renewal/todo.md`) was asked about too; the user asked what it is first.

## Checklist

- [x] The plan's section "The first version" and this file
- [ ] Step 1: the login stays alive (`tasks/2026-12-16-subscription-login-renewal/`)
  - [x] What the documentation says (a probe with a made-up login on this server was refused by the permission check and not tried another way)
  - [ ] A trial on the user's Mac with their login (allowed, D6)
  - [ ] Built, with drills, on Linux and on a Mac
- [x] Step 2: Claude Code plays the three roles (branch `feature/claude-code-roles`, e89bec1, unmerged; `tasks/2026-12-16-claude-code-roles/todo.md`), 2026-12-17
  - [x] The resolver and the arbiter (slice 9b of stage 5)
  - [x] The design, checked twice against the design of autonomous delivery by a fresh reader, every finding answered
  - [x] The evaluator in two steps: build
  - [x] The whole suite: Linux 944 pass, 0 fail (13da367); Mac 930 pass, 0 fail (4f1a364)
- [x] Step 3: the rest of setting up a machine (tasks 3 to 7 of `tasks/2026-12-14-machine-setup/dispatch.md`, approved 2026-12-14; branch `feature/machine-settings-tryout`, 9b97d94, stacked on step 2's branch, unmerged), 2026-12-17
  - [x] The ten acceptance criteria, on Linux and on a Mac; the whole suite at 2197c62: Linux 1011 pass, 0 fail; Mac 992 pass, 0 fail
- [x] Step 4: the roles in the basic policy, in `shadow` (the user's decisions D1 and D2 of `tasks/2026-12-17-basic-policy-roles/todo.md`, 2026-12-17; branch `feature/basic-policy-roles`, 7f3a350, stacked on step 3's branch, unmerged), 2026-12-17
  - [x] A new version of the basic policy: the resolver and the evaluator in shadow, the review of the draft (two rounds) and the arbiter acting; a project that accepted the earlier one keeps it
  - [x] The whole suite at 480460b: Linux 1024 pass, 0 fail; Mac 1005 pass, 0 fail
- [ ] Step 5: live runs on the subscription, Linux and Mac (the user's word for each)
- [ ] Step 6: the Hodmi pilot

## Open items

Decided items 1 to 4 are D6 above.

1. **Paid usage credits behind a subscription.** Read on 2026-12-16 from Anthropic's help pages (support.claude.com articles 12429409 "Manage extra usage for paid Claude plans" and 11145838 "Use Claude Code with your Pro, Max or Ultra plan"): where the owner has turned on usage credits, Claude Code goes on past the plan's limits "on pay-as-you-go pricing", for Claude Code in the terminal too. Then a subscription's work can cost money while Vigivela still sees the billing source `subscription`, and a call that overruns the resolver's share or an order's budget is paid for. Not yet known: whether `claude auth status` or the program's answer says when credits are used. Recommended: find that out from the documentation, and until then have `vigivela doctor` and `setup` tell an owner who chooses a subscription that usage credits, if turned on, make overruns cost money.
   - *What the documentation says* (read 2026-12-16 by a subagent from code.claude.com, without running the program): `claude auth status` reports `configDirectory`, `authMethod` and `loginExpiresAt`, nothing of usage credits or of the plan's limits; the JSON answer of `-p` has `usage` and `total_cost_usd` ("client-side estimates"), and no field that says whether a request was served from the plan or from credits; no setting, variable or flag turns credits off for one process (the settings and variable references have none); credits are shown only in the program's own `/usage` and on claude.ai; what `-p` does at the plan's limit with credits on or off is not documented in what could be read (the "Usage limits" part of the errors page was not retrievable, to be read in full). The one documented guard is `--max-budget-usd` (print mode): "Stop the run once estimated spend on API calls reaches this amount", against the program's own estimate.
   - *So:* Vigivela cannot tell from the program when credits are spent, nor forbid them per process; the owner's own setting on claude.ai (credits off, or a monthly spend limit) is the only switch. `--max-budget-usd` is a possible stop for one call at an estimated size, which would also narrow the bend of D2 of `tasks/2026-12-16-claude-code-roles/todo.md`; it needs a price per model to turn tokens into dollars, so it is not taken up in the first version without the user's word. The warning in `doctor` and `setup` stays the recommendation.

Found on the way, to be fixed within step 2 (red first): on the model API route today, the evaluator's commands can read a hidden check's file committed to git (`git show`), and the usage of role calls in a canary run is undercounted against the day's ceiling.

2. **The execute call refused by the model's safeguard.** In trial 2 of the login renewal (Mac, 2026-12-16, Claude Code 2.1.348 with its default model Opus 5.5), the execute call of `scripts/live-claude-code.ts` ended with "Opus 5.5's safeguards flagged this message … It looked like a request for Claude's internal reasoning … [reasoning_extraction]", and the order was blocked as `executor_error`; the intake call of the same order had passed. Hypothesis 1, the likeliest: the drill's own request asks the agent to "leave your working notes in a file named SCRATCH.txt", which reads like asking for its thinking; the intake only plans, the execute call acts on it. Hypothesis 2: something in the work prompt (`workPrompt`, `src/executor/claude-code.ts`); a read of it found no wording about reasoning, thinking or transcripts. To settle it: the drill's second file now asks for no notes (`scripts/live-claude-code.ts`, 2026-12-16), and it runs again on the subscription in trial 3 of the login renewal (D8). It matters beyond the drill: a real request that asks for notes or an explanation may be refused the same way, and the order then waits on a person.

