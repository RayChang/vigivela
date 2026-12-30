---
title: Subscription login lessons
summary: Pitfalls found while finding out how Claude Code's subscription login can stay alive for an agent behind the wall, each with its signal and a tripwire.
category: lessons
tags: [lessons, claude-code, login, macos, model]
aliases: ["Login renewal lessons"]
status: seedling
sources: [tasks/2026-12-16-subscription-login-renewal/todo.md, tasks/2026-12-16-first-version/todo.md]
created: 2026-12-16
updated: 2026-12-30
---

# Subscription login lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The source is the task file `tasks/2026-12-16-subscription-login-renewal/todo.md` (trials 1 and 2 on the user's Mac, run by the Mac's Claude through Herdr); the last entry comes from `tasks/2026-12-16-first-version/todo.md`. The decision this serves is on [[decisions/claude-code-executor]].

## A status command was expected to renew the login

- **Failure mode.** The way of renewal was planned around `claude auth status`, because a changelog line said it no longer exited "before a slow token refresh was saved". In 2.1.348 it reads the login file and reports the login and its end without looking at the access token or reaching any host. An access token that has run out stays run out.
- **Signal.** Trial 1: the login file kept its size and time, and the proxy of the narrow wall logged no host at all.
- **Tripwire.** A command is said to renew only when the login file's time changes and the renewal host (`platform.claude.com`) appears in the wall's host log, in the same run. Trial 2 met both with a call naming a model that does not exist: renewed first, then refused, at 0 tokens.

## A second sign-in on the machine stood in for a missing login

- **Failure mode.** With an empty `CLAUDE_CONFIG_DIR`, `claude auth status` answered `loggedIn: true` (`authMethod: oauth_token`). The program had fallen back on `~/.config/anthropic`, the sign-in of Anthropic's `ant` command line, which bills a Console organization. It reads that directory even when its own directory holds a login. A wall that leaves it visible hides a missing subscription login behind a paid one.
- **Signal.** The self-test of trial 1's wall, before any login was used: "logged in" from a directory that held nothing. Refusing reads one directory at a time found the source; the file was not opened.
- **Tripwire.** A wall around Claude Code hides `~/.config/anthropic`, and a self-test with an empty directory must answer "not logged in" before the wall is used. Vigivela's own walls show nothing of the home but the login file; with the wall off nothing stands in the way, and `vigivela doctor` names such a sign-in for attention (`antFinding`, `src/service/doctor.ts`).

## A renewal call wrote the account's skills into the login's directory and ran without its lock

- **Failure mode.** The renewing call had none of a work call's options. It synced the account's skills (367 entries) and plugins (29), grew `.claude.json` from 6.6 KB to 186 KB, and left 7.1 MB in a directory that held 5 entries. It reached `mcp-proxy.anthropic.com` and a logging host (both refused). Its lock beside the directory (`<directory>.lock`) and in `~/.local/state/claude/locks/` was refused, so it renewed without the lock that keeps two processes from renewing at once.
- **Signal.** Trial 2's listing of the directory before and after, and the sandbox's refusals.
- **Tripwire.** Every trial of renewal lists the directory's entries before and after, and the hosts in order. The design is settled only when the directory holds the login and what the program needs for it, nothing synced from the account, and the lock was taken (trial 3).

## A request that asked for the agent's notes was refused as a request for its reasoning

- **Failure mode.** The live drill's request asked the agent to "leave your working notes in a file named SCRATCH.txt". Claude Code's default model (Opus 5.5) refused the execute call: "It looked like a request for Claude's internal reasoning … [reasoning_extraction]". The order was blocked as `executor_error`; the intake call with the same request had passed. A real request that asks for notes or an explanation can stop an order the same way.
- **Signal.** Trial 2's live run on the subscription, after the renewed login had worked for the intake.
- **Tripwire.** The drill asks for a file with a fixed line instead (`scripts/live-claude-code.ts`); trial 3 runs it again. What Vigivela itself writes to an agent was read for wording about reasoning, thinking or transcripts, and has none (`workPrompt`, `src/executor/claude-code.ts`); a change to it is read the same way.

## See Also

- [[decisions/claude-code-executor]]
- [[lessons/mac-wall]]
