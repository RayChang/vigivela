---
title: Checks behind the wall lessons
summary: Pitfalls found where a project's checks are found, tried and told of behind the wall, each with its signal and a tripwire.
category: lessons
tags: [lessons, verification, wall, macos]
status: seedling
sources: [tasks/2026-12-28-order-small-faults/todo.md, tasks/2026-12-28-real-order-followups/todo.md, tasks/2026-12-29-find-project-checks/todo.md, tasks/2026-12-30-worker-makes-files/design.md]
created: 2026-12-30
updated: 2026-12-30
---

# Checks behind the wall lessons

Each entry gives the failure mode, the signal that caught it, and the tripwire against a repeat. The sources are the task files named in the frontmatter.

## A text made from an output was kept, and handed on later

- **Failure mode.** The reason why a result came back was stored with the output of its checks. When the owner then accepted a check that hides a path, the next attempt was still given the kept text, hidden words included. The rule "the output stays with the service" was kept for new texts only.
- **Signal.** A fresh verifier, before the release of 0.6.1.
- **Tripwire.** `withoutOutput` (`src/engine/sent-back.ts`) makes the reason anew from its review; `test/unit/holdout.test.ts`, "a kept reason is told without any output once a check hides a path". Whoever stores a text made from an output has to do the same. Known and left: an approach that a resolver gave before could quote an output.

## The complaint of another program was read as the check's own

- **Failure mode.** A failed check whose output speaks of a refused write gets a note that it may need `"writes": true`. On a Mac `git` says at every run behind the wall that it could not write a cache of its own (`xcrun_db`), so every failing check with `git` in it got the note.
- **Signal.** The first whole run on the Mac; Linux has no such line.
- **Tripwire.** `readOnlyNote` (`src/engine/checks.ts`) passes over that line and looks for other words on each system; `test/unit/command-verdict.test.ts`, "a write that was refused is told of only where the output speaks of one".

## The wall hides Apple's own command line tools

- **Failure mode.** On a Mac the wall does not show `/Library/Developer/CommandLineTools`, so the system's `git`, `make` and `python3` fail in every check. The trying of found checks took that for a fault of the project and offered an order to repair it.
- **Signal.** A trial on the Mac before 0.7.0.
- **Tripwire.** `src/engine/why-failed.ts` tells a program the wall does not show from a fault of the project and names `vigivela setup --wall-dir`. Whether the wall shows that directory by itself is the user's to decide (`tasks/open-items.md`, "From the design of 0.7.0").

## A directory of the `PATH` was a link made for one terminal

- **Failure mode.** A version manager puts a link on the `PATH` that lasts as long as its terminal. The wall did not show where it leads, so a check silently ran with the system's program in place of the owner's.
- **Signal.** A trial of the finder on real projects.
- **Tripwire.** `whereDirsLead` looks the links up when the service starts, and `pathBehind` names the real directory (`src/engine/wall.ts`); `test/unit/wall.test.ts`, "a directory of the PATH that is a link to one the wall shows is named where it is".

## A command that passes whatever it finds

- **Failure mode.** `lint || echo done`, a test told to accept what it sees (`-u`, `--updateSnapshot`), a formatter that rewrites instead of checking: each passes at the trying and would have become a gate that proves nothing.
- **Signal.** A fresh verifier found the swallowed failure and the accepted snapshot.
- **Tripwire.** `src/project/find-checks.ts` leaves them out; `test/unit/find-checks.test.ts`, "a script whose end is not that of the check is no check, whatever it is called". Still open: a command that rewrites from inside a script the finder cannot tell by its words.

## The name of a script was taken for a path

- **Failure mode.** In `bun run test` the word `test` names a script. An order that delivers a directory `test` was told that it changes what the check rests on.
- **Signal.** A trial over the checks of real projects.
- **Tripwire.** `src/project/run-by-name.ts` knows which word names a script or a target; such a word is no path.

## A read-only directory does not keep a command from who listens in it

- **Failure mode.** On Linux the room of a project's command allows socket files, since databases use them. A comment said that the host's are not shown. They are, in any directory the wall shows: read-only stops a write and not a connection. With Nix that is a way to the network.
- **Signal.** A reader who had not written the code tried it with the real filter.
- **Tripwire.** `socketsBelow` (`src/engine/wall.ts`) covers those that programs listen on when a command starts; the harmful command in `test/unit/command-room.test.ts` tries a socket in a directory of tools and one in the project. A sentence in a comment about what is closed needs a test that fails when it is open.

## Logins were looked for with other variables than the tools

- **Failure mode.** `setup` proposes the owner's directories by the variables of their terminal (`CARGO_HOME` and others); the service hid the logins in them by the variables of its own start. Started from another shell, it showed the login of a directory with a name of its own.
- **Signal.** The same reader.
- **Tripwire.** `toolLogins` (`src/engine/tool-dirs.ts`) also looks in every directory the owner has listed; `test/unit/tool-dirs.test.ts`, "the logins that lie among the tools are named, also those that are not there yet".

## A way to save time took a check that fails now and then for a good one

- **Failure mode.** A check that needs no random port starts without their list, which takes a Mac 5 s. When it failed, it was run with them and only that run counted. A check that fails now and then so passed as sound.
- **Signal.** The same reader.
- **Tripwire.** `nextRun` and `fairRuns` (`src/engine/tests-here.ts`): a third run tells the two apart; `test/unit/tests-here.test.ts`, "a check that passed without the ports starts without them; a failure then is no evidence, and one with them is", goes through every course.

## See Also

- [[decisions/finding-checks]]
- [[decisions/worker-runs-checks]]
- [[decisions/sandbox-runtime-wall]]
- [[lessons/mac-wall]]
