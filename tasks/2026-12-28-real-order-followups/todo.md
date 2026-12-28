# 0.6.2: six small faults left from the real orders

Asked for on 2026-12-28 ("先做 0.6.2 的小修補"), from the list the user was shown that day. Branch `bugfix/real-order-followups` from `c10aa78` (0.6.1).

- [x] 1. Checks accepted while an order is under way reach it, and `checks accept` says which orders they reach
- [ ] 2. A check that writes in the project can: `"writes": true` in the checks file, and a failure for that reason says so
- [ ] 3. Packages that are behind the lock file are named: at `doctor`, at the start of an order, and beside a check that fails
- [x] 4. A command waits for a busy service instead of saying that it does not answer
- [x] 5. The records say when a decision came out of a session of a coding agent
- [ ] 6. An order has a short title, and a request is named by it
- [ ] README, `--help`, the skill's text; the sentences of `docs/` proposed below
- [ ] Fresh verifiers, then the whole suite on both machines
- [ ] The release: the user's word

## Acceptance

- A drill in which the owner accepts the project's first checks while the worker is at work: the work is taken in, the review runs the new check, and nobody is asked.
- A drill with a check that writes beside the sources: it passes with `writes`, the project and the order's files stay as they were, and without `writes` the failure names the setting.
- Unit tests with lock files made by the real `bun`, `npm` and `pnpm`.
- `bun run build`, `bun run typecheck` and `bun run test` pass on both machines, inside the time budget.

## Decisions

- **1.** The agreement of an approved revision stays as it is (a trigger guards it). A series has a way already to add a criterion to a running agreement (`agreement_points`), so an accepted standing check is added by it: at `checks accept` for an order whose work is not done yet, and before each attempt for every other one, which covers `return` and `retry`. The owner's acceptance is the approval; nothing is asked again. A result that waits for the owner was made before and is not held to the new check unless it is returned: that is said, not changed.
- **2.** A flag and no list of paths: macOS cannot lay a writable directory over a read-only one, so a copy is needed in any case. The copy is made for each run and thrown away. It is read from the accepted checks when the command starts and is not frozen with the revision: it says where a check runs, not what it shows.
- **3.** Only the direct dependencies of each package of the project are compared, with the exact versions of `bun.lock`, `package-lock.json` and `pnpm-lock.yaml`. It stops nothing: an order may not need them.
- **4.** Nothing listening is told at once by the system; a service that listens and is slow is waited for as any other request is.
- **5.** From the variables that Claude Code and Codex CLI set for the commands they start (`CLAUDECODE`, `CODEX_THREAD_ID`). A command the user typed with `!` in such a session looks the same, so the words are "in a session of", never "by the agent". It is what the client reports, not proof.
- **6.** The intake writes the title with the draft. It is no part of the agreement: a change of it is no change request. An order without one is named by its goal as before.

## Working notes

## Results
