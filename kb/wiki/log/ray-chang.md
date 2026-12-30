# Wiki — Log (ray-chang)

> Append-only. Newest entries at top. One log file per developer.

---

## [2026-12-31] capture | A model and an effort for each step
- Page created: [[decisions/step-models]]. Updated: [[decisions/judging-roles]] (an open question resolved), [[decisions/delivering-by-itself]] (both looks at once), `overview.md` (as of 0.9.0), planned versions in [[decisions/machine-setup]], [[decisions/agent-order-skill]], [[decisions/autonomous-delivery]], [[product/product-scope]].

## [2026-12-30] capture | What the first real project showed after 0.8.4
- [[lessons/mac-wall]]: three entries (a trial without the hidden state directory, linked worktrees and Turborepo's cache, a test directory named `.cache`).

## [2026-12-30] capture | What building the open room of a project's command taught
- Pages updated: [[lessons/mac-wall]] (five entries: a pattern for services, a server and the local network, `netstat` from a compiled program, the length of the rules, a test and the owner's clipboard), [[lessons/checks-behind-the-wall]] (three: sockets in what is shown, logins by other variables, a saving that hid a flaky check)
- Decisions: [[decisions/sandbox-runtime-wall]] (a project's command has a room of its own), [[decisions/command-checks]] (a command that fails is run once more; the rule of one run is outdated)

## [2026-12-30] capture | A page for a project's settings
- [[decisions/dashboard]]: why the page proposes nothing, and why it says what each change does to orders under way.
- `overview.md`: as of 0.8.3.

## [2026-12-30] verify | Drift audit: the whole wiki against the code at 0.8.2
- Scope: every decision, contract, delivery, integration, product and lesson page. Skipped: `summaries/` (they follow the raw sources).
- Drifts fixed, each with what it was and is on its page: autonomous-delivery (stages 4 and 5 are built; the default wall), sandbox-runtime-wall and claude-code-executor (the login is renewed; checks by name), model-api-executor (`run_check`), judging-roles (what changes where nobody is asked), engine-and-acceptance, command-checks, acceptance-hardening, runtime-and-service (protocol 2), sqlite-record, machine-setup, key-stores, order-and-report, order-lifecycle, task-acceptance, product-scope, execution-routes; and the tripwires of twelve lesson pages (renamed tests, a rule on attempts that no longer holds).
- `overview.md` rewritten: it told the design of 2026-12-11.
- Open questions: resolved 6 (a missing installation; attempts of a change request; remarks beside the criteria; a protected file changed at review; two that were marked "Answered"), narrowed 5, opened 1.
- A fresh reader compared the new pages, the overview and each correction with the code: 13 sentences said too much or too little, all put right the same day.
- Not checked: habits (what a brief says), statements of how the real agents and macOS behave at run time.

## [2026-12-30] capture | What 0.3.0 to 0.8.2 decided and taught
- Decisions (new): [[decisions/order-delivery]], [[decisions/delivering-by-itself]], [[decisions/order-series]], [[decisions/agent-order-skill]], [[decisions/orders-under-way]].
- Lessons (new): [[lessons/order-series]], [[lessons/checks-behind-the-wall]], [[lessons/dashboard]], [[lessons/test-machines]].
- Added to: [[decisions/orders-that-stop]] (free requests, more attempts, `--from`, the main line), [[decisions/finding-checks]], [[decisions/dashboard]], [[decisions/runtime-and-service]] (`service-address`), [[lessons/claude-login-renewal]].

## [2026-12-30] lint | Health check: 0 errors, 0 warnings, 1 info
- Mode: structural
- Before: 4 warnings (an alias used twice, three resolved questions without a place), 3 orphans, two index lines too long.

## [2026-12-29] capture | The page in the browser
- `decisions/dashboard.md` (new): who is let in, what the page may do, why removing deletes, and how open requests are counted.
- `product/product-scope.md`: "a web interface is deferred" is outdated in part.

## [2026-12-29] capture | Finding a project's checks
- `decisions/finding-checks.md` (new): why nothing is guessed from words, one question for two things, and the emptied script.
- `decisions/command-checks.md`: "never part of `vigivela init`" is outdated in part.

## [2026-12-28] capture | What real orders showed
- `decisions/orders-that-stop.md` (new): the reasons behind 0.6.1 and what its trials showed and did not.

## [2026-12-28] capture | The worker runs the project's checks
- `decisions/worker-runs-checks.md` (new): the reasons and what the trials showed.
- `decisions/sandbox-runtime-wall.md`: "The agent still runs no commands" is outdated in part.

## [2026-12-25] capture | What was put right was not what was sent
- `lessons/sending-results.md` (new): a comparison that always said "the same", and a permission taken for content it was not given for.

## [2026-12-24] capture | Codex was held to one exact version
- `lessons/real-executors.md`: a program that updates itself gets a lowest version, never an exact one; what a call needs is checked in the call.

## [2026-12-24] update | A program on a Mac may read the computer's name
- `decisions/sandbox-runtime-wall.md`: the host name is no longer closed, by the user's decision; Node and npm end at once without it.

## [2026-12-23] capture | Opening the rule for signals turns the Mac wall's sweep on the whole machine
- An experiment ended every process of the user on a Mac; the reaper now checks that the sandbox holds a signal before it starts anything
- Pages updated: [[lessons/mac-wall]], [[decisions/sandbox-runtime-wall]]

## [2026-12-23] capture | Why Codex cannot be used, and two slips of the session
- One lesson on a status reported only while Codex worked, so the reason was hidden when it was needed; two on the session's own slips: a shortened listing read as a deleted file, and a reviewer's unrun claim. The drill time-limit lesson recorded a repeat.
- Pages updated: [[lessons/real-executors]], [[lessons/agent-coordination]]

## [2026-12-23] capture | Codex faults found by the first live turn
- Four lessons from the Codex live qualification: a stand-in that accepted what the provider refuses, a notification of the pinned version the protocol did not know, failures told as one sentence, and an executable prepared once before the wall it needs.
- Pages updated: [[lessons/real-executors]]

## [2026-12-21] lint | Health check: 0 errors, 4 warnings, 3 info
- Mode: structural
- Pages scanned: 45
- Issues found: 7

## [2026-12-21] update | Open items 7 and 8 closed in their branch
- The other stores of committed files are left out of a work copy and the evaluator's view; a role call's copy goes when the record of its process's end fails.
- Pages updated: [[lessons/claude-code-roles]]

## [2026-12-21] update | A review reads the accepted checks before each command
- Open item 6 settled as a fault by the specification and fixed in its branch; the decision on command checks says when the accepted checks are read.
- Pages updated: [[decisions/command-checks]]

## [2026-12-21] capture | The basic policy names no token limit
- The user's decision of 2026-12-19 and 2026-12-20 (open item 29), what the basic policy named before, how a project moves to the new text, and why an open order without a token limit counts 0 against a day's ceiling; the claim that a gate in `auto` needs all three ceilings marked outdated.
- A scripted order that widens twice took its first step again at its third revision: the scripted executor counts its steps again for each revision.
- Pages updated: [[decisions/autonomous-delivery]], [[lessons/policy-and-rules]]

## [2026-12-21] capture | A drill run without the suite's time limit
- A drill run on its own with Bun's default of 5 seconds failed as if the product had; the suite gives each test 30.
- Pages updated: [[lessons/agent-coordination]]

## [2026-12-21] capture | The limit of a subscription is waited out
- Why a refused call is no attempt, the two bounds at which a person decides, and what the knowledge of the program at its limit rests on.
- Pages updated: [[decisions/claude-code-executor]], [[decisions/autonomous-delivery]]

## [2026-12-20] capture | What a call of the model API may cost
- The service alone repeats a request, each that may have been paid for is on record, and an order's token limit holds for the intake and the evaluator.
- Pages updated: [[decisions/model-api-executor]], [[lessons/real-executors]], [[lessons/judging-roles]]

## [2026-12-20] capture | Telling the owner of a waiting order, and an order that an error stopped
- One meaning of a wait for the list, the command and the owner's program; three faults of an order that an error stops, two found by drills and one by a verifier.
- Pages created: [[decisions/owner-notices]], [[lessons/owner-notices]]

## [2026-12-20] capture | A stopped call that went on running
- The runtime's own session took the program out of the group the service stops; the flag is gone, and so are the waits in the tests that hid it.
- Pages updated: [[lessons/claude-code-roles]]

## [2026-12-20] capture | Leftovers of earlier tasks that no plan had picked up
- One list for the project now holds them; a call stopped just after its start was seen to go on running under the default wall on Linux.
- Pages updated: [[lessons/agent-coordination]]

## [2026-12-20] capture | The status of an order in the owner's words
- The next action names who works, the attempt and the start; a command it gave could not be typed as shown.
- Pages updated: [[lessons/acme-pilot]]

## [2026-12-19] capture | The form of a check's name in the schema of a proposal
- The program now stops a misnamed check within the run; the correction run stays for what the schema does not say.
- Pages updated: [[decisions/claude-code-executor]], [[lessons/real-executors]]

## [2026-12-19] capture | What one sitting with the real Claude Code showed
- The usage fields, a correction run, streaming with a schema and a pattern in it, each seen once.
- Pages updated: [[decisions/claude-code-executor]], [[decisions/engine-and-acceptance]], [[lessons/agent-coordination]] (two merges before the Mac had run them), [[lessons/judging-roles]] (the long socket path on a Mac, again)

## [2026-12-19] capture | A masking pattern that held the service up
- Two rules took a time that grows with the square of an unbroken text; both now read it once.
- Pages updated: [[lessons/real-executors]]

## [2026-12-19] capture | What a usage record says of a call
- Step 1 of the mechanism improvements: models, turns, duration and end of each call; a call that was made always leaves a record.
- Pages updated: [[decisions/engine-and-acceptance]] (what a record holds and why), [[decisions/claude-code-executor]] and [[decisions/model-api-executor]] (what each leaves), [[lessons/real-executors]] (a paid call with no record; a test that compared its own literals)

## [2026-12-19] capture | The Acme pilot: two deliveries, one fix of Vigivela, and a result not for the product
- Step 6 of the first version closed `succeeded`; the phone caught what tool checks passed; a replayed fix was nearly proposed to Acme.
- Pages created: [[lessons/acme-pilot]]

## [2026-12-19] capture | A worker's answer out of shape gets one correction run
- From the Acme pilot: one malformed field had thrown away the agent's whole answer, its usage and any record of it.
- Pages updated: [[lessons/real-executors]] (the failure and its drills; a worker's test written after the fix), [[decisions/claude-code-executor]] (the correction run and the kept answers)

## [2026-12-18] capture | What the first version's live runs on a subscription showed
- Rounds 2 and 3 of step 5 on Linux and on the Mac: every role on Claude Code on a subscription, and a day without a sign-in.
- Pages updated: [[lessons/claude-login-renewal]] (how long the access token lives), [[lessons/claude-code-roles]] (the estimate of a live run; the evaluator declining once), [[decisions/claude-code-executor]] (the live runs)

## [2026-12-17] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 40
- Issues found: 0

## [2026-12-17] capture | What the Mac's run of the login renewal found
- Updated: [[lessons/claude-login-renewal]]: the Mac's test helper that gave every drill a login, and a login outside the home that cannot be written beside on a Mac
- Updated: [[decisions/claude-code-executor]]: the second as an open item

## [2026-12-17] capture | Claude Code's own login and its renewal
- Source: tasks/2026-12-17-claude-login-renewal/todo.md, tasks/2026-12-17-claude-login-renewal/design.md
- Updated: [[decisions/claude-code-executor]]: new section on a login of Vigivela's own renewed before each walled run, the hold and setup's sign-in; the open question of 2026-12-15 answered
- New page: [[lessons/claude-login-renewal]]
- Index: the page added under lessons

## [2026-12-17] capture | The roles in the basic policy
- Updated: [[decisions/judging-roles]]: new section on the roles in the basic policy (the user's decision of 2026-12-17, step 4 of the first version); the difference from the design updated

## [2026-12-17] capture | Agent coordination lessons
- New page: [[lessons/agent-coordination]]: waiting loops that searched for their own command line, a peer's state reported as current from an old report, a report that waited on the Mac
- Index: the page added under lessons

## [2026-12-17] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 39
- Issues found: 0

## [2026-12-17] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 39
- Issues found: 0

## [2026-12-17] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 39
- Issues found: 0

## [2026-12-17] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 39
- Issues found: 0

## [2026-12-17] capture | Setting up a machine
- Source: tasks/2026-12-14-machine-setup/todo.md, tasks/2026-12-14-machine-setup/design.md
- Pages created: [[decisions/machine-setup]], [[lessons/machine-setup]]
- Pages updated: [[decisions/key-stores]], [[index]]

## [2026-12-17] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 37
- Issues found: 0

## [2026-12-17] capture | Claude Code roles, the Mac's whole suite
- Source: tasks/2026-12-16-claude-code-roles/todo.md
- Pages updated: [[lessons/claude-code-roles]]

## [2026-12-16] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 37
- Issues found: 0

## [2026-12-16] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 37
- Issues found: 0

## [2026-12-16] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 37
- Issues found: 0

## [2026-12-16] capture | Claude Code as the judging roles
- Source: tasks/2026-12-16-claude-code-roles/todo.md, tasks/2026-12-16-claude-code-roles/design.md
- Pages created: [[lessons/claude-code-roles]]
- Pages updated: [[decisions/judging-roles]], [[index]]

## [2026-12-16] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 37
- Issues found: 0

## [2026-12-16] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 37
- Issues found: 0

## [2026-12-16] capture | Lessons of the subscription login trials
- Source: tasks/2026-12-16-subscription-login-renewal/todo.md, tasks/2026-12-16-first-version/todo.md
- Pages created: [[lessons/subscription-login]]
- Pages updated: [[decisions/claude-code-executor]], [[index]]

## [2026-12-16] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 36
- Issues found: 0

## [2026-12-16] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 36
- Issues found: 0

## [2026-12-16] capture | A dropped connection in the OpenAI client and its stand-in
- Asked for by the user after the Mac's run of `develop`; checked on the Mac before the merge.
- Lessons: a stand-in's dropped connection merged without a run on the Mac; a failure before the answer told as a service never reached.
- Open question: whether Bun's `fetch` sends a paid request again by itself (task open item 1).
- Pages updated: [[lessons/real-executors]]

## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 36
- Issues found: 0

## [2026-12-15] lint | Health check: 0 errors, 4 warnings, 2 info
- Mode: structural (the Mac's checker; all six are older than this capture, as in the Mac's lint before)
- Pages scanned: 36
- Issues found: 6

## [2026-12-15] capture | The judge given the answers, with a real model on the Mac
- Run `question-4`: the judge said `pass` on a criterion that compares a file with the answer given during the work.
- Open questions: updated the resolved one on what a role's answer is worth to the worker and to the judge.
- Pages updated: [[decisions/judging-roles]]

## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural (the checker of the Linux machine, older than the Mac's: tasks/2026-12-14-judging-roles/todo.md, Open item 9)
- Pages scanned: 36
- Issues found: 0

## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 36
- Issues found: 0

## [2026-12-15] capture | The findings of the second live run of the roles
- Lessons: a brief that stated a fact and left out what follows from it; the judge was kept from the worker's words, and from the answers with them; a specification that widened the decision it was written for; a commit on a branch after it was handed to another machine.
- Decisions: a resolver's answer stands for the person's and the brief says so; the judge is given the answers of the work and not the questions.
- Open questions: resolved what a role's answer is worth to the worker and to the judge; opened what the live check has not shown with a real model.
- Pages updated: [[lessons/judging-roles]], [[decisions/judging-roles]]

## [2026-12-15] lint | Health check: 0 errors, 4 warnings, 2 info
- Mode: structural (the Mac's checker, newer than the Linux machine's; the 4 warnings and 2 info are all older than this capture: an alias and three Resolved lines of decisions/autonomous-delivery, two long index one-liners, the count of open questions)
- Pages scanned: 36
- Issues found: 6

## [2026-12-15] capture | The second live run of the roles on the Mac
- Lesson: a scenario's request left a real worker a way out it was right to take.
- Open questions: resolved how the roles behave with a real model (all five brought about and in shape); opened what a role's answer is worth to the worker and to the judge.
- Pages updated: [[lessons/judging-roles]], [[decisions/judging-roles]]

## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural (the checker of the Linux machine, which is older than the Mac's: tasks/2026-12-14-judging-roles/todo.md, Open item 9)
- Pages scanned: 36
- Issues found: 0

## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 36
- Issues found: 0

## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 36
- Issues found: 0

## [2026-12-15] capture | The fixes after the first live run of the roles
- Lessons: a role's request asked for the form of its answer in words only; an example and its parser disagreed, with a test converting between them by hand; a line of a brief that said "no" was read as a ban; a scenario needed the worker to guess; a mask made from the list of what its author thought of; a limit copied from one system; a provider's limit that no stand-in enforces.
- Decisions: a role's request carries the schema of its answers; a resolver's change is converted by the adapter; the arbiter's brief says what is granted in one line.
- Open questions: resolved the one on a fenced answer; updated the live check of the roles.
- Pages updated: [[lessons/judging-roles]], [[decisions/judging-roles]]

## [2026-12-15] lint | Health check: 0 errors, 4 warnings, 2 info
- Mode: structural
- Pages scanned: 36
- Issues found: 6

## [2026-12-15] capture | The live check of the roles on the Mac
- Lesson: a test that nests temporary directories broke the service's socket path on a Mac.
- Open questions: updated the live check of the roles with the Mac's run; opened one on a role's answer inside a Markdown code fence.
- Pages updated: [[lessons/judging-roles]], [[decisions/judging-roles]]

## [2026-12-15] lint | Health check: 0 errors, 4 warnings, 2 info
- Mode: structural
- Pages scanned: 36
- Issues found: 6

## [2026-12-15] capture | Lessons of the Mac round of stage 5
- Added three entries: a split of the suite that left test files out without a word, drills that asserted what a Linux wall shows of a hidden path, and a probe whose output was longer than the tail the service keeps.
- Pages updated: [[lessons/judging-roles]]
- Lint after: 0 errors, 4 warnings, 2 info, none on the page changed (index one-liners over 200 characters, an alias and three resolved questions without a pointer on decisions/autonomous-delivery, open questions); the report was not kept.

## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 36
- Issues found: 0

## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 36
- Issues found: 0

## [2026-12-15] capture | The live check of the judging roles
- Lessons:
  - a bound on what a live run spends was stated from the design, and some calls are not stopped at an order's budget;
  - a field that says an answer was handled was reported as the service acting on it;
  - a stand-in cannot show what takes time or varies: a guessable check, a failure of the moment, an interrupted script.
- Pages updated: [[lessons/judging-roles]]

## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 36
- Issues found: 0

## [2026-12-15] capture | Stage 5: the judging roles
- Decisions: a role returns a proposal and the service decides; a pass counts only with a run the evaluator caused; the arbiter is a second lock and is shown no text an executor wrote; no model reads a hidden path; a clean canary run before `accept` acts as `auto`; a role is not called where its gate is a person's at the moment of the call.
- Lessons:
  - almost every slice passed its commands with specified behaviour that no test covered;
  - a class of fault (a hidden path reached through a link) was closed one instance at a time;
  - an invariant held where a request is planned and not where the call is made, found by checking the spec sentence by sentence against the code.
- Pages created: [[decisions/judging-roles]], [[lessons/judging-roles]]
- Pages updated: [[decisions/autonomous-delivery]], [[index]]
## [2026-12-15] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 34
- Issues found: 0

## [2026-12-15] capture | The second day of the login trial on a Mac
- Asked for through the session on the Mac, with the user's agreement as it relayed it.
- Lessons: a login that worked behind the wall on one day was dead the next; advice in an error message was written for Linux only.
- Open question: how a subscription's login stays alive behind the wall.
- Pages updated: [[lessons/mac-wall]], [[decisions/claude-code-executor]]
## [2026-12-14] capture | A client for OpenAI's Responses API
- Built, not used by the product yet: `tasks/2026-12-14-openai-executor/todo.md`.
- Lesson: a test that cut a stream into pieces cut nothing.
- Pages updated: [[lessons/real-executors]]

## [2026-12-14] capture | The first day of the login trial on a Mac
- Found: the real agent could not start behind the Mac wall, which gave it no place for its temporary files.
- Lessons:
  - a command given to the user brought up a dialog that could have reset their keychain;
  - the stand-in did not make the directory the real program makes.
- Pages updated: [[lessons/mac-wall]]

## [2026-12-14] capture | A key kept once for the machine
- Decision: the store `machine` reads `secrets/keys.env` in the service's state directory by the rules of a project's key file; a project names it, and nothing falls back to it.
- Pages updated: [[decisions/key-stores]]

## [2026-12-14] capture | The default wall's check on a Mac
- The suite passed behind the default wall on a Mac but for one test, which named a program by its Linux path.
- Lesson: a test of a lookup makes its own directories and programs.
- Pages updated: [[lessons/mac-wall]]

## [2026-12-14] capture | The sandbox runtime wall by default
- Decision: the sandbox runtime is the wall on Linux and on a Mac unless the owner names another; no fallback to bubblewrap where it cannot be built.
- Proposed and withdrawn: a door in the service that holds a subscription's token. The provider's terms forbid it; the login on a Mac stays open.
- Lesson: read the provider's terms before proposing how Vigivela handles a credential.
- Pages updated: [[decisions/sandbox-runtime-wall]], [[decisions/autonomous-delivery]], [[lessons/real-executors]]

## [2026-12-14] capture | Two flaky tests and the Linux check of the Mac round
- Decision: the single-instance lock takes `BEGIN IMMEDIATE`, so that exactly one of the services that start together wins.
- Lessons:
  - a lock taken in two steps let every contender lose;
  - a stand-in's child looked like the stand-in for a moment;
  - a list of what changed for the other system was written by hand, and missed one.
- Pages updated: [[decisions/runtime-and-service]], [[lessons/phase-1]], [[lessons/real-executors]], [[lessons/mac-wall]]

## [2026-12-14] capture | The Mac round: the service's teardown, the decisions and five more lessons
- Lessons:
  - the sandbox judges a path after resolving links;
  - a failure in shared code was first taken for the wall's;
  - a test of membership needs a mark only the members lack;
  - a path that does not exist answers "no" for everyone;
  - a timer left running kept every service alive for five seconds.
- The lesson about `/System` was corrected: it held only against an early profile.
- The decision page gains the service's teardown and the owner's four decisions:
  - the agent's keychain login is an honest stop now, with a live check next round;
  - the teardown is built;
  - what a walled process may know is accepted;
  - the lock race goes to its own branch.
  - It also says that the default engine is the owner's to decide.
- Pages updated: [[lessons/mac-wall]], [[decisions/sandbox-runtime-wall]]

## [2026-12-14] capture | Stage 1b, the Mac round: the wall's engine on macOS
- Lessons from building the Mac wall: profile rule precedence, `/System`, `kill -1`, witnesses behind a read-only wall, the process table, the proxy's event loop, case-insensitive names, a scout's report, the keychain search list
- The decision page gains "On a Mac"
- Pages created/updated: [[lessons/mac-wall]], [[decisions/sandbox-runtime-wall]], [[index]]

## [2026-12-14] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 33
- Issues found: 0

## [2026-12-14] capture | Stage 4 slice 5: the live check of the model API
- decisions/model-api-executor: the live check was run with a key in the owner's key file.
- Pages created/updated: [[decisions/model-api-executor]]

## [2026-12-14] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 33
- Issues found: 0

## [2026-12-14] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 33
- Issues found: 0

## [2026-12-14] capture | Stage 4 slice 5: the verification
- lessons/real-executors: two entries (a message that kept a promise for the line and broke it for a part of the line; a checker that waited by process name although its brief forbade it).
- Pages created/updated: [[lessons/real-executors]]

## [2026-12-14] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 33
- Issues found: 0

## [2026-12-13] capture | Stage 4 slice 5: where a key is kept
- decisions/key-stores: new page (no store required over another; a key file made for Vigivela; its directory kept from every executor; limits).
- decisions/model-api-executor: the key is read from where its owner keeps it; the open question is answered.
- lessons/real-executors: four entries (a vendor's tool as the product's default; a guard an approved work order lifts; a kept directory compared by name; two guards for one thing).
- Pages created/updated: [[decisions/key-stores]], [[decisions/model-api-executor]], [[lessons/real-executors]]

## [2026-12-13] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 32
- Issues found: 0

## [2026-12-13] capture | Stage 4 slices 3 and 4: the verification
- lessons/real-executors: one entry (a verifier's first verdict rested on the author's own description).

## [2026-12-13] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 32
- Issues found: 0

## [2026-12-13] capture | Stage 4 slice 4: billing and recovery with two executors
- decisions/model-api-executor: an authorization does not carry over to another executor; a cut-short call is of unknown size.
- lessons/real-executors: two entries (a retry after a change of executor had no way back; an interrupted call counted as nothing).

## [2026-12-13] capture | Stage 4 slice 3: the model API as an executor
- New page: decisions/model-api-executor.
- lessons/real-executors: five entries (a named pipe stopped the service; the client's environment; a guessed header; cut-off tool input; attempts left off by one).
- Index updated.

## [2026-12-13] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 31
- Issues found: 0

## [2026-12-13] capture | Stage 4 slice 2: two lessons from the mutation checks
- Lessons: a drill that passed because of the runtime and not the line it was written for, and broken-on-purpose runs that leave processes behind
- Pages created/updated: [[lessons/real-executors]]

## [2026-12-13] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 31
- Issues found: 0

## [2026-12-13] capture | Stage 4 slice 2: the wall with a way out
- Decisions: a second wall engine on the sandbox runtime chosen by the owner, the same view as the old wall, the runtime's open ends closed on its command, hosts per process, the agent's login shown read-only and not renewed, no commands for the agent, the pinned dependency
- Lessons: a scratch directory the runtime shares, `npm` run at start, a probe under `.claude` again, a client that leaves the proxy out for the loopback, two expectations written before looking, a paid call's answer cut off, a kept reason that would have named a directory
- Pages created/updated: [[decisions/sandbox-runtime-wall]], [[decisions/claude-code-executor]], [[lessons/real-executors]], [[index]]

## [2026-12-13] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 30
- Issues found: 0

## [2026-12-13] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 29
- Issues found: 0

## [2026-12-13] capture | Stage 4 slice 1: Claude Code as a project's executor
- Decisions: slice order, the agreed billing source, what the agent is given, the two new reasons an executor is unavailable, what stays open
- Lessons: a stage wrongly called separable from the wall, the agent's refusal under `.claude`, a variable that changes who pays, a stand-in that twice picked the wrong step, a build that compiled without type-checking, a message that named the program's directory, a check no tool can express
- Pages created/updated: [[decisions/claude-code-executor]], [[lessons/real-executors]], [[index]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 27
- Issues found: 0

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 27
- Issues found: 0

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 1 info
- Mode: structural
- Pages scanned: 27
- Issues found: 1

## [2026-12-12] capture | Stage 3: the owner's rules
- Updated: [[autonomous-delivery]] (section "Built: the owner's rules"; the question of the basic set resolved; two questions opened: general checks, and whether a change request uses an attempt)
- Created: [[policy-and-rules]] (four lessons: drills that timed out for reasons in the drill; an expectation written before the rule was read; a table of refusals written from memory; a background run that edits source)
- Source: `tasks/2026-12-12-policy-and-rules/todo.md`

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 26
- Issues found: 0

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 26
- Issues found: 0

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 26
- Issues found: 0

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 26
- Issues found: 0

## [2026-12-12] capture | Blind judge on known-bad cases: what a reading-only judge catches
- The early test of acceptance without a person (U13): 60 known-bad files and their clean twins, three ways of stating what the code must do, two judges
- Result: 3% of bad files accepted where the statement names the property; 38% where it is a test title, and a model one step up accepted most of those again; 60 cases in 11 files
- Five lessons: a count named for more than it counts, an interpretation written as a result, cases counted where files were not, a test title is not a criterion, the clean half of a pair is not known to be clean
- Pages created/updated: [[lessons/blind-judge]], [[decisions/autonomous-delivery]], [[index]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 25
- Issues found: 0

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 25
- Issues found: 0

## [2026-12-12] capture | The user's decisions on the three memo questions
- Updated: [[autonomous-delivery]] (section "Decided on the memo questions": the basic set that ships with Vigivela for a project without rules, follow-on work as a stage after stage 6, the early test of acceptance without a person)
- Source: `tasks/2026-12-12-autonomous-delivery-design/design.md` (U11 to U13)

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 25
- Issues found: 0

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 25
- Issues found: 0

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 25
- Issues found: 0

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 25
- Issues found: 0

## [2026-12-12] capture | Stage 2: the ladder without a model
- Decisions: records always and caps only with rules; one source of rules, test-only until the policy file; a block of the work loop opens at the failed review; counters read from the records; the brief computed at read time; stop conditions reported by the executor and matched by the service.
- Lessons: a timer set inside a workflow run; a test command that is a substring filter; what a surviving mutation means; a wait a timer cannot hold; a permission checked when the act was scheduled and not when it was made; a finding rated low by reading that took the service down in a drill; exact-shape assertions and new fields.
- Pages created/updated: [[lessons/ladder-without-model]], [[decisions/autonomous-delivery]], [[index]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 24
- Issues found: 0

## [2026-12-12] capture | Four decisions after the real-agent experiment
- The user decided: the sandbox runtime becomes the engine of the wall (this project's wall stays until the wall drills pass with it), a gate is `auto` only where a wall is in force, the model key never enters the wall, and stage 2 starts without waiting.
- Pages created/updated: [[decisions/autonomous-delivery]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 24
- Issues found: 0

## [2026-12-12] capture | The Mac round of the real-agent experiment
- On a Mac the agent's own sandbox and the sandbox runtime behave as on Linux. The first try measured one round of three: the list of permitted commands did not cover the wrapper the agent's setup there uses.
- Lesson: a list of what is allowed, written on one machine.
- Pages created/updated: [[decisions/autonomous-delivery]], [[lessons/isolated-work-import]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 24
- Issues found: 0

## [2026-12-12] capture | A search for private details read a condensed diff
- Before a push, the search of the outgoing changes ran through a hook that condenses git output and missed a line. Repeated on plain git output over the whole remote history: the push added no private detail.
- Pages created/updated: [[lessons/isolated-work-import]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 24
- Issues found: 0

## [2026-12-12] capture | A real agent behind three kinds of wall
- An experiment after the user doubted the wall: the agent finished its task behind every wall; this project's wall refused every command until four folders were listed and has no way to let one service through; a key can stay outside the wall. The proposals (the sandbox runtime as the engine on every platform) wait for the user.
- Lesson: a barrier proven only with a stand-in for what it must contain.
- Pages created/updated: [[decisions/autonomous-delivery]], [[lessons/isolated-work-import]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 24
- Issues found: 0

## [2026-12-12] capture | The wall, and six lessons from building it
- The wall experiment was run with the user's permission and chose bubblewrap; the decisions of the built wall are captured (fail closed, trial run at start, read-only project for checks, hidden service directories, no network, short environment), with what it does not give.
- The open question on the containment mechanism is resolved; two new ones are recorded (a network path for a real executor, a wall on other systems).
- Lessons: an absence asserted where nothing was present; a witness that lived inside what the barrier protects; a copy placed inside what it copies; a convenience that read the caller's wish as a permission (the independent check's finding); a deliberate break that left a real process behind; a wait that matched itself.
- Pages created/updated: [[decisions/autonomous-delivery]], [[lessons/isolated-work-import]]

## [2026-12-12] capture | The control token
- What needs the token and why it is wider than the design's list; why a refused request is not read; why the token is a file; what the interface name is worth.
- Pages created/updated: [[decisions/autonomous-delivery]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 24
- Issues found: 0

## [2026-12-12] capture | Lessons from the work copy and the import
- Four entries: a step that caught only the errors it had named and left an order running for good; a removal inferred from a directory that could not be read; two writes that only mean something together; a migration test that compared whole rows.
- Pages created/updated: [[lessons/isolated-work-import]], [[decisions/autonomous-delivery]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 23
- Issues found: 0

## [2026-12-12] capture | The accepted autonomous delivery design and the first built slice
- The user decided the design's six questions as recommended; the decisions and their reasons are captured, with strict scope (C) and the work copy and import as built.
- Open questions recorded on the page: the containment mechanism, where a project's first rules come from, and whether acceptance without a person holds in use.
- Pages created/updated: [[decisions/autonomous-delivery]], [[decisions/command-checks]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 22
- Issues found: 0

## [2026-12-12] capture | Lessons from the review of the autonomous delivery design
- Three entries: a design that changed spec rules without naming them; a control that read a value written by the party it controls; a guard dropped because a newer mechanism seemed to cover it.
- The design itself is a proposal in `tasks/2026-12-12-autonomous-delivery-design/` and is not captured as a decision.
- Pages created/updated: [[lessons/acceptance-hardening]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 22
- Issues found: 0

## [2026-12-12] capture | Checks that run a command, standing checks, review again
- Source: `tasks/2026-12-12-acceptance-check-hardening/todo.md`, Part 2 (the user decided D1–D6 and asked for proposals 4 and 5).
- Decisions captured: one candidate can be reviewed again (migration 4, `retry` on a pending judgment); the owner registers check commands in `.vigivela/checks.json` and accepts them by digest; a command runs once per review, without a shell, with a reduced environment; standing checks are attached by the deliverables; executor writes to the files a check rests on are refused.
- Lessons captured: a pending decision's command list did not bind the `approve` handler; rebuilding a referenced table with deferred foreign keys; a mutation that only a refused-earlier case covered; output from two pipes has no fixed order.
- After two independent verifiers' findings: decisions on one run per check, the end of a run, one path comparison for standing checks and the write guard, what a draft is compared on, and why a directory argument is not protected; lessons on waiting for output instead of the process, two comparisons of the same paths, a mutation that survived behind another condition, and a cleanup by process name.
- Open questions: two resolved; one opened (a protected file changed outside the mediated write).
- Pages created: [[decisions/command-checks]]
- Pages updated: [[decisions/acceptance-hardening]], [[lessons/acceptance-hardening]], [[delivery/task-acceptance]], [[index]]

## [2026-12-12] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 20
- Issues found: 0

## [2026-12-12] capture | Acceptance hardening: decisions and lessons
- Source: `tasks/2026-12-12-acceptance-check-hardening/todo.md` (a comparison of acceptance with the Claude Code team's article on verification; three of its 13 proposals were built).
- Decisions captured: a person's acceptance is refused when a reviewed file changed; tool criteria run before work as a baseline kept in the work order and the report; a missed defect may name no criterion. Two open questions recorded: reviewing one candidate more than once, and where owner-written checks live.
- Lessons captured: a judgment bound to a version only in the record; passing checks that could not have failed; an offered command no test ran (`retry` after an uncheckable review); an unanchored `rsync --exclude` that emptied the mutation copy.
- Pages created: [[decisions/acceptance-hardening]], [[lessons/acceptance-hardening]]
- Pages updated: [[contracts/order-and-report]] (the baseline), [[decisions/engine-and-acceptance]] (Status: Outdated on observations), [[delivery/task-acceptance]] and [[lessons/phase-2]] (See also)

## [2026-12-11] migrate | Upgraded KB to current schema
- Schema: rebuilt from template v1; preserved: the project name, the six categories with their annotations (product, contracts, delivery, integrations, decisions, lessons) and the Capture rule that every lesson states the failure mode, the signal and a tripwire. The Tag Vocabulary is left empty, so tags stay free-form.
- New in the schema: the template version line, secret and scoped-absence rules, `aliases`, Status blocks, Open Questions, Current picture, the `sources` Verify target, and the query rule to say "Not in the KB" first.
- Already in place, unchanged: the `## Knowledge Base` section in AGENTS.md, per-developer logs, `summaries/` (every raw source has one), `overview.md`, the index Sources section. No existing page was rewritten.
- Lint after: 0 errors, 0 warnings

## [2026-12-11] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 18
- Issues found: 0

## [2026-12-11] lint | Health check: 0 errors, 1 warnings, 0 info
- Mode: structural
- Pages scanned: 18
- Issues found: 1

## [2026-12-11] restructure | Project documents moved into folders
- Maintained documents (product definition, PRD, implementation plan, implementation spec) moved to `docs/`; the historical handoff and explainer moved to `raw/sources/`; the root copy of `show-me-vigivela.html` was removed (identical to the raw source).
- Pages updated: [[overview]] (where the documents live), [[product/product-scope]] and [[integrations/execution-routes]] (aligned with the maintained PRD), [[summaries/vigivela-prd]] (marked as the 2026-12-10 snapshot), [[decisions/sqlite-record]] (web interface deferred), [[decisions/runtime-and-service]] (source path).

## [2026-12-11] ingest | Processed 2 source(s)
- Sources: SESSION-HANDOFF.md, vigivela-understanding.md
- Pages created: [[summaries/session-handoff]], [[summaries/vigivela-understanding]]
- Pages updated: [[overview]], [[product/product-scope]], [[integrations/execution-routes]]
- Key findings: (1) the handoff holds the v0.1 design baseline, the origin of both public contracts; (2) the explainer's open question about local-agent-only overnight work is answered by the maintained PRD's scenario B.
- Open questions: opened 0, resolved 1

## [2026-12-11] capture | Phase 2 remaining work: race drill, new revisions, executor processes
- Decisions: a proposed change opens a new revision (D2); executor processes are recorded and stopped (D4 option A); decided defaults D3, D5, D6, D7.
- Lessons: test every command of a new pending decision; read the whole mutation report; startup cleanup runs before the socket opens; a test double must not do the service's job; check a negative check against a known positive.
- Pages updated: [[decisions/engine-and-acceptance]], [[lessons/phase-2]], [[index]]

## [2026-12-11] capture | Lessons from re-verifying the phase 2 report
- Two lessons added: a verifier brief must not pre-accept deviations; each half of a fix needs its own mutation
- Pages updated: [[lessons/phase-2]]

## [2026-12-11] capture | Phase 2 engine decisions and lessons
- Captured the phase 2 design (authoritative order tables, LangGraph coordination, claim check and write fence, write intents and recovery, independent checks, closure report, usage) with reasons
- Captured phase 2 pitfalls with signals and tripwires (refused decisions consume no request ID, Vitest-only conformance suite, mutation checks for drills, `erasableSyntaxOnly`, stale editor diagnostics)
- Pages created: [[decisions/engine-and-acceptance]], [[lessons/phase-2]]
- Pages updated: [[delivery/order-lifecycle]], [[decisions/sqlite-record]], index

## [2026-12-11] restructure | Added the lessons category
- `schema.md`: new `wiki/lessons/` category (approved by the user); Capture now files pitfalls there with failure mode, signal and tripwire
- Moved `decisions/phase-1-lessons` to [[lessons/phase-1]] and updated links and the index

## [2026-12-11] capture | M1 phase 1: runtime, service and lessons
- Captured the Bun runtime decision, the single-service design and the `better-sqlite3` pitfall (phase 2 needs its own LangGraph checkpointer on `bun:sqlite`)
- Captured phase 1 lessons: lost typed-ahead readline input, `script(1)` stdin EOF, the spec and plan assumed committed but untracked
- Pages created/updated: [[decisions/runtime-and-service]], [[lessons/phase-1]], [[decisions/sqlite-record]]

## [2026-12-11] lint | Health check: 0 errors, 1 warnings, 0 info
- Mode: structural
- Pages scanned: 12
- Issues found: 1

## [2026-12-11] update | Translated project documentation into English
- The owner authorized a one-time translation of the three source snapshots and earlier log entries.
- Preserved source filenames, order revisions, historical links, and the original ingestion dates.
- Updated the source summaries to identify the translated snapshots by their new SHA-256 digests.

| Source snapshot | SHA-256 before translation | SHA-256 after translation |
|---|---|---|
| show-me-vigivela.html | `8b60eecb8d79f28fd030c50cd357d241781c7ce9c502c44f6e02d089d1187977` | `618411d76c543d89a3843061e4a51af1ab9e875cd316cdfdc05f23b9a04353c5` |
| show-me-vigivela.md | `642f9276d44b2ba9cceaee8c108436d525f4cbef255b630181b9d10597aaaadf` | `28f2e4e82ef04df13a543262dc47a0d1287a8c4cc14802e6217d089a00b01094` |
| vigivela-PRD.md | `bdda4383e2ce9a96ff212c228f6a062bddd5a2bdf8e77d3d701dca8e22f1965f` | `2807ff6f04350ad1e8d36bffe7ed353d859d0dd3a378339b71a3a4ee1316e7e0` |

## [2026-12-11] lint | Health check: 0 errors, 0 warnings, 0 info
- Mode: structural
- Pages scanned: 11
- Issues found: 0

## [2026-12-11] ingest | Ingested the PRD and full-stack walkthrough
- Sources: vigivela-PRD.md, show-me-vigivela.html
- Pages created: [[product/product-scope]], [[contracts/order-and-report]], [[delivery/order-lifecycle]], [[integrations/execution-routes]], [[decisions/sqlite-record]], [[delivery/task-acceptance]]
- Pages updated: [[overview]]
- Distinguished product requirements, design decisions, and open proposals on the relevant pages.

## [2026-12-11] update | Initialized the Vigivela knowledge base
- Created the schema, empty index, and overview stub.
- Registered categories: product, contracts, delivery, integrations, decisions.
- Registered the KB in AGENTS.md.
