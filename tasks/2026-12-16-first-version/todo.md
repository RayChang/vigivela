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
  - [ ] The three unknowns of way (a), found out without the user's login
  - [ ] A trial on the user's Mac with their login (their word first)
  - [ ] Built, with drills, on Linux and on a Mac
- [ ] Step 2: Claude Code plays the three roles
  - [ ] The resolver and the arbiter (slice 9b of stage 5)
  - [ ] The evaluator in two steps: specification, fresh check against the design, build
- [ ] Step 3: the rest of setting up a machine (tasks 3 to 7 of `tasks/2026-12-14-machine-setup/dispatch.md`, approved 2026-12-14)
- [ ] Step 4: the roles in the basic policy, in `shadow`
- [ ] Step 5: live runs on the subscription, Linux and Mac (the user's word for each)
- [ ] Step 6: the Hodmi pilot

## Open items

1. **The dispatch table for steps 1, 2 and 4** is not written yet; steps 1 and 2 are designed first. The machine setup (step 3) runs on its table of 2026-12-14.
