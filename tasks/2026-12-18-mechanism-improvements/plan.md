# Improving Vigivela's existing mechanisms: a plan from two studies

Written 2026-12-18 on branch `docs/mechanism-improvement-plan` from `develop` at `1f17f19`. It turns the ideas of two research notes into ranked, scoped work items for Vigivela's existing mechanisms:

- [vigilo note](../2026-12-18-vigilo-comparison/research.md): CERT-EU's vigilo, an agent-based security assessment tool ("vigilo §n" below).
- [factory note](../2026-12-18-software-factory-sources/research.md): Ben Holmes's articles on self-improving software factories, Warp's two scorers, a cost-outlier post and the DORA guide ("factory §n" below).

The user's choices of 2026-12-18 that shape it are in [todo.md](todo.md), Decisions D1 to D4. In short: this is a plan only; code changes start after the first version is merged; the items that would change a recorded decision or go beyond the design (D1 to D3) are listed and left to the user.

Code anchors cite the newest branch of the first version's stack, `test/live-subscription-runs` at `4b1e1fd`, because steps 1 to 4 of the first version are not on `develop` yet. Line numbers are as of that commit.

## Principles

Every item keeps these. Principles 3 and 4 restate recorded rules. Principles 1 and 2 are this plan's own, drawn from the nearest recorded ones, and are the user's to accept with the plan.

1. **A new score or flag is an observation, never a gate.** It does not move an order, a gate or the dial; once C5 is adopted, a flag can at most become an improvement candidate that the owner reviews. No role request carries it: the arbiter reads facts the service recorded, so a contract test keeps the output of B1 and B2 out of every role request. Nearest recorded rule: block records, the brief and the report's autonomy part are written for every order "because they observe and decide nothing" (`kb/wiki/decisions/autonomous-delivery.md`, "Records always, caps only with rules"). The gates, the ladder and the floor stay as `design.md` sections 8 and 12 set them.
2. **Counted facts, no new model call.** Where a measure can be computed from records the service already keeps, it is, and layers A to C add no model call. Nearest recorded rules: a gate decision goes to the policy's rules in code before any model, and the arbiter gets only what is still undecided (`design.md` section 6, order of evaluation); and a judge's `pass` counts only with a run the service recorded, "anything less is stored as pending" (`kb/wiki/decisions/judging-roles.md`, J9).
3. **Nothing new spends the plan's allowance.** On a subscription a role call uses the plan's allowance and is "bounded by the ceilings it had" (`kb/wiki/decisions/judging-roles.md`). The roles stayed out of the basic policy until the user chose to spend on them (J16 there). A new model call is therefore beyond this plan's layers A to C; the one proposed is D3, left to the user.
4. **The system never changes its own rules.** "The system never changes its own rules" (`design.md` section 11.2); PRD R10's authorization rule stands as written. Improvement output is a proposal the owner accepts by digest.

## Order of work

| Layer | When | Items | Needs the user's decision |
|---|---|---|---|
| A. Small, no recorded decision changed | After the first version is merged (D2) | A1 turns and duration, A2 what a check does not cover, A3 closure reason code | Each adds fields to the spec's lists of contract fields, which changes only with the user's agreement (Open item 10) |
| B. Measurement, observation only | With or after the Hodmi pilot; part of stage 6 "metrics" | B1 process score, B2 cost baseline by kind, B3 spread across live-drill rounds | The definition of "kind of order" (Open item 3) |
| C. Inputs to the stage 6 design | When stage 6 is designed | C1 to C5 for improvement candidates and `vigivela improve` | Yes: they would be written into `design.md` section 11.2 (Open item 5) |
| D. Changes to recorded decisions, or beyond the design | After the first version, each on the user's word | D1 order deadline, D2 second look at an evaluator `fail`, D3 a model-written reason for a flagged order | Yes (Open items 1, 2 and 11) |

Dependencies: B1 uses A1 and A3. B2 uses A1 and the kind of order. C1 to C5 use B1 and B2. D1 adds a time ending that A3's codes must name. D3 would use B1. Nothing here blocks the first version, and nothing here touches the branches of steps 5 and 6 while they run.

## A. Small changes that leave every recorded decision as it is

The three items add fields to contracts the implementation spec lists field by field (`docs/vigivela-implementation-spec.md`, the contracts table: the `DeliveryReport` row, and the `WorkOrder` row for the checks a criterion carries). New optional fields are additive (`design.md` section 14), but the spec's lists are maintained documents that change only with the user's agreement (`design.md` section 14.1; U6). Each item's specification names the rows it adds to.

### A1. Keep the turn count, duration and end kind of each Claude Code call

- **Why.** A measure of how a run went needs more than tokens. Claude Code's final result already carries `num_turns`, `duration_ms`, `total_cost_usd` and a `subtype` that names an `error_max_turns` or `error_max_budget_usd` end (factory §5.1, checked against Claude Code's documentation). Vigivela keeps only the token counts.
- **Today.** The executor asks for one final JSON result with session saving off (`src/executor/claude-code.ts` L543-L546); `counts()` (L742-L749) reads tokens only, and adds cache reads and cache writes to the input count; `UsageEntry` has `inputTokens`, `outputTokens`, `totalTokens` (`src/core/contracts.ts` L1180-L1187); `summarizeUsage` sums one order (`src/engine/usage.ts` L23).
- **Change.** Store `turns`, `durationMs` and the end kind beside the tokens of each Claude Code call (null where the program did not report them, and for the model API route). The end kind is mapped to a closed list (for example `success`, `max_turns`, `max_budget`, `error`, `other`), never stored as the program's text. Optionally keep the cache-read share apart from fresh input, without changing what counts against the grant (Open item 4).
- **Not.** No change to how tokens count against the order's grant or the ceilings. No `stream-json` output: per-tool-call detail is a larger change and is not proposed here.
- **Size.** Small: the adapter, one table migration, the usage type, the report's usage lines.
- **Shown by.** A dry drill with the stand-in Claude Code whose result carries the fields: the order's usage records hold them; a result without them stores nulls.

### A2. Let a check say what it does not cover

- **Why.** Vigilo makes every proof state its limits (vigilo §4.1). A report that says a criterion passed reads as more than the check proves: a command that runs unit tests only says nothing about the screen.
- **Today.** The report already has "a line on how each criterion was verified (tool, command, evaluator, person, none)" (`design.md` section 11.1), built as `AutonomyReport.verification` (`src/core/contracts.ts` L1061). A registered check has `expected` but no field for its limits (`RegisteredCheck`, L248-L258; `CommandCheck`, L218-L242).
- **Change.** An optional `doesNotCover` text on a registered check, written by the owner in `.vigivela/checks.json`, copied into the criterion's `CommandCheck` with the rest of the definition, and shown beside that criterion's verification line in the report.
- **Recorded rules it stays inside.** The owner registers checks and accepts them by digest (`kb/wiki/decisions/command-checks.md`, D3 and D4); changing the text changes the checks file and so its digest, which floor item 1 already sends to a person (`design.md` section 12). An executor's proposal still has no field for it.
- **Hidden checks.** The text of a `hidden` check is kept from every model, as its files are (`design.md` section 10.3; `kb/wiki/decisions/judging-roles.md`, J26): the worker still receives only the check's name and what passing shows, and the evaluator does not see where the check is blind. So for a hidden check the text is not copied into the criterion's `CommandCheck`, which is part of the work order the worker and the evaluator read; the report takes it from the accepted checks. The A2 specification settles the mechanism and covers it with a test.
- **Drafts.** A draft can be approved only when each command criterion "equals the accepted check in every part the draft shows" (`kb/wiki/decisions/command-checks.md`); where the draft shows the new text, it is one of those parts.
- **To settle in the spec.** Whether a checks file accepted before the field existed keeps its digest (Open item 6), and whether the report's schema version changes for an optional field (`SCHEMA_VERSION` is 1, `src/core/contracts.ts` L5; rules in `kb/wiki/contracts/order-and-report.md`).
- **Size.** Small to medium: contracts, `src/engine/registered.ts`, the report and `src/cli/format.ts`, a contract test.

### A3. A closure reason code computed in one place

- **Why.** Vigilo's five run outcomes come from one pure function that the stop decision and the report both read, added after a run was closed "completed" with an API untested (vigilo §4.2). Vigivela's report has an outcome and free text.
- **Today.** `ClosureOutcome` is `succeeded | failed | cancelled` (L1252) and `DeliveryReport.reason` is a string (L1254-L1279). Every closure goes through `closeOrder` (`src/engine/report.ts` L243), whose input carries a free-text `kind` (L229-L238). The service closes an order by itself in one place only, when all criteria pass (`src/engine/engine.ts` L3007-L3017, kind `accepted`); a person closes it in the other three (`src/service/decisions.ts` L252 `approval`, L342 `cancelled`, L363 `failed`). Blocks have a closed list of kinds (`BLOCK_KINDS`, `src/core/contracts.ts` L402-L423).
- **Change.** Keep the three outcomes. Add a reason code computed by one pure function from what `closeOrder` already has: who closed it (the service's acceptance, or a person's approval, cancellation or failure) and the kind of the block open at that moment, if any (`limits`, `rounds`, `no_progress`, `unavailable`, `stop_condition` and the rest of `BLOCK_KINDS`). The report carries the code beside the reason text. Metrics then group closures without reading prose.
- **Not.** No new outcome, no change to who may close an order, no change to the blocks themselves.
- **Size.** Small to medium: one function, `closeOrder`, the report type, a migration, tests over the four closure paths.

## B. Measurement, as observations

### B1. A process score of each closed order

- **Why.** Acceptance grades the deliverable; nothing grades how the work went. Warp's Efficiency scorer names the waste to look for: rework a local check would have caught, cycles between stages, repeated reading, flailing, and "the cost to the human" (factory §2.2, §5.1). The PRD already asks to compare "how often someone had to correct the executor and how often work had to be redone" (PRD section 10, "Execution and adjustment accuracy").
- **Today.** The inputs exist: interventions by kind and actor, timing with retries, blocks with kind and the highest rung, what import left out or refused, attempts, review rounds and usage by phase (`AutonomyReport` L1043; `src/engine/report.ts` `interventionsFrom`, `timingFrom`, `autonomyFrom`). Turns per call come with A1.
- **Change.** At closure, compute a counted process record: attempts, review rounds, returns by a person, writes left out or refused, blocks by kind and highest rung, retries, turns and tokens by phase, and a small set of levels (for example direct, minor waste, repeated waste, waste dominated) set by counted thresholds. A level "not enough evidence" applies when the inputs are missing (for example an order closed before work began); it counts as neither good nor poor in every aggregate (factory §5.3).
- **Kept from every role.** A contract test shows that no role request (evaluator, arbiter, resolver) carries the record (principle 1).
- **Not.** No model call of any kind: no LLM scorer on every order, no test-quality judge (factory §6), and no model-written reason, which is D3.
- **Open.** Whether the record lives in the report or in its own table (Open item 7).
- **Size.** Medium.

### B2. A cost baseline per kind of order, with outliers flagged

- **Why.** Sathvik's post fits cost per worker type and flags runs far above it as likely harness or infrastructure faults; it needs no model call (factory §2.3, §5.2). The PRD names "unusual costs" as an input to improvement (R10) and asks that unknown totals be counted so "missing data cannot appear as savings" (PRD section 10).
- **Today.** Tokens are kept per call and phase in `usage_records` and summed per order; there is no aggregate across orders, and no built definition of a kind of order, although the PRD says to "use the order's scope, inputs, and agreed criteria to identify other orders of similar kind and difficulty" and the design asks for metrics "per project and per kind of order" (`design.md` section 11.1).
- **Change.** Per project and kind, once a minimum number of comparable orders exists, flag an order whose tokens per phase lie above a high percentile of its kind. The baseline is computed from orders closed before a set date, recorded with its window and a digest, and applied to later orders; it is never recomputed over the orders it judges (PRD R10, "Fix the evaluation set and baseline in advance"). Use a percentile, not three standard deviations: Warp's fit rests on more than 4,000 runs, and one owner's orders are few. Orders with unknown totals are left out and counted.
- **Open.** The definition of a kind (Open item 3); the cache-read share (Open item 4), since cached instructions may dominate a Claude Code run's count.
- **Size.** Small once a kind exists.

### B3. The spread across rounds of a live drill

- **Why.** Vigilo never reports one run as a rate (vigilo §4.4). Step 5 already has the steering canary (a negative control) and round 3's five orders of one scenario (`tasks/2026-12-17-live-subscription-runs/todo.md` on branch `test/live-subscription-runs`).
- **Change.** After step 5 ends, the record of `scripts/live-roles.ts` gains a summary across rounds of one scenario: outcomes, tokens, turns (with A1), review rounds.
- **Size.** Small; a script and its dry test. Not while step 5 runs.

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
- **What it would change.** The work order's `Budget` holds `maxTokens` and `maxAttempts` only (`src/core/contracts.ts` L302-L305); time limits exist per call, per command run and per check. A `deadline` with a stop margin would let the service stop the worker, import what the rules allow, and close with the unmet criteria listed, or block with kind `limits`, which is a change to the work order format (`docs/vigivela-implementation-spec.md`) and to the ladder. It also changes recorded rules beyond the format: today the service closes an order by itself only on acceptance (`src/engine/engine.ts` L3007-L3017), so a closure at a deadline changes who may close one; block kind `limits` means "The attempts or tokens of the agreement are used up" (`src/core/contracts.ts` L415-L416; `design.md` section 8.3, "Attempts or tokens exhausted"), so a time limit widens it; and a partial result may need a fourth outcome beside the three.
- **Recommendation.** Yes, after the first version: on a subscription the plan's window can stop work by time rather than tokens. Look first at how the plan's limits showed in step 5's round 3, since the evidence decides whether the deadline should end in a block or in a closure.

### D2. A second evaluator call before a `fail` blocks an order

- **Source.** Vigilo's critic must re-promote real findings that an earlier stage suppressed (vigilo §4.3).
- **What it would change.** When the evaluator's `fail` is the only reason a review fails and the review-round cap is near, a second evaluator call on the same evidence before the order blocks. It touches `kb/wiki/decisions/judging-roles.md` (the judging split and its caps), the `reviewRounds` cap of the ladder (`design.md` section 8.2) and the order of evidence (section 10.1), and spends the plan's allowance. The nearest recorded principle points the other way: a command is never run again until it passes, because "rerunning until green turns an intermittent failure into a pass and hides the defect" (`kb/wiki/decisions/command-checks.md`, D6); a second evaluator call on the same evidence is close to that.
- **Recommendation.** Decide after steps 5 and 6, from the recorded false rejections (`false_rejection` observations) and the shadow agreement of the `accept` gate. Without that data the cost cannot be weighed against the errors it would fix.

### D3. A model-written reason for a flagged order

- **Source.** Warp's scorers end with a short reason naming the stage, a rough count and a fixable cause (factory §5.1, §5.5).
- **Why it is beyond the design.** It would be a fifth kind of call beside the design's four roles, each of which has "its own purpose, input shape and context" (`design.md` section 7); its inputs are not defined, and a reason for a flagged order would tend to read what the executor wrote, which the judging roles are kept from. It would add a usage phase, and a new phase adds a key to `UsageSummary.byPhase`, one of the changes section 14 calls not additive. The order is closed, so the call has no order budget to count against.
- **Recommendation.** Not now. Revisit only if the pilot shows that B1's counted record cannot point to a fixable cause; then define the role's inputs (records only, no executor text), its budget and its ceiling before anything else.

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

## How each item is shown

Each item gets a specification in its own task folder before it is built, quoting the decision and the sentence of the design it touches, and marking anything beyond them as beyond. A fresh reader checks a specification that touches a judging role or a design rule against the design before the build is dispatched. Each item's drill is named above; the whole suite runs on Linux and on a Mac before a merge, as for every slice so far.
