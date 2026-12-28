# Trials of 2026-12-29

On the Linux server (4 cores), with Bun 1.4.5 for the trial's own code and the `PATH` a service there has (Bun 1.3.11) for the commands. The projects are real ones of the owner's, described in general words. Machine load was 3 to 6 while these ran, so the times are upper values.

## Finding (`find.ts`, reads files only)

14 projects: 10 JavaScript or TypeScript (Bun, npm, pnpm), 3 Python (one of them with a `Makefile` too) and 1 with only a `Makefile`. In every one at least one command was found. With the rule of what is tried first:

| Project | Has a CI that checks | Tried first | Kept for later | Left out |
|---|---|---|---|---|
| A, monorepo, Bun | yes | 9 | 1 | 0 |
| B, web application, Bun | yes | 5 | 4 | 3 |
| C, Python | yes | 2 | 1 | 1 |
| D, this repository | no | 3 | 2 | 0 |
| E to N, ten more | 4 of them | 1 to 3 each | 0 to 2 each | 0 to 2 each |

The first version of the finder also left out what had a word such as "release" or "migrate" inside the script. That threw out the lint of project A, which only names a directory. A script named `build` in the same project runs `wrangler deploy --dry-run`. So words inside a script are not used any more, only what makes a command never end, rewrite files, or unable to fail.

In the CI files, `env` of a step and `services` of a job marked two commands, for `NODE_ENV` and `FORCE_COLOR`, which by their names set a mode and the colours (neither command was run without them), and not the one that needs a database.

After the second check and `/cove` (`review.md`, `cove.md`) the finder no longer takes a step of the CI apart where that would change its meaning, leaves out what the CI lets fail and formatters that are not told to check, and lists steps that stand in other files; such lines about other files are not counted in the table. Its `bash -c` form was tried with two commands of project A, and both passed. The table is of that version; the lists of A and B did not change, and C lost a second form of its tests that stands in a step of two commands.

## Trying (`try.ts`, behind the real wall)

**Project A**, whose four checks were set by hand on 2026-12-25 (`lint`, `unit`, the type check of the web part, the tests of the web part):

| Command | Read-only | In a copy it may write to |
|---|---|---|
| lint | passed, 1.6 s | |
| type check of everything (contains the one set by hand) | failed, writes | passed, 64 s |
| unit tests | passed, 6.7 s | |
| tests of the web part | passed, 79.5 s | |
| four of a smaller part: types, tests, check, build | three passed, 16 s, 1.5 s, 0.8 s; the build failed, writes | the build passed, 1.4 s |
| database tests | failed: `TEST_DATABASE_URL is required` | the same |
| build of everything | failed, writes | failed: the tool wants Node 22, found 20 |

8 of 10 pass, and the four set by hand are among them.

**Why the build found Node 20.** The owner's Node 24 lies in the home directory (`fnm`), which the wall does not show, so the system's was taken. The build of that part alone, three ways:

| | Result |
|---|---|
| The owner's directory neither shown nor on the `PATH` by its real name | Node 20, failed |
| Shown, and on the `PATH` through a link, as `fnm` puts it there | Node 20, failed |
| Shown, and on the `PATH` by its real name | passed, 3.2 s |

**Project B**, first in a copy of the owner's directory as it lies, then in a tree made as an order's is (`tree.ts`: a fresh clone and `copyIgnored`; 93,032 files, 2.2 GB, 13.4 s):

| Command | Owner's directory | An order's tree |
|---|---|---|
| lint | passed, 72 s | passed, 24 s |
| type check | passed in a copy, 7 s | not run again |
| format check | failed, 85 files, most of them caches | failed, 1 file: the owner's private agent settings, which git ignores |
| tests | failed at once: old worktrees inside the project are taken for its tests | run, 269 s: 2 of 1,157 failed, see below |
| integration tests | failed at once, the same | passed in a copy, 23 s |
| build | failed: it fetches a font from the network | not run again |

The whole test run of project B, given 560 s: 269 s in a copy, **2 of 1,157 tests failed**, in one file. The same two fail in that file outside the wall, so this is a fault of the project's own: they schedule something for June 2026, a date that has passed. Under the rule of this design the whole run is no gate then; of its parts, tried because nothing of the kind passed, the integration tests pass. The unit and the contract tests were cut off at 90 s and not measured to the end; the contract tests hold the two that fail.

**Project C**: nothing started. `pytest` and `ruff` are neither on the `PATH` nor in the project's `.venv`.

**Project D and the others:** not run.

## Rewriting what a check runs (`protected.ts`)

With an accepted check `bun run lint`, an order that delivers `package.json` is not told to rest on anything (`restedOn` is empty), and writing `package.json` is not refused (`writeRefusal` is null). The same trial shows that `"."` is refused as a path of `appliesTo` today.

An emptied script that another one calls (`"test": "bun run test:unit"`, and `"test:unit"` changed from `exit 1` to `true`): the text of `test` is the same, and `bun run test` ends with 1 before and 0 after.

## A script named like a directory (`named.ts`)

With the accepted check `bun run test`, an order that delivers the directory `test` "rests on" it (`restedOn`: "the command of the check tests names it"), which sends the draft to a person. A file in that directory does not, nor does a command inside `bash -c`. The same with `pytest tests` and the directory `tests`, where the word really is a path.

## Where there are no tests

In a directory with an empty `package.json`: `bun test` ends with 1 (1.3.11 and 1.4.5), `node --test` with 0 (20.20.2 and 24.22.1, "tests 0").

## Run outside the wall, to compare

Two things, both in copies: the build of one part of project A, which is a `--dry-run`, and the tests of project B (the unit tests, which stopped at once, and the one file with the two failures). Those tests use a local database that the test tool makes for itself, and the copy holds no connection setting.

## By hand, with the finished program (2026-12-29)

`vigivela init` in a terminal, on copies of three real projects and with a state directory of its own; each question answered with Enter.

- **Project C, Python:** found 3, tried 3, and said of each that its program is not installed, which is so on this machine. Nothing was accepted.
- **Project B, web application:** broken off once with Ctrl-C in the middle: nothing saved, no tree left. Run to the end, 4 of 9 passed and were accepted: the lint, the type check (in a copy), and the unit and the integration tests, which were tried because the whole of the tests had 2 failures of 1157. The build wants a font from the network. The format check fails on one ignored private file of the owner's (open items). For five failures the other Node behind the wall was named as what may be the reason, with the command that shows the own one.
- **Project A, monorepo:** 8 of 9 passed and were accepted, in about 3 minutes: the four that an agent had set by hand for this project on 2026-12-25 are among them (the type check in a wider form), and four that the CI runs for a smaller part. The database tests failed: they want a database.
- **On a Mac**, a small copy of this repository: the build passed in a copy and was accepted, a test that failed was offered for an order, a missing program was named. `git`, `make` and `python3` of the system failed there, because the wall does not show Apple's tools; it was taken for a fault of the project, and is told as what it is since `85e79e1`. With `/Library/Developer/CommandLineTools` shown all three run.
- Twice on the Mac a command stood still: the computer slept. With `caffeinate -is` it did not come again.
