# A skill that places orders from a coding agent (0.4.0)

Asked for on 2026-12-24: a skill that Claude Code and Codex CLI can use, installed into a project by `vigivela skill`, with which the owner turns what they talked about into orders and hands them to Vigivela. Settled with the user in two rounds of questions on the same day.

## What was decided

| # | Decision |
|---|---|
| 1 | It acts only when the user says so: `/vigivela` in Claude Code, `$vigivela` in Codex CLI, or in words ("place an order with Vigivela"). It never offers itself |
| 2 | The agent reads the conversation and the project first, asks what is left **in one go**, and fills in the six parts of the form |
| 3 | The user sees the filled order, in the language they talk in, and it is placed after their yes |
| 4 | It stays until the work starts and passes on Vigivela's questions. What the user has already said it answers itself, and says so; anything else it asks. It never guesses |
| 5 | A request that is too large is split. Orders that do not depend on each other are placed together; one that builds on another is placed once that one's result is in the main line and the order is closed. No hosting service and no name of a branch is assumed: where results go is what `vigivela init` recorded |
| 6 | Three grades. By itself: look at progress and results, pass on questions. Only at the user's word on that order: place, start, send back, cancel. Never: merge or take in, and change Vigivela's rules, who pays or the logins |
| 7 | What it adds to the project stays on this machine: kept out of git by the repository's own exclude file, not by `.gitignore`, which is shared |
| 8 | Orders that cannot be placed yet are saved as files in the project, so that "place the next one" works in a later conversation. Each is held against the project again before it is placed |
| 9 | Once the work has started the agent lets go. It goes on watching only when the user asks for it, and only while that conversation is open |
| 10 | The skill keeps up with the program by itself, and never writes over what the user changed in it without asking |
| 11 | **An order is always written in English**, the answers to Vigivela's questions included (the user, later the same day; it replaces "in the language of the conversation"). What the user is shown and asked stays in their language |
| 12 | Tried live on the Mac once with Claude Code and once with Codex CLI, on the subscriptions, in throwaway projects, after a look at what is left of the quota |

## Commands

**`vigivela skill`**, run in a registered project. It is the same command to install, to bring up to date and to look; the skill itself runs it first each time.

- The text ships inside the program (`src/project/skill.md`). It is written to `.agents/skills/vigivela/SKILL.md`, which Codex CLI reads, with a link at `.claude/skills/vigivela` for Claude Code. Where the two directories are one already (one is a link to the other) no link is made.
- The last line of the installed file is a mark: the version, and the digest of the text above it. So the command can tell its own text from one that was changed by hand.
- Current: says so. Written by an earlier or later version and untouched: replaced, and it says that an agent working by the old text has to read it again. Changed by hand, and there is a newer text: left, and it says how to replace it. Changed by hand, and there is no newer text: left, nothing to ask.
- `--replace` puts the shipped text in, and keeps the changed one beside it as `SKILL.md.old`. `--remove` takes the skill away; orders not placed yet stay, and it says where.
- Something else in one of the two places (a skill of the project's own called `vigivela`) is left alone, and named. A directory of skills that leads outside the project is refused before anything is written.
- Three lines in the repository's `info/exclude` keep both places and the saved orders out of git. Only what is missing is added, and nothing is ever taken out, not by `--remove` either: the file is shared by all checkouts of the repository, and the owner may have written such a line. Left behind they do no harm.
- A project that is not registered is refused, with `vigivela init` as what to do. `vigivela init` in a terminal names the command in its last line, once an AI is chosen, and asks nothing more.

**`vigivela wait <order> --started`** ends when the order has started, needs an answer or a decision, is held up or is closed, and prints what to do next with the state version filled in. `vigivela submit` stays until then only in a terminal; an agent has none, and would otherwise ask for the status again and again. It is the same reading of an order as in the terminal (`stageOf`, `src/cli/placing.ts`).

**`project.show`**, a request that only reads, tells a client which registered project a directory lies in. The answer is the record `project.init` gives.

## Orders not placed yet

`.vigivela/drafts/<name>.md`, each a filled form. Every order goes through such a file: it is placed with `vigivela submit --file` and the file is deleted once it was. A file that waits for another order says so in a comment on its first line, which the form ignores: `<!-- after: <name> (<order ID>) -->`.

## What a worker of Vigivela is not shown

An order's agent must not place orders itself, and must not take a saved order for a part of its own. So the two places of the skill and the drafts are left out of every copy of the project and hidden behind the wall, as the secrets directory is, and `vigivela init` does not offer the skill as a source.

## What each agent asks its user

- **Claude Code**: `allowed-tools` in the head of the skill names what decision 6 lets the agent do by itself, the commands that read and `reply`. `submit`, `approve`, `return` and `cancel` are not in it.
- **Codex CLI** has no such list. Its sandbox keeps every `vigivela` command that needs the service from it, so each is run outside, as Codex and its user have settled that.

## Left out on purpose

- **No plugin.** A skill is what both agents read from a project, and it needs no marketplace. The plugins of the version plan can carry the same text later.
- **An act by an agent is recorded as the user's own.** The CLI says which account runs it, and cannot tell who typed. Written down in `tasks/open-items.md`.
- **No pictures.** An order is text; the agent writes down what a picture shows, and the user reads that before it is placed.
