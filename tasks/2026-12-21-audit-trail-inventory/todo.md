# Audit trail (open item 24): the inventory, then the specification

Started 2026-12-21 from `origin/develop` at `1109872`, on branch `docs/audit-trail-inventory`.

## Goal

Answer the first question of open item 24 in `tasks/open-items.md`: what Vigivela records today, and what happens without a record. An inventory only: no design and no change to code. The result is `inventory.md` in this folder.

The user's decision of 2026-12-20 that frames it: in principle everything that can be recorded should be, including who made a decision in more detail than an account's name. The content of a key or a login is never recorded. The account's name and address are kept out of every record today; the future specification settles that anew.

## Checklist

- [x] Read the schema (`src/store/migrations.ts`) and every SQL write in `src/store/*.ts` and `src/engine/checkpointer.ts`.
- [x] Read where order events are written (`transition()`, `recordRenewalEvent()`) and list the kinds with their actors.
- [x] Read how a person is named (`person:<requester>`, the control token, the interface) and which requests carry a requester.
- [x] Read the implementation spec's sections on records, the control token, machine settings, notices and keys.
- [x] Read the KB pages on contracts and on recording decisions.
- [x] Read the service log: where it is opened, its format, and the engine's and service's log lines.
- [x] Have two read-only scouts list the engine's writes and the service's and CLI's writes; spot-check what is used.
- [x] Write `inventory.md` with the six sections the task names.
- [x] Checks below.

## Acceptance

- `tasks/2026-12-21-audit-trail-inventory/inventory.md` exists.
- It has the six sections: What is recorded; Who decided; What happens without a record; What must never be recorded; Gaps, ranked; How this was made.
- `grep -nE "/home/|/Users/" tasks/2026-12-21-audit-trail-inventory/inventory.md` finds nothing.

## Working notes

- Only this folder changes. No build and no tests: the task is reading only, and the brief says not to run them.
- `src/executor/claude-code.ts`, `src/executor/claude-login.ts`, `src/cli/setup.ts`, `src/service/server.ts` and `src/engine/engine.ts` are being changed in another session (the `login` and `logout` commands). They were read here, as they stand on `origin/develop` at `1109872`; their line numbers will move.
- File:line references are to `1109872`.

## Results

- Starting commit: `origin/develop` at `1109872`. Branch `docs/audit-trail-inventory`, in `.worktrees/docs-audit-trail-inventory`.
- Artifact: `inventory.md` in this folder, with the six sections.
- Checks, command → result:
  - `test -f tasks/2026-12-21-audit-trail-inventory/inventory.md` → the file exists.
  - `grep -n "^## " tasks/2026-12-21-audit-trail-inventory/inventory.md` → the six sections, 1 to 6, in order.
  - `grep -nE "/home/|/Users/" tasks/2026-12-21-audit-trail-inventory/inventory.md` → no line (exit 1).
- Not run, as the brief asked: `bun run build`, `bun run typecheck`, `bun test test/unit` and the whole suite. Nothing outside this folder changed, so none of them can be affected.
- Two read-only scouts listed the engine's writes and the service's and CLI's writes. Their references were spot-checked against the code (`engine/engine.ts:1741,1824,3666-3669,5549-5553`, `service/handlers.ts:359-361,1061-1066`, `service/tryout.ts:86-90`, `engine/engine.ts:431-433`); all matched.
- Found while reading, beyond the inventory itself: a submission records its interface as `cli` whatever interface it came through (`service/handlers.ts:360`). It is listed under gap 1 and not changed here.
- Open: the gaps of section 5 wait for the specification of the audit trail. Nothing here changes `docs/`.

# Part 2: the specification of a complete audit trail

Started 2026-12-21 from `origin/develop` at `f6fb96d` (the inventory merged), on branch `docs/audit-trail-spec`, in `.worktrees/docs-audit-trail-spec`. The brief: the rest of open item 24, to its end, stopping where only the user can decide.

## Goal

`spec.md` in this folder, in the shape of `tasks/2026-12-20-subscription-limit-wait/spec.md`: what happens today, slices each of use alone, acceptance a command can prove, what stays as it is, the sentences proposed for `docs/`, and a section of questions for the user with a recommended default each. It covers every gap of the inventory's section 5 in their rank.

## Checklist

- [x] Read the waiting spec as the model of shape, and its section 5 on `vigivela login`.
- [x] Probe what Bun's Unix socket gives of the other end, with a small script (`peer-probe.ts`), as a script and as a compiled executable.
- [x] Probe whether the service can cut its own log when its standard error is that file.
- [x] Check the code facts the slices rest on, at `f6fb96d`.
- [x] Write `spec.md`.
- [x] A fresh reader reads it against the code; fix what it finds.
- [x] Checks below; commit.

## Acceptance

- `tasks/2026-12-21-audit-trail-inventory/spec.md` exists.
- The reader's verdict is PASS, or every finding is fixed or answered here.
- `grep -rnE "/home/|/Users/" tasks/2026-12-21-audit-trail-inventory/spec.md tasks/2026-12-21-audit-trail-inventory/peer-probe.ts` finds nothing.

## Working notes

- Only this folder changes. `docs/` is not touched: section 14 of the spec proposes sentences, which wait for the user's agreement.
- No build and no tests of the project, as the brief says. The probes ran from the scratch directory and from this folder with `bun run` and `bun build --compile` of the probe alone, which writes its executable outside the repository.
- The probe needs no network, key or coding agent, and spends nothing.
- Decision: the journal is one new table for every act outside `order_events`, rather than a column for the caller on each of the fourteen tables that name a person. Reason: one place to read, one insert-only rule, and it also holds refusals, which have no row anywhere else.
- Decision: the caller travels in a header, not the body, because the body of a refused request is never read.
- Assumption: Linux gives the peer with `SO_PEERCRED`, as the probe's Linux branch expects. Confirmed on 2026-12-21: the home server ran `peer-probe.ts` (Ubuntu 22.04, Bun 1.3.11) and reported it (see Results).

## Results (part 2)

- Starting commit: `origin/develop` at `f6fb96d`. Branch `docs/audit-trail-spec`, in `.worktrees/docs-audit-trail-spec`.
- Artifacts: `spec.md` (the specification, second draft) and `peer-probe.ts` (the probe of the socket) in this folder.
- The probes, run on a Mac with Bun 1.4.5:
  - `bun run tasks/2026-12-21-audit-trail-inventory/peer-probe.ts`, and the same compiled with `bun build --compile` to an executable outside the repository → `Bun.serve`: `requestIP` null, no descriptor; `Bun.listen` + `bun:ffi`: uid 501, gid 20, the client's pid, its program (`nc`), its parent (the server). Both ways alike.
  - A child whose standard error is a file opened for appending copies, cuts and writes on → the next line at the start of the file, no hole; `fstatSync(2)` matches the file. (Scratch script, not kept.)
  - Bun's documentation (through Context7): `requestIP` is null for a Unix socket; `bun:ffi` is experimental.
- The reading, by a reader who had not written the spec (`dispatch-verifier`):
  - First reading: FAIL, four medium and five low findings, nothing false about the code. Medium: (1) slice 7 left out an audit's `nothing` that a finding replaces; (2) several promised behaviours had no acceptance (a new program version, the wall's diff, renewals outside an order, the key file of `init`, the policy digest of a person's decision, `setup`'s doctor findings, six of the eight kinds of error); (3) the full text a call sent, with the project's documents, was kept by default without a question, unlike the stream; (4) acceptance 1 demanded an entry for `project.init`'s preview. Low: the transaction of `canaries.run` and `tryout.run`; the caller's header under protocol 2; the tests and the plugin that speak HTTP; the middle tries of a block; the host name.
  - All nine taken: an `audits` bullet in slice 7; acceptance written again (now 25 items); question 5 covers the text sent, whose project documents are kept by path and digest; `project.init` only when it accepts; the two runs write their entry when they start; the caller moves into the line of protocol 2; three tests named, the plugin written against protocol 2; section 12 says the middle tries stay attempts; question 1 names the host name.
  - Second reading: PASS. Its one low finding, that this file did not yet say what became of the findings, is answered here.
- Checks, command → result:
  - `test -f tasks/2026-12-21-audit-trail-inventory/spec.md` → the file exists.
  - `grep -nE "/home/|/Users/" tasks/2026-12-21-audit-trail-inventory/spec.md tasks/2026-12-21-audit-trail-inventory/peer-probe.ts` → no line (exit 1).
  - The reader's verdict → PASS on the second reading.
- Not run, as the brief asked: `bun run build`, `bun run typecheck`, `bun test test/unit` and the whole suite. Nothing outside this folder changed, and `tasks/` is outside the typecheck's `include`.
- Open:
  - The seven questions of the spec's section 13 are the user's. Slice 1 waits for none of them.
  - The sentences of the spec's section 14 wait for the user's agreement; `docs/` is unchanged.
  - The login part of slice 4 waits for `vigivela login` and `logout` on `develop`.
- The Linux half of the probe, run by the home server's session from this branch (Ubuntu 22.04, Bun 1.3.11, `TMPDIR` set to a scratch directory), as a script; output as reported, pids left out:
  - `Bun.serve` → `requestIP` null, no descriptor.
  - `Bun.listen` → descriptor 13; `SO_PEERCRED` through `bun:ffi` → rc 0, uid 1000, gid 1000, the client's pid; `/proc` → program `nc.openbsd`, parent the server.
  - Recorded in the spec's section 1.1, with what it says of Bun's version: 1.3.11 is the lowest that `package.json` allows, and it behaved as 1.4.5 did on the Mac. A compiled executable was tried on the Mac only.

# Part 3: the user's decisions, the sentences for `docs/`, the plan of building

Asked by the home server's session on 2026-12-21: carry item 24 on to the point where the user must speak again. Same branch, `docs/audit-trail-spec`.

## Checklist

- [x] Record the user's decision on the seven questions in `spec.md` (section 13) and here.
- [x] List exactly the sentences of `docs/` the spec changes, quoted as they stand, with what is proposed (spec, section 14).
- [x] Write the plan of building as the dispatch skill's table, one row per slice, with its files, acceptance commands, order, and what it waits for (`dispatch.md`, part 3).
- [x] Checks; commit. Do not push.

## Working notes

- **The user's decision, 2026-12-21**, in their own words as the home server's session relayed them: "確定，七件都照建議" ("agreed: all seven as recommended"). Every default of the spec's former section "Questions for the user" is therefore decided: (1) a person is the OS account and the process the socket proves, with what the client says of itself; (2) a process the service started does not act for a person; (3) `bun:ffi` is used for the peer, in one module, with a fallback; (4) the provider's account is kept only as a keyed fingerprint; (5) of a call, Vigivela's and the agent's own words are kept, the project's files by path and digest, a tool's result by its size; (6) records are kept as long as the state directory, the texts and ways up to 2 GiB, the log cut at 10 MiB with four older files; (7) reading is not recorded.
- Decision 4 asks for the fingerprint wherever two calls are compared, so slice 5 now records it with each call (Claude Code already asks who pays before each call). Acceptance 19 covers it.
- Found while planning: the report already counts each `resumed` event as a decision the service took, and would count an `auto` row of `system_decisions` a second time (`autonomyDecisions`, `src/engine/report.ts:110-120`). Slice 6 now says that the `resume` gate's new rows are left out of that count; acceptance 21 covers it.
- Slice 6 is cut into 6a (records, after slice 1) and 6b (the log's size), because 6b touches none of the files of the branch `bugfix/subscription-limit-wait` and can start now.
- The waits come from the home server's description: the branch changes `src/service/server.ts`, `src/engine/engine.ts`, `src/engine/turns.ts`, `src/service/login.ts`, `src/store/migrations.ts` (23 and 24), `src/core/protocol.ts` and `src/cli/setup.ts`. Codex's tool broker was not read (its specification is only on the home server); slices 2, 3 and 5 are marked to wait until it is read against them, from its description alone.

## Results (part 3)

- `spec.md`: third draft. Section 13 holds the decisions with the user's words; section 14 lists fourteen sentences (D1 to D14) of `docs/vigivela-implementation-spec.md`, each quoted as it stands at `f6fb96d` with its line, or placed after a quoted sentence. The quotes were checked against the file with a script: each is found, on the line given (17, 19, 41, 86, 87, 137, 139). The PRD, the product definition and the implementation plan hold none (searched).
- `dispatch.md`, part 3: the table of building. Now: slice 6b. After the branch: 1, then 7, 8, 6a, 4. After the broker is read: 2, 5, 3. Proposed for `dispatch-expert`: 1, 2, 3, 5, 7. Every file the table names exists on this branch, except those marked new, the journal's files that slice 1 makes, and `src/engine/turns.ts` and `src/service/login.ts`, which the branch brings (checked with a script).
- Checks, command → result:
  - `grep -nE "/home/|/Users/" tasks/2026-12-21-audit-trail-inventory/spec.md tasks/2026-12-21-audit-trail-inventory/peer-probe.ts` → no line (exit 1).
  - The same over `dispatch.md` → two lines, both the acceptance of earlier rows quoting this pattern itself; no path.
- Not run: build, typecheck and tests, since nothing outside this folder changed. `docs/` is unchanged.
- Waits for the user: approval of the table of `dispatch.md` (part 3, with the expert proposals) and of the sentences D1 to D14.

## Results (part 4): building

- 2026-12-21: the user approved the table of `dispatch.md` with no `dispatch-expert`, and the sentences D1 to D14 ("四件事的前兩件照建議"). Branch `feature/audit-trail`, from `dd0a33d` on top of `develop` `58369ba`.
- **Slice 6b, the log's size (acceptance 23; closes open item 9).**
  - Built by a `dispatch-implementer` (brief `brief-6b.md` in the job's tmp): `src/service/log-file.ts`, `test/unit/log-file.test.ts`, the `log` of `runForeground` in `src/cli/main.ts`, the test time `log_cut_bytes` (bytes; honoured only under `VIGIVELA_TEST_EXECUTOR`), and one drill in `test/integration/service.test.ts`. D2 is in `docs/vigivela-implementation-spec.md` line 17, word for word.
  - **How it works.** fd 2 is taken for `service.log` when its device and inode match the file's, checked once at start. Before each line, a size at or above the bound shifts `.1`–`.3` up and drops `.4`, copies to `.1` and truncates fd 2. A failed cut writes one line, keeps the line under way, and tries again only after another bound of growth.
  - **The red run** showed only the missing test time, not the missing cut. The verifier's mutations stand in for it:
    - a `cutLog` that does nothing turned three unit tests and the drill red;
    - no limit of four copies turned three unit tests red.
  - **One gap.** With `isLogFile` always true, the test of another stderr stayed green, because its file was empty. The test now gives that file more than the bound, and the same mutation turns it red ("(fail) a standard error that is not the log cuts nothing").
  - **Verifier PASS.**
    - stdout and stderr share one open file with O_APPEND (`src/client/client.ts:133-137`), so the cut leaves no hole.
    - No child inherits fd 2.
    - No path of `log-file.ts` can throw.
  - **Checks:** typecheck passed; the unit suite gave 614 pass, 5 skip, 0 fail; `test/integration/service.test.ts` gave 6 pass, 0 fail.
  - **Minor, left as it is.**
    - The drill makes at most four cuts; the unit test covers dropping the oldest.
    - The cut runs at `size >= bound`.
    - The `ready` line on stdout carries no time.
- **Slice 1, every act of a person is an entry, with the caller (acceptance 1 to 5).**
  - Built by an agent of the main session's tier, as the approved table says (brief `brief-1.md` in the job's tmp).
  - **The journal.** Migration 25 adds `journal`, with UPDATE and DELETE refused by triggers, and `order_events.act_id`. The new module is `src/store/journal.ts`; `journal.show` is among the reads.
  - **The caller.** It travels in the header `x-vigivela-caller`, at most 4 KiB, validated in `parseCallerHeader` and reported as a yes/no for SSH, never an address.
  - **The command.** `vigivela journal` takes `--project`, `--order`, `--since` and `--json`.
  - **Where entries are written.**
    - Acts that change records write in their own transaction; decisions write at the start of theirs.
    - `shutdown` and `wall.look` write before they take effect.
    - `canaries.run` and `tryout.run` write inside the transaction that inserts the run.
    - Refusals are written after the rollback, at most 60 a minute one by one, then counted.
    - Login and logout write where the request is dispatched; the polls write only when the state changes.
  - **Docs.** D3, D4, D5, D6, D7, D10 and D12 are in `docs/vigivela-implementation-spec.md`, word for word. **D5 and D10 already describe slice 2's proof of the process** (the process as the socket reports it, `proven`), as section 14 placed them. So this slice must not reach `develop` without slice 2.
  - **The builder's red run.**
    - Unit tests: run against a copy with the journal stubbed out, so all 6 failed on missing behaviour.
    - Drills: run before any wiring, 5 of 8 failed (for example "one done entry of project.init: actual 0 expected 1"; control-token "actual: 0, expected: 49").
  - **Verifier PASS.** Its mutations, each in a copy:
    - no entry for `checks.accept`: drill-journal turned red;
    - the token in `payload`: three tests turned red;
    - the token in `message`: nothing turned red, because the masking removes it;
    - no 60-a-minute bound: red;
    - no UPDATE trigger: red;
    - `journal.show` out of the reads: red.
  - **Fixed after the verifier.**
    - The memory of the last poll state was a map of the whole process, which kept abandoned reservations. Each journal keeper now keeps only the latest reservation of each kind of poll (`polled`, `src/service/server.ts`). The payload no longer carries `schemaVersion: undefined`.
    - Under load (the unit suite running beside it), drill-journal failed once with `SQLITE_BUSY` in `queryDb`: right after `service stop` answers, the closing service still holds a lock. `queryDb` now sets `busy_timeout` to 5 s, so it waits for the lock instead of failing. That is a wait on a condition, not a sleep. Afterwards, under the same load, the three drills gave 14 pass, 0 fail. Alone, without the change, drill-journal passed 3 times out of 3.
  - **Checks.**
    - `bun run typecheck` passed.
    - `bun test test/unit`: 620 pass, 5 skip, 0 fail.
    - drill-journal, drill-never-recorded and drill-control-token: 8 pass.
    - The drills of the touched acts: 131 pass, and 119 pass with 1 skip (builder). The verifier's four files: 60 pass.
  - **Departures, recorded.**
    - `test/unit/database.test.ts` lists every table, so it gained `journal`.
    - There is no `DeliveryReport` contract file; the keys are asserted in drill-journal.
    - `journal.show` has no paging.
    - Events from login retries carry no act yet (slice 4).
  - **Minor, left.** No test catches a token in `message` once the masking is bypassed.
- **Slice 7, nothing changes in place without a trace (acceptance 24).**
  - Built by an agent of the main session's tier (brief `brief-7.md`).
  - Two changes outside row 7, both allowed with conditions:
    - `src/service/handlers.ts`: the act is recorded first, then the set, in one transaction; `removeCanaryCase` gets the act;
    - `test/integration/drill-limit-wait.test.ts`: it fakes older events through `rewriteEvents` (`test/helpers/fake-records.ts`), which drops and re-creates the triggers inside one `BEGIN IMMEDIATE … COMMIT` and checks them.
  - Besides those, one assertion block in `test/unit/ladder.test.ts:195`.
  - **Migration 26.**
    - `order_events`: no delete, and no update but filling `interface` or `act_id` from NULL. `markEventsInterface` gained `AND interface IS NULL`.
    - `project_source_sets`: insert-only. `getSources` reads the latest set, and old `project_sources` rows stay in force until a project's first set.
    - `canary_cases` gets `removed_at`, `removed_by`, `removed_act_id` and `removed_reason`: no delete, and a row is marked once. Views, runs and the start-up cleanup leave marked cases out.
    - `draft_history`: insert-only, written after a revision accepts a draft.
  - **Outside the migration.**
    - A person's judgment keeps the pending results it replaced (`replaced`).
    - A later block of the same kind keeps `replacedFacts`, which the public record, the brief and role requests do not show.
  - **Old rows are not rewritten.** New columns are NULL; drafts and cases from before have no history.
  - **D9** is in `docs/vigivela-implementation-spec.md`, word for word.
  - **The builder's red run.** It used stubs with no behaviour, so the tests failed on behaviour (for example "Missing expected exception: UPDATE order_events SET reason …", `0 !== 2` sets, draft_history `[]`). One check passed before the change: a look stays beside the observation that replaced it, which slice 1 already gives.
  - **Fixed by me.** `drill-control-token` counted `project_sources`, which nothing writes now. It counts `project_source_sets` (4 pass).
  - **Verifier PASS.**
    - Upgrade check (scratch test, not in the repo): databases at versions 24 and 25 with old sources and a canary case reach 26. The sources and the case read as before, the old rows are unchanged, a new set takes over, and a delete of a case throws. 44 assertions passed.
    - Mutations, each red:
      - an update trigger that allows any update;
      - `getSources` reading the oldest set, and `replaceSources` deleting earlier sets;
      - a removal that deletes the row;
      - no draft history;
      - `replacedFacts` in the steps (indirectly: no test names the brief).
    - The only UPDATE or DELETE of the guarded tables in `src/` are `markEventsInterface` and `markCaseRemoved`, both guarded.
  - **Checks.** `bun run typecheck` passed; unit 623 pass, 5 skip, 0 fail; eight drill files 82 pass, 0 fail (264 s, run after the unit suite, not beside it).
  - **Minor, left.** The check before `rewriteEvents`' transaction runs outside it, which does not matter in tests.
  - **Open.** A block step keeps only the replaced facts, not the replaced attempt or revision, as the spec says.
- **Slice 8, what the person was shown (acceptance 25).**
  - Built by an agent of the main session's tier (brief `brief-8.md`).
  - **What it does.** `briefRows` and the row of `status` (`statusRow`) moved to `src/core/words.ts`, which the service and the CLI share, so nothing under `src/service` imports `src/cli`; the move was allowed for this. A decision's entry keeps `brief: { text, digest }`: the pending decision's brief as `status` prints it at the state version decided on, and `sha256` of that text. A decision with no brief, and a refused stale one, keep none. `machine.change` keeps the findings of `doctor` (outside a project) from before the change.
  - **Changed by me.** The findings are a record, never a condition: when `doctor` throws, the entry keeps `{ unavailable: <code> }` and the change goes on (`findingsForRecord`, `src/service/handlers.ts`). That path has no test (follow-up below). `doctor`'s look at Claude Code is `claude auth status --json`, with no model call, so the change spends no usage. I also added the unit test of `statusRow`'s width at the verifier's note: it is red at a width of 14 and green at 15.
  - **The builder's red run.**
    - drill-journal: `actual undefined`, where the brief with its digest was expected.
    - setup: `actual undefined`, where the 7 findings were expected.
  - **Verifier PASS.**
    - Byte check: `status` with a brief is the same 468 bytes at HEAD and after the move (`cmp`).
    - Mutations, each red in drill-journal: no brief, a wrong digest, and a width of 14 (the last only by chance, hence the new unit test).
  - **Checks.**
    - typecheck passed.
    - Unit: 623 pass, 5 skip, 0 fail (verifier), plus `words.test.ts` 3 pass.
    - Five drill files: 62 pass, 1 skip, Mac-only (verifier).
    - The decision drills: 154 pass (builder).
  - **Follow-up.** No test makes `doctor` throw during `machine.change`. It needs a small injection point. Recorded here, not built.
- **Slice 6a: what the service did by itself, and its errors (acceptance 21, 22).**
  - Built by an agent of the main session's tier (brief `brief-6a.md`).
  - **What it does.**
    - `JournalKeeper.failed` writes each listed error as an entry with actor `service` and outcome `failed`. The entry names the order, block or call, and keeps the code, the message and six stack frames (each cut at 300 characters), all masked.
    - Repeats are keyed by kind, place and first line. The first occurrence is written; later ones in the hour are counted. The count is written at the next occurrence after the hour, by an unref'd timer, or at the keeper's stop, which comes before the database closes.
    - A write uses a savepoint inside an open transaction. A failed write leaves only the log line.
    - The `resume` gate in `auto` gets a `system_decisions` row at the first try of a row and at the bound. `autonomyDecisions` leaves those rows out of both lists, so each retry counts once, from its event.
  - **Departures (verifier: acceptable).**
    - The escalate row at the bound in `auto` is written as in `shadow`.
    - A repeated usage call ID is an entry only when its counts differ: the same counts come with every normal answer (callback, then answer).
    - Each kind is forced at one place. Not forced: `rulesChanged`, the leftover try-out, the look of notices, and a process not stopped in `settleChild`, renewal and the two commands.
    - A notice cut short by the service's stop is not an error.
  - **Test seams.**
    - `processes` in `EngineOptions`, which the server never passes.
    - The fault `request_error`, which `loadFaults` gives only under `VIGIVELA_TEST_EXECUTOR`.
    - The wall code moved into `lookForWallAgain` and `closeWall`, with the same log lines.
  - **The builder's red run.**
    - `keeper.failed is not a function` (5 tests).
    - The notice's entry timed out.
    - The service-error unit tests timed out waiting for their entries (5), and the leftovers check got `[]`.
    - The step error's fields came back `undefined`.
    - `Unknown test fault "request_error"`.
    - The limit-wait rows came back `[]`.
  - **Verifier PASS.**
    - Mutations caught:
      - no repeat window: 3 unit tests red;
      - a write that throws: 1 unit test red;
      - auto resume rows counted: red only in drill-limit-wait.
    - Mutation missed: no masking of the stack frames turned nothing red.
  - **Added by me at the verifier's notes.**
    - A frame naming a key, in `test/unit/journal.test.ts`. Red without `masked` on frames, green with it.
    - Auto and shadow `resume` rows in `test/unit/autonomy-decisions.test.ts`. Red without the filter, green with it.
  - **Checks.**
    - typecheck passed.
    - Unit: 636 pass, 5 skip, 0 fail (after my two tests).
    - Drills: 49 pass in the verifier's six files. The builder's drills of the paths it touched: 155 pass.
- **Slice 4 without its login part: the machine's own story (acceptance 13, 14, 15, 17, 18).**
  - Built by an agent of the main session's tier (brief `brief-4.md`).
  - The login part (acceptance 16) waits: `feature/codex-executor-login` rewrites `src/service/login.ts`, so building the login entries now would conflict with it.
  - **What it does.**
    - `service.start` keeps the version, pid and host; the database's `user_version` before and after; each program with its version; the wall with where its mode came from; and the `VIGIVELA_` variables.
      - A path or a mode keeps its value, masked and capped at 4096 characters.
      - An address keeps its value with the user part as `<user>@`.
      - A variable that a credential reference names, or any other, is kept as `set: true`.
    - `service.stop` names the signal, the person or the program, or `start_failed`.
    - A start that finds no stop for the last start records `ended_without_stop` with `lastEntryAt`.
    - The wall is an entry only when a start or `wall.look` finds it changed.
    - The renewals of a try-out or a canary run are entries.
    - `machine.key` carries a `machine:<NAME>` reference and whether a key was replaced, never a value.
    - `init`'s act says whether it made the key file and its `.gitignore` line.
  - **Program versions.** A start asks Claude Code `--version` when Vigivela's own login of it is in use (the default). The verifier confirmed that this covers a normal start.
  - **The builder's red run.**
    - Unit: 3 fail (`user_version` `[0,0]`, `startVariables` `{}`, `noted` `[]`).
    - Drills: 9 fail, among them `Unknown method "machine.key"`, `keyFile undefined` and `starts.length 0≠2`.
    - It fixed a race of its own in drill-stop by waiting for the log line.
  - **Verifier: FAIL on one should-fix.**
    - All acceptance commands passed: unit 639 pass, the nine drill files 83 pass.
    - The four start-sensitive files took the same time as at HEAD: service 6 s, control-token 7 s, setup 48 s, init 19 s against 18 s.
    - Mutations a to d were each red.
    - The defect: `execFile`'s `timeout` sends SIGTERM and then waits for the program to close. A stand-in that ignored SIGTERM held the start 8 s against the 3 s limit, and one that never ends would hold it for ever.
  - **Fixed by me.**
    - `lookAtPrograms` (`src/service/server.ts`) now ends the look at the limit by its own timer, kills with SIGKILL, and lets go of the program's output.
    - The limit is a parameter, so the test does not wait 3 s.
    - New `test/unit/start-look.test.ts`: a stand-in that ignores SIGTERM and leaves a child holding its output ends at 0.3 s. It is red when the timer does not end the look.
    - After the fix: typecheck passed; unit 641 pass, 5 skip, 0 fail; drill-tryout, drill-recovery and drill-claude-login-renewal 44 pass.
    - The verifier has not re-read this fix.
  - **Follow-ups, not built.**
    - After a rolled-back `init`, the key file and the `.gitignore` line stay on disk, and a retry says they were already there (`src/service/handlers.ts`, `prepareKeyFile`).
    - No test drives `setup`'s `machine.key` call (`src/cli/setup.ts`). `test/integration/setup.test.ts` could.
    - The same SIGTERM wait is in `runBriefly` (`src/executor/claude-code.ts`, the look before a run). It was there before this branch, and `src/executor/` was outside this slice.
- **The broker read against slices 2, 3 and 5 (2026-12-22).**
  - **Read.**
    - `tasks/2026-12-21-codex-login/implementation-spec.md` on `docs/codex-login-research` (`dd74a5b`; proposed, not approved).
    - The two commits of `feature/codex-executor-login` (`7d2694f` "add shared agent tool lifecycle", `7f65d35` "add codex transport and login lifecycle").
  - **Slice 2 (the socket says which process asked): no conflict.**
    - Under the broker no agent or action process gets the control socket: its spec, sections 1.4 and 6, and `src/executor/agent-tools.ts` line 3 on that branch.
    - Tool callbacks come over the agent's own stdio, so they are not a person's acts.
    - The refusal of `fromService` stays a second line, for the wall off.
    - Only text conflicts are expected, in `src/service/server.ts` and `src/core/protocol.ts`.
  - **Slice 5 (the circumstances of each call): one change of shape, within the spec's words.**
    - A brokered call runs behind two walls: the agent turn's (empty view, provider routes) and each action's (offline).
    - The wall a call records is therefore kept with its purpose, so that the broker adds the action's wall without changing the record.
    - Codex's account gets the same keyed fingerprint, from `account/read`. Its spec stores "no token or raw account identity", which a keyed fingerprint keeps.
  - **Slice 3 (what the executor was told and did): built after the Codex branch is on `develop`.**
    - For a brokered call, the tool calls are the service's own callbacks, through `AgentBroker` on that branch, not lines of the agent's stream.
    - The broker spec also keeps "enough non-secret action intent and result to detect whether an interrupted effect was performed". That record and slice 3's must be one record, as with the login exchange: whichever lands first holds the facts, and the other adds to it.
    - Both branches change `src/executor/adapter.ts`, `src/executor/process.ts` and `src/engine/engine.ts`.
  - **Migration numbers clash.**
    - The Codex branch's migration is 26, with the note "Migration 25 belongs to the audit-trail branch and must precede this migration when integrated".
    - This branch now has 25 (slice 1) and 26 (slice 7).
    - Neither is on `develop`, so the branch that lands second takes the next free number. Codex is to be told.
  - **Order from here.** Slice 2 now; slice 5 after it; slice 3 after the Codex branch is on `develop`. The login part of slice 4 waits for the same branch.
- **Slice 2: the socket says which process asked (acceptance 6 to 9). Linux done; the Mac run is next.**
  - Built by an agent of the main session's tier (brief `brief-2.md`).
  - **What it does.**
    - The service listens with `Bun.listen`: one line of JSON per connection, one line back, `PROTOCOL_VERSION` 2.
    - An HTTP request gets the health with protocol 2. A new client calls an HTTP service older and stops it with its Bearer token.
    - `src/service/peer.ts` asks the kernel for the other end: `SO_PEERCRED` and `/proc` on Linux (x64 and arm64); `getpeereid`, `LOCAL_PEERPID`, `proc_pidinfo` and `proc_pidpath` on a Mac. The caller gains `proven` (uid, gid, pid, program, terminal, start time, up to 16 parents, `fromService`, `differs`).
    - A person's request with `fromService` true is refused with `not_authorized` and recorded.
    - Reads and `health` are not refused (spec sections 4 and 12).
    - Any failure of the native calls gives `unproven` with its reason; the test fault `peer_unreadable` forces it.
    - D1 is in `docs/vigivela-implementation-spec.md`, word for word.
  - **Bugs found and fixed on the way.**
    - Bun's `socket.write(buf, offset)` threw on a second partial write, so an answer past about 780 KB was cut off: it now writes `subarray`.
    - A stop closed the connection before the shutdown answer was written.
  - **Departures (verifier: acceptable).**
    - `JournalCaller.reported` may be null, so that a refused token's entry names its process. It is not additive, but the journal has not reached `develop`, and slices 1 and 2 land together. Readers handle null.
    - `parseCallerHeader` keeps its name.
    - The actor is still the reported caller (spec section 12); `differs` lists what the proven caller contradicts.
  - **The builder's red run.**
    - peer unit: 7 fail against a stub.
    - Drills: the caller came back with `["reported"]` only; `Unknown test fault "peer_unreadable"`; a decision from a service-started process exited 0; the health said protocol 1; the older-service message lacked "older".
  - **Verifier: PASS on Linux.**
    - Checks: unit 648 pass, 5 skip; four drills 43 pass; service, orders, setup and contract 43 pass, 1 skip.
    - The Mac's struct offsets match by reading: `proc_bsdinfo` is 136 bytes, with ppid at 16, comm at 48, name at 64, `e_tdev` at 108, and start at 120 and 128.
    - Timings against HEAD: drill-journal 11.8 s to 13.2 s; drill-control-token 7.7 s to 13.1 s, from 3 new tests; orders 6.4 s to 6.6 s.
    - Mutations, each red: `fromService` always false; a constant pid; no bound of 16; the old partial write.
    - Should fix: after the line, no timer watched a client that stopped reading its answer, so a stop could hang.
  - **Fix of that defect, by the same builder.**
    - The service's own timer, 10 s by default and settable as `idle_close_ms`, replaces `socket.timeout`. Bun's fires on a 4 s tick: I measured `timeout(1)` and `timeout(2)` at about 4000 ms, and `timeout(0.3)` never within 2.5 s.
    - The timer is armed at open, at each chunk and at each flush, and cleared once the line is whole and at close.
    - A new test in drill-control-token covers a client with no newline, one that sends two lines, and one that never reads a large answer.
    - The builder's red: "not within 5000 ms"; "the service ends after vigivela service stop: not within 10000 ms". The two-lines case passed before the fix too.
    - My mutation, no arm at flush: that test red ("not within 10000 ms"); restored: 1 pass.
    - After the fix: typecheck passed; unit 648 pass; five drills 50 pass.
  - **Not supported.** A client that half-closes gets no answer on Bun 1.3.11, with or without `allowHalfOpen`. Our client never half-closes, and a comment in `server.ts` says so.
  - **Leftover processes.** Two orphaned test services from this session's runs were still running: one from a drill at about 21:50 on 2026-12-21, and one from the verifier's copy. Both were stopped by pid. Which test leaves a service behind is a follow-up.
  - **Pending.** The Mac run of `test/unit/peer.test.ts` and the four drills. The `dlopen` and the four calls have never run.
- **Slice 2 on the Mac (2026-12-22, about 02:40).**
  - The branch went to the Mac as a git bundle, not through GitHub.
  - It ran in a new pane of the vigivela workspace (Bun 1.4.5, Apple Silicon), worktree `.worktrees/feature-audit-trail`, log `/tmp/vigivela-audit-mac.log` on the Mac.
  - **First run.**
    - Typecheck passed. `test/unit/peer.test.ts`: 7 pass. The `dlopen` path and the four calls now ran on a real Mac.
    - Four drills: 43 pass, 1 fail.
    - drill-journal's check of the proven pid, program and parents passed on the Mac, and so did drill-control-token's refusal of `fromService`.
    - The fail was the new idle test, at its last step: "the unread connection is closed: not within 5000 ms". The service had already stopped, so the stop was not held. On a Mac a paused Bun client reads nothing, and so sees no end.
  - **Fix.** The test's client reads again before it waits for the close (`a2f2fef`).
    - On Linux that test passes alone.
    - On the Mac, drill-control-token passes in full: 8 pass, 0 fail (`/tmp/vigivela-audit-mac2.log`).
- **Slice 2 missed a drill (found 2026-12-22 while building slice 5).**
  - drill-walls' test of the wall turned off still expected the unwalled worker to approve another order with exit 0. Slice 2 refuses that act (`src/service/server.ts`, `requirePerson`).
  - None of the drills run for slice 2 was drill-walls. So "slice 2 passes" was true of the drills run, not of the whole suite.
  - The test now expects the refusal (`a166dce`). Alone, drill-walls gives 14 pass, 0 fail. Its other checks of the wall turned off (the host, the network, the token) are unchanged.
  - **Tripwire.** The whole suite runs on Linux and the Mac before any push. That is the check that would have caught this.
- **A key file in the owner's own state directory (2026-12-22, 02:5x).**
  - The slice 5 builder's first unit run made `account-key` in `~/.local/state/vigivela` of this server, the directory of the owner's own running Vigivela. The cause was a probe test that named no state directory.
  - The builder removed the file at 02:56. I looked afterwards: there is no `account-key`, and every other file there is dated 2026-12-19.
  - **Tripwire.** `test/helpers/isolate-home.ts`, preloaded by `bunfig.toml` (`1672fb0`), gives each test run a temporary home with its own XDG directories, and unsets `VIGIVELA_STATE_DIR` and `VIGIVELA_RUNTIME_DIR`. A test in `test/unit/paths.test.ts` fails without the preload (3 pass, 1 fail). With it, the unit suite gives 650 pass, 5 skip, 0 fail, and the owner's directory is untouched.
- **Slice 5: the circumstances of each call (2026-12-22).**
  - Built by a worker (`brief-5.md`) and checked by a verifier in a fresh context.
  - **Migration 27, additive.**
    - `walls` (a JSON list of `{purpose, mode, from}`) and `vigivela_version` on `attempts`, `role_calls`, `check_runs`, `tryouts` and `canary_runs`.
    - `account_fingerprint` on the four tables of calls.
    - `model` on `attempts`.
    - Old rows stay NULL.
  - **The account's fingerprint.**
    - The HMAC-SHA256 of the `email` field of `claude auth status --json`. The key is 32 bytes in `<stateDir>/account-key`, mode 0600, written whole and then linked into place.
    - The fingerprint is null without the field or the key.
    - The address is never kept, logged or put in an error.
  - **The policy digest.** A person's approval's journal entry holds the digest of the policy in force. The grant's `policy_digest` stays null.
  - **The builder's red.** Unit: the fingerprint test. Drills: drill-claude-code (walls, version, model, key), drill-policy (the digest), drill-walls (the intake and the work call), drill-never-recorded.
  - **The verifier: PASS.**
    - Typecheck passed. Unit: 650 pass, 5 skip. Seven drills (walls, policy, claude-code, never-recorded, journal, tryout, canaries): 94 pass, 0 fail. Contract: 11 pass.
    - An upgrade from version 26 with a row in each table reaches 27. Old columns read the same, and the new ones read NULL.
    - Mutations:
      - a plain sha256 with no key: red in unit claude-code;
      - the address kept: red in drill-claude-code, by its planted-word scan;
      - no wall on an execute attempt: red in drill-claude-code and drill-walls;
      - no digest on the approval: red in drill-policy.
  - **Decided by me against the verifier's should-fix.** The key is made at the first look that finds an account, a look for `config`, `status` or `doctor` included. The verifier would make it only at a recorded call. I kept it as built:
    - The service makes the key in its own state directory, never the CLI.
    - Since slice 1, every request, a look included, writes a journal row to the database in that same directory.
    - Would show this wrong: a reader of the state directory who must find no file after only looks.
  - **Minor, left as they are.**
    - `walls()` in `src/engine/engine.ts` takes `from` from `VIGIVELA_WALL` at record time. That agrees with how the wall was built, because the wall is fixed while the service runs.
    - drill-never-recorded checks the planted account word only against `config`'s output. drill-claude-code checks the call records.
    - `accountFingerprint` is read by duck typing (`accountOf` in `src/engine/engine.ts`), outside the `ExecutorAdapter` type, which is off limits for this slice.
  - **D13** went into `docs/vigivela-implementation-spec.md` word for word, as approved.
  - **Left over.** A grant's `policy_digest` stays as it was. `test/unit/database.test.ts` lists the new columns of `check_runs` (outside the brief's file list; needed by its exact list).
- **Whole suite at `bc83511` (2026-12-22).**
  - Linux: 1429 pass, 25 skip, 0 fail, 1454 tests, 2531 s. The owner's state directory was unchanged afterwards.
  - Mac (Bun 1.4.5, `/tmp/vigivela-audit-mac3.log` on the Mac): 1403 pass, 50 skip, 1 fail, 1330 s. The fail was drill-walls, the sandbox runtime test: the worker's CLI behind the wall no longer reported EPERM. It reported an ENOENT while opening `service.log`.
- **The cause: slice 2 changed the client from fetch to Bun.connect.**
  - Bun reports a connect that the kernel refused as ENOENT, the code of a missing socket. Measured on Linux, Bun 1.3.11:
    - Bun.connect and node:net both give ENOENT for a directory without permission, and for a socket left by a service that ended (Python saw errno 111 there);
    - fetch gives FailedToOpenSocket.
  - So the client took a socket it may not reach for no service, and started one of its own. On the Mac behind the wall, that start stopped at the state directory.
  - **Fix (`31354e7`, then the link case).** Before such a code means "no service", the client looks at the path:
    - a path it may not look at, or a socket it may not write to, is named as a service it may not reach;
    - a missing path, or a link to nothing, is no service;
    - a socket it may write to is taken for one left behind, as before.
  - **Not caught by the fix.** The Mac wall's refusal still looks like a left-behind socket, so the walled CLI tries to start a service, and the wall stops it at `service.log`. drill-walls now expects that on the Mac, the same as the walled CLI on Linux, which also tries to start one. On the Mac, `client-reach` and drill-walls gave 13 pass, 5 skip, 0 fail (`/tmp/vigivela-audit-mac5.log`).
  - **The verifier: PASS.**
    - Unit: 654 pass. Four drills: 43 pass.
    - Mutation a (always no service): red in the two permission tests. Mutation b (no access check): red in the left-behind test.
    - Its should-fix, a dangling link taken for a refusal, was fixed red first: 4 pass and 1 fail, then 5 pass.
  - **Left, minor.**
    - The fetch path in `olderRequest` has no test of a refusal. It is reached only after the same socket answered in HTTP, so a refusal there needs the permission to change between two connects.
    - No test calls `connect()` itself after a dead socket. `probe()` returning undefined is what leads to the start, and that is tested.
- **Whole suite at `52fa9d0` (2026-12-22).**
  - Linux: 1434 pass, 25 skip, 0 fail, 1459 tests, 2543 s. The owner's state directory was unchanged afterwards.
  - Mac (Bun 1.4.5, `/tmp/vigivela-audit-mac6.log` on the Mac): 1409 pass, 50 skip, 0 fail, 1459 tests, 1318 s.
  - **Built on this branch so far, not yet on `develop`.** Slices 6b, 1, 7, 8, 6a, 4 (without login), 2 and 5, with D1, D2, D3, D4, D5, D6, D7, D9, D10, D12 and D13 in `docs/`.
  - **Waiting for the Codex branch on `develop`.** Slice 3 with D8, D11 and D14, and slice 4's login part (acceptance 16).
  - **Migrations.** This branch holds 25, 26 and 27. The Codex branch (`feature/codex-executor-login`) has its own 26. Whichever lands second renumbers.
- **drill-walls on a Mac with Bun 1.3.11 (2026-12-22).**
  - Codex's Mac run, in a disposable environment with portable Bun 1.3.11, failed drill-walls' sandbox runtime test on develop `b7ccd9c`. The Mac assertion pinned the error of Bun 1.4.5 only.
  - **Fix: `24fc97c`.** The Mac assertion accepts either `internal` or `service_unavailable`, naming the service's log. Every other check of the test is unchanged: the CLI fails, the other order still waits with no authorization, the journal records nothing, and the only service is ours.
  - **Checked on the Mac with Bun 1.3.11.** The binary is the official release `bun-darwin-aarch64.zip`; its sha256 matched the release's `SHASUMS256.txt` (`6f5a3467…`). It sits in `/tmp/bun-1.3.11.QDaZdS` on the Mac.
    - Log: `/tmp/vigivela-walls-bun1311.log` on the Mac.
    - At `24fc97c`: 9 pass, 5 skip, 0 fail. The checks after the error line therefore pass under 1.3.11 as well.
    - At `b7ccd9c`: 1 fail, with "service_unavailable: The service exited with code 1 while starting. See …/service.log". Under 1.3.11, the walled CLI did start a service, which ended at once.
  - On Linux, drill-walls gives 14 pass. On the Mac with Bun 1.4.5, it gives 9 pass, 5 skip.
  - **Not looked into.** Codex's other three Mac failures: delays of the Claude login exchange drills in its disposable environment with Bun 1.3.11, reproduced there on unmodified develop. In the normal Mac environment, with Bun 1.4.5, the whole suite passed them.
- **Slice 3: what the executor was told and what it did (acceptance 10 to 12). Started 2026-12-22.**
  - The owner asked for it on 2026-12-22 ("好，開始做稽核紀錄第三段"), once the Codex branch was on `develop` (`65ebf76`). Branch `feature/audit-trail-executor-calls`, from `65ebf76`. Slice 4's login part is not in it.
  - **The broker, read again on `develop`.** `AgentBroker` (`src/executor/agent-tools.ts`) keeps its calls in memory only (`seen`), for the life of one call. No durable record of an action's intent and result exists, so the record of slice 3 is the only one and nothing has to be joined (the entry above feared two).
  - **Choices of the lead, where the specification does not say:**
    - A call hands what it sent and did to a recorder in its tools, as it goes, not with its result: a call that is stopped, runs out of time or fails keeps what it did up to there. The dispatch row said "returned with a call's result".
    - A call can have several runs (Claude Code's correction run is the second run of its call); each run keeps its text and its way.
    - The text is stored when a run starts, the way when the call settles. A service that dies during a call keeps the text and loses that run's way.
    - Under the 2 GiB bound, try-outs and canary runs count as closed once they ended and are ranked by that time among the closed orders. If only open work is left, nothing is removed.
    - Thinking blocks of the agent are not kept: decision 5 names its messages, its tool calls and the size of what each tool returned.
    - `vigivela report <order> --calls` reads a new read method with a new public record; `order.report` and `DeliveryReport` stay as they are.
  - Brief: `brief-3.md` in the job's tmp. A fresh reader read it against this specification: FAIL on the first draft (the stand-in's one planted word was both kept, as the agent's message, and checked to be in no record; and nine smaller points, among them the 4 MiB cap per run where the specification says per call), PASS on the revision.
  - Open for the owner, asked once with the push: the row of the new public record (the calls of an order) in the documents' table of records, since D8 names only the flag.
  - **Built** by an agent of the main session's tier from `brief-3.md` (2026-12-22). Red first: the store, the adapters' records and `--calls` failed on the code without them (messages in the job's tmp, `red-*.txt`, `red2-*.txt`).
    - Migration 29: `call_texts` (one row per digest of a kept text, gzip), `call_runs` (one row per run: its call, its place, its text's digest, the gzip of its way, its removal), `sent_digest` on `attempts`, `role_calls` and `tryouts`, `sent_digests` on `canary_runs`. Triggers keep a run from being deleted, and let it settle once and be removed once.
    - `CallRecorder` (`record?` on the executor's, the roles' and a try-out's tools): Claude Code from its stream (assistant `text` and `tool_use`; a `tool_result` as its size and `is_error`), the model API from its turns, Codex from its messages and `AgentBroker` (its fourth argument). Thinking blocks and the init line are not kept.
    - The kept text comes from `keptRequest` (`src/executor/brief.ts`), the same rendering with each context document as its path and digest.
    - `vigivela report <order> --calls [--json]`: read method `order.calls`, record `OrderCallsView` (`schemaVersion` 1).
    - Test sizes `call_way_bytes` and `call_store_bytes`; acceptance 12 is shown at unit level.
  - **Builder's checks.** typecheck 0; unit 691 pass, 5 skip, 0 fail; the eight drills 109 pass, 0 fail (390 s; the first run of drill-never-recorded failed on a wrong assumption of the new test, that a drill's service writes `service.log` as a file; its log is read through the drill's helper, and that line was removed); contract 11 pass; an upgrade of a version 28 database with rows in the four tables to 29, old rows unchanged (a scratch test, not in the repo).
  - **Departures, accepted by the lead.**
    - `src/service/server.ts` (the dispatch of `order.calls`) and `test/unit/database.test.ts` (the list of tables) changed, outside the brief's list.
    - The shape of `OrderCallsView` is pinned in drill-claude-code, not in `test/contract`: as `JournalView` is in drill-journal, and it starts no other service.
    - The canary replay is checked in drill-claude-code-roles, since drill-canaries' scripted executor sends no text. drill-codex is not extended; Codex is covered at unit level.
    - The bound adds up the store with SUM queries on each write; a running total may be wanted later.
  - **Fresh verifier: PASS.** All acceptance commands passed again (unit 691/5/0, drills 109 pass, contract 11). Mutations went red: no masking of a step (calls-store), a document's content kept (codex, claude-code and model-api units), a tool result's content kept (claude-code unit). The tree was the same afterwards.
    - Its should-fix, a contract test under `test/contract`: kept in the drill, for the reason above.
    - Its should-fix, the outcomes of the evaluator's commands in the judge's kept text: kept. Their output tail is already recorded with each run (`check_runs.result`, the `CommandRun` of the evaluator's command), so the kept text adds no new kind of content; it is masked as every kept text.
  - **Documents.** D8, D11 and D14 are in `docs/vigivela-implementation-spec.md`; `kb/wiki/decisions/claude-code-executor.md` line 73 changed as D14. The row of `OrderCallsView` in the table of records waits for the owner's word.
  - **Whole suites at `b7fcc47` (2026-12-22).** Linux, Bun 1.3.14: 1452 pass, 25 skip, 0 fail, 1477 tests, 2500 s; conformance same as MemorySaver. Mac, Bun 1.4.5 (Herdr workspace "vigivela tests", `/tmp/vigivela-slice3.log` on the Mac): 1426 pass, 51 skip, 0 fail, 1477 tests, 1262 s; conformance same as MemorySaver.
  - **The owner's word, 2026-12-22 ("好，推送並加上那一列").** The row of `OrderCallsView` is in the documents' table of records, after `JournalEntry`; slice 3 is pushed to `develop`. Slice 4's login part (acceptance 16) is the last of item 24.
- **Slice 4's login part (acceptance 16). Started 2026-12-22** on the owner's word ("好，開始做第四段的登入部分"), from `develop` `13f771a`, branch `feature/audit-trail-login-entries`.
  - **Brief** `brief-4L.md` in the job's tmp. A read-only scout mapped today's login code first. A fresh reader then gave FAIL on the first brief: the same facts were in two homes; the act's entry was written after the rows and events that name it; `login.repaired` could not list orders it had not yet let go on; and `waited` was lost where no row is made. On the second reading it gave PASS, with five details that were added (one report per ending, a getter for the polls, `SERVICE_KINDS`, `writingFor` without an interface, the probe of the login in force).
  - **Where each fact lives** (one home each, spec section 6):
    - An exchange that was made: its `login_exchanges` row (migration 30: `act_id` referencing the journal, `payer_before`, `fingerprint_before`, `fingerprint_after`, `waited` as `{calls, ms}`; the plan after is `payer`). The `login.replace` entry is written before `replace()` runs, holding `{agent, reservation, payer}`. The polls name `exchangeId` only.
    - A sign-in that ends without a row: the act that ends it carries `ending`, `payerBefore`, `fingerprintBefore`, `fingerprintAfter` and `waited`, once. That act is `login.cancel` (`ending` from the CLI: `broken_off`, `sign_in_failed`, `check_failed`, `declined`, `replace_failed`, `no_program`), or the poll's `ended` entry where the service ended it itself (`lapsed`, `wait_bound`, `exchange_failed`).
    - Sign-out: `logout.cancel`, or the `done`/`ended` entry of the polls (`payerBefore`, `fingerprintBefore`, `waited`; `ending` `sign_out_failed` where the service ended it).
    - A refused `login.prepare`: `{agent}`.
    - The orders let go on: their `retry` events carry `act_id`, which is the replace entry, or `login.repaired` (actor `service`, written inside `finishExchange`'s transaction before the retries) after an exchange a start finished.
  - **Builder's checks.** The red run was kept: unit 6 fail; drills 8 of 10 fail on the code before (`tmp/red-drill.txt`). Then: typecheck 0; unit 697 pass, 5 skip, 0 fail; drill-claude-login-exchange 10 pass; the six other drills 60 pass, 1 skip; contract 11 pass. An upgrade of a version 29 database with a finished and an open row to 30 left both rows as they were (a scratch test, not in the repo).
  - **Fresh verifier: PASS.** The same results. Mutations were red: retries without the act; the cancel's facts written again in a later poll; the address stored for the fingerprint (caught by drill-claude-login-exchange, not by drill-never-recorded); `waited` left out of the row. The tree was the same afterwards.
    - Its should-fix, the CLI's `ending` overwritten by the service's where the service had ended the sign-in before the cancel and no poll had reported it: fixed by the lead. `cancelFacts` (`src/service/login.ts`) keeps the CLI's word as `ending` and the service's as `serviceEnding`. It was red first with the old composition (`tmp/red-cancelfacts.txt`), and a second fresh verifier gave PASS (unit 34, the exchange drill 10, the mutation red, the tree the same).
  - **Departures and limits, accepted by the lead.**
    - The login in force is looked at in `check` before the new login's file check, so a failed check keeps what was known. A sign-in given up before `check` has null facts before.
    - A lapse that no poll or cancel answers afterwards (the command gone) writes no ending entry, as with a wait cut by the service's stop.
    - Drill (14), variant 5 (Ctrl-C at the question), accepts `declined` or `broken_off`: the terminal decides which reaches the CLI.
    - `markEventsInterface` was removed. `writingFor` takes `via: null`.
    - A refused `login.replace` leaves two entries: the act's, then the refusal naming it.
    - `src/cli/logout.ts`, `src/engine/transitions.ts` and `src/executor/claude-code.ts` needed no change. No contract test lists the login params.
  - **Whole suites at `c3a0c85` (2026-12-22).**
    - Linux, Bun 1.3.14: 1459 pass, 25 skip, 0 fail, 1484 tests, 2538 s. Conformance same as MemorySaver.
    - Mac, Bun 1.4.5 (Herdr workspace "vigivela tests", `/tmp/vigivela-slice4L.log` on the Mac): 1433 pass, 51 skip, 0 fail, 1484 tests, 1261 s. Conformance same as MemorySaver.
    - A first Mac run started at `b7fcc47` by mistake: the bundle did not apply, because the Mac lacked three commits. It was stopped by its process IDs and not counted. The run above started after the Mac's HEAD was checked to be `c3a0c85`.
  - **The owner's word, 2026-12-22 ("好，測試通過就推送").** Pushed to `develop`. With this, every slice of item 24 is on `develop`.

