# Dispatch decision

| # | Task | Route | Tier/model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Pinned app-server protocol and adapter | Main | Current | Current | main | executor/codex*, shared protocol and brief contracts | codex unit tests, typecheck |
| 2 | Stand-in order via service | Main | Current | Current | main | service executor selection, test helpers, drill-codex | compiled CLI drill |
| 3 | Private account lifecycle | Main | Current | Current | main | executor, service, CLI, store login and quota paths | focused login/limit tests |
| 4 | Both OSes | Main | Current | Current | main | task records | focused verification on both hosts |

Tasks form a dependency chain. The main session runs the acceptance checks; no editing worker is dispatched.
