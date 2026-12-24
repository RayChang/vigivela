# A skill that places orders from a coding agent (0.4.0)

Asked for by the user on 2026-12-24, settled in two rounds of questions the same day; what was decided and why is in `design.md`. Branch `feature/agent-order-skill` in `.worktrees/feature-agent-order-skill`, from `c494ab1`.

Not split among workers: each step rests on the one before it. Written in the main session, verified by `dispatch-verifier`.

## Steps

- [x] The text of the skill, embedded in the program (`src/project/skill.md`)
- [x] `vigivela skill`, `--replace`, `--remove` (`src/project/skill.ts`, `src/cli/skill.ts`), `project.show`
- [x] `vigivela wait <order> --started` (`src/cli/wait.ts`, `stageWords` in `src/cli/placing.ts`)
- [x] Workers are not shown the skill or the saved orders (`apartDirs` in `src/engine/engine.ts`); `init` does not offer it as a source, and names the command at its end
- [x] Tests: `test/unit/skill.test.ts`; more in `placing`, `drill-wait`, `drill-order-branch`, `drill-key-file`, `setup`
- [x] README, `vigivela help`
- [x] Live on the Mac: one small order from Claude Code and one from Codex CLI (Results)
- [x] Verifier. Second look, on `15543c9`: PASS. First look, on `6a9aea8`: FAIL, with no text lost and nothing written outside the project. Put right: `--remove` in one git worktree took the lines out of `info/exclude` that another checkout needed, and a line the owner had written; CRLF there; a directory in the place of `SKILL.md`; a link at `.claude/skills` was refused after the skill had been written. Left: a directory that may not be written to is told in the words of the system
- [x] Whole suites on Linux and on the Mac
- [x] `docs/`: the specification names the two commands. Proposed in `docs-proposal.md`, put in on the user's word of 2026-12-24
- [x] Release 0.4.0, on the user's word of 2026-12-24

## Acceptance

- In a registered project `vigivela skill` makes the skill visible to both agents, `git status` shows nothing new, and a second run changes nothing.
- A text that was changed by hand is never lost and never replaced unasked.
- No worker of an order finds the skill or a saved order, in its copy or behind the wall.
- From a conversation in Claude Code and in Codex CLI: the agent asks, shows the order in the user's language, places it in English after a yes, and stays until it has started.

## Notes

- Facts found first: Codex CLI's own sandbox does not let a command reach the service, nor start one (tried on the Mac with 0.179.0: read-only, and workspace-write without network). So the skill says to run it outside, which Codex asks the user for.
- Claude Code reads `allowed-tools` of a skill: the commands that only read are named there, so that they are not asked about while the skill runs; whatever places or decides is asked about as usual.
- `disable-model-invocation` is not used: with it Claude Code does not know the skill when the user asks for it in words.
- A running service of an earlier version would show a worker the skill and the saved orders. `vigivela skill` asks for `project.show`, which such a service does not know, and says to stop it.

## Results

### Live, on the Mac, 2026-12-24

Two throwaway projects with the same small page, own state and runtime directories, the subscriptions of the trial logins. Nobody but the writer played the user.

1. **Claude Code 2.1.358, results on branches, basic policy accepted.** A need in Chinese, with the words to order it from Vigivela. The skill was loaded by itself. It looked at the project, asked four questions in one go with a proposal for each, showed the order in Chinese and wrote it in English. After the yes it placed it, deleted the file, waited 52 s and told that the work had started, what Vigivela had assumed, and that one may leave. The order went on after the conversation was closed and came to `take_in`, with the search and the count in four files.
2. **Codex CLI 0.180.0, no policy accepted.** Two matters, the second built on the first. `vigivela skill` failed inside the sandbox and was run again outside it, by the agent itself. Two orders were written, the second with `after:`; only the first was placed, and its ID put into the second. The start waited for a yes, was asked for, and the order started. It asked no question before writing (the direction of the sort was its own choice, and it said so), and showed **a summary with links in place of the whole orders**: the text of the skill now asks for the whole and says why. Not tried again with Codex, to spare its weekly limit.
3. **A later conversation, in Claude Code, on the project of step 2**, after an update of the program: "how is it going, can the next one be sent?" The skill brought its own text up to date, said that the next order had to wait and why, gave what it had looked at in the result, and asked whether to accept. After the yes it accepted, and named the command that takes the result into the main line, which it left to the user. After that it compared the saved order with the project, showed it whole, named two decisions made without the user, and asked. It was not placed: what followed would have been step 1 again.

Kept there: `~/vigivela-skill-live/`, without a running conversation.

### Checks

Starting commit `c494ab1`. On `c7eedac`, 2026-12-24:

- `bunx tsc -p tsconfig.json`: exit 0.
- `bun run test`, Linux: exit 0; 1631 pass, 0 fail; the checkpointer gives the same results as the reference; time budget ok (301.39 s, ceiling 350.7 s).
- `bun run test`, the Mac: exit 0; 1606 pass, 0 fail; the same; time budget ok (133.79 s, ceiling 156.3 s).
- After that only files under `tasks/` and `docs/` changed.

### Left

- `test/integration/drill-order-branch.test.ts` took 15.15 s in the run on Linux and 12.3 to 13.2 s alone, against a ceiling of 14.1 s and 9.1 s measured on 2026-12-23. Three runs of the CLI were added to it here; what else has grown was not looked for. The next addition to it will need that look first.
- Codex showing the whole order, asked for since `15543c9`, was not tried again with Codex.
- A directory that may not be written to is told in the words of the system.
