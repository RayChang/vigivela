# Fixes found by the first live run of the judging roles

Branch `bugfix/judging-roles-live-findings`, started from `c814d7e` (`origin/test/judging-roles-mac-round`: `feature/judging-roles` at `ea2fb7f` plus the Mac round's six commits), with one local commit of `feature/judging-roles` brought over (`7917f59`, the Mac round's branch as run on Linux).

The first run of the roles with a real model, on the Mac on 2026-12-15, is recorded in `tasks/2026-12-15-judging-roles-mac-round/todo.md` (Results, the parts named "Part 2"). It left three open points and two follow-ups. This task fixes those five.

## Who decided

The Mac's session wrote on 2026-12-15 that the user agrees to the five fixes below, in the way the Linux session had proposed, and that Open item 8 of the stage (calls that an order's budget does not stop) is handled apart. That message is another session's, not the user's own words in this session.

- **Assumption A1:** the relay is true. Falsified by the user saying otherwise here.
- Until the user says so here, in their own words: nothing is pushed, nothing is merged, and nothing under `docs/` is changed. Every change of this task is local and can be dropped with the branch.

## Checklist

- [ ] Baseline: `bun run typecheck` and `bun run test` on `c814d7e` on Linux, against `ea2fb7f`
- [ ] F1: a role's request carries the JSON schema of that role's answers (red first)
- [ ] F2: the arbiter's brief says where an added deliverable may lie in one sentence that grants and never reads as a ban (red first)
- [ ] F3: the `stuck` scenario of the live script gives the worker a wrong motto (no test can be seen red first: see L4)
- [ ] F4: the live script masks the account of the machine where the service names it as the person (red first)
- [ ] F5: the limit of the socket path depends on the system, 103 bytes on macOS and 107 on Linux (red first); the live script checks its own service's socket path before anything is started (L3)
- [ ] Independent verification of F1 and F2, and of F3 to F5
- [ ] The whole suite on the last commit, against the baseline
- [ ] What the Mac runs again: the three commands, what to expect, an estimate of tokens
- [ ] Lessons captured in the knowledge base; Results written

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

- `scripts/live-roles.ts`: what is printed and written names `person:<owner>` where the service recorded `person:<the account of the machine>`. Only that form is replaced, and only where the account's name ends there (so that `person:ann` is replaced and `person:anna` is not, for the account `ann`).
- `test/integration/live-roles-dry.test.ts`, red before the change: neither the output nor the record of the every-role run holds `person:<the account>`, and the record holds `person:<owner>`.

#### F5. The limit of the socket path

- `src/core/paths.ts`: `maxSocketPathBytes(platform)` is 107 for `linux` and 103 for every other system (`sun_path` holds 104 bytes on macOS and the BSDs; a system this does not know gets the smaller number, because a path refused here names the cause). `resolvePaths(env, platform)` uses it; both default to the running system.
- `test/unit/paths.test.ts`, red before the change.
- `scripts/live-roles.ts` (L3): once its temporary directory is made and before the record is begun or anything is started, it checks the path its service's socket will have. Past the limit: one line that names `TMPDIR`, the two lengths and what to set, status 2, the temporary directory removed.
- `test/integration/live-roles-dry.test.ts`, red before the change: with a temporary directory 90 characters deeper, status 2, that line, no request to the stand-in, no record begun, no temporary directory left.

### Follow-ups

- Open item 8 of `tasks/2026-12-14-judging-roles/todo.md` (calls that an order's budget does not stop): apart from this task, by the user's decision as relayed.
- `docs/vigivela-implementation-spec.md` where it describes a role's request and the arbiter's brief: any sentence these fixes make untrue is listed in Results and changed only with the user's agreement.

## Results

(Written when the work is done.)
