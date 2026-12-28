# /cove of the design

Started by the user on 2026-12-29, on `design.md` at `2196b97`. Ten questions about the world outside went to ten verifiers that could only search the web and saw the question and not the design. The statements of reasoning were gone through in the main session; two of them could be tried and were. Statements about this repository's own code and trials cannot be looked up on the web; they were checked twice before (`review.md`).

## Verification Summary

- Checked: 17 | Confirmed: 6 | Corrected: 7 | Uncertain: 4
- Skipped (NOT verified here): which package manager a lock file stands for; how GitLab marks a job that may fail; the usual commands for `pyproject.toml`, `go.mod` and `Cargo.toml`; `Bun.YAML`; the numbers of the trials; the statements about this repository's code, but for the two tried.

| | Statement | Result | Confidence |
|---|---|---|---|
| D1 | A step has a directory of its own and becomes `sh -c "cd …"`; its lines belong together | Corrected: the directory can be set at three levels, and the CI runs `bash` [1] | High |
| D2 | What the CI runs can be read from the steps | Corrected: steps can stand in other files, and `continue-on-error` lets one fail [1, 2] | Medium |
| D3 | The same holds for GitLab CI | Corrected: `before_script` and `script` are one script; parts can come from included files [3] | High, for files low to medium |
| D4 | `fnm` puts a link on the `PATH` that belongs to one terminal and can be gone when that is closed | Uncertain: the link is confirmed, its end is not [4]. Worded so | Medium, low |
| D5 | `--fix`, `--write`, `--apply` and `cargo fmt` are what rewrites files | Corrected: `go fmt`, `ruff format`, `black` and `isort` do too when given nothing else [5] | Medium, partly implied by the documents |
| D6 | `wrangler deploy --dry-run` deploys nothing, and wants Node 22 | Confirmed; whether it uses the network is not documented [11] | Medium |
| D7 | Type checks write files | Confirmed for incremental projects, even with `--noEmit` [7] | Medium |
| D8 | A command can pass without testing anything | Confirmed, and made exact: `go test` passes, pytest, Vitest and Jest fail [6]. Tried here: `bun test` ends with 1 (1.3.11 and 1.4.5), `node --test` with 0 (20 and 24). `cargo test`: nothing found that says it | High for pytest and Jest, else medium |
| D9 | Targets stand in `Makefile` and `justfile` | Corrected: more names, and files that are included or imported [8, 9] | High, medium |
| D10 | A changed check shows in the text of its script | Corrected: npm, pnpm, Yarn 1 and Bun run `pre…` and `post…` scripts by themselves [10] | Medium |
| S1 | One yes before the trying covers the accepting | Nothing against it | |
| S2 | `"."` costs machine time and no tokens | Caveat: a check that fails sends the order back, and that costs tokens | |
| S3 | Five times the time it took is limit enough | Caveat: an assumption; the times were taken on a machine at work | |
| S4 | Nothing leaves the machine while trying | Caveat: a command can read what git ignores, such as `.env`, as every check can today. It has no network to send it over | |
| S5 | The repair order can name a check without `appliesTo` | Nothing against it | |
| S6 | Comparing one script's text is enough | **Wrong, tried:** `test` stays, `test:unit` that it calls is emptied, and the check passes | |
| S7 | The slices and their order hold | Nothing against it | |

Found on the way and tried (`trials/named.ts`): the word `test` in `bun run test` is taken for a path, so an order that delivers the directory `test` goes to a person.

## Corrections

- `sh -c "cd '<directory>' && …"` → `bash -c`, for a directory set at the step, the job or the workflow (basis: [1])
- A step of several commands is left out → each is taken where all are checks by themselves; steps that may fail are left out, steps in other files are listed (basis: [1], [2], [3])
- Rewriting is told by `--fix`, `--write`, `--apply`, `cargo fmt` → every formatter that is not told to check (basis: [5])
- `Makefile`, `justfile` → the names in their order; what they include is not followed (basis: [8], [9])
- Compare the text of the one script → compare all `scripts`, and the make and just files (basis: [10], and the run of S6)
- "can be gone when that is closed" → "nothing found says how long it stays" (basis: [4])
- "machine time and no tokens" → "machine time, and tokens only where it fails" (S2)

## Sources

[1] https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax
[2] https://docs.github.com/en/actions/sharing-automations/creating-actions/about-custom-actions, https://docs.github.com/en/actions/reference/workflows-and-actions/metadata-syntax, and `continue-on-error` in [1]
[3] https://docs.gitlab.com/ci/yaml/, https://docs.gitlab.com/ee/ci/yaml/script.html, https://docs.gitlab.com/ci/yaml/yaml_optimization/
[4] https://docs.rs/crate/fnm/1.35.0/source/src/commands/env.rs, https://github.com/Schniz/fnm/issues/1163
[5] https://raw.githubusercontent.com/rust-lang/rustfmt/master/README.md (for `cargo fmt` implied), https://pkg.go.dev/cmd/gofmt, https://pkg.go.dev/cmd/go, https://docs.astral.sh/ruff/formatter/, https://black.readthedocs.io/en/stable/usage_and_configuration/the_basics.html, https://isort.readthedocs.io/en/latest/configuration/options.html (implied), https://prettier.io/docs/cli
[6] https://docs.pytest.org/en/9.0.x/reference/exit-codes.html, https://main.vitest.dev/config/passwithnotests, https://github.com/facebook/jest/blob/38583459d910046ea13d54f4b8200de7f956ca16/packages/jest-core/src/getNoTestFound.ts, https://go.googlesource.com/go.git/+/328cf2e8b2e8ebfd9a2b16064be123dd22897ea1/src/cmd/go/testdata/script/test_no_tests.txt
[7] https://www.typescriptlang.org/tsconfig/#noEmit, https://www.typescriptlang.org/tsconfig/tsBuildInfoFile.html, https://github.com/microsoft/TypeScript/issues/44305
[8] https://www.gnu.org/software/make/manual/html_node/Makefile-Names.html, https://www.gnu.org/software/make/manual/html_node/Include.html
[9] https://raw.githubusercontent.com/casey/just/master/README.md
[10] https://docs.npmjs.com/cli/v10/using-npm/scripts, https://pnpm.io/settings/other, https://classic.yarnpkg.com/en/docs/cli/run/, https://www.yarnpkg.com/advanced/lifecycle-scripts, https://bun.com/docs/cli/run
[11] https://developers.cloudflare.com/workers/wrangler/commands/workers/, https://codeberg.org/ConsentTheater/website/pulls/12 (quotes the release notes of Wrangler 4.87.0)

## Revised Response

The design as corrected is `design.md`; numbers in brackets there are these sources.
