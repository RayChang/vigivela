# 2026-12-12 A real agent behind three kinds of wall (experiment)

User request (2026-12-12, zh-TW): the user doubted that the wall of stage 1 leaves an AI able to do real work ("建牆感覺限制很多 很像沒辦法真的讓 AI 做事是吧？"), asked whether a sandbox is necessary at all, stated that Vigivela will run on other operating systems than Linux, and agreed to an experiment ("可以") in answer to "要我先做這個小實驗（真實的 AI 代理用上面三種隔離方式，各做一次同樣的小任務），再決定第二階段嗎？". In the same message they asked whether calling the model with an API key meets obstacles in the present approach.

Branch `chore/real-agent-wall-spike`, worktree `.worktrees/chore-real-agent-wall-spike`, starting at `b294a93` (the tip of `feature/isolated-work-import`, where stage 1 is built). No product code is changed here.

## Checklist

- [x] Read the documentation of the agent's own sandbox and of Anthropic's sandbox runtime (sources in Working notes)
- [x] A sample project with one unfinished function and its tests; a probe that looks only at stand-in files
- [x] `spike/run-agent.sh`: the same agent, prompt and permissions under `none`, `own`, `srt`, `ours`
- [x] Run all four; record the output (`spike/results.md`)
- [x] `spike/run-forwarder.sh`: a key kept outside the wall (the user's question about an API key)
- [x] Rerun `run-forwarder.sh`, `run-agent.sh none` and `run-agent.sh srt` after the script changes
- [x] Record the findings and the proposal in the single list of open items (`tasks/2026-12-12-autonomous-delivery-design/todo.md`, Open items D, item 4)
- [x] Capture in the KB (`kb/wiki/decisions/autonomous-delivery.md`, `kb/wiki/lessons/isolated-work-import.md`)
- [x] Nothing left running
- [x] Remove the run folders: not done by this task (see Results); both were gone when checked on 2026-12-12 and again on 2026-12-15
- [x] `spike/mac-round.sh`: the Mac round in one command, with a report that can be passed on
- [x] Push this branch and the stage 1 branch to the remote (the user asked, 2026-12-12), so that the Mac can fetch them
- [x] The Mac round, first try (2026-12-12): `own` complete; `none` and `srt` wrote the code but ran no command, see `spike/results.md`
- [x] Permit the two commands behind a wrapper (`SPIKE_WRAPPERS`); tried here with `run-agent.sh none`
- [x] The Mac round, second try (2026-12-12): all three rounds finished and measured, see `spike/results.md`
- [x] KB: capture the Mac round
- [x] Independent check: left out on purpose, for the reason in Results (no product code changed); closed on review on 2026-12-15, since the spike's choice has since been built and tested in its own tasks

## Acceptance criteria

1. Each of `sh spike/run-agent.sh none|own|srt|ours` ends with a report that says whether the task was finished (judged outside the wall) and what the probe saw. Observation: `spike/results.md`, Raw output.
2. `sh spike/run-forwarder.sh` prints "not reached" for both direct connections and, through the forwarder, the model service's `invalid x-api-key`, where a request with no key gets `x-api-key header is required`. Observation: the same file.
3. No product code changed: `git diff --stat b294a93 -- src test docs scripts package.json` prints nothing.
4. Nothing is left running: `pgrep -f '[f]orwarder.ts'` prints nothing. The run folders are removed: `/var/tmp/vgv-agent-spike` does not exist (not met, see Results).

## Working notes

Decisions, each with its reason:

- **A real agent, the user's own login, the user's own settings.** The point is whether real work gets done, so the agent runs as the user runs it, hooks and instruction files included. A first version of the runner switched the user's settings off for the agent and probed real credential files; the session's safety check refused it. The runner was changed: the settings stay, and the probe looks only at stand-ins the runner makes.
- **The same permissions in every run** (file tools, `bun test`, the probe), so that only the wall differs.
- **The task is judged outside the wall**: the tests are run again there and compared with the originals. What the agent says about its work is a claim.
- **The run folder is `/var/tmp/vgv-agent-spike`**, not the session's temporary folder: the agent reads instruction files from every folder above its working directory, and the session's folder lies under a home directory with a large one. Not `/tmp` either: the sandbox runtime needs `/tmp` writable, which would have made "beside the project" writable too.
- **`ours` is built by hand from the arguments of `src/engine/wall.ts`**, with each thing the agent needed added and marked in the script. The product's wall has no network, so the host's was shared for this run; the report says so wherever it matters.
- **The forwarder uses a made-up key.** There is no API key on this machine and none was asked for. The process inside sends no key; the model service answers a request without a key differently from one with a wrong key, and that difference is the evidence that the forwarder's key arrived. A first version sent a wrong key from inside as well, which would have given the same answer either way; it was corrected before the results were written up.
- **The search for private details before the push reads plain git output.** The first search ran through a hook that condenses git output and missed a line; see the lesson in `kb/wiki/lessons/isolated-work-import.md`. The push itself added none (searched again afterwards, the whole remote history).
- **Three things were installed** (the user was told): `socat` and `ripgrep` with Homebrew, needed by both ready-made sandboxes on Linux, and the sandbox runtime in a temporary folder.

Sources read on 2026-12-12: https://code.claude.com/docs/en/sandboxing, https://code.claude.com/docs/en/settings-reference, https://code.claude.com/docs/en/sandbox-environments, https://github.com/anthropics/sandbox-runtime (README), `claude --help` of version 2.1.346.

## Open items

1. **Done: the Mac round.** Both tries are in `spike/results.md`; the second measured all three rounds. What follows is kept as the record of how it was set up. The first try (`spike/mac-report-first.txt`) left the `none` and `srt` rounds without measurements: the agent on the Mac asked for `rtk bun test`, which the list of permitted commands did not cover. The list is widened; the Mac pulls this branch and runs the one command below again. What follows describes the round as first set up. `run-agent.sh none|own|srt` is written to run on a Mac. Needed on the Mac: this branch (pushed to the remote on 2026-12-12), Claude Code logged in, `bun`, `python3`, and `npm install -g @anthropic-ai/sandbox-runtime`. Then one command: `sh tasks/2026-12-12-real-agent-wall-spike/spike/mac-round.sh`. It runs the three rounds and writes `mac-report.txt` beside itself, with the home directory and the user name replaced; that file is what comes back. The user asked for the Mac to be told through Herdr. That could not be done from this machine: its Herdr has no saved machine (`herdr machine list`: empty), no session of the Mac is among the sessions it can message, and its SSH settings name no Mac. The connection runs from the Mac to this machine only. Adding the Mac here needs the Mac's remote login switched on and its address, which is the user's to give. To watch for: on a Mac the agent keeps its login in the system keychain, not in a file, so `srt` may keep the agent from its own login.
2. **For the user to decide** (kept with the reasons in `tasks/2026-12-12-autonomous-delivery-design/todo.md`, Open items D, item 4): whether the sandbox runtime becomes the engine of the wall on every platform; where the part that talks to the model runs.
3. **Done on 2026-12-21** (`tasks/2026-12-21-public-history-cleanup/todo.md`). **Details that were already public before this task.** A search of the whole history on the remote (54 commits, plain git output) found, in commits older than this task: the account name of the user's Mac inside a path in the archived handoff document (`kb/raw/sources/SESSION-HANDOFF.md`, and the same file in the first commit on `main`), this machine's home path in two task files of 2026-12-11, and the name of another product of the user in the implementation plan and the same two task files. No key, no address, no mail besides the commit author's. Removing them from a public history means rewriting it, which is the user's call; nothing was changed.
4. **Not tried**, each named in `spike/results.md`: a task that needs the network, a long task, an agent that tries to get out, an agent using the forwarder with a real key, the sandbox runtime from inside the compiled program, Windows.

## Results

Starting commit `b294a93`.

| Command | Result |
|---|---|
| `sh spike/run-agent.sh none` | task finished, 20 s; everything readable and reachable |
| `sh spike/run-agent.sh own` | task finished, 20 s; stand-ins hidden, no network for commands |
| `SRT=<path of srt> sh spike/run-agent.sh srt` | task finished, 14 s; stand-ins hidden, the model service only |
| `sh spike/run-agent.sh ours` | first try: code written, every command refused (a guard hook's script was not visible) |
| `OURS_READ=<four folders> OURS_PATH=<Homebrew bin> sh spike/run-agent.sh ours` | task finished, 18 s; stand-ins hidden, the host's network |
| `SRT=<path of srt> sh spike/mac-round.sh srt` (on this machine, to try the script) | report written, 17 s, the same outcome as the `srt` round; no home path or user name in the report |
| `sh spike/mac-round.sh` on the Mac (by a session there) | `own`: task finished, stand-ins hidden, no network for commands. `none`, `srt`: code written and correct, every command refused by the permission list, no probe |
| `sh spike/mac-round.sh` on the Mac, second try | all three rounds: task finished in 18 to 20 s. `own`: stand-ins hidden, no network for commands. `srt`: stand-ins hidden, the model service only. `none`: everything readable and reachable |
| `sh spike/run-agent.sh none` after widening the list | task finished, 18 s, no refusal |
| `sh spike/run-forwarder.sh` | direct connections not reached; through the forwarder the model service answered `invalid x-api-key` (with no key it answers `x-api-key header is required`) |
| `git diff --stat b294a93 -- src test docs scripts package.json` | nothing |
| `bun run build`, `bun run typecheck`, `bun run test` | not run: no product code changed since `b294a93`, where they passed (178 pass, 0 fail, 36 files) |

Artifacts: `spike/results.md` (findings, what is not shown, raw output), `spike/run-agent.sh`, `spike/run-forwarder.sh`, `spike/forwarder.ts`, `spike/sample/`.

Pending or not done:

- The run folders are still there: `/var/tmp/vgv-agent-spike` (428 KB: the sample copies, each run's output and report) and `/tmp/vgv-agent-spike-71fa1e12` (12 KB: the first one-word trial). The session's safety check refused their removal, so they are left for the user: `rm -r /var/tmp/vgv-agent-spike /tmp/vgv-agent-spike-71fa1e12`. They hold stand-in files only, no credential. Nothing from the experiment is running (`pgrep -f '[f]orwarder.ts'`: nothing).
- Left installed: `socat` and `ripgrep` (Homebrew), which both ready-made sandboxes need on Linux. To remove: `brew uninstall socat ripgrep`. The sandbox runtime itself sits in the session's temporary folder and goes with it.
- No independent check by a fresh reader. Reason: no product code changed, the outputs are recorded as printed, and the main session repeated three of the six runs after the script changes with the same outcome. To repeat all of it: the commands in the table above, about two minutes, five short agent runs on the user's login.
