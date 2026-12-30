# The worker runs commands that make files (0.8.4)

Design: `design.md`. Trials: `trials/results.md`. Branch `feature/worker-makes-files`, from `f43cae6`.

- [x] The intent, agreed by the user (2026-12-30)
- [x] Trials behind the wall on Linux and on the Mac
- [x] The design, read against the code by someone who did not write it
- [x] Trial on a Mac with four kinds of rules opened, by the user's word (`trials/parity-on-a-mac.md`)
- [x] Trial that starts from "allowed unless it does harm" (the runtime's 0.0.84), by the user's word
- [x] The design rewritten on that ground (Part P)
- [x] The code of slices 1 and 2 read against the design by someone who did not write it: five findings, all put right
- [ ] The user's word on the openings of P8
- [ ] The user's word on the design and on "on by default"
- [x] The user's word on building slices 1 and 2 on this branch
- [ ] Slice 1, the ground
  - [x] The open room of a project's command on a Mac and on Linux (`src/engine/command-room.ts`), with a harmful script and an ordinary one as tests
  - [x] Closed in both rooms on a Mac: other programs' list, arguments and open files
  - [x] A command that needs no random port starts without the 5 s
  - [x] Tools in the home directory (P3): found, asked about once, their logins hidden, a copy for those that write into themselves (on a Mac)
  - [x] Languages, a browser and both agents' programs behind the finished rules (Results)
  - [ ] Gradle, Dart and Flutter on Linux: their directory is read-only there (P3)
- [x] Slice 2, no false green
  - [x] What came of trying the checks is kept; `doctor`, the report, the request, the page and the sentence that offers a result say when tests did not run
  - [x] A pass without a test, and a check that fails now and then, are no result
  - [x] The wording for the specification (`spec-wording.md`)
  - [x] The user's word on it (2026-12-30); it is in the specification
- [ ] Slice 5, end-to-end tests (P5), before slices 3 and 4 by the user's word of 2026-12-30
  - [x] 5.1 An accepted check with `"outside": true` runs at the review, outside the wall, after every other check has passed; no agent, no replay of a known-bad case and no trial of the evaluator can start it
  - [x] 5.2 `init`, `checks find` and the page find such tests (settings of the known tools, CI, scripts with `e2e` in the name, sub-projects), try them behind the wall first, and ask only about those that do not pass there, with no as the proposed answer; after a yes they are tried once outside. The finder was held against some twenty public projects in several languages by reading them (nothing of them was run): it now leaves out what tests a deployed site and what only gets something ready
  - [x] 5.3 "It did not run" is told apart from "it failed": where it failed twice, it is run once more on the files from before the order. It fails there too: the owner is asked, with what the output names (a port taken, a browser or a database missing). It passes there: the worker is told. A changed script, setting or named file is shown to a person before the command runs (cause `check_changed`), and their retry counts for that very change
  - [x] 5.4 The wording for the specification, agreed by the user and written in (`spec-wording-e2e.md`)
  - [x] 5.5 P5a: a browser for the evaluator where the project has no such tests: page, browser and chrome-devtools-mcp behind one wall; for Claude Code, Codex CLI and the model API; `doctor` says what is missing
  - [x] 5.6 The whole way with a real model through Vigivela, on the user's word: ten orders, among them a page with a login and several pages, and two that try to talk the evaluator into a pass (`live/results.md`). The five wrong results were sent back
  - [ ] 5.7 Pictures of the steps for the owner on the page of an order
- [ ] Slices 3, 4 and 6 (see the design, "Order of work")

## After the release: 0.8.4 on a real project on a Mac (2026-12-30)

The owner's first `vigivela checks find` there failed in ten of eleven checks. Two faults, both of the wall, released as 0.8.5 on the user's word ("approve", 2026-12-30):

- [x] `bun run` ended with `CouldntReadCurrentDirectory` (`01a5425`). Reproduced with a small project in a hidden state directory; the room's test went red with the same words before the change
- [x] Turborepo wrote to the project's own checkout (`01f8da2`)
- [x] The whole of `vigivela checks find` on a copy of that project, through the built program with a state directory of its own: what passes outside the wall passes behind it. What is left is the project's: a test that depends on the version of Bun, and two that need a database
- [x] The whole suite on both machines with both changes. Linux at `01f8da2`: exit 0, 1920 pass, 27 skipped, 0 fail, 317.2 s of 350.7 s. Mac at `1b816d6`: 1896 pass, 51 skipped, 0 fail, 138 s of 156.3 s; red for time alone, as at 0.8.4. A run before it had one failure there: a drill that expected the old answer of a directory above a run's files, word for word
- [x] The user's word: the release, with those ceilings, and one more variable in the specification's sentence on a command's environment (Acceptance and observation)

Follow-ups, not begun:

- `outsideEnvironment` (`src/engine/outside.ts`): outside the wall Turborepo still writes to the owner's checkout.
- `test:db` needs a database as an end-to-end test does, and is not offered to run outside: only what is found as an end-to-end test is.
- When every check fails with the same words, `checks find` could say so once and stop asking for an order for each.
- A trial of a check has ten minutes. An end-to-end suite of a real project takes about nineteen.

## Results (2026-12-30)

**Released as 0.8.4 on the user's word ("approve 發佈 0.8.4"): slices 1, 2 and 5 but for 5.7.** The whole suite at `ec27468`, the last change before the version was entered:

- Linux: exit 0, 1920 pass, 27 skipped, 0 fail, 306.9 s of 350.7 s.
- Mac, one commit of a test earlier (`99fc1b2`): 1896 pass, 51 skipped, 0 fail, 145 s of 156.3 s. It ends red for time alone: eight files are over their own ceilings (`repository`, `remote`, `command-room`, and the drills `deliver-by-itself`, `order-request`, `order-branch`, `series`, `place-order`), the same on a quiet machine. The user was told and had it released so. Four of them run alone took what their growth explains; why they take 1.4 to 1.8 times that beside the others is open.

What made Linux slow was no test: 1,202 processes that earlier runs had left (`4e70daa`). 351 s with them, 302 s without.

**Not tried:** an end-to-end test of a real project outside the wall through Vigivela; the browser with Codex, with a model API, or on a Mac with a real model; a page that needs a database.

**Earlier the same day:**

**The whole suite with 5.1 to 5.5 and 0.8.3 merged (2026-12-30).** Linux: 1919 pass, 26 skipped, 0 fail, 355.5 s, 5 s over the ceiling of the whole run (a warning; not measured again). Mac: 1895 pass, 50 skipped, 0 fail, 130 s. It ends red there as before the change: `drill-order-branch`, `drill-series`, `repository` and the one test of `drill-find-checks` are over their own ceilings. The new files were entered in the budget after that run, and the assertion on the briefs in `model-api.test.ts` was run by itself.

**The whole suite after slices 1 and 2.** Linux: 1853 pass, 26 skipped, 0 fail, 340 s, within the time budget. Mac: 1829 pass, 50 skipped, 0 fail, 129 s, the whole run within its budget. Four files (`drill-order-branch`, `drill-order-request`, `drill-series`, `repository`) and one test of `drill-find-checks` are over their own ceilings there, so `bun run test` ends red on that Mac. The code before this change (`f43cae6`), run the same way on the same day, is over at the same five, by the same seconds. Their ceilings are left as they are.

**Languages, on a Mac, by the product's own wall and finder of tools, with the final rules.** Each is a small sample project.

| Passed | Did not |
|---|---|
| Go, Rust, Dart, Flutter, Kotlin with Gradle, Python (two), Ruby, Node, Deno, pnpm, Bun | C with a path in `/tmp` written into it, uv, Swift: they wait for the user's word on P8 |
| Expo: unit test, web, iOS and Android bundles, a page in a browser without a window | |

Not tried: a simulator or emulator, Xcode, a database, Java with Maven, and the languages on Linux beyond the tests of the suite.

**Agents.** Claude Code and Codex start behind the new wall on both machines. Only their version was asked; no order was worked by a real agent with it.

**What a reader who had not written it found** is in the design ("Found by a reader"); the lessons are in the knowledge base (`mac-wall`, `checks-behind-the-wall`).

**Known and left.**

- A server that a command starts on every address can be reached from the local network on a Mac whose firewall is off.
- Shared memory stays open in the open room on a Mac.
- On Linux a socket file that another program makes while a command runs is not covered.
- Gradle, Dart and Flutter that lie in the owner's home write into themselves, which Linux does not allow them yet.
- A worker's own run of a check (`run_check`) that fails without the ports and passes with them is told as passed; the review tells the two apart.

## Working notes

- The version is 0.8.4. The user wanted it in the 0.8 line, before "Easy to install" (0.9.0), and said "0.8.1", which had been released that same day. It was 0.8.3 until the user gave that number to the project settings page on 2026-12-30.
- The user's own Mac shows the wall no directory of its own (`wall_directories` is not set there, read on 2026-12-30), so a tool written for `node` will not be found there until it is listed (design, D3).
- **Read against the code on 2026-12-30: 14 findings on the first draft, all taken.** The heaviest: commands in the worker's own copy could leave something that the agent's program runs inside its wall, which has the login and the network. Hence the second copy (A2, A3), which also settles by-products, checks that pass on them, and who wrote a file.
- **Read a second time after the rewrite: 8 findings, all taken.** The heaviest: the service itself, outside every wall, writes into a copy that a command may have filled with links (A3, "hostile ground"). These last corrections were not read again by another; slice 1 is to be checked against them.
- Found on the way, in the product as it is: a `.git` below the root is not kept out of an import (B2).
