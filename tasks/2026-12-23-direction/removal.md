# What can go once a result is taken in through a request

Asked for by the user on 2026-12-23 ("先列出可以拿掉的舊機制"). **A list to decide on; nothing is removed yet.** Sizes were counted at `497c75f`..`a4b5db5` (no code changed between them): the functions of `src/engine/engine.ts` named after the mechanism plus its own files, and the test files named after it. Shared code is not counted, so they are lower bounds for the work and rough for the gain. All of `src/` is 38,581 lines, all of `test/` 51,901.

**Not agreed.** On 2026-12-23 the user agreed to four simplifications of the new design only (one report, no retiring of lessons, no conflicts put right by themselves, no ten versions laid out). **Nothing on this list is removed**, and the bound on the files of an order stays as it is, until the design of 0.3.0 shows for each what it stands in the way of and the user says yes to it.

**Corrected the same day by the user:** the first form of this list let the canaries and the audit go because "the owner takes in every result". The owner cannot judge a result, said so before, and only presses merge, perhaps after a look at the running page. **The merge is no evidence of quality, and nothing may rest on it.** The judging has to be done by agents before the request exists.

## Goes

| Mechanism | What it was for | Why it is not needed | Source | Tests |
|---|---|---|---|---|
| The audit by a person (`vigivela audits`, `done`) | The owner looks at a share of the orders | The owner cannot judge them. A second look by a stronger model takes its place, before the request; the arithmetic of the share (`src/engine/audit.ts`) is kept for it | part of 106 | part of 495 |
| `shadow` mode and a dial for each of the six gates | A person decides while the system is compared with them | One behaviour: it goes by itself, and the fixed exceptions reach the owner | part of 1,133 (policy and gates) | part of 2,668 |
| Holdout checks (`hidden`) | Checks the worker may not see | Off unless an owner writes one by hand, and the first version serves owners who do not read code. Used in no real order found | 187 | 2,069 |
| The bubblewrap wall as a second engine (`VIGIVELA_WALL=bwrap`) | The first wall, kept as a choice | It gives no network, so no coding agent can start behind it. `src/engine/wall.ts` also holds what the default wall uses, which stays | about 150 of 604 | part of 1,087 |
| Impact study | A figure followed after closure | No real executor fills it: `toProposal` in `src/executor/brief.ts` only carries on what the order has, which starts as null | small | 1 drill |

## Is replaced by git

| Mechanism | By what | Source | Tests |
|---|---|---|---|
| Copying the project, comparing it, writing file by file into the project, keeping each file as it was (`workcopy.ts`, `before.ts`, the import and publish functions) | A worktree, a commit, a diff. The service makes the commit; the agent does not reach `.git`, whose history and hooks lie outside its bounds | 951 | 864 |
| `vigivela approve` before the start | The form of the order | | |
| Accepting the checks and the policy by digest, each by its own command | One confirmation at `init` | | |

## The user decides

**The list of files an order may touch.** Today a change outside it is thrown away, and a wider list goes through rules and the arbiter (562 lines, 1,434 of tests). It guarded the project directory. In a worktree nothing reaches the project before it was accepted and merged. Recommended: keep the hard bound for what is protected (the checks, `.vigivela`, secrets, what the order says to avoid), let the agent change what else the work needs, have the second look read each change outside the expected files, and name them in the report. The arbiter then has no work and goes. It touches decision 16, where "a change outside the bounds is not taken" was the example given to the user for a rule that may not give way.

## Stays

**The canaries**, now for both evaluators, since agents alone stand between a fault and the project. A new project has no case of its own, so cases ship with Vigivela and are run without the owner. The default wall; the journal and the records; recovery after a stop; waiting out a used-up limit; the notices; the baseline; the evaluator's review of the draft (it asks whether each "done looks like" can be checked) and its judgment; the resolver, which answers in the owner's place and is what "nobody is needed" rests on, so it goes from `shadow` to acting; the model API and the client for OpenAI's API (the user's word).

## How

- With 0.3.0 and not before: until the request exists, the old guards are what there is.
- One mechanism a commit, its tests with it. A test of something that stays is moved, not dropped.
- Old tables stay in the database and are no longer read, so that an upgrade loses no record.
- What is removed can be found again in the history at tag `v0.2.2`.
