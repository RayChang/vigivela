# 0.3.0: from an order to a request the owner merges

Started on the user's word of 2026-12-23 ("開始", to writing the design of 0.3.0). The design is in [design.md](design.md). The user agreed in principle the same day, and to begin with slice 1.

- [x] The direction, the plan and the code read; the claims about the gates tried with the product's own functions
- [x] The git steps tried in throwaway repositories (`experiments/git-steps.sh`), and a push with the login of `gh` as a dry run
- [x] A fresh reader held the design against the user's decisions and the code: FAIL, 15 findings, all answered in the text (the largest: what happens when too many faults are told, where the draft of the report lies, `take` from another branch)
- [x] The same reader looked at the corrected text: FAIL on two sentences (where the root is read; one document or two), 4 smaller points; all put right in the text, not read a third time
- [x] The user's answers, 2026-12-23: agreed in principle. Their change: not GitHub alone; for now the logins of `gh` and `glab`, a token of its own later; Vigivela must find out which service a project uses
- [x] Their second change, the same day: plain `git` commands by default, `gh` or `glab` only where the owner names them; stop and let the owner type a password where one is needed; a token of the project's own named with `vigivela config`. Slice 1 is untouched by it
- [x] Slice 1: the order's own directory, and `take`. Built on `feature/order-own-directory` (2026-12-23), local. A fresh verifier: FAIL with four findings, three put right and one written down in the design; the second time PASS, with one more small gap, closed after it
- [x] Slice 2: the service (`git` for all, then `gh` and `glab`). Built and verified on `feature/deliver-with-git` (2026-12-23), local
- [x] Slice 3: judging by itself
- [x] Slice 4: placing. Built, verified and tried live on `feature/place-order` (2026-12-24), local
- [ ] Slice 5: `open`, `fault`, `numbers`, the documents

## Slice 2 in parts

- [x] Reaching a remote with plain git: which one, whose, fetch, push, a merge seen in the main line (`src/engine/remote.ts`)
- [x] Secrets looked for before anything leaves, and the text of the request (`secret-search.ts`, `request-text.ts`)
- [x] An order sent, waited for and closed by itself; `vigivela push`, `vigivela config delivery`, `take --merged`
- [x] `gh` and `glab` where the owner names them, against stand-ins only
- [x] A fresh verifier: FAIL, five findings, all answered. The worst: a commit that only spoke of an order ("We spoke of Vigivela-Order: … yesterday") closed it as merged. Now the ID must stand on a line of its own, in a commit that changes every file of the order. The others: the time budget had no entries for the new files; a password with an `@` in it was cut only in part; the same change by somebody else, made before the branch was sent, counted as the merge; the finding of a slow look could close a newer result
- [x] Its second look: PASS. It ran the token over HTTP and `gh`/`glab` against stand-ins as well. What stays open by its word: the same change by somebody else, made at the remote between the last fetch and the first push, still counts as the merge; the scrub of a password was read and not run by it (`test/unit/remote.test.ts` runs it)
- [x] The whole suite on both machines at `30a5d74`, slices 1 and 2 together, time budget ok and exit 0 on both. Linux: 1569 pass, 25 skip, 0 fail, 284.85 s. Mac: 1544 pass, 50 skip, 0 fail, 134.62 s
- [x] What the Mac's earlier runs found: a check that calls git (see Open); a drill of the wall that killed the service before the watcher was gone, a fault of the drill (a delay put in on purpose failed the old order twice and the new one never); one unit test of 11 s, now with one clone for all its cases
- [x] One try at GitHub, on the user's word, with plain git, a private throwaway project and the scripted executor (2026-12-23, build of `30a5d74`'s source, from Linux over SSH). See "The try at GitHub"
- [x] The same at gitlab.com, on the user's word: one order with plain git, one with `glab` 1.141.0. See "The try at GitLab"
- [ ] `gh` named, at GitHub. Until then it counts as not tried

## Slice 3 in parts

Started on the user's word of 2026-12-23 ("好"), on `feature/judge-by-itself` from `a0e6fb6`. One chain, so the main session writes it and a fresh `dispatch-verifier` checks it. Built with the scripted executor first; the subscription is not used before the user is asked again.

- [x] The switch: `deliversByItself` in the policy file, and the orders it counts for
- [x] An order starts where the evaluator checks what no program does
- [x] A change the rules do not allow is refused and the work goes on
- [x] A fault told later is counted and holds nothing
- [x] The three cases that ship, their run on this machine (`src/engine/trials.ts`, kept in `canary_runs`), and the accept gate that rests on it
- [x] The second look: which model, the call, and what the two say together
- [x] Points that could not be confirmed are delivered, in the report and in the text of the request
- [x] Claude Code, Codex and the model API: the model and the effort of a look, and one that the plan does not have
- [x] A fault of slice 1 found on the way: a finding marked as older than the work was held against an order on a branch, because the earlier files were read from the project and not from the order's directory. Put right; the drill goes red with the old line put back
- [x] A fresh verifier. First time FAIL, four findings: two old tests that did not know the new fields of a policy (found by the suite as well, put right); the first look could count on the trial of another model than the one that answered (put right, red first); migration 31 was edited in place, which holds only while it is unreleased (it is; no database of the user's is at 31); the report's `evaluator` for every project (meant, now written in the design). Second time FAIL, one finding: an agent that uses a small model beside its own had its trial made anew and its owner asked at every order (put right, red first). Third time PASS at `f09b501`
- [x] Both suites. The Mac's first run was red: the drill that types a password let git hand it to the Mac's keychain, where a test's home has none, and the system showed its owner a window and waited. No test reaches the machine's keeper of passwords any more (`withoutStoredLogins`). At `4c59e40` exit 0, time budget ok on both. Linux: 1590 pass, 25 skip, 0 fail, 290.2 s. Mac: 1565 pass, 50 skip, 0 fail, 122.03 s
- [x] Tried live on the subscription, on the user's word (2026-12-23, the Mac, four small orders): all four reached their branch with nobody asked, both faults put in were caught and corrected, both models failed every shipped case. `live/results.md`
- [x] Two things the live check left open: a slip in the agreed procedure left a good result unconfirmed, and a point that the service itself knows (which files changed) was handed to a person. Put right and tried live again (2026-12-24, four more small orders: nobody asked, nothing left unconfirmed, all three planted faults caught). `live/results.md`
- [x] Found on the way, by a drill: after a correction the evaluator was told only of the last attempt's files, and a fault it found in an earlier attempt's file was noted and passed over. In the released versions too. Put right, red first (`089dd37`, `f3c2fb8`)
- [x] Both suites after that, at `70107af`, exit 0, time budget ok on both. Linux: 1590 pass, 25 skip, 0 fail, 305.57 s. Mac: 1565 pass, 50 skip, 0 fail, 122.62 s. The verifier passed the product at `f3c2fb8`; `70107af` changes tests only and was not given to it
- [x] **On a Mac, Node programs that load `os` crashed behind the wall, `npm` included** (`live/results.md`, 5). On the user's word (2026-12-24, "好") a walled program may read the computer's name, and nothing else that was closed (`7219659`)
- [x] A second look that could settle nothing was not told to the owner (`live/results.md`, 4). Now it is, in the wait, the report and the text of the request (`600ed8b`). The event `accepted` in between still reads "All N criteria pass", which is true; left as it is, since the events beside it say the rest
- [x] Both suites at `600ed8b`, exit 0, time budget ok on both. Linux: 1591 pass, 25 skip, 0 fail, 298.64 s. Mac: 1566 pass, 50 skip, 0 fail, 121.17 s. A fresh verifier: PASS by reading
- [ ] An edit of the owner in a file of the order while it is under review is told to the evaluator as a change of the order (`withChanges`, `src/engine/engine.ts`), and a finding in a file of an earlier attempt that is gone by the end of the look is only noted. Mainly where the order works in the project itself. Found by reading; deferred as rare and safe: it can send good work back, never let bad work through
- [ ] A canary case is kept with the files of the review alone. Where the first review follows an attempt that wrote files and then had its change refused, the case lacks those files (`keepCanary`). Found by reading; deferred as rare
- [x] A first order waited for the trials, 1.5 to 2 minutes for each of the two evaluators. Since slice 4 they are made as soon as the rules are accepted

## Slice 4 in parts

Branch `feature/place-order` in `.worktrees/feature-place-order`, from `d8d6a08`. The parts form one chain through the same files (`contracts.ts`, `engine.ts`, `main.ts`, `format.ts`), so the main session builds them and a fresh `dispatch-verifier` looks at them (the `dispatch` skill, step 3).

- [x] **The form in the record.** `WorkOrder.context` and `WorkOrder.doNotTouch`, both optional. Accepted when: a write under a path of `doNotTouch` is refused by the service for a mediated write and for a change brought in from a work copy; a proposal that delivers such a path is not usable; the agent and both evaluators are told context and list; an older order reads as before; a change that says nothing of the two keeps them
- [x] **The form as a file.** `vigivela submit --form` prints an empty one, `--file <path>` places a filled one. Accepted when: a form without a goal, or with a heading Vigivela does not know, is refused with a sentence; the paths under "Do not touch" are in the agreement whatever the agent proposes
- [x] **`submit` stays in a terminal** until the order starts. Accepted when (a drill in a terminal): it shows the question of the draft and takes the answer; shows the form that was filled in before the work starts; asks for the start where the rules leave it to the owner; ends with "Started. You can leave now."; Ctrl-C leaves the order running and says how to come back; outside a terminal the answer is the one of today
- [x] **The rules for delivering by itself ship with Vigivela.** The basic policy of a project whose orders have branches of their own; the one of today stays for a project whose results go straight into the directory. Accepting rules that deliver by themselves starts the trials of the evaluators in the background, so that the first order does not wait for them. Accepted when: `vigivela policy` shows the right one for each; after an acceptance both evaluators have a trial with no order placed; an order placed meanwhile waits for the same trial and makes none of its own
- [x] **The questions of `init`.** Where results go (the service, the project and its main line; this machine; the directory); a repository where there is none; the command that starts the page; whether Vigivela may start, check and deliver by itself. Each has an answer proposed and Enter takes it. Flags for a script: those there are, `--make-repository`, `--page`. Accepted when (drills in a terminal): Enter at every question ends with a project that delivers by itself; a project without git gets a repository whose first commit holds no secret and no installed package; a host with a name of its own is asked for; a repository that cannot be used says why and goes on as in 0.2; `init` a second time proposes what was chosen
- [x] **Public?** Asked of the host without a login, with nothing sent. Accepted when: a repository that anybody can read is told as public, one that asks for a login is not, and one that gives no answer is said to be unknown
- [x] The help text, "Settled while it was built (slice 4)" in the design, the list of the sentences of `docs/` that change (the sentences themselves with the owner's agreement, in slice 5)
- [x] A fresh verifier. First time FAIL, four findings. **Rules that deliver by themselves stayed in force after the owner went back to `directory`,** and an order wrote into the project with nobody asked: the gates now act as `shadow` for an order without a place of its own (`withoutPlace`, `e1f9e4b`, red first). `makeRepository` wrote through a `.gitignore` that is a link: refused now. A form that begins with a byte order mark was refused with a wrong sentence: read now. A line of prose under "Do not touch" counts as a path: left, since the owner is told at once that the project has no such path. Second time PASS
- [x] Found by the Mac's suite after that: an evaluator that had let a known fault through was tried once more where its trial began in the millisecond the policy was accepted (4 of 20 runs of that drill). Put right, red first (`6605817`); 20 of 20 runs green afterwards. The verifier did not see this commit, which changes one comparison, nor the one after it, which changes tests only
- [x] Both suites at `ef928c2`, exit 0, time budget ok on both. Linux: 1608 pass, 25 skip, 0 fail, 298.03 s. Mac: 1583 pass, 50 skip, 0 fail, 122.91 s
- [x] After the live try: Linux at `6be32c1` exit 0, 1609 pass, 25 skip, 0 fail, 301.52 s, budget ok; Mac at `814e612` exit 0, 1584 pass, 50 skip, 0 fail, 122.94 s, budget ok. The Mac was red at `6be32c1` (1 fail): `drill-order-request.test.ts` looked through the last 2000 characters of a check's output, and a PATH of 814 characters pushed its start out. Shown red on Linux with a long PATH, put right in `814e612`; on Linux that file was run after it, not the whole suite
- [x] A fresh verifier on `6605817`, `ef928c2`, `6be32c1`, `814e612`: PASS. It left one thing: an item of several lines that is no longer in a changed draft is shown without its indent (`changedForm`, `src/cli/format.ts`). Goes with slice 5
- [x] Tried live on the subscription, on the user's word (2026-12-24, the Mac, five small orders placed by hand in a terminal): each started within about a minute, only the vague one asked, nobody was asked after the start, all five results are right. `live/results.md`, "The check of slice 4"
- [x] Put right after it (`6be32c1`): two orders that clashed sent their owner to git; four words of the terminal; a sentence of the brief on "Do not touch"
- [x] A point that is not confirmed is named by its letter where the order waits to be taken in. With `vigivela open`, done in slice 5
- [ ] **For the user to decide:** whether Vigivela puts right by itself an order that clashes with one taken in before. Set aside by them on 2026-12-23; in the live try it met two of four orders placed together

Decided while planning, each with its reason:

- **The form is text, and the request is that text.** `--file` sends the filled form as the request, word for word, without its empty parts. The agent and the evaluators read it as the owner wrote it, nothing is added to the records, and an evaluator that compares the draft with "the person's own words" compares it with the form. Only the list under "Do not touch" is read by the program as well, since it is the part that is enforced.
- **Two basic policies and not one that changed.** The design says "the new basic policy". A project whose results go straight into its directory goes on as in 0.2, where the owner approves, so its basic policy must stay the one with the gates in `shadow`. Which one `--basic` means follows from where the project's results go.
- **The trials start when such rules are accepted,** not by a command of `init`: a script that accepts them gets the same. Changed while it was built: also when a project with such rules gets a place for its results or an agent, because the rules then begin to count. They are made one after the other, since the second look's model is known only from the model that answered the first.

Left as it is, each known: a repository with no commit whose `.gitignore` is a link is refused even where nothing would be written into it; an order placed while results went straight into the directory is asked about to its end, also when the owner chooses branches meanwhile (read, not run).

## Slice 5 in parts

Started on the user's word of 2026-12-24 ("Go", to "the last part of 0.3.0", the documents named with it). Branch `feature/faults-numbers-open` in `.worktrees/feature-faults-numbers-open`, from `93b1760`. The parts go through the same files (`contracts.ts`, `handlers.ts`, `main.ts`, `format.ts`), so the main session builds them and a fresh `dispatch-verifier` looks at them (the `dispatch` skill, step 3).

- [x] **`vigivela fault <order> "<what is wrong>"`.** Accepted when: it records a missed defect of an order that was taken in, and says that this puts nothing right and how to have it put right; before that it names `return`; for an order that was cancelled or failed it says that nothing of it was taken in; where the fault puts the project back to asking its owner, it says so
- [x] **`vigivela numbers`.** Accepted when (a unit test of the reckoning, one drill of the command): the last ten orders that ended, with the three numbers and one line for each order; what counts is written under "Settled while it was built (slice 5)" in the design; more than 1 in 10 of the newest 20 with a fault is said there and at the top of the next request
- [x] **`vigivela open <order>`.** Accepted when (a drill in a terminal, with a page of its own): it shows what the result does, what is not confirmed and how to try each point, in the language of the order; says that what the order made now runs outside the wall; starts the command of the project in the order's directory and names its address; ends with Ctrl+C and leaves nothing running; without a command, outside a terminal and for a closed order it says what to do instead and starts nothing
- [x] A point that is not confirmed is told in words, and not by its letter, where the order waits to be taken in
- [x] What slice 4 left: an item of several lines that is no longer in a changed draft keeps its indent; the empty directory `orders/<order>` goes with the order
- [x] README, the help text, and the sentence of `setup` on the model API
- [x] PRD and specification, on the user's word of 2026-12-24 ("Approve", to the changes told in plain words and to releasing 0.3.0). The implementation plan names nothing that 0.3.0 changes
- [x] A fresh verifier; both suites, time budget ok on both

Results (2026-12-24): one verifier passed the three commands with four small findings; a second one failed the filter below at first (a question at the prompt, the words of a git server, characters that turn the reading direction) and passed it after the correction. The code is the same since `1d3ce6d`: at `4633fa7` `bun run test` on Linux → exit 0, 1620 pass, 25 skip, 299.82 s, budget ok; on the Mac → exit 0, 1595 pass, 50 skip, 130.77 s, budget ok. No live try of this slice with a real agent, and no real dev server was started by `open` (the drill has a page of its own).

Added beyond the parts: text of an agent, a project file or a git server cannot steer the terminal on any screen (`plain` in `src/cli/format.ts`). `status`, `list`, `report` and the questions before `checks accept` and `policy accept` had let it through since the first version. What the page of `open` writes itself stays as it comes.

Known and left: a program that detaches itself from the page (`setsid`) goes on after Ctrl+C, and the help says so; zero-width characters are not taken out, since emoji and some scripts need them.

## Release

- [x] Upgrade tried with the program of 0.2.3 itself: one closed order and one that waited for its approval, made by it. Under the new version the report reads the same, but for the added `place`, and the waiting order was approved and closed
- [x] What goes out was searched for private things. Version and [release notes](release-notes.md) written
- [x] Both suites at `2b0d1c7` (later only this record): Linux 1620 pass, 25 skip, 0 fail, 296.86 s, budget ok, exit 0; Mac 1595 pass, 50 skip, 0 fail, 128.4 s, budget ok, exit 0
- [x] `develop`, `main`, the tag `v0.3.0` and the release at GitHub, on the user's word of 2026-12-24

## The try at GitHub

| What | Seen |
|---|---|
| `init --deliver request` | Named GitHub, the repository and `main` by itself; its dry push was let in, and nothing was sent |
| The order | Pushed one branch with one commit; `main` there and the owner's own files untouched |
| The address printed | The owner opened it signed in: title and text were filled in. They pressed "Create pull request" and merged with a merge commit |
| The merge noticed | Merged 13:16:53Z, closed 13:20:12Z by the service's own look (every 5 minutes); nobody asked for the status in between. The commit in the report is the merge commit GitHub names |
| Afterwards | Order `succeeded`; branch and worktree here removed; the branch at GitHub stays, for the owner to delete there |

Two faults of the words found by it and put right: the address held brackets, where some terminals end a link; and two lines of `vigivela status` were called "request", so the second is now "pull request" or "merge request". Not covered: a squash or a rebase at GitHub, a password or token over HTTPS, a protected main line, a second person's commit.

## The try at GitLab

Two orders on 2026-12-23, build of `542c109`, from Linux over HTTPS with the login `glab` hands to git, the service's look set to every 20 s. The agent merged both through GitLab's API, on the user's word, and had the project deleted afterwards.

| | Order 1: plain git | Order 2: `glab` |
|---|---|---|
| The request | Made by GitLab from the push options; title and text there, its address read from what the push printed | Made by `glab mr create`; title and text there |
| Merged | With a merge commit | Squashed, then a merge commit |
| Closed | 1 s after the merge, `merged` | 16 s after it, `rebased` (one commit, the same change under another ID) |
| With git alone | Yes | Yes as well: `mergedInto` run by hand on the fetched repository gave the same commit |

GitLab removed each branch at the merge, and neither order took that for a request gone. **GitLab's squash keeps the title only**: the line `Vigivela-Order` was not in the commit's text. So at GitLab the content alone shows a squash, as here; where somebody changed the result in the same go, the owner is asked (`take --merged`), unless `glab` is named.

Not covered at either service: closing a request on cancel, renewing one after a return, a clash, a second person's commit, a token of the project's own.

## Open


- On the Mac there is no `glab`, and `gh` says that its login is invalid when asked over SSH (both looked at 2026-12-23). Neither is needed for the default way any more.
- Not tried: a push from the service on the Mac, where the SSH key may be held by 1Password.
- **On a Mac a check that calls git fails behind the wall as it is set up**: `/usr/bin/git` starts the one under `/Library/Developer`, which the wall does not show, and says "No developer tools were found". Found by the Mac's first run of slice 1 (2026-12-23); the wall's list is the one of 2026-12-14. Probably the same for the other programs Apple ships this way (`make`, `cc`, `python3`); not tried. The machine's owner can name the directory today (`VIGIVELA_WALL_READ`, tried). `vigivela setup` does not offer it, because the wall itself comes up. Proposed: setup looks for it on a Mac and asks the owner whether the wall may show it, to be read only. Needs the user's word, since it touches what the wall shows on their machine.
- Not measured: making an order's directory on the Mac.
- Which command is the right one for `open` in a project of several parts (a web page and an API).
