---
title: Setting up a machine (setup, doctor, the try-out)
summary: What is true of a machine is settled once with vigivela setup and kept as machine settings with their history; the payer is always the owner's word, a default is saved only after a try-out answered or was declined, and a project keeps its own choice when the default changes.
category: decisions
tags: [decisions, setup, executors, containment, secrets]
status: seedling
sources: [tasks/2026-12-14-machine-setup/design.md, tasks/2026-12-14-machine-setup/todo.md, tasks/2026-12-14-machine-setup/dispatch.md, docs/vigivela-implementation-spec.md]
created: 2026-12-17
updated: 2026-12-30
---

# Setting up a machine

The design was agreed with the user on 2026-12-14 (`tasks/2026-12-14-machine-setup/design.md`) after they saw that Vigivela had no setup step; it was built by 2026-12-17. The specification's "Setting up a machine" says what holds. Keys are on [[decisions/key-stores]].

## Three commands

`vigivela setup` settles the machine once (and again to change it), `vigivela doctor` says what stands in the way and changes nothing, and `vigivela init` registers a project and, where the machine has a default, asks once whether the project uses it. Setup asks two questions on a machine where everything is found: which AI, and whether to try it.

## The payer is always the owner's word

- Nothing is chosen because it was found: one AI found is still listed with its payer and confirmed, and a key in the environment is named, never used for being there.
- A script never spends the plan or a key by default: scripted, `--executor` needs `--billing` and an explicit `--try` or `--no-try`. A key is never a flag.
- A project keeps the choice it confirmed when the machine's default changes; `setup` names the projects whose choice differs, and `init` there asks once, Enter keeping what the project has.

## Machine settings

- One row per change in `machine_settings` (migration 18), with who and when, never updated: the default executor (checked as `config executor` checks a project's choice), the wall's extra directories, and since then the program that tells the owner ([[decisions/owner-notices]]), the page's port and the owner's language ([[decisions/dashboard]]). Changing them needs the control token.
- The wall's directories come from `VIGIVELA_WALL_READ` when the service's environment defines it, otherwise from the machine; never merged, so the source in force is one and `health` names it.
- The service looks for its wall again only when asked (`wall.look`), and only while no process of a call runs. A wall that cannot be built then is one that starts nothing: it fails closed, and everything that reports the wall reads the one in force.

## The try-out

- One message asking for one word, outside any order: Claude Code with no tool and one turn, in an empty read-only directory behind the wall in force, after its check of who pays; the model API as one request of the service; Codex CLI as one turn, behind the wall too. At most two minutes.
- Recorded with its process (migration 19), stopped at its end, at a stop of the service and after a crash; its usage counts against no project.
- Only a try-out that answered saves the candidate as the default; a failed one leaves the former default. A default saved without a try-out is "set, not tried".

## Not done

- An installer and starting the service with the machine (both planned for 0.10.0, `tasks/open-items.md`).
  > **Status: Outdated** (2026-12-30) — was: this list also held other executors than Claude Code and the model API, and the login of Claude Code on a Mac; now: Codex CLI is the third since 0.2.0, and setup signs in to a login of Vigivela's own on a Mac too ([[decisions/claude-code-executor]]).
- A read-only request for the payer: setup learns it from a change that does not say it, which is refused and writes nothing (pinned by a drill).

## See also

- [[decisions/key-stores]]
- [[decisions/sandbox-runtime-wall]]
- [[decisions/claude-code-executor]]
- [[decisions/model-api-executor]]
- [[lessons/machine-setup]]
