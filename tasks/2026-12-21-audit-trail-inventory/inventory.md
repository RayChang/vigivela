# What Vigivela records today, and what happens without a record

The first question of open item 24 (`tasks/open-items.md`): an inventory, before any design of a complete audit trail. It describes the code on `origin/develop` at `1109872` (2026-12-21). Every `file:line` refers to that commit; five of the files cited (`src/engine/engine.ts`, `src/service/server.ts`, `src/cli/setup.ts`, `src/executor/claude-code.ts`, `src/executor/claude-login.ts`) are being changed by the work on `vigivela login` and `logout`, so their line numbers will move.

The user's decision of 2026-12-20 frames it: in principle everything that can be recorded should be, including who made a decision in more detail than an account's name. The content of a key or a login is never recorded. The account's name and address are kept out of every record today; the specification of the audit trail settles that anew.

Two names must not be confused. The *account* whose name and address are kept out is the account at the model's provider that pays for a coding agent (the Claude account behind a subscription, say): Vigivela reads only which kind of account it is (section 4). The *OS user name* of the person at the machine is recorded, as `person:<name>`, in most of the records that name a person (section 2). The specification of the audit trail has to settle both.

**The short answer.** An order is well recorded: every change of its state is an event with an actor, and its calls, reviews, decisions, blocks and usage have rows of their own. Around the order the record thins out. A person is named only by the OS user name the client reports, `person:<name>`, which the service does not check. Several of a person's acts name nobody (accepting the project's sources, recording a look at a marked order, running or removing canaries, stopping the service). What the machine is set to outside the database (the wall turned off, the variables of the service, a sign-in, an upgrade) leaves no record. What an executor was shown, and what it did on its way to an answer, is kept only as digests and the final answer, partly by decision. The errors the service did not foresee are written only to `service.log`, a text file without a limit or a structure.

Terms used below. *Record*: a row in the service's database (`vigivela.db` in the state directory) or a file the service keeps on purpose. *Log*: a line in `service.log`. *Actor*: the string a record stores as the one who acted.

## 1. What is recorded

### 1.1 The database, table by table

Every table is created in `src/store/migrations.ts`. "Insert only" means no code path updates or deletes a row; only the three tables with triggers enforce it in the database.

**The order and its agreement**

| Table | What it holds | Actor named | Written when | Changed or deleted | Where |
|---|---|---|---|---|---|
| `orders` | The order's current state: state, state version, revision, pending decision, waiting reason, step, outcome, `source_kind`, `source_interface`, `requester`, the original request | `requester`: the name the client sent, without the `person:` prefix; null when none. `source_interface` is always written as `cli`, whatever interface the submission came through | At submission; again at every change of state | Updated in place at every transition; the history is in `order_events` | `migrations.ts:35-50,70-74`; `store/orders.ts:90,160`; `service/handlers.ts:359-361` |
| `order_events` | One row per change of state: from and to state, `kind`, `actor`, `reason`, `payload` (JSON), state version, revision, time, and `interface` (`cli` or `plugin`) for an event a person's decision wrote | Yes, every row (see 1.2) | Inside the transaction of each change of state (`transition()`, the only writer besides the renewal event) | `interface` is set by an update inside the decision's own transaction; nothing else changes. No trigger forbids an update or delete | `migrations.ts:233-247,396`; `engine/transitions.ts:94`; `store/engine.ts:41,101`; `store/login-holds.ts:49` |
| `order_revisions` | The `WorkOrder` JSON of each revision, its status (`draft`, `approved`, `superseded`), created and approved time | None | When intake or a change writes a draft; at approval | A draft is replaced in place (upsert) until approved; an approved revision is immutable (trigger); status moves to `superseded` | `migrations.ts:78-93`; `store/engine.ts:293,301,310` |
| `authorizations` | Who or what granted a revision: `actor`, `policy` (`explicit_approval` or `standing_policy`), executor, capabilities, limits, `policy_digest`, `rule_id`; `revoked_at`, `revoke_reason` | `person:<name>` for an approval; `service` for a grant by rule | At approval, or when a rule admits the revision | Revocation updates the row; there is no `revoked_by` (the `authorization_revoked` event has the actor) | `migrations.ts:112-124,481-482`; `store/execution.ts:58,84`; `service/decisions.ts:128-142`; `engine/engine.ts:2822-2840` |
| `claims` | One worker's right to act on one step: step, fence, `worker` (`<executor>@<service pid>`), the grant, status | `worker` | When a queued order is claimed | Status and end time updated; a block releases an active claim directly | `migrations.ts:128-142`; `store/execution.ts:143,162`; `engine/claims.ts:128`; `engine/engine.ts:1824` |
| `questions` | A question asked of a person: text, evidence, expected decision, return step; the answer, `answered_by`, `answered_at`; the resolver's answer, whether assumed, evidence, `resolver_by`, mode | `answered_by` (a person or a role); `resolver_by` (a role) | When asked; when answered | Updated once when answered (guarded by `answer IS NULL`); a `shadow` answer of the resolver is added beside it | `migrations.ts:95-110,708-712`; `store/engine.ts:143,166,178,185` |
| `attempts` | One call of the worker (intake or execute): executor, `executor_version`, `context_versions` (path and digest of each context file), times, outcome, `response` (the validated answer, with answers the service could not read kept masked and cut), `applied_at`, `process` (pid, process group, kernel start time, executable, start), `import` (files brought in, removed, left out), `refusals` (writes refused during the call) | None besides the executor's name | At the start of the call; updated as it runs and ends | Updated several times over its life; never deleted | `migrations.ts:146-162,302-303,387,431`; `store/engine.ts:406,471,475,500,509,513,517`; `engine/claims.ts:225-236`; `engine/engine.ts:1309-1322,5018-5047` |
| `operation_intents`, `artifacts` | An intent before each write of a deliverable (path, expected digest, size, status), and the artifact after (path, digest, size) | None | Before and after each publish | An intent is upserted on a repeated try and resolved once; an artifact is insert only | `migrations.ts:166-192`; `store/execution.ts:226,235,259` |
| `reviews`, `criterion_results` | Each review of a candidate, and per criterion its result, tested version, evidence and reviewer | `reviewer`: `reviewer:vigivela`, a role (`evaluator:<executor>:<model>`) or `person:<name>` | When a review is made; when a person judges a pending criterion | A `pending` result is overwritten by a person's `pass` or `fail`, with their name and time; the pending state is not kept beside it | `migrations.ts:194-214,323-336`; `store/execution.ts:290,295,313`; `engine/checks.ts:24` |
| `check_runs` | Every command the service started for a review: criterion, check name, process, times, outcome, result; for a command the evaluator ran, its role call and its argument vector | None (the role call names the evaluator) | At start and end of each command | End fields updated once | `migrations.ts:360-378,614-615`; `store/checks.ts:100,116`; `engine/engine.ts:3659-3674` |
| `role_calls` | Every call of a judging role (negotiate, judge, arbitrate, resolve): subject, executor, `executor_version`, `model`, `input_digest` (the digest of the request, not the request), times, outcome, response, `applied_at`, process | The role is derivable from purpose, executor and model | At the start of the call; updated at its end | Updated several times; never deleted | `migrations.ts:525-546,723-724`; `store/roles.ts:82-100`; `engine/engine.ts:3913-3958` |
| `usage_records` | One row per model call: phase, `source` (the billing source), input, output and total tokens, the models that ran with their counts, turns, duration, how it ended, the role call or attempt | None | When a call (or a cut-short call found at restart) is recorded | Insert only (`INSERT OR IGNORE` on order and call ID, so a repeated call ID is dropped silently) | `migrations.ts:551-564,826-838,874-877`; `store/engine.ts:527` |
| `blocks` | What stopped an order: kind, revision, attempt, step, facts, the highest rung, `steps` (each with rung, time, sentence, and the count of tries at a limit), resume time, how it ended, `ended_by`, the person's command | `ended_by`: a person, a role, or `service`; steps name no actor | When something stops the order; each later occurrence of the same kind; at its end | Updated in place: a second occurrence of the same kind replaces facts, revision and attempt and appends a step; of a row of tries at a limit only the first and last steps are kept | `migrations.ts:409-431`; `store/blocks.ts:66,73,85,95`; `engine/blocks.ts:56-76` |
| `system_decisions` | Each conclusion the service reached at a gate: gate, mode (`shadow` or `auto`), `decider` (`rule` or a role), verdict, reason, `policy_digest`, `rule_id`, the order's state version, the role call and its input digest; then `person_command`, `person_actor`, `person_at`, `agreed` | `decider`; `person_actor` once a person decided at that state version | When the rules or a role conclude; when a person decides the same gate | The person's fields are filled in by an update; nothing else changes | `migrations.ts:573-604`; `store/policy.ts:124,154`; `engine/engine.ts:2788-2817,3348-3362,4037-4052,4169-4181` |
| `reports` | The `DeliveryReport` JSON, one per order | Interventions inside it name their actors | In the transaction that closes the order | Insert only (the primary key refuses a second) | `migrations.ts:250-256`; `engine/report.ts:256-290`; `store/execution.ts:359` |
| `observations` | Evidence found after closure: kind, review, criterion, value, note | `actor`: `person:<name>` | `order.observe` (a service request with no CLI command) | Insert only | `migrations.ts:258-268`; `store/execution.ts:411`; `service/handlers.ts:773-776` |
| `audits` | An order marked for a person to look at; `looked_at`, `finding` | None | Marked at closure; a look recorded by `audits done` or by an observation | Updated: `looked_at` and `finding`; a finding replaces `nothing` | `migrations.ts:686-697`; `store/audits.ts:49,66`; `engine/engine.ts:3230`; `service/handlers.ts:779,819` |
| `client_requests` | For a client's request ID: the operation, a digest of its parameters, and the response sent | None | Only for `order.submit`, `order.observe` and the decisions | Insert only | `migrations.ts:54-62`; `store/requests.ts:31`; `service/handlers.ts:375,793`; `service/decisions.ts:455` |
| `lg_checkpoints`, `lg_writes` | The LangGraph workflow's checkpoints for each order | None | At every step of the workflow | Insert or replace; a delete exists (`deleteThread`) and nothing calls it | `migrations.ts:272-294`; `engine/checkpointer.ts:197,221,232` |

**The project**

| Table | What it holds | Actor named | Written when | Changed or deleted | Where |
|---|---|---|---|---|---|
| `projects` | Root, created and updated time (three more columns from migration 1, executor, capabilities and budget, are not written) | None | At `init` | `updated_at` updated | `migrations.ts:14-22`; `store/projects.ts:70,79` |
| `project_sources` | The confirmed context sources and skills, with digest and origin | None; `confirmed_at` only | When `init` accepts | **Deleted and written again** at every accepting `init`; the earlier set is lost | `migrations.ts:24-33`; `store/projects.ts:101-110`; `service/handlers.ts:254` |
| `project_check_sets` | Each accepted checks file: path, digest, the checks | `accepted_by` | `checks accept` | Insert only | `migrations.ts:348-358`; `store/checks.ts:28`; `service/handlers.ts:323-327` |
| `project_policy_sets` | Each accepted policy: source (file or basic), path, digest, the rules | `accepted_by` | `policy accept` | Insert only | `migrations.ts:445-456`; `store/policy.ts:36`; `service/handlers.ts:200` |
| `project_executor_choices` | Each choice of executor: settings (model, billing source seen, credential reference, limits, call time limit) | `chosen_by` | `config executor`, `init --use-default-executor` | Insert only; the latest is in force | `migrations.ts:493-502`; `store/executors.ts:52`; `service/handlers.ts:850` |
| `canary_cases` | Known-bad candidates: the order, review, source, contract, request, failing criteria, the kept files (path, digest, size) | None | When a first review fails a criterion, or a person returns a judged candidate | **Deleted**, with its files, when the project has more than 20 or when a person removes it | `migrations.ts:625-644`; `store/canaries.ts:61,77`; `engine/canaries.ts:90-92`; `engine/engine.ts:4632` |
| `canary_runs` | Each replay: policy and check-set digests, `evaluator`, times, outcome, results, known tokens, unknown calls, reason, process | `evaluator` (a role); not the person who asked for the run | `canaries run` | Updated as the run goes and ends | `migrations.ts:646-665,735-736`; `store/canaries.ts:123-180` |
| `gate_holds` | A gate held at a person: gate, reason, cause (a canary miss or a missed defect) | None | After a canary run accepted a case; after an observation of a missed defect on an order the evaluator accepted | Insert only; a hold ends by a later policy acceptance, not by a row | `migrations.ts:667-677`; `store/canaries.ts:226`; `service/handlers.ts:781-790` |

**The machine**

| Table | What it holds | Actor named | Written when | Changed or deleted | Where |
|---|---|---|---|---|---|
| `machine_settings` | The default executor and its settings (credential as a reference), the wall's extra directories, the notify program; which parts this row changed; the try-out that saved it | `changed_by` | `setup` (and the `machine.change` request) | Insert only, **enforced by triggers** | `migrations.ts:753-774,809,885`; `store/machine.ts:77`; `service/handlers.ts:1099-1106` |
| `tryouts` | One short message to an executor outside any order: the candidate, whether to save it, process, outcome, failure kind and detail, the answer (masked, cut), duration, tokens; the usage entries (JSON) only for a try-out that failed | `requested_by` | `setup`'s try-out | Updated as it ends | `migrations.ts:789-809,844`; `store/tryouts.ts:56,63,92,96`; `service/tryout.ts:70,86-90` |
| `login_holds` | The hold on Vigivela's Claude Code login: a `set` row (the order and attempt, try-out or canary run whose renewal reached a model, and its usage), then a `lift` row (the person and the order or try-out) | `lift` names the person; `set` names the cause | When a renewal reaches a model; when a person's retry or try-out lifts it | Insert only, **enforced by triggers** | `migrations.ts:846-863`; `store/login-holds.ts:119,128` |
| `notices` | Each run of the owner's notify program: order and state version, program name, times, outcome, process | None | Before each notice; at its end | Updated once at the end; the process is cleared | `migrations.ts:887-899`; `store/notices.ts:59,66,70` |

### 1.2 The events of an order

Every row of `order_events` comes from `transition()` (`engine/transitions.ts:94`), inside the transaction that changes the order, except `login_renewal`, which keeps the state as it is (`store/login-holds.ts:48-58`). The state version of an event is the one the change produced. The kinds, grouped by who is named as the actor:

| Actor | Kinds (payload in brackets where there is one) | Where |
|---|---|---|
| `person:<name>`, with `interface` | `clarification` {questionId}; `approval` {approved: revision, revision, authorizationId, executor, limits} or {approved: criteria, reviewId, criteria}; `change_rejected` {revision, changed}; `correction` {reviewId, failed}; `cancelled`; `retry` (the reason is the waiting cause, not anything the person said); `failed`; `authorization_revoked` {authorizationId}; and the blocks a decision itself leads to (`not_authorized`, `limit_reached`) | `service/decisions.ts:152-385` |
| `service` | `intake_started`; `negotiation_requested` {round, rounds}; `admitted` {revision, authorizationId, executor, limits, policyDigest, ruleId}; `requeued`; `claimed` {claimId, fence, attempt, authorizationId, rework}; `arbitration_requested`; `change_admitted`; `executor_unavailable` and `temporary_failure` {limit: attemptId, first, waitMs, until, asked, for a subscription's limit}; `resumed` {blockId, policyDigest, limit}; `login_renewal` {outcome, programVersion, loginChanged, durationMs, stderrExcerpt}; every block the service opens (`blocked`, `limit_reached`, `not_authorized`, `ambiguous_effect`, `stop_condition`, `executor_error`, `service_error`, and others) | `engine/engine.ts:1264,1446,1558,1989,2586,2670,5245,5383`; `engine/claims.ts:134,239`; `store/login-holds.ts:49` |
| `reviewer:vigivela` | `budget_extended`; `resolution_requested`; `correction` {failed}; `judgment_requested`; `accepted` (closes the order); `unverifiable_criteria` | `engine/engine.ts:2994,3034,3101,3134,3158,3186` |
| A role: `evaluator:<executor>:<model>`, `arbiter:…`, `resolver:…`, or `rule` | `objections_raised` {callId, round, rounds, objections}; `resolved` {callId, blockId, approach, evidence, reviews}; `clarification` {questionId, callId} (the resolver's answer in `auto`); `change_denied` {attemptId, revision, changed, callId} | `engine/engine.ts:1746,4100,4228,4441`; `executor/roles.ts:75` |
| The executor's name (no model, no version) | `contract_proposed`; `submitted` {attemptId, attempt, artifacts, summary}; `change_proposed` {attemptId, revision, changed}; `clarification_requested` {questionId, blockId, run} (the reason is the question); `question_asked` {questionId} | `engine/engine.ts:1587,1741,2447,2719,5100,5123` |

The report counts as a person's intervention only an event whose actor starts with `person:` (`engine/report.ts:34-58`).

### 1.3 Outside the database

| Place | What it holds | Who is named | Written when | Changed or deleted | Where |
|---|---|---|---|---|---|
| `service.log` in the state directory | The service's standard output and error: one line per message, an ISO time and a sentence. Start and stop, the wall in force, executor processes started and stopped, claims, imports and left-out changes, refused writes, review results, canary runs, notices, scheduled retries, and every error the service did not foresee with its stack. Lines carry order, attempt and block IDs, process IDs, executables' paths and some project paths | Sometimes a person in words ("removed by a person"), never by name | Throughout | Appended; never rotated or cut (open item 9); mode 0600 | `client/client.ts:133`; `cli/main.ts:634-636`; `core/paths.ts:70` |
| `control-token` | The token of the running service | — | At each start | Replaced at each start, removed at stop | `service/control.ts:42`; spec line 19 |
| `wall/bridges.json` | The sockets of the wall's bridge processes, so a later start can end them | — | When the wall starts | Rewritten | `engine/sandbox-runtime.ts:301` |
| `work/<attempt>/` | The work copy of an attempt and its manifest | — | At an execute claim of an editing executor | Removed after import or drop | `engine/workcopy.ts:118`; `engine/engine.ts:2254-2258` |
| `canaries/<case>/files` | The bytes of a canary case's files | — | When a case is kept | Removed with the case | `engine/canaries.ts:60-80` |
| The project's files | Deliverables the service publishes and changes it imports | Recorded in `artifacts` and `attempts.import` | During work | — | `engine/engine.ts:2155-2165,2386` |
| The keys' files | The project's `.vigivela/secrets/keys.env` and `.gitignore` line (`init`); the machine's `secrets/keys.env` (a key typed into `setup`, written by the CLI) | — | `init`; `setup` | — | `project/secrets.ts:279,302`; `project/machine-keys.ts:68` |
| Vigivela's Claude Code login directory | The login, written by Claude Code's own sign-in and renewal; Vigivela never opens it | — | Sign-in (started by `setup` in the owner's terminal); each renewal | Replaced by the program | spec line 137; `cli/setup.ts:380-425` |

Shown and never stored: the `brief` of a pending decision is computed when it is read (spec line 290); `status`, `list`, `config`, `doctor`, `policy`, `checks`, `canaries` and `audits` are views built from the records at the moment of the request.

## 2. Who decided

### 2.1 How a person is identified today

A request that acts in a person's name must carry the control token of the running service and name its interface, `cli` or `plugin` (`service/control.ts:78-91`, admitted in `service/server.ts:444-448` before the body is read). The token sits in the state directory, readable by its owner only, and the socket is 0600 (`service/server.ts:460`), so the token proves that the caller could read the service's state directory: in practice, the same OS user or root.

The person's name is not proven. The CLI reads the OS user name (`userInfo().username`, `cli/main.ts:214-220`, `cli/setup.ts:62-68`) and sends it as `requester`; the service checks only that it is 1 to 256 characters (`core/protocol.ts:287-289`) and writes `person:<requester>`, or `person:unknown` where none was sent (`service/decisions.ts:419`, `service/handlers.ts:200,327,773,850,1106`, `service/tryout.ts:70`). The specification says so: "The requester name stays a label the client supplies" (spec line 19). Any process that can read the token can write any name, and the service does not look at the peer of the socket. The interface is a label of the same kind, accepted only with the token (`client/client.ts:54-55`); a submission ignores it and records `cli` (`service/handlers.ts:360`).

This OS user name is the only field that names a person. It is a name on this machine, not the name of the provider's account (see section 4). Paths can carry a name in passing: a project's root (`projects.root`) and the paths in log lines usually lie under the user's home directory.

Where a person is named, by record:

| Record | Field | Interface kept? |
|---|---|---|
| `order_events` | `actor` | Yes, `interface`, on the events a decision wrote (`store/engine.ts:101`, `service/decisions.ts:446`) |
| `orders` | `requester` | `source_interface` is always `cli` |
| `questions` | `answered_by` | No |
| `criterion_results` | `reviewer` | No |
| `blocks` | `ended_by`, `command` | No |
| `system_decisions` | `person_actor`, `person_command`, `person_at` | No |
| `authorizations` | `actor` (approval); revocation names nobody | No |
| `observations` | `actor` | No |
| `project_check_sets`, `project_policy_sets` | `accepted_by` | No |
| `project_executor_choices` | `chosen_by` | No |
| `machine_settings` | `changed_by` | No |
| `tryouts` | `requested_by` | No |
| `login_holds` (lift) | `cause.person` | No |
| `project_sources`, `audits`, `canary_runs`, `canary_cases` (removal), the stop of the service | **nobody**: these requests carry no `requester` (`core/protocol.ts:85-91,130-148`) | No |

What the service and the roles are called: `service` (`engine/claims.ts:33`), `reviewer:vigivela` (`engine/checks.ts:24`), `rule`, and a role as `<role>:<executor>:<model or default>` (`executor/roles.ts:75-77`). An executor at work is named by its executor name alone (`attempt.executor`).

### 2.2 Known at the moment of a decision, and not kept

| Fact | Known where | Kept? |
|---|---|---|
| The OS user ID of the caller | The token check implies it; the CLI could send it | No. Only the self-reported name |
| The machine (host name, machine ID) | The service and the CLI | No record names a machine. Only the service's pid, inside `claims.worker` (`engine/engine.ts:1824`) |
| The client: CLI process, terminal, the plugin's session or conversation, the client's version | The client | No. Only the interface name, and only on order events and `orders` |
| The client's request ID | In every decision and submission | Only in `client_requests`, which names no actor and keeps only three operations |
| What the person was shown | The `brief`, the status at the state version they decided on | The state version is kept (`order_events.state_version`, and a stale decision is refused). The brief and the view are not |
| The policy in force at a person's decision | The service | Not on the person's event, and a person's grant has `policy_digest` null (`service/decisions.ts:128-134`). Kept on `system_decisions`, a grant by rule, and the `admitted` and `resumed` payloads |
| Vigivela's own version | `VERSION` in the service | Logged at start (`service/server.ts:470`) and shown by `health`; on no record |
| The wall in force for a call or a check | The service (`health.containment`) | Logged at start and at a new look (`service/server.ts:323,384`); not on `attempts`, `role_calls`, `check_runs` or `tryouts` |
| The executor's version | The adapter | On `attempts` and `role_calls` (`executor_version`: the program's version for Claude Code, the model and SDK for the model API, `executor/model-api.ts:233-236`); not on events, decisions or the report |
| The model | The adapter, the program's result | On `role_calls.model` and in `usage_records.models`; `attempts` have no model (the model API carries it in its version string) |
| The billing source of a call | The adapter | On `usage_records.source` and in the executor choice; the account behind it is deliberately not (section 4) |
| The service's environment that shaped the call (`VIGIVELA_WALL`, `VIGIVELA_WALL_READ`, `PATH`, a model key among the variables) | The service | Not recorded; `VIGIVELA_WALL_READ` versus the machine's setting is named in `health` |

## 3. What happens without a record

### 3.1 The owner's commands

| Command (request) | Leaves a record? | Where | What is missing | Where in code |
|---|---|---|---|---|
| `init` accept (`project.init`) | Partly | `projects`, `project_sources`, an executor choice with `--use-default-executor` | Who accepted the sources; the set before (deleted and rewritten); the key file and `.gitignore` line it made | `service/handlers.ts:208-254`; `store/projects.ts:101` |
| `init --preview` | No | — | Reading only | `service/server.ts:110-114` |
| `config executor` (`config.executor`) | Yes | `project_executor_choices` with `chosen_by` | The interface | `service/handlers.ts:847-850` |
| `submit` (`order.submit`) | Yes | `orders`, `client_requests` | The interface it came through (always written as `cli`) | `service/handlers.ts:334-375` |
| `reply`, `approve`, `return`, `cancel`, `retry`, `fail` and `order.revoke` | Yes | An event with actor and interface, the decision's own rows (question, grant, judged criteria, block ending, the person's fields of `system_decisions`), `client_requests` | A decision that is refused (stale, not pending, `artifacts_changed`) is rolled back and leaves nothing, not even a log line | `service/decisions.ts:389-462`; `service/server.ts:243-246` |
| `checks accept`, `policy accept` | Yes | `project_check_sets`, `project_policy_sets` with `accepted_by` and digest | The interface; a refused accept (`checks_changed`, `policy_changed`) leaves nothing, and neither does a second acceptance of the digest in force | `service/handlers.ts:158-200,305-327` |
| `canaries run` (`canaries.run`) | Partly | `canary_runs` | Who asked for the run | `service/handlers.ts:1148-1150` |
| `canaries remove` (`canaries.remove`) | **No**: the row and the files are deleted | A log line "removed by a person" | Who, and what the case held | `engine/engine.ts:4628-4634` |
| `audits done` (`audits.done`) | Partly | `audits.looked_at`, `finding` | Who looked | `service/handlers.ts:812-823` |
| `order.observe` (no CLI command) | Yes | `observations`, `audits`, `gate_holds`, `client_requests` | The interface | `service/handlers.ts:717-795` |
| `service stop` (`shutdown`) | **No** | A log line "service stopped" | Who stopped it | `service/server.ts:426,450-452` |
| `list`, `status`, `report`, `wait`, `checks`, `policy`, `canaries`, `audits`, `config`, `doctor` | No (reading only) | — | Who looked at what, and when; a person's reading is not recorded | `service/server.ts:116-160` |

### 3.2 Changes of the machine's settings

| Change | Leaves a record? | Where | What is missing | Where in code |
|---|---|---|---|---|
| `setup`: the default executor, the wall's directories, the notify program | Yes | `machine_settings` (insert only, `changed_by`, the parts changed, the try-out). A notify program is tried first: a trial that fails leaves a `notices` row with no order, and no settings row | The interface; the doctor findings the owner saw before choosing; who asked for a notify program that failed its trial | `service/handlers.ts:1056-1110`; `service/notices.ts:175-181`; `cli/setup.ts:210-239` |
| `setup`'s try-out | Yes | `tryouts` | The interface | `service/tryout.ts:70-90` |
| A key typed into `setup` | No (the key is written to the machine's key file by the CLI and goes through no socket) | — | That a key was put there, by whom and when (the reference appears only once a choice names it) | `cli/setup.ts:1-4`; `project/machine-keys.ts:68` |
| A sign-in of Claude Code started by `setup` | **No** | — | Who signed in, when, to which kind of account; `setup` reads only `login.show` afterwards | `cli/setup.ts:380-425` |
| The renewal of the login before a run | Yes, on an order | `login_renewal` event, usage of phase `renewal`, `login_holds` | A renewal for a try-out or canary run has no event (it has no order); its usage stays in the hold's cause and the try-out's row. The count of failed renewals in a row, which decides `login_ended`, is kept in the service's memory only | `engine/engine.ts:431-433,944-1066`; `store/login-holds.ts:111-122` |
| The wall: `VIGIVELA_WALL` (including `off`), `VIGIVELA_WALL_READ` | **No** | Log lines at start and at a new look; `health` | That the wall was off, from when to when, and for which calls | `service/server.ts:286-323,381-384`; `engine/wall.ts:434` |
| `wall.look` (`setup` has the service look again) | No | A log line | Who asked, what changed | `service/server.ts:145-147,370-386` |
| Other variables of the service (`VIGIVELA_CLAUDE`, `VIGIVELA_CLAUDE_LOGIN_DIR`, `VIGIVELA_MODEL_API_URL`, `PATH`, a model key) | No | — | The environment the service ran with | `service/server.ts:269-354` |
| A new version of Vigivela, or of the executor's program | No | Migrations move SQLite's `user_version`; the version is logged at start | When the service was upgraded; which version made which record | `store/database.ts:42`; `service/server.ts:470` |
| The service starts and stops, or is killed | No | Log lines | Uptime; what was running when it stopped (recovered at the next start, and logged) | `service/server.ts:426,470`; `engine/engine.ts:612-740` |

### 3.3 The service's automatic actions

| Action | Leaves a record? | Where | What is missing | Where in code |
|---|---|---|---|---|
| A grant by rule, a change admitted by rule, a budget extended by rule | Yes | `authorizations`, `system_decisions` (`auto`), an event | — | `engine/engine.ts:1581,2656,2822-2840,3059` |
| The second try after an unforeseen error | **No** for the first error: a log line with the stack and a timer in memory | The second error opens a `service_error` block whose reason is the first line of the error, masked | The first error, the stack, and that a second try happened | `engine/engine.ts:496,521-577`; `engine/claims.ts:158-165` |
| A retry by the service (`resume` gate) | Yes | `waiting` event with the limit's payload, a block step at rung 1, the `resumed` event with the policy digest | No `system_decisions` row in `auto` (only in `shadow`, `engine/engine.ts:5279`); of a row of tries at a limit only the first and last steps stay on the block | `engine/engine.ts:5204-5285,5356-5400`; `engine/blocks.ts:56-70` |
| A retry that could not be armed, started or withdrawn | No | Log lines | — | `engine/engine.ts:5311,5332,5346,5404,5433` |
| The hold on the login | Yes | `login_holds`, a block with the hold's cause | — | `store/login-holds.ts:111-131`; `engine/engine.ts:3372-3388` |
| A canary case kept, or pruned past 20 | Kept: yes. Pruned: **deleted**, with no line | `canary_cases` | What was pruned | `engine/canaries.ts:83-105` |
| Marking an order for the sampled audit | Yes | `audits` | — | `engine/engine.ts:3230` |
| A notice to the owner | Yes | `notices` with the outcome | Why it failed (the reason is only logged); orders already waiting when a program is named are written as `not_told` | `service/notices.ts:177-242` |
| Recovery at start: leftover processes stopped, work copies removed, open attempts and try-outs ended | Partly | The rows are ended (`interrupted`, process end) | Whether a leftover process could be stopped, and what was removed: log only | `engine/engine.ts:612-740` |
| Reconciling a write interrupted by a crash | Yes | `operation_intents` resolved, or an `ambiguous_effect` block | — | `engine/engine.ts:2040-2066` |
| A file changed after publication, before review | No | A log line | That the project changed under the review | `engine/engine.ts:2914` |
| The workflow's own steps | Yes, opaque | `lg_checkpoints`, `lg_writes` | — | `engine/checkpointer.ts:197-221` |

### 3.4 What the executors were shown and what they answered

| What | Kept? | Where | What is missing |
|---|---|---|---|
| The request given to the worker (intake or work): the original request, the context, the work order, notes | **No**. The attempt keeps the context files' paths and digests and the revision it worked under | `attempts.context_versions`; `engine/engine.ts:1309-1322` | The text the executor received, and any part of it not in a file (the brief, earlier objections, the resolver's notes) |
| The request given to a judging role | A digest only | `role_calls.input_digest` | The request itself |
| What the agent read and wrote on the way (Claude Code's stream of JSON lines) | **No, by decision**: "nothing else of them is kept, stored, logged or shown" | spec line 139; `kb/wiki/decisions/claude-code-executor.md`, line 73 | The agent's tool calls and their results |
| The answer | Yes | `attempts.response`, `role_calls.response` (validated); an answer the service could not read, masked and cut | — |
| The model API's requests and responses on the way | Only usage per request | `usage_records` | The turns |
| Writes the service refused during a call | Yes | `attempts.refusals`; a refusal against an obsolete claim is only logged | `engine/engine.ts:2125,2149` |
| Commands the evaluator ran | Yes, with the argument vector | `check_runs.argv` | — |
| The program's standard error on a failure | Masked and cut, in the response's message or the renewal event | `engine/engine.ts:1045`; `store/login-holds.ts:33-44` | — |
| Process arguments | No, by rule (they can carry request text) | `executor/process.ts:16` | — |

### 3.5 Errors that are only logged

Every one of these writes a line to `service.log` and nothing to the database:

- An internal error of a request, with its stack; the client is told "see the service log" (`service/server.ts:243-246`).
- A request refused for a missing or wrong control token (`service/server.ts:209-215`). A request refused for any other reason (validation, stale state, not found) leaves not even a line.
- The first unforeseen error of an order's step (`engine/engine.ts:496`), and a store that fails while handing the order to a person (`engine/engine.ts:547`).
- A claim lost by a worker, or a step that did not start (`engine/engine.ts:1838,1844`).
- An executor that could not be looked at before a call (`engine/engine.ts:4913`).
- The scheduled retries: not re-read after a policy acceptance, not armable, failed in their timer, not started, not withdrawn (`engine/engine.ts:2860,5311,5332,5346,5404,5433`).
- Processes that could not be stopped, and leftover processes at start (`engine/engine.ts:632-735,1038,1183,3621,4558`).
- The wall that could not be looked for again or closed (`service/server.ts:381,417`).
- A notice that failed, and orders that could not be looked at for notices (`service/notices.ts:221,242`).
- No canary case kept, and why (`engine/engine.ts:4602`).

Some failures leave neither: a usage entry that does not parse is dropped (`engine/engine.ts:5549-5553`), a repeated usage call ID is ignored by the store (`store/engine.ts:527`), and a decision refused inside its transaction is rolled back.

## 4. What must never be recorded

| What | The rule | Where it is kept out |
|---|---|---|
| The value of a key | A credential stays where its owner keeps it; the service keeps a reference and reads the value only when it uses it. Logs, records, reports, fixtures and error messages carry the reference | `AGENTS.md`, Secrets; spec lines 76, 164-209; masking in `executor/masking.ts:5-9` (keys, bearer tokens, addresses), `executor/model-api.ts:924-930` (the call's own key), `store/login-holds.ts:17-23` (key and token shapes in the renewal's standard error); a key typed into `setup` goes through no socket (`cli/setup.ts:1-4`); tests in `test/unit/masking.test.ts`, `secrets.test.ts`, `machine-keys.test.ts` |
| The content of a login | Vigivela never reads, copies or passes on the login; the renewal keeps only its outcome, the program's version, whether the file's time or size changed, and a masked excerpt | spec lines 137, 143-155; `store/login-holds.ts:26-44`; `engine/engine.ts:956-1066` |
| The provider's account: its name, address and organization | Only `authMethod`, `apiProvider`, `subscriptionType` and `apiKeySource` are read from the program's status; addresses are masked in anything repeated. This does not cover the OS user name, which is recorded (section 2.1) | `executor/claude-code.ts:210-220`; `executor/masking.ts:5-9`; spec line 137 |
| The control token | The refusal names the file, never the value; so do the log and every record | spec line 19; `service/server.ts:207-215` |
| Process arguments | The executable only, because arguments can carry request text | `executor/process.ts:16` |
| What the agent read and wrote | Not kept, stored, logged or shown: the lines are read as they come | spec line 139; `kb/wiki/decisions/claude-code-executor.md` |
| What a notify program prints, and what a key program prints beyond its one line | Not kept | spec lines 74, 181 |

Two of these are choices rather than secrets. The agent's stream is left out because it holds what the agent read and wrote; the text of a request is in no record at all (section 3.4), and process arguments are left out because they can carry it. Under "everything that can be recorded" these are the first things the specification has to settle. What an agent reads can include a key kept in the project, so keeping its stream would need at least the masking above.

## 5. Gaps, ranked

Ranked by what a person reviewing an order or the machine afterwards could not answer. Sizes are rough: small is a column or two and its tests; medium is a new table or a change of a request's shape; large changes a decision on record or needs a design of storage.

| # | The question it leaves open | Why | Size |
|---|---|---|---|
| 1 | **Which person really decided this?** | The name is the client's own label; no OS user ID, machine, client, session or client version is kept; the interface only on order events, and a submission's is always written as `cli` | Medium: the requester's proof (the peer's credentials on the socket, if Bun exposes them; otherwise the uid the client reports beside the token) and a client record on every person's act |
| 2 | **What exactly was the executor told, and what did it do?** | The worker's request is not stored, a role's only as a digest, and the agent's stream is discarded by decision | Large: storage size, keys the agent may have read, and the decision of spec line 139 |
| 3 | **Who accepted the sources, looked at an audit, ran or removed a canary, stopped the service?** | These requests carry no requester; a removal deletes the row | Small: the requester on four requests and the stop, and a record of a removal in place of the delete |
| 4 | **What was the machine set to when this happened?** | The wall turned off or widened by variables, the service's environment, a sign-in, an upgrade of Vigivela or of the program, a start and a stop: none is recorded | Medium: a record of the machine's events beside `machine_settings` |
| 5 | **Under which wall, Vigivela version and policy was this call or decision made?** | Calls and checks keep the executor's version but not the wall or Vigivela's version; a person's decision keeps no policy digest; an attempt keeps no model | Small to medium: columns on `attempts`, `role_calls`, `check_runs`, `tryouts` and the person's events |
| 6 | **Why did the service do this by itself, and what went wrong?** | The retry in `auto` has no `system_decisions` row; the first unforeseen error, failed timers, unstoppable processes and failed notices are only in a log without limit or structure | Medium: errors and automatic actions as records with the order or machine they concern |
| 7 | **What was there before?** | Rows changed in place lose their history: `project_sources` deleted and rewritten, canary cases deleted, a pending criterion overwritten, drafts replaced, a block's facts replaced and the middle tries at a limit dropped, an audit's `nothing` replaced; `order_events` has no trigger against change | Small to medium per table |
| 8 | **What was the person shown when they decided?** | The brief and the view are computed and not kept; only the state version is | Small to medium: the brief's digest or text on the decision's event |
| 9 | **What was tried and refused?** | A refused decision or request leaves nothing, a refused token a log line | Small |
| 10 | **Who read what?** | Reading commands leave nothing | Small, if wanted at all |

## 6. How this was made

Read in full: `src/store/migrations.ts`; `src/engine/transitions.ts`; `src/store/login-holds.ts`; the implementation spec, lines 1-124, and the sentences of lines 125-346 that speak of records, logs, keys and the never-kept; `kb/wiki/contracts/order-and-report.md`; `kb/wiki/decisions/sqlite-record.md`; `tasks/open-items.md`.

Read in part: every SQL write of `src/store/*.ts` and `src/engine/checkpointer.ts` (found by `grep -nE "INSERT|UPDATE|DELETE|REPLACE"`), with the functions around them; every `transition()`, `blockOrder()` and `closeOrder()` call and every log line of `src/engine/engine.ts`; `src/engine/claims.ts`, `report.ts`, `blocks.ts`, `canaries.ts`, `audit.ts`; `src/service/server.ts`, `control.ts`, `decisions.ts`, `handlers.ts`, `notices.ts`, `tryout.ts`; `src/core/contracts.ts` (the records with `schemaVersion`, the report, usage and blocks), `protocol.ts`, `paths.ts`; `src/cli/main.ts` and `setup.ts` where they name the requester and start a sign-in; `src/client/client.ts` where it opens the log; `src/executor/masking.ts`, `process.ts`, `roles.ts`, and the billing source in `claude-code.ts`; the KB decision pages on Claude Code, machine setup, owner notices and key stores, where they speak of records.

Two read-only helpers listed the engine's writes and the service's and CLI's writes; a sample of their references was checked against the code before use.

Not checked:

- A real database or `service.log` from a running machine: everything here is read from the code.
- The tests, beyond their file names: whether each rule of section 4 has a test was not checked one by one.
- Every payload of every event: the spreads at `engine/engine.ts:3034` and `3101`, and some block payloads, are summarised.
- `src/executor/claude-login.ts`, the adapters' internals and `src/project/*` beyond the files named.
- The work on `vigivela login` and `logout` in progress in another session, which will add acts (a sign-in, a change of account, a logout) that today leave no record.
- Whether Bun's Unix socket server exposes the peer's credentials (gap 1).
- The plugin, which does not exist yet: its session and conversation are named in gap 1 as something it will know.
