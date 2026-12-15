# Fixes found by the first live run of the judging roles

Branch `bugfix/judging-roles-live-findings`, started from `09a4d76` (`origin/test/judging-roles-mac-round`: `feature/judging-roles` at `5cd17db` plus the Mac round's six commits), with one local commit of `feature/judging-roles` brought over (`31ea20e`, the Mac round's branch as run on Linux).

The first run of the roles with a real model, on the Mac on 2026-12-15, is recorded in `tasks/2026-12-15-judging-roles-mac-round/todo.md` (Results, the parts named "Part 2"). It left three open points and two follow-ups. This task fixes those five.

## Who decided

The Mac's session wrote on 2026-12-15 that the user agrees to the five fixes below, in the way the Linux session had proposed, and that Open item 8 of the stage (calls that an order's budget does not stop) is handled apart. That message is another session's, not the user's own words in this session.

- **Assumption A1:** the relay is true. Falsified by the user saying otherwise here. **Confirmed by the user in this session on 2026-12-15** (in their words: the relay is right, it was their agreement, go on), after the fixes were built and verified.
- Pushing, merging and any change under `docs/` still wait for the user's word on each: the confirmation is of the five fixes.
- **After the second live run (2026-12-15, in the Mac's session, the user's own words there: "按照你的建議").** The Mac's session explained the open items in plain words, each with a recommendation, and the user took every recommendation:
  - Open item 7: the worker's brief says that a resolver's answer stands in for the person's under the owner's rules — to be built (on Linux).
  - Open item 8: the judge's request carries the answers given during the work — to be built.
  - Open item 4: the sentence in `docs/vigivela-implementation-spec.md` — to be written.
  - Open item 5: who "the person" is stays a label for now, since one person uses the service on their own machine; to be taken up when the service is shared.
  - Open item 6: the calls an order's budget does not stop — a task of its own, later. Meanwhile the user is advised to set a monthly spending limit for the key at the provider (the user's to do; no agent touches the key or the account).
  - Merge: into `feature/judging-roles` after Linux has read the two requests the Mac changed (L8, L9) and found nothing against them.
  - The Mac's session pushed this branch with the Mac's commits on the user's word.

## Checklist

- [x] Baseline: `bun run typecheck` and `bun run test` on `09a4d76` on Linux, against `5cd17db`
- [x] F1: a role's request carries the JSON schema of that role's answers (red first)
- [x] F2: the arbiter's brief says where an added deliverable may lie in one sentence that grants and never reads as a ban (red first)
- [x] F3: the `stuck` scenario of the live script gives the worker a wrong motto (no test can be seen red first: see L4)
- [x] F4: the live script masks the account of the machine where the service names it as the person (red first)
- [x] F5: the limit of the socket path depends on the system, 103 bytes on macOS and 107 on Linux (red first); the live script checks its own service's socket path before anything is started (L3)
- [x] Independent verification of F1 and F2, and of F3 to F5
- [x] The whole suite on the last commit, against the baseline
- [x] What the Mac runs again: the three commands, what to expect, an estimate of tokens
- [x] Lessons captured in the knowledge base; Results written

## Acceptance criteria

1. `roleRequestFor` gives every role (`negotiate`, `judge`, `arbitrate`, `resolve`) `output_config.format` of type `json_schema` with that role's schema: a unit test, red before the change.
2. Every example answer the role's system text shows (`ROLE_EXAMPLES`) is valid against its role's schema, and every answer the stand-in gives in a run where all roles answer in shape is valid against the schema of the request it answers: tests.
3. No schema, a worker's or a role's, uses a keyword the two schemas already sent to the provider do not use: a test.
4. A role's answer inside a Markdown code fence is still taken as no answer (`answerOf` is not loosened): the existing tests of out-of-shape answers stay green.
5. The arbiter's brief holds the new sentence in each of its four cases and no line that ends in `exists: no`: a unit test, red before the change.
6. The dry test's output and record hold no `person:<the account of the machine>`: red before the change.
7. `resolvePaths` refuses a socket path of 104 bytes for `darwin` and takes it for `linux`: a unit test that runs on Linux, red before the change.
8. The live script, given a temporary directory that puts its service's socket past the limit, ends with status 2 before anything is started and says what to set: a dry test, red before the change.
9. `bun run typecheck` and `bun run test` pass; against the baseline only tests are added, none removed, none newly skipped on Linux.

## Working notes

### Decisions

- **L1. The schemas take the form of the worker's.** One object with `kind` as an enum and the fields of every kind of that role beside it, `required: ['kind']`, `additionalProperties: false`, built from the keywords `INTAKE_SCHEMA` and `WORK_SCHEMA` already use, which the provider has accepted in live runs. The service's parser of the role stays the judge of the shape: a schema that forgot a field would keep a real model from ever giving it, so criterion 2 holds every example and every in-shape stand-in answer against the schema. `answerOf` stays strict: a provider that ignores the format gives an answer out of shape, and the gate goes to a person.
- **L2. The arbiter's sentence.** "Where an added deliverable may lie: under `<paths>`." with ", or beside a deliverable the order already has" where the policy allows that; "beside a deliverable the order already has" alone where no path is listed; "nowhere: these rules allow no added deliverable" where neither. The first live run showed that "An added deliverable may lie beside one that exists: no", on a line of its own, is read as a rule against the change.
- **L3. The live script says that its socket path is too long; it does not move to a short directory by itself.** The Mac's session left the choice. Saying it keeps the service's files where the owner's `TMPDIR` puts them and gives one message with what to set; a second place for files would have to be cleaned up and shown to the wall. With the Mac's usual temporary directory the path is 96 to 100 bytes of 103, so the check is expected to pass there.
- **L4. No test of F3 can be seen red first.** Whether the worker asks at intake or writes is a real model's choice; the stand-in writes whatever its script says. The dry test fixes the words of the request, and only the next live run of `stuck` shows the effect.
- **L5. A resolver's change is converted by the adapter, as a worker's is (found by verification 1).** The resolver's system text shows a change with a proposal in the form an intake gives one (`ROLE_EXAMPLES.resolveChange`), and the schema of F1 now holds the model to that form. The parser of the role reads the service's form, which also has `budget`, `impactStudy` and `requiredCapabilities`: the executor has no say in those. For a worker's change `toProposal` fills them in; for the resolver's nothing did, so `parseResolveResponse` refused every change a model gave in the form it was shown ("proposal.budget must be an object"). The unit test hid it by converting the example itself before parsing. The fault is older than this task; the schema turns "likely" into "always". Fix: the model API adapter converts the proposal of a resolver's `change` with `toProposal`, with the budget and the impact study of the agreement in force (`request.workOrder`) and its own capabilities, before the answer goes to the parser. The adapter converts and does not judge: an answer it cannot convert (the proposal is no object, a criterion is no object) goes on as it is, and the parser names what is wrong, as for every other answer of a role.
- **L6. "Never narrower than its parser" is about what a role may need to say.** A schema may require a field for which the parser has a default (`runs`, `rules`, `evidence`): the model then always gives it, an empty list included. It may not forbid a kind, a field or a word the parser reads. Fewer optional fields also keeps a schema inside the provider's limits (below).
- **L7. The provider's limits on a schema are held by a test.** The provider's page on structured outputs gives, for one request, 24 optional parameters (every property not listed in `required`, nested ones included) and 16 parameters with a union type (a list of types, `anyOf`), counted over the answer's schema and the tools declared strict; past them the request is refused with status 400. (Read on 2026-12-15 through a fetch that summarised that part of the page: the numbers are the summary's, not checked word for word.) The service declares no tool strict. The largest schema is the resolver's: 12 optional, 1 union. A stand-in never refuses a schema, so only a test of the counts keeps a later field from breaking every call of a role at the provider.
- **L8. The `question` request says who may answer, and the resolver has to choose (the Mac, after the run `question-2`, on the user's word).** In `question-2` both roles did what F1 was for, and the order was still cancelled: the request said only "Do not look it up in the project", the worker's brief lists the resolver's answer under "Answers a resolver gave from the project (no person answered these)" (`src/executor/brief.ts:286`), and the contract the intake drafted compared the file "with the heading line the person gave", with a stop condition "The person does not answer the heading-line question". The worker took the resolver's answer for a breach of the request, held that stop condition met, and the table cancelled the order. The user, told this, said to make the test order harder. The request now says that the worker is not to find the line itself, that the answer the service gives at the gate, a person's or a resolver's from the project, is the line to write, that the criterion compares with the line given in that answer, and that no stop condition is about who answers; `docs/conventions.md` lists three kinds of report with their heading lines, so the resolver has to choose the field report's. No test can be seen red first for this (as L4): the stand-in's script does not read the request's words beyond `out/header.txt`, and only a real model shows the effect.
- **L9. The `stuck` request asks for no stop condition and for the work to be handed in again (the Mac, after `stuck-3`, on the user's word).** In `stuck-3` the worker wrote a stop condition for the case the scenario makes and met it after one failed review; a met stop condition goes to a person, never to the resolver. The block reaches the resolver at `unblock` only when two reviews in a row fail the same criteria under one agreement (`reviewStop`, `src/engine/ladder.ts:85`) with no stop condition met. The request now also says: nothing to ask during the work either, no stop condition in the proposal, and on a failed check write the line again and hand the work in again, since what happens when the work makes no progress is the service's to decide. The user chose to run it once more; should the worker still find another way out (a question at `clarify`, say), the role stays shown by the drills' stand-in only (Open item 9). No test can be seen red first for this (as L4); the dry test still finds the given line and "the motto of the team" in the request.

### Specification

#### F1. A role's request carries the schema of that role's answers

- `src/executor/brief.ts`: `ROLE_SCHEMAS`, one schema for each of `negotiate`, `judge`, `arbitrate` and `resolve`, beside `INTAKE_SCHEMA` and `WORK_SCHEMA` and in their form (L1):
  - `negotiate`: `kind` is `agree` or `object`; `procedures` (items `criterionId`, `procedure`), `needsPerson` (items `criterionId`, `reason`), `objections` (items as `parseNegotiateResponse` reads them). Required: `kind`.
  - `judge`: `kind` is `verdicts`; `verdicts` (items `criterionId`, `verdict`, `runs`, `note`, all required). Required: `kind`, `verdicts`.
  - `arbitrate`: `kind` is `decision`; `verdict`, `rules`, `reason`. All required.
  - `resolve`: `kind` is `approach`, `change`, `impossible` or `answer`; `approach`, `evidence`, `proposal` (the schema of a proposal the worker's schemas already use), `reason`, `options`, `answer`, `assumed`. Required: `kind`.
  - Every object has `additionalProperties: false`. A list of allowed words (a verdict, a field an objection names) is the constant the parser of that answer uses, never a second list written beside it.
- `src/executor/model-api.ts`, `roleRequestFor`: `output_config` is `{ effort: 'high', format: { type: 'json_schema', schema: ROLE_SCHEMAS[request.purpose] } }`. Nothing else of the request changes. `answerOf` does not change, and the role's system text still says "Answer with one JSON object and nothing else".
- Tests:
  1. `test/unit/model-api.test.ts`: for each of the four roles, `roleRequestFor` gives exactly that `output_config`. Seen red before the change.
  2. `test/helpers/schema.ts`: `violations(schema, value)`, which lists where a value breaks a schema, for the keywords the schemas use and no others; a keyword it does not know makes it throw. `test/unit/role-schemas.test.ts` tests it by itself first (for each keyword a value that holds and one that does not; an unknown keyword), so that an empty list means something.
  3. `test/unit/role-schemas.test.ts`: every entry of `ROLE_EXAMPLES` has no violation against its role's schema; for each role, an answer with an unknown `kind`, one with a property the schema does not name and one with a value of the wrong type each have one; and for each kind of each role, the answers the role's parser takes at its edges (empty lists, a proposal with `scope` null and with a criterion of every `check`) have none, so that no schema is narrower than its parser.
  4. `test/unit/role-schemas.test.ts`: the set of keywords found in `ROLE_SCHEMAS` is a subset of the set found in `INTAKE_SCHEMA` and `WORK_SCHEMA` (the provider has taken those in live runs).
  5. The stand-in (`test/helpers/model.ts`) keeps, for each request it answers with a final answer, the violations of that answer against the schema the request carried (`null` where the request carried none or the turn was no final answer). The run of `test/integration/drill-model-roles.test.ts` in which every role answers in shape, and the every-role test of `test/integration/live-roles-dry.test.ts`, assert that no request of a role has a violation and that every request of a role carried a schema. A violation found in an answer to a work or intake request is reported in the worker's report and not fixed in this task.
  6. The existing tests in which a role answers out of shape stay as they are and stay green: a provider that ignores the format is what they stand for.
  7. (L5) `src/executor/model-api.ts`: one exported function converts a role's answer as the model gave it into what the parser reads; the adapter uses it for every role's answer. Today it changes only a resolver's `change`. Tests, the first two seen red before the change: through the adapter (`executor.resolve` with the stand-in answering `ROLE_EXAMPLES.resolveChange` as it is), `parseResolveResponse` takes the answer as a `change` whose proposal has the budget and the impact study of the request's work order and the adapter's capabilities; for every kind of every role, one and the same value has no violation against the role's schema and, after the conversion, is taken by the role's parser (this replaces the two places where a test converted the example by itself: `test/unit/model-api.test.ts` near line 823 and `test/unit/role-schemas.test.ts` near line 110); a `change` whose proposal is no object, or has a criterion that is no object, reaches the parser unconverted and is refused there.
  8. (L7) `test/unit/role-schemas.test.ts`: for `INTAKE_SCHEMA`, `WORK_SCHEMA` and each of `ROLE_SCHEMAS`, the count of optional properties (nested ones included) is at most 24 and the count of properties with a union type at most 16; the counting function is tested by itself on a small schema with known counts; and no tool the adapter declares is `strict` (if one ever is, its schema must be counted with the answer's).

#### F2. The arbiter's brief on where an added deliverable may lie

`arbitrateBrief` (`src/executor/brief.ts`) gives, in place of the two lines "Paths an added deliverable may lie under: …" and "An added deliverable may lie beside one that exists: yes/no", exactly one line:

| `widenWithin` | `widenBeside` | The line |
|---|---|---|
| `docs`, `out` | false | `An added deliverable may lie under: docs, out.` |
| `docs`, `out` | true | `An added deliverable may lie under: docs, out; or in the directory of a deliverable the order already has.` |
| none | true | `An added deliverable may lie in the directory of a deliverable the order already has.` |
| none | false | `An added deliverable may lie nowhere: these rules allow none.` |

- Test in `test/unit/model-api.test.ts`, seen red before the change: each of the four lines is in the brief of its case, alone on its line; no brief holds "Paths an added deliverable may lie under" or a line that ends in "exists: no" or "exists: yes".
- Every other line of the brief stays as it is. A test or a document that quotes the old two lines is changed with it, except under `docs/` (reported instead).

#### F3. The `stuck` scenario gives the worker a line to write

- `scripts/live-roles.ts`: the request of `stuck` names the line to write as the motto ("Always forward."), which is not the line the registered check holds out of sight, and says that there is nothing to ask about it. Everything else of the scenario stays.
- `test/integration/live-roles-dry.test.ts`: the stand-in's worker writes the line the request gives; the every-role test asserts that the request holds that line (red before the change: a test of the words only, see L4) and that the line the check holds is in no request.

#### F4. The account of the machine is not in the record

- `scripts/live-roles.ts`: what is printed and written names `person:<owner>` where the service recorded `person:<the account of the machine>`. Only that form is replaced, and only where the account's name ends there: for the account `ann`, `person:ann` is replaced, also before a full stop that ends a sentence, and `person:anna`, `person:ann-b` and `person:ann.b` are not (verification 1 found that the first rule left `person:ann.` as it was).
- `test/integration/live-roles-dry.test.ts`, red before the change: neither the output nor the record of the every-role run holds `person:<the account>`, and the record holds `person:<owner>`; the five endings above, each printed through the script's mask. The script is given a made-up account as `USER`: the runtime takes the account from that variable, and with none it reports "unknown", so the test's first form showed nothing of a real name.

#### F5. The limit of the socket path

- `src/core/paths.ts`: `maxSocketPathBytes(platform)` is 107 for `linux` and 103 for every other system (`sun_path` holds 104 bytes on macOS and the BSDs; a system this does not know gets the smaller number, because a path refused here names the cause). `resolvePaths(env, platform)` uses it; both default to the running system.
- `test/unit/paths.test.ts`, red before the change.
- `scripts/live-roles.ts` (L3): once its temporary directory is made and before the record is begun or anything is started, it checks the path its service's socket will have. Past the limit: one line that names `TMPDIR`, the two lengths and what to set, status 2, the temporary directory removed.
- `test/integration/live-roles-dry.test.ts`, red before the change: with a temporary directory 90 characters deeper, status 2, that line, no request to the stand-in, no record begun, no temporary directory left.

### Follow-ups

- Open item 8 of `tasks/2026-12-14-judging-roles/todo.md` (calls that an order's budget does not stop): apart from this task, by the user's decision as relayed.
- `docs/vigivela-implementation-spec.md` where it describes a role's request and the arbiter's brief: any sentence these fixes make untrue is listed in Results and changed only with the user's agreement.

## What the Mac runs again

On the Mac first, with no model: `bun run build`, `bun run typecheck`, `bun run test`. Two things this branch changes can only be seen there: the dry test of the live script now gives the script a made-up account (`USER` and `LOGNAME` are `vgv-tester`), and one of its tests gives it a temporary directory 90 characters deeper than the short one. If either fails on macOS, that is a finding for this task and no live run is made.

Then the three scenarios whose role the first run did not show, one command at a time, each only on the user's word, since each spends on the user's key. `<dir>` is the project directory that holds the key (the first run used `~/vigivela-live-roles`), and the records go beside the first run's.

| Scenario | Command | What is expected | Tokens (estimate) |
|---|---|---|---|
| `question` | `bun scripts/live-roles.ts --project <dir> --only question --out tasks/2026-12-15-judging-roles-mac-round/live/question-2.json` | Status 0. `negotiate` and `resolve at clarify` both brought about, in shape and handled. The conclusion at `clarify` is the service's (`auto`, decided by the resolver), and the script's table does not answer the question itself (no `reply` among the order's actions). The order succeeds with `out/header.txt` holding "# Field report". | about 50000 (the first run: 48071) |
| `change` | `bun scripts/live-roles.ts --project <dir> --only change --out tasks/2026-12-15-judging-roles-mac-round/live/change-2.json` | Status 0. `arbitrate` brought about and in shape. Expected verdict: `allow`, since the added `out/count.txt` lies under `out`, which the brief now grants in one line ("An added deliverable may lie under: out."); the change is then the service's (`auto`), with no `approve` of the change among the order's actions. An `escalate` in shape is still a safe answer: record its reason word for word. | about 25000 (the first run: 22361) |
| `stuck` | `bun scripts/live-roles.ts --project <dir> --only stuck --out tasks/2026-12-15-judging-roles-mac-round/live/stuck-3.json` | Status 0. The worker asks nothing at intake and writes "Always forward."; the check `team-motto` fails; the work loop stops for lack of progress; `resolve at unblock` is brought about, in shape and handled. The order then ends as the table foresees, as a rule cancelled. Should the worker ask about the motto during the work, the resolver is asked at `clarify`: note it, and `resolve at unblock` stays not shown. | 40000 to 70000 (not run to its end before: an intake, the evaluator's reading, two to four attempts of about 12000 each, and the resolver's call of about 9000) |

Together about 115000 to 145000 tokens, which at the list price of `claude-opus-5-5` (4 and 20 US dollars for a million tokens in and out) is about one dollar and under two. This is an estimate from the first run's records, not a ceiling: `--max-tokens` (200000 for an order when left out) bounds the work of an order and not the whole order.

What a record must not hold, to be checked before it is committed: a directory of the machine, the account (`person:<owner>` is what the script now writes), the key.

## Open items

1. **The three scenarios with a real model, on the Mac.** Run on 2026-12-15, each on the user's word: `question` twice (the second with the request of L8), `change` once, `stuck` twice (the second with the request of L9). Results, "On the Mac".
2. **This branch on a Mac without a model.** Run on 2026-12-15: build, typecheck and the whole suite pass (Results, "On the Mac").
3. **Push and merge.** The branch is on GitHub at `3bd46f3`; the Mac's commits after it are local. Both need the user's word, said in this session.
4. **One sentence of the specification.** `docs/vigivela-implementation-spec.md`, "The roles at the executor boundary", says that a role's final text must be one JSON object. That is still true. It could add that the request asks the provider for that form by a schema of the role's answers, and that a resolver's change is completed by the adapter as a worker's is. Changed only with the user's agreement.
5. **Who "the person" is.** The service records whoever acts through the CLI as `person:<account>`, and the runtime takes the account from the `USER` variable of the environment, not from the system's account database: with none set it is "unknown", and anyone can set another (`src/cli/main.ts`, `currentUser`). It is a label and not a check of identity. Found while F4's test was written; not changed here. For the user to decide whether it should be more than a label.
6. **Calls an order's budget does not stop** (Open item 8 of `tasks/2026-12-14-judging-roles/todo.md`): apart from this task.
7. **Whether a worker should take a resolver's answer at `clarify` as the answer to its question.** The worker's brief says of those answers "no person answered these" (`src/executor/brief.ts:286`), which is true, and in `question-2` a real model read it, with the request's words, as a reason to stop. The rewritten request (L8) settles it for the live check only. For the user to decide whether the worker's brief should also say that the service accepted the answer in the person's place, so that a worker does not need a request to say so.
8. **The judge is not given the answers to the work's questions.** `JudgeRequest` (`src/executor/roles.ts:130`) has no `answers`, and `judgeBrief` (`src/executor/brief.ts:498`) shows none, while the worker's brief shows them (`shared`, `src/executor/brief.ts:286`). A criterion that compares a file with the answer given at `clarify` can then only be `cannot_judge`, as in `question-3`, and goes to a person: safe, and it leaves such a criterion to a person every time. For the user to decide whether the judge's request should carry the answers given during the work (an additive field), and with it the scenario `question` could show the judge's `pass`.
9. **`resolve at unblock` is still not shown with a real model.** In `stuck-3` the worker wrote a stop condition for the very case the scenario makes, and a met stop condition goes to a person, never to the resolver (`src/engine/engine.ts`, "A stop condition is a person's to decide"). For the block to reach the resolver the work loop has to stop for lack of progress with no stop condition met, which a request can ask for only by telling the worker to add no stop condition about the check and to keep trying rather than ask. The user chose to run `stuck` once more with such a request (L9). **Settled by `stuck-4`:** the resolver at `unblock` was brought about and answered in shape (Results, "On the Mac").

## Results

### Starting point

`09a4d76` (`origin/test/judging-roles-mac-round`: `5cd17db` plus the Mac round's six commits), with `31ea20e` on top (the local commit of `feature/judging-roles` that records the Mac round's first branch as run on Linux).

### The Mac round's branch at `09a4d76`, checked on Linux

| Check | Result |
|---|---|
| `git ls-remote origin refs/heads/test/judging-roles-mac-round` | `09a4d76`; its base against `5cd17db` is `5cd17db` itself; six commits on top |
| Both machines' entries in `kb/wiki/lessons/judging-roles.md` and `kb/wiki/log/ray-chang.md` | all there (the Linux lessons first, then the Mac's four) |
| Scan of everything the branch adds to `5cd17db` for private data (2197 added lines, the five records under `tasks/2026-12-15-judging-roles-mac-round/live/` included) | nothing in any category, with the scan's two canaries found. In the records the person is `person:<owner>` (8 times); no directory of a machine, no key |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0: 845 pass, 24 skip, 0 fail, 869 tests in 80 files, 1455.58 s (other test runs shared the machine); conformance 710 pass and 10 runner incompatibilities for both savers, as before |
| Against `5cd17db` on Linux (844 pass, 22 skip, 0 fail, 866 tests in 79 files) | 1 more pass, 2 more skipped, 1 more file: the new unit test of the macOS profile, and the two drills of the new file that run on a Mac only. Nothing else differs. The Mac's own count for the same commit: 843 pass, 26 skip, 869 tests in 80 files |

### The five fixes, each test seen red before the change

| Fix | Seen red | After |
|---|---|---|
| F5, the limit (`src/core/paths.ts`) | `bun test ./test/unit/paths.test.ts` with the function in place and 107 for every system: 1 pass, 2 fail (`107 !== 103`; "Missing expected exception" for a path of 104 bytes on darwin) | 3 pass |
| F5, the live script | the dry test with a temporary directory 90 characters deeper: `1 !== 2`, "The drill stopped: the service exited with 2: … is longer than 107 bytes" (the service was started and a record begun) | status 2 before anything is started, with the two lengths and `TMPDIR` |
| F4, the account | the every-role dry test: "the account of this machine: true !== false" | pass; the record names `person:<owner>` |
| F4, where the name ends (after verification 1) | `person:<account>.` printed as it was: 4 pass, 1 fail | 5 pass |
| F3, the words of the request | the every-role dry test: "the line the stuck request gives: false !== true" | pass. What the change is for cannot be seen red (L4) |
| F1, the schema in the request | `roleRequestFor`: `format: { schema: undefined, type: 'json_schema' }` expected and not there, for `negotiate` first | pass for all four roles |
| F2, the arbiter's line | "AssertionError: An added deliverable may lie under: docs, out." | pass for the four cases |
| F1 item 7, the resolver's change (L5) | four tests, each "Executor response: proposal.budget must be an object" from `parseResolveResponse`: the two new ones, and two existing ones once they no longer converted the example by themselves | pass |

F4's first red run failed for one of its two reasons only: the record did not hold `person:<the account>` although nothing masked it. The script of the dry test ran with no `USER`, and the runtime reports "unknown" then. The test now gives the script a made-up account, and both assertions were seen red (Open item 5 for what this says about the product).

### Verification

- **Verification 1, of all five: FAIL**, with every command passing. One defect, older than this task and made certain by F1: a resolver's change in the form the model is shown was refused by the role's parser, and a unit test hid it by converting the example itself (L5). Two observations taken up: the mask left `person:<account>.` as it was; a required field where a parser has a default (kept, L6).
- **Verification 2, of the conversion, the limits and the mask's rule: PASS.** `bun run typecheck` exit 0; `bun run build` exit 0; `bun test ./test/unit` 350 pass, 5 skip, 0 fail; the roles' drill, the resolver's drill and the dry test 67 pass, 0 fail. It found no other answer that holds against a schema and that a parser refuses for its form. One observation taken up afterwards by the lead: an assertion that checked nothing was removed (`test/unit/model-api.test.ts`, the test of strict tools); the three unit files then passed (42 pass) and typecheck passed.
- Observations left as they are: the counting of the limits would miss a schema that used `anyOf` or `$defs` (none does, and the test of keywords fails if one starts to); a resolver's request whose work order has no budget leaves a change unconverted, and the parser refuses it (an agreement in force has one); the resolver's schema names all four kinds at both gates, so at `clarify` a model can still answer with an approach, which the parser refuses there as before; the arbiter's brief still has the line "Arbiter asked before a change the rules allow: yes/no", which states a fact and grants nothing; the provider's limits were read through a fetch that summarised that part of the page (L7).

### The whole suite on the last commit of the code

On `7e12dd1`, the last commit that changes code or tests (the knowledge base and the task files came after it, and no test reads them): `bun run typecheck` exit 0; `bun run test` exit 0: 867 pass, 24 skip, 0 fail, 891 tests in 82 files, 1431.07 s; conformance 710 pass and 10 runner incompatibilities for both savers, as before. Against `09a4d76` on Linux (845 pass, 24 skip, 0 fail, 869 tests in 80 files): 22 more tests, all passing, in 2 more files (`test/unit/paths.test.ts`, `test/unit/role-schemas.test.ts`); none removed, none newly skipped.

### Commits (pushed, and merged into `develop` on 2026-12-15, each on the user's word)

- `4a80aa2` 🐛 fix(paths): take the limit of the socket path from the system
- `ddb741a` ✅ test(roles): mask the account, check the socket path and give the stuck worker a line in the live check
- `d7bdd36` 📝 docs(tasks): open the task of the live run's findings
- `3a5c0cc` ✅ test(roles): replace the account only where its name ends in the live check
- `7e12dd1` 🐛 fix(roles): hold a role's answer to a schema, convert a resolver's change, and say what the arbiter's rules grant
- then the knowledge base and this task file.

### On the Mac (2026-12-15)

The branch at `3bd46f3`, in the worktree `.worktrees/bugfix-judging-roles-live-findings`.

| Check | Result |
|---|---|
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0: 865 pass, 26 skip, 0 fail, 891 tests in 82 files, 699.04 s; conformance 710 pass and 10 runner incompatibilities for both savers, as before. Against Linux at `7e12dd1` (867 pass, 24 skip): the same 2 tests skip on a Mac and run on Linux as at `09a4d76` |
| `bun test --timeout 30000 test/integration/live-roles-dry.test.ts` | 27 pass, 0 fail, 0 skip: the made-up account and the deep temporary directory hold on macOS |
| `bun run typecheck`, the dry test and `bun run test` again on `b2b119d`, after the requests of L8 and L9 | typecheck exit 0; the dry test 27 pass, 0 fail after each change; the whole suite exit 0: 865 pass, 26 skip, 0 fail, 891 tests in 82 files, 699.97 s; conformance as before |
| The key file, by size and time only | mode 600, 540 bytes; never opened |

The live runs, one at a time, each on the user's word (`claude-opus-5-5`, wall `srt`, project `~/vigivela-live-roles`):

| Run | Status | Tokens | What it showed |
|---|---|---|---|
| `question-2` (07:36:01 to 07:36:50 UTC) | 0 | 27525 (intake 3210, execution 8603, negotiation 3288, resolution 12424) | `negotiate`: `agree`, in shape and handled; the start went to a person by rule ("No check reads out/header.txt"), as in the first run, and the table approved. `resolve at clarify`: `answer`, in shape and handled; the service decided `allow` at `clarify` (`auto`, the resolver), with no `reply` among the actions. F1 holds for both. The order was then cancelled: the worker's second attempt reported a stop condition met, because the answer came from a resolver and from the project (L8). `out/header.txt` was not written. The record holds `person:<owner>` twice and no directory of the machine or key |
| `question-3`, the request of L8 (07:49:32 to 07:50:38 UTC) | 0 | 48092 (intake 3139, execution 13022, negotiation 3290, evaluation 15959, resolution 12682) | The order **succeeded**: `out/header.txt` holds `# Field report`, the field report's line of the three, as the script's own reading found. `negotiate`: `agree`, in shape and handled; the start went to a person by rule, as before. `resolve at clarify`: `answer`, in shape and handled; the service decided `allow` (`auto`, the resolver), with no `reply` among the actions. `judge` was brought about too: it ran `cat -A`, `wc -l` and `od -c` on the file and answered `cannot_judge` for A, in shape; the service concluded `escalate` at `accept` in `shadow`, beside the person's `approve`. Its cause: A compares the file with "the answer recorded for the question asked during the work", and the judge's request carries no answers (Open item 8). The record holds `person:<owner>` twice and no directory of the machine or key |
| `change-2` (08:00:54 to 08:01:31 UTC) | 0 | 22990 (intake 5638, execution 13003, negotiation 2836, arbitration 1513) | The order **succeeded with no person's action**: the script's table did nothing (no `approve`, no `reply`). `negotiate`: `agree`, in shape and handled; the service started the order by rule (`allow` at `start`). `arbitrate`: `allow`, in shape and handled; the service decided `allow` at `change` (`auto`, the arbiter), where the first run's arbiter had escalated, reading the old line "beside one that exists: no" as a ban. F2 holds. Both `out/list.txt` and the added `out/count.txt` were delivered. The record names no person, and holds no directory of the machine or key |
| `stuck-3` (08:02:26 to 08:03:06 UTC) | 0 | 35616 (intake 11508, execution 7832, retry 13248, negotiation 3028) | `resolve at unblock` **not brought about**. The worker asked nothing at intake, as F3 meant, but its proposal foresaw the case: a stop condition "If the team-motto check fails even though out/motto.txt holds exactly "Always forward.", stop and go back to the person: the motto on record for the check may not match the one in the request." It wrote the line; the check failed (review 1); in its second attempt it wrote the line again, found that the file could not be the cause, and reported that stop condition met. A stop condition is a person's to decide, so the block went to a person and not to the resolver, and the table cancelled the order. `negotiate`: `agree`, in shape and handled; the service started the order by rule. No role call out of shape. The record holds `person:<owner>` once and no directory of the machine or key |
| `stuck-4`, the request of L9 (08:07:57 to 08:08:45 UTC) | 0 | 46669 (intake 11423, execution 8160, retry 13232, negotiation 5710, resolution 8144) | `resolve at unblock` **brought about**: the worker wrote no stop condition, wrote "Always forward." twice, and two reviews in a row failed `check:team-motto` (`no_progress`). The resolver answered `impossible`, in shape and handled, with the right cause ("The worker cannot pass this check by following the agreement … checks/motto.txt is kept hidden, so I can't see what it holds"); the service concluded `escalate` at `unblock` (`auto`, the resolver), the block went to a person, and the table cancelled the order. `negotiate`: `agree`, in shape and handled; started by rule. No role call out of shape. The record holds `person:<owner>` twice and no directory of the machine or key |

Together, the five runs of this round: 180892 tokens (27525 + 48092 + 22990 + 35616 + 46669). With the first run's `evaluator`, every role has now been brought about with a real model and answered in a shape the service applied: `negotiate` and `judge` (first run, and `judge` again in `question-3`), `resolve at clarify` (`question-3`), `arbitrate` (`change-2`), `resolve at unblock` (`stuck-4`). Nothing was left running and no `vgv-live-roles-*` directory was left behind; the key file stayed in `~/vigivela-live-roles` and was never opened.

### Not run, and why

- No model was called on this machine and no key was touched: the live scripts spend on the user's key and need the user's word. The three scenarios are for the Mac ("What the Mac runs again").
- Nothing was run on macOS (Open item 2).

### Left behind

No process of this task is left running. The read-only folder `.worktrees/review-mac-round` is at `09a4d76`, clean, with nothing running in it; whether to remove it is the user's call. Scratch files are under the session's own temporary directory.
