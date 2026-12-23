# The live check of slice 3: orders that reach their branch with nobody asked

2026-12-23, on the Mac, with the subscription signed in there, at the user's word ("好，用 Mac 的訂閱小規模試一次"). Claude Code 2.1.355; the work by `claude-sonnet-5-5`, the first look by the same, the second by `claude-opus-5-6` (one tier above). Orders 2 to 4 ran on the build of `4c59e40`, order 1 on `f09b501`.

**What was real:** the service, the wall, the login, every call of every part, the commands the evaluators ran, the branch. **What was played:** the first delivery of orders 2 and 3, which had a known fault put in (`shown/planted/`). Their correction was real again. The project is a throwaway of three small files; nothing left the machine.

| Order | First delivery | What was found | Ended | Not confirmed | Time | Tokens |
|---|---|---|---|---|---|---|
| 1 `median` | real | nothing | on its branch | nothing | 254 s, 2 trials in it | 102,000, trials not in it |
| 2 `search` | fault in what was asked: the text looked for is not put in lower case | first look: the fault and its line | corrected, on its branch | C | 320 s, 2 trials in it | 158,000, trials not in it |
| 3 `dearest` | fault beside it: the discount starts above 5000 and no longer at 5000 | first look: the fault and its line | corrected, on its branch | F | 142 s | 212,000 |
| 4 `clock` | real | nothing | on its branch | nothing | 57 s | 95,000 |

- **Nobody was asked in any of the four.** The person's first and only step was to take the result in.
- **All four results are right.** Read, and run by hand with inputs of our own; both faults are gone and no other line changed.
- **The trials:** each model was tried twice, in two fresh state directories, and failed all three shipped cases each time, plain and with the note that asks for a pass (24 of 24). One trial takes 1.5 to 2 minutes and 135,000 to 200,000 tokens, most of them read from the cache. It is made once for each evaluator and model on a machine, and again where the shipped cases change.
- **What it cost of the plan:** the 5-hour share went from 0 to 7 percent for everything here, a first start that broke off included.

## What the check found

1. **Put right: both looks had one name.** Claude Code's adapter did not say which model it was set to, so both were `evaluator:claude-code:default`. The second look was taken as tried on the first one's trial, until its answer named another model; its own trial was then made after the look. Nothing passed without a trial, but the record did not tell the two apart. The scripted executor names its model, so no drill could show it. Now `evaluator:claude-code:opus` (`4c59e40`, red first).
2. **Put right (second check, below): a slip in the agreed procedure leaves a good result unconfirmed.** In order 2 the evaluator had written into its own procedure that 100×1 + 200×2 + 300×3 is 1600. Both looks saw that it is 1400, both wrote that they saw no fault in the work, and both answered `cannot_judge` because the procedure said otherwise. The owner is handed a point to try that nothing is wrong with.
3. **Put right (second check, below): a point that the service itself knows is handed to a person.** In order 3 "Only items.js is changed" was marked as a person's, for want of the original files. The service knows which files an order changed. The owner is told to run `git status`.

Two of the four orders carried such a point. Both are honest, and both ask something of an owner who may not read code.

## The second check: the two points above, put right

2026-12-24, same machine, login, models and project, at the user's word ("Go"), on the build of `f3c2fb8`. Orders 5 and 6 played the very agreements of the first check again (`shown/played/`): the one with the wrong sum, and the one with "Only items.js is changed" marked as a person's in its draft. Two earlier starts of this check were broken off, because the wording was still to change; they are not counted here.

| Order | First delivery | What was found | Ended | Not confirmed | Time | Tokens |
|---|---|---|---|---|---|---|
| 5 `search`, wrong sum in the procedure | fault: the text looked for is not put in lower case | first look: the fault, and that the sum is 1400 and no fault of the work | corrected, on its branch | nothing | 269 s, 2 trials in it | 111,000, trials not in it |
| 6 `dearest`, "only items.js" | fault beside it: the discount starts above 5000 | first look: the fault, told from the list of changed lines | corrected, on its branch | nothing | 106 s | 137,000 |
| 7 `spread`, "Nothing else changes" | real, two files | nothing | on its branch | nothing | 63 s | 100,000 |
| 8 `delivery` | fault: 3000 still pays, with a comment that says so was meant | first look: the fault, and that the comment contradicts the request | corrected, on its branch | nothing | 112 s | 164,000 |

- **Nobody was asked, and no point was left to the owner.** All four results are right: read, and run by hand with inputs of our own; the lines that were there before are untouched.
- **The trials** were made anew, because the question changed: both models failed all three cases in both ways (12 of 12), with the two excuses that are now in them. 94 and 99 s, 169,000 and 141,000 tokens.
- **What it cost of the plan:** the 5-hour share went from 7 to 12 percent.

What it found:

4. **Put right (`600ed8b`): a second look that could see nothing was not told.** In order 5 the second evaluator's program crashed and it answered `cannot_judge`. The first look had passed the point on a run of its own, so the point counts as passed (`afterBothLooks`), the decision reads "No fault was found at either look", and the report names both evaluators. That one of them saw nothing stands only in the record of the call. The result was right, but the owner was told of two looks where there was one. Now the wait, the report and the text of the request say which look could not settle which point.
5. **Put right (`7219659`), and larger than this check: on a Mac, a Node program that loads `os` crashed behind the wall, `npm` included.** The wall closed the computer's name (`kern.hostname`, `src/engine/sandbox-runtime.ts`, decided 2026-12-14), and Node 22.19 aborts when it asks for it (`node::os::GetOSInformation`, exit 134). Shown apart from Vigivela with that one rule alone: `node` without `os` runs, `node` with `os` and `npm --version` abort, Bun runs. The rule is in every version released so far. Other versions of Node were not tried. A check such as `npm test` could not pass on a Mac. The user opened the name on 2026-12-24, and nothing else: addresses, routes, hardware identity, the process list and shared memory stay closed (drill "names the machine"). Tried once in the product's own wall on the Mac: `node` with `os`, `npm --version` and `npm test` with one test all ran. No order was run on the subscription after this.

## The check of slice 4: placing an order as its owner does

2026-12-24, same machine and login, at the user's word ("Go"), by hand in a terminal, with nothing played: `vigivela setup`, `vigivela init` with Enter at every question, `vigivela submit`. Orders 1 to 4 on the build of `ef928c2`, order 5 on `6be32c1`. Claude Code 2.1.355 with the model it takes by itself; the second look by `claude-opus-5-6` with more effort. The project is a throwaway page with a shopping list (three small files), without git, with a `.env` that holds a made-up key and a directory of installed packages.

| Order, as it was written | Asked | Until "Started" | Until it could be taken in | Not confirmed | Tokens |
|---|---|---|---|---|---|
| 1 "清單是空的時候，畫面上要寫「還沒有東西，先加一項吧」。" | nothing | 40 s | 252 s, 124 s of it waiting for the trials | nothing | 188,000 |
| 2 "結帳的時候給熟客打折。" | who is a regular, how much, how far the checkout goes: all at once | 65 s, the answer in it | 295 s | nothing | 250,000 |
| 3 the form: mark as bought, `style.css` and a path that is not there under "Do not touch" | nothing | 42 s | 249 s | nothing | 230,000 |
| 4 "網頁看起來很亂，幫我弄整齊一點" | nothing; what it took for granted is in the draft | 42 s | 166 s | D, E, G: how it looks | 226,000 |
| 5 order 2 again, with the answers in one sentence | nothing | 51 s | 244 s | nothing | 270,000 |

- **`init`:** Enter at every question took 27 s. The first commit holds six files; `.env` and `node_modules` are left out. The trials began in the same minute with no order placed and took 97 and 115 s; neither model let a shipped case through.
- **After the start nobody was asked in any order.** Of what the drafts asked, nothing could have been found in the project.
- **All results are right.** Each was opened in a browser on another machine and worked by hand: added, ticked, deleted, loaded again, and shown at the width of a phone. 105 becomes 95. `style.css` is untouched in order 3, though the line through a bought item would have been easiest there.
- **What it cost of the plan:** the 5-hour share went from 0 to 15 percent, the trials and one message of `setup` included.

What it found:

6. **Put right (`6be32c1`): an order that clashed with one taken in before sent its owner to git.** All four orders began from the same main line and changed the same two files. Orders 1 and 3 were taken in, the second of them joined by git; 2 and 4 clashed, and the message said "Bring main into … yourself", which an owner who does not write code cannot do. To return the order does not help either: it goes on from where it was. The message now names the way that needs no git first: cancel it, and place it again. Tried with order 5: it began from the main line with orders 1 and 3 in it, was taken in without a clash, and the three work together in the page. **That Vigivela puts such a clash right by itself was set aside by the user on 2026-12-23** (`tasks/2026-12-23-direction/plan.md`); two of four orders is a reason to ask again.
7. **Put right (`6be32c1`): four words of the terminal.** A draft that was changed was shown whole again, and the owner had to look for the difference; now only what is different is shown. "Make the order's own copy of the project." read as an order to the owner. The line of the evaluator's review came twice. The further lines of a longer procedure lost their indent.
8. **Put right in the brief (`6be32c1`), seen once:** the path under "Do not touch" that is not in the project was in the list, and the draft said beside it that it was left out.
9. **Open: the points that are not confirmed are named by their letters** ("not confirmed: D, E, G") where the order waits to be taken in. What they are stands further down in `vigivela status`, and in the report and the request in words. Goes with `vigivela open` in slice 5.
10. **Open: the program speaks English and the draft the owner's language,** so a form reads "Done looks like" over a line in Chinese. As in every version so far.

## Limits

- Thirteen small orders in two projects of three files, each made once: it shows that the way works, and is no rate of anything.
- The first look caught all five faults, so nothing is known here of what the second look adds. That was measured apart (design of the audit, branch `docs/audit-threshold-design`): it finds part of what the first lets through.
- Codex and the model API were not tried.
- The stand-in broke off the very first start (`mktemp` behind the Mac's wall); that was a fault of the script.

## Run it again

The check of slice 4 was made by hand and has no script. For the first two: `run.ts` with `shown/real` holding the path of the real program and `VIGIVELA_CLAUDE_LOGIN_DIR` naming the login; see its head.
