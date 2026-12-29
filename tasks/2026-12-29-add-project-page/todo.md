# 0.8.1: four faults of the page that adds a project

Told by the user on 2026-12-29, an hour after 0.8.0, while adding a project on a Mac. Branch `bugfix/add-project-page` from `a2467f8` (0.8.0).

- [x] 1. The button "Cancel" looked chipped: the ground under the main button, which stays in sight in a low window, covered its upper edge. That ground is as wide as the gap now
- [x] 2. The main line is chosen from the branches of this machine and no longer typed. The list is also there where no main line was found, which was a dead end on the page
- [x] 3. `gh` was logged in and the page said it was not. The service had been started over SSH, and a Mac shuts the keychain to what is started there. `gh auth status` then says "The token in default is invalid"; a token that was read and refused is named by its place. The page and `init` say what it is and how to start the service again
- [x] 4. The command that starts the project's page is looked for in the packages of the project too (`workspaces`, `pnpm-workspace.yaml`, else the folders directly in it). One is proposed where only one serves a page, as far as its script tells; all are there to choose from
- [x] Looked at in a browser: dark and light, a low window, 390 px wide, a chosen branch, no main line, no command found
- [x] A fresh `dispatch-verifier`: FAIL at `784a325`. Put right: a page proposed for a package that is only compiled; folder names that a shell or a terminal takes for something else; patterns are held against the path of the `package.json`, as npm and pnpm do; a chosen branch that has no answer or cannot be used shuts "Add"; branch names the service does not take are not listed; words that said more than was looked at
- [x] A second fresh `dispatch-verifier`: PASS at `29bea3b`, with remarks. Three put right afterwards: programs that only build or prepare are proposed for none of the names, Storybook is no page of the project, and the words about the keychain say "most likely" and give the way to log in again
- [x] `bun run build`, `bun run typecheck` and `bun run test` on Linux, at `38e385d`: green
- [ ] The same on the Mac: no test fails, the time budget is red (Results)
- [x] The release, on the user's word ("go", 2026-12-30), given with the red time budget of the Mac and its comparison before them: develop, main, tag v0.8.1, both machines

Acceptance: `bun run typecheck`; `bun test test/unit/adding.test.ts test/unit/web-adding.test.ts test/unit/new-repository.test.ts`; `bun test --timeout 60000 test/integration/dashboard.test.ts test/integration/init.test.ts`

## Open items

- What serves a page is read from the script (`SERVES` in `src/project/page.ts`). A program that is not on that list is not proposed, only listed. A package that is a symbolic link is not looked at.
- The list of branches, the shut "Add" and the look of "Cancel" were looked at in a browser and have no test on a drawn page; what decides them has unit tests.
- Only `init` and the page that adds a project say that a login cannot be read. An order whose request is made with `gh`, or pushed with a password from the keychain, still stops with what the program says, which reads as "not logged in". The service could say at its start, or in `doctor`, that it was started over SSH on a Mac.
- `glab` keeps its token in its settings by default. Where it was told to use the keychain, it is still taken for not logged in.

## Results

Start `a2467f8`, code at `38e385d`.

- Linux, `bun run test`: 1,801 pass, 25 skip, 0 fail, 330.36 s of 350.7 s, budget green; conformance same as MemorySaver.
- Mac, `bun run test`, twice: 1,776 pass, 50 skip, 0 fail each time, 146.01 s and 146.48 s of 156.3 s. **The budget is red both times**: seven, then six files over their ceilings, nearly all of them files that call git a lot. The machine was in use and indexing files.
- Whether the change made them slow, tried on the same Mac, 0.8.0 and this branch in turn, two rounds: `repository.test.ts` 18.1 and 18.2 s against 18.0 and 18.3 s; `init.test.ts` 10.8 and 9.6 against 10.4 and 9.6; `drill-order-branch.test.ts` 17.7 and 17.8 against 17.7 and 18.0. The same, so the machine is slower than when the ceilings were measured. No ceiling was raised. The other files over their ceilings were not compared.
- Not verified by a second party: the last commit of the code (`38e385d`), made after the second verification.
