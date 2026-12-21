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

- The audit-trail branch landed migrations 25–27. This branch was rebased onto `b7ccd9c` and its Codex migration was renumbered to 28. The existing login RPC kinds are reused, with an agent field in completed journal records. The upgrade test preserves a version 27 database, its existing journal entry, and its Claude exchange. Real service database upgrades remain gated on integrated qualification.
- The production launch policy is deliberately unqualified. The independent real grant and account-only network qualification is recorded below. Before enabling it, prove managed refresh after naturally stale access, genuine Codex turn/error handling, and separate inference and logout rights on Linux and Mac with the owner's separate permission. An API-key payer, additional credits and other plans remain unavailable.
- The full Linux and Mac suites and conformance have not been run on this branch. A merge requires the owner's word and the integrated full-suite gate.

The development worktree remains separate. No merge, push or installation has been made.

## Continued work (2026-12-22)

The owner asked to continue after the usage reset. Starting worktree was clean at `7f65d35`. Audit coordination: the other branch now reserves migrations 25 and 26. Neither is on develop. The branch that lands second takes the next free number when rebasing; do not collide or independently deploy a gapped migration. The audit callback record and the broker action record will be integrated in audit slice 3 after this branch lands.

- [x] Harden mediated view reads/listings against symlink replacement between canonical authorization and opening. Keep path policy and legitimate within-view symlink semantics. Refuse multiply linked files for brokered readers because a second name can point outside the permitted view. Use the same native descriptor path on Linux and macOS.
- [x] Demonstrate the red hard-link regression, descriptor-component replacement denial, focused view/broker and existing executor tests on both hosts, and record results. No model calls or real login changes.


The hard-link regression failed against the old mediated reader and work copy. The integration case also failed with the old import comparison: a guessed replacement matching the hidden inode's bytes could be accepted. The guarded path now refuses multiply linked reads, omits such files from brokered copies, and rejects the comparison during import. A separate deterministic case replaces a previously inspected directory with a symlink and verifies descriptor-relative opening refuses it. The implementation uses descriptor-relative POSIX traversal, enumeration and link inspection. Ordinary project-internal symlinks retain their read semantics. The existing legacy Claude work-copy path retains its behavior. Atomic publication still uses the existing workspace import machinery; this change addresses descriptor-safe reads and copies and the hard-link comparison, not arbitrary simultaneous host-side edits during publication.

Final targeted verification after the descriptor ABI and lexical-path exclusions were updated: `bun run typecheck`, `bun run build`, and the following five-file test selection passed on Linux (34 pass, 2 case-insensitive filesystem skips) and native arm64 macOS (36 pass, 0 skip). There were no failures on either host. The Darwin Intel ABI symbol selection follows the SDK headers but was not exercised on an Intel Mac.

```sh
bun test --timeout 30000 test/unit/projectview.test.ts test/unit/workcopy.test.ts test/unit/codex.test.ts test/integration/drill-agent-tools.test.ts test/integration/drill-codex.test.ts
```

Four existing Model API integration scenarios (ordinary work, mediated action recording, service directory exclusion and evaluator) also passed on each reference host. These used synthetic executors, with no provider call. The broader integration and conformance gate is still outstanding.

### Account-only qualification preparation

`account-qualification.ts` is a standalone operator harness for the next live gate. It creates a separate private qualification login, uses the pinned native CLI, and runs login or passive account/rate-limit requests only when explicitly invoked. The login candidate wall permits `auth.openai.com`; the account candidate wall permits `auth.openai.com` and `chatgpt.com`. Neither candidate has yet been validated with a real account. The account operation starts no thread or model turn, never redeems reset credits, emits selected account/limit fields without identifiers, and compares the owner's original auth-file metadata. The harness does not enable the production launch policy.

The help and synthetic-home dry guard (prepare, then refuse an account read with no grant) passed on Linux and arm64 macOS. A live independent login and passive account check require owner authorization and device verification. No real login, logout, credential-file read, account request or model turn was performed in this continuation.


## Live independent account qualification (2026-12-22)

The owner explicitly authorized independent real device login and passive account/quota reads on both reference hosts, with no model turns, reset redemption, production login or live service change. Each native executable reported `codex-cli 0.179.0`; macOS used native arm64 Bun 1.3.11 in an independent disposable source directory. The account harness was invoked separately for `prepare`, `login` and `account`. Only the path generated by the local prepare operation was used. The owner completed each device code in their browser. No device codes, credential contents, identifiers, private paths or raw response bodies are recorded here.

| Observation | Linux x86-64 | macOS arm64 |
|---|---|---|
| Device login in SRT, only `auth.openai.com` | Exit 0 | Exit 0 with the public CA bundle |
| Private file grant, owned 0700 home and regular 0600 single-link auth file | Present | Present |
| `account/read` with `refreshToken: false` | ChatGPT subscription payer | ChatGPT subscription payer |
| Passive `account/rateLimits/read`, `supportsLunaReserve: false`, `excludeResetCreditDetails: true` | Exit 0 | Exit 0 |
| Account and quota payer agreement | Yes (`subscription:plus`) | Yes (`subscription:plus`) |
| Ordinary usage allowed, spend control not reached | Yes | Yes |
| Additional credits and unlimited usage | Both false | Both false |
| Quota windows and reset timestamps | 300 and 10080 minutes; both reset timestamps present | 300 and 10080 minutes; both reset timestamps present |
| Passing limit from the production parser | None at the time of the read | None at the time of the read |
| Managed grant metadata changed during fresh account read | No | No |
| Owner's auth-file metadata changed during login or read | No | No |
| Model turns initiated by harness, credit redemption requests | Zero, zero | Zero, zero |

The account-only wall granted `auth.openai.com` and `chatgpt.com`, with the empty read-only project view, the pinned executable, the independent login directory, and the system paths already provided by the common wall. The real user's Codex homes and Claude home stayed excluded. The harness uses the real host home for the wall's explicit Keychain-write denial and the wall constructs the child home. Both trials used `cli_auth_credentials_store="file"`, `forced_login_method="chatgpt"` and `model_provider="openai"`. Successful login and account runs ended with exit 0. After the final harness diagnostics and canonical executable staging check were adjusted, the account-only read was repeated on both hosts and exited 0 again, with the same payer, credit eligibility, window sizes and unchanged grant/owner metadata. A metadata-only listing before/after each successful operation compared the regular owner auth file's size, mtime, mode and inode; its contents were never opened by the harness. These results establish a separate file login and passive account read, and do not establish token replacement after expiry or the full service login/exchange path against the real provider.

### Findings for the qualified launch policy

- The Linux standalone installation resolved its native program beneath the owner's private `.codex` tree. The initial harness attempt failed before authorization without a detailed stage diagnostic. The existing wall deliberately refuses an executable within its protected directories, so the harness stages only the native executable in a private disposable place if it is beneath such a directory, then verifies its exact version. Successful login followed that change. The production policy will need an independently managed executable location or equivalent safe staging, and must keep the owner's login directory excluded. No personal login or installed binary was modified.
- The first Mac login got an HTTPS request error before showing a device code. A credential-free HTTPS HEAD probe behind the same scoped wall reached the auth endpoint (CONNECT 200, endpoint HTTP 405, certificate verification result 0). The subsequent Codex run succeeded with `SSL_CERT_FILE=/private/etc/ssl/cert.pem`, the root-owned, regular, non-group/world-writable system bundle, inherited explicitly. The pinned [Codex custom-CA implementation](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/http-client/src/custom_ca.rs#L271-L345) chooses the rustls client when a CA file is selected, retaining certificate validation. Keychain closure stayed enabled; no trust-check bypass or network allowlist expansion was used. This establishes a working Mac TLS configuration, not a definitive diagnosis of the original client error. The Mac production policy needs the same trusted system bundle and environment grant, without inheriting ambient overrides.
- The first Linux app-server account attempt failed when the native client sent the `skills/changed` notification during startup. The installed 0.179.0 experimental `ServerNotification.json` declares this as a local skill metadata invalidation event. The production parser now accepts the notification when it has no request ID, without listing or loading any additional skills. The following real account reads passed on both hosts. The existing parser regression was extended to cover this notification. The concurrent whole-suite work prevented running the unit suite in this continuation.

The two real independent grants are preserved outside the repository under their private qualification parents for a future bounded naturally-stale access trial. The operator will need to authorize any actual model turn and logout separately. No real Vigivela database, service installation or test suite was run during this qualification. The production launch policy remains disabled pending the rest of slice 5 and the integrated dual-host suite. Neither branch was pushed or merged.


## Integration with the audit trail (2026-12-22)

Rebased the local feature branch onto `origin/develop` at `b7ccd9c` after the audit trail landed. Resolved the shared-engine, login dispatch and schema/test overlaps while preserving protocol 2, peer verification, journal act handling and the audit circumstances. Codex migration is now 28, following the three audit migrations. No new RPC method name was added, so every login and logout method continues to use its existing journal kind. The selected executor is included in successful login/logout journal payloads and successive polls are deduplicated independently per agent. Old callers that omit `agent` select Claude Code.

A Codex account fingerprint is calculated with the existing machine-state HMAC key from the account name returned by the managed account probe. The name is used in memory for that calculation only. The digest is associated privately with the probe result, not exposed on the public connection result; the prepared adapter supplies it to the existing call-circumstances records. A fresh scoped probe during launch still rechecks the account before any model turn, and supplies the fingerprint for try-out records. This adds a passive look before a recorded Codex call, equivalent to the existing Claude preparation and independent of the fresh launch check. The fixed local protocol fixture that has no managed account remains able to run with a null fingerprint. Production support stays disabled.

A regression extension to the existing Codex login/quota/retry drill first failed on the integrated code because the attempt fingerprint was null. With the keyed fingerprint and preparation wired in, the same drill requires the same non-null digest for the refused and retried attempts, agent-tagged completed login/logout journal acts, and no plaintext synthetic account name in their payloads. The version 27 upgrade test also checks that a journal entry survives migration 28. The focused Linux red/green selection passed 25 tests after the fix; build and typecheck passed.

The first two-host 14-file selection passed on Linux (130 pass, 2 filesystem-case skips) and returned 131 pass, 1 fail on macOS. The failed audit unit assertion gave the initial and failed wall-look entries the identical fake timestamp while expecting chronological order. The underlying ULID's random suffix does not establish order at equal timestamps. This test now advances its existing fake clock by one millisecond before the failure entry, retaining the relationship and newest-first assertions. It adds no real delay or production change.

After the deterministic test-clock correction, the identical selection passed on both hosts: Linux 130 pass, 2 filesystem-case skips; native arm64 macOS 132 pass. No failures. These were focused tests in disposable homes with the test preload and the compiled service. No real model or account call was made in the rebase work.

An additional compatibility selection (`drill-control-token`, `drill-claude-login-exchange`, `drill-walls`) passed all 32 tests on Linux. On macOS it yielded 23 pass, 5 Linux-only skips, 4 failures using portable Bun 1.3.11. Three were the previously observed Claude exchange delays at proposal, work start, and pending try. The fourth was the SRT worker CLI error assertion: it returned `service_unavailable` for a failed private service start where the test expected `internal` with EPERM or ENOENT. All four exact failed tests were reproduced separately on an independent archived source snapshot of unmodified `origin/develop` at `b7ccd9c`, built and executed with the same portable Bun and isolated Mac environment. The baseline wall test returned the same `service_unavailable` error. The integrated native full-suite gate remains outstanding; the other branch's successful full-suite report used a different native Mac Bun environment. No compatibility assertion was loosened to obtain a pass.

The two-host live independent login grants from the preceding work were retained, with no new login, logout, model call, reset redemption or access to the owner's credentials. The new audit slice 3 will unify the broker action and audit records when the Codex branch reaches develop. Production Codex enablement and a merge remain separate gates. No push or merge was performed.

When cleaning the disposable Mac sources, two leftover terminal/CLI process pairs still named the feature and baseline scratch directory. Their executable and parent metadata were checked and only those four processes were stopped. A second scan found no matching test processes, and the disposable source directories were removed. The private qualification grants are retained.


## Production launch policy, still gated (2026-12-22)

Owner approval at 06:36, with implementation permitted from 07:07. Work started after the agreed time in the Codex feature worktree based on `e8ea7fb`. No installed executable, real login, logout, account request, model turn or reset-credit redemption is part of this slice. The production release gate is a source-level `CODEX_NATIVE_RELEASED = false`; there is no environment switch that quietly enables it. The existing offline fixture remains available exclusively through the test configuration. The native policy is wired into the service's existing selection, preparation and shutdown paths, but is not constructed when that gate is closed.

- The policy stages a copy of the resolved executable in a fresh private temporary directory, makes the copy read/execute only, and checks its exact `codex-cli 0.179.0` output through the real network-disabled SRT wall. It deletes the copy when preparation fails or the service shuts down. The owner's default and explicit Codex homes stay in the wall's hidden paths. Installed symlinks and source binaries are left alone. This qualifies the pinned standalone executable, not arbitrary launcher scripts that depend on adjacent packages. A hard service crash can leave a private executable-only scratch directory; the next service stages a fresh copy.
- Every native operation derives its network rights and inherited environment from one policy. `login` and `logout` get only `auth.openai.com`; `account` and `inference` get only `auth.openai.com` and `chatgpt.com`, including the possible managed refresh. The inference and logout routes are source-derived candidates from the existing research and have no live qualification yet. Fixtures receive an empty host list in all four cases. No API-key, wildcard, gateway or fallback destination is granted.
- On macOS the native operation checks `/private/etc/ssl/cert.pem` by metadata (a root-owned regular file without group/world write bits), adds that one read path and explicitly supplies `SSL_CERT_FILE`. The same policy applies to the CLI's login, the managed account process, the inference process and logout. No ambient CA values or API credentials are inherited, and Keychain service and write denials stay in effect.
- The existing `login.prepare` response has one additive optional Codex-specific grant for the authorized owner's CLI. There is no new RPC or journal kind. The client starts the device authorization in a separate SRT instance with an empty project view and only the candidate login, program and approved runtime grants. The service continues to hold, check and replace the candidate through the existing reservation. A cancelled or failed process cannot complete the exchange. Device authorization has the same fifteen-minute bound as the live qualifier; on interruption the scoped child is stopped and the wall is released.
- On Linux a package-manager bridge may need its wrapper's sibling program and libraries. The first independent login-wall attempt failed because the isolated single `socat` executable grant omitted that dependency. The CLI now receives only the bridge installation directory covered by the service's already-approved wall directories (narrowed to its prefix where possible). It refuses an external bridge not covered by those grants. It does not inherit the entire machine's wall read list.

### Red and green evidence

On native arm64 macOS using the official Bun 1.3.14 copied into disposable scratch, the initial six unit assertions failed against the missing policy operations, and the existing managed Codex sign-in drill failed because the old path could observe a synthetic marker in the other agent's home (1 pass, 7 fail across the two files). On the new Mac wall `existsSync` on a guessed protected marker still returned true; explicit file reads and `lstatSync` were refused. The regression checks those concrete data and metadata operations for both the owner's synthetic marker and the other managed grant, and also verifies the original marker contents remain intact. On Linux the first scoped sign-in failed at the external bridge wrapper; after reusing its approved installation directory the same drill passed. The stubbed version tests reject a wrong version and a wall without SRT, verify source bytes and mode are unchanged, and exercise a symbolic installed name. An actual offline SRT test stages a synthetic executable while its source home is hidden.

The initial Linux test/build/verification was held until the existing whole-suite process matching `bun test --timeout 30000 test/` was gone (observed at 07:17). No machine-wide Bun installation was changed. Linux used the installed Bun 1.3.11; Mac used the supported official Bun 1.3.14. The following completed on both hosts with 57 pass, zero fail (including all ten Claude login exchange compatibility drills, including the three previously failing under older Mac Bun):

```sh
bun run typecheck
bun run build
bun test --timeout 60000 test/unit/codex-launch.test.ts test/unit/codex.test.ts test/integration/drill-codex.test.ts test/contract/login-show.test.ts test/unit/login-exchange.test.ts test/integration/drill-claude-login-exchange.test.ts
```

The final cleanup-bound adjustment was then exercised again by the five-file targeted command (without the last compatibility file), with build and typecheck on both hosts. Linux and Mac each returned 47 pass, zero fail. Mac used a disposable executable alias for Bun and Node so that the actual `bun run typecheck` package script could run, rather than modifying installed tools. The independent version-only command below succeeded with the real official 0.179.0 executable on each host, confirmed the installed executable's metadata unchanged and removed the disposable staged binary. The process ran with no network in its SRT wall, an empty home and `--version` only.

```sh
bun run tasks/2026-12-21-codex-executor/native-stage-probe.ts
```

Remaining owner decisions: retain the closed source-level availability gate until the naturally stale managed refresh, real small order, and logout can be separately authorized and qualified. Prefer a bounded operator-only qualification path in an isolated service when the owner agrees to those live trials; do not add a general environment override to this release. The inference and revocation candidate host rights still need the live proof, and both machines' integrated whole suites are the owner's subsequent merge gate. No actual provider operation was performed here.
