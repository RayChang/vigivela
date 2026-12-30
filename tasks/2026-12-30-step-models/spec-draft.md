# Sentences for the specification

Draft of 2026-12-30 for `docs/vigivela-implementation-spec.md`, from `design.md` as agreed. **Not entered yet.** The new section goes at the end of the file, with the number of the version in place of `X.Y.0`. The changed sentences go where the old ones stand. `measure/check_draft.py` tells whether each old sentence is still there, once.

They are entered slice by slice with the code that makes them true, so that the document never tells of something that is not there.

## The new section

### What X.Y.0 built

*Agreed with the user on 2026-12-30. The reasons, the measurements and the known limits are in `tasks/2026-12-30-step-models/design.md`.*

**Both looks at once.** The two looks at a result (see Delivering by itself) begin together, and the review goes on when both have ended. Their commands take turns, one at a time, because two runs of a project's tests can disturb each other. Each then has twice the time limit of a call, since it may have to wait for a command of the other. An order whose agreement limits its tokens keeps one look after the other. So does Codex, whose login serves one call at a time here, and, on a Mac, a project whose page the evaluator may open: the processes there share the machine's ports. At the limit of a subscription the two looks of one review count as one try: refused if either was refused, with the later time where both were; a model that has used up a limit of its own is one that is not to be had, and no refusal. The review is then made anew.

**A model for the planning.** A project may name a model for what settles the work: the draft, the evaluator's review of the draft, the resolver and the arbiter (`vigivela config executor <name> --planning-model <model>`, or the project's settings on the page). Without one they are asked of the usual model, which is the one the owner named with `--model`, else the agent's own default. The first look at a result is always the usual model's. A named model is recorded with each call, and the agent may not put another in its place; at the model API the provider's fallback for a request it declines stays as it is, and the usage names the model that answered. Where it is not to be had, the usual model is asked instead for the rest of the order, the refused call uses no attempt, an event of the order says so (`other_model_ended`), and so does the report. Before Fable is saved where a subscription pays for Claude Code, the command and the page say that it can be billed beyond the plan.

**Which model the second look follows from.** Where the policy names none, it is counted from the strongest model among those that the order's attempts reported. The draft's is left out where the planning has a model of its own. The usual model is added where a lighter one did work, so that a lighter model at work never makes a look weaker.

**More effort first, another model last.** Work begins at medium effort. Each time it comes back, by a failed review or because a person sent the result back, the next attempt is asked one level higher: `high`, `xhigh`, then `max`, which is the last for every agent. When it comes back after that, it goes to the model one tier above the usual one, where the owner allows it (`--stronger-work`), at `high` and up from there by the same levels; else it stays at `max`. Nothing else moves it: not a question, a change of the agreement, a restart, a limit, an error, a secret that was found or another order that changed the same place; only a lighter model's try ends with more than that (see One try). Each attempt keeps its step, which is whose turn it was (the lighter, the usual or the stronger model) and the effort it was asked with. Which model that is follows from the owner's choice and switches as they are when the attempt begins. A step is not taken back within an order, unless the switch is turned off or the stronger model is not to be had: then the usual model goes on at the highest effort it had reached. A level that a model does not have is passed over. A call at `xhigh` or `max` has twice the time limit of a call, and no call has more than that.

**How far an order gets** depends on its attempts and on the rounds of review that the rules allow. The whole way takes five rounds and five attempts, and the policies that ship with Vigivela allow five rounds and six attempts from this version on. The sixth is there for the resolver: when the fifth review has failed and the rules let it be asked (`unblock`), the attempt tries the approach it found, and only then does a person decide. An order that keeps failing the same points stops sooner, at the first such review with no higher step left; the resolver is asked then. A project that accepted an earlier text keeps it, with three rounds, until its owner accepts the new one. Where the choice of executor names no number, an order gets 6 attempts under rules that set `limits.noProgress` to `last_step` and 3 under others, and never more than the accepted admission rules allow; a choice that names one keeps it, and so does every choice made before this version, which did not record whether its number was named. `vigivela policy`, `vigivela doctor` and the settings page say how far an order gets with the numbers in force.

**The work's model may follow the order.** The owner turns this on for a project, with one switch for each direction: a lighter model for clear orders (`--lighter-work`), and a stronger one for large orders and for orders that still come back after `max` (`--stronger-work`). Both are on the page too, and both are off until then. Each draft says of what kind the work is, with a reason (`workKind`):

| Kind | What it is | Worked by |
|---|---|---|
| `clear` | An addition or a repair inside something that exists, with a known cause, an agreed outcome and a named criterion that shows that it holds | With the switch, the model one tier below the usual one at first |
| `usual` | Everything else, whatever is in doubt, and a draft that names no kind | The usual model |
| `large` | A major refactor, a migration, a new architecture | With the switch, the model one tier above the usual one |

The evaluator that reviews the draft may object to the kind, and whoever approves the draft reads it. The usual model works a `clear` order all the same where the named criterion is not settled by an accepted check that runs a command, where the order changes something a check rests on, where its tokens are limited, or where the usual model is not known or has no tier below it that may work. The agent's smallest tier (Haiku, Luna) never does the work.

**Large orders.** The owner is told that an order is large, and that it can be split into a series of smaller ones: by the coding agent that writes orders with `vigivela skill`, before it is placed, and by the draft, whose reason says how. The order does not stop for this. With the switch the stronger model makes every attempt; without it, or where there is no tier above, the order is worked as a usual one. Where the stronger model is not to be had, which a refusal that asks for usage credits is too, the usual one does the work from then on; the refused call uses no attempt, and the order goes on without the `resume` gate. Which model worked stands in what is told. Before the switch is saved for a project that a subscription pays for with Claude Code, the command and the page say that Fable can be billed beyond the plan and that Vigivela cannot tell when. A look by a model weaker than the strongest that worked on the order accepts nothing by itself: where the second look comes to nothing, or only one is made, a person decides, and a point that only the weaker look passed is delivered as not confirmed.

**One try.** The lighter model has one try at an order, at `high`. The try ends when its review fails, when a person sends its result back, when its call ends in an error that is not tried again (a time limit, an answer that cannot be used), when the service ends the call for refused writes, or when the model is not to be had. The usual model then takes over at medium effort, and the order goes on as a usual one; the lighter model is not asked again. The end is an event of the order (`other_model_ended`, with the attempt, its model and the reason), as it is for a stronger model that is not to be had; the one does not close the way to the other. That attempt is not counted against the agreement, and its review counts for no cap: not as a round, and not when two reviews are compared. Everything else leaves the try open: a question, a proposed change, a condition of the agreement to stop, a restart, the limit of a subscription, an outage that is tried again, a login or a payer in the way, a call that never began, and a person's stop.

The switches give the service no right that the rules do not give it. After an error at its work it goes on by itself only where the `resume` gate is `auto` and a wall is in force, and after refused writes a person decides, as without them.

**What is told.** The order's page, `vigivela status` and the report name the kind, its reason, the model that worked and whether its effort was raised. `vigivela numbers` tells the orders of each model apart.

## Changed sentences

Each `-` line is in the document today; the `+` line takes its place.

1. The page (Runtime and ownership)

```diff
- changes later what was answered there and the model and limits of `config executor`, and removes one.
+ changes later what was answered there and the models, the switches for lighter and stronger work and the limits of `config executor`, and removes one.
```

2. `vigivela config` (Project setup and CLI)

```diff
- `--model`, `--max-attempts`, `--max-tokens` and `--call-timeout` set the rest.
+ `--model`, `--planning-model`, `--lighter-work`, `--stronger-work`, `--max-attempts`, `--max-tokens` and `--call-timeout` set the rest. A choice is made whole: what is left out is not carried over from the one before.
```

3. `vigivela numbers` (Project setup and CLI)

```diff
- then each order with what it waited for and what was wrong.
+ then the same for the orders of each model that did the work, where there was more than one, and each order with its model, what it waited for and what was wrong.
```

4. `WorkOrder` (Versioned records)

```diff
- `openQuestions`, `baseline`, optional `impactStudy`.
+ `openQuestions`, `baseline`, optional `impactStudy`, optional `workKind` (`kind`, `reason` and `shownBy`, the criterion that shows that the work holds; a change proposed during the work keeps it).
```

5. The executor of a project (Execution and recovery)

```diff
- A choice records what the owner agreed to: the billing source they saw, the model, for the model API the reference of its key,
+ A choice records what the owner agreed to: the billing source they saw, the model, optionally one for the planning, whether clear orders may be worked by a lighter one, and large orders and those that still come back after `max` by a stronger one, for the model API the reference of its key,
```

6. Unavailable executors (Execution and recovery)

```diff
- the other four are a person's whatever the policy says.
+ the other four are a person's whatever the policy says. A model named for the planning, or a lighter or stronger one for the work, that is not to be had is none of these: the usual model is asked instead.
```

7. Attempts that are not counted (Execution and recovery)

```diff
- A call that ended `unavailable` for its `quota` is not an attempt at the work and uses none of the agreement's.
+ A call that ended `unavailable` for its `quota` is not an attempt at the work and uses none of the agreement's, and neither does the one try of a lighter model once it has ended without a result that passed, nor a call for which another model than the usual one was not to be had.
```

8. Caps (Autonomous delivery)

```diff
- The counters belong to the order.
+ Where the rules set `limits.noProgress` to `last_step`, an order that still has a higher step to take (see More effort first) takes it instead of stopping for `no_progress`; the default is `stop`. The review that ended a lighter model's try is left out of both. The counters belong to the order.
```

9. The retry by the service (Autonomous delivery)

```diff
- A role's refusals stand in the order's row with those of the attempts, and a refused call uses none of the role's runs.
+ A role's refusals stand in the order's row with those of the attempts, the two looks of one review as one, and a refused call uses none of the role's runs.
```

10. The two looks (Delivering by itself, What 0.3.0 built)

```diff
- The second is not told what the first found. The second look is made by the same agent with the model the policy names (`acceptance.secondLookModel`), else one a tier above the one that did the work, else the same model with more effort,
+ The two are made at the same time, or one after the other where the order's tokens are limited, where Codex makes them or, on a Mac, where the evaluator may open the project's page, and neither is told what the other found. The second look is made by the same agent with the model the policy names (`acceptance.secondLookModel`), else one a tier above the one that did the work (the usual model, where a lighter one did it), else the same model one level above the highest effort it worked with in the order (never less than one level above the effort its other calls have, and at most `max`),
```

11. A look that could not be made (Delivering by itself, What 0.3.0 built)

```diff
- Where a look could not be made, the result was seen by one evaluator only, and the request says so at its top.
+ Where a look could not be made, the result was seen by one evaluator only, and the request says so at its top; where that one is weaker than the model that did the work, a person decides instead.
```

12. The request of the model API (Execution and recovery)

```diff
- with thinking the model paces itself, effort `high`, an output ceiling of 64,000 tokens,
+ with thinking the model paces itself, effort `high` (for the work, the effort of its step: see More effort first), an output ceiling of 64,000 tokens,
```

13. The basic policy (Autonomous delivery)

```diff
- admits work anywhere inside the project that needs only `workspace.write` with up to 4 attempts,
+ admits work anywhere inside the project that needs only `workspace.write` with up to 6 attempts, allows five rounds of review and lets an order take every step before it stops for `no_progress` (`limits.reviewRounds` 5 and `limits.noProgress` `last_step`; the texts before X.Y.0 had 4 attempts, three rounds and `stop`, and a project that accepted one keeps it),
```
