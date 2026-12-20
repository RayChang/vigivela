# Telling the owner that an order waits for them

Specification of plan item E1 (`tasks/2026-12-18-mechanism-improvements/plan.md`), from finding 1 of the Acme pilot: "execution 569 s, waiting for a person 16 954 s (4 h 43 min)", and the owner learned of a wait only by asking. Written on 2026-12-20. **Agreed on 2026-12-20** ("照這個順序開始，再依之前的三個建議和這次補上的「卡住的工單」把主動通知寫進 docs/ 的正式規格並開始寫程式"): the recommendations of section 9, its fourth included, and the sentences of section 8, which are in `docs/` since then.

## 1. What the owner gets

1. **`vigivela wait [<orderId>]`**, with nothing to set up: it ends when an order needs the owner. `vigivela wait && <any command>` is a notice in any shell.
2. **A mark in `vigivela list`** on the orders that need the owner.
3. **A program of the owner's**, if they want one: `vigivela-notify-<name>`, which the service runs when an order begins to wait for them. Telegram, mail or a desktop alert is a few lines in it. Vigivela has no channel of its own and requires no vendor.

All three only tell. None decides, retries or changes an order.

## 2. When an order waits for the owner

An order waits for the owner when it is **not closed** and its `nextAction.actor` is `person`. This is the sentence the status already shows (`describeState`, `src/service/handlers.ts`), and no second list of states is kept:

| Where the order is | Kind of decision |
|---|---|
| `waiting_for_person` | `answer_question`, `approve_revision`, `approve_change`, `judge_criteria` |
| `blocked` | `resolve_block` |
| `waiting_for_executor`, `waiting_for_retry`, with no retry by the service ahead | `resolve_block` |
| `received`, `draft`, `queued`, with no executor chosen, or authorized for another one | none |

- **Closed orders are left out by name.** A closed order has the actor `person` too ("Read the closure report"). Taken by the actor alone, every finished order would be announced and `vigivela wait` would always end at once.
- Where the service decides or retries by itself, the actor is not the person, so nothing is said. An order that the rules start, or that a resolver is asked about, never passes through a wait for the person: the state is written once, after the rules concluded (`src/engine/engine.ts`, `admitted` in the intake, `clarification_requested`, `waitOnExecutor`).
- **One wait is one order at one state version.** A decision that leads to the next question makes a new version and so a new wait. A wait can also begin with no change of the order: the project's executor is taken away, or a retry the service owed is withdrawn because a policy was accepted or the wall is gone.

## 3. `vigivela wait`

`vigivela wait [<orderId>] [--json]`, in a project, as `list` and `status`.

- Without an ID it ends when one or more open orders of the project wait for the owner, at once if one already does, and prints each of them: the ID, the state and the sentence of the next action, which has the commands.
- With an ID it ends when that order waits for the owner or is closed, at once if it already is, and prints it.
- `--json` prints the existing record of `vigivela list` with only the orders that ended the wait. There is no new record.
- Exit 0 means that an order is printed for the owner to look at. Where nothing is left to wait for, it says so and ends with exit 3, so that `&&` announces nothing: an unknown ID, and, without an ID, no open order at the start or none any more because all closed by themselves. The second needs a new error code (`nothing_to_wait_for`).
- It has no time limit; Ctrl+C ends it. It asks the service every 2 seconds with the requests `list` and `status` use, which only read: no new request, no control token.
- It starts the service if none answers at the beginning, as every command does (and as `VIGIVELA_NO_AUTOSTART` turns off), and **not again later**: it must not undo a `vigivela service stop`. When the service has been gone for 30 seconds it ends with exit 5 and says so. A restart in between is waited out.

## 4. The mark in `vigivela list`

Each line of an order that waits for the owner has `needs you` after its state, and one line under the list says how to go on: `2 orders need you: vigivela status <id> shows what to do.` The JSON is unchanged: `nextAction` is in it already.

## 5. The owner's program

**Named by the machine's owner only.** `vigivela setup --notify <name>` names it, `--notify none` takes it away. It is one more part of the machine settings: kept with who changed it and when, changed only with the control token. A project's files, its policy among them, cannot name one, so a repository that is cloned makes the service run nothing. `<name>` is 1 to 64 lower-case letters, digits and hyphens, beginning with a letter or digit; `none` is not a name.

**Saved only when it works.** Naming it runs it once with a trial notice (`event: "trial"`). When it ends without an error it is saved. When it is not on the `PATH` of the service, ends with an error or runs past its limit, the command says which, exits 1 and the setting stays as it was. A notice that silently does not work would be worse than none.

**How it runs.** As the programs `vigivela-key-<name>` do: by the service, from its `PATH`, in its environment, in the system's temporary directory, outside the wall and every project, without arguments and without a shell, for at most 15 seconds. Two things differ. It gets one JSON object on its standard input, which is then closed. And at its limit, or when the service stops, its whole process group is stopped and not only the program itself, so that a `curl` started by a script does not stay behind. Programs run one after another, a trial among them, beside the work of the orders.

**What it is told.**

```json
{
  "schemaVersion": 1,
  "event": "order_waits",
  "orderId": "ord_0123",
  "project": "acme",
  "state": "waiting_for_person",
  "decision": "judge_criteria",
  "command": "vigivela status ord_0123",
  "text": "An order in acme waits for you: its result is ready for you to judge. See it with: vigivela status ord_0123"
}
```

- `project` is the name of the project's directory, not its path, with control characters taken out (question 2). An ID alone does not say in which of several projects to look.
- `decision` is the kind from section 2, or null. `text` comes from fixed templates, one for each kind and one for each wait without a kind, filled with the project's name and the ID, so that a program can be as short as reading `text` and sending it.
- `command` is always `vigivela status <id>`. It never offers `approve`: what is decided has to be read first, and a message on a telephone is not that.
- **Nothing an AI or the request wrote is in it:** not the question, the request, the goal, the reason of a block or the names of criteria. The program may send it off the machine. The sentence of `nextAction` is left out for this reason: it lists criterion names, which the executor chose.

**What it answers.** Only whether it ended without an error. What it prints is neither used nor kept, since it may hold the owner's token.

**Nothing follows from it.** A program that fails, hangs or is missing changes nothing in the order and holds nothing up. It is not run again by itself for that wait; a program that sends over a network can repeat by itself (`curl --retry`). `vigivela doctor` shows it (section 7).

## 6. Once for each wait, also over a restart

- While a program is named, the service looks at every open order every 5 seconds and when it starts. It does not act on events: a wait can begin in many places (section 2), and a list of them would miss the next one. The cost is a few indexed reads for each open order, and a notice comes at most about 5 seconds late. With no program named it does not look.
- For each wait with no record it writes one and then runs the program. The record is a new table, `notices`: the order, the state version, the program, when it began, when it ended and how (`sent`, `failed`, `timed_out`, `cut_short`), and its process while it runs, so that a service that starts after one that died can stop what was left. One row for an order and a state version, so a wait is told once. A trial has a row too, without an order, for its process; `doctor` does not count it.
- **A restart repeats nothing.** Where the service stopped while the program ran, the record becomes `cut_short` and the program is not run again for that wait; `doctor` shows it.
- A wait that began before the program was named is not told; naming it says how many orders wait now. Those get a record with the outcome `not_told` and no run, which `doctor` does not count. Another program named in place of one leaves no wait out: what its predecessor has not told yet, it tells.
- While the service stops, no notice is begun: such a wait has no record, and the next start tells it.
- A wait that has ended before its turn (the owner decided meanwhile) is not told.
- The records are kept apart from the order's events. The engine counts events to decide, and the report takes its times from them; a notice must not be able to touch either. No request to a role carries one (principle 1 of the plan).

## 7. `doctor`, `setup` and the public records

- `vigivela doctor` says `ok` with the program and when a notice last went through, `attention` when the program is no longer found or the last notice did not go through, and `ok` with "no program is named; `vigivela wait` tells you" otherwise. It is never a `problem`: orders run without it.
- `vigivela setup` asks no new question. Its closing summary has one line for the notices.
- Public records change by addition only, with the same `schemaVersion`: `DoctorFinding.check` gets `notice`, `MachineSettingsView` and the outcome of `setup --json` get the program with who named it, when, and how many orders wait now (`ordersWaiting`), and the request `machine.change` takes it. A trial that does not go through has the new error code `notify_failed` (exit 1). `vigivela list`, `status` and `report` keep their records. One additive migration: the table, and a column of `machine_settings`.

## 8. Sentences of the maintained documents

For `docs/vigivela-implementation-spec.md`, with the user's agreement:

- **S1, command table, a new row:** "`vigivela wait [<id>]` | End when an order of the project waits for its owner, or the named order does or is closed, and print it with the next action. It only reads."
- **S2, command table, the row of `list` and `status`, added:** "The list marks the orders that wait for the owner."
- **S3, the rows of `setup` and `doctor`, added:** "With `--notify <name>` it names the program that tells the owner of a waiting order (see Telling the owner)." and "and, where one is named, the program that tells the owner of a waiting order" in the list of what `doctor` looks at.
- **S4, Setting up a machine, Machine settings, added to what they hold:** "and the program that tells the owner of a waiting order".
- **S5, a new paragraph after Machine settings:** "**Telling the owner.** With `vigivela setup --notify <name>` the service runs the owner's program `vigivela-notify-<name>` once for each wait of an order for its owner, outside the wall and every project, with one JSON object on its standard input: the order's ID, the name of the project's directory, the state, the kind of decision, the command that shows the order, and one sentence made of these. Nothing that an executor or the request wrote is in it. It is saved after a trial run that succeeds. What the program prints is not kept, and its failure or its time limit (15 seconds) changes nothing in the order. A restart repeats no notice. Vigivela has no channel of its own."

The PRD needs no change: R03 already lists "progress checks", and R07 says the state identifies who acts next.

- **S6, an error inside the service** (question 4): in the state table, the row of `blocked`, and a paragraph of its own in Execution and recovery. Section 13 has the particulars.

## 9. Questions for the user

All four were answered as recommended on 2026-12-20.

1. **Both, the command first?** Recommended: yes. The command serves everybody at once; the program is what reaches an owner who is not at the machine.
2. **May the notice have the name of the project's directory?** Recommended: yes. The plan listed only the order's ID, state, kind of decision and command. The name leaves the machine only through the owner's own program, which can leave it out.
3. **Should the program also be told when an order closes without the owner?** Recommended: not now. The plan is about orders that wait; a message for which nothing is to be done makes the others easier to miss. `event` leaves room to add it without changing the record. `vigivela wait <id>` does end when the order closes.
4. **What of an order that stands still because a step failed inside the service?** Today such an error is only written to the service's log and the order still reads as being worked on (`kick`, `src/engine/engine.ts`), so neither the command nor the program would tell of it. Recommended: an error that repeats makes the order wait for the owner as `blocked`, with `retry`, `fail` and `cancel`, and the notice then follows by itself. How often it is tried first, and the sentence for the maintained specification, are written before it is built. It is a change of how an order works, which the plan's item does not have.

## 10. Decided here, with the reason

Beyond the plan's words, each small and each shown to the user with the questions:

- **The trial before saving** (section 5), because a notice that does not work is found out only by waiting in vain.
- **`--notify` as a flag of `vigivela setup`**, since the plan makes it a machine setting and that is where those are changed. No new command.
- **`event` and `text` in the JSON**: the first tells a trial from a notice, the second makes a short program possible.
- **The lines in `doctor` and in the summary of `setup`**, and `needs you` with its closing line in the list.

Left out:

- **No reminder after hours, no quiet hours.** The owner's program can do both.
- **No list of several programs.** One program can call others.
- **No `--timeout` on `wait`.** A shell has ways to end a command, and no case asked for it.
- **No connection held open for `wait`.** A request every 2 seconds on a local socket costs too little to add a new kind of request.

## 11. Acceptance

Each is shown by a test through the built program, with no network, model or real program. "Every wait" is each row of section 2, the four kinds of `waiting_for_person` one by one, and these beginnings: an order submitted with no executor chosen, an executor taken away from an order in each of `draft` and `queued`, a retry withdrawn by accepting a policy.

The command and the list:

1. `wait` ends for every wait with the order's ID and the sentence of its status, and `--json` gives the record of `list` with that order only.
2. `wait` does not end while the order is drafted, worked on, reviewed or to be retried by the service, nor because of a closed order beside it.
3. `wait <id>` ends with 0 when the order closes or is closed. Exit 3: an unknown ID, no open order at the start, and the last open order closing by itself. A service restarted meanwhile is waited out; one that stays stopped gives exit 5, and no service was started.
4. `wait` works with a control token that the service would refuse.
5. `list` marks the orders that wait and no others; `list --json` has the same keys as before.

The program:

6. A stand-in is run once for every wait, with exactly the keys of section 5 and the sentence of its kind; without arguments, in the temporary directory, and its input ends. Two at once run one after the other.
7. A request, question, goal, reason and criterion name with a marked word: the word is in nothing the program got.
8. After a restart none is run again, the one cut short included. A wait older than the naming, and one decided before its turn, are not told; naming says how many wait.
9. A program that fails, one that hangs with a child process, and one that was removed leave the order at the same state version, and it can be decided meanwhile; after 15 seconds no process is left; `doctor` says `attention`, and `ok` in its other two cases.
10. The order's events, its report with its times, and every request to an executor and to a role are the same with a program named as without one.
11. `--notify` with a program that is missing, fails or hangs saves nothing and exits 1. Without the control token the change is refused. A program named in a project's policy file is refused as an unknown part.
12. What the program prints is in no log, record or message.
13. A database of the version before opens with its machine settings kept.

All of it:

14. `bun run build`, `bun run typecheck`, `bun run test`: 0 fail, on Linux and on a Mac.

## 12. Order of building

Three slices, each usable by itself: first sections 2 to 4 (command and mark; only the command line changes), then section 13 (an error inside the service), then sections 5 to 7 (the program; one additive migration). Each is checked by someone who did not write it. The dispatch table follows the user's agreement.

## 13. An order that stands still because of an error inside the service

**Today.** `kick` (`src/engine/engine.ts`) catches what a step raises and writes it to the log. The order keeps its state, so its status goes on saying that it is being worked on, until a restart or another decision starts it again.

**What changes.**

- The first error in a row starts the order again after five seconds. The second one blocks it. A run of the order that ends without an error sets the count back, and an error in another step is that step's first: each step has its own second try. The count is in the memory of the service.
- Two tries and not more, because a try after a call that left no record asks the executor again, which costs. Five seconds, so that something passing (a full disk being cleared, a locked file) need not reach the owner.
- The second try goes the way a restart goes: the workflow continues from its checkpoint, and `recoverExecution` uses an answer on record, settles open writes and counts a call cut short.
- Blocking is one transition by the service: kind and cause `service_error`, commands `retry`, `fail` and `cancel`. The step it resumes at is `intake` for `received` and `draft` (also where the evaluator reviews the draft, as the other blocks there do), `execute` for `queued` and `running`, `review` for `review`. An attempt still open is ended as cut short, with its usage unknown; so is a role's call, and the attempt's work copy is removed. Where a write is not settled, `reconcileIntents` decides first, and its own block (`ambiguous_effect`) stands instead.
- The reason is one sentence of the service: the step in plain words, and the first line of the error, masked and cut at 300 characters. The stack stays in the log.
- An order in a state that waits, or closed, is left alone: it does not stand still. While the service stops, nothing is counted and nothing is blocked.
- Where blocking fails too (the database cannot be written), it is logged, and the order stands still as before. Nothing the service could write would help there.
- A retry the service owes (`resume`) whose start fails is armed once more after five seconds. When that fails too it is withdrawn (`withdrawResume`), and the next action is then a person's.

**Acceptance.** Through the built program, with fault points of the scripted executor's service:

15. An error in intake, in work (once with the answer on record and once before the call) and in review: after the second one the order is `blocked`, its status names the step and has the three commands, and the log has both errors. `vigivela wait` ends for it.
16. An error that comes once does not block: the order goes on and closes, and the executor was not asked again where its answer was on record.
17. After the cause is gone, `retry` takes the order on to its end; `fail` and `cancel` close it. A report written then is complete.
18. An error raised when the order already waits changes nothing, and the decision made then is carried out. A service that is stopped within the five seconds stops at once, and the order goes on after the start.
19. A key and an address in the error's text are masked in the reason, and the text is cut.
20. A retry the service owes that cannot be started twice is the owner's, with the step on the block's record.
