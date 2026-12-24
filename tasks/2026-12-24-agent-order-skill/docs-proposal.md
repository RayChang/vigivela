# Proposed for the product documents (0.4.0)

`docs/` changes only with the user's agreement, given on 2026-12-24. All of it is in `docs/`.

## `docs/vigivela-implementation-spec.md`, table of commands

A new row after `vigivela config delivery`:

> | `vigivela skill` / `skill --replace` / `skill --remove` | Install in the current project the skill with which Claude Code (`/vigivela`) and Codex CLI (`$vigivela`) turn a conversation into orders, in `.agents/skills/vigivela` with a link in `.claude/skills`. It stays on this machine: lines are added to the repository's `info/exclude`, and none is taken out. Run again, it brings the text up to this version. A text changed by hand is told and left; `--replace` keeps it beside the new one, and `--remove` leaves it. It lists the orders saved in `.vigivela/drafts` and not yet placed. No worker of an order is shown the skill or those orders. |

In the row of `vigivela wait [<id>]`, after its first sentence:

> `--started`, for one order, ends when its work has started, or when it cannot start without its owner, and prints the command that answers.

## `docs/vigivela-implementation-plan.md`, phase 4 (Claude Code plugin)

A sentence at its end:

> Since 0.4.0 `vigivela skill` installs a skill that places orders from a conversation in Claude Code and in Codex CLI through the CLI (the user, 2026-12-24). A plugin would carry the same skill; gate C stays the plugin's.

## Not proposed

The product definition and the PRD speak of a plugin as the way in from a coding agent. What they ask of it, the same project and the same order from either side, holds for the skill, so their words are left as they are until the plugin is decided on.
