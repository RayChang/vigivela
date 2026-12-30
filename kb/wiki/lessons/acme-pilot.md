---
title: Acme pilot lessons
summary: Pitfalls found while running the first version's pilot order on a copy of Acme, each with its signal and a tripwire.
category: lessons
tags: [lessons, pilot, acceptance, claude-code]
status: seedling
sources: [tasks/2026-12-19-acme-pilot/todo.md, tasks/2026-12-19-answer-shape-recovery/todo.md, tasks/2026-12-20-plain-order-status/todo.md]
created: 2026-12-19
updated: 2026-12-30
---

# Acme pilot lessons

Step 6 of the first version: one order on a copy of Acme taken before a bug's historic fix, run on Claude Code on a subscription behind the wall, closed `succeeded` with two deliveries. The order's figures and the comparison with the historic fix are in `tasks/2026-12-19-acme-pilot/todo.md`.

## Tool checks accepted a switcher that the phone showed still broken

- **Failure mode.** Intake drafted criteria for focus after a touch and left out the layout once the keyboard is open. The first delivery passed every tool check and the unit suite. On the iPhone, tapping the search field made Safari zoom the page and crop the sheet, because the field's text was 14 px.
- **Signal.** The person's phone check (criterion H), recorded and sent back with `vigivela return`.
- **Tripwire.** An order that changes something used on a phone keeps a person's check on a real device. Its steps include tapping every text field the change touches. A pass on tool checks alone is not taken as done for such an order.

## A replayed bug's fix was nearly proposed to the product

- **Failure mode.** The pilot ran on a copy taken before Acme's own fix, so as to replay a known bug. After the close the main session proposed a pull request of the delivered files into Acme, and the user agreed. Acme's `develop` had held its own fix of the same files for eight days.
- **Signal.** Before making the branch, `git diff <copy base> origin/develop -- <delivered files>` showed both files changed. No branch, commit or pull request was made.
- **Tripwire.** Before proposing to bring a pilot's or a replay's result into a project, re-read the pilot's "Where" in its task file, and run `git log <copy base>..origin/<branch> -- <delivered files>`. Any commit there means the result is evidence for the pilot, not a change for the project.

## An answer out of shape cost the attempt, the answer and its usage

- **Failure mode.** After the return, the work call asked for a change that named a registered check by its criterion ID. The service refused the whole answer and dropped the answer and its usage. The order blocked within a minute.
- **Signal.** The order's `executor_error`, with no usage row and no answer kept.
- **Tripwire.** Fixed before the pilot went on: one correction run and the kept answers ([[lessons/real-executors]], [[decisions/claude-code-executor]]). The pilot's last attempt answered in shape, so the pilot did not show the correction run; the live check of 2026-12-19 did (`tasks/2026-12-19-live-usage-check/todo.md`).

## A sentence gave a command that the command line refuses

- **Failure mode.** Where a proposed change waited for the person, the status gave `vigivela cancel <id> --at <n>`. The command asks for a reason, so typing it as shown was a usage error. Two other sentences said only "(or cancel)". The commands of a block's brief are built in one place (`src/engine/ladder.ts`) and were right; these were written out by hand.
- **Signal.** Found by reading every sentence of the status against the command line while rewording them (2026-12-20). The test of that sentence asked only for the words `approve`, `return` and `cancel` in order.
- **Tripwire.** `test/integration/drill-status-words.test.ts`, "every command in a sentence for the person is one the command line takes as it stands": it takes the commands out of the sentence, compares their form, and runs one of them.

## See also

- [[lessons/real-executors]]
- [[lessons/claude-code-roles]]
- [[decisions/claude-code-executor]]
