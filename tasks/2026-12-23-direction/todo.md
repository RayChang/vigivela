# Direction: a person places the order and gets the result

The words used here are fixed in [glossary.md](glossary.md). A questioning session with the user on 2026-12-23 (`grill-with-docs`), after they put the goal in their own words: Vigivela does not compete with a coding agent; it makes one work better, human-not-in-the-loop, so that a person only places the order and gets the result. **All rounds are done; nothing is built from this before the user confirms the whole.**

## The gap found

| Goal | Today |
|---|---|
| Nobody is needed after the order is placed | The basic policy puts `start` and `accept` in `shadow` (`src/project/policy-file.ts`, `BASIC_POLICY_TEXT`): a person decides twice in every order. The pilot's wait of 4 h 43 min came from that setting, so it says nothing on what the system can do |
| The agent works with all it can do | Codex's instructions and tools are replaced (`src/executor/codex.ts`); no worker may run a command (`kb/wiki/decisions/sandbox-runtime-wall.md`, "The agent still runs no commands") |
| What is delivered is right | Acceptance reads files and runs commands; nothing opens the result and uses it |

## Decided by the user

Round 1 (2026-12-23, "五題都好"):

1. **When a person may be disturbed.** Questions only while the order is placed. After the start only for: more money, a login, something that cannot be undone, something the owner named as protected.
2. **When the result cannot be shown to be right.** It is delivered and says plainly which points were not confirmed and how the person can try them. The order does not stop to wait, and nothing unconfirmed is called done.
3. **Whom the first version serves.** Owners of a Claude Code or Codex subscription who do not read code. The model API stays and works, gets no harness built for it, and `setup` says that results may be poorer.
4. **Which work first.** Web work with a screen.
5. **Who does what.** The agent keeps its harness. Vigivela has the order, the safe bounds, acceptance and the record. An ability is taken away only for a written reason of safety, and after a way to keep it was looked for.
6. **Evolution, added by the user as the fifth duty of Vigivela:** the more orders a project has had, the more exactly it is served.

Round 2 (2026-12-23):

7. **What evolution learns from.** What happened on the way (returns, blocks), kept by the service; the owner's own word after they used the result (no command for it exists yet, and it comes first); and, added by the user, **the `DeliveryReport` every order closes with, analysed for what can be done better**.
8. **The agent may run commands** behind an inner wall: no login in reach, the network closed but for the places packages come from. An experiment shows first that it holds: both programs document a sandbox of their own for commands, and whether it works inside Vigivela's wall was not tried.
9. **The order of rules, highest first: Vigivela's own, the project's, the owner's (user level).** The user's choice, against the recommendation (Vigivela's own lowest, the project's highest). Not settled yet: what Vigivela's own rules hold, since they now win over the project's.

Round 3 (2026-12-23), after the scenes the user asked for:

10. **What was learned takes effect by itself where it makes things stricter or adds knowledge**, and can be looked at and taken back. What loosens a standard, widens a permission or costs more is asked for, without stopping an order: the strict rule holds meanwhile.
11. **An order starts by itself once it has the agreed form and its open points are cleared.** The user's form: goal, context, done looks like, avoid, check your work, and "ask me first about what is unclear".
12. **Each order is worked in a git worktree and ends as a commit; then comes a merge request or pull request; the order closes, with its `DeliveryReport`, when that is merged.** A fault found later is another order. The user took this for what exists. **It does not exist**: the service copies the project without `.git`, writes the files into the project directory before the review, makes no commit, branch or request, and closes the order at acceptance (`src/engine/workcopy.ts`, `src/engine/report.ts` `closeOrder`; the one use of git is in `src/project/secrets.ts`). So it is a change to build, and `docs/` says otherwise.
13. **Every report is counted by the program; an agent analyses only the orders that did not go smoothly** (returned, blocked, a point unconfirmed, a fault told by the owner).
14. **One database for the machine, as today**: a project is registered by `vigivela init`, and orders, reports and also lessons and added rules belong to their project in it.
15. **A dashboard, later**, shows each project's orders, reports, lessons and rules and lets the owner manage them. It is in no version yet; the first version left a web UI out.

Round 4 (2026-12-23, "剩下的同意", with the change in 16):

16. **Two kinds of rules, sorted out at `vigivela init`** (the time is the user's change). What may not give way is enforced by the program and never rests on a prompt. Habits of work are defaults: the project's first, then the owner's, then Vigivela's own. `init` compares the project's rules with Vigivela's and keeps who decides what. This settles decision 9: Vigivela comes first only in what may not give way.
17. **`init` also looks for the mechanical rules a project has** (lint, type check, tests, build) **and makes them part of acceptance** (the user).
18. **The form of an order.** The owner may write one sentence; the agent fills the form and asks for what it cannot fill. Every "done looks like" carries how it is checked. The order starts by itself when each part is filled, each such line can be checked, and no question is open. The order has no field for the background today.
19. **The owner merges by default, as taking in the goods and not as a review of code**; a project may let an accepted delivery merge by itself.
20. **A delivery note goes with the request** (what was done, what was not confirmed, how to try it); the `DeliveryReport` is made when the order closes. A change asked for before the merge belongs to the same order. A delivery the owner does not want closes the order too, with a report, as it teaches most.
21. **A project needs git**; `init` offers to make the repository. Without a remote the result stays on a local branch and a command of Vigivela's takes it in. This goes against the PRD's "Verify the core in an empty directory outside Git".

Round 5 (2026-12-23, "都好"):

22. **A check that already fails at `init` is no gate yet.** `init` runs each once: what passes becomes a gate at once, what fails is told, and `init` offers to place an order to put it right, after which it becomes a gate.
23. **Web work is accepted by using it.** Another agent, not the one that did the work, opens the result in a browser at the size of a desktop and of a phone, carries out each "done looks like" and keeps pictures for the delivery note. An emulated phone is not an iPhone: what only a real one shows becomes a lesson with a check, or an unconfirmed point.
24. **Lessons stay few.** What a program can check becomes a check and not text; an order gets only the lessons that bear on it; one long unused, or one that often sent good work back, is retired and kept, and can be brought back.
25. **A lesson belongs to its project**; the owner may raise it to all their projects. No sync between machines in the first version.
26. **Several orders at once.** Each in its own worktree from the newest main line; an order may start while another waits to be merged. Where a merge brings a conflict, Vigivela puts the other order right and accepts it again. An order that builds on another waits for its merge.
27. **Three numbers over the last ten orders:** how many never disturbed the owner after the start; how many were taken in at the first delivery with no fault told within two weeks; what an order used on average. **The aim: 8 of 10 for each of the first two.** Reaching it is what makes the first version a success.

Every branch is decided. What follows from it is in [plan.md](plan.md), made slim on the user's question whether it had become a burden (2026-12-23). That puts off parts of 20 (one report, not a note and a report), 24 (no retiring yet) and 26 (a conflict is only told). What can go is in [removal.md](removal.md).

Fact found: `accept` in `auto` acts only after a clean canary run (`src/engine/ladder.ts`, `acceptStanding`), and a project without a case gets `inconclusive` (`src/engine/canaries.ts`). A new project can therefore not be automatic today, whatever its policy says.

## What these decisions run against (documents to change with the user's agreement)

- `docs/vigivela-PRD.md`, "A person as the last resort": a person samples results; a criterion that needs a person or a device, and one that cannot be judged, always wait for one (decision 2 delivers instead).
- Design section 11.2: "The system never changes its own rules" (decision 6; how far is asked in round 2).
- The basic policy, and section 12 item 8 of the design.

**Correction by the user, 2026-12-23, after the slim plan:** "抽查和考題繼續維護 │ 每張單你都會親自收貨 … 我連怎麼驗收都不知道，所以才改成由你來抽查。我只是負責最後按下允許 PR 而已，在按下前我可能會看一下內容". So 19 is a formality and no check, the audit is an agent's (the second look comes forward to 0.3.0), the canaries stay, and the second number of 27 cannot be read from a merge.

**What was agreed as overdone (2026-12-23, "做過頭的部分我只同意"):** the delivery note beside the `DeliveryReport`; lessons that retire by themselves; conflicts between orders put right by themselves; ten versions laid out at once. Not the canaries and the audit. The removal of old mechanisms and the wider bound on files were not answered and count as not agreed.
