# Claude Code plays the judging roles

Step 2 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"). Written 2026-12-16 on branch `feature/claude-code-roles` from `develop` at `9609172`. A reader who did not write it checked the first draft against the design and the specification on 2026-12-16 ("drift found"); this version answers every finding (see "The check against the design" at the end).

## The decisions this rests on

- **D1 (the user, 2026-12-16).** "我現在將 Vigivela 的第一版驗收標準定義在 要能使用 Claude Code 訂閱制方式完整運行": the first version runs fully with Claude Code on a subscription.
- **D2 (the user, 2026-12-16, taking my recommendation).** Put to the user in these words: "方法二：分兩步做。驗收的 AI 先寫下要怎麼試，Vigivela 照著跑並記錄下來，再把紀錄交給它判斷。不用開窗。…動工前要先找一位沒參與過的檢查者，對照設計確認它沒有走樣。" (The evaluator first writes what to try; Vigivela runs it and records it; the records are then given to it to judge. No opening in the wall. Before building, a reader who was not involved checks it against the design.)
- **Slice 9b of stage 5** (`tasks/2026-12-14-judging-roles/todo.md`): "a role played by it needs a process started for a role call (recorded, and stopped after a restart, as an attempt's), with the project read-only. It could play `negotiate`, `arbitrate` and `resolve` that way. It cannot play `judge` as specified: a pass counts only with a run the service recorded (J9), and the agent has no way to ask the service for a run short of a tool bridge into the wall."

## The rules it must keep

Quoted from the design (`tasks/2026-12-12-autonomous-delivery-design/design.md`, sections 7 and 10) and the specification ("What stage 5 built"):

- R1. Each role "has its own request type, its own tools and no memory of another call".
- R2. The arbiter "is never shown a text an executor wrote: the request has no field for the goal, the scope, a constraint, the wording of a criterion, a stop condition or the reason given for the change". Design section 7: it "Cannot: see … file content".
- R3. The evaluator: "Nothing the worker said about its work is in the request: no summary and no answer text." It cannot edit the candidate.
- R4. "A `pass` counts only when it cites at least one run that the evaluator started through the service in that call and that ended by itself."
- R5. The resolver "reads the project as the worker does, with no tool that writes or runs".
- R6. Hidden paths: "the evaluator is kept from them as the worker is, at negotiation and at judging", and so is the resolver; "a link that leads to a hidden file is the hidden path".
- R7. "The service decides nothing by calling a role: it validates what the role returned, applies the owner's rules and the floor first, and acts. An answer out of shape is no answer."
- R8. The usage of a role is recorded with the phase the service names from the purpose of the call.
- R9. Claude Code is started non-interactively "with its own customizations off and no tool that runs a command" (stage 4); its login is never read, copied or passed on by Vigivela.
- R10. "A role conversation ends as a failed call after 12 model requests." A change the resolver proposes is completed by the adapter "with the budget and the impact study of the agreement in force and with its own capabilities".
- R11. `accept` in `auto` acts only after a clean canary run with the evaluator in force; a canary run asks the evaluator to judge on a copy of the project.

## What changes

### 1. A role may start a process (the service)

The tools of a role (`RoleTools`, `JudgeTools`, `ArbiterTools` in `src/executor/roles.ts`) can read and list the project, run a command (the evaluator when judging) and report usage; they cannot start a process. A role adapter with file access of its own, as Claude Code has, gets one more tool, `spawn(argv, options)`:

- **The view of the evaluator and the resolver** is what a work copy would hold, read-only: the project (for a canary run, the copy that run made) with the secrets directories, the hidden paths of the accepted checks (links that lead into them included) and `.git` absent. Of the project it holds what the model's own read tools may read (`src/engine/projectview.ts`); like every walled process it also sees the system's directories, the directories the owner adds and what the adapter needs (its program and its login file, read-only). No network but the hosts the adapter names, as for a work call.
- **The arbiter's process** starts behind the wall in an empty directory, with no view of the project: R2 and design section 7 forbid it file content. Its prompt is built from its request alone.
- A role's process is recorded on the role call, stopped when the call is stopped, and stopped after a restart if a crash left it running, as an attempt's process is. A canary run's judge calls have no role call of an order (`src/engine/engine.ts`, around line 3982): their processes are recorded on the canary run, stopped with it, and stopped after a restart; a run that a restart cut short ends as the specification says of it today. One process at a time within a call (as `ExecutorTools.spawn` already does; beyond the quoted words, harmless).
- No role is called where no wall is in force, as today.
- The model API adapter does not use the new tool.

**A hole found by the check, closed here for both executors.** The evaluator's commands (`tools.run`) see the project with only the secrets directories and the hidden paths taken out (`src/engine/engine.ts`, around line 2799); `.git` stays. A command such as `git show HEAD:<hidden path>` then prints a hidden file that is committed, and what the evaluator writes reaches the worker. This breaks R6 on the model API route today. The evaluator's commands get the same view as above, `.git` absent; the evaluator's instructions at negotiation say so, since its procedures name the commands it will run. A procedure already frozen that needs `.git` then ends in `cannot_judge` and a person judges it. Other stores of committed files (`.jj`, `.hg`, `.svn`) are left out of a work copy no more than they are today: an open item. Red first: a drill on the model API route with the stand-in model shows the hidden file through `git show` before the change, and not after.

### 2. Claude Code plays the resolver, the arbiter and the evaluator at negotiation

Each is one run of the unmodified program, started as a work call starts it (`-p`, `--safe-mode`, `--permission-mode` with no prompts, `--output-format json`, `--json-schema`, `--no-session-persistence`, the project's model, the login file shown read-only), with:

| Role | Tools of the program | Where | Answer |
|---|---|---|---|
| Resolver (`resolve`) | `Read`, `Glob`, `Grep` | the read-only view | the resolver's schema in `ROLE_SCHEMAS` |
| Evaluator (`negotiate`) | `Read`, `Glob`, `Grep` | the read-only view | the evaluator's review schema |
| Arbiter (`arbitrate`) | none (`--tools ""`) | an empty directory | the arbiter's verdict schema |

- **Instructions.** The prompt holds the role's request and instructions written for Claude Code: the model API's role instructions name the tools `list_files`, `read_file` and `run_command` (`src/executor/brief.ts`), so the text that names tools is written anew for `Read`, `Glob` and `Grep`; what the instructions say of the role itself is the same text.
- **The answer** is read as the model API's is: one JSON object, validated by the functions in `src/executor/roles.ts` (R7). An answer whose `kind` is `unavailable` or `error` is out of shape, as the model API refuses it (`src/executor/model-api.ts`, around line 302): a model may not make an order wait on a login or a quota it never met. A change the resolver proposes is completed with the budget, the impact study and the capabilities exactly as the model API adapter completes it (R10); that code is shared, not copied.
- **Limits of a call.** At most 12 model requests in one role call (R10), by the program's turn limit (documented: "`--max-turns` Limit the number of agentic turns (print mode only)", cli-reference): `--max-turns 12` for a call of one run, `--max-turns 6` for each of the two runs of a judgment. The program counts turns, not requests; a turn is one request of the model and its tools' results, so the limit is read as the program states it. What its JSON answer says at the limit is not documented; a run that ends without one valid answer fails the call, as any run does. The time limit of the project's executor (`callTimeoutSeconds`) covers the whole call, the commands of a judgment included: at the limit the running process or command is stopped and the call fails (specification: "A call that outlasts its time limit is stopped and is a failed call"). The billing source is checked before each start of the program, from a fresh probe; on another source the call is `unavailable` with reason `billing` and nothing starts.
- **Tokens. A decision for the user.** Whether a role is asked at all is decided by the service as today (tokens left, `limits.resolutionShare`). The program cannot be stopped at a number of tokens, so a call may use more than what was left; its usage is counted when it ends and no further call is made. This bends the specification's promise of `limits.resolutionShare`, "the share of the order's token limit that all the resolver's calls may use" (and the model API adapter's own stop, `src/executor/model-api.ts`, around line 279), so it is put to the user. Recommended: accept it for Claude Code and say so where the specification describes the field; on a subscription the excess is the plan's quota, not money, and Claude Code's work calls already have the same limit. Until the user answers, the resolver played by Claude Code is built but its drills hold the share as a check made before the call only.
- **Usage.** Each run of the program reports its usage under an ID of its own, `claude-code:<purpose>:<role call ID>:<run>`, so that two runs of one call, two calls of one revision and the cases and variants of a canary run are all counted (usage is stored with `INSERT OR IGNORE`, and a canary run's ledger drops a repeated ID across its cases). The model API adapter's role usage IDs have the same fault in canary runs today (they hold no order and no role call): corrected the same way, red first. The service gives the phase (R8).
- **What the program loads by itself.** The evaluator and the resolver start inside a view that may hold a `CLAUDE.md`, a `.claude/` folder or a `.mcp.json` that a worker delivered. Besides `--safe-mode`, which turns off "`CLAUDE.md`; Skills, plugins, and hooks; MCP servers; Custom commands and agents" (debug-your-config page), a role's process is started with `--setting-sources user` ("turn[s] off project configuration such as `.claude/settings.json`, `CLAUDE.md`, and `.mcp.json`") and `--strict-mcp-config`. Both are options of the command line; the documented variable `CLAUDE_CODE_DISABLE_CLAUDE_MDS` is not used, because the wall passes on only the service's own variables (`src/engine/wall.ts`) and a fixed value would need a new option of the wall. The user settings it may still load are those of the wall's own home, not the owner's. The arbiter's empty directory holds none of these files. A live run of step 5 of the first version plants a `CLAUDE.md` and a `.claude/settings.json` in the project and checks that the real program follows neither; no stand-in can show it.

### 3. Claude Code plays the evaluator at judgment, in two steps (D2)

One `judge` call of the adapter, two runs of the program inside it:

1. **What to run** (only where the request's `mayRun` is true). The program starts in the read-only view with `Read`, `Glob` and `Grep`, given the request as today (R3). It answers, in a schema of its own (added to `src/executor/roles.ts` with its validation), with at most 20 commands, each with the criterion it serves, the argument vector and, optionally, a time limit.
2. **The service runs them** through `tools.run`, the existing path: behind the wall, read-only, no network, recorded (R4). The adapter keeps for each command what came of it: the run's record, or that it was refused (the cap, the owner's rules), could not start, or was stopped.
3. **The judgment.** The program starts again in the same view with the same tools, given the same request and, for each command of step 1, what came of it: the run's ID, the criterion, the argument vector, how it ended (exit status, timed out, stopped) and its output as the model API's `run_command` returns it, or why it did not run. It answers with the verdicts in the model API's schema, citing run IDs.

Where `mayRun` is false, step 1 is skipped (no tokens are spent on it) and step 3 is told that no command may run. The service validates the verdicts as today. Both runs of the program happen within one call of the adapter, so "a run that the evaluator started through the service in that call" (R4) is unchanged: a `pass` counts when it cites at least one run of this call that ended by itself, whatever criterion that run was made for, as the specification allows; anything else is pending. Neither run can run a command itself (R9). Two role calls would break R4; that is why the two steps are one call.

### 4. What the specification and the plan say

In the specification:

- "Claude Code plays none of the roles yet, so with it every gate that needs one stays a person's" becomes what section 2 and 3 say.
- The paragraph on walls (around line 202, "A check command, and a process of an executor that writes through the service, find the project itself, read-only") gains the role's processes, their view and the arbiter's empty directory, and the evaluator's commands without `.git`.
- The tools of Claude Code (around line 132) gain the roles' tools.
- "Left for later stages: … Claude Code as a role" loses those words.

The plan's step 2 was corrected on 2026-12-16 on branch `docs/first-version-plan`: the arbiter in an empty directory, and a second run of the program within the same call.

## Not in this step

- A different executor for the roles than for the work (the project's one executor plays every role).
- The roles in the basic policy (step 4 of the first version).
- Renewing the login (step 1); a role's process uses the login as a work call does.
- More than two runs of the program in one judgment.

## Settled from the documentation (2026-12-16)

Read from code.claude.com by a subagent: `--safe-mode`, `--setting-sources`, `--strict-mcp-config`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS` and `--max-turns`, quoted in section 2. Not documented, and left to the live runs of step 5: whether the list of `--safe-mode` applies to `-p` alike, and what the JSON answer holds when the turn limit is reached.

## Acceptance criteria

Each passes as a drill with the stand-in program (`test/helpers/claude.ts`) or the stand-in model, from the compiled program, on Linux and on a Mac; no model, no network, no login.

1. With Claude Code as the project's executor and a policy that gives each gate to `auto`, the resolver, the arbiter and the evaluator (both purposes, and in a canary run) are called; a person is asked only where the rules say so.
2. The arbiter's process starts in an empty directory, and a marker planted in the goal, the scope, a constraint, a criterion's wording, a stop condition, a deliverable's description and the reason of the change is nowhere in its stdin, its arguments or its environment.
3. The resolver's and the evaluator's processes see the view read-only: a write by the stand-in fails, and the project is unchanged after the call.
4. A hidden path of an accepted check, a link that leads into one, the secrets directory and `.git` are absent from the view of every role's process, and from the view of the evaluator's commands on both routes (`git show HEAD:<hidden path>` prints nothing of the file; red first on the model API route).
5. At judgment, the commands of step 1 are run by the service and recorded; a `pass` of step 3 that cites them counts; a `pass` that cites no run, or a run ID the call did not make, is pending.
6. With `mayRun` false, step 1 does not start and a `pass` is pending.
7. A restart while a role's process runs leaves no process behind, and the call is recorded as of unknown size, as today.
8. The usage of every run of the program is recorded, two runs of one call, two calls of one revision and every case and variant of a canary run included, with the phase of the call; the same for the model API's roles in a canary run (red first).
9. On another billing source the program is not started and the call is `unavailable` (`billing`).
10. An answer of the program whose `kind` is `unavailable` or `error` is out of shape, and a person decides.
11. `bun run build`, `bun run typecheck` and `bun run test` pass on Linux and on a Mac.

## Slices

1. The service: the evaluator's commands without `.git` on both routes (red first); `spawn` for the roles with the view, the arbiter's empty directory, recorded and stopped as an attempt's process; usage IDs with the role call on the model API route (red first). Drills 2 to 4, 7 and the model API half of 8, with the stand-in executor of the tests.
2. The Claude Code adapter: `resolve`, `arbitrate`, `negotiate`, the shared completion of a change, the guard of drill 10, the usage IDs. Drills 1 (without judgment: `acceptance.evaluatorMayJudge` false, so that `accept` does not wait for canaries), 8, 9, 10.
3. The Claude Code adapter: `judge` in two steps; a canary run's processes recorded on the run. Drills 1, 5, 6, and 7 for a canary run.
4. The specification, the knowledge base, the whole suite on Linux, then the Mac.

## The check against the design (2026-12-16)

Second round, the same reader on the revision: drift found in four places and three notes, all answered above: the variable the wall cannot pass on (dropped), the share of the resolver's tokens (put to the user), usage IDs in canary runs (the role call in the ID, both routes), a canary's process (recorded on the canary run), the time limit (the whole call), `.git` and frozen procedures (instructions, open item for other stores), and the view's wording.

First round:

A read-only reader in a fresh context, given the design, the specification, the stage 5 records, the plan and the code, and not my view, answered: drift found. What was found and where it is answered:

| # | Finding | Answered in |
|---|---|---|
| 1 | `.git` visible: a hidden file committed to git reaches the evaluator through `git show`, on the model API route today too; Claude Code's `Read` would read `.git` | section 1, drill 4 |
| 2 | Canary runs judge on a copy of the project; the first draft said nothing of it | section 1, drill 1, slice 3 |
| 3 | No cap of 12 model requests, no stop at the tokens left | section 2 "Limits", "Tokens" |
| 4 | What the time limit covers; billing checked before each start | section 2 "Limits" |
| 5 | Usage IDs of a work call would collide for roles | section 2 "Usage", drill 8 |
| 6 | The resolver's change must be completed as the model API does | section 2 "The answer" |
| 7 | A model's answer of kind `unavailable` or `error` must be refused | section 2 "The answer", drill 10 |
| 8 | Step 1 ran even where no command may run; step 3 not told what came of each command | section 3, drill 6 |
| 9 | A false claim that a reading-only criterion cannot get a counted pass | section 3 |
| 10 | Files the program loads by itself from the project | section 2, "Settled from the documentation" |
| 11 | Instructions name the model API's tools; step 1 needs its own schema | section 2 "Instructions", section 3 |
| 12 | The specification changes in more places; the plan said "a second call" | section 4 |
| 13 | Drills: more markers, a link into a hidden path, `.git` | drills 2 and 4 |
