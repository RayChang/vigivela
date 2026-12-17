---
title: Claude Code login renewal lessons
summary: Pitfalls found while having Claude Code renew a login of Vigivela's own before each walled run, with the hold and setup's sign-in, each with its signal and a tripwire.
category: lessons
tags: [lessons, claude-code, login, containment, testing, delegation]
status: seedling
sources: [tasks/2026-12-17-claude-login-renewal/todo.md, tasks/2026-12-17-claude-login-renewal/design.md, tasks/2026-12-17-claude-login-renewal/dispatch.md]
created: 2026-12-17
updated: 2026-12-17
---

# Claude Code login renewal lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-17-claude-login-renewal/todo.md`; the design is `tasks/2026-12-17-claude-login-renewal/design.md`. The decisions are on [[decisions/claude-code-executor]]. The code was written by workers on a smaller model, each task checked by a fresh verifier.

## A verifier that ran only the listed files missed a stale drill

- **Failure mode.** Task 4 added the usage phase `renewal` to a public list. A drill elsewhere expected the old eight phases and went red. Task 4's verifier ran only the files named in its brief and passed it.
- **Signal.** The next task's verifier ran the rest of the integration suite and named the failure as task 4's.
- **Tripwire.** A brief whose change touches a public list, a record shape or an event table has its verifier run the whole integration suite, in parts if one run is too long.

## A hold met in a role call left nothing to retry

- **Failure mode.** The evaluator's and resolver's paths turned an `unavailable` answer into "could not be asked". A hold met there lost its mark, so the order did not wait, and a person had no block to retry that would lift the hold.
- **Signal.** The verifier read every path that receives `unavailable`, not only the two the drills reached (intake and work).
- **Tripwire.** Drills in `test/integration/drill-claude-login-renewal.test.ts` meet the hold in the review of the draft, a judgment at accept and the resolver's call. Each checks the `billing_hold` block, and that a person's retry lifts the hold and the call is made again.

## Setup's sign-in was conditioned on the wall, against D11

- **Failure mode.** The worker started the sign-in only behind a wall and only for a missing login file. D11 says Vigivela's own login is used with the wall on or off. A login that had ended, with its file still there, got no sign-in from setup, while the order's message sent the owner to setup. The loop's own remedy named setup too.
- **Signal.** The main session read the worker's "open" items against the design before sending the task to a verifier.
- **Tripwire.**
  - Drills in `test/integration/setup.test.ts`: the sign-in with the wall off, and a login whose file is there while the program says it is not logged in.
  - Briefs quote the decision that governs each condition the worker must write.

## A command that changes nothing created a directory

- **Failure mode.** Doctor and the read request `login.show` called the login check, which creates the enclosing directory when it is missing. Doctor's contract is that it changes nothing.
- **Signal.** The worker named it as an open item; the main session held it against the specification's sentence.
- **Tripwire.**
  - `checkClaudeLogin` takes `create: false`, which doctor and `login.show` pass.
  - A drill runs doctor against a missing enclosing directory and finds it still missing.

## A worker's timers kept sending its report again

- **Failure mode.** A worker left sleep timers running after it reported. Each one that ended re-sent the same report, so the main session saw "finished" four times.
- **Signal.** Repeated hand-backs that each said "this was only a timer".
- **Tripwire.** Briefs forbid leaving timers or monitors running. A worker that keeps re-sending is stopped by its own task ID, and what it changed stays in place.

## See also

- [[decisions/claude-code-executor]]
- [[decisions/sandbox-runtime-wall]]
- [[lessons/mac-wall]]
- [[lessons/claude-code-roles]]
