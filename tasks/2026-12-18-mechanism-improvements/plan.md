# Improving Vigivela's existing mechanisms: what it records, and what its owner sees

Vigivela can carry an order to a delivered result, but the way there is dark on both sides. Inside, the service does not keep what it would need to say how well the work went: which model ran, how many turns it took, why an order closed as it did. Outside, its owner is not told when an order waits for them, cannot see whether a long call is getting anywhere, and reads a status written in internal words. This plan treats both as one piece of work: first record what cannot be recovered later, then show the owner what is already known, then measure.

It was written on 2026-12-18 from two studies, and on 2026-12-19 took in the six follow-ups of the Acme pilot, at the user's word:

- [vigilo note](../2026-12-18-vigilo-comparison/research.md): CERT-EU's vigilo, an agent-based security assessment tool ("vigilo §n" below).
- [factory note](../2026-12-18-software-factory-sources/research.md): Ben Holmes's articles on self-improving software factories, Warp's two scorers, a cost-outlier post and the DORA guide ("factory §n" below).
- [pilot note](../2026-12-19-pilot-followups/research.md): the six follow-ups checked in the code, in vigilo's source and in Claude Code's documentation ("pilot item n" below). The pilot itself is recorded in [its task file](../2026-12-19-acme-pilot/todo.md) ("finding n" below).

The user's choices that shape it are in [todo.md](todo.md), Decisions D1 to D7. In short: this is a plan only. The first version is merged, so code changes may start, each item on the user's word; the items that would change a recorded decision or go beyond the design (D1 to D3) are listed and left to the user.

Code anchors are as of `develop` at `61c89a6`; the code there is unchanged since `e238081`.

## Principles

Every item keeps these, with the one exception principle 3 names. Principle 4 restates a recorded rule. Principles 1 to 3 are this plan's own, drawn from the nearest recorded ones; the user accepted them on 2026-12-19 (D7).

1. **A new score or flag is an observation, never a gate.** It does not move an order, a gate or the dial; once C5 is adopted, a flag can at most become an improvement candidate that the owner reviews. No role request carries it: the arbiter reads facts the service recorded, so a contract test keeps the output of B1 and B2, and the notice and progress of layer E, out of every role request. Nearest recorded rule: block records, the brief and the report's autonomy part are written for every order "because they observe and decide nothing" (`kb/wiki/decisions/autonomous-delivery.md`, "Records always, caps only with rules"). The gates, the ladder and the floor stay as `design.md` sections 8 and 12 set them.
2. **Counted facts, no new model call.** Where a measure can be computed from records the service already keeps, it is, and layers A to C and E add no new kind of model call. Nearest recorded rules: a gate decision goes to the policy's rules in code before any model, and the arbiter gets only what is still undecided (`design.md` section 6, order of evaluation); and a judge's `pass` counts only with a run the service recorded, "anything less is stored as pending" (`kb/wiki/decisions/judging-roles.md`, J9).
3. **Nothing new spends the plan's allowance.** On a subscription a role call uses the plan's allowance and is "bounded by the ceilings it had" (`kb/wiki/decisions/judging-roles.md`). The roles stayed out of the basic policy until the user chose to spend on them (J16 there). A new model call is therefore beyond this plan's layers A to C and E; the one proposed is D3, left to the user. The exception is E5, a single live check of calls the product already makes, run only on the user's word.
4. **The system never changes its own rules.** "The system never changes its own rules" (`design.md` section 11.2); PRD R10's authorization rule stands as written. Improvement output is a proposal the owner accepts by digest.

## Order of work

| Step | Items | Why here | Size | Needs the user's decision |
|---|---|---|---|---|
| 1 | A1 the usage record, with the model of each call | What is not recorded is lost: the pilot's eight calls have no model, no turns and no cache split, and never will | Small to medium | The spec's field lists, cache reads apart (Open items 4, 10) |
| 2 | E2 status in plain words | What the owner met first in the pilot, and the cheapest to mend | Small | No: wording only |
| 3 | E1 telling the owner an order waits for them | The same; the pilot waited for a person about 30 times as long as it worked | Small, then small to medium | A command and a setting (Open item 13) |
| 4 | E5 one live check | Needs A1 to be readable; settles what E3 and the schema `pattern` rest on | Small | A live run on the subscription (Open item 16) |
| 5 | A2 what a check does not show, A3 closure reason code | Depend on nothing; after what the owner feels | Small to medium each | The spec's field lists (Open items 6, 10) |
| 6 | E3 progress while Claude Code works | Changes how the program is called, so it waits for E5's answer | Medium | The spec's text on the call's output (Open item 14) |
| 7 | E4 archive a project | Stands alone, and nothing waits for it | Small to medium | A command and what archiving does (Open item 15) |
| 8 | B1 process score, B2 cost baseline, B3 spread across rounds | Measure what steps 1 and 5 record | Medium; small; small | The definition of "kind of order" (Open item 3) |
| 9 | C1 to C5 | Inputs to stage 6, when it is designed | With stage 6 | Yes: written into `design.md` section 11.2 (Open item 5) |
| Open | D1 order deadline, D2 second look at an evaluator `fail`, D3 a model-written reason | Change recorded decisions or go beyond the design | | Yes (Open items 1, 2 and 11) |

Dependencies: E5 and B1 use A1. E3 uses A1, E2's line and E5's answer. B1 also uses A3, and later E3's tool-call counts. B2 uses A1 and the kind of order. C1 to C5 use B1 and B2. D1 adds a time ending that A3's codes must name. D3 would use B1. Several steps change `src/core/contracts.ts`, the migrations and `src/cli/format.ts`, so they are built one after another.

## A. Small changes that leave every recorded decision as it is

These are about what the service records. The three items add fields to contracts the implementation spec lists field by field (`docs/vigivela-implementation-spec.md`, the contracts table: the `DeliveryReport` row, and the `WorkOrder` row for the checks a criterion carries). New optional fields are additive (`design.md` section 14), but the spec's lists are maintained documents that change only with the user's agreement (`design.md` section 14.1; U6). Each item's specification names the rows it adds to.

### A1. Keep the model, turns, duration and end kind of each call

- **Why.** Two needs meet in one record. A measure of how a run went needs more than tokens: Claude Code's final result already carries `num_turns`, `duration_ms`, `total_cost_usd` and a `subtype` that names an `error_max_turns` or `error_max_budget_usd` end (factory §5.1). And tokens alone can no longer be compared, because tokens of different models cost differently: that is why the user set the token ceiling aside on 2026-12-19 and asked that the model of each call be kept (pilot item 4, finding 8).
- **Today.** The executor asks for one final JSON result with session saving off (`src/executor/claude-code.ts` L544-L547); `counts()` (L858-L866) reads tokens only, and adds cache reads and cache writes to the input count; `UsageEntry` has `inputTokens`, `outputTokens`, `totalTokens` (`src/core/contracts.ts` L1196-L1203); `summarizeUsage` sums one order (`src/engine/usage.ts` L23). `usage_records` has no model column (`src/store/migrations.ts` L826-L838). `role_calls.model` holds the model asked for, not the one that ran, and is null when the program's default is used (`src/engine/engine.ts` L3745). The result's `modelUsage` already names each model with its token classes, and the adapter reads it only for a login renewal (`modelUsageOf`, L352).
- **Change.** Store beside the tokens of each call: `turns`, `durationMs`, the end kind, and a list of the models that ran, each with fresh input, output, cache reads and cache writes apart. One call can use several models, so it is a list and not one name. The end kind is mapped to a closed list (for example `success`, `max_turns`, `max_budget`, `schema_retries`, `error`, `other`), never stored as the program's text. What a program did not report is null; the model API route has no turns, but knows its model and fills it. `role_calls.model` stays the model asked for: the labels that name who decided (`evaluator:claude-code:<model or default>`, `roleActor` in `src/executor/roles.ts` L72) are built from it and stand in stored reviews and decisions, so the model that ran goes into the usage record only.
- **Cache reads.** Kept apart, and no longer optional (Open item 4): they are priced apart from fresh input, so a limit weighted by price cannot be worked out later without them.
- **Not.** No change to how tokens count against the order's grant or the ceilings, and no price-weighted limit; that is designed with per-role models, if the user brings it back. The program's own cost figure is an estimate it computes itself and is not stored as a fact; on a subscription an order's cost is recorded as unknown when it cannot be determined (PRD section 6). Streaming output is E3's subject.
- **Size.** Small to medium: the adapter, one additive migration, the usage type, the report's usage lines.
- **Shown by.** A dry drill with the stand-in Claude Code whose result carries the fields, with two models in one call: the order's usage records hold them; a result without them stores nulls. The real program's field names are read in E5.

### A2. Say what a check does not show

- **Why.** Vigilo makes every proof state its limits (vigilo §4.1). A report that says a criterion passed reads as more than the check proves: a command that runs unit tests only says nothing about the screen. The pilot showed the other half: criteria proved by `text_contains` read as `pass` though they show only that a word is present (finding 4), and the first delivery passed every tool check and failed on the phone (finding 5).
- **Today.** The report already has "a line on how each criterion was verified (tool, command, evaluator, person, none)" (`design.md` section 11.1), built as `AutonomyReport.verification` (`src/core/contracts.ts` L1077). A registered check has `expected` but no field for its limits (`RegisteredCheck`, L264-L275; `CommandCheck`, L234-L258). A tool check (`file_exists`, `sha256`, `text_contains`, `text_absent`, L214-L217) has nobody to write its limits: intake drafts it.
- **Change, for the owner's checks.** An optional `doesNotCover` text on a registered check, written by the owner in `.vigivela/checks.json`, copied into the criterion's `CommandCheck` with the rest of the definition, and shown beside that criterion's verification line in the report.
- **Change, for tool checks.** One fixed sentence per kind of tool check, written in the service (for `text_contains`: shows that the text is in the file, not that the file behaves as asked), shown beside the criterion's result in `vigivela status` and in the report. Nobody has to write it, it changes no verdict, and it says nothing about a hidden check. It is added to the readable output only (`src/cli/format.ts`) and is not stored: the `--json` forms, which print the records, stay as they are, so no contract changes for it.
- **Recorded rules it stays inside.** The owner registers checks and accepts them by digest (`kb/wiki/decisions/command-checks.md`, D3 and D4); changing the text changes the checks file and so its digest, which floor item 1 already sends to a person (`design.md` section 12). An executor's proposal still has no field for it.
- **Hidden checks.** The text of a `hidden` check is kept from every model, as its files are (`design.md` section 10.3; `kb/wiki/decisions/judging-roles.md`, J26): the worker still receives only the check's name and what passing shows, and the evaluator does not see where the check is blind. So for a hidden check the text is not copied into the criterion's `CommandCheck`, which is part of the work order the worker and the evaluator read; the report takes it from the accepted checks. The A2 specification settles the mechanism and covers it with a test.
- **Drafts.** A draft can be approved only when each command criterion "equals the accepted check in every part the draft shows" (`kb/wiki/decisions/command-checks.md`); where the draft shows the new text, it is one of those parts.
- **To settle in the spec.** Whether a checks file accepted before the field existed keeps its digest (Open item 6), and whether the report's schema version changes for an optional field (`SCHEMA_VERSION` is 1, `src/core/contracts.ts` L5; rules in `kb/wiki/contracts/order-and-report.md`).
- **Size.** Small to medium: contracts, `src/engine/registered.ts`, the report and `src/cli/format.ts`, a contract test.

### A3. A closure reason code computed in one place

- **Why.** Vigilo's five run outcomes come from one pure function that the stop decision and the report both read, added after a run was closed "completed" with an API untested (vigilo §4.2). Vigivela's report has an outcome and free text.
- **Today.** `ClosureOutcome` is `succeeded | failed | cancelled` (L1268) and `DeliveryReport.reason` is a string (L1270-L1296). Every closure goes through `closeOrder` (`src/engine/report.ts` L243), whose input carries a free-text `kind` (L229-L238). The service closes an order by itself in one place only, when all criteria pass (`src/engine/engine.ts` L3009-L3019, kind `accepted`); a person closes it in the other three (`src/service/decisions.ts` L252 `approval`, L342 `cancelled`, L363 `failed`). Blocks have a closed list of kinds (`BLOCK_KINDS`, `src/core/contracts.ts` L418-L439).
- **Change.** Keep the three outcomes. Add a reason code computed by one pure function from what `closeOrder` already has: who closed it (the service's acceptance, or a person's approval, cancellation or failure) and the kind of the block open at that moment, if any (`limits`, `rounds`, `no_progress`, `unavailable`, `stop_condition` and the rest of `BLOCK_KINDS`). The report carries the code beside the reason text. Metrics then group closures without reading prose.
- **Not.** No new outcome, no change to who may close an order, no change to the blocks themselves. The code says how an order closed, not what it went through: the pilot's order, approved by a person after a return and a retry, reads as a person's approval, and its history is B1's.
- **Size.** Small to medium: one function, `closeOrder`, the report type, a migration, tests over the four closure paths.

## B. Measurement, as observations

### B1. A process score of each closed order

- **Why.** Acceptance grades the deliverable; nothing grades how the work went. Warp's Efficiency scorer names the waste to look for: rework a local check would have caught, cycles between stages, repeated reading, flailing, and "the cost to the human" (factory §2.2, §5.1). The PRD already asks to compare "how often someone had to correct the executor and how often work had to be redone" (PRD section 10, "Execution and adjustment accuracy").
- **Today.** The inputs exist: interventions by kind and actor, timing with retries, blocks with kind and the highest rung, what import left out or refused, attempts, review rounds and usage by phase (`AutonomyReport` L1059; `src/engine/report.ts` `interventionsFrom`, `timingFrom`, `autonomyFrom`). Time spent waiting for a person is measured already (`Timing.humanWaitMs`, L1264). Turns per call come with A1.
- **Change.** At closure, compute a counted process record: attempts, review rounds, returns by a person, writes left out or refused, blocks by kind and highest rung, retries, correction runs and the answers they replaced (E5), time waiting for a person, turns and tokens by phase, and a small set of levels (for example direct, minor waste, repeated waste, waste dominated) set by counted thresholds. A level "not enough evidence" applies when the inputs are missing (for example an order closed before work began, or the pilot's second attempt, whose usage was lost); it counts as neither good nor poor in every aggregate (factory §5.3).
- **Kept from every role.** A contract test shows that no role request (evaluator, arbiter, resolver) carries the record (principle 1).
- **Not.** No model call of any kind: no LLM scorer on every order, no test-quality judge (factory §6), and no model-written reason, which is D3.
- **Open.** Whether the record lives in the report or in its own table (Open item 7).
- **Size.** Medium.

### B2. A cost baseline per kind of order, with outliers flagged

- **Why.** Sathvik's post fits cost per worker type and flags runs far above it as likely harness or infrastructure faults; it needs no model call (factory §2.3, §5.2). The PRD names "unusual costs" as an input to improvement (R10) and asks that unknown totals be counted so "missing data cannot appear as savings" (PRD section 10).
- **Today.** Tokens are kept per call and phase in `usage_records` and summed per order; there is no aggregate across orders, and no built definition of a kind of order, although the PRD says to "use the order's scope, inputs, and agreed criteria to identify other orders of similar kind and difficulty" and the design asks for metrics "per project and per kind of order" (`design.md` section 11.1).
- **Change.** Per project and kind, once a minimum number of comparable orders exists, flag an order whose tokens per phase lie above a high percentile of its kind. The baseline is computed from orders closed before a set date, recorded with its window and a digest, and applied to later orders; it is never recomputed over the orders it judges (PRD R10, "Fix the evaluation set and baseline in advance"). Use a percentile, not three standard deviations: Warp's fit rests on more than 4,000 runs, and one owner's orders are few. Orders with unknown totals are left out and counted. An order is compared only with orders of the same models, since tokens of different models are not one unit (A1); one whose models are unknown is counted as unknown.
- **Open.** The definition of a kind (Open item 3). The pilot shows that it must hold the project: intake alone on Acme used 175 541 tokens, where a whole order on a small project used about 70 000, so a kind without the project would flag every Acme order. Cache reads are shown apart (A1), since cached instructions may dominate a Claude Code run's count.
- **Size.** Small once a kind exists.

### B3. The spread across rounds of a live drill

- **Why.** Vigilo never reports one run as a rate (vigilo §4.4). Step 5 had the steering canary (a negative control) and round 3's five orders of one scenario on each machine, and their spread was worked out by hand: 59k to 82k tokens an order on Linux, 62k to 75k on the Mac (`tasks/2026-12-17-live-subscription-runs/todo.md`).
- **Change.** The record of `scripts/live-roles.ts` gains a summary across rounds of one scenario: outcomes, tokens, turns (with A1), review rounds.
- **Size.** Small; a script and its dry test. Step 5 has ended, so nothing holds it back.

## C. Inputs to the stage 6 design

Stage 6 of the implementation plan builds "Improvement candidates, replay, `improve`, dial proposals, metrics" (`docs/vigivela-implementation-plan.md`, autonomous delivery stages). `design.md` section 11.2 says: "Each time a person is reached, the service records an improvement candidate: the gate, the block, the person's decision." These items add to that section; they would be written into it only on the user's word (Open item 5).

- **C1. A minimum count before a proposal.** `vigivela improve` proposes a rule only when enough similar candidates exist, so that one case does not set a rule. The threshold sits in the policy; its value is set from pilot data. Warp's own numbers disagree (10 in the article, 3 in the course's configuration; factory §3), so none is copied.
- **C2. "Not enough evidence" stays out of every count.** A process record at that level (B1) is neither a success nor a failure for a proposal's replay or for any metric.
- **C3. Rank proposals by recurring cost.** Waste per order times the number of orders of that kind in a period, so that a small waste on every order outranks a large one seen once (factory §5.4).
- **C4. A proposal names a fixable cause.** Its text says the stage, a rough count and a cause from a closed list, which reuses A3's codes and the block kinds.
- **C5. More sources of candidates.** Besides "each time a person is reached", a flagged process record (B1) and a cost outlier (B2) become candidates. This is what PRD R10 already lists: "returned work, repeated retries, unusual costs, or gaps in outcomes".

C5 widens section 11.2, where a candidate arises "each time a person is reached"; it is listed here for that reason. PRD R10 also says "Fix the evaluation set and baseline in advance": B2's baseline is already frozen in that way, and the same frozen baseline is the one a candidate cites.

None of these widens what the system may do alone: a proposal is still accepted by the owner by digest, and its replay over past escalations is unchanged.

## D. Changes to recorded decisions, or beyond the design (the user's call)

### D1. A deadline on an order that ends in a partial report

- **Source.** Vigilo's headless mode stops in time to report what it has as `partial` (vigilo §4.5).
- **What it would change.** The work order's `Budget` holds `maxTokens` and `maxAttempts` only (`src/core/contracts.ts` L318-L321); time limits exist per call, per command run and per check. A `deadline` with a stop margin would let the service stop the worker, import what the rules allow, and close with the unmet criteria listed, or block with kind `limits`, which is a change to the work order format (`docs/vigivela-implementation-spec.md`) and to the ladder. It also changes recorded rules beyond the format: today the service closes an order by itself only on acceptance (`src/engine/engine.ts` L3009-L3019), so a closure at a deadline changes who may close one; block kind `limits` means "The attempts or tokens of the agreement are used up" (`src/core/contracts.ts` L431-L432; `design.md` section 8.3, "Attempts or tokens exhausted"), so a time limit widens it; and a partial result may need a fourth outcome beside the three.
- **What the live runs showed.** The reason given first was that a subscription's window can stop work by time rather than tokens, and that round 3 would show how. It did not: ten orders over a day on two machines all succeeded, and the record names no plan limit. The pilot adds a warning: of its time, 569 s was work and 4 h 43 min waiting for a person, so a deadline on the clock would have ended a good order while it waited for its owner.
- **Recommendation.** Not now (changed on 2026-12-19 from "yes, after the first version"). Revisit when an order first meets a limit of the plan or runs away in time; a deadline would then count working time only, never time waiting for a person.

### D2. A second evaluator call before a `fail` blocks an order

- **Source.** Vigilo's critic must re-promote real findings that an earlier stage suppressed (vigilo §4.3).
- **What it would change.** When the evaluator's `fail` is the only reason a review fails and the review-round cap is near, a second evaluator call on the same evidence before the order blocks. It touches `kb/wiki/decisions/judging-roles.md` (the judging split and its caps), the `reviewRounds` cap of the ladder (`design.md` section 8.2) and the order of evidence (section 10.1), and spends the plan's allowance. The nearest recorded principle points the other way: a command is never run again until it passes, because "rerunning until green turns an intermittent failure into a pass and hides the defect" (`kb/wiki/decisions/command-checks.md`, D6); a second evaluator call on the same evidence is close to that.
- **What the live runs showed.** Nothing that speaks for it. In the records of rounds 2 and 3 the evaluator said `fail` once on each machine, on the delivery made wrong for the purpose, and the person's return agreed; the other departures were two `cannot_judge`, left to the person. In the pilot its verdict was kept from the person (shadow), so the task file does not say what it was.
- **Recommendation.** Not now: no wrong `fail` is on record. Revisit when `false_rejection` observations exist; the stored shadow verdicts of real orders are the first place to look.

### D3. A model-written reason for a flagged order

- **Source.** Warp's scorers end with a short reason naming the stage, a rough count and a fixable cause (factory §5.1, §5.5).
- **Why it is beyond the design.** It would be a fifth kind of call beside the design's four roles, each of which has "its own purpose, input shape and context" (`design.md` section 7); its inputs are not defined, and a reason for a flagged order would tend to read what the executor wrote, which the judging roles are kept from. It would add a usage phase, and a new phase adds a key to `UsageSummary.byPhase`, one of the changes section 14 calls not additive. The order is closed, so the call has no order budget to count against.
- **Recommendation.** Not now. Revisit only if the pilot shows that B1's counted record cannot point to a fixable cause; then define the role's inputs (records only, no executor text), its budget and its ceiling before anything else.

## E. What the owner sees

The items above make the service's own record complete. These make the way there visible to the person who waits for the result. They come from the pilot's follow-ups; the fourth of the six, the model of each call, is part of A1. E1 and E4 add commands to those PRD R03 lists for the CLI, and R03 has the plugin offer the same actions; whether R03 names them is agreed with each specification (Open items 13, 15).

### E1. Tell the owner when an order waits for them

- **Why.** In the pilot "execution 569 s, waiting for a person 16 954 s (4 h 43 min)", and the owner learned of a wait only by asking (finding 1). Part of that time was real work by the person (the phone test, mending Vigivela first); the record does not split it, so how much a notice saves is unknown. `design.md` section 1 makes a person the last resort; when one is needed after all, the order should not lie still because nobody knew.
- **Today.** Nothing tells anyone. The service works out who acts next whenever a status is read (`nextAction.actor`, `describeState`, `src/service/handlers.ts` from L376). That is more than the state `waiting_for_person`: an order in `blocked`, one with no executor chosen, and one authorized for another executor wait for the person too.
- **Change, the default.** A command, for example `vigivela wait [<id>]`, that returns when an order's next actor is the person and prints the order and the one command to run; and a mark on such orders in `vigivela list`. It works on every machine with nothing to set up, and it only reads, so it needs no control token.
- **Change, the option.** A program of the owner's, `vigivela-notify-<name>` on the service's `PATH`, named in a setting and run when an order begins to wait for the person: the convention of `vigivela-key-<name>` (`kb/wiki/decisions/key-stores.md`). Telegram, mail or a desktop alert is then a few lines of the owner's, and Vigivela requires no vendor.
- **How the program runs.** As the key programs do: by the service, outside the wall and every project, without arguments. Unlike them it is told something, as one JSON object on its standard input, and what it prints is not used. Which program runs is a machine setting, so changing it needs the control token and is kept with who made the change and when, like the others. Its time limit is set in E1's specification.
- **Rules.** The program is given only what the service wrote: the order's ID, its state, the kind of decision and the command to run. The text of a question, the request and anything an executor wrote stay out, since the program may send them off the machine. It runs once per wait, and a restart does not repeat it; its failure or time limit changes nothing in the order.
- **Not.** No built-in channel. Nothing like vigilo's way of sending, where the mail goes out only when a client asks for the run's status (pilot item 1): being told without asking is the point.
- **Size.** Small for the default, small to medium for the option.
- **Shown by.** A drill in which an order comes to wait for an answer, an approval, a block and an executor: `wait` returns each time, a stand-in program is called once each time and not again after a restart, and a program that fails or hangs leaves the order as it was.

### E2. Status in the owner's words

Built on 2026-12-20: `tasks/2026-12-20-plain-order-status/todo.md`.

- **Why.** A running order reads "executor: Carry out step execute." (finding 2): internal words, with no attempt number and no start time.
- **Today.** The sentence is built in `src/service/handlers.ts` L453 and printed as it is (`src/cli/format.ts` L131 and L461). The attempt's number and start time are stored.
- **Change.** Say what is being done, by which executor, in which attempt and since when, for example "Claude Code is working on the order (attempt 1, since 02:56)". The sentences of the other states are read through in the same change.
- **Not.** No new field. `nextAction.actor` keeps its values, which scripts read.
- **Size.** Small. **Shown by** the contract and format tests of each state.

### E3. Progress while Claude Code works

- **Why.** Until a call returns there is no progress and no token count (finding 3), so a call that hangs looks like one that works until its time limit.
- **Today.** `--output-format json` gives one result at the end (A1), and the adapter waits for the process to end. The process layer can already pass on output as it comes (`onOutput`, `src/executor/process.ts` L122-L151); no executor uses it.
- **Change.** Read `--output-format stream-json`, which also needs `--verbose`, one event per line, as vigilo does (pilot item 3). Show in E2's line the turns so far, the last tool used and when the last event came. The answer and the totals still come from the final result event. This replaces the sentence "No `stream-json` output" that A1 had until 2026-12-19, which was this plan's own and no recorded decision. It does change the spec, which says that a call has "one JSON object as its answer" (Open item 14).
- **What can be shown.** Claude Code's documentation says that messages of one turn can repeat the same ID and usage, so they are counted once, and that a message's output count is a placeholder until the result. So the output tokens appear only at the end, and the line does not pretend otherwise.
- **Rules.** Progress decides nothing. It is not written to `order_events` and reaches no role. What comes from the stream is untrusted and is cut and masked as other output is.
- **Depends on.** E5: whether `stream-json` together with `--json-schema` still gives the validated answer in the final event. The documentation names no conflict and does not confirm it.
- **Size.** Medium: the adapter for work, role and correction calls alike, the process hook, the status, drills with a stand-in that sends events.

### E4. Archive a project

- **Why.** A registered project cannot be taken out (pilot item 5): the pilot's copy of Acme stays registered with its policy, checks and executor.
- **Change.** Archive, never delete: the repository's rule is to "Preserve existing IDs, authorizations, evidence and reports" (`AGENTS.md`), and twelve foreign keys point at `projects`. A nullable `archived_at`; a command to list the registered projects and one to archive. An open order stops the archiving until it is closed. `submit` on an archived project is refused; `vigivela init` at the same root brings it back with the same ID, as the spec promises for a repeated `init`.
- **Rules.** Archiving is a decision of the owner's and needs the control token; listing only reads; bringing back goes through `init` with the rules it has. Reports and orders stay readable by ID. The project's secrets directory stays hidden from every walled process (`src/engine/engine.ts` L634), since a key may still lie there. The service removes no file of the owner's.
- **Size.** Small to medium: a migration, two commands, the guards, a drill.

### E5. See the correction run once with the real program

- **Why.** Since `e238081` an answer out of shape is asked for once more in the same call. Only a stand-in program has shown it; the pilot's next answer was in shape (pilot item 6). The lesson on record is that a stand-in passes what a real program would not (`kb/wiki/lessons/real-executors.md`).
- **Change.** No feature: one sitting with the real Claude Code on a scratch project, after A1, so that its turns, models and end kind can be read. It answers four questions: does the correction run mend a refused answer and is the usage of both runs kept; what does `modelUsage` really hold; does `stream-json` work with `--json-schema`; does the program's schema check accept a `pattern`.
- **Then.** If `pattern` is accepted, the rule for check names can go into the schema, so that the program mends this fault by itself and the correction run stays as the backstop. The correction run is looked at first, since the `pattern` would make it rarer.
- **Limits.** It spends the subscription's allowance, so it runs only on the user's word, with its size said beforehand. The other follow-ups of that fix stay in `tasks/2026-12-19-answer-shape-recovery/todo.md`.

## Not adopted

| Idea | Reason |
|---|---|
| Several agents in parallel on one order (vigilo) | One active claim per order is a design choice (`kb/wiki/decisions/engine-and-acceptance.md`); parallel tasks are an open question of `kb/wiki/delivery/task-acceptance.md` |
| Temporal as a workflow engine (vigilo) | One machine, one executable, SQLite (`kb/wiki/decisions/runtime-and-service.md`) |
| An append-only JSONL record written by agents (vigilo) | A second write path beside the service's transitions |
| An agent claiming a criterion met by citing evidence (vigilo, Warp) | "What an executor says about its own work is a claim, never a control" (`kb/wiki/decisions/autonomous-delivery.md`) |
| An LLM scorer on every run (Warp) | Spends the plan's allowance on each order; B1 counts first |
| A test-quality judge on the executor's tests (Warp) | The owner's registered checks already decide acceptance; a second, softer judge of the same thing |
| An agent that edits its own setup and opens changes on its own authority (Warp) | The system never changes its own rules (`design.md` section 11.2); C keeps proposals |
| A team-wide factory, dashboards, CODEOWNERS routing (Warp) | One machine, one owner (PRD R01) |
| DORA metrics as targets; cost per merged PR as the headline (Warp, DORA) | DORA warns that targets invite gaming; Vigivela owns no deployments; its own metric compares total tokens across all attempts on comparable orders that reach the same delivery quality (PRD section 10) |
| A model relay over a Unix socket (vigilo) | It would serve only an API-key run with no network. A subscription run uses a login of Vigivela's own that the unmodified Claude Code renews, and the owner's login is never used (`kb/wiki/decisions/claude-code-executor.md`, D11). Kept as an option |
| A duplicate guard on records an agent writes (vigilo) | Premature with one agent per order |
| A built-in mail or chat channel for notices (vigilo has mail) | The product requires no vendor; the owner's own program is the way (E1) |
| Deleting a project with all it holds (vigilo) | Reports and authorizations are evidence that is kept (`AGENTS.md`); E4 archives |

## How each item is shown

Each item gets a specification in its own task folder before it is built, quoting the decision and the sentence of the design it touches, and marking anything beyond them as beyond. A fresh reader checks a specification that touches a judging role or a design rule against the design before the build is dispatched. Where an item names a drill, that drill shows it; the others name theirs in the specification. E5 is shown by its record, not by a drill; the whole suite runs on Linux and on a Mac before a merge, as for every slice so far.
