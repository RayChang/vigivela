# Release 0.2.1: what it holds (proposal)

Asked for by the user on 2026-12-23: "另外想定義一下 0.2.1 這個版本要包含哪些功能". **Not agreed yet.**

Aim: the check finds more, and a person is asked less. A small release: nothing new to learn or to set.

| # | What | State |
|---|---|---|
| 1 | The evaluator looks beyond the criteria | On `develop` (`bc352f6`) |
| 2 | The evaluator sees enough of a command's output | Built, `feature/evaluator-command-output`; to be tried live |
| 3 | An answer of the evaluator, the arbiter or the resolver that cannot be read is asked for once more, as the worker's is since 0.1.0 (Claude Code); today it goes to a person | To build |
| 4 | 1 and 2 tried live with Codex | To do |

Left for 0.3.0, each a feature of its own: the second look by a stronger model (`tasks/2026-12-23-audit-thresholds/`), the worker's habits of writing tests (open item 31), checks and a policy drafted at `init` (10, 11), a model for each role (15). Not planned here: other model providers (12), the plugin (14, 17), an installer (20). The model API's evaluator is not tried live in this release: it costs money by key, and the notes of the release say so.
