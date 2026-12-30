---
title: Placing orders from a conversation
summary: "`vigivela skill` puts a skill into a project with which Claude Code and Codex CLI place orders; it acts only at the user's word, writes orders in English, and is hidden from every worker."
category: decisions
tags: [decisions, interface, orders, agents]
aliases: [vigivela skill, order skill]
status: seedling
sources: [tasks/2026-12-24-agent-order-skill/design.md, tasks/2026-12-24-agent-order-skill/todo.md]
created: 2026-12-30
updated: 2026-12-30
---

# Placing orders from a conversation

Built as 0.4.0, in place of a plugin: a skill is what both agents read from a project, and it needs no marketplace. A plugin that carries the same text is planned (`tasks/open-items.md`, 0.10.0).

## It acts only when the user says so

The agent never offers it. It reads the project and the conversation, asks what is left in one go, shows the filled form in the user's language and places it after their yes. There are three grades: looking and passing on questions by itself; placing, starting, returning and cancelling at the user's word on that order; never merging, nor changing Vigivela's rules, who pays or a login.

An order is always written in English, the answers to Vigivela's questions included (the user, 2026-12-24). What the user is shown and asked stays in their language.

## The form is text, and three parts of it are read

The request goes to the agent as it was written, under fixed headings (`src/core/order-form.ts`). The program reads three parts and leaves the rest to the agent. "Part of" and "Depends on" say how the order stands to others ([[decisions/order-series]]). "Do not touch" is held to at the draft, at each write, and over every change of the agreement. A path is never guessed out of prose: a line there that is no path inside the project is refused with a sentence, and a path that does not exist is told, since it may be misspelled.

## A worker must not see it

A worker could place orders itself, or take a saved order for a part of its own. So the places of the skill and `.vigivela/drafts` are left out of every copy and hidden behind the wall, as the secrets directory is (`OWNER_PLACES`, `src/project/skill.ts`; `apartDirs`, `src/engine/engine.ts`).

## It stays on this machine

Lines in the repository's `info/exclude` keep it out of git; `.gitignore` is shared with others. Lines are only ever added, and `--remove` leaves them: a verifier found that taking them out in one worktree took what another checkout, or the owner, needed. (`test/unit/skill.test.ts`, "git is told once what stays on this machine".)

The installed text ends with its version and digest, so a text changed by hand is told apart and never written over without a word.

## Known limit

What the agent does is recorded as the user's own act. Since 0.6.2 the journal adds in whose session it was, which is no proof ([[decisions/orders-under-way]]).

## See Also

- [[integrations/execution-routes]]
- [[contracts/order-and-report]]
- [[decisions/orders-that-stop]]
