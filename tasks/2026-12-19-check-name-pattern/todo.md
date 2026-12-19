# The form of a check name goes into the schema of a proposal

Follow-up of `tasks/2026-12-19-answer-shape-recovery/todo.md` ("Prevention") and `tasks/2026-12-19-live-usage-check/todo.md` (question 4). The user said on 2026-12-19 to start it after the push of the live check.

In the pilot the agent named a registered check `check:…` where its name was meant. The service refuses such an answer and asks for it once more, at the price of a second run. With the form of the name in the schema, the agent is told of it before it answers and the program checks it within the run.

## What changes

- `PROPOSAL_SCHEMA` (`src/executor/brief.ts`): `criteria[].name` gets `pattern: CHECK_NAME_PATTERN`. The schema is shared, so it holds for a proposal at intake, for a change during work and for the resolver's change, with every adapter.
- `CHECK_NAME_PATTERN` (`src/project/checks-file.ts`), beside `CHECK_NAME`: `^[a-z0-9][a-z0-9._-]*$`. The same characters without the length.

The maintained specification needs no change: it says that the adapter gives the shape and not what is in it.

## Decisions

- **Characters only, no length.** The documentation of the model API says that `{n,m}` with a large range may be refused with a 400. The service goes on checking the length (64).
- **A pattern and not the list of registered names.** A list would differ from project to project and would change the schema, which is cached with the prompt. The service already says what is wrong with a name nobody registered.

## What it changes in the order of events

- **Claude Code** checks an answer against the schema within the run and asks the model again, five attempts in all (`MAX_STRUCTURED_OUTPUT_RETRIES`, its documentation). An answer that breaks the pattern five times ends the run with `error_max_structured_output_retries`. That is a failed call, as the specification has it for a result that says it failed: no correction run, and no refused answer is kept. So the correction run is no longer the backstop for this fault. It stays for what the schema does not say, a name of more than 64 characters among it.
- **The schema is narrower than the parser in one point.** A criterion with another check than `command` may carry any `name` as far as the parser goes, which does not read it there. The schema now refuses a `name` with other characters there too. The name is optional and can be left out.

## Checklist

- [ ] Tests red, then green
- [ ] The whole suite on Linux and on a Mac
- [ ] A verifier that did not write it
- [ ] One live run with the whole schema, on the user's word (`scripts/live-claude-code.ts --misnamed-check`; expected: "not brought about: the first answer was in shape"). The probe of 2026-12-19 had the pattern in a schema of two fields, not in this one
- [ ] Ask before merging

## Acceptance

1. Intake, work and resolve: a proposal that names `check:total` breaks the schema, one that names `total` does not.
2. The pattern and `CHECK_NAME` agree on every name of up to 64 characters; a longer one passes the pattern and is refused by the service.
3. The pattern uses only what the model API's documentation lists: anchors, character classes, `*`.
4. The strict form for OpenAI's API keeps the pattern beside `null`.
5. `bun run build`, `bun run typecheck`, `bun run test`: 0 fail.

## Results

(to be written)
