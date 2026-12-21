# Dispatch decision

| # | Task | Route | Tier/model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Pinned app-server protocol and adapter | Main | Current | Current | main | executor/codex*, shared protocol and brief contracts | codex unit tests, typecheck |
| 2 | Stand-in order via service | Main | Current | Current | main | service executor selection, test helpers, drill-codex | compiled CLI drill |
| 3 | Private account lifecycle | Main | Current | Current | main | executor, service, CLI, store login and quota paths | focused login/limit tests |
| 4 | Both OSes | Main | Current | Current | main | task records | focused verification on both hosts |
| 5 | Descriptor-rooted view reading, listing and copying | Main | Current | Current | main | engine/projectview, engine/engine, engine/workcopy, new descriptor helper, existing view and broker tests | typecheck and build, view and broker drills on Linux and macOS |
| 6 | Prepare account-only qualification | Main | Current | Current | main | task-local account qualification harness | help and missing-grant guard on Linux and macOS |
| 7 | Owner-approved live independent login and passive account qualification | Main | Current | Current | main | task-local account harness, Codex protocol notification and existing regression, task record | native device login and repeated account-only read on both hosts, with no model turns or reset redemption |
| 8 | Rebase audit integration | Main | Current | Current | main | shared engine, service dispatch, migration 28, audit account fingerprint and existing tests | build, typecheck, focused database, journal, Codex, broker and Claude compatibility selections on both hosts |
| 9 | Production launch policy, with native availability gated | Main | Current | Current | main | executor/codex-launch, service/codex-account and server, CLI login, additive prepare contract and focused tests | red-first policy and protected sign-in marker tests, offline native executable proof, build/typecheck and two-host focused drills |

Tasks form a dependency chain. The main session runs the acceptance checks; no editing worker is dispatched.
