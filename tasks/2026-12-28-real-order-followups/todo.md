# 0.6.2: six small faults left from the real orders

Asked for on 2026-12-28 ("先做 0.6.2 的小修補"), from the list the user was shown that day. Branch `bugfix/real-order-followups` from `c10aa78` (0.6.1).

- [x] 1. Checks accepted while an order is under way reach it, and `checks accept` says which orders they reach
- [x] 2. A check that writes in the project can: `"writes": true` in the checks file, and a failure for that reason says so
- [x] 3. Packages that are behind the lock file are named: at `doctor`, at the start of an order, and beside a check that fails
- [x] 4. A command waits for a busy service instead of saying that it does not answer
- [x] 5. The records say when a decision came out of a session of a coding agent
- [x] 6. An order has a short title, and a request is named by it
- [x] README and `--help`; the sentences of `docs/` proposed below (the skill's text needs no change)
- [x] Fresh verifiers, then the whole suite on both machines
- [x] The release, on the user's word ("approve，發佈 0.6.2", 2026-12-28): develop, main, tag v0.6.2, both machines

## Acceptance

- A drill in which the owner accepts the project's first checks while the worker is at work: the work is taken in, the review runs the new check, and nobody is asked.
- A drill with a check that writes beside the sources: it passes with `writes`, the project and the order's files stay as they were, and without `writes` the failure names the setting.
- Unit tests with lock files made by the real `bun`, `npm` and `pnpm`.
- `bun run build`, `bun run typecheck` and `bun run test` pass on both machines, inside the time budget.

## Decisions

- **1.** The agreement of an approved revision stays as it is (a trigger guards it). A series has a way already to add a criterion to a running agreement (`agreement_points`), so an accepted standing check is added by it: at `checks accept` for an order whose work is not done yet, and before each attempt for every other one, which covers `return` and `retry`. The owner's acceptance is the approval; nothing is asked again. A result that waits for the owner was made before and is not held to the new check unless it is returned: that is said, not changed.
- **2.** A flag and no list of paths: macOS cannot lay a writable directory over a read-only one, so a copy is needed in any case. The copy is made for each run and thrown away. It is read from the accepted checks when the command starts and is not frozen with the revision: it says where a check runs, not what it shows.
- **3.** (Changed while building.) Named when the order is placed, not at its start: the lock file is read from the commit it starts from, and the owner is still there. An order's directory is made once, with the packages of that moment, so installing them afterwards would not have helped it: before each try and each review it gets the project's packages anew where those fit its lock file better. Only the direct dependencies of each package of the project are compared, with the exact versions of `bun.lock`, `package-lock.json` and `pnpm-lock.yaml`. It stops nothing: an order may not need them.
- **4.** Nothing listening is told at once by the system; a service that listens and is slow is waited for as any other request is.
- **5.** From the variables that Claude Code and Codex CLI set for the commands they start (`CLAUDECODE`, `CODEX_THREAD_ID`). A command the user typed with `!` in such a session looks the same, so the words are "in a session of", never "by the agent". It is what the client reports, not proof.
- **6.** The intake writes the title with the draft. It is no part of the agreement: a change of it is no change request. An order without one is named by its goal as before.

## Working notes

- Item 4 by hand, with the service held still for 4 s: 0.6.1 gave up after 2028 ms, the new build waited 4010 ms and answered.
- Item 3 on the two real projects of this machine with a `bun.lock`: no false alarm, 2 to 8 ms.
- A copy for a check that writes holds everything a work copy holds, installed packages too: in a project of 1.8 GB each run of such a check costs a copy of it, where the file system has no clones.
- Two fresh verifiers (2026-12-28). One must-fix, reproduced red in `drill-series` and fixed: `checks accept` failed with an internal error where an open order's directory was gone, as in a series whose earlier orders have joined. Also fixed: a title of one period left an order without a name; control characters in a title or in a workspace path of a lock file; the loops of `connect` and `service stop` waited past their own limit for a service that hangs; `checks accept` names the orders that hold a check whose command changed or that is gone; the note on a refused write is left out where a check hides files; the copy for the worker's run is made as its work copy was; what a renewal cut short leaves goes with the order's directory.
- The first whole run on the Mac (`f24593e`, 1662 pass, 3 fail) found: a drill of the import that still expected a check accepted late to refuse the write, which item 1 changed on purpose; on a Mac `git` says behind the wall that it could not write a cache of its own, which the note on a refused write took for the check's; and `wait` named the first failure where it says the last (older than this branch, seen only when a look is under way as the service stops). All three put right.
- Known and left: a command waits 30 s, no longer 2 s, for a service that accepts the connection and never answers; a terminal multiplexer started in an agent's session hands its variables on, so what the owner types there reads "in a session of"; `doctor` names packages in a project that never installs them.
- Left out: `yarn.lock` and `bun.lockb`; packages that packages ask for; a project whose lock file lies above it in the repository.

## Put into `docs/vigivela-implementation-spec.md` (the user's word: "approve，發佈 0.6.2", 2026-12-28)

- `WorkOrder` (line 98), after "`goal`": "optional `title` (what the order is called, at most 72 characters, written with the draft; no part of the agreement: a change keeps it, and a request and a commit are named by it)".
- Walls (245), after "find the project itself, read-only": "; a check that the owner lets write (`writes`) finds a copy of the files it checks, made for that run and removed after it, and may change it".
- Checks that run a command (278), after "and `hidden` paths (...)": ", an optional `writes` (the command writes in the project, so each run of it has a copy of its own; read from the accepted checks when the command starts and not frozen with the revision)". And at the end of the paragraph: "Checks accepted while an order is under way reach it: a standing check that applies to its deliverables is added to the criteria of the revision in force, before its next attempt or its review, by the owner's acceptance and with no question; a result that already waits for the owner is held to it when it is returned. `vigivela checks accept` names the orders, and those that hold a check whose command changed or that is gone."
- The checks at work (362), after "read-only,": "or, for a check that may write, on a copy of that copy,".
- `JournalEntry` (115), in `caller`: "`agent`, the coding agent in whose session the command was given, with the session's ID, as the client reports it and not as proof".
- Where results go (378), at the end: "An order's worktree gets what git ignores, installed packages among it, as the project has it when the worktree is made. Where they are not what the lock file of the order says (`bun.lock`, `package-lock.json` or `pnpm-lock.yaml`; direct dependencies by version), the submission, `doctor` and a failed check name them, and before each attempt and review the worktree gets the project's packages anew if those fit better. It stops nothing."


## Results

From `c10aa78` (0.6.1) on branch `bugfix/real-order-followups`, eight commits up to `d607fa6` and one after it that raises a ceiling.

| Check | Mac (darwin-10) | Linux (linux-4) |
|---|---|---|
| `bun run typecheck` | passes | passes |
| `bun run test` at `d607fa6` | 1666 pass, 50 skip, 0 fail; 138.83 s of 156.3 s; exit 0 | 1691 pass, 25 skip, 0 fail; 307.45 s of 350.7 s; **exit 1**, for the time of `drill-order-branch` alone (15.14 s, ceiling 14.1 s) |
| `test-budget.ts --check` on that report, with the ceiling raised | | exit 0 |

The file took 13.2 s alone at 0.6.1 and 15.6 s now, of which the new drill is 1.8 s. The whole run was not repeated for the ceiling: `test/budget.json` is all that changed.

Not checked: the title with a real model (the tests give it one); the six changes in a real order of the owner's.

Released 2026-12-28.
