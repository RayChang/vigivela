# Offline wall proxy isolation

Owner approved the first two shared-agent implementation stages and this separate bugfix on 2026-12-21. Base `f6fb96d` (`origin/develop`). Native fixture experiments on both operating systems observed that an empty-hosts SRT wrap could open a TCP connection to its local filtering proxy. No forwarded egress bypass was observed.

## Checklist

- [x] Reproduce the negative invariant in an actual-wall regression on Ubuntu and Mac, before changing production source.
- [x] Implement an offline wall with no proxy listener/route/credentials on both operating systems; retain the existing named-host behavior and filesystem/IPC/process restrictions.
- [x] Verify focused tests and scoped integration. Do not run the full Mac suite or touch another worktree (owner instruction).
- [x] Record results and the remaining merge gates.

## Acceptance

The actual-wall regression shows that a wrap requesting no hosts cannot connect to the HTTP or SOCKS proxy endpoints, including IPv4 and IPv6 loopback, and receives no proxy credentials/options. A wrap with named hosts from the same initialized engine can still connect to the proxy and use existing network policy. Preserve existing wall tests and named-host integration drill, and adjust the no-host drill to expect absence of a route.


## Results

Starting commit `f6fb96d`, independent branch `bugfix/offline-wall-proxy`. The code graph excludes the worktree; verified the source and pinned SRT 0.0.83 directly. Main session, sequential red/fix/verify, no dispatched workers.

- Red on Ubuntu: new actual-wall regression observed all four HTTP/SOCKS IPv4/IPv6 loopback connections accepted and proxy variables present. Red on native Apple Silicon Mac: the IPv4 mux listener accepted a connection and proxy variables were present. Both runs exited 1 on the negative assertion, with the named-host positive control passing.
- Linux fix: preserve the SRT-generated filesystem and namespace arguments, parse their option/value shape fail-closed, omit bridge socket mounts, mask known bridge paths, omit proxy environment variables, and invoke the project's same embedded seccomp helper directly with nested user namespaces disabled. The offline wrapper therefore never starts the local socat relays. Named-host wrapping is unchanged.
- Darwin fix: exact matching deny rules for both reported proxy ports in addition to broad network denials, and removal of proxy environment, SSH proxy configuration and Java injection. Existing Mac supervisor, lifeline, file and credential rules remain in use. Both hosts use the same empty-hosts behavior.
- Green on both hosts: the exact regression passed after the fix, with the named-host control available and the offline ports refused; the final refactored regression was repeated on both hosts. Structural unit cases also check the Linux argument boundaries, failure on unknown/truncated forms, and deduplicated exact Darwin deny rules.
- Ubuntu: `bun run typecheck` passed after correcting the local TypeScript narrowing in the new argument parser; `bun run build` passed. `bun test test/unit/sandbox-runtime.test.ts test/unit/wall.test.ts` → 54 pass, 1 Mac-only skip, 0 fail. `bun test --timeout 30000 test/integration/drill-sandbox-runtime.test.ts` → 6 pass, 0 fail, including the named host, blocked unknown host and offline no-route cases. The original native Ubuntu peer-wall fixture was replayed with the fixed source: the raw HTTP proxy port was refused, the official Codex 0.179.0 mock-provider dynamic-tool turn and separate command still passed, and stopping one sibling left the other alive.
- Mac: same two unit files copied with their dependencies into a disposable directory under SSH, using a SHA-256-verified portable Bun 1.3.11; 46 pass, 9 Linux-only skips, 0 fail. One initial copied test run lacked a transitive source file; adding the omitted file resolved the harness error. An isolated native build and the focused `drill-sandbox-runtime` named-host/offline test passed (1 pass, 0 fail). The first integration attempt used a temporary path longer than the Mac socket limit and failed before service startup; rerunning in a short disposable /tmp directory passed.
- No whole suite was run on either host, and no existing Mac worktree or agent touched. No real credential, model, sign-in, logout or external provider request was used. Full merge gates remain `bun run build`, `bun run typecheck`, `bun run test` on both systems, with the user-authorized merge and push scan. The maintained specification remains for a coordinated update; its proxy environment sentence should apply only to processes that ask for hosts.
- User-approved open item 32 records the independent bugfix and the pending merge gate.
