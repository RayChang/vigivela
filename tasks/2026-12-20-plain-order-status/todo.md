# The status of an order in the owner's words

Plan item E2 (`tasks/2026-12-18-mechanism-improvements/plan.md`), from finding 2 of the Acme pilot: a running order read "executor: Carry out step execute." The user said "Go" on 2026-12-20.

## What changes

Only the sentences of `nextAction.description`, and of `waiting.detail` where an order has only been received. No field is added, `nextAction.actor` and `waiting.cause` keep their values, and nothing is stored. The maintained specification says that status shows the next action and not in which words, so it needs no change.

| State | Before | After |
|---|---|---|
| received, no executor | intake starts as soon as one is chosen | the work order is drafted as soon as one is chosen |
| received | Start intake with the configured executor. | Have Claude Code draft the work order from the request. |
| draft | Draft the work order from the request and project context. | Claude Code is drafting the work order from the request (attempt 1, started 02:56 UTC, 3 min ago). |
| draft, evaluator | The evaluator reviews the draft contract before work starts. | The evaluator (Claude Code) is reviewing the draft before work starts (started …). |
| queued | Claim the next step and start the executor. | Have Claude Code start on the work. |
| running | Carry out step execute. | Claude Code is working on the order (attempt 1, started …). |
| running, resolver | Carry out step resolve. | The resolver (Claude Code) is working out how the order can go on (started …). |
| running, arbiter | Carry out step arbitrate. | The arbiter (Claude Code) is deciding on the change to the agreement (started …). |
| review | Check every criterion on the submitted artifacts. | Check the result against every criterion. With a judgment under way: The evaluator (Claude Code) is judging it (started …). |
| approve a revision | Review revision 1, then vigivela approve … (or cancel). | Read the work order (revision 1), then start the work with vigivela approve …, or close the order with vigivela cancel … "<reason>" …. |
| judge criteria | … on the tested artifacts | … on the files that were checked |
| waiting for the executor | Restore the executor, then vigivela retry … (or fail or cancel). | Make Claude Code available again, then vigivela retry …, or close the order with vigivela fail … or vigivela cancel …. |

The other sentences were read and stay: they say what to do in plain words and give the command whole.

**A fault found on the way.** Where a change waits for the person, the sentence gave `vigivela cancel <id> --at <n>` without the reason the command asks for, so that typing it as shown was a usage error. It now has the reason.

## Decisions

- **The time is UTC, with how long ago.** Every other time in the status is UTC, and a local time beside them would read as another moment. "3 min ago" needs no conversion.
- **The attempt is the number the rest of the status uses** (the block's "attempt 1", the answers not read): per revision. A role's call has no attempt of the order, so its sentence has only the start.
- **The name is the one `vigivela setup` uses** ("Claude Code", "the model API"), now from one place. Where a sentence tells the person what to choose, the name stays as it is typed (`claude-code`).
- **An attempt or a call counts as under way until its end is recorded.** Between its end and the next state the sentence says who works on the order, without a time.

## Acceptance

1. Each state above shows its sentence through the built program, in `--json` and in the text.
2. While a call is under way the sentence has who, since when, and for the worker which attempt; a second attempt says 2.
3. Every command in a sentence for the person has the form the command line takes.
4. `nextAction.actor`, `waiting.cause` and the keys of the status are as before.
5. `bun run build`, `bun run typecheck`, `bun run test`: 0 fail, on Linux and on a Mac.

## Checklist

- [x] Tests red, then green
- [x] The whole suite on Linux and on a Mac
- [x] A verifier that did not write it
- [ ] Ask before merging

## Results

Started from `develop` `8c8a120`. Branch `feature/plain-order-status`, code in `2815d6e`.

- Red before the code: the new drill, the unit test and the assertions tightened in eight existing files, each for its old sentence (or the missing module). Green after it: 19 tests in those ten files.
- A verifier that did not write it: PASS, no defects. With the attempt left out, with a wrong purpose in one role's sentence, or without the reason in the cancel command, a test failed each time.
- The whole suite at `2815d6e` on 2026-12-20 (`bun run typecheck`, `bun run test` with its build; checkpointer conformance on both: same results as MemorySaver):

| System | Pass | Skip | Fail | Tests | Duration |
|---|---|---|---|---|---|
| Linux | 1225 | 25 | 0 | 1250 in 105 files | 35 min |
| Mac | 1201 | 49 | 0 | 1250 in 105 files | 19 min |

Left as they are, noted by the verifier:

- Where an order waits for an executor and the person has chosen another one meanwhile, the sentence names the one chosen now and not the one that became unavailable (`src/service/handlers.ts`, `waiting_for_executor`). The commands are right either way, and the reason under `waiting` is the stored one.
- For a moment between a start of the service and its recovery, a call cut short by the stop may still read as under way.
- A call of more than a day reads "26 h 5 min ago"; a call's time limit is far below that.

Not done here: the owner is still told nothing without asking (plan item E1), and nothing shows progress within a call (E3).
