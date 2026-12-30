# Dispatch table (slices 1 and 2, approved by the user on 2026-12-30)

| # | Task | Route | Batch | Files | Acceptance |
|---|---|---|---|---|---|
| 1 | The runtime at 0.0.84, nothing else changed | main session | main | `package.json`, `bun.lock`, `src/engine/sandbox-runtime.ts` | the wall's unit tests and drills on both machines |
| 2 | The room of a project's command on a Mac: allowed unless it does harm | main session | main | `src/engine/wall.ts`, `src/engine/sandbox-runtime.ts`, `src/engine/engine.ts`, tests | a harmful script as a drill; `drill-mac-wall`; `sandbox-runtime` |
| 3 | The same turn on Linux | main session | main | the same | the same script on Linux; `drill-walls` |
| 4 | Tools in the home directory: found, shown to the owner, copies of what a tool writes to | main session | main | the same, `src/cli/setup.ts`, `src/service/` | unit tests; one drill |
| 5 | No false green | main session | main | `src/engine/`, `src/service/doctor.ts`, `src/web/`, `src/cli/` | unit tests; one drill |

Not split: the tasks form one chain, and what the wall keeps out is judgment at every step. No worker that edits files is used.
