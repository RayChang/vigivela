# Order of versions, after the direction of 2026-12-23

**Proposed, not confirmed by the user.** The decisions are numbered in [todo.md](todo.md). Once confirmed, this replaces the "Versions" table of `tasks/open-items.md`, and the documents named below are changed.

## Versions

| Version | Theme | Holds | Decisions |
|---|---|---|---|
| 0.2.3 | Small faults, and two experiments | A key without a known prefix is masked in a provider's error; `vigivela wait` says a fault of its own as such. Experiments, no product change: a command in the agents' own sandbox inside Vigivela's wall; a browser and a local web server inside the wall | 8, 23 |
| 0.3.0 | From the order to taking it in | The form of an order and the start by itself; a worktree for each order, a commit, the request with a delivery note, closing at the merge with the report; an accepted order goes on by itself; a command to tell a fault found later; the three numbers counted from here | 1, 2, 11, 12, 18 to 21, 27; the first half of 26 |
| 0.4.0 | A project is made ready | `init` finds the mechanical checks and runs them once, compares the rules of the project, the owner and Vigivela, and lists the owner's own rules and skills; Vigivela's own habits written with the providers' guides at hand; skills given by name and summary | 9, 16, 17, 22 |
| 0.5.0 | The agent works with all it can do | Codex with its own instructions and tools; both agents may run commands behind an inner wall. Takes in what 0.2.3 had planned for Codex (asking again, its preparation) | 5, 8 |
| 0.6.0 | Acceptance uses the result | A browser at two sizes, pictures in the note; accounts for pages behind a login | 4, 23 |
| 0.7.0 | Evolution | Reports counted, the bumpy ones analysed; lessons that take effect, are limited and retired | 6, 7, 10, 13, 24, 25 |
| 0.8.0 | Many orders, and a place to see them | The dashboard; progress while an agent works; a project put away; conflicts between orders put right | 14, 15, 26 |
| 0.9.0 | Easy to install and to order from a conversation | Built programs, an install script, starting with the machine; plugins for Claude Code and Codex | |
| 1.0.0 | The aim is reached | 8 of 10 orders undisturbed and 8 of 10 taken in at once, over real orders | 27 |
| 1.1.0 | Taking in by itself | A project may let an accepted delivery merge by itself. First the second look by a stronger model, cases for the evaluator that ship with Vigivela, and a model for each role | 19 |

After 0.3.0 the first ten real orders give the starting numbers. Each later version is held against them; where they do not move, the order of versions is looked at again before more is built.

## Conclusions of mine that the user has not said

- **Acceptance acts by itself from 0.3.0 without the evaluator's exam first.** Its answer now leads to a request the owner takes in, not to a change of the project. The exam stays the condition for merging by itself (1.1.0).
- A model for each role moves behind 1.0.0, and so does the second look, whose design the user agreed to in direction.
- The unused client for OpenAI's API stays as it is.

## To settle in the design of its version

- 0.3.0: with whose permission Vigivela pushes a branch and opens a request, on GitHub and GitLab, and how it learns of a merge.
- 0.5.0 and 0.6.0: both rest on the experiments of 0.2.3. If a sandbox cannot be nested, another inner wall has to be designed.
- 0.6.0: what a page behind a login, or one that calls a service outside, is tried with.

## Documents that say otherwise

`docs/vigivela-PRD.md` ("A person as the last resort", "Product independence" on a directory outside Git, the web UI left out of M1), `docs/vigivela-implementation-spec.md` (the basic policy, import before the review, closing at acceptance, `init` accepts no checks), `docs/vigivela-implementation-plan.md` (the phases), and the design of 2026-12-12 (sections 11.2 and 12). They are changed only with the user's agreement, each with the version that needs it.
