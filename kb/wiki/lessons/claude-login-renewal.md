---
title: Claude Code login renewal lessons
summary: Pitfalls found while having Claude Code renew a login of Vigivela's own before each walled run, with the hold and setup's sign-in, each with its signal and a tripwire.
category: lessons
tags: [lessons, claude-code, login, containment, testing, delegation]
status: seedling
sources: [tasks/2026-12-17-claude-login-renewal/todo.md, tasks/2026-12-17-claude-login-renewal/design.md, tasks/2026-12-17-claude-login-renewal/dispatch.md, tasks/2026-12-17-live-subscription-runs/todo.md]
created: 2026-12-17
updated: 2026-12-30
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

## The Mac's test helper gave every drill a login

- **Failure mode.** On a Mac the stand-in's helper wrote a made-up login of Vigivela's own for every drill. On a Mac the wall shows the agent its login only as a file, so most drills need one there. But the drills of a missing login, of setup's sign-in and of `login.show` then found a login present, and nine tests failed on the Mac only. The helper also resolved a doctor drill's relative login directory against the test's working directory, and wrote a file into the checkout.
- **Signal.** The Mac's run of the whole suite, before merge. Every verifier had passed the tasks on Linux and read the Mac branches without running them.
- **Tripwire.**
  - The helper (`test/helpers/claude.ts`) makes that login only where the drill neither keeps the login itself (`tokens`) nor asks for none (`login: 'none'`), and only at an absolute path.
  - The Mac's whole suite runs before a merge whenever a change touches what the Mac branch of a helper does.

## On a Mac a login outside the home cannot be written beside

- **Failure mode.** The Mac wall moves an inherited variable that names a directory of the service's home (here `CLAUDE_CONFIG_DIR`) into the process's own home. It links the needed files there, and the process may write beside them. A directory outside the home is not moved, and the wall shows only the login file where it is. So the agent can neither list nor write the directory around it.
- **Who it reaches.** The real program writes files beside its login on every call (trial 4: `.claude.json`, `backups/`, `sessions/` and others), and what it does when it cannot is untried. The default place (`~/.local/state/vigivela-claude/login`) lies in the home and is not affected. A state directory, or `VIGIVELA_CLAUDE_LOGIN_DIR`, outside the home is.
- **Signal.** The same Mac run. The Claude Code drill keeps the login outside the test's home, and its check that the agent may write beside the login failed. A check before it had hidden this until the helper was fixed.
- **Tripwire.** The drill (`test/integration/drill-claude-code.test.ts`) states the Mac's behaviour, `ownWritable` false, and names open item 3 of the task file. Closing that item turns the drill's Mac branch back to `true`.

## A worker's timers kept sending its report again

- **Failure mode.** A worker left sleep timers running after it reported. Each one that ended re-sent the same report, so the main session saw "finished" four times.
- **Signal.** Repeated hand-backs that each said "this was only a timer".
- **Tripwire.** Briefs forbid leaving timers or monitors running. A worker that keeps re-sending is stopped by its own task ID, and what it changed stays in place.

## How long the access token lives was not known, so a natural run-out was waited for

- **Failure mode.** The plan of trial 4 scheduled its natural B2 twelve hours after a renewal, to be sure the access token had run out by itself, and the drills of the hand-made expiry could not say how long a real one lasts. Waiting for the run-out cost a day of the plan.
- **Signal.** The live runs of step 5 of the first version (`tasks/2026-12-17-live-subscription-runs/todo.md`) saw it four times without trying: a token was still `current` six hours after its renewal and had run out twelve hours after, every time, and one ran out within 9.6 hours. So it lives between 6 and 9.6 hours. The renewal before every run took about 0.7 s and no tokens when the token was current, and about 1.2 to 1.6 s when it renewed.
- **Tripwire.** The day-long drill (`scripts/live-roles.ts --rounds 5 --every 6h`) has the check "at least one renewal after the first round ended renewed", and its record keeps each renewal's time and outcome, so a change in the token's life shows there.

## A Ctrl+C seen a moment too late left the login reserved

- **Failure mode.** The terminal sends Ctrl+C to `vigivela login` and to the program's own sign-in alike. On a busy machine the command saw the sign-in end first, gave the reservation up as "did not finish", and the late signal found nothing to give up, said "Nothing was changed" and ended the command before the service had the cancel.
- **Signal.** One failure in a whole run under load. The cause was read from the code; the race itself was not reproduced, its extreme was.
- **Tripwire.** A reservation is given up once, and whoever asks second waits for the first answer (`giveUpOnce`, `src/cli/login.ts`; `test/unit/login-exchange.test.ts`). A sign-in ended by the signal is a break-off, whichever is seen first.

## See also

- [[decisions/claude-code-executor]]
- [[decisions/sandbox-runtime-wall]]
- [[lessons/mac-wall]]
- [[lessons/claude-code-roles]]
