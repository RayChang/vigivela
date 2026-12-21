# Codex executor and account lifecycle (slices 3–4)

Owner approval: 2026-12-21. Base origin/develop 58369ba, with the shared-tool dependency cherry-picked as 7d2694f (original fb2763f). See the research worktree's `tasks/2026-12-21-codex-login/implementation-spec.md`, sections 4–5. Preserve the existing first-release Claude Code path. The audit-trail branch is in flight; reserve migration 25 for that branch and prefer additive reuse of existing login RPC methods.

- [x] Validate and implement the pinned app-server protocol using the shared private duplex channel; prove intake, a work-copy change and independent evaluation in the compiled service with a local stand-in.
- [x] Extend the existing private login lifecycle and account/limit checks for the new provider, with agent-scoped exchange and payer validation.
- [x] Run focused Linux and Mac verification and record actual outcomes. Keep real provider enablement gated on a separate authorized qualification (slice 5).

Constraints: no access to real credentials, model requests, paid API or live sign-in/out. No changes to other worktrees, no push or merge. Existing direct Claude Code and model API adapters keep their paths. No new worker command capability.

## Acceptance

- `bun run typecheck`, `bun run build`.
- `bun test test/unit/codex.test.ts`, `bun test test/integration/drill-codex.test.ts`.
- Focused account and lifecycle acceptance: `test/unit/login-exchange.test.ts`, `test/unit/login-holds.test.ts`, `test/unit/database.test.ts`, `test/unit/turns.test.ts`, `test/contract/login-show.test.ts`, and `test/integration/drill-agent-tools.test.ts`.
- Native targeted Mac repeat in independent scratch. The two-host full suite remains the merge gate.

## Working notes

The shipped CLI's offline generated 0.179.0 experimental JSON schemas are authoritative for field names. Its generation used only an empty scratch home and no turns.


## Implementation decisions

- Keep the actual provider protocol and service-owned tool actions independent. Require the pinned 0.179.0 isolation acknowledgment, ephemeral thread, empty environment list and expected model/provider before transmitting the work brief. Match callback thread, turn and call identities and refuse an unexpected server request. Require a completed turn, valid structured answer, successful exit and clean trailing frames. Cumulative token snapshots replace prior snapshots, with cached and reasoning tokens counted once.
- A private managed ChatGPT file login uses an enclosing directory independent of Claude Code and the owner's own logins. Validate ownership, modes, links and canonical places using metadata only. All grant and stage paths are excluded from ordinary walls. The existing login/show, prepare, check, replace, exchange, cancel and logout methods take an optional agent field; old callers still default to Claude Code. No additional audit RPC kinds are needed.
- Use separate Codex turns, serialize the use of each Codex home, check payer and passive usage before any model turn, and retain the existing two-rename exchange and per-agent retries. Account-only processes are recorded separately and stopped before recovering a Codex exchange. Version 26 adds the agent column and the account-control records, leaving existing rows assigned to Claude Code.
- An operation-specific launch policy supplies the exact qualified binary, read grants and separate account, inference and logout destinations. Only the local test fixture currently supplies such a policy. Discovery may find an installed CLI, but the production selection is unavailable until the owner approves and the native live qualification succeeds. The fixture has no network permission. The app-server protocol is experimental; a different version requires requalification.
- Temporary included quota requires both typed evidence and a matching account snapshot, or a confirmed preflight snapshot. Use the latest exhausted reset time or the existing bounded fallback. No reset redemption, reserve, model fallback or additional credit spending is initiated. A different or uncertain payer blocks the turn.

## Results

Linux, Bun 1.3.11: `bun run typecheck` and `bun run build` passed. The focused command was:

```sh
bun test --timeout 30000 test/unit/codex.test.ts test/unit/login-exchange.test.ts test/unit/login-holds.test.ts test/contract/login-show.test.ts test/integration/drill-codex.test.ts test/integration/drill-agent-tools.test.ts test/unit/database.test.ts test/unit/turns.test.ts
```

 The focused selection across the eight specified unit, contract and drill files passed with 78 passing and zero failing. It includes the previous shared-tool integration cancellation and crash cases.

macOS arm64, portable Bun 1.3.11 in a disposable scratch environment: compiled CLI build and the identical focused selection passed with 78 passing and zero failing. Tests used the actual native project wall and compiled service, no real agent login or model requests. No other worktree or installed executable was modified.

Initial fixture failures were observed and repaired. Bun's console iterator can generate an empty final line at EOF; the fixture now accepts that line. On macOS, the fixture required a readable isolated directory containing its script, rather than a single file grant. A second Mac finding was that the wrapper shell received the correct selected `CODEX_HOME`, but the interpreted Bun fixture's `process.env.CODEX_HOME` was absent under the wall. The synthetic fixture wrapper now requires the environment selection to be present and passes that synthetic home explicitly to the stand-in. This demonstrated the shell environment and actual grant without widening the wall's permissions. The native official Codex executable subsequently passed the separate synthetic-home protocol probe below. A real managed login remains a live acceptance gate. A newly added database table initially failed the schema table-list assertion; the expected schema and an upgrade test now include it.

### Native protocol proof

`bun run tasks/2026-12-21-codex-executor/native-protocol-probe.ts` passed on Linux and on native arm64 macOS with the actual official Codex CLI 0.179.0 and the production parser. The surrounding SRT wall used no external network route. Linux's mock provider and the binary were in the same offline network namespace. On macOS one explicitly named loopback port was temporarily allowed for the host-side mock only. The probe supplies a synthetic key and response endpoint, skips the managed-account preflight, and never uses a real login. Exactly two local Responses requests advertised the single declared function, the latter received its result, and the final structured answer, isolation acknowledgment and clean completion were accepted.

The native startup emitted `remoteControl/status/changed` before the thread acknowledgment. The parser now accepts that notification only with status `disabled`; the regression test rejects an active connection. The first Mac native launch with a noncanonical temporary path failed because the isolated CLI could not find that form of its fake home. Canonicalizing its scratch root, as the login validator already does for private homes, resolved the launch. The native proof establishes the transport contract and the synthetic grant, while managed ChatGPT authentication and real-provider traffic remain untried.

### Claude Code compatibility

The Linux setup drill filtered to the existing unavailable-Codex menu case passed. The existing ten Claude Code login/exchange/logout drills ran against this branch on both hosts. Linux passed all ten. Mac passed seven and timed out in three existing drills (proposal in the another-plan test, work start in the cancelled-evaluator test, and the pending try in the sign-in retry test). The same three exact tests against a detached source snapshot of `origin/develop` at `58369ba` in the identical portable Mac scratch environment reproduced all three timeouts. Thus the Mac scratch failures are baseline-reproducible; the native reference setup and full integrated suite remain required before merge. No changes were made to the existing Claude fixture to hide those failures.

## Remaining gates

- Migration 25 belongs to the parallel audit-trail task. This branch must be integrated only after migration 25 is on develop, and neither it nor its compiled binary is suitable for upgrading a real service database before that rebase. The database upgrade tests here used disposable databases only. Reconcile the additive protocol and server changes with the audit journal.
- The production launch policy is deliberately unqualified. Before enabling it, prove the exact provider-specific network and filesystem rights, independent real grant behavior, managed refresh after naturally stale access, and genuine Codex turn/error handling on Linux and Mac with the owner's separate permission. Review descriptor-safe concurrent project reads as specified in the shared-tool task. An API-key payer, additional credits and other plans remain unavailable.
- The full Linux and Mac suites and conformance have not been run on this branch. A merge requires the owner's word and the integrated full-suite gate.

The development worktree remains separate. No merge, push or installation has been made.
