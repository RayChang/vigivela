# Two experiments for 0.2.3 (2026-12-23)

No part of the product was changed. `walled.ts` runs a command behind Vigivela's real wall; `site.ts` serves a page and opens it in a real browser. **Stopped half-way, see "What went wrong".**

## 1. A command in the coding agent's own sandbox, inside Vigivela's wall

| | Linux | Mac |
|---|---|---|
| A sandbox inside the wall | Refused: the wall sets `max_user_namespaces` to 0, with a network and without | Refused by macOS: `sandbox_apply: Operation not permitted` |
| `codex sandbox` inside the wall | Refused, for the same reason | Refused |
| If the wall let namespaces through | Works with plain `bwrap`; not settled for `codex sandbox` (its helper was not found). It would weaken the wall: the runtime closes this because a nested namespace can detach the wall's read-only mounts | Not possible |

So this way is closed. By its documents, Claude Code runs a command **unprotected, with a warning**, where its sandbox cannot start, unless `failIfUnavailable` is set.

Not tried yet: a command tool that the agent calls and the service carries out behind a second wall, with no network and no login, as it does for the evaluator's commands. No call of a model was made in these experiments.

## 2. A web page in a real browser, inside the wall with no network

| | Linux | Mac |
|---|---|---|
| A server on this machine's own address | Works | Refused: the wall closes all of the network, `localhost` too. With one port opened by rule it works, and another port stays closed |
| Headless Chromium opens the page, types, presses, takes a picture | Works, about 0.4 s; the outside is not reached | Ends with `SIGTRAP`, also with the port open. Which rule it lacks is **not known** |

## What went wrong

To find the rule Chromium lacks on the Mac, a run opened several kinds of rules at once, `signal` among them. The wall ends a process tree with `kill -KILL -1` (`MAC_REAPER` in `src/engine/sandbox-runtime.ts`), which only the profile keeps inside the sandbox. With `signal` open it reached every process of the user on that Mac, at 17:20:41: the open applications, the terminal and Herdr. The option that let rules be added is gone from `walled.ts`, and nothing more was run there.

For the product: the profile as shipped does not open `signal`, so this does not happen in use. But one rule stands between the wall's end and everything the user has open, so the user agreed the same day to a guard of its own in 0.2.3: the reaper starts nothing where a signal reaches a process outside the sandbox.
