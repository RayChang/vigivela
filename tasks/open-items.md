# What is still open, for the whole project

The one list of what past tasks left behind. Each task keeps its own Open items while it runs; when it ends, what is left goes here. **Read it before a plan is made or a next step is proposed, and change it when an item is settled.**

Made on 2026-12-20 from every Open items, Follow-ups and Pending section under `tasks/`, the unticked boxes, the Open questions of `kb/wiki/` and the "left for later" sentences of `docs/`, after the user asked why things kept being missed. The basis of each item: **tried** (seen in a run), **read** (seen in the code or document as it is on 2026-12-20) or **recorded** (taken from the task's record and not checked again).

## 1. Faults in what is built

| # | Fault | Basis | Who meets it | Recommended |
|---|---|---|---|---|
| 1 | **Fixed on 2026-12-20, not merged yet** (`bugfix/stop-call-at-start`, `tasks/2026-12-20-stop-call-at-start/todo.md`). A call stopped just after its start went on running under the sandbox runtime on Linux, and the service took it for gone | Tried before and after | Anyone on Linux with the default wall who cancelled, or stopped the service, at that moment | Merge |
| 2 | **Fixed on 2026-12-20, not merged yet** (`feature/notify-waiting-owner`, `tasks/2026-12-20-notify-waiting-owner/todo.md`). An order could stand still with nobody told: an unforeseen error in a step was only logged, and the order still read as being worked on. It is tried once more after five seconds and then waits for the owner | Brought about in drills before and after | Anyone, rarely | Merge |
| 3 | **An order's budget does not stop every call** of the model API: intake, `negotiate`, `judge`, `arbitrate` (`src/executor/model-api.ts`) | Read | Whoever pays by key | After the notice. `docs/vigivela-implementation-plan.md` recommends it right after the first version (`tasks/2026-12-14-judging-roles/todo.md`, item 8) |
| 4 | **One request can reach the model API up to four times** when a connection drops, and the usage record has one entry for it. Bun's `fetch` sends it again by itself where the connection was used before, and the provider's client, which the product makes with its default of two retries (`makeClient`, `src/executor/model-api.ts`), tries twice more where no answer had begun. Where the drop comes within the answer, `fetch` also joins the second answer to the part of the first | Tried on 2026-12-20 against a local stand-in without TLS (Linux, Bun 1.3.11, 5 runs of each case, all alike); not tried against the real service or on a Mac | Whoever pays by key | With 3. In the trial no retries in the client together with `connection: close` gave one arrival in every case; what then replaces the client's retry of a refused request (429, overloaded) is to be decided (`tasks/2026-12-15-openai-dropped-connection/todo.md`) |
| 5 | Work that is already running goes on when the day's token ceiling is reached | Read (spec, "Left for later stages") | A project with `auto` gates | Later |
| 6 | Checks accepted while a review runs are not seen by that review (`commandChecksOn`) | Read; not settled whether it is a fault | Rare | A drill decides |
| 7 | `.jj`, `.hg` and `.svn` are not left out of a work copy, so a hidden check committed there can reach a role (`NOT_COPIED`, `src/engine/workcopy.ts`) | Read | Projects not under git | Small; with another change there |
| 8 | The evaluator's copy of the project stays when the record of its call cannot be settled (`dispose`) | Read | Needs the database to fail | Small |
| 9 | `service.log` grows without a limit | Read | A service that runs for months | Small |

## 2. Decided or asked for by the user, and not built

| # | What | When | State |
|---|---|---|---|
| 10 | General checks that Vigivela runs on a project with none of its own (the other half of U11) | 2026-12-12 | Not designed |
| 11 | At `init`, find the rules a project already has and draft a policy and checks from them (U11) | 2026-12-12 | Not designed; waited for a real executor, which exists now |
| 12 | At least OpenAI, Gemini and Ollama's cloud beside Anthropic | 2026-12-14 | A client for OpenAI is written and nothing calls it. The user asked on 2026-12-18 about the Vercel AI SDK as the common layer; a trial comes first (`tasks/2026-12-18-setup-agent-choice/todo.md`) |
| 13 | The numbers at which acceptance without a person counts as failed (U13), "to be fixed before the pilot" | 2026-12-12 | **Not fixed, and the pilot is over.** Proposed: more than 1 in 10 audited acceptances wrong, more than 1 in 5 good deliveries sent back (`tasks/2026-12-12-blind-judge-spike/todo.md`) |
| 14 | Ordering by conversation in Claude Code | 2026-12-19 | To be designed with the plugin |
| 15 | A model for each role | 2026-12-19 | After 12; the model of each call is recorded since 2026-12-19 |

## 3. The large pieces ahead

16. The improvement plan's remaining steps (`tasks/2026-12-18-mechanism-improvements/plan.md`, Order of work): the notice of a waiting order is built (`feature/notify-waiting-owner`) and not merged yet.
17. The Claude Code plugin (phase 4 of the implementation plan).
18. Stage 6, learning from closed orders; then stage 7, follow-on work found from reports.
19. Codex CLI as an executor: listed by setup as not available in this version.
20. An installer, released programs, and starting the service with the machine (left out of setting up a machine).

## 4. Waiting for the user's word

21. `docs/vigivela-PRD.md`, R05, still says "API keys belong in a credential store", which the specification and `AGENTS.md` replaced on 2026-12-13 (read).
22. Details in the public history from before 2026-12-12: an account name and a home path (`tasks/2026-12-12-real-agent-wall-spike/todo.md`, item 3). Removing them means rewriting the history.
23. `main` holds the first commit only, 386 behind `develop` on 2026-12-20.
24. Whether "the person" of a decision should be more than the account's name (`tasks/2026-12-15-judging-roles-live-findings/todo.md`, item 5).

## 5. Smaller follow-ups, recorded and not checked again

- A correction run for the judging roles and for the model API's worker; a drill of the evaluator at judgment (`tasks/2026-12-19-answer-shape-recovery/todo.md`).
- A command that withdraws a policy; whether a change request should use an attempt (`tasks/2026-12-12-policy-and-rules/todo.md`).
- Handing an order to another executor without a second intake; more kinds of tool check; the effort a model is asked for (`tasks/2026-12-12-real-executors/todo.md`).
- What the roles were not shown to do with a real model; a resolver's default marked as an assumption; a drill with two revisions (`tasks/2026-12-15-roles-second-live-findings/todo.md`).
- A held gate in `doctor`; other notes of the judging roles (`tasks/2026-12-14-judging-roles/todo.md`, Follow-ups).
- Windows, and Linux that forbids user namespaces (`kb/wiki/decisions/autonomous-delivery.md`).
- What the specification leaves for later stages (its two sentences that begin "Left for later stages").

## 6. Records that were behind

Boxes left unticked though the work is on `develop`: the login renewal (`2026-12-14-default-wall-and-agent-login`, `2026-12-16-subscription-login-renewal`, `2026-12-17-claude-login-renewal`), Claude Code in the roles (`2026-12-14-judging-roles`, slice 9b), the choice in setup (`2026-12-18-setup-agent-choice`), and the "Ask before merging" of the tasks merged on 2026-12-19 and 2026-12-20. They are left as they were written; this list says how things stand.
