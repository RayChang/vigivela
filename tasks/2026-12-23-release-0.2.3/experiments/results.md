# Two experiments for 0.2.3 (2026-12-23)

No part of the product was changed. `walled.ts` runs a command behind Vigivela's real wall; `site.ts` serves a page and opens it in a real browser. The runs on the Mac were stopped, see "What went wrong".

## 1. A command in the coding agent's own sandbox, inside Vigivela's wall

| | Linux | Mac |
|---|---|---|
| A sandbox inside the wall | Refused: the wall sets `max_user_namespaces` to 0, with a network and without | Refused by macOS: `sandbox_apply: Operation not permitted` |
| `codex sandbox` inside the wall | Refused, for the same reason | Refused |
| If the wall let namespaces through | Works with plain `bwrap`; not settled for `codex sandbox` (its helper was not found). It would weaken the wall: the runtime closes this because a nested namespace can detach the wall's read-only mounts | Not possible |

So this way is closed. By its documents, Claude Code runs a command **unprotected, with a warning**, where its sandbox cannot start, unless `failIfUnavailable` is set.

### What works instead: the service runs the command

The agent asks for a command through a tool, and the calling program, outside, runs it behind a **second wall** over the same work copy: no network, the login not there. No rule of a wall is changed. The request travels on the agent's own standard input and output, so its wall needs no opening. Tried on Linux on 2026-12-23 with the machine's subscriptions, on a project with one fault and one failing test; each agent was to run the test, put the fault right in the source, and run the test again. In both runs this program then ran the test itself (exit 0) and the test file was unchanged.

| | How | Result |
|---|---|---|
| Claude Code 2.1.357, Haiku (`asked-command.ts`) | Its control protocol, by which its SDK serves tools of the calling program (`--mcp-config` with `type: sdk`, `--input-format stream-json`); `--safe-mode` and all of today's flags kept | Done in 6 s |
| Codex 0.179.0, its default model at low effort (`codex-asked-command.ts`) | A dynamic tool of its app server, **with Codex's own instructions kept** and its shell switched off (`features.shell_tool`, `features.unified_exec`) | Done in 17 s. It edited with `sed` through the tool, not with its own way of editing |

Found on the way:

- Claude Code refuses edits under a directory named `.claude`, also where edits are accepted: a work copy must not lie under one.
- Codex with its own instructions needs a second program beside it, `codex-code-mode-host`, shown behind the wall. Vigivela copies only `codex` today. Without it the first run could call no tool and changed nothing.
- `codex-asked-command.ts` reads the machine's own Codex login and opens no host that could renew it.

Not tried: the Mac; a long task; a command that leaves something running (a web server between two commands); an install of packages, which needs the network.

## 2. A web page in a real browser, inside the wall with no network

| | Linux | Mac |
|---|---|---|
| A server on this machine's own address | Works | Refused: the wall closes all of the network, `localhost` too. With one port opened by rule it works, and another port stays closed |
| Headless Chromium opens the page, types, presses, takes a picture | Works, about 0.4 s; the outside is not reached | Ends with `SIGTRAP`, also with the port open. Which rule it lacks is **not known** |

## What went wrong

To find the rule Chromium lacks on the Mac, a run opened several kinds of rules at once, `signal` among them. The wall ends a process tree with `kill -KILL -1` (`MAC_REAPER` in `src/engine/sandbox-runtime.ts`), which only the profile keeps inside the sandbox. With `signal` open it reached every process of the user on that Mac, at 17:20:41: the open applications, the terminal and Herdr. The option that let rules be added is gone from `walled.ts`, and nothing more was run there.

For the product: the profile as shipped does not open `signal`, so this does not happen in use. But one rule stands between the wall's end and everything the user has open, so the user agreed the same day to a guard of its own in 0.2.3: the reaper starts nothing where a signal reaches a process outside the sandbox.
