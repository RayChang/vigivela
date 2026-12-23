# Plan, after the direction of 2026-12-23 (slim version)

**Agreed in this form by the user on 2026-12-23 ("好，照瘦身版改計劃"); the user then agreed to four of the five simplifications: one report, no retiring of lessons, no conflicts put right by themselves, no ten versions laid out. The canaries and the audit stay.** The first form held ten versions laid out ahead and only added. The user asked whether it had become a burden; it had.

Two rules: only the next version is promised; what comes after is chosen by what real orders show.

## Promised

**0.2.3: small faults and two experiments.** A key without a known prefix is masked in a provider's error; `vigivela wait` says a fault of its own as such. Experiments without a change of the product: a command in the agents' own sandbox inside Vigivela's wall; a browser with a local web server inside the wall.

**0.3.0: from the order to taking it in, the bare way.**

- The form of an order: goal, context, done looks like (each with how it is checked), avoid. One sentence is enough to begin; the agent fills it and asks for the rest while the owner is there. Filled, checkable, no open question: it starts by itself.
- A worktree for each order, the work, acceptance, a commit, a request. Without a remote, a local branch and a command to take it in.
- **One report.** The `DeliveryReport` is drafted for the request (what was done, what was not confirmed, how to try it) and completed when the order closes. No second document.
- **Agents do the judging, before the request exists.** The first evaluator passed the canaries that ship with Vigivela. Then **a second look at every order**: the same coding agent, a stronger model, not told that it is the second (`tasks/2026-12-23-audit-thresholds/design.md` on branch `docs/audit-threshold-design`). What it finds sends the work back; what the two cannot settle goes into the report as unconfirmed. Every order and not a sample, until the numbers show that a share is enough.
- **The report tells the owner how to have a look**: the one command that starts the page, the address, and two or three things to try. It is an offer. Nothing waits for it and nothing is concluded from it.
- The owner merges, or declines; both close the order. A merge says "take it", never "it is right".
- A command to tell a fault found later, and the three numbers.
- Another order may start while one waits to be merged. A conflict is told to the owner, no more.
- Nothing is removed on the strength of [removal.md](removal.md), which the user did not agree to. Where the design finds an old mechanism in the way, it is put to them by itself. What is not in the way stays; the gates only need the setting `auto`.

Then **ten real orders**, and the three numbers from them. Whether a result is right is found out apart from the product and from the owner: the main session opens each one in a browser and tries it. The second number is therefore not "the owner took it in" but **"no fault was found in it"**, by that trial or in use within two weeks.

## Candidates, in no order

Chosen by where the ten orders went wrong:

| If they went wrong because | Then |
|---|---|
| the screen was wrong and acceptance did not see it | acceptance opens the result in a browser |
| the agent did not know the project | `init` finds the checks and compares the rules; better instructions of Vigivela's own |
| the agent could not try its own work, or Codex did worse | commands for the agent; Codex with its own harness |
| the same fault came twice | lessons, at first only kept, used and deleted by hand |
| several orders were hard to keep in view | the dashboard |

Later, when the numbers are good: an install script and built programs, the plugins for Claude Code and Codex, merging by itself, a model for each role, a second look at a share only, lessons that retire, conflicts put right by themselves.

## What Vigivela is not for

A change so small that filling an order takes longer than the work. The README is to say so: it is for work worth walking away from.

## To settle in the design of 0.3.0

With whose permission a branch is pushed and a request opened, and how a merge is noticed; what the agent sees of git; the documents in `docs/` that say otherwise (a directory outside Git, closing at acceptance, import before the review, a person for what cannot be judged), changed with the user's agreement.
