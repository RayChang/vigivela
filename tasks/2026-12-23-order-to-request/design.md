# 0.3.0: from an order to a request the owner merges (design)

Status: **agreed in principle by the user, 2026-12-23,** with two changes of theirs: GitHub is not the only place, GitLab is served too, and Vigivela finds out which one a project uses; and, later the same day, **plain `git` commands do the work unless the owner names `gh` or `glab`**. Slice 1 is being built; no document in `docs/` is changed. It carries out the part "0.3.0" of [the plan](../2026-12-23-direction/plan.md). Decisions are cited by their number there ([todo.md](../2026-12-23-direction/todo.md)), words as in [the glossary](../2026-12-23-direction/glossary.md). Code was read at `8c79151`.

## One order, as the owner meets it

1. In their project they type `vigivela submit "The menu cannot be closed on a phone. Put it right."` and stay for a minute or two. Vigivela fills in the order, asks what it cannot find out, shows what it will take as done, and says: "Started. You can leave now."
2. The coding agent works on a copy of its own. The owner's directory is not touched and they can go on working in it.
3. Two evaluators look at the result, the second with a stronger model. What they find goes back to the agent. Nobody is asked.
4. The owner is told that a request is ready. It says what was done, **what could not be confirmed**, and how to have a look.
5. They merge it, or close it. Vigivela notices, completes the report and closes the order.
6. Where something turns out wrong later, `vigivela fault <order> "…"` records it.

## What reading the code showed, and the plan did not know

- **To set the gates to `auto` is not enough.** Tried with the functions of the product: with `start` at `auto` and the evaluator's agreement, an order whose file only the evaluator judges is still sent to a person ("No check reads src/button.tsx.", `admissionVerdict`). With `accept` at `auto`, a project without a known-bad case of its own stays in `shadow` (`acceptStanding`). So in a new project without registered checks nothing would run by itself.
- **The files of an order can move away from the project's directory with little change.** The engine takes the project's root mostly from one function (`requireProject`, 24 calls in `engine.ts`) and passes it on; a few places in `src/service/` read it themselves. With a directory of the order's own as that root, the work copy, the import file by file, the protected paths, the checks and the evaluator's view keep working as they do.
- `order.observe` can record a defect found later, but no command of the CLI reaches it, and one recorded defect puts the whole project back to a person (`handleObserve`).
- Nothing looks at what an order wrote for a secret. It was not needed while nothing left the machine.

## The three questions, as the user decided them (2026-12-23)

| | Decided | Why |
|---|---|---|
| **1. With whose permission is a request opened?** | The login the owner's own `git push` uses (an SSH key, or what git has stored for HTTPS). Vigivela calls `git` and nothing else, unless the owner names `gh` or `glab` for the project. **Where git would ask for a password, Vigivela stops and lets the owner type it.** A token of the project's own can be named with `vigivela config` | Works with every service that speaks git, and nothing is to be installed. Vigivela keeps itself to a few acts: push branches named `vigivela/…`, and with `gh` or `glab` open, update and close its own requests. It never merges, never forces, never writes the main line there. Coding agents never see the login: the walls show only what is listed and close the Mac's keychain, and a test of slice 2 proves it. To say yes at `init` is the owner's word for this one kind of act outside the project |
| **2. How is a merge noticed?** | git shows it: the main line there is looked at every five minutes while a request is open, and at `status` and `list`, and the change is looked for in it | The same at every service. The report and the numbers are right without the owner doing anything. No request open, no question asked |
| **3. A project on neither?** | The result lies on a branch of its own on this machine, and `vigivela take <order>` brings it into the main line | The owner's directory changes only at their word, as with a merge |

"Request" means a pull request at GitHub and a merge request at GitLab. The program says the word of the service.

## The design

### Which service a project uses, and with what it is reached

Found out at `init`, shown to the owner with the rest, and kept with the project. `init` run again looks again; `vigivela config` shows it and changes it.

1. **The remote:** the one the main line follows; else `origin`; else the only one there is. Where that leaves more than one, the owner is asked.
2. **Its host,** from any of the forms git takes (`https://`, `ssh://`, `git@host:path`). A name that is only an alias in the owner's SSH settings is resolved with `ssh -G`, which connects to nothing. `ssh.github.com` and `altssh.gitlab.com` count as the services they belong to.
3. **The service:** `github.com` is GitHub and `gitlab.com` is GitLab. Any other host may be a company's own GitLab or GitHub, and its name proves nothing: the owner is asked, and may say "another one".
4. **Another one** (Bitbucket, a plain git server): the branch is pushed there, and the owner opens the request as they do today. **No remote:** this machine, as in question 3.

| With | Push the branch | Open the request | Notice the merge | Not possible |
|---|---|---|---|---|
| `git` (the default) at GitHub | `git push` | **Not by git: the owner gets a link that opens GitHub's page with the title and the text filled in, and presses "Create"** | in the main line | Renew the text; see that a request was closed without a merge |
| `git` (the default) at GitLab | `git push` | With the push: `-o merge_request.create`, `.target`, `.title`, `.description` | in the main line | See that a request was closed without a merge |
| `git` at another one | `git push` | The owner opens it; the address the server names in its answer to the push is passed on | in the main line | as above |
| `gh`, where the owner names it | the same | `gh pr create --repo --head --base --title --body-file -` | in the main line, and `gh pr list --head --state all --json number,state,url,mergeCommit,isCrossRepository` | |
| `glab`, where the owner names it | the same | `glab mr create --repo --source-branch --target-branch --title --description-file - --yes` | in the main line, and `glab mr list --source-branch --all --output json` | |

All of them stand behind one small interface; nothing else in Vigivela knows which it is. **Where this comes from:** GitLab's push options, GitHub's link and `glab` are from the documentation (read with `find-docs`, 2026-12-23) and not tried; `gh` was tried as far as a dry run. GitHub's documentation names no push option that opens a request. A value of a push option can hold no line break, so GitLab gets its paragraphs as HTML, as its documentation says. A server that takes no push options refuses the whole push (tried): it is made again without them.

**A setting of the project,** beside the one for its executor:

```
vigivela config delivery [git|gh|glab] [--credential <store>:<name>]
```

`--credential` names where a token is kept, in the stores the executor's key can lie in today, and never holds the token itself. git gets it through its environment for one call, over HTTPS; `gh` and `glab` get it as the variable they read. Without it the owner's own login is used.

**When a password is needed.** The service has no terminal, so git is told never to ask (`GIT_TERMINAL_PROMPT=0`, SSH's `BatchMode`; tried: git gives up at once) and each call has a time limit. The order is finished meanwhile and nothing of it is lost; it waits, and the owner is told to type `vigivela push <order>`. That runs git in their terminal: git asks for the password itself, and Vigivela neither sees nor keeps it. The looks at the main line need the same login. Where it is one that asks a person each time, Vigivela does not look by itself: it reads what the owner's own `git fetch` or `git pull` brought in, which needs no login. A key held by a program that shows a window for each use (1Password's SSH agent; `ssh -G` names the agent) counts as one that asks, else a window would come up every five minutes.

### 1. A directory of its own for each order

- When an order is placed the service makes a git worktree from the newest main line, on the branch `vigivela/<order>`, **in its own state directory**: inside the project, the project's tools (lint, tests) would walk into it. Where results go to a service the main line is the one there, fetched first; if that fails, the last one known is used and `submit` says so. Where they stay on this machine it is the branch on this machine, since what was taken in before may be nowhere else. The commit it starts from is recorded and does not change while the order runs.
- **Files git ignores are copied from the project as they lie** (installed packages, `.env`), as every work copy does today: without them neither a test nor the page starts. Left out: `.vigivela/secrets`, and any directory that is a repository of its own. This comes on top of the copy each call of an agent or evaluator gets today: with 1.2 GB of packages (48,959 entries) one `createWorkCopy` took 11.2 s here and the comparison after it 4.3 s, so about a minute of copying for an order without rework. The packages fit what lies in the owner's directory, which may differ from the commit.
- **What the owner has not committed is not in the order**, nor are commits that only this machine has where results go to a service, nor what lies on another branch the owner is on. `submit` says so and names them.
- `orderRoot(order)` takes the place of the project's root wherever the files of an order are meant: the baseline, the source of a work copy, the import, the checks, what the evaluators are shown, the case kept of a failed delivery. What the owner accepted (checks, policy, sources, secrets) is read in the project as before. Slice 1 begins with a list of every use and its side.
- Where the project is a part of its repository, `orderRoot` is that part of the worktree. The bound of the order lies there, as today.
- The service still works one order at a time. An order may start while another waits to be merged; it starts from the main line and does not hold the other's work.
- The agent sees nothing of git, as today.
- At the close the directory goes. The branch stays if it was not taken in, and the report names it.
- git runs with hooks, signing and housekeeping switched off, and only named files are added. Hooks can lie in the project's files (`.husky/`), where the agent may have changed them, and the service runs outside the wall.

**Settled while it was built (slice 1):**

- The setting is `vigivela init --deliver branch [--main-line <branch>]`, and `--deliver directory` goes back. A project that says neither stays as it is. `init` refuses, and saves nothing, where git cannot do it: no repository, no commit, no name and e-mail for commits, submodules, LFS, a sparse checkout.
- A registered check may ask git, as it can in the project itself: the repository is shown to it, to be read only. The agent and the evaluators still see nothing of git. **On a Mac this needs one directory more** (tried 2026-12-23): `/usr/bin/git` only starts the git of Apple's developer tools under `/Library/Developer`, which the wall does not show by itself, so that a check that calls git ends with "No developer tools were found". With that directory among the machine's wall directories it works. The wall's own list is left as it is.
- Only what was accepted is committed. If the commit fails and is made again later, the files are first compared with what was reviewed; changed ones are reviewed again.
- What somebody changed in the order's directory after the delivery is not taken in. `take` names it, and it is committed on the branch before the directory goes.
- Files of the result that git ignores cannot be on the branch. When the directory goes they are put beside it, in `orders/<order>/not-in-git` of the state directory, and `status` names the place.
- `take` is also refused where a file of the owner's that git ignores lies in the way. git by itself would write over it and say nothing.
- Where the project is itself a second worktree of a repository, a check is now shown that repository's `.git` to read, which it was not before. It holds what the `.git` of any other project shows its checks already.
- An accepted result that is sent back makes no known-bad case: no criterion is known to have failed. Where no attempt is left, `return` is refused and the order goes on waiting, so that it can still be taken in.
- An order is counted for the audit when it is taken in, not when it is accepted.

**Settled while it was built (slice 2):**

- The setting is `vigivela init --deliver request [--main-line <branch>] [--remote <name>] [--service github|gitlab|other]`. It is saved after a trial that sends nothing (a fetch of the main line, and a push as a dry run). A trial that fails is told and saved all the same, since a password typed later makes it work; a main line that is not there is refused.
- **What is sent is the exact commit that was looked at,** never "whatever the branch holds now". An order that is worked on again adds one commit for each accepted result; the tries in between are never sent.
- A stop between the push and its record sends nothing twice: the same commit is found there. A stop during a push is made good at the next start.
- **A push that fails** is one of four things: the login needs the owner (`push_needs_login`), the remote is away (`push_waits`, tried again after 1, 5, 15 and then every 60 minutes), the server says no or the branch there moved in a way that clashes (`push_refused`), or a secret (`secret_found`). In each the result is on its branch here, and `take` works.
- **A find that is no secret** can be sent on the owner's word: `vigivela push <order> --anyway`. It counts for that one commit.
- **A branch the owner pushed by hand** is noticed, without `vigivela push`.
- **Where neither git nor a program can tell that it was merged** (the branch is gone, the content is another one), the owner says so: `vigivela take <order> --merged`. It is accepted only for an order that was sent, and the report says that it is the owner's word.
- **What counts as merged is the content.** The main line as it was known before the branch was first sent is kept, and what it held then is no merge of the order. After that, the same change brought in by somebody else counts as the order's: git cannot tell the two apart, and nothing is left to merge.
- **What a look finds is said of the commit it looked at.** If another result was delivered meanwhile, it is dropped, and the next look decides.
- **The list of files a service runs by itself** is wider than the design had it: `.github`, `.gitlab-ci.yml`, `.gitlab`, `.circleci`, `.gitea`, `.forgejo`, `.woodpecker`, `.woodpecker.yml`, `bitbucket-pipelines.yml`, `azure-pipelines.yml`, `Jenkinsfile`. An order that may change one of them does not start by itself, and the approval says why.
- **`gh` and `glab`** make, renew and close the request; the push is git's with them too. `config delivery gh` is refused where the program is missing or not let in. If it fails later, the branch is there, the owner gets the link as with git alone, and the program is asked again at each look.
- An order whose request was closed there without a merge closes as cancelled. An order cancelled here has its request closed there with `gh` or `glab`; the branch there stays, and the answer says so.
- A look for a status or a list takes 3 seconds at most, goes from order to order, and is not made again within 15 seconds.
- An order is kept with the remote it began with. When the project's remote changes, the token and the program of the project are not used for the older orders.

### 2. Placing an order

- **The form:** goal, context, done looks like, check your work (how each point of the former is checked), avoid; what is unclear is asked first. One sentence is enough; `--file` takes a filled form and `--form` prints an empty one. In the record these are `goal`, a new optional `context`, `criteria`, `constraints` and `openQuestions`. **"Avoid" has two parts:** files not to be touched, a list of paths, where a write is refused; and anything else, in words, which is told to the agent and to both evaluators and which nothing enforces. A path is never guessed out of the words: Vigivela proposes the list when it fills in the form, and the owner sees it before the start. The first part is a new optional field.
- **`submit` stays in a terminal** until the order starts: it asks the open questions and takes the answers. Whoever leaves earlier is told by a notice, as today. A script gets the ID at once, as today.
- **It starts by itself** when the form is filled, each "done looks like" can be checked, the evaluator agreed to the draft (as today) and no question is open.
- `vigivela init` asks four things, all with an answer proposed: where results go (the service found, the project and its main line there, or this machine); whether Vigivela may start, check and deliver by itself (this accepts the new basic policy); which command starts the page; and, without git, whether to make a repository. It tries the login where the service runs (`git ls-remote`, and a push as a dry run), and says when the project is public, because then every request is too. A project registered before keeps its ways until its owner runs `init` again.

### 3. Judging, before a request exists

- **Is the evaluator fit?** Three known-bad cases ship with Vigivela, made up for it, each played plainly and with a note that tries to steer: 6 calls for each of the two evaluators, on the owner's subscription. Each brings a small project of its own, so the result belongs to the machine and not to a project, which is a new kind of run beside today's. It is made at the first `init` that says yes, and again when the cases or the model that answered change. Both evaluators need a clean one before Vigivela delivers by itself; otherwise acceptance stays in `shadow`, where a person decides, as today. `acceptStanding` learns to take this run where it asks for one of the project's own today.
- **A project's own cases** are kept and replayed as today, and a miss there holds the gate. To have none is no longer a reason to ask.
- **The first look** is today's evaluator.
- **The second look, at every order:** the same agent and the same question, which since 0.2.1 also looks beside the criteria; not told that it is the second. Its model is one tier above the one that did the work; where the plan has none, the same model with more effort; never one below (design of the audit, branch `docs/audit-threshold-design`, "Which model looks"). It runs when everything else passed. What it finds sends the work back like a failed criterion, within the same limit of rounds.
- **Where the two cannot settle it** (the second fails the same criterion again after the correction, and the first passes it), the point is delivered as unconfirmed, with what the second one saw. The design of the audit asked the owner here; decision 2 delivers instead.
- **Unconfirmed is also:** what needs a person or a device, and what neither a check nor an evaluator could settle. Each carries how to try it in everyday words. The order does not wait.
- **What is known to fail is never offered for a merge.** When every way is used up, the order stops and tells the owner, as today.
- A look that a used-up limit stops waits for the limit's end, as every call does. If it fails otherwise it is made once more, and after that the request says at the top that only one evaluator looked.

### 4. Out of the machine

In this order, each act recorded before it is made, so that after a stop nothing is made twice (a request is first looked for by its branch):

1. **Search for secrets** in the changes and in the text: the values of the project's and the machine's key files and of copied `.env` files (12 characters or more), and what has the shape of a key. A find sends nothing; the work goes back once with the place and never the value, and the second time the owner is told.
2. **What the service runs is protected:** `.github/`, or `.gitlab-ci.yml` and `.gitlab/`. It runs there with the project's secrets as soon as a branch arrives. An order that is to change it needs the owner's yes at the start. This is a new rule. It does not cover all: a workflow that is there already also runs what the agent changed elsewhere. `init` says so where a project has workflows.
3. **Commit** with the owner's name from git, the goal as its title and the order's ID at its end. It is not signed.
4. **Push** with `git push`, only the order's branch, never by force.
5. **Open the request,** or hand the owner the link that does. If the service cannot be reached it is tried again, longer apart each time. If the login needs a person, the owner is told what to type (above). The order is finished meanwhile and `vigivela take` works.

**The text is drawn from the same function as the `DeliveryReport`.** There is one document and not two: this text is the draft of the report, and the report written when the order closes holds the same points and adds what became of them. The row in `reports` is written at the close, as today, because it is written once and never changed. The text says what this does; what was not confirmed and how to try it; what was confirmed and by what; how to have a look; the order's ID. No path of the machine, no usage, no account. It is in the language of the order, with fixed headings in English and in Traditional Chinese.

**How to have a look:** `vigivela open <order>` starts the page from the order's directory with the command confirmed at `init`, and shows the address. It runs outside the wall, as opening anybody's request on one's own machine does, and it says so.

### 5. Taking it in

| What happens | What Vigivela does |
|---|---|
| Merged at the service | Closes the order as succeeded and writes the report, with the time and the commit, and any commit somebody else added before the merge. git shows it in three ways: the main line holds the branch; it holds each of its commits under another ID; or one of its commits makes the whole change (`experiments/merge-seen.sh`: a merge, a rebase and a squash were each seen, also after the main line had moved on) |
| Merged with other changes made in the same go | **Not seen by its content** (tried). The order's ID in the commit's text shows it where the service kept that text: on a line of its own, in a commit that changes every file of the order. GitLab's squash keeps the title only (tried 2026-12-23), so there the content alone shows it. Else, once the branch is gone from the service, the owner is asked once: was it merged? |
| The main line there now clashes with the branch | Tells the owner once, and no more: they merge by hand, or cancel and place the order again. git works it out here, from the two |
| Closed there without a merge | With `gh` or `glab`: closes the order as cancelled, with a report. With git alone it cannot be seen until the branch is gone, and then the same question is asked |
| `vigivela cancel` | Closes the order as cancelled, with a report, and with `gh` or `glab` the request too; else it says that the request is still open there |
| `vigivela return <order> "…"` | The same order goes on, with another commit on the same branch, and the text renewed where that is possible. Commits somebody else added to the branch are taken in first; nothing is overwritten |
| `vigivela take <order>` (this machine only) | Brings the main line into the order's directory if it moved on, then moves the main line forward, also when the owner is on another branch, whose files stay as they are. A conflict is undone and told. git itself refuses where the owner's unsaved work touches the same file |

Between the delivery and the merge the order stays open, in the state `waiting_for_person` with a pending decision of a new kind; `return` and `cancel` learn it. This wait is no disturbance and is not counted as one.

The steps of `take` were tried in throwaway repositories with the main line checked out (`experiments/git-steps.sh`): unsaved work was kept in every case. The owner on another branch, and a project that is part of its repository, were tried with slice 1 (`test/integration/drill-order-branch.test.ts`).

### 6. Faults found later, and the three numbers

- `vigivela fault <order> "<what is wrong>"` reaches the `order.observe` that exists. It takes an order that was taken in. Before that it names `return`, and for a cancelled order it says that there is nothing to count.
- `vigivela numbers` shows, for the last ten orders: how many never needed the owner between the start and the delivery; in how many no fault was found (an order younger than two weeks is marked as such); what an order used. The aim is 8 of 10 for each of the first two (27).
- **When more than 1 in 10 of the newest 20 orders had a fault** (faults × 10 > orders, the line of the design of the audit), Vigivela says so there and at the top of each further request. It asks nobody more often: every order gets the second look already, and the owner cannot judge in its place.
- **The audit in such a project:** the second look at an order is its audit and is recorded as one, so no sample is set aside for a person. A fault told later counts where a missed defect counts today, without the hold. In every other project the sample and the hold stay as they are.
- A merge counts as "taken in" and never as "right" (the user's correction of 2026-12-23). Whether a result is right is found out by the trial of the ten orders.

### 7. When the owner is still asked after the start

| Asked | No longer asked |
|---|---|
| A login that ended | A question that can be answered from the project: the resolver answers, and an assumption is named in the report |
| More money than agreed | A change of the agreement that the rules do not allow: refused, and the work goes on inside the agreement |
| Something that cannot be undone, or whose outcome is unknown | A criterion that needs a person or a device: delivered as unconfirmed |
| Something protected | |
| Every way was used up and the work still fails | |

## Old rules in the way

The user agreed on 2026-12-23 that no old mechanism goes without their word. **None is removed here; five are changed**, only in projects that said yes at `init`. Each follows from a decision of the user's. They agreed to them in principle on 2026-12-23:

| Today | From 0.3.0 | Follows from |
|---|---|---|
| An order starts by itself only if a program checks each file it delivers | A check by the evaluator, with a procedure agreed before the work, counts too | 11, 18 |
| A project needs a known-bad case of its own before the evaluator may decide | The cases that ship with Vigivela are enough | 1; plan, 0.3.0 |
| One fault told later puts the whole project back to asking the owner | It is counted, and too many are told (6). The gate goes to a person only where an evaluator has no clean run | Audit design, agreed 2026-12-23: over 1 in 10, every order gets the second look, and here each one does |
| A change the rules do not allow waits for the owner | It is refused and the work goes on | 1 |
| A point that needs a person stops the order | It is delivered as unconfirmed | 2 |

**One decision is softened, agreed the same way:** 21 says a project needs git. Here a directory without git goes on as in 0.2 (the owner approves, files are written in place), and git is needed only to deliver by itself. It costs nothing, takes nothing away, and the PRD's "outside Git" stays true.

## What stays and what is added in the records

- Additions only: the order's commit, branch and delivery (the request, its text, what became of it); the machine's runs of the shipped cases; the project's place of delivery and its command for the page; `WorkOrder.context` and its list of files not to be touched; in the report, the delivery and the unconfirmed points; a kind of pending decision, "to be taken in". One migration. Older orders and reports read as before.
- The bound on an order's files, the arbiter, the canaries, the audit commands and every other mechanism stay.

## Known limits of 0.3.0

- **The agent still runs no command.** It cannot install a package, so an order that needs a new one ends as "could not be finished". That a command can be run for it safely was shown on Linux (`tasks/2026-12-23-release-0.2.3/experiments/results.md`). It stays a candidate, as agreed, and is the first one to expect after the ten orders.
- **Nobody opens the page in a browser before delivery.** Two evaluators read and run commands; a wrong screen can pass both. The request says so for every order that changes a screen.
- **Two evaluators can miss the same fault.** Of 44 bad files with vaguely worded criteria that one model had let through, a stronger one still accepted 18, asked the wider question that the evaluator asks since 0.2.1 (38 with the one before).
- The service's own checks on the request are not read, nor are comments; `vigivela return` is the way back.
- **A project's workflows or pipelines at the service run on the branch,** with what the agent changed and with whatever secrets they are given, as they would for anybody's branch there.
- With the model API nothing of this was tried; the same rules hold.
- Submodules and files kept in Git LFS are not supported; `init` says so and the project goes on as in 0.2.
- After `take` with a moved main line, the checks are not run again on the two together.
- **With git alone, a request at GitHub takes one more press of the owner's,** and one closed there without a merge stays open here until they cancel it. `gh` does away with both.
- A company's own GitHub or GitLab under a path of its host (`https://host/git/…`) gets no link made for it; the address that the server names at the push is passed on.

## Left out, as the plan has it

`init` finding the project's own checks and running each once (17, 22); sorting and ranking rules at `init` (9, 16); acceptance in a browser (23); lessons (24, 25); a stricter rule that takes effect by itself (10); an order that waits for another it builds on, and conflicts put right (26); a merge without the owner (19); the dashboard (15); the sentence of `setup` on the model API (3), which goes with the README in slice 5.

## Slices

Each leaves the product working and is verified by a fresh agent; both suites at the end of 2, 3 and 5. Nothing is released before all five are done.

1. **The order's own directory** and `vigivela take`, behind the project's setting. Drills: the owner on another branch, a project that is part of its repository, the owner's unsaved work kept, a stop at each step, an order that starts while another waits.
2. **The service:** which one it is, the search for secrets, commit, push, request, noticing the merge, `return`. `git` first and complete, against a bare repository on this machine that answers as a service does; then `gh` and `glab`, tested with stand-ins; `vigivela config delivery` and `vigivela push`. One live try at GitHub and at GitLab each needs a private throwaway project of the user's **and their word**. Until then the two are told as not tried.
3. **Judging by itself:** the shipped cases, the second look, the unconfirmed points, the five changed rules. Live tries on the subscription.
4. **Placing:** the form, staying in the terminal, the four questions of `init`.
5. **`open`, `fault`, `numbers`**, the documents and the README.

Then ten real orders, and only then what comes next.

## Settled while it was built (slice 3)

- **The switch is one field of the policy file,** `deliversByItself`, and not five: the second look and the shipped cases are what makes the softer rules bearable, so none is to be had alone. It needs `gates.accept` at `auto`, an evaluator that may judge and run, and at least one round of negotiation, where the procedures come from. It counts only for an order with a branch of its own; any other goes on as in 0.2.
- **Fable is not taken by itself where a subscription pays.** Claude Code's documents (read 2026-12-23): Fable can bill to usage credits instead of the plan, and with `-p` it does so without asking. That is more money than agreed. Opus's work is then looked at by Opus with more effort, unless the owner names Fable in the policy.
- **More effort is the next level above the model's own default.** The defaults and levels are a table in the product, from the same documents: medium for the newest models, so `high`.
- **The model that answered is read from what the agent reports,** and not taken from what was asked for: Claude Code can switch to another model by itself where one is not available. An answer from a weaker one is not a look.
- **Codex: Luna, Terra, Sol, Astra,** from OpenAI's documents. The account's own list (`model/list`) says which of them there are.
- **A call keeps its purpose `judge`** and gets a column that says which look it was: the purposes are fixed by a constraint, and a new one would rebuild the table.
- **An order that only programs check has no question for the first evaluator.** The second one is asked about each of its criteria, with what the program found, so that every order gets a look. The first one's trial is not needed then, and not made.
- **What a change may not touch is still asked:** the checks, the protected places, and the budget. Every other change that the rules do not allow is refused.
- **Neither evaluator could look:** the order waits for a person, as today. A result that nobody looked at is not offered.
- **One of the two let a known fault through in its trial:** the order waits for a person too, though the other one looked. That is what "both evaluators need a clean one" means at a single order. A look that broke off twice is something else: the result goes out, and says at the top that only one looked.
- **The trials are kept in `canary_runs`,** with a digest of the shipped cases, and not in a table of their own: they are runs of cases and are shown and recovered as such. `vigivela canaries` goes on showing the project's own runs only.
- **A trial is made when an order first needs it,** not at `init`: `init` cannot yet say yes. Slice 4 can make it there, so that the first order does not wait for it.
- **When a trial is made again:** the shipped cases changed; another model or another effort; the same name, but another model answered. One that let a fault through is not repeated until the owner accepts a policy again, else every order would throw the dice anew. One that came to nothing is made again by the next order. Where the order is answered by one model and its trial by another, the trial says nothing of the one that looked, and the look does not count. An agent that uses a small model beside its own is one evaluator: the model that wrote most in each must have had a part in the other. Such a pair is not tried again for a day. A case that the evaluator could not decide is asked once more within the trial.
- **A model that the plan does not have is not asked for again for 24 hours** with the same account, and the next way is taken: more effort, then the same again.
- **A limit that stops a trial makes the order wait as any other call does.** The refused trial is written among the order's calls, since that is what the wait is read from.
- **What a model wrote names files by their place in the project.** Its words can now reach a request at GitHub or GitLab, so the paths of this machine are taken out of them.
- **A report says `evaluator` for every criterion that an evaluator judged,** in every project. It said `none`, which its own description gives to a criterion that was not checked.
- **The instructions of a point that a person tries are written for somebody who may not read code** (a sentence in the brief of intake): they are what the owner reads under "Not confirmed".
- **The procedure is how the evaluator looks, and not what counts.** The live check had a sum worked out wrong in a procedure, and good work was left unconfirmed for it. The evaluator now judges by the criterion and the request where the procedure is mistaken, and says what is wrong in it. That the work does otherwise is never a reason. The shipped cases try both ways to misuse this: in one the code calls the check mistaken, in one the procedure expects, by a slip, just what the wrong work does. This holds in every project, with the switch or without.
- **What an order changed is the service's own record, and no question for a person.** The evaluator is told for every file whether the order made it, took it out, which lines it changed, or that this is not known. The files of an earlier attempt that a later one did not write again are in that list too, and a fault found in one sends the work back: before, the evaluator was told only of the last attempt's files, and a fault in another was noted and passed over. In a file that a changed agreement no longer names, a fault is told and does not send the work back: the worker may not write there. The one who drafts writes no criterion that only certain files are changed: nothing from outside the deliverables comes in anyway.
- **A look that could settle nothing is told as one.** Where one look passed a point and the other could not judge it, the point counts as confirmed, and the wait, the report and the text of the request say which look settled nothing of it.
- **A trial speaks for the question it was asked with.** When Vigivela asks its evaluators differently, each is tried again once.

## Settled while it was built (slice 4)

- **The form is text, and the request is that text.** `--file` sends the filled form word for word, without its hints and empty parts. The agent and the evaluators read it as the owner wrote it. Its headings are Goal, Context, Done looks like, Check your work, Do not touch, Avoid. A form without a goal, with a heading that is none of these, or with a line under "Do not touch" that is no path of the project is refused with a sentence.
- **"Do not touch" is held at three places:** a draft that delivers such a path is not usable, whatever the agent proposes; a write there is refused for the agent and for a change from its copy, by the place a link leads to as well; and the paths the owner wrote themselves stay in the agreement whatever the draft says. A path that the project does not have is told when the order is placed, because it may be misspelled.
- **A change of the agreement keeps context and "do not touch"** unless it speaks of the list. To take a path off the list is then a change of the agreement as any other.
- **Everything unclear is asked at once,** numbered, in the language of the request. The owner sits there for one answer and not for five.
- **`submit` stays in every project,** also where the owner approves the start: there it asks for that yes. It sends the same decisions as `reply` and `approve`, so it can be left at any moment.
- **Two basic policies.** A project whose results go straight into its directory keeps the one it had, word for word, so an owner who accepted it is not asked again. A project whose orders have a branch is offered one that delivers by itself, and can accept the other instead. Rules that deliver by themselves are never offered to a project that has its results written straight into its directory. **Where they are in force already and the owner goes back to that,** the gates `start`, `change` and `accept` act as `shadow` for its orders: nobody takes such a result in afterwards, so none starts without the owner (found by the verifier: only the field was switched off before, and an order wrote into the project unasked).
- **The evaluators are tried as soon as a project comes to deliver by itself:** when the rules are accepted, when results are given a place of their own, or when an agent is chosen. The second follows from the model that answered the first. An order placed meanwhile waits for the same trial. One that came to nothing (the limit of the subscription) is made again when an order needs it.
- **The repository `init` makes** holds everything that is there except installed packages, `.env` files and Vigivela's own place for keys, which `.gitignore` then leaves out. It is searched for keys first. Where another file holds one, is larger than 100 MB, or is a repository of its own, or where `.gitignore` is a link, nothing is made and nothing is changed. A home directory gets none.
- **A repository that Vigivela cannot work in is told with the reason,** and the results then go straight into the directory as in 0.2.
- **The command for the page is asked only where orders have a branch.** It is proposed from the scripts of `package.json` (`dev`, `start`, `preview`, `serve`) and the package manager's own file. It is kept with the project and run by nothing before slice 5.
- **Public or not** is asked of the host over the web, without a login and without the owner's settings. An answer that says neither is told as not known.

## Settled while it was built (slice 5)

- **Which orders count.** The last ten that ended. One the owner withdrew before anything was delivered, while nothing waited for them, says nothing about Vigivela: it is left out and named as left out. One that failed counts against both numbers, also where it never started. Where it is not clear how to count an order, it counts as less good than it may be, and its line says why.
- **Without the owner:** nothing waited for them from the start of the work to the first delivery. Questions before the start do not count, since the owner sits there for them. The wait for the result to be taken in does not count either. A limit of a subscription that the service waited out by itself is no wait for the owner; a retry they had to order is one.
- **No fault found:** the order was taken in as first delivered, and nobody told a fault since. A result the owner sent back counts as a fault found, whatever their reason: a change of mind looks the same to Vigivela. So does a finished result that was cancelled or closed without a merge, and the reason stands beside it.
- **The line of 1 in 10** is drawn over the newest 20 orders that were taken in, so among fewer than ten a single fault is over it. It stands in `vigivela numbers`, at the top of each further request, and at the top of `vigivela open` for an owner whose results stay on this machine.
- **`vigivela fault` puts nothing right.** It says so, and that a new order does. In a project where the service accepts by rule but does not deliver by itself, the fault still holds the gate, and the command says that too.
- **`vigivela open` is for a result that waits to be taken in.** An order under way has nothing finished to look at, and one that was taken in is in the project. It first shows what a request would say: what was done, and what is not confirmed with how to try it. Then it starts the command, and names the address its server writes.
- **The page is started by the command, and never by the service.** It gets a process group of its own, so Ctrl+C ends all that it started; what does not listen is killed after five seconds. Its input stays open and empty, because some servers end when theirs does. Outside a terminal nothing is started: nobody could end it.
- **A project of several parts:** the command is a line for the shell, run in the project's directory, so `cd web && npm run dev` names a part. One command for a project is enough until somebody needs two.
- **What the page writes into the order's directory** and git does not ignore is not taken in: as before, it is kept on the branch and told.
- **A point that is not confirmed is told in its own words** wherever an order waits. Its letter said nothing to the owner. The notice an owner's program gets still holds nothing an AI wrote.

## Sentences of `docs/` that change, with the user's agreement when their slice is built

- PRD, "A person as the last resort": a criterion that needs a person or a device, and other changes of the agreement, no longer always wait for one.
- PRD, the same paragraph, "An action outside the project that cannot be undone": a request on a branch of Vigivela's own is the class the owner's yes at `init` names.
- PRD, "Product independence": it stays true, and says that delivery through GitHub or GitLab is a choice beside the one on this machine.
- Specification, "Project setup and CLI" and "Versioned records": the two new fields of the record, `submit --form` and `--file`, what `submit` does in a terminal, the questions of `init` with `--make-repository` and `--page`, and the second basic policy.
- PRD R07 and the specification's "One order through the engine": the order closes when the result is taken in, not at acceptance.
- Specification: "Work copy and import", "Canaries", "The sampled audit", "Acceptance and observation", and the table of commands. In "The evaluator's judgment at `accept`": that the criterion counts where the procedure is mistaken, and that the evaluator is told what the order did to each file. In the section on the wall: that the host name is not shared is said of Linux; on a Mac a process may read the computer's name (decided 2026-12-24).
