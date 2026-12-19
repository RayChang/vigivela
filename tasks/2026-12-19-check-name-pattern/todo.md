# The form of a check name goes into the schema of a proposal

Follow-up of `tasks/2026-12-19-answer-shape-recovery/todo.md` ("Prevention") and `tasks/2026-12-19-live-usage-check/todo.md` (question 4). The user said on 2026-12-19 to start it after the push of the live check.

In the pilot the agent named a registered check `check:…` where its name was meant. The service refuses such an answer and asks for it once more, at the price of a second run. With the form of the name in the schema, the agent is told of it before it answers and the program checks it within the run.

## What changes

- `PROPOSAL_SCHEMA` (`src/executor/brief.ts`): `criteria[].name` gets `pattern: CHECK_NAME_PATTERN`. The schema is shared, so it holds for a proposal at intake, for a change during work and for the resolver's change, with every adapter.
- `CHECK_NAME_PATTERN` (`src/project/checks-file.ts`), beside `CHECK_NAME`: `^([a-z0-9][a-z0-9._-]*)?$`. The same characters without the length, or nothing.

The maintained specification needs no change: it says that the adapter gives the shape and not what is in it.

## Decisions

- **Characters only, no length.** The documentation of the model API says that `{n,m}` with a large range may be refused with a 400. The service goes on checking the length (64).
- **The empty name passes the schema.** An agent may fill in `""` where a criterion needs no name, and the parser does not read it there. Found by the verifier of `fcc0094`, whose pattern refused it. An empty name on a `command` criterion is refused by the service and goes to the correction run.
- **A pattern and not the list of registered names.** A list would differ from project to project and would change the schema, which is cached with the prompt. The service already says what is wrong with a name nobody registered.

## What it changes in the order of events

- **Claude Code** checks an answer against the schema within the run and asks the model again, five attempts in all (`MAX_STRUCTURED_OUTPUT_RETRIES`, its documentation). An answer that breaks the pattern five times ends the run with `error_max_structured_output_retries`. That is a failed call, as the specification has it for a result that says it failed: no correction run, and no refused answer is kept. So the correction run is no longer the backstop for this fault. It stays for what the schema does not say, a name of more than 64 characters and an empty one among it. The number five is from the documentation; no run of ours has shown it.
- **The schema is narrower than the parser in one point.** A criterion with another check than `command` may carry any `name` as far as the parser goes, which does not read it there. The schema now refuses a `name` with other characters there too (`"n/a"`, for one), and the program asks the model again. The name is optional, and empty is accepted.

## Checklist

- [x] Tests red, then green
- [x] The whole suite on Linux and on a Mac
- [x] A verifier that did not write it
- [x] One live run with the whole schema, on the user's word (`scripts/live-claude-code.ts --misnamed-check`; expected: "not brought about: the first answer was in shape"). The probe of 2026-12-19 had the pattern in a schema of two fields, not in this one
- [x] Ask before merging (the user's word on 2026-12-20: the live run, then the push if it passes)

## Acceptance

1. Intake, work and resolve: a proposal that names `check:total` breaks the schema, one that names `total` does not.
2. The pattern and `CHECK_NAME` agree on every name of 1 to 64 characters; a longer one and an empty one pass the pattern and are refused by the service where a check is to be named.
3. The pattern uses only what the model API's documentation lists: anchors, a group, character classes, `*`, `?`.
4. The strict form for OpenAI's API keeps the pattern beside `null`.
5. `bun run build`, `bun run typecheck`, `bun run test`: 0 fail.

## Results

Started from `develop` `c1dddc1`. Branch `feature/check-name-pattern`: `fcc0094` the pattern, `181664a` the empty name.

- Red before the code: "a proposal names a check by a name in the form of a registered one…" and "a pattern stays beside the null…" without the pattern in the schema; "an empty name is no fault…" with the pattern of `fcc0094`.
- A verifier that did not write it: PASS on both commits. On the first it noted that an empty name was refused where no check is named, which `181664a` mends. It compared the pattern of `fcc0094` with `CHECK_NAME` on 300 000 random names of 1 to 64 characters: no difference. With the pattern taken out, widened or narrowed, a test failed each time.
- The whole suite at `181664a` on 2026-12-19 (`bun run typecheck`, `bun run test` with its build; checkpointer conformance on both: same results as MemorySaver):

| System | Pass | Skip | Fail | Tests | Duration |
|---|---|---|---|---|---|
| Linux | 1221 | 25 | 0 | 1246 in 103 files | 35 min |
| Mac | 1197 | 49 | 0 | 1246 in 103 files | 20 min |

- The live run, once, 2026-12-19 23:09 UTC, Claude Code 2.1.353, Linux, `--misnamed-check` (`live/misnamed.json`): the program took the whole schema with the pattern. Asked in so many words to write `check:total`, the agent proposed the check `total` and said in the criterion that it is registered under that name. No answer was refused and there was no correction run. One call of 14 390 tokens, 4 turns, 7.2 s, `success`; the order was cancelled at the proposal. The same request without the pattern took two runs and 20 097 tokens on the same day.

Not shown: whether the program sent an answer back within the run before this one (the result does not say; the run without the pattern also had 4 turns), what happens after five refusals, and that the model API takes the pattern (from its documentation only; a run needs a key and the user's word).
