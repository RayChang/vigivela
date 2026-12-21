---
title: Claude Code roles lessons
summary: Pitfalls found while letting Claude Code play the resolver, the arbiter and the evaluator, each with its signal and a tripwire.
category: lessons
tags: [lessons, claude-code, containment, testing, delegation]
status: seedling
sources: [tasks/2026-12-16-claude-code-roles/todo.md, tasks/2026-12-16-claude-code-roles/design.md, tasks/2026-12-16-claude-code-roles/dispatch.md, tasks/2026-12-17-live-subscription-runs/todo.md, tasks/2026-12-20-stop-call-at-start/todo.md, tasks/2026-12-21-work-copy-leftovers/todo.md]
created: 2026-12-16
updated: 2026-12-21
---

# Claude Code roles lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-16-claude-code-roles/todo.md`; the design is `tasks/2026-12-16-claude-code-roles/design.md`. The decisions are on [[decisions/judging-roles]]. The code was written by workers on a smaller model, each task checked by a fresh verifier.

## The evaluator's commands could read a hidden file from the repository's history

- **Failure mode.** The evaluator's commands ran in the project itself, read-only, with the hidden paths of the checks kept out of the view. The project's `.git` was in the view, so a command such as `git show HEAD:<hidden file>` printed a hidden file that had been committed, and everything the evaluator writes reaches the worker.
- **Signal.** The fresh reader's check of the design against the code, then a drill on the model API route that went red with "git printed the committed hidden file".
- **Tripwire.** The evaluator's commands run in a copy made as a work copy is made, without `.git`, and the drill stays in `test/integration/drill-model-roles.test.ts`. The other stores of committed files (`.hg`, `.jj`, `.svn`) are left out with it since 2026-12-21 (`NOT_COPIED`, `src/engine/workcopy.ts`); the unit tests of the work copy and of the view went red for each before the change.

## A canary run counted the usage of one judge call only

- **Failure mode.** A canary run replays each case in two variants, each a judge call, but the run's usage kept only what the last call reported, because the calls shared one usage key. The day's ceiling then undercounted what canaries spent.
- **Signal.** The fresh reader's second round (usage IDs in canary runs), confirmed by reading `engine.ts` and `model-api.ts` side by side, then a drill whose known tokens came out `[2240,0]` against `[4480,0]`.
- **Tripwire.** Every role call carries its own role call ID and the usage ID is built from it (`<executor>:<purpose>:<role call ID>:<n>`); the drill compares the run's total with the sum of its calls.

## A role's tools still worked after the call that got them had ended

- **Failure mode.** The tools given to a role call (`spawn`, `run`, the copy) were closures over the engine's state, not bound to the call. An adapter that kept them past its answer could start a process or run a command that nobody recorded as part of a call, in a copy that was being removed.
- **Signal.** The verifier of task 2 read it from the code; no drill could show it because the stand-in never kept a tool.
- **Tripwire.** The tools carry their call's signal and an "ended" mark, and refuse after it ("The call has ended: no process can start."). The scripted executor's `lateSpawn` and `lateRun` keep a tool past the answer, and the drills in `test/integration/drill-role-process.test.ts` went red before the fix.

## A command still running at the end of a judge call outlived it

- **Failure mode.** Ending a judge call removed its copy but did not stop an evaluator's command still in flight; the command ran on in a deleted directory until its own time limit.
- **Signal.** The verifier of task 2b, from the code, as a question about what happens to a `run` that the answer does not wait for.
- **Tripwire.** `dispose` stops commands in flight and waits for them before it removes the copy, and records them as stopped; a drill on both walls ends a call while a command runs and checks that no process and no copy remain. Since 2026-12-21 the copy also goes when the process is gone and the record of its end fails (`end` of `homeSpawn` decides by `children`, not by where a throw came from); the drill with the test fault `role_process_end_error` went red before the change.

## A wait in a test helper hid a gap of the wall

- **Failure mode.** The scripted executor waits 1.5 s after starting a role's process before it answers. Under the sandbox runtime on Linux the runtime starts bwrap with `--new-session`, so the recorded process group holds only the outer bwrap; a stop within about a second of the start can leave the inner program running. The drills passed because of the wait, not because the stop is safe.
- **Signal.** The implementer of task 2 explained the wait in its report; its verifier read the runtime's code and confirmed the gap.
- **Tripwire.** A wait added to a test helper is reported with its reason and read as a possible mask. The gap is an open item of the task file, with a drill that stops a call at once under the runtime, red first, before it is fixed; the bubblewrap wall has no `--new-session`.
- **Mended** (2026-12-20). The wall takes `--new-session` out of the runtime's command, and the waits are gone. The same had been decided for the bubblewrap wall on 2026-12-12 and was not carried over when the runtime became the default: when one mechanism takes another's place, the decisions recorded for the first are read against the second (`tasks/2026-12-20-stop-call-at-start/todo.md`).

## A check of the design against itself missed what a fresh reader found

- **Failure mode.** The design had been read over by the session that wrote it and still drifted from the decision and the specification: a reader in a fresh context found drift in the first draft and again in the revision, among it the two real gaps above (the `.git` view and the canary usage) and wording that said more than the decision the user had made.
- **Signal.** Two rounds of a read-only reader given the design, the specification, the earlier stage's records and the code, not the author's view ("drift found" both times; "The check against the design" at the end of the design).
- **Tripwire.** A design that leads to code is read by a fresh reader against the decision's own words and the code before the dispatch table is shown; each point is answered in the design, not only in the conversation.

## A test of whether a process runs read a directory a Mac does not have

- **Failure mode.** The role process drills asked `/proc` whether a process ran. A Mac has no `/proc`, so every process looked ended there: the drills that a process runs failed, and the ones that a process is gone passed without looking.
- **Signal.** The whole suite on the user's Mac: three drills of the sandbox runtime failed the same way, and the Mac's Claude traced them to the helper.
- **Tripwire.** The helper asks `ps -o stat= -p <pid>`, which both systems have. A new helper that reads `/proc` gets a Mac branch or a skip with its reason.

## A drill passed alone and failed in every whole suite, because the runner lengthened PATH

- **Failure mode.** On a Mac the evaluator drill prints the walled command's environment compressed on one line, which must fit in the 2000 characters of output the service keeps. The service's PATH is the test runner's, and `bun run test` adds `node_modules/.bin` of the checkout and of every directory above it (915 to 1243 characters on the user's Mac). The line no longer fit, and the drill failed in all three whole suites while it passed alone every time.
- **Signal.** The same test failing in every whole suite, including one with the machine awake, and passing alone; then the Mac's Claude ran it alone with PATH lengthened the way `bun run` does and saw the same failure.
- **Tripwire.** The drill prints PATH by its length. A test that passes alone and fails in the whole suite is run alone with the whole suite's environment (`bun run` adds to PATH) before anything else is suspected.

## A suite on a Mac that was asleep counted sleep as failures

- **Failure mode.** Two whole suites on the Mac took 74 and 55 minutes with 40 and 41 sleeps, and timed out in a dozen places. The second ran under `caffeinate -i`, which does not keep awake a Mac that is already asleep and running only in its dark wakes.
- **Signal.** Every failing file passed when run alone with the Mac awake, but two that were real faults (the two lessons above); `pmset` logged the sleeps.
- **Tripwire.** A suite on the Mac runs under `caffeinate -is` (on mains power), and a failure is run alone before it counts.

## A live run's time and use were estimated far too high

- **Failure mode.** Round 2 of step 5 of the first version (every role once, then a canary run, on Claude Code on a subscription) was estimated at 1.5 to 2 hours and 0.6 to 1 million tokens, from a guess of how long one run of Claude Code takes and a multiple of trial 3's 38787-token order. It took four minutes and about 470 thousand tokens on each machine. A plan built on the estimate kept the user waiting for a run that was long over, and the third round's spacing was told as a working time rather than as the time the token needed to run out.
- **Signal.** The record of round 2 (`tasks/2026-12-17-live-subscription-runs/live/round2-linux.json`): five orders between 36 and 64 seconds each, 69 to 136 thousand tokens each with the cached input counted; a small order with the evaluator's two calls is about 60 to 80 thousand tokens and under a minute.
- **Tripwire.** An estimate of a live run starts from the per-order figures of the last record of the same kind (its `usage.byPhase` and the times of its runs), not from a guess, and says which part is waiting (a spacing between rounds) and which is work.

## The evaluator declined to judge one order in ten

- **Failure mode.** In round 3 of step 5, the Mac's fifth order, the evaluator ran three commands of its own on the delivered file and then said `cannot_judge` on a criterion it had passed in the nine orders before, so the service concluded `escalate` at `accept`. In shadow the person approved; under `auto` the order would have waited for a person. A drill that counted only passes would have read it as a pass or a failure.
- **Signal.** The drill's line "the evaluator's pass ... cites a run the service recorded" said `not brought about` (no pass to check) and the record kept `said: cannot_judge`.
- **Tripwire.** The drill reports a missing pass as `not brought about` (criterion 10 of the task), never as a pass, and the judgment `cannot_judge` stays an escalation to a person in the engine: the safe way for the evaluator to fail. How often it happens on real work is for the Acme pilot to show.

## See Also

- [[decisions/judging-roles]]
- [[lessons/judging-roles]]
- [[decisions/claude-code-executor]]
