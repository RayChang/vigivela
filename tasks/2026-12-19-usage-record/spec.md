# The usage record: which model ran, how long, and how each call ended

Specification of step 1 (item A1) of `tasks/2026-12-18-mechanism-improvements/plan.md`. Branch `feature/usage-record-models`, from `develop` `d01818d`. Anchors are at that commit. No code is written before the user agrees to this specification and to the changes of the maintained specification in section 7.

## 1. Why

Vigivela keeps three numbers for each model call: tokens read, tokens written and their sum. Two needs are not met by them.

- Tokens of different models cost differently. The user set the token ceiling aside for that reason on 2026-12-19 and asked that the model of each call be kept (D6 of the plan). Which model ran is recorded nowhere: `role_calls.model` is the model asked for, and is null where the program's default is used.
- How a call went (its turns, its duration, whether it ran into a limit) is the input of the later measures B1 and B2. What is not recorded is lost: the pilot's eight calls have none of it, and never will.

The program already reports most of it. Claude Code's result carries `num_turns`, `duration_ms`, `subtype` and `modelUsage`, with one entry per model; the adapter reads `modelUsage` only for a renewal of the login (`src/executor/claude-code.ts` L352). The model API names the model in each answer.

## 2. What the plan fixed

From A1, Open item 4 and D6, and not reopened here:

- Stored beside the tokens of each call: the turns, the duration, the end kind, and a **list** of the models that ran, each with fresh input, output, cache reads and cache writes apart.
- The end kind is one of a closed list, never the program's text.
- What a program did not report is null. The model API has no turns, and fills its model.
- `role_calls.model` stays the model asked for, because the labels of who decided are built from it.
- How tokens count against an order's grant and against the ceilings does not change. No limit weighted by price. The program's cost figure is not stored. No streaming output.

## 3. What is recorded

### The entry of one call

`UsageEntry` (`src/core/contracts.ts` L1196) keeps its fields and their meaning and gains four. In the type they are required and may be null, so that every place that makes an entry says what it knows:

| Field | Holds | Null |
|---|---|---|
| `models` | A list, one item per model that ran: `model` (the name the program or the provider gives), `freshInputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, each a count or null | Nobody said which model ran. An empty list is different: the program said that none did |
| `turns` | The turns of the run, as the program reports them | Not reported; always for the model API |
| `durationMs` | The duration the program reports; for the model API, the time the request took, measured by the adapter that makes it | Not reported |
| `end` | How the call ended, one of the list below | Not known: an entry made before this change, or an executor that does not say |

`inputTokens` of the entry keeps counting every token the model read, the cache included. The list says `freshInputTokens` so that the two are not taken for each other.

### The list and the total need not add up

Claude Code's documentation says that the result's `usage` covers the main conversation only, and that `modelUsage` covers every model call the program made, its internal ones such as compacting the conversation included. The entry's total comes from `usage` today and still does, so the models of one entry can add up to more than its total. Both are kept as reported and neither is corrected from the other. Whether the total should come from `modelUsage` is Open item 1 of `todo.md`.

### How a call ended

| `end` | Claude Code: the result says, or the adapter saw | Model API: the answer says, or the adapter saw |
|---|---|---|
| `success` | `success`, and not an error | an answer that ended its turn, stopped at a stop sequence, asked for a tool, or paused |
| `max_turns` | `error_max_turns` | |
| `max_budget` | `error_max_budget_usd` | |
| `schema_retries` | `error_max_structured_output_retries` | |
| `declined` | | `refusal` |
| `max_tokens` | | `max_tokens` |
| `error` | `error_during_execution`, or a result marked as an error whose `subtype` names none of the three limits above | |
| `timed_out` | stopped by the adapter at the call's time limit | the request under way at the time limit |
| `stopped` | stopped by the service (cancelled, revoked, ended at a cap) | the request under way when the service stopped the call |
| `no_result` | the program ended without the result it was asked for | the answer could not be read |
| `cut_short` | found unfinished by a restart, recorded by the service | the same |
| `other` | a `subtype` that is missing or unknown to this version, on a result not marked as an error | a stop reason this version does not know, `model_context_window_exceeded` included |

For Claude Code the rows are read in this order: a `subtype` that names a limit or `error_during_execution`; then the mark of an error (so `success` with `is_error` is `error`); then `success`; then `other`.

`end` says how the run of the program ended. It does not say whether the service could use the answer: a run that ends well with an answer out of shape is a `success`, and its correction run has an entry of its own.

### What nobody uses it for

These are observations (principle 1 of the plan). No gate, limit or ceiling reads them, and no model is given them: not the worker, the evaluator, the arbiter or the resolver.

## 4. Calls that leave no record today

Found while reading the code for this specification, and checked with a probe. The maintained specification says: "A call for which the program reported no usage is recorded as unmeasured" and "A missing count produces a `null` total". It is not so in three cases:

1. A Claude Code run stopped at its time limit or by the service returns `usage: []` (`start()`, L582-L584).
2. A Claude Code run that ended without a result returns `usage: []` (`resultOf`, L917).
3. A request to the model API that was under way when the call ended by its time limit or by the service leaves nothing (`converse`, the first lines of the `catch`).

The probe: the existing drill "the time limit of the executor covers a role call" with the usage records printed. The order had two calls, intake and a negotiation stopped after 3 s. One record was there, intake with 3 250 tokens. A report would give 3 250 as the whole total where it should say "unknown: 1 of 2 calls unmeasured".

**Change.** Each of the three leaves one entry under the call ID the run would have had, with its end kind (`timed_out`, `stopped`, `no_result`), null counts, and null `models` and `turns`. Its `durationMs` is null for Claude Code, where only the program reports it, and the measured time for the model API. This holds for every run of the program: a work call, its correction run, a role call, and both runs of the judge. Only a run that was started leaves one: a refusal of the wall, a login that is not there or a billing stop before the start still leaves none.

These entries travel only in the usage the call returns, never by the usage callback. The service records returned usage after it has checked that it is not itself stopping (`engine.ts` L4841, L3776, and L4680 for a canary run), while a callback is recorded at once. So a call that the service's own stop ends leaves nothing, the next start records it as `cut_short`, as now, and no call is counted twice.

**What a person notices.** Reports of orders with such a call say that the total is unknown and give the known part, where they gave a sum that left the call out. Limits and ceilings use the known part and stay the same. A canary run counts such a call among its unknown ones.

**What still leaves none.** A request the provider answered with an error (`Anthropic.APIError`, `converse`) has no entry today and gets none here: the provider gave no answer and no usage. Whether one that broke off in the middle was charged is not known (Open item 4 of `todo.md`).

This goes beyond A1's words. It belongs here because the end kind of a stopped call needs an entry to stand in, and because the two sentences above can be read as asking for it already.

## 5. What is shown

`vigivela report` gains lines under `usage`, and its `--json` form one field. `vigivela status` does not change.

```
usage:          48310 tokens over 6 call(s)
  of which roles: negotiation 4100 tokens over 1 call(s)
  by model, as reported (the program's internal calls included):
    claude-opus-5-5: 5 call(s), 1200 fresh input, 40210 read from cache, 3500 written to cache, 3400 output
    claude-haiku-5-5: 2 call(s), 900 fresh input, 0 read from cache, 0 written to cache, 120 output
  1 call(s) did not report a model
```

(Numbers invented. One call can use two models, so the calls by model can add up to more than the calls of the order.)

`UsageSummary` gains `models`: `{ byModel, unnamedCalls }`, or null in a report stored before this change.

- `byModel`: per model, in the order of first use: `model`, `calls`, and the four classes added up over the order's calls. A class is null as soon as one call of that model did not report it, as a total is.
- `unnamedCalls`: the calls whose `models` is null.

Nothing is shown for a stored report without the field. The turns, durations and end kinds are stored and not shown: B1 is the item that uses them.

## 6. How it is built

- **Store.** Migration 21, additive: `ALTER TABLE usage_records ADD COLUMN` for `models TEXT` (JSON), `turns INTEGER`, `duration_ms INTEGER`, `end_kind TEXT`. Every earlier row reads null in all four. A list of end kinds in a `CHECK` would also need the table rebuilt for each later kind, as migrations 11 and 20 had to. The column for the models is JSON because one row per call and model would change the table's key.
- **No `CHECK` on any new column.** `recordUsage` drops a repeated call ID with `INSERT OR IGNORE`, and SQLite then also drops, without an error, a row that fails a `CHECK` (tried with `bun:sqlite`: no row, 0 changes). A bad value in a new column must never cost the record its tokens, so values are made good before the store.
- **At the boundary.** `parseUsageEntry` (`adapter.ts` L395) and `parseRoleUsage` (`roles.ts` L346) read the four fields through one shared function. A field that is absent or out of shape is read as null and never refuses the answer: these are observations, and one bad field once threw a whole answer away in the pilot (`tasks/2026-12-19-answer-shape-recovery/todo.md`). Token counts are checked as strictly as now.
- **Model names** come from outside. Addresses and keys in a name are masked first, as in what the service repeats of the program's output; the name must then be text of 1 to 200 characters with no control characters. A name of more than 2 000 characters is bad without being masked, because masking an unbroken text takes a time that grows with the square of its length. One bad name, or more than 20 models, makes the whole list null: a list with an item left out would read as whole. A bad count makes only that count null.
- **Claude Code.** Work, correction, role and judge runs fill the fields from the result. A renewal that reached a model does too; one that gave no result to read ends as `no_result`.
- **The judge.** Its second run returns `{ ...started.stopped, usage: [...usage] }` (`claude-code.ts` L775), which would overwrite the stopped run's entry: the entry is added to the first run's usage.
- **Model API.** One entry per request, as now. The models come from the attempts the provider lists in the usage: each attempt under the model it names. An attempt without a name (the provider names none for a compaction) is counted under the model that answered where there was no fallback; where there was one, `models` is null, not guessed. The entry's `source` keeps "(answered by …)".
- **Scripted executor.** Reads the fields from the script through the same function.
- **Service.** The two records of a call that a restart found cut short get `cut_short`.
- **Stored JSON.** Usage entries inside try-out records and login holds are read with the four fields null where they were stored without them. A try-out's own request keeps its `tokens` field and is not changed.

## 7. Changes to `docs/vigivela-implementation-spec.md`

To be agreed with the user. Additions only; no sentence is removed.

**S1.** Claude Code, the paragraph "Usage is one entry per run of the program…" (L136) gains at its end:

> That includes a run that was stopped at its time limit or by the service, and one that ended without a result. Beside the counts, an entry keeps what the program's result says of the run: the models that ran, each with its fresh input, its output and what it read from and wrote to the prompt cache; the turns; and the duration. The models are the program's own account and include its internal calls, so they can add up to more than the entry's total.

**S2.** Model API, the paragraph "Usage is one entry per request to the model…" (L206), after "is recorded as unmeasured":

> So is a request that was under way when the call was ended. An entry names the model or models that answered, with the same four counts, and how long the request took; it has no turns.

**S3.** The paragraph "Token example" (L259) gains at its end:

> Each entry also says how its call ended, as one of `success`, `max_turns`, `max_budget`, `schema_retries`, `declined`, `max_tokens`, `error`, `timed_out`, `stopped`, `no_result`, `cut_short` and `other`. The models, turns, duration and end are observations: null where nobody reported them, out of every limit and gate, and given to no model. A value among them that cannot be read is recorded as null and does not fail the call.

**S4.** The `DeliveryReport` row (L84), in the sentence that begins "`usage` counts the calls of the order by phase", gains after "`renewal` as empty":

> , one stored before the models were recorded has `models` null

and after that sentence:

> `usage.models` adds up, per model, the calls that used it and the four counts (a count is null where one of those calls did not report it), and says how many calls named no model.

`schemaVersion` stays 1: every change is a new field (design section 14, "New optional fields are additive").

**Beyond the plan's words, each to be agreed with this specification:** section 4 (the missing records, and the end kinds `timed_out`, `stopped` and `no_result` they need); the end kinds `cut_short`, `declined` and `max_tokens`; that an unreadable value is null and refuses nothing; the model API's duration measured by the adapter.

## 8. Acceptance criteria

Each is shown by a test that runs without network, key, agent or real home directory.

1. A Claude Code result with two models in `modelUsage`, `num_turns`, `duration_ms` and `subtype` gives an order whose usage record holds both models with their four counts, the turns, the duration and `success`. Drill with the stand-in.
2. The same result without `modelUsage`, `num_turns` and `duration_ms` gives null in `models`, `turns` and `durationMs`, and the tokens and end kind as with them.
3. Each `subtype` of section 3 gives its end kind, with and without the mark of an error; a missing or unknown one gives `other`, or `error` where the result is marked as one; and the program's text stands in no stored end kind.
4. A field out of shape (a negative turn count, a list that is an object, one name of 201 characters among good ones, 21 models) is null in the record, and one bad count in a model is null alone; the call's answer is used and its tokens are recorded.
5. A run stopped at its time limit, one stopped by the service and one without a result each leave one entry with null counts and its end kind, for a work call, its correction run, a role call and each run of the judge; the report's total is unknown and the known part is kept. Written first and seen red.
6. The same for a model API request under way at the time limit.
7. A start that was refused (wall, login, billing) leaves no entry. A service stopped in the middle of a call leaves one `cut_short` record after its restart, not two, on both executors. A canary run whose evaluator timed out counts one more unknown call.
8. Model API: a request answered by one model, one taken over by a fallback (both models, each with its counts) and one whose answer could not be read (`no_result`, models null). No entry has turns; each has a duration.
9. `role_calls.model`, the labels of who decided, the known tokens used by limits and ceilings, and the requests given to every role are the same before and after. A test compares a role request's keys.
10. A version 20 database with usage records is upgraded in place: every row is kept with its values and reads null in the four fields. A report stored before shows no model lines and reads `models` null. A try-out and a login hold stored before read their entries with nulls.
11. `vigivela report` and its `--json` form show section 5, covered by a contract test of the summary's keys. `status` is unchanged.
12. `bun run build`, `bun run typecheck` and `bun run test` pass. Every existing expectation that changes is listed in `todo.md` with the sentence of the specification it now follows.

Not shown here: what the real program writes into these fields. That is E5, the one live check, on the user's word.

## 9. Not in this step

A limit by price or by model; the models of an executor's choice per role; cost; showing turns and durations (B1); streaming (E3); the usage of a try-out's own request; changing what the total counts (Open item 1).
