---
title: Sending results lessons
summary: Pitfalls found where an accepted result is committed, searched for secrets and sent, each with its signal and a tripwire.
category: lessons
tags: [lessons, delivery, secrets, git]
status: seedling
sources: [tasks/2026-12-25-order-series/todo.md]
created: 2026-12-25
updated: 2026-12-25
---

# Sending results lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-25-order-series/todo.md`.

## A comparison of two contents always said "the same"

- **Failure mode.** `rolledUp` (`src/engine/repository.ts`) makes one commit of those that nobody else has, and goes back to the former one when nothing changed. It asked for the two trees through `commitOf`, which answers only for commits and else gives null. `null !== null` is false, so the former commit was kept whatever the new content was. A result that was committed and not sent yet (held back for a secret, or while the remote was out of reach) and then returned was sent as it had been: the secret that the worker had taken out went to the remote. In 0.3.0 to 0.4.0.
- **Signal.** A second use of the same comparison, in new code, failed a drill at once, because there "the same" was the rare answer. The unit test of `rolledUp` had two commits before the first call and nothing new before the second, so it never met one commit with new content.
- **Tripwire.** `test/unit/repository.test.ts`, "commits nobody else has become one", and `test/integration/drill-order-request.test.ts`, "a secret in the change", which reads what lies at the remote after the secret was taken out. `contentOf` throws where there is no tree. When two answers that may be null are compared, the test needs a case for each side: equal and not equal.

## The owner's word on one content was taken for the next

- **Failure mode.** While building the series, a result that the owner had cleared (`vigivela push --anyway`) was no longer searched for secrets. The condition compared the cleared commit with the last commit delivered, not with what was about to be committed, so work done after a return went out unsearched. Never released.
- **Signal.** A verifier named the changed line as a small difference "that looks intended"; reading what the condition compares showed the fault.
- **Tripwire.** The same drill returns the result after it was cleared and has a second secret written. A permission is held against the very content it is used for, at the moment of use, as in "A judgment was bound to a version only in the record" of [[lessons/acceptance-hardening]].
