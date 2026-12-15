# OpenAI as a model provider

The next model provider after Claude, agreed with the user on 2026-12-14 ("好"): OpenAI with an API key first. The sign-in with a ChatGPT plan is a slice of its own and waits for the user's answer. What OpenAI allows and the limits of each way are in `tasks/2026-12-14-default-wall-and-agent-login/todo.md`, "What the providers' terms allow".

## Slices

1. **The client** (this slice): one request to the Responses API and what came back, in new files only. Not reachable from the product.
2. The executor: the conversation loop, the choice of the provider (`vigivela config executor`), who pays, the key stores, `doctor`, the shared contract suite, the text of the spec. Waits for `feature/judging-roles`, which changes `src/executor/model-api.ts`, `adapter.ts` and `brief.ts` and gives the model four more roles.
3. A live check with a real key. Needs the user's word and their key.
4. Sign in with ChatGPT. Needs the user's decision that the service may keep and renew a login of its own (the Secrets rule of `AGENTS.md` does not foresee it).

Slice 1 alone gives the user nothing to use. It is built ahead of slice 2 because the files of slice 2 are being changed elsewhere; the rule of thin vertical slices is bent for that reason and no other.

## Checklist for slice 1

- [x] `test/helpers/openai.ts`: a stand-in for the Responses API on the loopback
- [x] `test/unit/openai-responses.test.ts`, seen to fail first
- [x] `src/executor/openai-responses.ts`
- [x] Mutation checks
- [x] `bun run build`, `bun run typecheck`, `bun run test`
- [x] `dispatch-verifier` → `VERDICT: PASS`
- [x] Results

## Acceptance criteria for slice 1

1. A request carries the key in one header and nowhere else, goes to the address it was given and to no other (a redirect is not followed), and asks the provider to store nothing (`store: false`).
2. A conversation of two requests works against the stand-in: what the model said, its reasoning included, is sent back unchanged with the result of each tool call.
3. Nothing of a turn can be acted on unless the provider said that the turn is complete: a stream that stops, a turn cut off at the ceiling, a filtered one and a declined one give no tool call.
4. The input of a tool call is handed on as the text the model wrote, unread.
5. What a request used is a count, "nothing" or "not known", and never a guess.
6. A refused key, a limit of money or rate, a failure of the provider and a fault of the request are told apart by status and code, not by their words. No message holds the key.
7. Both answer schemas of `src/executor/brief.ts` are put into the provider's strict form, and an answer in that form reads back as the answer the other adapters give.

## Working notes

- **No client library.** The provider's own (`openai` 7.74.0) is 25 MB unpacked, and what is needed is one POST and the reading of an event stream. The library of the first provider took headers and a log level from the environment, which had to be worked around (`kb/wiki/lessons/real-executors.md`). Bun's `fetch` does the request.
- **Strict schemas.** Every property must be required, and an optional one allows null (developers.openai.com/api/docs/guides/function-calling, "Strict mode"). The schemas of `brief.ts` have optional properties, so they are converted, and the nulls are taken out of the answer.
- **The conversation is sent whole.** With `store: false` the reasoning items carry their content encrypted and go back with the rest; `phase` of a message is kept (guide "Reasoning"). Text in the phase `commentary` is not the answer.
- **Tries.** The client asks again, twice at most, when the provider answers that it is busy (429 for rate, 500, 502, 503, 504), and waits as long as `Retry-After` says, up to 30 s. A limit of money is not tried again. A connection that broke after the request was sent is not tried again here: what it used is not known, and the caller records that.
- **A tool call that failed.** This interface has no mark for it, so the words say it: "Not done: …".

## Open items

1. Not tried against the real service: whether it takes both schemas as converted, and `type: ["object", "null"]` in them.
2. The default model and the name of the executor are decided in slice 2.

## Results

Starting commit: `fafaff1`. Branch `feature/openai-responses-adapter`, on the server only.

- The tests were written first and failed (no module). With it: 19 pass.
- Mutations: 24, three of which survived the first run: half a count read as a count, a choice without null, and a stream cut inside a character. The last test had not cut anything, because the listener's server joins small pieces; the reader is now given the pieces itself. All are noticed since.
- `bun run typecheck` → exit 0; `bun run test` on the first commit → exit 0: 442 pass, 22 skip, 0 fail, 464 tests; checkpointer conformance: the same results as MemorySaver.
- `dispatch-verifier` on the first commit, fresh context → `VERDICT: PASS`, with two low defects and remarks. Corrected with four tests that failed first: the parts of a turn are put in the provider's order; a key that no header can carry is a matter of the key and not a failed connection; a limit of money named by the type of the error alone is not asked about again; of a refusal's text 256 KB are read at most. With them 23 tests and 27 mutations, all noticed.
- On `9a4fe67`: `bun run test` → exit 0: 446 pass, 22 skip, 0 fail, 468 tests; checkpointer conformance: the same results as MemorySaver. `dispatch-verifier` again → `VERDICT: PASS`, no defects. Its remarks, left as they are: a refusal longer than the limit loses its code; an address that is none is reported as a connection that failed (slice 2 checks the address before it calls).

Not tried: a Mac, and the real service (Open item 1). Nothing in the product calls the module.

For slice 2: `act`, `compare`, the two system texts and `inputOf` of `src/executor/model-api.ts` are needed by both providers and belong in a file they share; `masked` as well, which the new module takes from there today.
