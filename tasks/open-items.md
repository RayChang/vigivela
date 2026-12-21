# What is still open, for the whole project

The one list of what past tasks left behind. Each task keeps its own Open items while it runs; when it ends, what is left goes here. **Read it before a plan is made or a next step is proposed, and change it when an item is settled.**

Made on 2026-12-20 from every Open items, Follow-ups and Pending section under `tasks/`, the unticked boxes, the Open questions of `kb/wiki/` and the "left for later" sentences of `docs/`, after the user asked why things kept being missed. The basis of each item: **tried** (seen in a run), **read** (seen in the code or document as it is on 2026-12-20) or **recorded** (taken from the task's record and not checked again).

## 1. Faults in what is built

| # | Fault | Basis | Who meets it | Recommended |
|---|---|---|---|---|
| 1 | **Fixed and on `develop` since 2026-12-20** (`tasks/2026-12-20-stop-call-at-start/todo.md`). A call stopped just after its start went on running under the sandbox runtime on Linux, and the service took it for gone | Tried before and after | Anyone on Linux with the default wall who cancelled, or stopped the service, at that moment | Nothing |
| 2 | **Fixed and on `develop` since 2026-12-20** (`tasks/2026-12-20-notify-waiting-owner/todo.md`). An order could stand still with nobody told: an unforeseen error in a step was only logged, and the order still read as being worked on. It is tried once more after five seconds and then waits for the owner | Brought about in drills before and after | Anyone, rarely | Nothing |
| 3 | **Fixed and on `develop` since 2026-12-20** (`tasks/2026-12-20-model-api-cost-limits/todo.md`). An order's token limit did not stop every call of the model API: the intake, `negotiate` and `judge` went on | Tried before and after, against local stand-ins | Whoever pays by key and set a token limit | Nothing |
| 4 | **Fixed and on `develop` since 2026-12-20** (the same task). One request could reach the model API up to four times when a connection dropped, and left no usage entry | Tried before and after, against local stand-ins with Bun 1.3.11 and 1.4.5; not against the real service | Whoever pays by key | Nothing |
| 26 | **An approved order does not outlast a used-up subscription limit** (5 hours or a week). Each call that meets the limit uses one of the order's attempts (3 by default, `attemptsUsed` in `src/engine/claims.ts`). Under the basic policy the service retries after 30, 60 and 120 seconds, and the order is then left with `fail` and `cancel`, also once the limit is over; where a person retries, the third failure is the last. At intake the service gives up after about half an hour and a person can retry. The design says that such a wait ends when the window ends; that was put off (`tasks/2026-12-12-ladder-without-model/todo.md`, D10 and open item 8) and was missing from this list until 2026-12-20 | Tried on 2026-12-20 with the scripted executor and shortened waits; never met with the real program | Whoever works on a subscription | **Under way.** The specification (`tasks/2026-12-20-subscription-limit-wait/spec.md`) was agreed by the user on 2026-12-21. On `develop` since 2026-12-21 (`1509e55`): such a call uses no attempt, and the service goes on by itself until the limit ends. The judging roles wait as well (slice 2), on `develop` since 2026-12-21 (`0790fd7`). The try is made a minute after the time the limit ends where Claude Code names it (slice 3), on `develop` since 2026-12-21 (`1109872`). Next: the judging roles wait as well, then the exact time |
| 5 | **Set aside, 2026-12-20:** work that is already running goes on when the day's token ceiling is reached. The user wants no token limits for now (29) | Read | Nobody under the basic policy once 29 is merged: it names no day's ceiling (`feature/basic-policy-without-token-limits`, 2026-12-21). Still met by a project that keeps the earlier basic policy (3,000,000 a day) until its owner accepts the new one, and by a policy file of a project's own that names `ceilings.dailyTokens` | Nothing |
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
| 27 | `vigivela login` and `vigivela logout`: `login` always asks for the coding agent and puts the new login in the place of the one before, after which the orders that waited for a limit or a login go on by themselves; `logout` clears Vigivela's own login. Today `setup` offers no other account while the login works | 2026-12-20 | The user's own design; drafted with 26 (section 3a, slice 3) |
| 28 | **Decided by the user, 2026-12-20:** the service waits by itself until the limit ends, however far off, and asks nobody; a change of account with `vigivela login` is another way a limit ends | 2026-12-20 | Part of 26 and 27 |
| 29 | **No token limits for now**, until there is enough data to judge them by (also 2026-12-19). The executor's limit is off unless the owner sets it, and stays as it is. The basic policy does name limits: 400,000 for an order it lets in, 600,000 an order, 3,000,000 a day (`BASIC_POLICY_TEXT`, `src/project/policy-file.ts`) | 2026-12-20 | **Built on the branch `feature/basic-policy-without-token-limits` (2026-12-21)**, not merged (`tasks/2026-12-21-basic-policy-token-limits/todo.md`): the basic policy names no token limit and keeps the ceiling of 20 orders a day; a policy may leave `maxTokens`, `orderTokens` and `dailyTokens` out, and one that names them works as before. A project gets the new basic policy only when its owner accepts it. The user agreed to the sentences of the specification on 2026-12-21. The whole suite passed on the Mac with 24 and 30 (2026-12-21); waits for the run on Linux and the user's word to push |
| 24 | **A complete audit trail**, in principle everything that can be recorded, and with it who made a decision in more detail than the account's name | 2026-12-20 | Not designed; gets a specification of its own. First question, what is recorded today and what is not, answered on 2026-12-21: `tasks/2026-12-21-audit-trail-inventory/inventory.md` (gaps ranked in its section 5; the first is who made a decision, since a person is named only by the operating system's user name the command reports). The content of a key or a login is never recorded. The account's name and address are kept out of every record today, which the specification has to settle anew |
| 30 | **Take stock of the tests and shorten the whole suite.** The user asked on 2026-12-21, seeing the tests grow with each task, whether all of them are needed. Find tests that check the same thing, drills that a unit test can replace, and drills that wait in real time; keep every test that caught a real fault. The aim is the time to wait before a merge, not the number of tests | 2026-12-21 | Stock taken (`tasks/2026-12-21-test-stock-taking/inventory.md`). First half built on 2026-12-21 (`tasks/2026-12-21-shorter-drill-waits/todo.md`): `drill-notify` and `drill-wait` no longer wait for the product's intervals, 192 s to 42 s and 61 s to 18 s on the Mac, every check kept; the Mac's whole run went from 1645 s to 1467 s. The second half (`SECOND_TRY_MS`, the renewal limit) waits for 26 and 27. Measured on the Mac's whole run of `9939cdb`: 549 unit tests took 0.4 minutes in all and 830 drills 25 minutes; the slowest drill file, `drill-notify`, took 3.1 minutes for 10 tests. On Linux the whole suite takes about 43 minutes. Counted as written in the test files: about 315 tests on 2026-12-13, 780 on 2026-12-16, 940 on 2026-12-18, 1080 on 2026-12-20 and 1110 on 2026-12-21; a run counts 1340, because some run once for each of several inputs |
| 31 | **Vigivela gives the worker the habits of writing tests by default**, without the project having to write them down: the cheapest level that shows a fault, extending before adding, no waiting in real time (the rules written into the user's and the project's agent rules on 2026-12-21). Today the worker gets them only from the project's own `AGENTS.md` or `CLAUDE.md`, which Vigivela finds and hands on as context (`src/project/discovery.ts`, `INSTRUCTION_FILES`) | 2026-12-21 | Not designed; a change of the product, so the documents in `docs/` change with the user's agreement. Not checked: whether Claude Code behind the wall reads the user's own settings as well |

## 3. The large pieces ahead

16. After 26 and 27: the improvement plan's remaining steps (`tasks/2026-12-18-mechanism-improvements/plan.md`, Order of work): the notice of a waiting order is on `develop` since 2026-12-20.
17. The Claude Code plugin (phase 4 of the implementation plan).
18. Stage 6, learning from closed orders; then stage 7, follow-on work found from reports.
19. Codex CLI as an executor: listed by setup as not available in this version.
20. An installer, released programs, and starting the service with the machine (left out of setting up a machine).

## 4. Decided, for the formal release

22. **Done and closed on 2026-12-21** (`tasks/2026-12-21-public-history-cleanup/todo.md`): the details in the public history from before 2026-12-12 are cleared from every commit on `develop` and `main`. GitHub still shows an old commit to whoever knows its ID; the user decided to leave it at that.
23. `main` holds the first commit only. It is brought up to date at the formal release (the user, 2026-12-20).

## 5. Smaller follow-ups, recorded and not checked again

- A correction run for the judging roles and for the model API's worker; a drill of the evaluator at judgment (`tasks/2026-12-19-answer-shape-recovery/todo.md`).
- The model API's answer when a spend limit the owner set at the provider is reached blocks the order, where the spent monthly cap has it wait (`tasks/2026-12-20-model-api-cost-limits/todo.md`, Follow-ups).
- The evaluator and the resolver at a used-up subscription limit: their call is not retried and a person decides. First follow-up of 26.
- What Claude Code returns when the limit is reached: seen only shortly before it. `at-the-limit.sh` beside the draft of 26 shows it when the owner runs it then.
- A command that withdraws a policy; whether a change request should use an attempt (`tasks/2026-12-12-policy-and-rules/todo.md`).
- Handing an order to another executor without a second intake; more kinds of tool check; the effort a model is asked for (`tasks/2026-12-12-real-executors/todo.md`).
- What the roles were not shown to do with a real model; a resolver's default marked as an assumption; a drill with two revisions (`tasks/2026-12-15-roles-second-live-findings/todo.md`).
- A held gate in `doctor`; other notes of the judging roles (`tasks/2026-12-14-judging-roles/todo.md`, Follow-ups).
- Linux that forbids user namespaces (`kb/wiki/decisions/autonomous-delivery.md`). Windows is not supported for now and is not an open item (the user, 2026-12-20).
- What the specification leaves for later stages (its two sentences that begin "Left for later stages").

## 6. Records that were behind

Boxes left unticked though the work is on `develop`: the login renewal (`2026-12-14-default-wall-and-agent-login`, `2026-12-16-subscription-login-renewal`, `2026-12-17-claude-login-renewal`), Claude Code in the roles (`2026-12-14-judging-roles`, slice 9b), the choice in setup (`2026-12-18-setup-agent-choice`), and the "Ask before merging" of the tasks merged on 2026-12-19 and 2026-12-20. They are left as they were written; this list says how things stand.
