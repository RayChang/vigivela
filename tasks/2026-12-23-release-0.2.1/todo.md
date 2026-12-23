# Release 0.2.1: what it holds

Asked for by the user on 2026-12-23: "另外想定義一下 0.2.1 這個版本要包含哪些功能". **Agreed the same day** ("好，0.2.1 就照這四項做，用 Mac 的訂閱實測").

Aim: the check finds more, and a person is asked less. A small release: nothing new to learn or to set.

| # | What | State |
|---|---|---|
| 1 | The evaluator looks beyond the criteria | On `develop` (`bc352f6`) |
| 2 | The evaluator sees enough of a command's output | Built, `feature/evaluator-command-output`; tried live, no clear gain on sound work |
| 3 | An answer of the evaluator, the arbiter or the resolver that cannot be read is asked for once more, as the worker's is since 0.1.0 (Claude Code); before, it went to a person | Built; verifier PASS on `e9f89a7` |
| 4 | 1 and 2 tried live with Codex | Done: `tasks/2026-12-23-evaluator-command-output/todo.md` |
| 5 | `vigivela config` answers while Codex works (found by 4) | Built; verifier PASS on `22636a3` |

Left for 0.3.0, each a feature of its own: the second look by a stronger model (`tasks/2026-12-23-audit-thresholds/`), the worker's habits of writing tests (open item 31), checks and a policy drafted at `init` (10, 11), a model for each role (15). Not planned here: other model providers (12), the plugin (14, 17), an installer (20). The model API's evaluator is not tried live in this release: it costs money by key, and the notes of the release say so.

## Item 3: a role's answer asked for once more (Claude Code)

- Trigger: the run ended well with a structured answer that the service's parser refuses: the evaluator at negotiation and at both steps of a judgment, the resolver, the arbiter. One correction run, no tools, at most 300 seconds and never past the call's limit, with a renewal of its own; its usage entry ends in `:correction`.
- It decides nothing anew (`changedByCorrection`): the kind stays, and the arbiter's verdict; a failed criterion stays failed; one passes only where the first answer passed it; no finding is dropped. A criterion the first answer left out comes back as `cannot_judge`.
- An answer of a kind only the service gives (`unavailable`, `error`) is not asked for again.
- Both answers are in the kept text and way of the call (the audit trail); `vigivela status` does not show them, as it shows a worker's.
- Codex and the model API have no correction run, for the worker neither.

Written to the specification with the user's word of 2026-12-23, in *The roles at the executor boundary* after "An answer out of shape is no answer.": "Claude Code is asked once more in the same call for such an answer, in a correction run as the worker's: with no tools, for the same answer with only what the reason names corrected. It may change no kind and no verdict of the arbiter, may not lift a failed criterion or drop a finding, and may pass only what the first answer passed; otherwise the call fails."

## Item 5: `config` while Codex works

Found in the live check, in 0.2.0 too: a Codex call holds the login for its whole length, and `vigivela config` and `doctor` waited for it. After 30 seconds the client gave up and said "The service closed the connection without an answer". Now a look at the account answers with the account the running call was started with, and a client that gives up says that the service did not answer in time. Both tests fail without the fixes.

## Proposed after the live check, agreed 2026-12-23 (`tasks/2026-12-23-older-faults/`)

A fault that was in the file before the order is only noted in the report, and does not return the work; one the order brought in, or that breaks what was asked, returns it as now. For that the evaluator has to be told what the order changed. Why: with Codex the wider question returned 5 of 8 clean files where 0.2.0 returned 2, three of them with every criterion passed.

Built, verified and tried live again the same day.

## Release

The user's word, 2026-12-23: "Approve", to pushing `develop`, moving `main` and releasing 0.2.1 on GitHub. Notes: `release-notes.md`.
