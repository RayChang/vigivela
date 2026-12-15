# 2026-12-12 Autonomous delivery design

User request (2026-12-12, zh-TW), in four steps:

1. Discuss the two open questions of `tasks/2026-12-12-acceptance-check-hardening/todo.md`, Open items B: how far an executor may write (A, B or C), and which recorded item to do first. No code is to change.
2. Before deciding, the user stated an aspiration: while an order is processed to completion, a person should take part as little as possible, and the architecture should be designed with ambition. Their example: with the strictest write rule (C), an AI that is blocked "直接開另一條線自己去研究解決方法來達成目的". They asked whether that is possible today.
3. "那根據我的期許，專業的 AI 團隊專家會怎麼做？"
4. "好的請寫成一份完整的設計 / 那這樣一開始的那兩題還要回答嗎？"
5. "好都先照建議做": U1–U6 are decided as recommended. In the same message the user asked for three questions to be kept in a memo (Open items D).

Branch `feature/acceptance-check-hardening`, worktree `.worktrees/feature-acceptance-check-hardening`, starting at `5b9e019`. This task writes documents only.

The design is `design.md` in this folder. The user accepted it on 2026-12-12 by deciding U1–U6 as recommended (Open items A). Building it is a task of its own: `tasks/2026-12-12-isolated-work-and-import/`.

## Checklist

- [x] Read the open items, the spec, the PRD, the product definition, the plan (§1–§5), the KB pages on acceptance and execution routes, and the code the answers rest on
- [x] Answer whether the aspiration can be met today, with the file each fact rests on (design §2)
- [x] Read what professional teams publish, from the primary pages (design §3, §18)
- [x] Write the design (`design.md`)
- [x] Have an independent reader check the draft against the spec, the PRD and the code; apply the findings (Results)
- [x] Give the user a plain zh-TW reading version
- [x] Converge the open items: this file holds them; Open items B of the earlier task points here
- [x] Record the lessons of the review in the KB
- [x] The user decides U1–U6 (Open items A): all as recommended, 2026-12-12
- [x] Keep the user's three questions (Open items D)
- [x] Carried by the build task `tasks/2026-12-12-isolated-work-and-import/`: amend `docs/` as listed in design §14.1, capture the decisions in the KB, ingest the sources (Open items C). Done there: the documents in `7d24e0a`, the decisions in `kb/wiki/decisions/autonomous-delivery.md` (ticked 2026-12-15 on review)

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

### A. Decisions for the user (all decided 2026-12-12: as recommended)

The user answered "好都先照建議做". Each row stands as its recommended default. The reasons are in design §16 and the sections it names.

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

### D. Memo: five questions the user raised (four on 2026-12-12, the fifth on 2026-12-14)

Kept at the user's request (the fourth was raised in two side questions before the wall was built and again after it; the fifth was added on 2026-12-14: "那也將這個更新到先前紀錄的備忘錄裡"). Each has what was found and what is proposed. The first four are decided: the decision is the last entry of each. The fifth is not decided yet.

1. **Where do a project's rules come from?**
   - The user's concern: a project will often have none of the rules the design relies on. Their proposal: Vigivela ships default check rules; and a skill runs at `vigivela init`, in which the AI works the rules out with the person from the structure of the project, or scans the project for the rules it already has, and stores them for Vigivela to use while it processes orders.
   - Found: this is a gap in the design. With no accepted policy every gate is `person` (design §6), so a project without rules gets no autonomy at all, and U1 names a starting policy without saying who writes it. The product already has the place for it: initialization discovers skills and knowledge sources and shows them for confirmation (product definition §2), and checks are accepted by digest.
   - Proposed: design it before stage 3 is built, as part of that stage. Three parts: a starting policy that ships with Vigivela; discovery at `init` of the rules a project already has (its build, test and lint commands, its CI configuration, its agent instructions, the paths it protects); and a draft policy and draft checks that the AI writes from them and the person accepts once.
   - Constraint: the AI drafts and only the person accepts (design §12, item 1). Open: what a default check can be, given that the service executes project content only after the owner accepted it.
   - **Decided by the user on 2026-12-12** ("如果專案本身沒有檢查規則那就…用 vigivela 提供基礎通用的檢查條件"): a project that has no check rules of its own uses the basic, general ones Vigivela provides. Written into `design.md` as U11. Still to settle when stage 3 is designed: what the basic set holds, how it comes into force for a project (item 1 of the floor), and the open point above.
2. **Does the goal of continuing by itself still exist?**
   - The user's goal: after an order finishes, find follow-on work from its report, open those orders automatically (in the database) and continue, so that the project improves recursively.
   - Found: yes, in the PRD, as R09 (Autonomous progress: "select the next eligible job") and R10 (Continuous improvement: "candidate improvement orders"), delivered in M2 (scheduled scanning) and M3 (propose improvements). It is not in the implementation plan, which covers M1 only, and not in the design of this task, which covers one order.
   - What is written differs from the user's goal in three ways. The PRD speaks of candidates that need authorization; nothing says they start by themselves. The sources it names are goals, the backlog, scheduled signals, scans, returned work, retries, costs and gaps in outcomes; the report of a finished order is not named as a source. R10's improvement orders are about how work is delivered, while the user's goal is about the project.
   - Proposed: add a stage after stage 6 to the design, "next work": candidates taken from a closed order's report (what stayed unresolved, what was left out at import, the assumptions taken), admitted by the owner's rules like any other order (design §6), each with a measure fixed in advance (R09: "a metric to verify its value"), inside the ceilings, with rejected candidates remembered. The user confirms this reading before it is designed.
   - **Decided by the user on 2026-12-12** ("「自動找接續工作」可留到第六階段之後"): it is a stage after stage 6. Written into `design.md` as U12. The reading above is confirmed with the user when that stage is designed.
3. **If it had failed after three months of use, where?**
   - My judgment, not a finding: at acceptance without a person (design §10). The goal needs three things: the AI can do the work, it cannot damage anything, and the system can tell finished from unfinished without the person. The second can be proven by tests before use. The third can only be measured in use, and it is the assumption of design §17 with the least evidence behind it.
   - How it would look: orders close as passed and are wrong, the person finds out, and turns the `accept` gate back to `person`; or most criteria cannot be judged by a tool and every order ends with the person anyway. Either way the product becomes a slower route to the same coding agent.
   - Why this one: most projects have few checks a tool can run (the same root as question 1); the evaluator is the same kind of model as the worker; the published numbers are not reassuring (a 17% miss rate in Anthropic's own gate; "skew positive" graders); and the goal of question 2 multiplies it, since each follow-on order builds on a result nobody verified.
   - Next most likely: the walls stop real tools from working (visible in the first week, not the third month); the coding agents themselves gain these abilities and the added layers cost more than they save; nobody maintains the rules.
   - Proposed: test the weakest assumption first, not last. The build order puts the evaluator in stage 5. A small experiment can run right after stage 1: give an AI judge, blind, the known-bad cases this project already has with their answers (`tasks/2026-12-12-acceptance-check-hardening/mutations/mutations.json`) mixed with clean ones, and count the bad ones it lets through. Also fix, before the pilot, the numbers at which the approach is judged to have failed (share of orders closed with no person; share of sampled orders with a missed defect). Both are the user's to decide.
   - **Decided by the user on 2026-12-12** ("可以"): the test is run early. Written into `design.md` as U13. The numbers at which the approach counts as failed are still to be fixed, before the pilot, with the result of the test at hand.
4. **Is the wall necessary, and what does it become on a Mac or on Windows?**
   - The user's concern: the wall brings many limits and looks as if it keeps the AI from doing real work; it is tied to Linux ("建立沙盒是必要的嗎？").
   - Found, what needs a wall: three promises. The worker cannot decide in a person's name (the control token and the database are the user's own files, so a process of the same user can read or change them). It cannot change what the order does not deliver (the import decides what enters through the service; a process outside a wall can write the project directly). It cannot read the user's credentials. Without a wall each rests on the worker behaving. Where a person approves the start and looks at the result, that is how coding agents are used today, and the work copy and the import still do their part. With a gate in `auto` nobody looks.
   - Found, what is not proven: the wall was exercised with the scripted executor only. Whether a real agent finishes real work behind it is unknown. Expected obstacles: no network (the model service, installing packages), no version history in the copy, checks that write build output into the project, tools installed under the home directory. Question 3 above already named "the walls stop real tools from working" as the next most likely failure.
   - Found, outside this project (documentation read on 2026-12-12, https://code.claude.com/docs/en/sandboxing): Claude Code has a sandbox of its own. It uses bubblewrap on Linux and on WSL2 and Seatbelt on macOS, with a file layer and a network layer that lets named domains through a proxy. It covers shell commands only: the agent's own file tools are governed by permission rules, and MCP servers and hooks run outside it. So the mechanism chosen here is the one the agent's maker uses, and a route for a Mac and for Windows (through WSL2) exists already.
   - Found, as built: without a wall the service starts no executor process unless the owner sets `VIGIVELA_WALL=off`. Nothing ties the wall to the gate modes yet (they are stage 3).
   - Proposed: (a) the wall is what autonomy requires, not what the product requires. A rule for stage 3: a gate can be `auto` only where a wall is in force; elsewhere every gate is `person`. (b) Three levels: no wall (a person at every gate); the agent's own sandbox, where this project's wall does not exist (weaker: it is set on the agent's side and does not cover everything; which gates it may open is to be decided); this project's wall around the whole agent (Linux), needed for full `auto`. (c) Before stage 2, a small experiment with a real agent on one small real task, done two ways: behind this project's wall with a way out to the model service only, and with the agent's own sandbox. Record what breaks. It answers with evidence whether the AI can work in there and whether this project needs a wall of its own.
   - The user's requirement, stated on 2026-12-12 after reading the above: Vigivela will run on other operating systems than Linux, so a wall that exists only on Linux is not enough. The design's premise for the wall, "the first deployment: one Linux machine, one OS user" (design §5.1), no longer bounds it.
   - Found, on what needs the network (the user asked whether everything behind the wall needs it): no. Check commands and the work itself (reading and changing files, running the project's own tools) need none. The one thing that always needs it is the agent talking to its model service. Installing packages and fetching documentation need it sometimes. Where the part that talks to the model runs is a choice: the agent's own sandbox keeps that part outside and confines only the commands it runs.
   - Found, a ready-made engine (documentation read on 2026-12-12, https://github.com/anthropics/sandbox-runtime): a tool and library that confines an arbitrary process, with Seatbelt on macOS, bubblewrap on Linux and a Windows mode that needs a machine-wide install. Its network is closed by default and opened by a list of domains (wildcards, ports), with a check of the address a name resolves to. Version 0.0.81. Not checked: whether it works from the compiled executable, its licence, and how complete the Windows mode is.
   - Proposed, the list of domains (the user asked whether the owner has to set it): not typed by hand. The adapter knows the host of its model service. `init` proposes the hosts the project's package manager uses. The owner accepts the list once, as part of the policy. A domain outside it is a change that the rules or a person decide, and the worker can never change the list. The documentation warns that a broad domain is a way out for data, so the list stays short.
   - Proposed, platforms: keep one wall interface (it exists: `bwrap`, `off`, `unavailable`) and choose the engine by platform. Before a second wall is written by hand, try the ready-made runtime as the engine for all platforms: experiment (c) gets it as a third way. A Mac is needed for the Mac run; the development machine is Linux.
   - Experiment (c), run on 2026-12-12 with the user's agreement (`tasks/2026-12-12-real-agent-wall-spike/spike/results.md`). A real agent finished a small task behind each kind of wall in about the time it took without one. The agent's own sandbox and the sandbox runtime worked with the user's setup unchanged and limited the network by a list of domains (none for the commands; the model service only for the whole agent). This project's wall refused every command on the first try, because the user's agent settings name a hook that lives elsewhere under the home directory; with four folders listed and the host's network shared, it passed. A key can stay outside the wall: a process behind the product's wall, with no network and no key, reached the model service through a forwarder outside that added a made-up key. Not shown: a Mac, Windows, a task that needs the network, a long task, an agent that tries to get out.
   - On calling the model with an API key (the user asked whether the present approach meets obstacles): it depends on where the call is made. If the service calls the model and only the commands run behind the wall, the wall needs no network and no key, and the service counts every call, so a spending ceiling is easy to hold. If the whole agent runs behind the wall, it needs a way to the model service and must not hold the key itself; a forwarder outside that adds the key works for a plain request (shown), and the sandbox runtime has a setting for the same, marked experimental. Not built: where the key is kept (AGENTS.md, Secrets: the OS credential store, by reference) and the ceilings (stage 3).
   - Proposed after the experiment: (d) the sandbox runtime becomes the engine of the wall on every platform, behind the wall interface that exists, with the state and runtime directories and the home directory on its deny list; this project's bubblewrap wall stays until that is shown to work from the compiled program, then goes. Reasons: it brings the list of domains and the Mac and Windows modes this project would otherwise write and keep secure itself, and it is the engine the agent's maker uses. Against: version 0.0.x; on Linux it needs two more programs (`socat`, `ripgrep`) besides `bwrap`; it shows everything that is not denied, where this project's wall shows only what is listed. (e) For the model-API executor of stage 4 the service makes the calls and only commands run behind the wall. (f) The Mac round is run by the user before (d) is decided.
   - The Mac round (f), run on 2026-12-12 by an agent session on the user's Mac, twice (`tasks/2026-12-12-real-agent-wall-spike/spike/results.md`). The first try measured only the agent's own sandbox: in the other two rounds the agent asked for its commands behind a wrapper that the experiment's list of permitted commands did not cover. With the list widened, all three rounds finished the task in 18 to 20 seconds. The agent's own sandbox: stand-ins hidden, no network for commands. The sandbox runtime around the whole agent: stand-ins hidden, the model service reachable and nothing else, the agent's login working inside. So on a Mac the two ready-made walls behave as on Linux, with the same settings. This project's own wall cannot run on a Mac. Still not shown: Windows, the sandbox runtime from inside the compiled program, a task that needs the network, a long task.
   - **Decided by the user on 2026-12-12 ("好採用你的建議")**, each as recommended, and written into `design.md` as U7 to U10: (d) the sandbox runtime becomes the engine of the wall, pinned, with this project's wall kept until the stage 1 wall drills pass with it from the compiled program (stage 1b); (a) a gate is `auto` only where a wall is in force; (e) with an API key the service calls the model outside the wall and the commands inside have no network; stage 2 starts now and does not wait for stage 1b. Items 1 to 3 of this memo are still the user's to decide.
5. **What does it take to use another model provider?**
   - The user's question (2026-12-14), after the live check with a key of the one provider that is built: "要是換成別的是要另外提供 api 位置嗎？還是說 vigivela 已經先定義好主流 LLM 服務商的 api 呼叫端點了？"
   - Found: neither. The model API route is one provider's Messages API through that provider's own client (`src/executor/model-api.ts`; S29 of `tasks/2026-12-12-real-executors/todo.md`). No other provider's address is defined anywhere, and an address alone would not do: another provider's protocol differs, so it needs an adapter of its own.
   - Found, what can be changed today: the key (another line of the key file); the model of the same provider (named when the executor is chosen); the address, with `VIGIVELA_MODEL_API_URL` in the service's environment, for a gateway that speaks the same protocol. Who pays then names that host and is agreed to again.
   - Found, in the product documents: the PRD asks that a project can work "independently of any particular … model provider" and that "each additional provider must pass the same contract tests", and lists the choice of the API provider among the open release decisions. The contract suite the two adapters share exists, and the key stores of stage 4's fifth slice take a key of any provider. So one more provider is one more adapter that passes that suite.
   - Proposed: the next adapter is one for the chat-completions protocol that many providers and local model servers share, with the address given by the owner. That many share it is general knowledge and was not checked here. Build it as a slice of its own after stage 5 and before a public release; sooner if the user wants to work with another provider.
   - Read on 2026-12-14: for OpenAI the Responses API would be the better protocol, because a person's ChatGPT plan can be used through it (`tasks/2026-12-14-default-wall-and-agent-login/todo.md`, "What the providers' terms allow"). Chat completions remains the one for Gemini and Ollama.
   - **Not decided.** No answer is needed to go on. The same item is Open item 7 of `tasks/2026-12-12-real-executors/todo.md`.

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
- U1–U6 were decided as recommended after this section was first written (2026-12-12). The amendments to `docs/` and the build are carried by `tasks/2026-12-12-isolated-work-and-import/`.
- Pending: the four proposals of Open items D.
