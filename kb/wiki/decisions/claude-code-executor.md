---
title: Claude Code as a project's executor
summary: How the installed Claude Code works a project's orders — chosen per project with an agreed billing source, started once per call with its own customizations off, and never behind a wall that cannot give it its hosts.
category: decisions
tags: [decisions, executors, billing, containment]
status: seedling
sources: [tasks/2026-12-20-subscription-limit-wait/spec.md, tasks/2026-12-12-real-executors/todo.md, docs/vigivela-implementation-spec.md, tasks/2026-12-14-default-wall-and-agent-login/todo.md, tasks/2026-12-17-claude-login-renewal/design.md, tasks/2026-12-17-claude-login-renewal/todo.md, tasks/2026-12-17-live-subscription-runs/todo.md, tasks/2026-12-19-answer-shape-recovery/todo.md, tasks/2026-12-19-usage-record/spec.md, tasks/2026-12-19-live-usage-check/todo.md, tasks/2026-12-19-check-name-pattern/todo.md]
created: 2026-12-13
updated: 2026-12-30
---

# Claude Code as a project's executor

Stage 4 of autonomous delivery ([[decisions/autonomous-delivery]]) connects real executors. Its first slice, built on 2026-12-13, connects the Claude Code installed on the machine. The task file `tasks/2026-12-12-real-executors/todo.md` holds each decision with its number.

## The order of the slices

Claude Code with the wall off comes first, then the new wall engine, then the model API, then the billing and recovery drills. The wall of that time had no network and the agent calls its model itself, so the agent could not run behind it; the wall with a way out came next ([[decisions/sandbox-runtime-wall]]). The largest unknown was whether a real agent fills the product's records in the agreed shape, and that could be learned at once where a person decides every gate. Rejected: building the wall engine first, which would have delayed that answer behind the larger piece of work.

## Who pays is agreed, and checked before every call

The owner chooses the executor by stating the billing source the program reports (`subscription:<plan>` or `api_key:<where the key comes from>`). The choice records it. Before each call the adapter asks the program again; on another source the agent is not started and the order waits for the owner. The service reads only the names that make up the source: no account name, address or organization enters a record, and the login itself is never read or passed on. Since the limit of a subscription is waited out, the field that names the account is read once more, only to make a fingerprint of it with a key kept in the state directory: a change of account ends a limit. Rejected: recording whatever the program reports at the moment of the choice, which would make the choice an agreement to something the owner may not have seen.

## What the agent is given

One process per call (a second where the answer has to be corrected, below), non-interactive, with the request on its standard input and an answer in a shape the adapter supplies, read since 2026-12-21 from a stream of JSON lines. The agent's own customizations are off, so what it knows of the project is what the service selected as context and what it reads there. It has reading tools at intake and reading and editing tools for the work, in the work copy, and no tool that runs a command of its choice. The limits and capabilities of a proposal are the owner's, taken from the choice; the answer's shape has no field for them. A check that runs a command is only ever the name of a registered check.

Why no command tool: with the wall off a command would run as the user with everything the user can reach. Editing tools are held to the working directory by the agent's own rules, and the import brings in only the deliverables whatever was written. Since 0.6.0 there is one tool more, `run_check`: the service runs an accepted check by name behind a wall of its own ([[decisions/worker-runs-checks]]).

## Two reasons more for an executor to be unavailable

`billing` and `confinement` join `login`, `quota`, `not_installed` and `other`. Neither is retried by the service whatever the policy says: who pays and how the service confines are the owner's. A wall that cannot give a process the hosts it names does not start it, and no wall is weakened to fit a process.

## A login of Vigivela's own, renewed before each walled run (2026-12-17)

Behind the wall the agent cannot reach the host where its login is renewed, so a subscription's token ran out within a day (seen on a Mac on 2026-12-15). The user chose to have the unmodified program renew its own login in a narrow wall of its own (`tasks/2026-12-17-claude-login-renewal/`).

- **A separate login (D11).** Claude Code works for Vigivela on a sign-in of its own, in `vigivela-claude/login` beside the state directory, with the wall on or off. The owner's login is never used. Why: the program coordinates renewal by a lock beside its directory, and on Linux the wall cannot let a process create the lock in the owner's home without showing it the home; two refreshes of one single-use refresh token would end the owner's login.
- **The renewal.** Before each walled run on a subscription, the service runs the program with a model name no provider ships (`vigivela-renewal-not-a-model`, D14). The program renews a stale token, then fails with "no such model" and spends nothing. Both hosts are open: with only the renewal host open the program renewed and then never ended (trial 4 on a Mac). The service reads the answer, the login file's time and size, and the program's status. It never opens the file.
- **The hold.** If a renewal ever reaches a model, the program has changed how it treats an unknown name, and every renewal would spend. The service then holds the login until a person retries a held order or runs the try-out, so spending happens once.
- **The sign-in (D15).** Setup starts the provider's own sign-in in the owner's terminal into Vigivela's directory; on a Mac under a `sandbox-exec` profile that closes the keychain, so that the login is kept as a file.

Rejected:
- giving the agent the renewal host, since that host serves every account;
- the owner renewing by hand outside the wall;
- Vigivela storing and refreshing tokens itself, which the provider's terms forbid ("developers may not collect, store, or intermediate Claude.ai credentials or session tokens");
- a vendor's real model name for the call, which a provider might one day answer.

## The first version's live runs (2026-12-18)

Step 5 of the first version ran every role on Claude Code on a subscription, under the basic policy, behind the wall, on Linux and on a Mac, from setup's own sign-in (`tasks/2026-12-17-live-subscription-runs/todo.md`). Round 2: every scenario as foreseen and a clean canary run, 29 of 29 checks on each machine, in about four minutes. Round 3: five orders six hours apart on one service, all succeeded with no sign-in between, the login renewed by itself when the token had run out. The first version's acceptance ("runs fully on a Claude Code subscription") holds on both machines; the Acme pilot was the last step and is done ([[lessons/acme-pilot]]).

## An answer out of shape is asked for once more (2026-12-19)

An answer of intake or work that the service cannot read is no longer a failed call at once. The adapter runs the service's own parser on the converted answer. Where it refuses, the program is started once more in the same call: through the same wall, with no tools, the same schema and what is left of the call's time limit (at most 300 seconds). It is given the answer and the reason, and is asked for the same answer with only that corrected. The corrected answer must keep the first answer's outcome, because a run without context and tools must not turn a `change` into `done`. An answer whose outcome is not one of the step's is not corrected. Every refused answer is kept with the attempt (masked, at most 64 KiB) and shown by `vigivela status`; no judging role is given it. The judging roles have one of their own since then, which may not change a verdict or lift a failed criterion (specification, "The judging roles"); the model API's worker has none. Source: `tasks/2026-12-19-answer-shape-recovery/todo.md`; the lesson is in [[lessons/real-executors]].

**The form of a check's name is in the schema (2026-12-19).** The fault that began this, `check:…` given for a registered check's name, is now stopped earlier: the name in a proposal has a `pattern` with the characters a name may have. The program checks it within the run and asks the model again, five attempts in all by its documentation; five failures end the run with `error_max_structured_output_retries`, a failed call without a correction run and without a kept answer. The correction run stays for what the schema does not say, such as a name of more than 64 characters (the length is left out because the model API may refuse a pattern with a long range) or an empty one (an agent may give it where no name is needed). Seen once with the real program and the whole schema: asked for `check:total`, the agent gave `total`, in one run of 14 390 tokens where the same request had taken two and 20 097. Source: `tasks/2026-12-19-check-name-pattern/todo.md`.

## What a run leaves on record (2026-12-19)

Each run of the program leaves one usage record: for work, for its correction run, for a role's call and for each of the evaluator's two runs. The models, turns, duration and end come from the program's result (`modelUsage`, `num_turns`, `duration_ms`, `subtype`). A subtype that names a limit is read before the mark of an error, so that a run that ended at a limit and is also marked as an error is recorded with its limit. A run that was started and then stopped, or gave no result, leaves a record of unknown size. Seen with the real program on 2026-12-19 (2.1.353, six small runs): the models add up to exactly the call's own count, one model each time; a correction run mended a misnamed check and both runs were on record; `stream-json` with a schema still ends in the checked answer; a `pattern` in the schema is accepted and the model kept to it (`tasks/2026-12-19-live-usage-check/todo.md`). What a record holds and why is on [[decisions/engine-and-acceptance]].

## The limit of a subscription is waited out (2026-12-21)

An order that met the five-hour or the weekly limit used up its attempts within minutes, because every refused call counted, and could not be brought back (`tasks/2026-12-20-subscription-limit-wait/spec.md`). The user decided on 2026-12-20: wait until the limit ends and ask nobody; a change of account is another way a limit ends.

- **The adapter marks the refusal** (`passes`), because it knows that a subscription pays and the engine does not. The spending limit of a key gets no mark: it may need its owner.
- **A refused call is no attempt.** Every reader of the order's attempts has to agree on that; the one that gives a person's one-round permission past a stop condition did not at first, and the permission was lost to a refused try. The rule is one function now (`usesNoAttempt`).
- **The caps of an outage do not apply, two bounds of its own do.** A person decides after eight days of planned waits without one answer, or after three tries in a row that the limit cut off in their middle: each such try begins anew and could use up window after window.
- **Waits are added up as they were planned, rows follow the order of the records.** A machine that slept, or a changed clock, counts for nothing.
- **The judging roles wait at their own step.** The user's decision holds for the whole order. The way the hold on the login already took was no model: it has the draft written again before its review, and it sends the judgment and the resolver to a person. A role's wait therefore returns to the role's step, and a person's retry there asks the role again. Where the role only gives an opinion (`shadow`), nobody waits for it. The arbiter was missing from the first list of roles and was added while building, with the user's word.
- **Rows span attempts and role calls.** They are kept in two tables, so they are put in one line by the time each call began; the calls of one order are made one after the other.
- **The exact time comes from the stream** (2026-12-21, slice 3). The single JSON answer holds no state of the plan's limits; the stream (`stream-json --verbose`) has a `rate_limit_event` whose `rate_limit_info.resetsAt` is the end of the limit, in seconds. Every call but the renewal reads the stream line by line. Of the other lines, since slice 3 of the audit trail (2026-12-22, the owner's decision 5 of 2026-12-21), the agent's own messages and its tools' calls are kept with the call, masked and at most 4 MiB, and of what a tool returned only its size and whether it failed (`src/store/calls.ts`); nothing of them is logged or shown by `status`, and an error without a result quotes standard error only. The engine, not the adapter, judges the time against its own clock (ahead, at most eight days) and writes only a time it took, so a wrong time is never shown; a try made at a given time that is refused again keeps a least distance, so a time that is always wrong cannot make the service spin.
- Rejected: reading the time of the reset from the program's sentence ("resets 1am" names no day under a weekly limit); the program's own waiting, which the wall does not pass on.

## What stays open

- The limit of a subscription is recognised by the program's error status 429. That rests on nine refusals in interactive sessions of one machine (2026-11-18 to 2026-12-13, at the five-hour and the weekly limit) and on one user's report of a run in print mode; Vigivela itself never met it.
- Behind the wall with a way out ([[decisions/sandbox-runtime-wall]]) the agent runs no commands of its own; since 0.6.0 it may have the accepted checks run by name (`src/executor/claude-control.ts`). Its login read-only was solved by the renewal above; that the real program renews behind Vigivela's wall was seen in the five orders six hours apart, above ([[lessons/claude-login-renewal]]).
- With the wall off the agent is started with the service's environment; behind a wall it gets the short list the wall passes on (`src/engine/wall.ts`). With the wall off, a service started from inside a coding-agent session passes that session's variables on; the live run was made without them.
- On a Mac, a login of Vigivela's own outside the service's home cannot be written beside by the agent, because the Mac wall moves only directories of the home into the process's own home ([[lessons/claude-login-renewal]]). The default place is in the home. The ways and the recommendation are open item 3 of `tasks/2026-12-17-claude-login-renewal/todo.md`: the wall moves such a directory too. That changes a rule of the Mac wall, so it waits for the user.

## Open Questions

- **Resolved** (2026-12-17) How a subscription's login stays alive for the agent behind the wall: the unmodified program renews it before each walled run, in a narrow wall of its own, on a login of Vigivela's own — [[decisions/claude-code-executor]] (the section "A login of Vigivela's own, renewed before each walled run"); the trials that found the way are on [[lessons/subscription-login]]

## See also

- [[decisions/worker-runs-checks]]
- [[decisions/autonomous-delivery]]
- [[decisions/sandbox-runtime-wall]]
- [[decisions/model-api-executor]]
- [[integrations/execution-routes]]
- [[lessons/real-executors]]
- [[lessons/claude-login-renewal]]
