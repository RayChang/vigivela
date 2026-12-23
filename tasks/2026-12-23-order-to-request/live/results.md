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
2. **Open: a slip in the agreed procedure leaves a good result unconfirmed.** In order 2 the evaluator had written into its own procedure that 100×1 + 200×2 + 300×3 is 1600. Both looks saw that it is 1400, both wrote that they saw no fault in the work, and both answered `cannot_judge` because the procedure said otherwise. The owner is handed a point to try that nothing is wrong with.
3. **Open: a point that the service itself knows is handed to a person.** In order 3 "Only items.js is changed" was marked as a person's, for want of the original files. The service knows which files an order changed. The owner is told to run `git status`.

Two of the four orders carried such a point. Both are honest, and both ask something of an owner who may not read code.

## Limits

- Four small orders in a project of three files, each made once: it shows that the way works, and is no rate of anything.
- The first look caught both faults, so nothing is known here of what the second look adds. That was measured apart (design of the audit, branch `docs/audit-threshold-design`): it finds part of what the first lets through.
- Codex and the model API were not tried.
- The stand-in broke off the very first start (`mktemp` behind the Mac's wall); that was a fault of the script.

## Run it again

`run.ts` with `shown/real` holding the path of the real program and `VIGIVELA_CLAUDE_LOGIN_DIR` naming the login; see its head.
