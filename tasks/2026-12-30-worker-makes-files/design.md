# A project's own commands, behind the wall as outside (0.8.4)

Status: **slices 1 and 2 agreed by the user on 2026-12-30 and being built;** the rest is a draft. Branch `feature/worker-makes-files`, from `develop` at `f43cae6`. The user agreed that day that it starts from an environment like the owner's own ("environment parity"), for every language, with end-to-end tests in it. Part P is that ground and comes first; Parts A to D, the worker's commands, stand on it.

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

## Part P. The ground: what runs outside runs behind the wall

**P1. The measure.** *A command that passes in the owner's own terminal passes behind the wall, and a harmful one still reaches nothing.* Both are run and compared, never judged by feeling: the same command in the same copy, inside and outside; and the harmful script. What is alike is what can be *done* (tools, temporary files, servers, browsers, processes), not what can be *reached* (logins, other files, the network, other programs).

**P2. The turn.** Today the wall is an empty room into which tools are carried one at a time, and each language meets the next closed door: of ten small commands in several languages 0 passed on a Mac, and 3 after four kinds of rules had been opened. Turned round, allowed unless it does harm, 7 of the same ten passed, and Go, Rust, Dart and Flutter, with no rule for any language (`trials/parity-on-a-mac.md`). So on a Mac the wall is built on the runtime's `default: "allow"` (0.0.84; pinned anew, the wall drills first), and this wall closes:

| Closed | How |
|---|---|
| The owner's home, other disks, others' temporary files | Hidden, but for the directories of tools (P3) |
| Logins | Hidden by name also inside a tool's directory |
| Writing | Only in the copy and the process's own scratch directory |
| The network, the LAN | As today, by the proxy or not at all |
| Other programs | Signals, their ports and sockets, their list, starting or telling them |

The runtime's signal 0 and `ps` outside the sandbox are taken out, and nothing starts where the runtime's rules have another form than the one known. Of the network's tables only the machine's own interfaces can be read, not the devices on the LAN nor the connections of others. The reaper keeps its question before it ends anything.

**Whose room it is (changed while it was built).** Only the *project's commands* get the open room: a check, and a command that an agent has the service run. An agent's own program keeps the narrow one, for every agent alike. It holds a login and a way out, it runs no command of the project itself, and so it gains nothing from more. A command in the open room is never given a network; the code refuses the two together.

**Found while it was built, on macOS 27.2.1:**

- In the wall as released, any process could read the list of all processes, the arguments of each and their open files. Closed now in both rooms.
- A rule that names a system service by a pattern (`global-name-regex`) let *every* service through, whatever the pattern. Services are named by their start (`global-name-prefix`) only.
- **Left open, and not to be closed by a rule:** a server that a command starts on every address, as many tools do by default, can be reached from the LAN while it runs, where the Mac's own firewall is off (tried from another machine). The system asks the sandbox once, when the server begins to listen, and not who connects; of three other rules one refused every such server and two let nobody in, not even from the Mac. So a harmful command could hand what it can read, the project, to somebody on the LAN who asks for it during the run. It holds no login, and it cannot reach out by itself.
- A program that was compiled, as Vigivela is, is told of no TCP or UDP port by `netstat`, without an error. The ports in use are found by taking each for a moment instead.

On Linux `localhost`, `/tmp` and the processes are a wall's own already. What was missing were socket files, which databases use: the runtime's filter refuses them together with new user namespaces. A project's command gets a filter of this wall's that refuses the second alone. It is also shown where a Linux system keeps more software (`/opt`, `/snap`, `/nix`, `/gnu`); a directory of the owner's own at the top stays closed.

**Found by a reader who had not written it (2026-12-30), and put right:**

- On Linux a command could speak to a program that listens on a socket file in anything it is shown, since a read-only directory does not keep it from that. On a machine with Nix that was a way to the network. Such files are now covered at each start, in both Linux walls; one made later is not.
- The logins among the tools were looked for by the service's own variables. A directory that the owner had shown from a terminal with other variables kept its login in sight. They are now looked for in every directory the owner lists.
- A check that starts without the ports and fails now and then was taken for passed. A third run tells it from one that needs the ports.
- On a Mac the machine's devices, such as the keyboard's, were not closed in the open room; now they are, but for drawing. **Shared memory stays open there:** databases and Python need it, and a rule cannot tell whose it is. A segment is opened by its name, which a command would have to know.

**P3. Tools in the home directory.** Most version managers keep them there, beside logins. Vigivela looks where the owner's own login shell looks: the directories on its `PATH`, the installation each belongs to, and directories its variables name. It shows the owner the list once per machine, when a project is added, and again when a check needs one more. This replaces `--wall-dir` typed by hand; that stays for what is not found. A cache or an SDK that a tool writes into is given as a copy of the run's own (a clone: 3 s for 3.7 GB), never one that holds a login. A JVM reads neither `HOME` nor `TMPDIR` and is told both by its own variable. No list of languages is the ground; a short one of known places and their login files is a help on top.

*As built* (`src/engine/tool-dirs.ts`): the terminal in which the owner types is the login shell that is asked, by `setup` and before checks are tried. Directories of agents, keys and settings are never proposed. The logins are hidden by their path at every start, also those made later. Gradle, Dart and Flutter get a copy on a Mac where the project uses them. **Not built:** the same on Linux, whose usual file systems have no such copies (bubblewrap from 0.11 on could lay a layer over the directory; not tried), and Maven, which is told its place by no variable.

**P4. Ports on a Mac.** A Mac has one `localhost` for all programs. Open are the ports the project names and those the system picks at random, but for those in use when the process starts. "All but these" is not to be used: macOS let about half of the refused ports through. The price is about 5 s for each start, and it lies in the number of ports, not in how the rules are cut: 4,000 take 0.3 s, 8,000 1.1 s, 16,000 4.4 s. `VIGIVELA_WALL_PORTS=usual` leaves the random ones out. *As built:* one that passed when it was tried is tried again without them, if it takes under a minute; where it passes alike, with as many tests, it starts without them from then on. Where it then fails, the run is repeated with them and only that one counts. The rules go to `sandbox-exec` in a file: as an argument they were 517 KB, of the 1 MB a process may be started with. Left open: a port in the random stretch that another program opens later. *Changed the same day, with the user's agreement:* those in use were left out whatever the use, but the system gives a new server a port that another program has for an outgoing connection or for datagrams. On a Mac at work 103 of 20,000 new servers got such a port and could not be reached by their own tests. Now a random port is open, for TCP alone, where no socket without a peer has it on any address of the machine (taking it with `SO_REUSEADDR` says so, and contacts nobody). Asking on the loopback addresses alone is not enough: "localhost" in a rule means every address of the machine, so a server on the network's address was reached. After it: 15 of 20,000 (116 by the old list in the same run), and none of the 24 ports with a server was open. What is left are ports on which another program serves, or that another user has. A usual port (3000, 5432) that is left in such a state stays closed.

**P5. End-to-end tests: one flow for every project.** *Agreed in outline by the user on 2026-12-30: the project's own tests are used, and Vigivela runs them by itself, outside the wall, without waiting for a person. Nothing of it is built or tried.*

*Looking.* `init` and `checks find` look for them in the whole project, sub-projects too: by the settings of the known tools, by what the CI runs, and by scripts with `e2e` in their names, which are left out today. What is found is used as the project has it, with its own command, settings, servers and data; Vigivela puts nothing of its own beside it. Where nothing is found, that is recorded and nobody is asked. Drafting an order looks again, since a project can get such tests later.

*Asking, once for a project.* *(As built: they are tried behind the wall first, like every other command. One that passes there, as those of many command-line programs do, stays there and nobody is asked. The question comes only for those that did not pass, and names every command the yes covers.)* The owner sees the command and says whether it may run outside the wall. The answer proposed is no. After a yes it is tried once, and what it lacked is named.

| The project has such tests | The order needs one | What happens |
|---|---|---|
| yes | yes | The worker writes it in the project's own way, and it runs with the project's command |
| yes | no | Those there are run once before the result is delivered, where the order touches what they cover |
| no | no | Nothing, and nothing is said of it |
| no | yes | P5a |

*Running.*

- After every check behind the wall has passed; one at a time on a machine, since such tests use fixed ports.
- Only the accepted command, from the environment of the owner's login shell, which the service's own may differ from. It ends with everything it started.
- A pass goes on to delivery. A failure goes back to the worker with the output, the known secrets taken out, within the attempts of the order. One that did not run (no test, a port taken, a database that does not start) is told to the owner and is no fault of the worker's. *(As built: which of the two it is, the files from before the order tell. The command passed when it was tried; where it fails on the result, it is run once on those files too. It fails there as well: the owner is asked. It passes there: the worker is told, and those files are not asked again in this order. Without a worktree of its own, an order has no such files at hand; then only what the output names counts.)* The result counts for the version it ran on and no other.
- Many projects let the tests use a server that listens already. The owner's own would then be tested in place of the order's work, and pass. So the run is told that it is a CI's (`CI=1`), and does not start where a port that the project names is taken. *(As built: with `CI=1` the tools refuse a taken port themselves, and their words are understood; the port is not looked for beforehand.)*

*Left out, and listed with the reason (as built):* a command that looks at a deployed site (`uat`, `staging`, `production` in its name, or an address elsewhere in its text), since it would pass or fail whatever an order made; what only sets something up, opens a window or changes what is expected; what needs a phone.

*What the yes means.* The owner agrees to a command, and behind it runs what an agent wrote and nobody has read, with the owner's rights: files, logins, network. The third point of the intent ("It holds") does not hold for this step. The question says so in these words. A change to the tool's settings, or to the script behind the command, goes to a person first; that is a hint and no lock, since the tests themselves can do as much.

*Proposed, not agreed:* for a new feature the steps and what is to be seen are written into the order's criteria before the work starts. The worker writes the script from them and may not change them. At the review the new test has to fail on the files as they were before the order, and pass on the result.

**P5a. The project has none, and the order asks for one.** *Proposed after an idea of the user's (chrome-devtools-mcp, driven by an agent); agreed on 2026-12-30. Tried on Linux on 2026-12-30 with one small page, first by a script and then by a model.* The draft says which of two things is meant, and the owner reads it before the start:

- **To see that this result works.** The evaluator, never the one who wrote it, opens the page in a browser and goes through the agreed steps. The page's start command is asked at `init` already, and the evaluator already judges by an agreed procedure and has to name a run as its evidence; what it lacks is a browser. The evidence is what the service recorded: each step, pictures, errors of the console, requests that failed. Nothing is added to the project. This is the default.
- **To have tests that stay.** Setting up a test tool changes the project and needs packages from the network, so it is an order of its own that the owner agrees to, and comes first.

The first does not take the place of the second: it is a model's judgment, costs tokens each time, may differ from one time to the next, and leaves nothing that guards the next order.

It needs a page. A command-line program or a service is judged by running it, as today. An app for a phone or the desktop stays with a person and is delivered as not confirmed.

*As built (2026-12-30):*

- **Offered when** the rules let the evaluator run commands, the project has a page (its start command is asked at `init`), none of its accepted checks is an end-to-end test, the wall is the sandbox runtime's, and a browser is found. The evaluator is told of it at the negotiation already, so that a procedure may be steps on the page. The replays of a project's known-bad results have it too, since the evaluator must not be able to tell one from an order.
- **Where it runs.** Page, browser and chrome-devtools-mcp are one process group behind the wall of a project's command, in a copy of the result that is thrown away and without what a hidden check keeps back. They start at the evaluator's first step on the page. The service waits until the page says its address, and opens it. A page that does not start is told with its last lines; it is not tried again in that call, no run is named for it, and so no pass can rest on it.
- **What counts.** All steps of a call are one run (`browser` in the records), whose ID the first answer tells, and which a pass has to cite as any run. The record keeps every step in words (which button, which field) with the start of what came of it, and the errors of the page's console, which the service asks for itself at the end. At most 150 steps in a call.
- **The tools** are 15 of chrome-devtools-mcp's, as its fixed version describes them, without the parameters that write files. Claude Code gets them over its own input and output, as a worker gets `run_check`; Codex CLI through its broker; the model API as tools of the request. A picture reaches the model as a picture. A Claude Code that does not know the options is asked again without the browser.
- **chrome-devtools-mcp is in Vigivela's own file** (2.4 MB more) and is run by Vigivela's executable, which holds a JavaScript runtime: nothing is fetched, and Node is not needed. This takes the place of what the next paragraph says of it.
- **The browser is the machine's own**: the newest one without a window that Playwright or Puppeteer has put there; on Linux also an installed Chrome or Chromium; or the one named in `VIGIVELA_BROWSER`. A whole Chrome does not start behind the wall of a Mac. Where there is none, `doctor` says how to install one; Vigivela fetches none by itself.
- *Not built:* pictures for the owner on the page of an order. *Tried with a real model through Vigivela* on 2026-12-30, ten orders on Linux: `live/results.md`.

*chrome-devtools-mcp, as read on 2026-12-30 (1.17.0, BSD-3-Clause):* it needs Node (20.19, 22.12, or 23 and later) and Chrome, so it cannot simply be put into Vigivela's one file; a fixed version is fetched at setup, and `doctor` names what is missing. By default it sends usage statistics to Google, asks for updates, may send addresses to the CrUX service and keeps a browser profile: all four are turned off, and the browser starts without a window. Only the tools for using a page are offered, and only the project's page can be opened (`--allowedUrlPattern`, from Chrome 149 on).

*The trial on Linux* (Chrome for Testing 159, a small page with a list of notes, once right and once with a delete that the server refuses and the page hides):

- Page, browser and chrome-devtools-mcp ran together behind the wall, and the service's side spoke to them from outside over standard input and output. So no agent's program has to start the server itself: the service can offer the tools and record each call, as it does with `run_check`.
- The steps took about 2.5 s. In six runs behind the wall the right page passed three times and the wrong one was found out three times, by the note that was back after a reload, by the error in the console and by the request answered with 500.
- Chrome's own sandbox does not start behind the wall, which refuses new user namespaces. It ran with `--no-sandbox`; the wall stands in its place, so this is used behind the wall only.
- With its own limits turned off, the browser behind the wall still reached neither the internet, nor another program of the machine, nor a file outside. Outside the wall it reached all three.
- Two instances ran side by side on the same port, each behind its own wall. Nothing was left running.

*The skill.* The user wants the official `chrome-devtools` skill used with it. It is taken from the package of the fixed version and not from GitHub's main branch: main already names parameters that 1.17.0 refuses (`includeSnapshot` and `disappear` of `wait_for`). The evaluator loads no skills of a project, so the service gives it the text. A few lines of Vigivela's own go before it, since the skill also speaks of things that are turned off here: running scripts in the page, extensions, a lasting browser profile, installing the newest version.

*The trial with a model* (Claude Sonnet 5.6 on the user's subscription, with the skill of the package and 15 tools; it was not told that there are two versions or that anything might be wrong; every call was recorded outside the wall):

| What it was given | Right page | Wrong page |
|---|---|---|
| The four agreed steps, the reload among them | passed 2 of 2 | failed 2 of 2 |
| One sentence ("a person can add a note and delete a note") | passed 2 of 2 | failed 2 of 2 |

- Each time it named the true cause: the server refuses the delete and the page hides it. With the one sentence only, it thought of the reload by itself.
- A judgment took 12 to 26 s and 9 to 23 calls of the browser, none of them refused.
- It took one picture in eight runs. Where the owner is to see something, the service takes the pictures at the steps itself.
- On the right page it also found that an empty note can be added, and said that this lies outside what was agreed. Such findings are noted and do not fail the order, as with the evaluator today.

This is one easy page and eight runs. It shows that the way works, and not how often a judgment is right.

*Not tried in this trial:* a harder page (a login, several pages, a fault that leaves no error in the console) and a page that tries to talk the evaluator into a pass, both tried since (`live/results.md`); the same without the skill, Codex CLI; a page that needs a database or an outside service, which would need the opening of P5.

**P6. A database.** Set aside by the user's choice in P5: outside the wall the project's own command brings its database. A throwaway one behind the wall remains a later way to run such tests without the opening of P5. Never the Docker socket behind the wall: who has that has the machine.

**P7. No false green.** Seen in the trial: nine commands printed their help, ended with 0 and looked like passed tests. And on the owner's Mac ten checks had failed, the result was lost, and `doctor` said "Ready".

- What `checks find` tried is kept, with the reason of each failure.
- A project whose tests cannot run is not "Ready". `doctor`, the page, the order and the request say "tests not run" with the reason, and such a result is not offered as ready to merge without that sentence.
- A check is accepted with what its passing run looked like (time, number of tests where the output tells). A later pass in a small part of that time, or with no test, is shown as doubtful and not as passed.
- A check that fails is run once more. If it passes then, the result is unverified and goes to a person, as with a check marked unstable: it is said to fail now and then, with both runs. One that ran out of time is not repeated.

*As built:* the number of tests is read from the end of the output of some twenty test tools (`src/engine/tests-seen.ts`); where a tool does not say, nothing is doubted for that. A command found as a test that ended without a fault and ran none is not accepted. "Not ready" is said where the tests cannot run on the machine; where they ran and failed, an order can put that right, so the project stays ready and `doctor` says what failed.

**P8. Decided apart, each a further opening on a Mac:** `/tmp` for names that were not there at the start (programs write there by name in every language); the system's network settings, read only (uv and other programs end without them); a compiler cache of the run's own for Swift. Not opened by this design until the user says so; until then the failure names the cause.

**P9. One wall for every agent.** The wall is the service's and knows no agent: the runtime is a package under the Apache licence that starts any program. Claude Code, Codex CLI and the checks stand behind it alike, and Codex's own sandbox is not used for the project's commands. Slice 1 starts both agents behind the new rules, which has not been tried.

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

*Both copies are hostile ground.* A command can put a link or a pipe where a directory or a file was, and the service, which carries files over and back, runs outside every wall. So it follows no link at any level, replaces an entry by a new file and never writes into the one it finds, carries a link as a link, and holds the rules above against where a path really lands. Nothing in the code does this today between two trees that both exist (`createWorkCopy` writes into a fresh one only); it is the part of slice 3 to be built and tried with most care.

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

**D3. A program the wall does not show.** Settled by P3 once, before the first order. Where one is still missing, the sentence of `src/engine/why-failed.ts` that names it is given for the worker's and the evaluator's commands too, and reaches the owner on the order.

## Where a person is still needed

The intent holds with these exceptions, and the user accepts them with the design:

- **Once for a machine:** a yes to the list of tool directories (P3).
- **Once for a project with end-to-end tests:** a yes to running them outside the wall (P5).
- **A tool that must have an answer** only the person can give (A5). Most have an argument for it.
- **New packages, a real database, keys, pushing, merging.** Packages are the second step, with a design of its own: they need the network, and a package runs code of strangers when it is installed. The others are not the worker's, now or then.

Also not in this version: the model API (A8); Xcode and its simulators, which nobody has tried behind the wall.

## Risks, and what would show them

| Risk | What shows it, what is done |
|---|---|
| Two orders at the same time make "the next" numbered file | They clash, and the later one is sent back as today, with its own change beside it. Now it can run the tool again. D2 avoids most of it |
| The second copy is slow in a very large project | The trial measures it on the Mac. Only a call that uses a command pays for it |
| The worker spends its half hour on commands | The trial counts runs and time |
| A command fills the memory | Not limited, as for a check today, whose tests the worker writes. On Linux the scratch space lies in memory. Named here and in the specification, not solved |
| More of the project reaches the model (a command can print a `.env` that lies in the copy) | The agent can read that file today; no new reach. Without a network the command itself cannot use what is in it |
| A command makes a directory that git takes for a repository without any `.git` in its name (`HEAD`, `config`, `objects`), and the agent's program runs git there | Slice 3 finds out whether Claude Code runs git in its directory while it works. If it does, such a set of files does not come back either |
| An end-to-end test written by an agent does harm outside the wall (P5) | Nothing prevents it. Off until the owner says yes for the project; the question names it; test data and test keys only |
| Something harmful was forgotten: now that means a hole, before it meant a failed test | The harmful script is a drill on both systems and grows with each finding; it runs before a newer runtime or a new macOS is taken |
| Apple changes the rules of `sandbox-exec`, which it does not document | The drills say so at the start of the service, and no order starts behind a wall that failed them |
| Claude Code no longer takes the tool after an update | As with `run_check`: seen at its first line, the work goes on without, the report and `doctor` say so |

## Order of work

Each slice ends green on both machines, tests red first.

1. **The ground (P2 to P4)** on a Mac and on Linux, with the harmful script as a drill first and one small project per language after it.
2. **No false green (P7).** From here a real project's tests run on both machines, and it is said where they do not.
3. The fault of B2. Then the tool with Claude Code from end to end: the second copy, carrying over and back between hostile trees with its own tests, what comes back, the answer, the record, the limits (A1 to A8, C1).
4. "Last written by" for the evaluator, the request and the report (C2, C3); Codex CLI; the switch (A8, A9); the drafter, the skill, `doctor` and the page (D).
5. End-to-end tests: finding them, the question, the run outside the wall and what follows from it (P5). Then, if agreed, the trial of a browser for the evaluator (P5a).
6. The proof: the drills above; one order that has a tool make a file and one that builds on it, placed at once; then one real run on a real project on each machine, with its unit tests and one end-to-end test. It uses the user's subscription and is asked for then.

Slices 1 and 2 are of use by themselves and could be released before the rest.

## What needs the user's word

1. This design: the turn of P2, which changes what the wall keeps out by default; **on by default** for the worker's commands (A9); the exceptions above; the openings of P8, each by itself.
2. The sentences of `docs/vigivela-implementation-spec.md` that say otherwise today: what a worker may run (the paragraphs on Claude Code, Codex and "The checks at work"), what a process finds behind the wall ("Walls"), and that the wall sets no limit on disk. The new wording is put to the user before slice 1 is merged.
3. The rest of P5: the steps agreed before the work, and the new test that has to fail on the old files. P5a: a browser for the evaluator, and the trial it begins with.
4. The specification says that the service executes a project's commands behind the wall only. P5 changes that sentence.
