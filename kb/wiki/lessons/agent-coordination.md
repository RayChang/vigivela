---
title: Agent coordination lessons
summary: Pitfalls found while the main session waited on workers, verifiers and the agent on the Mac, each with its signal and a tripwire.
category: lessons
tags: [lessons, delegation, mac, reporting]
status: seedling
sources: [tasks/2026-12-17-basic-policy-roles/todo.md, tasks/2026-12-14-machine-setup/todo.md]
created: 2026-12-17
updated: 2026-12-17
---

# Agent coordination lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. They concern how the main session waits on other agents and reports what they are doing, not the product.

## Waiting loops that searched for their own command line never ended

- **Failure mode.** Three verifiers waited for the whole suite with loops such as `while pgrep -f "bun run test"; do sleep 10; done`. The loop runs inside a shell whose own command line holds the phrase, so `pgrep -f` always found that shell, and the loops ran on for about seven hours after the verifiers had reported. The main session then told the user that no waiting command was running, because it had searched only for test and Herdr processes.
- **Signal.** The user's list of background tasks showed three shells still running; `pgrep -af "bun run test"` listed only the loops themselves.
- **Tripwire.** Briefs forbid `pgrep -f "<phrase>"` loops: a worker waits for a background command's completion notice, or polls its output file for the final summary within a bounded number of rounds. Before saying nothing is running, the main session lists every shell of its own session (`ps --ppid <the session's process>`), not only processes whose names it expects.

## A peer's state was reported as current from a report hours old

- **Failure mode.** The final report said the Mac's SSH agent was locked "now", from the Mac's report at about 02:57. The main session had then asked the Mac not to try again, so nothing could have shown a change; by morning the way back worked.
- **Signal.** The user asked to check whether the problem still existed; `herdr machine status home_server` on the Mac answered `reachable`, and a test message arrived at once.
- **Tripwire.** A report that calls a peer's state current runs the check in the same turn (`herdr machine status`, or a test message) and says when it was checked. When the main session tells a peer to stop trying something, it notes that the peer's silence is no longer evidence.

## A report waited on the Mac for about forty minutes

- **Failure mode.** The Mac was asked to send its suite report back by Herdr. Its send failed at 02:42 because the Mac's SSH agent refused to sign, and the main session, busy with other work and with no check of its own scheduled, read the Mac's pane only at about 03:25.
- **Signal.** The Mac's own record of the night: a first failed send at 02:42, a second at 02:57.
- **Tripwire.** After handing work to the Mac, the main session waits on the Mac's pane (`herdr --machine mac agent wait`, then `agent read`) rather than counting on a message back; a message back is a convenience, not the way the result is collected.

## See Also

- [[lessons/machine-setup]]
- [[lessons/claude-code-roles]]
