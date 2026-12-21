# Open item 6: checks accepted while a review runs

Branch `test/checks-accepted-mid-review`, from `origin/develop` at `58369ba`. Handed over by the Claude Code session on the home server (pane wM:pD) at the owner's request, as the first of three tasks: settle with a drill whether open item 6 is a fault; fix it red first if the specification says what should happen, else change no behaviour and record the choice. Commit in the branch; no push, no merge. No whole suite.

Off limits (other work changes them): `src/service/log-file.ts`, `src/cli/main.ts`, `src/core/test-times.ts`, `test/integration/service.test.ts`, `src/service/login.ts`, `src/cli/login.ts`, `src/core/protocol.ts`, `src/core/contracts.ts`, `src/store/migrations.ts`, `src/service/handlers.ts`, `src/service/server.ts`, `src/service/tryout.ts`, and `src/executor/` except `brief.ts`. None was needed.

## What the code did (read at `58369ba`)

`commandChecksOn` (`src/engine/engine.ts`) read the accepted checks once, `latestCheckSet(...)` before its loop, and held every command criterion of the review against that snapshot (`stillAccepted`). A review runs its commands one after another and a command may run for minutes, so a check the owner changed or removed after the review began was still run by it with the approved command, for every criterion whose turn came later. The same holds for a canary run, which uses the same function. The blind-judge spike's reviewer had read the same thing (`tasks/2026-12-12-blind-judge-spike/spike/data/first/verdicts-sonnet.jsonl`, case c1571).

## Decisions

- **D1. The specification says what should happen, so it is a fault.** `docs/vigivela-implementation-spec.md`, under Acceptance and observation: "A review does not run a frozen command unless the accepted checks still carry the same command under that name; such a criterion is left unverified." The rule is about each command the review runs, so it holds at the moment the command would start, not at the moment the review began. The comment at the code said the same ("The owner's accepted checks decide what may run today: a command the owner has since changed or removed is not run"), and so did the assumption of the task that built it (`tasks/2026-12-12-acceptance-check-hardening/todo.md`: "an owner who changes a check wants no order to run the old command"). Check that would prove this reading wrong: the owner says a review should finish on the checks it began with; then the snapshot comes back, and the drill below shows the difference.
- **D2. The accepted checks are read before each run of a command, the second run of an unstable check included.** One read of the database per run, beside a command that runs for seconds or minutes. A second run that is refused leaves the criterion unverified with the first run as its evidence (`commandVerdict` with a problem), as a review stopped between two runs would. A criterion that shares the run of a check made before the change keeps that verdict: nothing runs again for it.
- **D3. The drill is a new test in `test/integration/drill-command-check.test.ts`, beside "when the accepted checks change, a draft cannot be approved and an approved command is not run".** That test covers a change while the executor works and already has three phases, the last of which proves a closure; a fourth phase would have to give that up. The new one is one order, no role, the wall off as in the rest of the file, and its witness is the file `.runs` that the commands write, independent of what the service records. It waits for conditions only: the first command's line in `.runs`, then the end of the review.

- **D4. A refusal before any run is not shared by name.** Found by the verifier: the first version put a refusal into `ran`, so a later criterion naming the same check reused it, where the code before asked again (`continue`). Kept as before: a refusal before any run is the criterion's own; a verdict with a run (a second run refused included) is shared, as a check runs once however many criteria name it.

## Checklist

- [x] Red: the new drill fails at `58369ba` (`.runs` holds `second-v1`: the changed check ran).
- [x] Fix: read the accepted checks before each run.
- [x] Green: `drill-command-check` 15 pass, 0 fail.
- [x] `bun run typecheck`, `bun test test/unit`, `bun run build`, the drills that run check commands.
- [x] `tasks/open-items.md` row 6; `kb/wiki/decisions/command-checks.md`.
- [x] A fresh verifier.
- [x] Commit in the branch.

## Acceptance

- `bun test --timeout 60000 test/integration/drill-command-check.test.ts` → 0 fail, with "a check the owner changes while a review runs is not run by that review": `.runs` holds `first` only, `check_runs` holds only F's run, the order is blocked with `unverifiable_criteria` naming S, and the review reads F `pass`, S `unverified`.
- `bun run typecheck` → exit 0; `bun test test/unit` → 0 fail; `bun run build` → exit 0.

## Follow-ups

- ~~No drill refuses the second run of an unstable check after a change between its two runs.~~ Done on 2026-12-21, on request of the session in wM:pD (see "The second run of an unstable check" below).

## Results

Starting commit: `58369ba` (`origin/develop`). Worktree `.worktrees/test-checks-accepted-mid-review`, branch `test/checks-accepted-mid-review`. Not pushed, not merged.

### Commits

- `388910b` 🐛 the accepted checks read before each run; the drill.
- The commit after it: a refusal before any run not shared by name (D4).
- Then this file, `tasks/open-items.md` row 6, `kb/wiki/decisions/command-checks.md`, `kb/wiki/log/ray-chang.md`.

### Red before, green after

- `bun test --timeout 60000 test/integration/drill-command-check.test.ts -t "while a review runs"` at `58369ba` plus the drill → 0 pass, 1 fail: `.runs` held `first`, `second-v1`, so the review ran the command of `second` that the owner had replaced while `first` ran. After the fix → 1 pass. A first green run failed on the drill's own mistake (it expected the result `passed`; a review says `pass`), corrected in the drill.

### Checks (on the Mac)

- `bun run typecheck` → exit 0.
- `bun test test/unit` → 603 pass, 10 skip, 0 fail.
- `bun run build` → exit 0.
- `bun test --timeout 60000 test/integration/drill-command-check.test.ts` → 15 pass, 0 fail (after D4 as well).
- `bun test --timeout 60000` on `drill-canaries`, `drill-walls`, `drill-standing-check`, `drill-holdout` → 67 pass, 8 skip, 0 fail (110 s; before D4, which changes only whether a refusal before any run is shared).
- `dispatch-verifier`, fresh context → `VERDICT: PASS` (typecheck, unit 603/0, build, `drill-command-check` with `drill-canaries` 44 pass 0 fail; scope clean; D1 holds). Its one behavioural note became D4; its other is the follow-up above.

### The second run of an unstable check (added 2026-12-21)

Asked by the session in wM:pD, at the owner's request: the cheapest test that shows the accepted checks are read again before the second run of an unstable check changed between its two runs, extending the drill of this task, as a new commit on this branch.

- What: the drill "a check the owner changes while a review runs ..." now holds the review in the first run of an unstable check `twice` (it waits for the file `go`) instead of in `first`; `first` runs before it and passes. While `twice` holds, the owner accepts checks where `twice` and `second` have other commands. Every check the drill had stays (`first` passes, neither command of `second` runs, blocked as `unverifiable_criteria` naming S, S unverified); added: `.runs` is `first`, `twice-v1` (no second run of `twice` by either command), its one run is recorded, the detail names U, U is unverified. No second service: the same drill, one more check.
- Red: with the engine made to look at the accepted checks only before a check's first run (`if (n === 0 && !stillAccepted(...))`), the extended drill fails: `.runs` held `twice-v1` twice. The drill as it was at `c89a627` passes under the same fault, so the extension covers what was left.
- Checks: `bun run typecheck` → exit 0; `bun test test/unit` → 603 pass, 10 skip, 0 fail (no source changed); `bun run build` → exit 0; `bun test --timeout 60000 test/integration/drill-command-check.test.ts` → 15 pass, 0 fail.
- `dispatch-verifier`, fresh context → `VERDICT: PASS`: the same fault fails the drill at its first assertion (`['first', 'twice-v1', 'twice-v1']`), the old drill passes under it, only the drill changed, nothing of it dropped or weakened.
- Commit `669ac5b`, then this file.

### Not done

- No whole suite (as asked); nothing run on Linux.

### Usage limit

Not reached during this task: Claude Code showed no usage limit, warning or reset time.
