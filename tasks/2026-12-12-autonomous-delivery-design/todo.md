# 2026-12-12 Autonomous delivery design

User request (2026-12-12, zh-TW), in four steps:

1. Discuss the two open questions of `tasks/2026-12-12-acceptance-check-hardening/todo.md`, Open items B: how far an executor may write (A, B or C), and which recorded item to do first. No code is to change.
2. Before deciding, the user stated an aspiration: while an order is processed to completion, a person should take part as little as possible, and the architecture should be designed with ambition. Their example: with the strictest write rule (C), an AI that is blocked "直接開另一條線自己去研究解決方法來達成目的". They asked whether that is possible today.
3. "那根據我的期許，專業的 AI 團隊專家會怎麼做？"
4. "好的請寫成一份完整的設計 / 那這樣一開始的那兩題還要回答嗎？"

Branch `feature/acceptance-check-hardening`, worktree `.worktrees/feature-acceptance-check-hardening`, starting at `5b9e019`. This task writes documents only.

The design is `design.md` in this folder. It is a proposal: nothing in it is built or binding until the user decides the rows of Open items A.

## Checklist

- [x] Read the open items, the spec, the PRD, the product definition, the plan (§1–§5), the KB pages on acceptance and execution routes, and the code the answers rest on
- [x] Answer whether the aspiration can be met today, with the file each fact rests on (design §2)
- [x] Read what professional teams publish, from the primary pages (design §3, §18)
- [x] Write the design (`design.md`)
- [x] Have an independent reader check the draft against the spec, the PRD and the code; apply the findings (Results)
- [x] Give the user a plain zh-TW reading version
- [x] Converge the open items: this file holds them; Open items B of the earlier task points here
- [x] Record the lessons of the review in the KB
- [ ] The user decides U1–U6 (Open items A)
- [ ] After that: amend `docs/` as listed in design §14.1, capture the decisions in the KB, ingest the sources (Open items C)

## Acceptance criteria

1. `design.md` covers: the principle, where the product is today, professional practice, the design, the floor, threats, changes by area, the spec and PRD sentences it changes, a build order with drills, the decisions asked of the user, and the assumptions with what would falsify them. Observation: its headings.
2. Each statement about today's product names the file or record it rests on. Observation: design §2, second column.
3. Each practice the design relies on has a URL and is marked primary or secondary. Observation: design §3 and §18.
4. An independent reader reviewed the draft, and each finding is applied or answered. Observation: Results, "Independent review".
5. No file under `src/`, `test/` or `docs/` changed. Command: `git diff --stat 5b9e019 -- src test docs` prints nothing.
6. There is one list of what remains. Observation: Open items here; Open items B of `tasks/2026-12-12-acceptance-check-hardening/todo.md` points to it.

## Working notes

Decisions taken while writing, each with its reason:

- **The recommendation on the write scope changed from A to C.** Before the aspiration was stated, A was recommended: any path except what a check rests on, with unlisted files shown to the person. That rule is paid for by a person looking. Once the person is removed from the routine path, scope has to hold by itself, so the strict rule (C) is the one that fits, and its cost, an approval for every extra file, moves from the person to rules and an arbiter (design §5.2, §8.4).
- **"Another line" is the second step, not the first.** The user's example starts a separate line of work at once. The published practice is that the blocked agent first tries another way itself, under caps, and a separate role is started when that fails (design §8.2; Anthropic, auto mode). Told to the user as a correction of my earlier answer.
- **Self-approval is closed by isolation, not by a rule.** A rule that says "the executor may not approve" is read by the executor. The design removes the means: the work runs where the control socket and the checks are not reachable (design §5.1, §5.3). Basis: Stripe runs agents in isolated machines so that permission prompts are not needed; Anthropic reports that its classifier misses 17% of the actions it should stop.
- **What an executor writes about its own work is a claim, never a control.** Every value that decides who is asked is computed by the service or set by the rules or the evaluator (design §7, §8.3, §12). This came from the review.
- **The floor is defined by structure.** "Relaxing a criterion" cannot be decided by a program, so the design defines the one kind of change the system may take alone (design §8.4) and leaves every other change to a person.
- **The design lives in `tasks/`, not in `docs/` or `kb/`.** `docs/` changes only with the user's agreement, and `kb/wiki/` holds what was decided. Nothing is decided yet.
- **The zh-TW reading version is outside the repository.** Project documents are in English, and the repository is public, so the link to the user's private document is in the session report and not here.
- **Not split into workers** (`dispatch.md`): one document from one line of reasoning. Workers were used for reading only: two for the web pages, one for the independent review.

Assumption recorded: the user's aspiration is read as "a person is the last resort", not as "a person is never asked". The floor (design §12) is my proposal of what stays with a person; U2 asks the user to confirm it. Falsifier: the user's answer to U2.

Environment probe for T1: `bwrap --version` gives 0.6.1 and `sysctl kernel.unprivileged_userns_clone` gives 1 on the development machine, so the wall spike of stage 0 can run here without new privileges.

## Open items

This is the single list of what remains for this task and for Open items B of the earlier task.

### A. Decisions for the user

Each row has a recommended default. The reasons are in design §16 and the sections it names.

| # | Question | Recommended default |
|---|---|---|
| U1 | How much does the system decide on the first day of a project? | Balanced: `clarify`, `change`, `unblock` and `resume` decided by the system; `start` and `accept` in `shadow` for the first ten orders, then proposed for `auto` on the evidence. |
| U2 | Is the floor of design §12 the right list of what always stays with a person? | Yes as written. |
| U3 | May the evaluator stand in for a person's judgment, with the person sampling afterwards? | Yes, with a recorded run behind each `pass`; sample one closed order in five at first. |
| U4 | At `clarify`, may the system take the reversible default and record the assumption? | Yes, for questions about the project and choices inside the agreement. |
| U5 | May the rules the owner accepted in advance stand as the "independent authorization" of PRD R10 for more room to write and more budget, inside the bounds of the policy? Relaxed criteria stay with a person either way. | Yes. Without it, both wait for a person every time. |
| U6 | Build in the order of design §15, and amend the PRD, the spec and the plan as listed in design §14.1? | Yes. |

The two earlier questions need no separate answer. The write scope is C, enforced at import (design §5.2), if the user accepts the design. The order of the recorded items is replaced by the build order of design §15 (U6).

### B. Where the earlier recorded items go

Open items C of `tasks/2026-12-12-acceptance-check-hardening/todo.md` stays the record of each item. The design places them as follows; an item not named here is unchanged.

| Earlier item | In the design |
|---|---|
| An executor running as the person can run `vigivela approve` or `vigivela checks accept` | Stage 1: walls and the control token (§5.1, §5.3) |
| Writes that do not go through the mediated `publish` | Stage 1: import (§5.1, §5.2) |
| A command has the file access of the service's OS user | Stage 1: checks run behind the walls (§5.1) |
| Processes outside a check's process group | Stage 1: containment (§5.1) |
| Secrets in stored command output | Stage 1, with the redaction rule T5 |
| Proposal 6: stamp each order with how it was verified | Stage 2: the report's `autonomy` part (§11.1) |
| Proposal 8 and `stopConditions`: stop early on no progress | Stage 2: the ladder, `no_progress`, stop conditions (§8.2, §8.3) |
| Proposal 7: an observe mode for a new check | Stage 3: `shadow`, for every gate (§8.1) |
| Proposal 9: known-bad cases with answer keys | Stage 5: canaries (§10.2) |
| Proposals 10–13: how this repository is built | Not part of the design; unchanged |

### C. Recorded for later

- `kb/raw/sources/`: the six pages of design §18 are not ingested. Deferred: the design is not accepted, and an ingest writes summaries and wiki pages that would present its basis as settled. Ingest with the KB `ingest` workflow once U1–U6 are decided.
- `kb/wiki/decisions/`: capture the user's decisions on U1–U6 when they are made.
- `docs/vigivela-PRD.md`, `docs/vigivela-implementation-spec.md`, `docs/vigivela-implementation-plan.md`: the sentences of design §14.1, only with the user's agreement (U6).
- Implementation decisions T1–T6 (design §16) are settled in stage 0 and recorded with their reasons.
- Not in the design: where a delivered result lands when the person is working in the project directory (a branch or a merge request as the deliverable, PRD function 3); a resolver that runs beside a continuing worker; several orders at once.
- The two secondary sources (StrongDM through Simon Willison's report, and a summary of the Claude Code team's article on verification) were not read at their origin. Nothing in the design rests on them alone: holdout checks (§10.3) are marked as an option the owner turns on.

## Results

Starting commit: `5b9e019` on `feature/acceptance-check-hardening`.

### Checks

| Check | Result |
|---|---|
| `git diff --stat 5b9e019 -- src test docs` | no output: no code, test or product document changed |
| `bun run build`, `bun run typecheck`, `bun run test` | not run: this task changed no file they read. Nothing to run later for this task. |
| Design §2 against the code | each row read in the file it names, on this branch |
| Design §3 against the sources | five primary pages fetched and read in full by two reading workers; the quoted sentences were found on the pages. Two sources are secondary (Open items C). |
| Independent review of the first draft | done: eleven findings, all applied (below) |
| KB structural lint (`lint.ts` of the `kb-wiki` skill), after the lessons were added | 22 pages, 0 errors, 0 warnings, 0 info |
| The drills of design §15 | not run: they are the acceptance of the future stages, and none of it is built |

### Independent review

One reader with no part in writing the draft checked it against the spec, the PRD and the code. Findings and what was done:

| # | Finding | Applied in |
|---|---|---|
| 1 | "Tighten" and "relax" cannot be decided by a program; the floor left out stop conditions and constraints | §8.4 defines the autonomous change by structure; floor item 2 |
| 2 | The arbiter still received executor prose through the text of a proposed change | §7: the arbiter sees structure only |
| 3 | The worker could set the mark "needs a person" and choose the block kind that decides who is asked | §8.3, §9: the rules and the evaluator set the mark; a fixed category list; an unknown category goes to a person |
| 4 | The evaluator could be steered by the content of a candidate, or pass without running anything | §10.1: a `pass` counts only with a recorded run; §10.2: steering cases among the canaries, and `accept` stays in `shadow` until they are rejected |
| 5 | The import did not say what happens to links, special files, deletions and modes | §5.2: regular files only, links not followed, rules for deletion, rename, mode and size |
| 6 | Dropping the standing-check step of the write guard opened a hole when the owner accepts a new standing check after an approval | §5.2: the step stays and is evaluated against the checks as accepted now |
| 7 | An exception let a policy open the floor; "ceiling" was undefined | §12: external effects moved out of the floor, closed unless the policy names the class; §6: `ceilings` are required |
| 8 | Paths that spend without a bound: timed resume, repeated widening, counters reset by `retry` | §6, §8.1, §8.2: caps on every rung, persistent counters, one round per `retry` |
| 9 | A budget extension or a widening changed an approved revision, and PRD R10 asks for independent authorization | §8.4: each is a new revision with its own authorization; §11.2 and U5: the reading of R10 is the user's to accept |
| 10 | The design contradicted sentences of the spec without naming them, and called three contract changes additive | §14.1 lists the sentences with the proposed wording; §14 and T3 name the three changes |
| 11 | Smaller: one cap per rung, what `retry` means after a stop condition, canary wording, the requester label is supplied by the client | §8.2, §8.3, §10.2, §5.3 |

### Artifacts

- `tasks/2026-12-12-autonomous-delivery-design/design.md`: the design.
- A zh-TW reading version with a flow diagram, given to the user as a private document. It follows the design after the review; the design is the reference where they differ.
- `kb/wiki/lessons/acceptance-hardening.md`: three lessons from the review.

### Failed or pending

- Nothing failed.
- Pending: U1–U6 (Open items A). Until they are decided, nothing in the design is to be built, and the product documents are unchanged.
