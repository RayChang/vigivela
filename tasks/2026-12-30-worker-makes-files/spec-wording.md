# Wording for the specification, slices 1 and 2

Status: **agreed by the user and written into `docs/vigivela-implementation-spec.md` on 2026-12-30**, with the sentences there that said the opposite put right. The specification is what counts from here on.

## 1. After the paragraph "Walls": a new one

> **The room of a project's command.** A command of the project (a check, wherever it is run; a command that is tried; one the evaluator has the service run) does behind the wall what it does in the owner's own terminal, but for what does harm. It is told apart by who starts it and never by its name, it is given no network, and a process that asks for hosts is not one. It may start servers on this machine and speak with them, make socket files, and use its own `/tmp` and home directory. On Linux it is also shown where more software is kept (`/opt`, `/snap`, `/nix`, `/gnu`), behind the default wall it cannot make a user namespace of its own, and in what it is shown the socket files on which programs listen as it starts are covered; one that is made later is not. On a Mac it is allowed what is not closed. Closed are: the home directories, other disks and other programs' temporary files, but for what the wall shows; every write outside its scratch directory and the files it may change; the network; the machine's devices but for drawing; every process outside its own run, their list and arguments, signals to them, and the system's services that act on or tell of other programs; the ports that other programs use when it starts. A port that another program opens later is not closed, nor is shared memory, which is opened by a name that the command would have to know. On a Mac a server that the command starts on every address can be reached from the local network while it runs, unless the Mac's own firewall keeps others out; it cannot reach out by itself. The list of the free ports takes about 5 seconds at each start; a command that passed as well without the ports a system picks at random, when it was tried, starts without them. Where it then fails it is run with them, which counts; where it passes so, it is run once more without them, and if that passes too, the runs disagree. `VIGIVELA_WALL_PORTS=usual` leaves them out for every command.

## 2. In "Walls": what an agent's own process finds

Add at the end:

> On a Mac no process behind the wall is told of the processes, arguments, open files and connections of others.

## 3. After "Machine settings": a new paragraph

> **The owner's tools.** Many managers of versions keep tools in the home directory, which the wall does not show. `vigivela setup`, and `vigivela checks find` before it tries anything, look where the owner's own terminal looks: the directories on its `PATH`, the installation each belongs to, and the places known to hold what a tool fetched. In a terminal they name those that the wall does not show and ask once whether to show them; a yes adds them to the machine's directories. Directories of agents, of keys and of settings are never among them. Such a directory is read-only, for every process. Files in it that are known to hold a login (of Cargo, Gradle, pub) stay hidden from every process, also those made later; others are not known, so the owner sees the list before saying yes. A project's command is told where these places are by the tools' own variables. On a Mac, a tool that writes into its own directory as it runs (Gradle, Dart, Flutter) gets a copy of it for that one run, without its logins, where the project uses that tool and the file system can make one without copying the content. On Linux there is no such copy yet.

## 4. In the paragraph on commands at review

In place of "A failing command is never run again until it passes. A check marked `unstable` runs twice, and runs that disagree leave the criterion unverified for a person.":

> A command that fails is run once more, unless it ran out of time. Where both runs fail, it fails; where they disagree, or those of a check marked `unstable`, which always runs twice, the criterion is unverified and waits for a person, and nothing is sent back to the worker for it. A pass that may show nothing is unverified too: a test command that ended without a fault and ran no test, or, against the time it was tried, fewer than a tenth of the tests (from ten on), or, where its output does not count them, less than a tenth of the time (from ten seconds on). The service reads the number of tests from the end of the output of the usual test tools; of an output it does not know it says nothing.

## 5. In "Finding the checks"

> What came of the last trying is kept with the project. A test command that ended without a fault and ran no test is not accepted.

And after it:

> **Where tests do not run.** A result that no test looked at is not spoken of as one that passed without saying so. Where the last trying showed that tests of the project do not run on this machine, the sentence that offers a result, the report (`tests`), the request and the page name those that did not run, each with the reason. `doctor` says it of the project: a problem, and the project not ready, where they cannot run (a program, packages, the time); a thing to look at where they failed, or where there are none, since an order can put that right.

## 6. In the table of what was added

> 0.8.4: `TriedCheck.tests` and `ports`, `FailedTry.why` may be `no_tests`, `DeliveryReport.tests` (`TestsOfResult`).

## What changes for somebody who uses it today

- A check that fails now and then stops the order for its owner. Before, the work went back to the worker.
- A project whose tests cannot run on the machine is "not ready" in `doctor`. Before, `doctor` said nothing of it.
- `setup` and `checks find` ask one more question where tools lie outside what the wall shows.
- On a Mac a check starts about 5 s later, but for those that have shown they need no such port.
