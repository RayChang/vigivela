# A complete audit trail

Open item 24 of `tasks/open-items.md`, the rest after its first question. **Status: second draft, 2026-12-21. Not agreed, and nothing of it is built.** A reader who had not written it read the first draft against the code; `todo.md` says what became of the findings. It rests on the inventory beside it (`inventory.md`, "the inventory" below), whose section 5 ranks ten gaps; each slice here names the gaps it closes. Section 13 holds the questions only the user can answer, each with a recommended default; every slice says which answers it waits for. Code is cited at `f6fb96d`; `src/engine/engine.ts`, `src/service/server.ts` and `src/executor/claude-code.ts` are being changed by the work on `vigivela login`, so their line numbers will move.

**Decided by the user, 2026-12-20.** In principle everything that can be recorded is recorded, including who made a decision in more detail than an account's name. The content of a key or a login is never recorded.

## 1. What happens today

An order is well recorded: every change of its state is an event with an actor, and its calls, reviews, decisions, blocks and usage have rows of their own. Around the order the record thins out (the inventory, sections 1 to 3):

- A person is named only by the OS user name the client reports, `person:<name>`; the service checks its length and nothing else (`src/core/protocol.ts:287-289`). Several acts name nobody: accepting the project's sources, running or removing canaries, recording a look at a marked order, looking at the wall again, stopping the service (their parameters carry no requester, `src/core/protocol.ts:85-150`). A refused request leaves nothing, or at most a log line.
- What the machine is set to outside the database leaves no record: the wall turned off by a variable, the service's environment, a sign-in, an upgrade, a start or a stop.
- What an executor was told is kept as digests (context files, a role's request), and what it did on the way is dropped by decision (implementation spec, line 139).
- Errors the service did not foresee go only to `service.log`, which nothing bounds (open item 9).
- Rows changed in place lose what they held: the project's sources are deleted and written again, a removed canary case is deleted, a draft is replaced.

**Two names are kept apart.** The *provider's account* is the account at the model's provider that pays for a coding agent. Its name, address and organization are kept out of every record: `billingSourceOf` reads only the kind of account (`src/executor/claude-code.ts:210-220`), although the program's status holds more (the stand-in's status carries an address and an organization's name, `test/helpers/fake-claude.ts:174`; the real program's fields were not looked at for this draft). The *OS user name* of the person at the machine is recorded, as `person:<name>`, in most records that name a person.

### 1.1 What the socket can tell of the other end (tried 2026-12-21)

The service listens with `Bun.serve({ unix })` and admits a person's request by the control token and an interface label, both sent by the client (`src/service/server.ts:433-460`, `src/service/control.ts:70-91`). The socket is the owner's only (mode 0600), so only the owner's OS user, or root, can reach it at all. The user ID of the other end therefore says little; its process says which program asked, from which terminal, and whether the service started that program itself.

The probe `peer-probe.ts` beside this file was run on a Mac with Bun 1.4.5, both as a script and as an executable made with `bun build --compile`, as Vigivela ships, and on the home server (Ubuntu 22.04, Bun 1.3.11) as a script:

| How the server listens | What it learns of the other end |
|---|---|
| `Bun.serve({ unix })`, as the service does | Nothing. `server.requestIP(req)` is null, as Bun's documentation says for a Unix socket; the request has no socket or descriptor. |
| `node:http` on a Unix socket | No descriptor (`req.socket._handle.fd` is undefined). |
| `node:net` on a Unix socket | The descriptor, in an internal field (`socket._handle.fd`). |
| `Bun.listen({ unix })` | The descriptor, as `socket.fd`; not found in Bun's documentation. |
| That descriptor, with `bun:ffi` | On the Mac, `getpeereid` gave the uid and gid, and `getsockopt(SOL_LOCAL, LOCAL_PEERPID)` the pid; both matched the client process. With the pid, `proc_pidpath` gave the program (`nc`), and `ps` its parent, which was the server itself, since the server had started the client. On Linux, `getsockopt(SOL_SOCKET, SO_PEERCRED)` gave pid, uid and gid in one call, the pid equal to the client's; `/proc/<pid>` gave the program (`nc.openbsd`) and the parent, again the server. |

Both systems answered alike, `Bun.serve` with nothing and `Bun.listen` with the right process. On Linux the probe ran as a script only; a compiled executable was tried on the Mac alone, and so were the rows for `node:http` and `node:net`, which come from an earlier probe that was not kept. Bun's documentation calls `bun:ffi` experimental, "with known bugs and limitations. Do not rely on it in production." No other way was found: Bun has no API for a Unix socket's peer.

**Bun's version.** Vigivela asks for Bun 1.3.11 or later (`engines` in `package.json`). The two machines ran the lowest version allowed and 1.4.5, and both behaved alike, so nothing here depends on a version within that range. Two of the three things slice 2 rests on are not promised by Bun, though: `socket.fd` of `Bun.listen` is in none of its documentation that was read, and `bun:ffi` is experimental. A later Bun could change either. Slice 2 therefore has a unit test that reads the peer of a connected pair of sockets (acceptance 6), which fails on a Bun without them, and at run time a request whose process cannot be read is admitted by its token and recorded as unproven. That `Bun.serve` gives nothing is documented.

Two more things were tried for slice 6. A child whose standard error is a file opened for appending (as `src/client/client.ts:133` opens `service.log`) copied the file, cut it to nothing and wrote on: the next line landed at the start of the file, with no hole. And `fstatSync(2)` told the child that its standard error was that file.

## 2. The gaps and the slices that close them

| Gap (inventory, section 5) | Closed by |
|---|---|
| 1. Which person really decided this? | Slice 1 (what the client says of itself), slice 2 (what the socket proves) |
| 2. What exactly was the executor told, and what did it do? | Slice 3 |
| 3. Who accepted the sources, looked at an audit, ran or removed a canary, stopped the service? | Slice 1 |
| 4. What was the machine set to when this happened? | Slice 4, with the login |
| 5. Under which wall, Vigivela version and policy was this call or decision made? | Slice 5 |
| 6. Why did the service do this by itself, and what went wrong? | Slice 6, with the log's size |
| 7. What was there before? | Slice 7 |
| 8. What was the person shown when they decided? | Slice 8 |
| 9. What was tried and refused? | Slice 1; slice 2 names the process of a refused token |
| 10. Who read what? | Not built unless question 7 says so |

What must never be recorded, for all of them, is section 11.

## 3. Slice 1: every act of a person is an entry, with the caller

**The journal.** A new table, `journal`, holds what `order_events` does not: every act of a person, and (slices 4 and 6) the acts and errors of the service that are not a change of an order's state. An entry has an ID that sorts by time, the time, the version of Vigivela that wrote it, its kind, its actor (as events name actors today: `person:<name>`, `service`, a role), the caller (below), the project and the order where there are any, how it ended (`done`, `refused` or `failed`), the code and message of a refusal or failure (masked as `src/executor/masking.ts` masks), and a payload that says what the act changed. Triggers refuse every update and delete, as for `machine_settings`. This slice writes the entries of a person's acts; slices 4 and 6 add those of the service.

**Every request that acts in a person's name is an entry.** That is every method outside `READ_METHODS` (`src/core/protocol.ts:51`): today the 13 requests (`shutdown`, `project.init` when it accepts, `checks.accept`, `policy.accept`, `canaries.run`, `canaries.remove`, `audits.done`, `config.executor`, `machine.change`, `wall.look`, `tryout.run`, `order.submit`, `order.observe`) and the 7 decisions, and every method added later, `login` and `logout` among them, unless it is put among the reads.

- An act that changes a record writes its entry in the same transaction: both stand, or neither. An act that changes nothing in the database (`shutdown`, `wall.look`) writes its entry before it takes effect. `canaries.run` and `tryout.run` start work that ends later, in transactions of its own: their entry is written when the run starts, with the run's ID, and how it ended is in the run's own row (`canary_runs`, `tryouts`).
- The payload is the validated parameters, without the text of a request (it stays in `orders`), and what the act found or changed where the parameters do not say it: the sources accepted with their digests and the set they replaced; for a removed canary case, what the case held (its order, review, criteria, and the path, digest and size of each file); the wall before and after a look.
- The events a submission or decision writes name the entry (`order_events.act_id`), set as the interface is set today (`markEventsInterface`, `src/store/engine.ts:100-101`). The report's interventions gain the act and its caller (additive to `DeliveryReport`, with its contract test).
- `orders.source_interface` is the interface the submission was admitted through. Today it is always `cli` (`src/service/handlers.ts:360`).

**What the client says of itself.** The CLI sends a caller record with every request that acts for a person: the OS user name (the requester, as today), its user ID, its program (`vigivela`) and version, its pid, whether its standard input is a terminal, and whether it runs in an SSH session (whether `SSH_CONNECTION` is set; not the address, question 1). The plugin will add its session and conversation. The record travels in a header, `x-vigivela-caller`, as JSON of at most 4 KiB, because a refused request's body is never read. The acts that name nobody today are named by the caller's name. A request without the header (only a test that calls the socket directly sends one) is recorded with no caller. Every field is marked as reported: slice 2 says what the service proves.

**What was tried and refused.** A refused act is an entry with outcome `refused` and the error's code: a missing or wrong token (actor `unknown`; the caller as reported; never the token presented), invalid parameters, a stale state version, a decision that is not pending, changed files or digests. It is written after the act's transaction was rolled back, in a transaction of its own. A burst is bounded: at most 60 refusals a minute are written one by one, and beyond that one entry a minute with their count.

**How it is read.** `vigivela journal` lists the entries, newest first: when, who (name, interface, terminal or not, SSH or not, the client's version), what, on which project or order, and how it ended. `--project`, `--order` and `--since` narrow it, and `--json` gives records with `schemaVersion`, covered by a contract test. Reading needs no token, like every view.

Waits for no answer. Size: medium (a table, a header, a command, an additive field of the report).

## 4. Slice 2: the socket says which process asked

**A connection carries one request.** The service listens with `Bun.listen`, because `Bun.serve` tells nothing of the other end (section 1.1). A connection carries one line of JSON with the protocol version, the method, the interface, the token, the caller and the parameters, and the service answers one line of JSON and closes it. The bound of a request stays `MAX_BODY_BYTES` for the parameters, and the client keeps its time limits. `PROTOCOL_VERSION` becomes 2.

- A request that begins as HTTP gets one fixed HTTP answer: the health, with protocol 2. A client of an older version then says that the versions differ, as it does today (`verifyHealth`, `src/client/client.ts:97-106`).
- A new client that gets an HTTP answer says that the running service is of an older version, and `vigivela service stop` stops it the way the older client would.
- The caller record of slice 1 moves from its header into this line; nothing else of it changes.
- Three tests speak HTTP to the socket and change with it: the helper `test/helpers/orders.ts`, `test/integration/doctor.test.ts`, and the forwarder in `test/integration/drill-wait.test.ts`, which then passes the bytes on as they come. The plugin does not exist yet; it is written against protocol 2.

**The kernel's word.** When a connection opens, before anything is read, the service asks the kernel for the other end's uid, gid and pid through `bun:ffi` (on a Mac `getpeereid` and `LOCAL_PEERPID`, on Linux `SO_PEERCRED`). From the pid it reads the program's path, the controlling terminal, the start time, and the chain of parents up to 16 levels, each as pid, program name and start time: on Linux from `/proc/<pid>/exe` and `/proc/<pid>/stat`, on a Mac from `proc_pidpath` and `proc_pidinfo`. `proc_pidinfo` was not tried; the probe read the parent with `ps`. A process's arguments and environment are never read: they can carry a request's text or a key (as `src/executor/process.ts` keeps only the executable).

- The client waits for its answer, so its process is still there while it is read.
- The native calls (four on a Mac, one on Linux) sit in one small module. Where one fails, or on another system, the request is admitted by its token as today, and the entry says that the process is unproven and why.

**What is recorded.** The caller of the entry gains `proven`: uid, gid, pid, program, terminal, start time, parents, and `fromService`, whether the service itself is among the parents. Where the reported uid or pid differs from the proven one, the entry says so, and the proven one counts. A refused token's entry now names the process that presented it.

**A process the service started does not act for a person.** With the wall in force no walled process can read the token (implementation spec, line 19). With the wall off, an agent could read it and approve its own work, and nothing would tell today. A person's request whose `fromService` is true is refused with `not_authorized` and recorded (question 2). This only catches a process that stayed under the service: one that left its parents, as a daemon does, is not found by the walk.

Waits for questions 1 to 3. Size: medium (the client and the service's listening change; a module with three native calls; a check on both systems).

## 5. Slice 3: what the executor was told and what it did

**The text a call sent.** For every call (intake, work, each judging role, the correction run, a try-out, a canary replay) the service keeps the text the adapter sent: for Claude Code its standard input, for the model API the instructions and the first message, never a key or a header. By question 5's default, Vigivela's own text is kept as it was sent (the request as the person wrote it, the answers, the agreement, earlier objections, the resolver's notes, the limits), and each context document, whose content the request carries (`contextSection`, `src/executor/brief.ts:351-355`), is kept as its path and digest only: its content is the project's, and the attempt already records both (`attempts.context_versions`). The text is masked as an answer the service could not read is masked, compressed, and kept once per digest in a store of its own. `attempts`, `role_calls` and `tryouts` gain the digest. A canary run's judge calls have no role call (their processes are kept on the run, `src/engine/engine.ts:665`), so the run keeps the digests of its calls in order. The digest a role call keeps today is of the request object, not the text (`src/engine/engine.ts:3923`). What a call answered is kept today (`attempts.response`, `role_calls.response`) and stays as it is.

**What the agent did on the way.** Claude Code's lines already reach the adapter one by one (`onLine`, `src/executor/claude-code.ts:566-580`), and today all but the result and the refusing limit event are dropped. By question 5's default the adapter keeps, in order:

- the agent's own messages;
- each tool call, with its name and input (a path, a pattern, the text of an edit);
- of each tool's result, only its size and whether it failed.

The model API keeps its turns with the same split, and so does any executor added later (a client for OpenAI's Responses API exists, `src/executor/openai-responses.ts`, and no executor uses it yet). A call keeps at most 4 MiB after masking; past that, what follows is counted and not kept. It is kept with the call, compressed, and it is never logged, never shown by `status`, and never given to a judging role. `vigivela report <order> --calls` prints the text and the way of each call.

**What this changes in the documents.** The implementation specification (line 139) and `kb/wiki/decisions/claude-code-executor.md` (line 73) say that nothing of the stream but the result is kept. This slice changes that only with the user's answer to question 5.

**Bound.** Per question 6, the store keeps at most 2 GiB on a machine. Past that, the texts and ways of the oldest closed orders are removed first, and a journal entry says which.

Waits for questions 5 and 6. Size: large (a store, the adapters of three executors, the bound, a view).

## 6. Slice 4: the machine's own story

**The service's life.** The service writes journal entries with the actor `service`:

- **A start.** Its version, pid and host name; each executor's program found, with its version; the wall in force and where it came from (setting or variable); and the `VIGIVELA_` variables that are set. Their values are kept where they are a path, a mode or an address (with any user part of an address masked). A variable that a credential reference names is recorded as set or not, never by its value.
- **An upgrade.** At a start, where Vigivela's version differs from that of the last start: from and to, and the migrations applied (SQLite's `user_version` before and after).
- **A new program.** At a start or a look, where an executor's program reports another version than the last one seen.
- **A stop.** A person's stop is their act (slice 1). A stop by a signal names the signal. A service that ended without either is found at the next start and recorded as ended without a stop, with the time of its last entry.
- **A new look at the wall** (`wall.look`, and at a start): what changed. The person who asked is the act's caller.

**The login, and the coming `vigivela login` and `logout`.** Section 5 of `tasks/2026-12-20-subscription-limit-wait/spec.md` ("the waiting spec" below) describes the commands; they are not on `develop` yet. Each sign-in, exchange and sign-out, whether `login`, `logout` or `setup` starts it, is one act of a person (slice 1) whose entries record:

- the coding agent;
- what was waited for (which orders and calls, how long), and how it ended: exchanged, broken off, failed, declined (another plan, and the person said no), or refused (another file system);
- the plan before and after, as billing-source labels (`subscription:max`);
- the account's fingerprint before and after, if question 4 allows it;
- the orders it let go on. Each of them gets a `retry` event whose act is this entry.

Nothing of the login's content is read for it. If the login work brings a record of its own for each exchange, this slice adds the caller to that record and links the entry to it, so nothing is written twice. Whichever lands first, that record holds these facts.

**Renewals outside an order.** A renewal for a try-out or a canary run is an entry with what the `login_renewal` event holds for an order (outcome, program version, whether the login changed). The count of failed renewals in a row stays in memory as today (`renewalFailures`, `src/engine/engine.ts:433`); each failure is now on record.

**Keys.** A key that `setup` writes into the machine's key file goes through no socket, by design. The CLI then sends an act (`machine.key`) with the reference and whether one was replaced. An accepting `init` records in its act whether it made the project's key file and its `.gitignore` line. No value is ever sent.

Waits for question 4 (only the fingerprint), and its login part for the login work. Size: medium.

## 7. Slice 5: the circumstances of each call and decision

- `attempts`, `role_calls`, `check_runs`, `tryouts` and `canary_runs` gain the wall the call ran behind (mode and where it came from) and the version of Vigivela that made it. `attempts` gains the model, as the program reported it or, where it reported none, as the settings named it.
- The entry of a person's decision holds the digest of the policy in force at that state version. The grant of a person's approval keeps `policy_digest` null as today: that column names the policy that granted, and a person granted it (`src/service/decisions.ts:128-134`).

Waits for no answer. Size: small to medium (additive columns and one field).

## 8. Slice 6: what the service did by itself, and what went wrong

**Its own decisions.** A retry by the service with the `resume` gate at `auto` gets a `system_decisions` row, as one in `shadow` does today (`src/engine/engine.ts:5280` concludes only in `shadow`). Over a row of tries at a limit it is written at the first try and at the bound, as `shadow` is (the waiting spec, section 2).

**Its errors.** Each of these is a journal entry with the actor `service` and outcome `failed`. It names the order, attempt or call where there is one, and keeps the code, the message and the first frames of the stack, masked:

- an internal error of a request (with its act);
- the first unforeseen error of an order's step, and its second try;
- a claim lost, or a step that did not start;
- a retry's timer not armed, failed, not started or not withdrawn;
- a process that could not be stopped, and the leftovers found at a start;
- a notice that failed, with its reason;
- the wall not looked for again, or not closed;
- a usage entry dropped because it did not parse, and a repeated usage call ID that the store ignored.

The same error (kind, place and first line) is an entry at its first occurrence, then at most once an hour with the count since. `service.log` keeps every line it has today.

**The log's size.** The service cuts `service.log` itself when it passes 10 MiB (question 6). It copies the file to `service.log.1`, shifting the older ones up to `service.log.4`, then cuts it to nothing. This happens between two of its own lines, and only where its standard error is that file. A service under a systemd unit writes to the unit's journal and cuts nothing. Section 1.1 says why this works. This closes open item 9.

Waits for question 6 (only the numbers). Size: medium.

## 9. Slice 7: nothing changes in place without a trace

- `order_events`: triggers refuse a delete, and any update but filling `interface` and `act_id` once.
- `project_sources`: each accepting `init` adds a set, with its act; earlier sets stay, and the latest is in force. Today they are deleted and written again (`src/store/projects.ts:101-110`).
- `canary_cases`: a removal or a prune marks the row, with the time, the act or `service`, and why. The bytes of its files are deleted as today. Views leave out the cases removed.
- A pending criterion that a person judges: their event keeps the pending result it replaced.
- Drafts: each draft written is also kept in an insert-only history (order, revision, sequence, work order, time). A draft is computed by the service from an intake proposal, an evaluator's agreement, a change or a budget extension (`saveDraft`, `src/engine/engine.ts:1431,1767,2575,3030`), so the answers alone do not give it back.
- A block's later occurrence of the same kind keeps the facts it replaced in its step.
- `audits`: a look that found nothing is the act of `audits done` (slice 1), and a finding is an observation, whose rows are never changed (`observations`). So the `nothing` that a later finding replaces in `audits` (`src/store/audits.ts:66`) stays on record in the journal, and `audits` needs no change.

Waits for no answer. Size: small to medium.

## 10. Slice 8: what the person was shown

At a person's decision the entry keeps the brief of the pending decision, as `status` would print it at the state version decided on, and its digest. A decision on a stale state version is refused today, so the brief is that of the state the person decided on. The whole view is not kept. In the same way, the act of `setup` that changes the machine keeps the findings of `doctor` at that moment, which is what `setup` showed before the choice where nothing changed in between. Waits for no answer. Size: small.

## 11. What must never be recorded

The rules of today stay as they are (the inventory, section 4). This specification adds the places where they now apply, and makes one choice for the user (question 5):

| What | Kept out of | How |
|---|---|---|
| The value of a key | The journal, the caller, the store of texts and ways, the log | References only; masking of known shapes in everything an executor wrote or was sent. A key that `setup` writes goes through no socket, and its act carries the reference. |
| The content of a login | The exchange's entries, the renewals' entries | Only outcomes, the program's version, plan labels and (question 4) a fingerprint. |
| The control token | The caller, a refused token's entry | It is never copied out of the request. |
| A process's arguments and environment | `proven` | Never read; the program's path only. |
| What an agent's tools returned | The store (question 5's default) | Its size and whether it failed only. |
| The content of the project's documents given as context | The store (question 5's default) | Their path and digest only. |
| The provider's account: name, address, organization | Everywhere (question 4) | At most a keyed fingerprint. |
| What a notify program or a key program prints | As today | — |

**Masking is not proof.** It finds the shapes it knows: keys of the form `sk-…`, bearer tokens and addresses. A key of another shape that an agent repeats in its own message would be kept by slice 3. Masking by the values of the project's own keys would mean reading every key for each call, against the rule that the service reads a value only to use it. Question 5 is where the user weighs this.

**One test watches all of it.** A drill plants distinct words: in a key in the project's secrets, in the machine's key file, in a variable named by a credential reference, in the login file, in a project document given as context, and in a project file the agent reads. It runs an order through intake, work and review, a `setup` with a key, and a login exchange. Then no planted word may be found in the database or its write-ahead log, in `service.log` and its older files, or in the store of texts and ways, read through its own reader (it is compressed).

## 12. What stays as it is

- `person:<name>` in every table that names a person, and the report's rule that an intervention is an event whose actor starts with `person:` (`src/engine/report.ts`). The caller is beside the name, not in place of it.
- The control token, its file and its rules; reading needs no token.
- Every existing record keeps its shape; everything here is additive, or a new table. `client_requests` stays as it is.
- The order's history stays in `order_events`; the journal does not repeat a change of state.
- A row of tries at a limit stays one line in `status` and the report (the waiting spec, section 2), and its tries stay attempts. So the middle tries that gap 7 names, which the block drops, are not lost.
- The count of failed renewals stays in memory, and the renewal keeps its one JSON object.
- Where a credential is kept, and the masking of what the service repeats.

## 13. Questions for the user

Each question is one decision; the default is what this draft assumes.

1. **What identifies a person?** *Default:* the OS account and the process that asked, as the socket proves them (slice 2), with what the client says of itself (its program, version, terminal, and whether it came over SSH, not from which address), beside the name the command reports. Nothing more is asked of the person. *Why:* Vigivela runs as one OS user, and the token already proves that account. What is unknown today is which process and which session decided, and that the socket can tell. A confirmation of each decision by the person (a password, or a fingerprint on a Mac) would prove presence, but it adds a step to every decision and differs on each system. Two people who share one OS account stay one account. The machine's host name, recorded at each start (slice 4), often carries a person's name; it is kept because it tells machines apart where records of two machines are compared.
2. **May a process the service started act for a person?** *Default:* no. Such a request is refused and recorded. *Why:* nothing the service starts works for a person, and with the wall off an agent can read the token. *Cost:* an owner's notify program that decides an order (rather than only telling) would stop working; one that runs `vigivela status` goes on.
3. **May the service use `bun:ffi`, which Bun calls experimental, for the peer's credentials?** *Default:* yes, for the native calls of slice 2 in one module, with a test on Linux and on a Mac, and with the request admitted by its token where the calls fail. *Why:* Bun has no other way (section 1.1). The alternatives are a native module, which needs a build for each system, or no proof at all.
4. **May the provider's account be recorded?** *Default:* not its name, address or organization. A keyed fingerprint of the account (an HMAC with a key kept in the state directory) is kept with the plan, so that a reader sees whether two calls, or the two sides of an exchange, used the same account. *Why:* it answers the audit's question, whose account paid, without the address. The fingerprint stays on this machine; with its key, a guess at an address can be tested.
5. **What of a call is kept: the text it sent, and the agent's stream?** *Default:* of the text, Vigivela's own words in full and each project document by its path and digest; of the stream, the agent's own messages and its tool calls with their inputs, and of each tool's result only its size and whether it failed. *Why:* one rule for both: what Vigivela and the agent wrote is kept, and what came from the project's files is named, not copied. That tells what the agent was told, what it did and what it said of why, without a second copy of the project's files and of whatever key lies in them. Keeping everything would follow "everything that can be recorded", but it would keep, masked only by shape, all the agent was given and read. This changes the decision of the implementation specification's line 139.
6. **How long are records kept?** *Default:* the database's records as long as the state directory exists, as today. The texts and ways of calls are kept up to 2 GiB on a machine, the oldest closed orders' first to go, and their removal is itself recorded. `service.log` is cut at 10 MiB, with four older files kept (50 MiB in all). *Why:* the records are small, and the texts and the log are what grow.
7. **Is reading recorded?** *Default:* no. *Why:* it changes nothing, it would make most entries, and the views are built from records that are kept. Gap 10 stays open by choice.

## 14. Sentences proposed for the documents (not agreed)

In `docs/vigivela-implementation-spec.md`:

- **A1**, at "The requester name stays a label the client supplies" (line 19): "The requester name is a label the client supplies. Beside it each act records what the client says of itself and the process that sent it, as the operating system reports it on the socket. A request from a process the service started never acts in a person's name."
- **A2**, a paragraph after the control token: "**The journal.** Every act of a person, and every act and error of the service that is not a change of an order's state, is an entry of the journal, which is never changed or deleted: who acted, what, on which project or order, when, and how it ended, also when it was refused. `vigivela journal` shows it."
- **A3**, at line 17: "One connection carries one request, as a line of JSON, and its answer."
- **A4**, at line 139, replacing "nothing else of them is kept, stored, logged or shown": "of the rest, the agent's own messages and its tools' calls are kept with the call, masked and bounded; of what a tool returned only the size is kept. Nothing of them is logged or shown by `status`." (By question 5.)
- **A5**, with the records of a call: "Each call records the text it sent, with the project's documents by path and digest, the wall it ran behind and the version of Vigivela that made it."
- **A6**, the table of commands: "`vigivela journal`: the acts of people and of the service on this machine, newest first." And at `vigivela report`: "`--calls` prints what each call was sent and did."
- **A7**, where the service's log is named: "`service.log` is cut at 10 MiB; four older files are kept."

`kb/wiki/decisions/claude-code-executor.md` (line 73) gains the same change as A4.

## 15. Acceptance

Slice 1:

1. Each method outside `READ_METHODS` (`project.init` only when it accepts), sent by the CLI, leaves one entry with the reported caller, the project and order where there are any, and `done`. A unit test compares `RPC_METHODS` minus `READ_METHODS` with the kinds the journal knows, `project.init` named as the one that reads in its preview, so that a new method without an entry fails. A preview leaves no entry.
2. A stale decision, a changed digest at `checks accept`, and a wrong token each leave one entry with `refused` and the code. The wrong token's value is in no entry (planted word). The 61st refusal in a minute is counted, not written.
3. A submission through `plugin` records `plugin` in `orders.source_interface`; the events of a decision carry its act; the report's interventions carry the act and caller.
4. `canaries run` and a try-out leave their entry when they start, naming the run, while the run is still going.
5. `vigivela journal` and `--json` show the entries; the contract test holds. An update or delete of `journal` fails.

Slice 2:

6. On Linux and on a Mac, the entry of a decision names the uid of the test, the pid of the CLI process, its program, and `fromService: false`. A unit test reads the peer of a connected pair of sockets.
7. A decision sent by a process the service started (a scripted step in a drill, with the wall off) is refused and recorded with `fromService: true`.
8. A client speaking HTTP gets the health with protocol 2 and says that the versions differ; a new client stops an older service. A request over the bound is refused as today.
9. Where the native calls fail (forced in a test), the request is admitted and the entry says that the process is unproven.

Slice 3:

10. For each kind of call, the stored text equals what the stand-in received on its standard input, after masking, with each context document in place of its path and digest.
11. The way lists the stand-in's tool calls in order. A planted word in a project file that is given as context, and one in a file the agent reads, are in no record, store or log. A key of a known shape that the agent writes is masked.
12. A way past 4 MiB keeps 4 MiB and the count of the rest. Past the store's bound, the oldest closed order's texts go, and an entry names them.

Slice 4:

13. A start, a person's stop, a stop by a signal, and a kill (recorded at the next start).
14. A newer version over an older state directory gives an upgrade entry with the migrations. A stand-in program that reports another version at the next start, and a look that finds the wall changed, each leave an entry with before and after.
15. With `VIGIVELA_WALL=off` the start entry says that the wall is off and why. A value planted in a variable that a credential reference names is in no record.
16. After the login work: an exchange, a broken-off sign-in and a declined plan each leave their entries. The orders let go on carry the act, and nothing of the login file (planted word) is in the state directory.
17. A renewal for a try-out leaves an entry with its outcome and the program's version.
18. A key typed into `setup` leaves an entry with its reference, and the planted key is in no record. An accepting `init` that makes the project's key file and `.gitignore` line says so in its entry; a second one says that they were there.

Slice 5:

19. A call made with the wall on and one with it off record their walls. Every call records the version, and an attempt its model.
20. The entry of a person's approval holds the digest of the policy in force; the grant's `policy_digest` stays null.

Slice 6:

21. A retry in `auto` leaves a `system_decisions` row at the first try of a row and at the bound, not at each try.
22. Each kind of error in the list of section 8 is forced once, in a unit test of the place that writes it (in a drill where only a running service can show it: an internal error of a request, and a first error of a step), and leaves its entry with its order or call. The same error a hundred times in an hour leaves two entries.
23. A service started by the CLI with a small bound (settable for tests) cuts its log and keeps four older files. A service whose standard error is not `service.log` cuts nothing.

Slice 7:

24. Two accepting `init`s leave two sets; a removed canary is marked and kept; a person's judgment keeps the pending result; three drafts of one revision leave three rows of history; an update of an event's `reason` fails. An observation after `audits done` leaves both the look's entry and the observation.

Slice 8:

25. A decision's entry holds the brief that `status` printed at that state version. The entry of `setup`'s change holds the findings `doctor` gave at that moment.

All slices: the drill of section 11 passes. The contract suite holds. Typecheck, build and the whole suite pass on Linux and on a Mac.

## 16. Order of work

Slice 1 first: every later slice writes into the journal it makes. Slice 2 follows once questions 1 to 3 are answered. Slices 5, 7 and 8 can go at any time after slice 1. Slice 4 does not wait for the login work, but its login part does. Slice 3 waits for questions 5 and 6, and slice 6 for the numbers of question 6. Each slice is read by somebody who did not write it before it is built.
