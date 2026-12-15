# A connection dropped by the OpenAI stand-in, and by the real service

## Who decided

The user, in this session on 2026-12-15, after the Mac's report on `develop` at `a3905fe`: fix both points by the dispatch table below, have the Mac check the branch, and merge into `develop` only after the Mac's check passes.

## What the Mac found

- `bun run test` on macOS (Bun 1.4.5): 894 pass, 26 skip, 1 fail. The failure is `test/unit/openai-responses.test.ts`, the turn `{ stop: 'hard', calls }` of "a stream that ends before the provider said the turn is complete…", in 10 runs out of 10. On Linux it passes.
- Cause, found by the Mac with a small program: the stand-in (`test/helpers/openai.ts`, the `pull` that calls `controller.error` right after the first chunk) has the connection reset before the head of the answer arrives on macOS. `fetch()` itself then fails, and the client reports "could not be reached" (`src/executor/openai-responses.ts`, `tell.unreachable`), not an answer that did not arrive whole. The client is right; the stand-in cannot produce on macOS the case the test describes.
- Second point: a real service that drops the connection after the request was sent and before the head of its answer is reported as "could not be reached", with `unread: false`. The request may have been worked on and paid for.

## Open items

1. **The runtime may resend a request** (D4). Check whether Bun's `fetch` does it for the model API executor in use (`src/executor/model-api.ts`) and for this client against the real service, and whether `connection: close` or another guard is needed. Deferred: beyond the two points the user approved; it needs its own decision.

## Checklist

- [x] The stand-in drops a connection the same way on Linux and on macOS, after the head of the answer and a first part of the stream
- [x] The test of a hard stop says which way it failed (the answer did not arrive whole)
- [x] Red first: a test of a connection dropped after the request was received and before any answer, seen failing
- [x] The client tells "never connected" apart from "dropped after the request may have been sent"
- [x] Independent verification
- [x] The whole suite on Linux
- [x] The Mac: the file 10 times, and the whole suite
- [x] Merge into `develop` after the Mac's check, KB capture, Results

## Acceptance criteria

1. `bun run typecheck` and `bun run build` exit 0.
2. `for i in $(seq 20); do bun test ./test/unit/openai-responses.test.ts || exit 1; done` exits 0 on Linux, and the same 10 times on the Mac.
3. The hard stop's turn asserts a message that the answer did not arrive whole, so a failure of `fetch()` itself no longer passes it.
4. A connection the stand-in closes after reading the whole request and before writing anything gives `kind: 'failed'`, `unread: true`, `retryable: true`, `tokens: 'unknown'`, and a message that does not say the service could not be reached.
5. A service that is not listening still gives "could not be reached", `unread: false`, `tokens: 'none'` (the existing test, unchanged).
6. `bun run test` passes on Linux and on the Mac, with no test removed or newly skipped.

## Working notes

- **D1. Which failures count as "never connected".** The codes the client already treats so (`ConnectionRefused`, `ECONNREFUSED`, `ENOTFOUND`, `FailedToOpenSocket`). Every other failure of `fetch()` may have come after the request was sent, so it is treated as an answer that did not arrive: the safe side, since such a request may have been paid for and is not made again without a word.
- **D2. No timing in the stand-in.** A delay that happens to work on one machine is what failed here. The stand-in reads the whole request before it answers and closes with an orderly end, not a reset, so what it wrote reaches the client first on every system.
- **D3. A small wait in the stand-in, against D2 (found by the worker, accepted by the lead).** With Bun 1.3.11 on Linux, a head and a first chunk followed at once by an orderly end makes `fetch()` itself fail in about four fresh processes of five, so no ordering of writes alone gives the hard stop. The stand-in therefore writes the head, lets the event loop turn 20 times (`HEAD_TURNS`, about 20 ms), then writes the chunk and ends. There is no event on the client's side to wait for. It is a heuristic and the Mac's ten runs decide whether it holds; if it does not, the test is changed to assert only what the client now guarantees in both ways (`unread`, `retryable`, `tokens: 'unknown'`). Criterion 3 stands until then.
- **D4. Bun's `fetch` sends a request again on its own** where a reused connection fails while the body is read (the worker saw 8 requests for 7 turns). The stand-in now asks for `connection: close`, so each test request is sent once. For the product this is a finding, not a fix: a request that may have been paid for could be sent twice by the runtime without the client knowing. Open item 1.
- **Invariant.** The client is still not reachable from the product; nothing outside its own files and their tests changes.

## Results

- Starting point: `5547e74` (`develop`).
- Task 1 and its verification: see `dispatch.md`, Retries so far. Red seen twice, by the worker and by the verifier.
- Whole suite on Linux at `4af0b58`: `bun run typecheck` exit 0; `bun run test` exit 0: 898 pass, 24 skip, 0 fail, 922 tests in 83 files, 1441.42 s; conformance 710 pass and 10 runner incompatibilities for both savers, as before. Against `develop` (897 / 24 / 0, 921 tests): one more test, passing; none removed, none newly skipped.
- The Mac's check of `d413edc`: build and typecheck exit 0; the file failed 2 times in 33 runs, in two other tests than the hard stop, which held every time. Cause and second fix: `dispatch.md`, Retries so far.
- Whole suite on Linux at `944d0eb`: `bun run typecheck` exit 0; `bun run test` exit 0: 899 pass, 24 skip, 0 fail, 923 tests in 83 files, 1446.65 s; conformance as before. Against `develop`: two more tests, passing; none removed, none newly skipped.
- The Mac's check of `e38c8a3` (Bun 1.4.5): build and typecheck exit 0; 40 runs of the file, 25 pass each; `bun run test` exit 0: 897 pass, 26 skip, 0 fail, 923 tests in 83 files, 740 s; conformance as before.
- Merged into `develop` by a fast-forward on 2026-12-16, on the user's word given before the Mac's check ("Mac 複驗通過再合併").
- Not run: no model, no key. The client is still not reachable from the product.
- Lessons captured in `kb/wiki/lessons/real-executors.md`.
