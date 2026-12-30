# The worker runs commands that make files (0.8.3)

Status: **draft for the user, 2026-12-30.** Nothing is built. Branch `feature/worker-makes-files`, from `develop` at `f43cae6`.

## The intent, agreed by the user on 2026-12-30

> What an order needs in order to be finished, the worker can make itself. The person says beforehand what is wanted and decides afterwards whether to take it; nobody has to type a command for the worker in between. The worker can do more, and the harm it can do does not grow with it.

Three things show whether it is reached:

1. **Nobody is waited for.** The case below placed again: the change of the tables and the orders that build on it go in at once, with nobody preparing anything.
2. **What was made is real.** The file came from the project's own tool, not from the agent's memory, and is reviewed as everything else is.
3. **It holds.** A harmful command reaches no login and no network and changes nothing outside the worker's copy.

## Why now

A series of five orders needed a new table. The file that changes the database comes from a command of the project (a generator of migrations), and "a worker runs none" (`src/project/skill.md`). So the agent in the conversation had to make the change itself, on a branch of its own, and the five orders wait until a person has merged it.

The user decided on 2026-12-23 that the agent may run commands, behind an inner wall, with no login in reach and the network closed but for the places packages come from (`tasks/2026-12-23-direction/todo.md`, decision 8). 0.6.0 took a smaller step, the accepted checks by name, "to be opened again when real orders show that the worker needs more" (`tasks/2026-12-27-worker-runs-checks/design.md`, A1). They have.

## What was tried (`trials/results.md`)

On Linux with a copy of a real private project of 64,000 files, on the Mac with a small sample, both behind the wall as it ships:

| Tried | Seen |
|---|---|
| The project's generator, after a new table | Done in 1 s with no network. Exactly its three files, beside the two the "worker" wrote |
| The generator where it has to ask a person (a renamed column) | It cannot ask without a terminal, makes nothing, **and still ends with 0** |
| A build of the web app | 370 files, every one of them ignored by git |
| Making a copy; comparing it by content; looking at change times only | 16 s; 6 to 7 s; 0.26 s |
| A harmful script | No login, no network, no socket of another program, nothing written outside the copy (nor through a second name for a file outside), nothing left running |
| On the Mac: the system's launcher | It answers a question about the owner's session. It refuses to start a program, while the same request outside the wall worked |
| On the Mac: a tool written for `node` | Not found, until the directory of `node` was listed for the wall |
| Adding a package | Fails at once: no network |

## Part A. The tool

**A1. `run_command {argv, timeoutSeconds?}`, any command, no list to keep.** A list of allowed commands would bring the person back for each new one. What keeps it safe is the wall, not the choice of words. The worker may use it for whatever helps: a generator, a formatter, one test file alone. `run_check` stays, and runs what the review will run.

**A2. Where: a second copy, for commands only.** The first command of a call gets a copy of the worker's copy; it is kept until the call ends. Before each later command, what the agent changed since the two were last alike is carried over. The command runs there behind a wall of its own, as a check does: no network, no login, a check's environment, the project's history lent read-only under the same conditions (`workerChecks`, `src/engine/engine.ts`). New is that this copy is writable.

Why not in the worker's own copy, which would need no second one: the agent's program works there at the same time, inside a wall that does have its login and a way out. A command could leave it something to run (a `.git` with a program named in its configuration, say). And what a build leaves behind would lie there when `run_check` runs, so a check could pass on files that the review does not have.

The price is one more copy for a call that uses a command: 16 s and 1.6 GB for the project of the trial.

**A3. What comes back to the worker's copy:** the plain files whose content or executable bit the command changed, those it made and those it removed, and nothing else. Change times only narrow the search: a file that was merely touched does not count. Never:

- what git ignores, asked of git in the order's own files, by the rules there and not the copy's. A file that git tracks is never "ignored". The one exception is a deliverable that is itself an ignored path, not what lies ignored under a deliverable;
- a path with a part named `.git`, `.hg`, `.jj`, `.svn`, `.claude`, `.codex` or `.mcp.json`, be it a file or a directory, at any depth, in capitals or not;
- links, pipes, files with two names, files that are too large, and what a hidden path or a secrets directory covers.

What stays behind is still there for the next command, and is gone with the call. Nothing at all comes back from a command that was ended by its time, the disk's limit or a stop, nor where git could not be asked: its files may be half written.

*Where both changed a file* (wrote, made or removed it) since the copies were last alike, the agent's stands and it is told. A file that is now behind a link is not a removed file.

*Both copies are hostile ground.* A command can put a link or a pipe where a directory or a file was, and the service, which carries files over and back, runs outside every wall. So it follows no link at any level, replaces an entry by a new file and never writes into the one it finds, carries a link as a link, and holds the rules above against where a path really lands. Nothing in the code does this today between two trees that both exist (`createWorkCopy` writes into a fresh one only); it is the part of slice 1 to be built and tried with most care.

**A4. The answer names the files.** Beside how it ended and the last 16,000 characters: which files came back, which of them will not be taken from the order as it is agreed and why (the rules of the import, `writeDecision`), and how many stayed behind. Or: "It changed no file." The trial's second row is why: the exit status alone would have told the worker that the file was made. Found by comparing the list of paths and their change times before and after.

**A5. No terminal.** A command cannot ask. The worker is told so: give the answer as an argument, choose another way, or ask the person as it can today.

**A6. A process that cannot be stopped.** Every process of a command is ended with it. Where one cannot be, nothing of that run comes back and the call gets no more commands. Today such a case is only logged.

**A7. Limits.** 40 commands a call beside the 20 checks; 120 s each unless it asks for more, 600 s at most, as the evaluator's; within the call's 30 minutes. New: the commands of one call together may add 5 GB to the disk, and none goes on when less than 1 GB is free. The wall limits no disk today.

**A8. Only behind the wall, and for which agents.** Where the wall is turned off, or the project is under no git, the tool is not offered, and the report says so. (`vigivela init` makes a repository where there is none, so the second is rare. Without git nobody can tell a by-product from work.) Claude Code and Codex CLI get it. Not the model API in this version: it writes file by file through the service. It keeps `run_check`, and its drafter and worker are told nothing of commands.

**A9. A switch.** On for every project; `vigivela config --commands off` turns it off for one.

## Part B. What the order delivers

**B1. The rules do not change.** After the call the service takes from the worker's copy what the order delivers and no rule protects. A file a command made has no other right than one the agent typed. By-products never reach the worker's copy, so they are neither read, nor counted against the limit of an import (512 MiB, by name order, before anything is decided), nor listed as left out.

**B2. A fault found on the way, to be put right first:** version control's directory is kept out of an import at the project's root only (`NOT_COPIED`, `src/engine/workcopy.ts`). A `.git` further down, inside a directory that the order delivers, would be taken today, and on a Mac one in capitals at the root. The names of A3's second point are refused at import too, for version control's four.

## Part C. Which command made it

**C1.** Each run is recorded with the files that came back and their digests (`check_runs`, one more column, additive).

**C2.** At the review the service compares. For a delivered file whose content is what a run left, the evaluator is told "last written by `<command>`"; for one changed afterwards, that too. The command stands there as one shortened line, since an argument may be a whole script; the record keeps all of it. This proves which command wrote it and not that the command was the right one: a file written with `cat` stands there as written with `cat`, and judging that is the evaluator's.

**C3.** The request and the report carry one such line for each command that wrote something that was delivered, searched for secrets as the rest of a request is.

Not proposed: running the generator again at the review to see that nothing changes. It would be the stronger proof, but many tools make a new file on every run (a name with the time in it), and that would send good work back.

## Part D. Before an order begins

**D1. The one who drafts** is told that commands can be run, and to name as a deliverable the *directory* a tool writes to: generators choose file names themselves.

**D2. The order skill.** "A worker runs none" goes. In its place: what needs the network (a new package) or something outside the project (a real database) is still prepared first. What a tool of the project makes is part of an order. Two orders that each make a numbered file with the same tool depend on each other. A tool whose files git ignores delivers nothing: the branch and the request do not have them.

**D3. A program the wall does not show.** The sentence of `vigivela checks find` that names the program and the one command that shows it (`src/engine/why-failed.ts`) is given for the worker's commands too, and reaches the owner on the order. `vigivela doctor` and the page that adds a project look for `node` where the project has a `package.json`, so that it is settled once, before the first order. The wall itself shows nothing more by itself.

## Where a person is still needed

The intent holds with these exceptions, and the user accepts them with the design:

- **Once for a machine:** a program such as `node` that lies outside what the wall shows (D3).
- **A tool that must have an answer** only the person can give (A5). Most have an argument for it.
- **New packages, a real database, keys, pushing, merging.** Packages are the second step, with a design of its own: they need the network, and a package runs code of strangers when it is installed. The others are not the worker's, now or then.

Also not in this version: a web server or a browser for the worker; the model API (A8).

## Risks, and what would show them

| Risk | What shows it, what is done |
|---|---|
| Two orders at the same time make "the next" numbered file | They clash, and the later one is sent back as today, with its own change beside it. Now it can run the tool again. D2 avoids most of it |
| The second copy is slow in a very large project | The trial measures it on the Mac. Only a call that uses a command pays for it |
| The worker spends its half hour on commands | The trial counts runs and time |
| A command fills the memory | Not limited, as for a check today, whose tests the worker writes. On Linux the scratch space lies in memory. Named here and in the specification, not solved |
| More of the project reaches the model (a command can print a `.env` that lies in the copy) | The agent can read that file today; no new reach. Without a network the command itself cannot use what is in it |
| A command makes a directory that git takes for a repository without any `.git` in its name (`HEAD`, `config`, `objects`), and the agent's program runs git there | Slice 1 finds out whether Claude Code runs git in its directory while it works. If it does, such a set of files does not come back either |
| Claude Code no longer takes the tool after an update | As with `run_check`: seen at its first line, the work goes on without, the report and `doctor` say so |

## Order of work

Each slice ends green on both machines, tests red first.

1. The fault of B2. Then the tool with Claude Code from end to end: the second copy, carrying over and back between hostile trees with its own tests, what comes back, the answer, the record, the limits (A1 to A8, C1).
2. "Last written by" for the evaluator, the request and the report (C2, C3).
3. Codex CLI; the switch (A8, A9).
4. The drafter, the skill, `doctor` and the page (D).
5. The proof: one drill in which an order has a tool make a file and the next one builds on it, placed at once; one drill with the harmful script on both machines, with everything of `trials/results.md` with a planted `.git` and `.claude`, and with a directory of the project turned into a link to the outside before the agent's next change is carried over; then one real run with a real generator on the Mac, with `node` listed for the wall beforehand (D3). It uses the user's subscription and is asked for then.

## What needs the user's word

1. This design, with **on by default** (A9) and the exceptions above.
2. The sentences of `docs/vigivela-implementation-spec.md` that say otherwise today: what a worker may run (the paragraphs on Claude Code, Codex and "The checks at work"), what a process finds behind the wall ("Walls"), and that the wall sets no limit on disk. The new wording is put to the user before slice 1 is merged.
