---
title: The model API as a project's executor
summary: The service calls the model itself, outside the wall, and carries out each thing the model asks for through its own checks; the key is a reference read at each call from where its owner keeps it, who pays includes the address the service calls, and an authorization does not carry over from one executor to another.
category: decisions
tags: [decisions, executors, billing, containment, secrets]
status: seedling
sources: [tasks/2026-12-12-real-executors/todo.md, docs/vigivela-implementation-spec.md, tasks/2026-12-19-usage-record/spec.md, tasks/2026-12-20-model-api-cost-limits/spec.md]
created: 2026-12-13
updated: 2026-12-30
---

# The model API as a project's executor

The third slice of stage 4 ([[decisions/autonomous-delivery]]), built on 2026-12-13, adds a second executor beside the coding agent ([[decisions/claude-code-executor]]); the fourth drills what follows from having two. The task file `tasks/2026-12-12-real-executors/todo.md` holds each decision with its number (S29 to S56).

## The service runs the conversation

The route is the provider's Messages API with a loop the service runs, through the provider's own client. The service sends a request, carries out each tool action the model asks for, sends the results back, and ends at the model's answer. Why: the user decided that the model key never enters the wall, so the model calls are made outside it and what the model asks for is done by the service. Every write is decided by the rules for a write at the moment the model asks, every request is recorded when it returns, and the service can stop between two requests. Rejected: an agent hosted by the provider, which runs the loop and the tools on the provider's side.

## Four tools, no command

The model has `list_files` and `read_file` at intake, and those with `write_file` and `compare_files` for the work. Its answer has the shape the coding agent's has, as structured output. No tool runs a command the model writes: what a command would be for is done by the service, which runs the registered checks on what was delivered. A command tool needs a time limit of its own and the rule that it is offered only where a wall is in force; it is a follow-up.

> **Status: Outdated** (2026-12-30) — was: four tools, none of which has a check run; now: the worker also has `run_check`, which runs an accepted check by name (0.6.0, [[decisions/worker-runs-checks]]), and the evaluator can have commands run behind the wall where the policy allows it (stage 5, [[decisions/judging-roles]]). The worker still cannot run a command it writes itself.

The model reads the project through the service, which shows what a work copy would hold and no more, so a link in the project cannot send a file of the user to the provider. The comparison is the machine's `diff`, started by the service behind the wall, and the service writes its output at the path the model named. The model does not retype a difference: one that passed through a model is no longer the tool's output.

## The key is a reference

The key is named `<store>:<name>` and read at each call from where its owner keeps it ([[decisions/key-stores]]). The value is held in memory for the call and reaches the model service in one header; it is in no record, log, message, argument or variable of a process. The provider's client is given the key and the address explicitly and is kept apart from the variables it would otherwise read, because one of them replaces the key and another logs every request ([[lessons/real-executors]]).

Who pays is `api_key:<reference>`, with `@<host>` when the service is told to call another address than the provider's own. Where the key is sent is part of who pays. The owner agrees to that source when choosing, and each call compares, as for the coding agent. Rejected: falling back to a key, a token or a login found in the environment, which is the silent fallback the plan forbids.

## What the model sends is read strictly

A tool call's input is read from the text the model service sent, as one whole JSON object, and its fields are checked. The provider's client reads that text leniently: input cut off in the middle came back as an object with less in it and no error. Input that is anything else is not acted on, and the model is told what it sent. A declined turn and a turn cut off at the output ceiling are failed calls, and nothing that turn asked for is done.

## Limits and usage

One usage record for each request, made when it returns, so a call that is cut short keeps what it spent. A request whose answer could not be read is recorded as unmeasured, which makes the order's total unknown instead of too low. Every call of an order stops when its requests have used what was left of the order's token limit, at 50 requests (12 for a role, one for the arbiter), and at its time limit. The limit is looked at before each request, so a call can pass it by one request at most.

Since 2026-12-20 the limit holds for the intake and the evaluator too. Before an approval it is the one the proposal will carry: the draft's, or the one the executor was chosen with. It reaches the call beside the request, with the tools, because the digest of a role's request is evidence of what was asked, and because a judgment must not depend on what it costs. Only an adapter that names the limits it was chosen with is held to one before an approval, so Claude Code is not. The user had set token limits aside on 2026-12-19, since tokens of different models do not cost the same, and agreed to this on 2026-12-20: what is left is worked out in one function (`leftOf` in `src/engine/claims.ts`), where a limit weighted by price can take its place.

## A request is sent once

Since 2026-12-20 the service alone decides whether a request is made again. The provider's client is made without retries of its own, and every request has a connection of its own, because Bun's `fetch` can send one again by itself on a kept connection. A turn is sent three times at most. Where a request was sent and no whole answer came, it is on record with an unknown size before the turn is asked for again: it may have been paid for. Where no connection was made, or the provider refused for the moment, it is asked for again after the wait the provider names, and no record is made. Why ask again at all: a call that ends begins its conversation anew, which costs every turn made so far. What the two kinds are, and what is only assumed about refusals with a status of 500 and above, is in `tasks/2026-12-20-model-api-cost-limits/spec.md`, section 2.

Since 2026-12-19 a request under way when the time limit or the service ends the call also leaves a record of unknown size. Each record names the models that answered, from the attempts the provider lists; where a fallback took over and an attempt has no name, the models are unknown and not guessed. What a record holds is on [[decisions/engine-and-acceptance]].

## More than one executor on a machine

With a second executor (and since 0.2.0 a third, Codex CLI), the owner can change who works a project while orders are under way. An authorization names the executor it was given for. An order authorized for one is not started while another is chosen: it stays queued, says why, and goes on by itself when its executor is chosen again. An order that has no authorization yet goes on with the executor chosen now. Why: with another executor someone else may pay, and the plan says a change of billing source needs authorization. When the agent's quota is used up, nothing falls back to the model API: the order waits, and the key is not even read. Rejected for now: a decision that authorizes the same agreement again for the new executor; the owner cancels and submits again.

A call that a restart finds cut short is recorded as one call of unknown size. The agent reports what it used only when it ends, and a request to the model that had not returned reported nothing, so without the record an order's total would be a sum that leaves a paid call out.

## Not decided here

Where the key is kept was decided afterwards: [[decisions/key-stores]]. The live check of the route spends on the owner's key. It was run on 2026-12-14 with a key the owner had put into a key file: one small order to a closed order, 7 requests, all measured (`tasks/2026-12-12-real-executors/todo.md`, "The live check of the model API").

## See also

- [[decisions/claude-code-executor]]
- [[decisions/sandbox-runtime-wall]]
- [[decisions/key-stores]]
- [[lessons/real-executors]]
