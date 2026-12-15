# A connection dropped by the OpenAI stand-in, and by the real service

## Who decided

The user, in this session on 2026-12-15, after the Mac's report on `develop` at `a3905fe`: fix both points by the dispatch table below, have the Mac check the branch, and merge into `develop` only after the Mac's check passes.

## What the Mac found

- `bun run test` on macOS (Bun 1.4.5): 894 pass, 26 skip, 1 fail. The failure is `test/unit/openai-responses.test.ts`, the turn `{ stop: 'hard', calls }` of "a stream that ends before the provider said the turn is complete…", in 10 runs out of 10. On Linux it passes.
- Cause, found by the Mac with a small program: the stand-in (`test/helpers/openai.ts`, the `pull` that calls `controller.error` right after the first chunk) has the connection reset before the head of the answer arrives on macOS. `fetch()` itself then fails, and the client reports "could not be reached" (`src/executor/openai-responses.ts`, `tell.unreachable`), not an answer that did not arrive whole. The client is right; the stand-in cannot produce on macOS the case the test describes.
- Second point: a real service that drops the connection after the request was sent and before the head of its answer is reported as "could not be reached", with `unread: false`. The request may have been worked on and paid for.

## Checklist

- [ ] The stand-in drops a connection the same way on Linux and on macOS, after the head of the answer and a first part of the stream
- [ ] The test of a hard stop says which way it failed (the answer did not arrive whole)
- [ ] Red first: a test of a connection dropped after the request was received and before any answer, seen failing
- [ ] The client tells "never connected" apart from "dropped after the request may have been sent"
- [ ] Independent verification
- [ ] The whole suite on Linux
- [ ] The Mac: the file 10 times, and the whole suite
- [ ] Merge into `develop` after the Mac's check, KB capture, Results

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
- **Invariant.** The client is still not reachable from the product; nothing outside its own files and their tests changes.
