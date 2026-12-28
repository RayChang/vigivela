# 0.6.1: eight faults that real orders showed

Status: **agreed by the user on 2026-12-28,** after the check by a fresh agent (`review.md`; it could not use `/cove`, which only a person can start), with the sentences of the specification below and six small orders on the plan's quota for item 7. Branch `bugfix/order-small-faults`, from `develop` at `8597fe5` (0.6.0).

Each item is on `tasks/open-items.md` (section 5) and was named to the user on 2026-12-28. Nothing here is a new command. **Tried** means seen in a run on 2026-12-28 (`trials/results.md`); **read** means seen in the code only.

| | Fault | What the owner has of it | Basis |
|---|---|---|---|
| 1 | What a check hides reaches the worker through another check | A hidden check no longer shows whether the work is right | Tried |
| 2 | A question of the worker uses up one of three attempts | An order stops sooner, for asking | Read, and seen in a real order |
| 3 | The service answers nobody while it copies a large project | `vigivela` seems dead for 15 s | Tried |
| 4 | Where no program is named for it, nobody is told that an order stopped, and `doctor` says "ok" | An order stands still for hours | Tried on both machines of the user |
| 5 | A result that only waits to be merged is marked like a fault | The owner cannot tell which order needs help | Read |
| 6 | `init` picks the main line without asking | Orders start from, and go into, the wrong branch | Tried |
| 7 | Every saved skill goes whole into every call | The plan's quota | Counted |
| 8 | A check that only finds a text in a file stands under "Confirmed by running it" | The owner believes more than was shown | Counted |

## 1. What a check hides stays hidden

**The fault.** At a review every command check runs where the hidden files lie, and in an order with a worktree of its own the repository's history too. Only the output of the check that hides them is held back. Any other check that fails hands its output on: its last 800 characters stand in the reason the worker is given. (The requests for the evaluator and the resolver hold up to 2,000; the text made of them names only the check and its outcome today.) Tried: with a hidden check `holdout` and a second check that prints every file under `test/`, the worker's second request held the hidden text. **It needs no ill will:** a check that runs a project's whole test suite finds the hidden tests as well and prints what they expected.

**The change.** While any accepted check hides a path, the output of *every* command check is held back from the worker, the resolver and the evaluator, as that of the hiding check is today. For a check that hides nothing they are told its name, that it failed, what passing shows, and, where the worker has `run_check`, that it can run the check itself and see all of the output: there neither a hidden file nor the history is in reach. The owner sees the output in `status` and `report` as before, and the stored review does not change.

- One place: `workerCriterion` and `workerReview` (`src/engine/holdout.ts`), which every reader already goes through (`engine.ts` 2463, 3850, 4577, 5380, 6437; `judging.ts` 242; `going-on.ts` 60). They are given the accepted check set, because the check that hides need not be one of the order's.
- The arbiter reads no output, but it is told whether a path that the worker asks for is named in one (`engine.ts` 5881, `arbiter.ts` 102), of the hiding check too. It is given the same copy as the others.
- The set in force at the time of reading counts, so an earlier review is held back too once a check hides a path.

**Not taken: hide the files and the history from the other checks at a review.** The worker could then be shown their output. But a check that asks git would fail at every review of such a project, and a suite that covered the hidden tests would silently stop doing so: verdicts would change, not only words.

**What it costs.** Only projects with a hidden check notice it. The worker runs the check once more itself. Where it fails at the review only, or the agent's program does not take `run_check`, the worker cannot see why; where the hiding check fails too, it says what is expected, and else the order comes to its owner, who sees the output.

**What stays open:** that a check passed or failed is told, and has to be. Whoever tries often enough learns something from that; the attempts of an order bound it.

## 2. A question uses no attempt

An order has three attempts by default. A call that ends in a question hands nothing in, and counts as one. The same was put right for requests to change the agreement in 0.5.3 (`FREE_REQUESTS`, `src/engine/claims.ts`).

**The change.** The first three questions an order's worker asks use no attempt, whether a person or the resolver answers them; later ones do, so that a worker that only asks comes to an end. They are counted apart from the three requests, because the worker is told that its first three requests are free, and that must stay true. The worker is **not** told that questions are free: it should decide what it can decide. Where the limit is told, so is how many questions were not counted. Tokens count as before, and so do a stop condition and an error.

**Left as it is:** what the worker had done before it asked is dropped, as today.

## 3. The service answers while it copies

**The fault**, measured on this server with 54,000 files of 28 KB, the size of a real project: the copy for an attempt holds the whole service for 13.8 to 15.3 s, the comparison after the call for 5.4 to 5.7 s (not on the list until now), the removal for 1.0 s. A command waits 2 s for an answer and then says that the service does not answer.

**The change.** The same steps in the same order, with a pause for others after every 25 ms of work. Tried with a prototype on the same files, and a client that asked all the while: 14.1 s and 5.6 s in all, so no slower, and **the longest wait for an answer was 39 ms**. The copy for Codex is made in another way (`copyBrokerFile`: each file through a checked descriptor); there 16.3 s against 16.2 s, and never more than 30 ms without a turn for others.

- `createWorkCopy` and `diffWorkCopy` become asynchronous; a large single file pauses between its pieces of 1 MB too. The descriptor stays open across such a pause, so what was checked is what is read; the look at an entry and its opening stay in one piece. In the plain way the bytes are copied with the asynchronous `copyFile`.
- `removeWorkCopy` renames the directory to another name in the same place (`workBase`), which is instant, and removes it in the background (tried: the service is free meanwhile). The second try after opening closed directories stays, and a removal that fails is logged as today. The service waits for these at its stop. What a crash or a failure leaves is swept at the next start, because everything in `workBase` that belongs to no attempt is.
- `copyHolder.shown()`, and so the view of a role's process, becomes asynchronous. Two that ask at once share one copy, and a call that ends meanwhile stops the copy and removes it.

**What can happen now in the pauses, and what is done about it.** This is the riskiest part of the version.

| In a pause | Done |
|---|---|
| The order is cancelled, its grant revoked, or the service stops | The call's stop signal is registered before the copy begins, not after it as today, so what stops a call stops the copy, at its next pause. The claim is looked at again after the copy, with no pause between that look and the start of the agent |
| Another order brings its changes into the same directory (results straight into the project) | Every copy from a directory (for an attempt, for a judging role, for a canary) and every import into it take turns, by a lock on its real path. Nothing else is asked for while it is held, so two cannot wait for each other. An order with a worktree of its own meets nobody there |
| A worker that writes through the service (the model API) writes one file | No lock. Its writes are spread over its whole call, so a copy could fall between two of them before as well |
| `take` merges into the owner's checkout | No lock. git does it in a process of its own, which the service never held up |
| The claim ends while the copy is compared | The state is read again after the comparison. From there to the applied result nothing pauses, as today; each write checks the claim already. The agent's processes are gone before the comparison begins, as today |
| The service is stopped or crashes | A copy without a recorded answer is dropped at the next start, and one with an answer is compared and brought in again, both as today |
| The owner changes a file | As today: another program was never held up by the service |

**Not taken:** a second process or thread for the copying (more to supervise, for no gain: the time is the disk's); a longer patience of the client (it would hide the next fault of this kind).

## 4. Nobody is told: say so where it matters

`vigivela setup --notify <name>` names a program of the owner's that is run when an order waits. Where none is named, `doctor` says **ok**, and nothing is said when an order is placed. Neither machine of the user has one.

**The change.**

- `submit` ends with one line where no program is named: nothing tells you when an order needs you; how to name a program; and that until then `vigivela list` shows it and `vigivela wait` ends when it happens. The same after several orders in one go and `series add`. The JSON has an additive field for it.
- `doctor` says **attention** in place of **ok**, with what to do. Orders still run, and it still ends in "Ready".
- The skill tells the owner so after placing, in place of only saying where they are told.
- The README gets a small program to copy for a Mac (`osascript`) and one for a Linux desktop (`notify-send`), both tried before they are printed, and from a service that was started the usual way: a program without the owner's desktop session shows nothing, and says so nowhere they would look.

**Not taken: a notice built into Vigivela.** The specification says "Vigivela has no channel of its own", a notice on the screen does not reach an owner who is away, and a server has no screen. It would be a feature of its own.

## 5. "ready" is not "needs you"

**The change.** In `list`, `wait` and the summary line, an order whose result passed and only waits to be merged or taken in is marked **`ready`**; **`needs you`** stays for everything that stands still without its owner. `ready` is a pending `take_in` with the cause `request_open`, `request_to_open` (also where `gh` or `glab` could not open it: the owner opens it by its address, the usual way at GitHub) or `not_taken_in`; a push that needs a login, a refused push, a find of a secret, a clash and a request that is gone stay `needs you`. The summary counts them apart: "1 order needs you", "2 results are ready to be merged".

**`vigivela wait` without an ID** ends at once today when any result waits to be merged, so it is no use as a bell while one does. A result that was ready when the wait began, and still is, no longer ends it while another order is at work. It does end when that result comes to need its owner (a clash, say), when another becomes ready or needs them, and when nothing is at work any more; then it prints the ready ones too. Its JSON and its exit codes stay as they are.

The notice of item 4 is still sent for a result that is ready; its sentence tells the two apart already. The help text and the skill's text on `wait` change with it.

## 6. `init` asks for the main line

**The fault.** `mainLineOf` (`src/engine/repository.ts`) takes the branch that `origin/HEAD` names, else `main` or `master`. In a terminal it is only a word inside the choices for where results go. And, found on 2026-12-28: **`init --accept-discovered --deliver …` without `--main-line` puts a main line that was chosen earlier back to the guess**, without a word (tried: `develop` became `main`).

**The change.**

- In a terminal, where the owner is on another branch than the one found, `init` asks first: "Which branch do orders start from, and go into?", with the branch found, the branch they are on and how many commits it has that the other lacks, and any other by its name. A choice made earlier is proposed, as today. **The first time nothing is proposed**, and a number has to be typed: which one is right cannot be known, and Enter took the wrong one before.
- For scripts, a main line chosen earlier is kept unless `--main-line` names another. Where that branch is gone, nothing is saved, and the answer names the flag. Where the owner is on another branch than the main line, the answer says so in one line, with the flag.

**Not taken:** to propose the branch the owner is on. On a branch for a single feature that would be the worse mistake.

## 7. A skill is named, and read when it is needed

**Counted** in the project with the most real orders: 7 documents, 92 KB, go into every call; 68 KB of it, three quarters, are 4 skills. They stay in the conversation through all turns of a call. What part of the plan's quota that is was not measured: the plan does not tell how it counts text read from its cache. Another project offered 34 skills.

**The change.** A skill is given by its name, its description and its path, with the sentence that it is to be opened before work of its kind is done. Instructions (`AGENTS.md`, `CLAUDE.md`) and knowledge go in whole, as today. Every role that is given documents has a tool that reads files, with each of the three agents.

- **Whole, as today, where the reference would not do.** Three cases, each looked at when the call is made: no description can be read from the head of the file (new: only its name is read today); the service's own reader (`readProjectFile`, 256 KB at most) does not give the file at that path in the *files of the order*; or it gives another text than the project holds. That happens: documents are read from the project, and an order with a branch of its own works on files that lack what is not committed. `contextFor` is told which order it is for. The path given is the real one, not a link's.
- Claude Code's own way of offering skills is switched off in these calls (`--safe-mode`), so nothing is offered twice.
- The records stay: `context_versions` holds path and digest of all of them, and the kept text of a call shows whether the agent opened one.

**The risk is that an agent does not open a skill it needed.** So it is tried before it is built in: one small order whose right result depends on a rule that stands only in a skill, among four that do not matter, three times each way, on the plan's quota. **If the rule is missed once where it was not missed today's way, this item is left out of the version.** Three runs show a gross loss, not a small one; that is said here so that nobody takes them for more.

**With it, two faults of `init`:** a source that was left out is remembered and stays left out at the next `init`, shown as such, until it is added again; and the question for the numbers takes ranges (`5-9`) and `only 3 7`.

## 8. What only looked into a file was not run

**Counted** in the results of that project that were taken in: of 43 points that a program checked, 35 were settled by finding a text in a file (28), not finding one (2) or the file being there (5), and 8 by a command. All 43 stand under "Confirmed by running it".

**The change.** The four checks that only look into files (`file_exists`, `sha256`, `text_contains`, `text_absent`) go to the group of what was only read, with the words they have ("checked by the program: only that the text is in the file, not that it works"). `status` and `report` name only who checked, not a group, and stay as they are. The heading in English becomes "Only read, nothing was run", since a program does not judge; the Chinese one says that already. "Confirmed by running it" then holds commands and what the evaluator ran.

**Left as it is, and worth a design of its own:** that agreements hold so many such checks. This changes what the owner is told, not how well the work was checked.

## Sentences of the specification that would change

`docs/` is changed only with the user's agreement. By line of `docs/vigivela-implementation-spec.md` at `8597fe5`:

| Line | Change |
|---|---|
| 25, 33 | `init` asks for the main line where it is not plain; a main line and a source left out are kept; ranges |
| 39, 40 | `ready` beside the mark for orders that wait for the owner; what no longer ends a `wait` without an ID |
| 87 | Where no program is named, `submit` and `doctor` say so. "Vigivela has no channel of its own" stays |
| 99 | The text a call was sent names a skill by its path in place of its content |
| 336 | Beside the sentence on the first three requests to change the agreement: the first three questions asked during work use no attempt either |
| 237, 241 | A copy that is no longer wanted is ended; copying and bringing in take turns |
| 364 | The output of every command check is held back while any accepted check hides a path |
| 380 | A check that only looks into a file stands with what was read |

## Tests and proof

Red first for each fault. The Mac's time budget has 3.6 s left, so **no new drill file**: unit tests, and one more assertion in a drill that exists where a person would see the difference. The unit tests of the work copy call it synchronously today and change with it.

| Item | Shown by |
|---|---|
| 1 | `holdout.test.ts` (unit); the drill "a hidden check fails" gets a second check that prints the hidden file |
| 2 | `claims.test.ts`: the third question is free, the fourth is not, requests are counted apart |
| 3 | `workcopy.test.ts`: other work goes on during a copy and a comparison; a halt ends it and leaves nothing; the lock; both ways of copying. A cancel during the copy starts no agent (existing drill for stops). **By hand, not in the suite:** a whole order on the 54,000 files, with a client that asks all the while: no answer takes over 1 s |
| 4, 5, 8 | `format.test.ts`, the tests of `doctor` and of the request's text |
| 6 | The test of the questions of `init`; `init.test.ts` gets the case of the forgotten main line |
| 7 | Unit tests of the text and of the choice of sources; the trial above |
| All | A fresh verifier; then the whole suite once, on both machines; then one real order of a sample project |

## Slices

Each is committed when it is done, and each stands without the others: 1 (hidden files) · 3 (copying) · 2, 5 and 8 (counting and words) · 4 (nobody is told) · 6 (main line) · 7 (trial first, then skills and sources). Item 1 comes first because it is the only one that breaks a promise; 3 second because it has the most risk and gains from the longest use.

No migration is needed: what was left out is a field in a stored JSON set. Version 0.6.1; `PROTOCOL_VERSION` stays, and new fields are additive.

## Not in this version

- The title of a request is cut at 72 characters; the warning "more than 1 in 10" is given on two results. Both small, and neither among the eight. Proposed for the next version of this kind.
- Checks accepted while an order is under way; packages behind the lock file. Both need a decision on what should happen first.
- The first look of `vigivela wait` stays at 2 s: with item 3 nothing known is that slow.

## What is asked of the user

1. Is the design right as a whole, with the changes to the specification above?
2. Item 7 needs six small orders on the plan's quota before it is built in.
