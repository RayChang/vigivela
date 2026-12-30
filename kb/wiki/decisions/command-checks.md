---
title: Checks that run a command, standing checks and protected files
summary: The project owner registers commands and accepts them by digest; an executor can only name one. The service runs an accepted command once per review, attaches standing checks by the deliverables, and refuses executor writes to the files a check rests on.
category: decisions
tags: [decisions, acceptance, verification, security]
aliases: ["command check", "standing check", "registered check", "checks.json"]
status: developing
sources: [tasks/2026-12-12-acceptance-check-hardening/todo.md, docs/vigivela-implementation-spec.md, tasks/2026-12-21-checks-accepted-mid-review/todo.md]
created: 2026-12-12
updated: 2026-12-30
---

# Checks that run a command, standing checks and protected files

On 2026-12-12 the user decided six questions (D1–D6 in `tasks/2026-12-12-acceptance-check-hardening/todo.md`) and asked for proposals 4 and 5 of [[decisions/acceptance-hardening]]. This page records what was built and why. The behavior is specified in `docs/vigivela-implementation-spec.md`, "Acceptance and observation".

## Who decides what runs

**Decision (user, D3).** Only the project owner may add a check that runs a command. A criterion names a registered check. An executor's proposal has no field for a command: the adapter reads the name and nothing else, and the service copies the definition from the accepted checks.

**Why:** otherwise the service would run text written by the executor, with the service's own rights.

**Decision (user, D4).** Checks are registered in a file in the project, `.vigivela/checks.json`, and accepted by the owner by digest (`vigivela checks accept --digest`). The service stores the accepted definitions and uses its own copy. A changed file has no effect until its digest is accepted.

**Why a file in the project:** it is versioned and reviewable with the code it checks. **Why a digest:** the owner accepts the bytes they read; a file that changed between reading and accepting is refused (`checks_changed`).

**Decision (implementation).** Acceptance is asked for by itself, never taken along with something else. At first it was its own command only; since 0.7.0 the end of `vigivela init` may ask for it too, in one question of its own that covers the commands on the list ([[decisions/finding-checks]]). The spec says that initialization grants no permission to execute project content; accepting checks is that permission, so it is asked for separately and explicitly. Every accepted set is kept (`project_check_sets`, append-only); the latest is in force. An empty list deregisters every check.

> **Status: Outdated** (2026-12-30) — was: acceptance is never part of `vigivela init`; now: `init` may ask for it at its end, as said above.

**Decision (implementation).** A command runs only when two things agree: the approved revision carries it, and the owner's accepted checks still carry the same command under that name. A review leaves a criterion unverified, without running anything, when they do not. The accepted checks are read when each command would start, not once when the review begins, so a change the owner accepts while a review runs reaches every command of it that has not started (since 2026-12-21; before, a review held to the checks it began with, `tasks/2026-12-21-checks-accepted-mid-review/todo.md`).

**Decision (implementation, after a verifier's finding).** A draft is held to more than a running revision. It can be approved only when each command criterion equals the accepted check in every part the draft shows (command, time limit, `unstable`, paths, and the wording of a standing check), every standing check that now applies is among its criteria, and every deliverable that a check now rests on was named in the request the person saw. Otherwise the approval is refused with `checks_changed`.

**Why stricter for a draft:** the person approving must see what will be frozen. A running revision was already approved with its time limit and paths, so only a changed command withdraws it; comparing more there would block long work over an unrelated edit of the checks file.

**Why both:** the person who approved the revision saw one command; the owner who changed the registration withdrew it. Running either the old or the new command would run something one of them did not agree to for this order.

**A check accepted later joins the orders under way** (since 0.6.2). A standing check that the owner accepts after an order was agreed is taken over by every order whose work is not done, without a new revision and without asking again ([[decisions/orders-under-way]]).

**The worker may have the checks run while it works** (since 0.6.0), by name and no other command. What counts is still the run at the review ([[decisions/worker-runs-checks]]).

## How a command runs

**Defaults the user accepted.** Without a shell (an argument vector), in the project root (for an order with a branch, in its own tree), behind the wall, as the leader of its own process group, with a time limit per check (300 seconds by default, 3,600 at most). The environment is reduced to `PATH`, `HOME`, `USER`, `LOGNAME`, `TMPDIR`, `TZ` and the locale variables, so no key or token in the service's environment reaches a check. Exit 0 within the limit passes; anything else fails. The evidence is the exit status, the duration, and the size, digest and last 2,000 characters of the output.

**Decision (user, D6).** A command is never run again until it passes. One run per review, also when several criteria name the same check: they share the run and its evidence. A check the owner marks `unstable` runs twice; runs that disagree leave the criterion `unverified`, which blocks for a person.

**Why:** rerunning until green turns an intermittent failure into a pass and hides the defect or the unreliable check.

> **Status: Outdated** (2026-12-30) — was: one run per review, two only for a check marked `unstable`; now: a command that fails is run once more, unless it ran out of time. It is still never run until it passes: where the two disagree the criterion is `unverified` and a person decides, so a check that fails now and then no longer sends work back to the worker. A pass that ran no test, or far fewer than when the check was tried, is `unverified` too (decided by the user; `nextRun`, `fairRuns` and `doubtfulPass` in `src/engine/tests-here.ts`).

**Decision (implementation, after a verifier's finding).** A run ends when the command itself ends, not when its output closes. Whatever it left running in its process group is stopped then. A process that left the group (a daemon) cannot be found or stopped; if it holds the output open, the service stops reading after two seconds and writes a log line. Before this, such a command hung the review past its time limit, because the group was empty and the output never closed.

**Decision (implementation).** A run is recorded when it starts (`check_runs`) and when it ends. Cancelling or revoking the order, or stopping the service, stops the process group, and such a run is not a result: no review is recorded. A restarted service stops every recorded check process still running before it reviews again. This reuses the process tracking of executor processes ([[decisions/engine-and-acceptance]]).

**Decision (implementation).** A command verdict is about the submitted file versions. The service reads them before and after the commands; if one changed meanwhile, every command criterion of that review is `unverified`. A command that cannot be started is `unverified` too, not failed: nothing was learned about the work.

**Decision (implementation).** The baseline does not run commands. A command can take minutes, and the baseline is taken inside the decision that approves a revision. A deliverable a command check applies to does not count as unread.

**Decision (implementation).** When a command fails, the correction that goes back to the executor carries the last 800 characters of its output. The exit status alone does not say what to fix.

## Standing checks

**Decision (user, proposal 5).** A registered check with `appliesTo` paths is attached by the service to every draft that has a deliverable overlapping one of those paths, as a criterion with the ID `check:<name>`. The executor does not choose it and cannot leave it out: IDs with that prefix belong to the service, and a proposal that names an attached check is not doubled.

**Why by the deliverables:** the deliverables are what the person approves, so the person sees the check before approving, and it is frozen with the revision.

**Decision (implementation, after a verifier's finding).** Attaching compares paths exactly as the write guard does: without regard to letter case, and counting the place a link in a deliverable leads to. With two different comparisons, a deliverable written as `SRC/a` got no check and was then refused every write, with no way out. Standing criteria come in the order of the check names, so reordering the checks file does not look like a change to an agreement. A criterion that a proposal puts under a `check:` ID is left out and the request for approval says so, unless it only restates a check that is attached anyway.

**Decision (implementation).** Which accepted file a command was copied from (`registration`) is where it came from, not what was agreed. The comparison of two revisions ignores it, so the same check from a file accepted later is not a change to the agreement.

## What a check does not cover

**Decision (user, plan item A2, 2026-12-22).** A registered check may carry an optional `doesNotCover`: what passing it does not show, in the owner's words (at most 500 characters, like `expected`). It is copied into the criterion's command check and frozen with the revision, a draft is compared on it like the other settings (a missing or changed text is `checks_changed`), the report's verification entry carries it, and `vigivela checks`, `status` and `report` show it. For a tool criterion the CLI adds a fixed sentence per kind of tool check, stored nowhere. **No request to a model carries the owner's text** (a test plants a word and looks for it in every renderer): a statement of where a check is blind would invite a worker to deliver less exactly there. It is an observation and changes no verdict or gate. It stays readable in the checks file to an agent that opens it; only `.vigivela/secrets/` is kept from executors.

## Files a check rests on

**Decision (user, D5).** `publish` refuses a path a check depends on unless the approved work order lists it, or a directory above it, as a deliverable. The person then sees it before approving, and the approval decision carries a warning.

**Decision (implementation).** Protected are: the project's `.vigivela` directory, every `dependsOn` path of an accepted check or of a command criterion in the revision, and every file that a check's command names, so the script a check runs is protected even when nobody listed it. A file is named by an argument that is its project-relative path, alone or as the value after `=` (`--config=tools/lint.json`). The comparison ignores case and Unicode form, and looks at the path a write lands on after directory links are followed.

**Why a directory argument is not protected:** an argument cannot be told from a word. In `bun test`, `test` would protect the whole `test` directory by accident, and in `eslint src` the directory is what the check examines, not what it rests on. The owner lists such a directory under `dependsOn`.

**Decision (implementation, flagged to the user).** A write under a path where a standing check applies is refused unless the revision carries that check. Without this, a work order could name deliverables elsewhere and write into the checked path unchecked.

## Known limits

- A process that a check command starts outside its process group is not stopped.
- The warnings in a request for approval are written when the draft is proposed. When the accepted checks change afterwards, the approval is refused where it matters (see above), but the text of the waiting request is not rewritten. Rewriting it, with a new state version, is the cleaner design and is not built.
- With the wall turned off, a check's command has the file access of the service's OS user, and only environment variables are withheld.
  > **Status: Outdated** (2026-12-30) — was: this holds always, an executor with direct access can change a test file unnoticed, and one running as the user could accept checks through the CLI; now: an executor that edits files works in a copy whose protected files are not brought in, the wall hides the project and the home from it, and a decision needs the control token, which the wall hides too ([[decisions/autonomous-delivery]]). A comparison of the protected files at review, as once planned, was not found in `src/` (searched 2026-12-30).
- The end of a command's output is stored as evidence and sent to the executor on failure. A command that prints a secret stores it.
- `appliesTo` and `dependsOn` are paths (a file, or a directory with everything under it). There are no patterns.

## See Also

- [[decisions/finding-checks]]
- [[decisions/worker-runs-checks]]
- [[decisions/orders-under-way]]
- [[decisions/autonomous-delivery]] (since 2026-12-12 a write must also land inside the deliverables)
- [[decisions/acceptance-hardening]]
- [[decisions/engine-and-acceptance]]
- [[delivery/task-acceptance]]
- [[lessons/acceptance-hardening]]
