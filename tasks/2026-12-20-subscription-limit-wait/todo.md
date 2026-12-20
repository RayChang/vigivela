# An order outlasts a used-up subscription limit

Item 26 of `tasks/open-items.md`. The user asked on 2026-12-20 what happens at the five-hour and the weekly limit, and agreed ("好") that this is specified before the improvement plan goes on. The specification is [spec.md](spec.md).

Branch `bugfix/subscription-limit-wait`, from `develop` `bfce2e7`.

## Checklist

- [x] The fault shown with a stand-in
- [x] A first text of the specification
- [x] The quoted lines of the official pages read again at their source (2026-12-21): the pages on errors, on authentication, and the Agent SDK's TypeScript page. The event with the exact time is documented, against what the first text said; section 3 now takes the time from it
- [ ] A fresh reader checks it against the design and the code; every finding answered
- [x] The user's answer to section 9 (2026-12-20: wait, ask nobody)
- [ ] The user's agreement to S1, S2 and S3
- [ ] The trial at the real limit (section 6), when the limit is next reached
- [ ] Slice 1: a call that met the limit uses no attempt
- [ ] Slice 2: the wait ends when the limit does
- [ ] Slice 3: `vigivela login` and `vigivela logout`
- [ ] The knowledge base: `kb/wiki/decisions/claude-code-executor.md` ("What stays open")
- [ ] A verifier in a fresh context for each slice; the whole suite on Linux and on a Mac
- [ ] Ask before merging

## Working notes

- **How the fault was shown.** Scripted executor, proposal with `maxAttempts` 3, work that answers `unavailable`/`quota` three times and then delivers. Policy `resume: auto` with `resumeFirstDelaySeconds` 0.2: attempts `unavailable` three times, three events `resumed`, then `blocked`/`limit_reached` with `fail` and `cancel`; `retry` refused with `decision_not_pending`. Without a policy and three retries by a person: the same end. At intake: seven calls, then a person with `retry`, which went on.
- **Where the code is.** `attemptsUsed` and `remainingLimits` in `src/engine/claims.ts`; `mayResume` and `resumePlan` in `src/engine/ladder.ts`; `waitOnExecutor`, `resumesMade` and the arming of retries in `src/engine/engine.ts`; `failedResult` in `src/executor/claude-code.ts`; the words for the owner in `src/service/handlers.ts`.
- **Another account (2026-12-20).** The first proposal was a question in `setup`. The user proposed `login` and `logout` instead, with `login` replacing whatever is there; taken as it is, because a change of account is then one command with one place in the code, and setup uses the same step. No earlier decision speaks against it: `tasks/2026-12-14-machine-setup/design.md` has the owner sign in through the agent's own command, and that stays.
- **The program's own waiting (2026-12-21, read).** `walledEnvironment` (`src/engine/wall.ts`) passes on only variables it names, and `CLAUDE_CODE_RETRY_WATCHDOG` is not among them. Not looked at: a project that chose to work without a wall. Acceptance 9 settles both.
- **Assumption.** A time without a date means the next such moment. Falsified by a retry that meets the limit again at that time: it costs no tokens and brings a new time.

## Follow-ups

- The evaluator and the resolver at the limit (section 4): wait like the work, instead of giving the decision to a person.

## Results

(to be written)
