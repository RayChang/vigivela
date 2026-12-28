# A new project finds its own checks

Status: **agreed by the user on 2026-12-29**, and built as 0.7.0 (`todo.md`). Branch `feature/find-project-checks`, from `develop` at `4090948` (0.6.2). Two fresh agents checked it one after the other (`review.md`), and it is corrected by what they found. Proposed version: 0.7.0, which moves the rows below it in `tasks/open-items.md` by one, as 0.6.0 did.

**Tried** means seen in a run on 2026-12-29 (`trials/results.md`), **read** means seen in the code only. The user then ran `/cove` on it; numbers in brackets are the sources in `cove.md`.

## The problem

Vigivela can only prove a result with checks that the owner has accepted. Today the owner writes them by hand into `.vigivela/checks.json`: the command as a list of arguments, the paths it applies to, whether it writes. Somebody who does not write code cannot do that, and `init` only ends with a line that points to `vigivela checks`. An order in such a project is judged by reading alone. That happened to the first real order of the owner's first real project: it was accepted, and the project's own type check failed on the result (`tasks/open-items.md`, section 5). The four checks that project has now were written by an agent, after it had read the scripts and the CI by hand.

Most projects already say how they are checked. This design has Vigivela read that, try it, and use what works.

## What the user decided before (2026-12-23, `tasks/2026-12-23-direction/todo.md`)

- 17: `init` looks for the mechanical rules a project has (lint, type check, tests, build) and makes them part of acceptance.
- 22: `init` runs each once. What passes becomes a gate at once. What fails is told, and `init` offers to place an order to put it right, after which it becomes a gate.

**Where this design departs from those words,** each to be agreed:

| The decision | Here | Why |
|---|---|---|
| Runs each | Asks once before it runs anything. Outside a terminal nothing is run | The specification says that `init` grants no permission to run what is in a project |
| Runs each once | A second time in a copy, where the first failed on read-only files. Parts of a script only where the whole did not pass | Tried: type checks and builds need it (3) |
| What fails is offered an order | Not where a program, a version or packages are missing, or the time ran out. The answer proposed is no | An order cannot install a program, and it uses the owner's plan |
| After that it becomes a gate | The owner types one command, which the order's report names | Doing it unasked needs a second state beside the accepted file, with cases nobody has settled (a cancelled repair, a series, a project without branches) |

## What the trials showed

The finder read 14 real projects (JavaScript with Bun, npm and pnpm; Python; Make). The commands of three were run behind the real wall, on Linux. Of one of the three, a Python project, nothing could start: its tools are not installed on this machine.

| | Seen | What it means for the design |
|---|---|---|
| 1 | In all 14 at least one command was found, by reading files only | No model is needed to find them |
| 2 | Project A has four checks set by hand. Two were found as they are, one as another command that does the same, and the fourth is contained in a larger command that was found. All passed, and four more | Finding by rule is as good as what an agent wrote by hand |
| 3 | Type checks and builds that failed on read-only files passed in a copy they may write to. TypeScript writes a file of its own even where it is told to write no output, once it works incrementally [7] | Try twice: read-only, then in a copy (`writes`) |
| 4 | Run in the owner's directory, the tests of project B stopped at once and its format check named 85 files. In a tree made as an order's is, the tests ran and the format check named 1 file | Try in what an order would be given, not in the owner's directory |
| 5 | A build failed because `node` behind the wall was the system's 20, while the owner uses 24 from their home directory. With the owner's directory shown and named on the `PATH` it passed. With it shown, but on the `PATH` through a link as `fnm` puts it, it still failed | A failure is not always the project's fault, and Vigivela must be able to say so. The link is a fault of Vigivela's own |
| 6 | All tests of project B take 269 s, and 2 of 1,157 fail, outside the wall too: they name a date that has passed. Its integration tests by themselves pass | The offer to put a failing check right is worth having. Until then a part that passes is a gate. 300 s is too short a limit for the trying |
| 7 | Of the CI file's own words, `env` and `services` marked two commands for a mode and for colours, and missed the one that needs a database | Do not guess from the CI file what a command needs. Run it, and show what it said |
| 8 | A script named `build` runs `wrangler deploy --dry-run`; a lint script names a directory that sounds like a migration | Words inside a script prove nothing, in either direction. What protects the owner is the wall |
| 9 | An order may rewrite the script that an accepted check runs (`"lint": "true"` in `package.json`), and neither the approval nor the write guard says anything | True of every check that runs a script, those set by hand too. See part 6 |
| 10 | The script a check runs stays as it is, and the one it calls is emptied (`"test:unit": "true"`): the check passes | It is not enough to compare the one script. See part 6 |
| 11 | The word `test` in the accepted command `bun run test` is taken for a file or directory of that name. An order that lists the directory `test` as what it delivers is told to change what the check rests on, and goes to a person | Every project with a script and a directory of the same name would meet it. See part 3 |

## The design

### 1. Find, by reading only

`vigivela init`, and `vigivela checks find` for a project that is registered already, read the files of the commit that orders start from (of the directory itself, where results go straight into it):

1. **What the CI runs on a push or a pull request** (GitHub Actions, GitLab CI): the steps whose command is one of the project's scripts, a known checking tool, or a script file of the project named for a test, lint or check.
   - A directory set for the step, its job or the whole workflow [1] becomes `bash -c "cd '<directory>' && <command>"`, bash being what the CI uses [1]; one that lies outside the project is left out.
   - The lines of a step share one shell [1], and so do `before_script` and `script` of a job in GitLab [3]. Continued lines are joined and lines that install packages are dropped. Several commands are taken one by one only where each is a check by itself; with a `cd`, a variable or a loop among them none is, because taken apart they would mean something else.
   - A step or job that the CI lets fail (`continue-on-error` [2]) is no demand of the project and is left out. When the CI runs a step (branches, paths, `if`) does not matter here, since each command is tried.
   - Steps that stand in another file (a workflow or action that is used [2], an included file in GitLab [3]) are not followed. They are listed, each once.
2. **Scripts and targets by name** in `package.json`, in the first of `GNUmakefile`, `makefile` and `Makefile` [8], and in a `justfile` or `.justfile` in any case [9]: lint, format check, type check, test, build, check. What these files include or import from others is not followed.
3. **The usual command of a tool the project configures** (`pyproject.toml`, `go.mod`, `Cargo.toml`), with the tool from the project's own `.venv` where it is there.

Every command found names the line of the project it comes from. Vigivela invents none, and no model is asked.

Tried first is what the CI runs, and a plain script of a kind the CI has none of. Every other script of a kind, the plain one where the CI has another and parts such as `test:unit`, is tried only where nothing of its kind passed. Left out, and listed as left out: what never ends (`watch`, `ui`, `dev`), what rewrites files (`--fix`, `--write`, `--apply`), a formatter that is not told to check, what cannot fail (`|| true`), and each step of the CI that names a check and was not understood. Of the formatters, `cargo fmt`, `go fmt`, `ruff format`, `black` and `isort` rewrite files when they are given nothing else [5], and under a wall that lets them write in a copy they would pass every time.

### 2. Ask once

The owner sees the list in plain words, one line each, and one question: may Vigivela run these now, without network and in a copy, and from now on use those that pass on every order? Enter means yes. That one yes covers both, because an owner who cannot read code has nothing to add between the two.

It covers the commands on the list and nothing else:

- A checks file that is there and is not the accepted one stops `checks find`: it is shown, to be accepted or removed first. Otherwise commands nobody looked at, from a cloned project for instance, would be accepted along with the new ones.
- What is accepted is the digest of the accepted checks plus the ones just tried, made by Vigivela and not read back from the disk. Checks that are there already are never changed, and their commands are not offered again, but for one: a check that waits for its repair (part 5) is tried again, and gets its `appliesTo` when it passes.
- Where no wall is in force nothing is run, and it is said why.

Without a terminal nothing is run: `init --accept-discovered` stays as it is and names the command to type, and `checks find --json` only lists. As with every decision about checks, the owner gives it in their own terminal; an agent that places orders does not (`src/project/skill.md`).

### 3. Try each in what an order would be given

A tree is made as an order's is: the commit orders start from, with the ignored files (installed packages) copied in. Where results go straight into the project's directory, it is a copy of that directory with all that lies in it, because that is what an order there gets.

Each command runs behind the same wall and with the same limits as a check, one after another. `commandChecksOn` runs only what is accepted already, and that rule stays as it is; the trying gets a way of its own beside it, which shares the code below that rule and runs nothing but the list the owner said yes to. A command runs read-only first and then, if it failed, in a copy it may write to. The limit for each is 600 seconds. The run is a job of the service that the command line asks after, as for the canaries, so that each line is printed as it ends and nobody else waits. Ctrl-C cancels it, removes the tree and saves nothing; a tree left by a service that was killed is removed at its next start.

At the end the command line writes `.vigivela/checks.json` and has it accepted:

- `expected`: one fixed sentence for each kind ("The project's own type check passes."), with the command.
- `appliesTo`: `["."]`, a new value that means the whole project. Leaving a check out because an order touched only "other" files is how a fault gets through; running one too many costs machine time, and tokens only where it fails.
- `writes`: where only the second run passed.
- `timeoutSeconds`: five times what it took, at least 300, at most 3600.

`"."` is understood where it is decided which orders carry a check (`standingChecks`, `writeRefusal`) and nowhere else: `hidden` and `dependsOn` still refuse it. The baseline (`takeBaseline`) passes over it, because a check of the whole project does not show that it reads a certain deliverable. So an order that no evaluator judges still goes to its owner when nothing looks at what it delivers. A word in a check's command that names a script (`test` in `bun run test`) is no longer taken for a path of the project (row 11 of the trials).

Orders under way take the new checks over, as they do since 0.6.2, and the command names them. A Vigivela before 0.7.0 refuses a file with `"."`.

### 4. Say why something did not pass

| Seen | Said |
|---|---|
| The program is not there | Which one, and that it has to be installed |
| Behind the wall a program has another version than on the owner's `PATH` | Both, and the whole `vigivela setup --wall-dir` command, with the directories that are shown already, because it replaces the list |
| Installed packages are behind the lock file (known since 0.6.2) | The install command |
| It took longer than the limit | That, and how to raise it |
| Anything else | The last lines of what it printed |

With it goes the repair of the fault in row 5 of the trials: a directory on the `PATH` that is a link to one the wall shows is put on the `PATH` behind the wall by its real name. The real name is looked up when the service starts and kept: such a link is made for one terminal [4], and nothing found says how long it stays.

In a project where nothing was found, or nothing passed, `init` and `doctor` say so plainly: results will be judged by reading alone. A project that starts empty gets its scripts from its first orders: while no check is accepted, `doctor` and the report of an order that was taken in say when there is something to find, and name the command.

### 5. Offer to put right what fails

For each command in the last row of that table `init` asks whether to place an order to put it right. The answer proposed is no, because an order uses the owner's plan, and because Vigivela cannot tell a fault of the project from something missing on the machine (a database).

On a yes the check is registered without `appliesTo`: accepted, attached to no order by itself, and named by the repair order as its criterion. The program can do that today (read: `resolveCriteria`). The order's text forbids loosening the rule, skipping tests or changing the command, and says to stop and report where the cause lies outside the project. When its result has been taken in, the report names `vigivela checks find`, which tries the check again and then makes it a gate.

### 6. An order cannot quietly empty a check

Where an accepted check runs a script of `package.json` or a target of a `Makefile` or `justfile`, the service compares the **whole** of the `scripts` in every `package.json`, and those files, at the order's start and in the result. Comparing the one script is not enough: it can call another (row 10), and npm, pnpm, Yarn 1 and Bun run a `pre…` and `post…` script around it by themselves [10]. What differs is given to the evaluator, the report and the request, old text and new, and the evaluator is asked whether the checks still prove what they say. An order that no evaluator judges waits for its owner instead.

The existing way, `dependsOn: ["package.json"]`, would do without new code, and would send every order that adds a package to a person. A loosened configuration file (`tsconfig.json`, a lint configuration) is not covered: the evaluator reads it among the changed files as it does today.

## What it does not do

- **No checks for a project that has none.** Open item 10 stays open.
- **A command that passes without testing anything becomes a gate that proves nothing.** Where there are no tests, pytest, Vitest and Jest fail by themselves [6], and so does Bun (tried); `node --test` passes (tried), and so does `go test` [6]. Vigivela shows what ran and for how long, no more.
- **A gate can fail later for a reason that is not the order's:** a test that names a date, one that fails now and then, a program that was updated. The order is blamed and uses up its attempts, today as well. Proposed for the version after this one: run a failed check once on the order's start, and say so where it fails there too.
- **No installing of packages, no network, no database.** Checks that need one are told as failed.
- **An ignored file of the owner's can fail a check** (row 4: the one file left was the owner's private agent settings, copied into the order's tree). It is told with the last lines; leaving such files out of the tree goes to the open items.
- **Not tried yet:** a Mac, whose wall is another engine (part of the proof of slice 3); GitLab CI, `justfile`, Go and Rust, which none of the 14 projects uses. How GitLab marks a job that may fail is to be looked up in slice 1. Those get unit tests, and the README says which kinds were tried on real projects.

## Sentences of the specification that change (with the user's agreement)

- "Initialization grants no permission to execute project content. The only project content the service executes is the command of a check that the project owner accepted …": adds "or that the owner agreed to have tried, at `init` or `vigivela checks find`".
- The rows `vigivela init` and `vigivela checks`; the paragraph "Checks that run a command" (`"."`, who writes the file, a changed script); "Walls" (links on the `PATH`); the admission rule's "no check reads a deliverable".

## Slices, each with its proof

1. **The finder** and `vigivela checks find --json`. Unit tests on small projects of the shapes met in the 14; run over the real ones again, the result is the list in `trials/results.md`.
2. **The `PATH` through a link**, and the word on differing versions. Red first: the case of row 5.
3. **Trying and accepting**: `checks find` in a terminal, `"."`, `writes`, the time limit, Ctrl-C, a file that was never accepted, a script named like a directory (red first: `trials/named.ts`). One drill from no checks file to an order that a found check refuses. By hand on a Mac too.
4. **`init`, `doctor`, the report and the skill's text.** Assertions in the existing drill of `init`.
5. **A changed script is told** (part 6). Red first: `trials/protected.ts`, and the script that is emptied through another.
6. **The offer of a repair order** (part 5). An assertion in the drill of slice 3.

At the end: a fresh verifier, then both suites once, and `init` by hand on copies of the three real projects.

No slice needs the owner's plan, except one real repair order at the end, which is asked for separately.
