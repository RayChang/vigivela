# The check of the design by a fresh agent, 2026-12-28

The user asked for a check with `/cove` by an agent that knew nothing of the conversation. **`/cove` was not run:** the skill carries `disable-model-invocation: true`, so only a person can start it, and it refused the agent. The agent checked the design against the code by itself, measured item 3 once more, and made two searches on the web. What `/cove` would add, claims about the outside world looked up by separate verifiers, is therefore missing.

Its verdict: fit to be put to the owner after corrections, not as written. Each finding was looked up in the code again before anything was changed.

## Taken

| Item | Finding | What the design says now |
|---|---|---|
| 1 | The arbiter is told from the raw review whether a path is named in an output, of the hiding check too | It gets the held-back copy |
| 1 | Without `run_check` the worker can be left with no reason; pass or fail tells something by itself | Both are said |
| 3 | The table named one meeting of two orders and not the others | Canary and evaluator copies take the lock; why a single write and `take` need none |
| 3 | The background removal must keep the second try, tell of a failure, and stay in the place that is swept | Said |
| 3 | How a cancelled order stops the copy | The signal is registered before the copy; found while checking: today it is registered only after it |
| 4 | A desktop notice needs the owner's desktop session | Tried from a service started the usual way before it is printed |
| 5 | The rule for `wait` did not say what ends it when a ready result comes to need its owner, or when nothing else is left | Said; also the help text and the skill |
| 6 | What if the main line chosen earlier is gone | Nothing is saved, and the flag is named |
| 7 | No description is read today, `contextFor` knows no order, and the reader takes 256 KB at most | The three cases for the whole text |
| 7 | "More often" was not defined, and three runs show little | Defined, and said |
| 8 | Whether `status` and `report` change | They do not |

## Not taken

| Finding | Why |
|---|---|
| The pauses were not measured on the way Codex's copy is made | Measured now: they do there what they do in the plain way (30 ms at most) |
| Line 336 of the specification holds no sentence on the first three requests | It does: "uses none of the order's attempts, whether the request was granted or not, for the first three of an order" |
| Line 380 does not say where a point stands | It does: "what was judged by reading only, and what was confirmed by running it and by what. A point stands in one of these groups" |
| Every write into a project's directory should wait for the lock | A single write and git's own merge could fall into a copy before as well |

## Not checked by it

The counts from the owner's database, `doctor` on the owner's machines, anything on the Mac, the trials of items 1 and 6 (read in the code only), how a plan counts text read from the cache, and whether a test takes a `doctor` finding of "attention" for an error. (That "attention" leaves "Ready" as it is was seen in the output of `doctor` on both machines.)
