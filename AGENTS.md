# Project agent instructions

This file is the single source of agent rules for this repository. `CLAUDE.md` only imports it, so edit rules here.

- Always use the `dispatch` skill when carrying out work in this project. If `RayChang/agent-skills@dispatch` is available, prefer it; otherwise, use an available `dispatch` skill. Follow its procedure to decide whether to delegate or perform the work in the main session.

## Documentation language

- Write all project documentation in English.

## Product sources

- Implementation follows `docs/vigivela-implementation-plan.md` (phase order and gates) and `docs/vigivela-implementation-spec.md` (commands, records, state rules). The product goals are in `docs/vigivela-product-definition.md` and `docs/vigivela-PRD.md`. Before writing code, read the plan section for the current phase and the spec sections it links. When code and spec disagree, raise it with the user; change the spec only with their agreement.

## Where documents live

- `docs/`: the maintained product documents above. Edit them only with the user's agreement.
- `kb/`: the knowledge base (`kb/schema.md`). `kb/raw/sources/` holds snapshots and historical documents nobody edits any more, such as the original design baseline and handoff; `kb/wiki/` holds what was learned and decided.
- `tasks/`: one folder per task with its checklist and results.
- Keep new documents in one of these folders, not in the repository root.

## Working on a task

- **Task file.** For work with three or more steps, keep `tasks/<YYYY-MM-DD-short-title>/todo.md` with the checklist (verification items included), acceptance criteria that a command or observation can prove, working notes (invariants, and each decision with its reason) and a final Results section. Results is the handoff: starting commit, commands run and their outcomes, artifacts, and every failed or pending check.
- **Re-plan.** When new information invalidates the plan, stop, update `todo.md`, then continue.
- **Thin vertical slices.** Build one user-visible behavior end to end (CLI, service, database, test) before widening it.
- **Stop the line.** On an unexpected failure, stop adding features, keep the failing command and its output, and diagnose with explicit hypotheses until the cause is known.
- **Red first.** For a bug, write the regression test, watch it go red, then fix it.
- **Scope.** Change what the task needs. Record follow-ups in `todo.md` with the path and the reason they were deferred.
- **Questions.** When blocked on a decision only the user can make, ask one targeted question with a recommended default. Otherwise proceed with the safest reading and record the assumption together with the check that would falsify it.
- **Lessons.** After a user correction or a discovered mistake, record it with the KB `capture` workflow: the failure mode, the signal that caught it, and a tripwire (test, grep or assertion) that prevents a repeat.

## Verification

- **Evidence.** Work is done when `bun run build`, `bun run typecheck` and `bun run test` pass and the relevant phase gate was observed. Report each check as command → result. Plain `bun test` skips the build, so integration tests refuse to run against a `dist/vigivela` older than `src/`. `bun run test` runs the test files side by side, one worker per core; `bun run test:serial` runs them one after another, to read one failure alone. Run one whole suite at a time on a machine: a drill looks for its processes machine-wide.
- **No silent skips.** If a check cannot run, write down why and the exact command to run later, in the task file and in the report.
- **Deterministic tests.** Tests create their own temporary state and runtime directories and use no network, model key, coding agent or real home directory. They wait for a condition with a timeout rather than a fixed sleep. Integration tests drive the built `vigivela` executable from separate processes.
- **Cost of the suite.** The whole suite runs on Linux and on a Mac before every merge, and its drills, the integration tests that start the built `vigivela`, take nearly all of its time. Show a fault in one module with a unit test, and keep drills for what a person sees end to end, one per behavior. Extend an existing test of the same behavior before adding one. No test sits out a product's delay, interval or time limit: make it settable for tests. `bun run test` ends with the time budget of `test/budget.json`, which must be green on both machines before a merge: a new test file is entered there with its measured time, and a ceiling is raised only with a `reason`. A new drill file, or a new place in one that starts a service, is entered in `test/drills.json`, and a fixed wait of a second or more is either replaced by a wait for its condition or listed there with its reason. Where the time goes: `tasks/2026-12-21-test-stock-taking/inventory.md` and `tasks/2026-12-22-test-overhaul/`.

## Code rules

- **Boundaries.** Validate every external input where it enters: CLI arguments, socket requests, executor output, project files and the database version. Inside, let types carry the invariants: discriminated unions for states and results, opaque ID types. Any `any` or `@ts-ignore` needs a comment giving the reason.
- **Public contracts.** Records with `schemaVersion` are public. Cover each shape with a contract test. Change them additively, or bump the schema version.
- **Migrations.** Forward-only and additive. A shipped migration is immutable. Preserve existing IDs, authorizations, evidence and reports.
- **Secrets.** A credential stays where its owner keeps it: the project's secrets directory (`.vigivela/secrets/`, which no executor is given), the machine's key file in the service's state directory (which no walled process is shown), a variable of the service's environment, a program the owner names, or the OS credential store. The service keeps a reference and reads the value only when it is about to use it. Logs, records, reports, fixtures and error messages carry the reference, never the value.
- **Dependencies.** Prefer Bun built-ins (`bun:sqlite`, `Bun.serve`, `bun:test`), the Node APIs Bun implements, and dependencies already in `package.json`. Before adding a package, check that it runs on Bun and inside the compiled executable: native add-ons such as `better-sqlite3` do not. Record the reason for a new dependency in the task file.

## Knowledge Base

This project maintains a knowledge base under `kb/`. Conventions, page format, and workflows (ingest / query / lint / map / capture) are defined in `kb/schema.md`. Read it before any KB operation.
