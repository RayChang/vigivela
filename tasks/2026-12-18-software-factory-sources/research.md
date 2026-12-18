# Self-improving software factories (Warp / Ben Holmes) compared with Vigivela

**Date.** 2026-12-18

**The video.** "Research the sources this video mentions" starts from https://www.youtube.com/watch?v=ScE_Eq2cxxw, 「讓軟體工廠自己變強：用 scorer 幫 AI agent 打分數，再讓 agent 自己開 PR 改進」 by the zh-TW channel 「AI 搶我飯碗前先教你用」, uploaded 2026-12-10, 8:25, a summary of Ben Holmes's article. It is a secondary source, used here only to check that it represents the primary ones. Description and transcript were read from local copies fetched earlier.

**Sources and how each was read (all on 2026-12-18).**

| # | Source | How read |
|---|---|---|
| 1 | Ben Holmes, "How to build a software factory that self-improves", X article, 2026-12-09, https://x.com/bholmesdev/status/2130735556640362575 | Full text through FxTwitter (api.fxtwitter.com, a read-only relay of public posts; x.com serves no logged-out readers). The article's five images were also downloaded and looked at. |
| 2 | Efficiency scorer, GitHub | Cloned, read in full (see SHA below) |
| 3 | Test Quality scorer, GitHub | Cloned, read in full |
| 4 | Sathvik (@vikvang1), https://x.com/vikvang1/status/2128643431765565696, 2026-12-04 | Through FxTwitter. The post has no reply-to or conversation fields; I had no follow-up post id, so whether it is part of a thread is not known. Its one image was not looked at. |
| 5 | Ben Holmes, "How to build a software factory you'll actually use", https://x.com/BHolmesDev/status/2125351601431089418, 2026-11-24 | Through FxTwitter, full text |
| 6 | Warp Learn, https://www.warp.dev/learn/build-a-self-improving-software-factory/measure-and-improve | WebFetch. It is only the Unit 3 index (four lesson titles, no lesson text). A guessed lesson URL returned 404. |
| 7 | DORA metrics guide, https://dora.dev/guides/dora-metrics/ | WebFetch (summary by the fetch tool) |
| extra | Warp blog "engineering-self-improving-software-factories" (dated 2026-08-26 by the fetch tool), linked from the Warp Learn page | WebFetch summary only; not on the list I was given, so treated as unconfirmed background. |

**Checkpoints repo.** `warpdotdev-demos/warp-learn-factory-checkpoints`, HEAD `1d11c285f471af7efc48a950ec332b864fef0b75` ("Add Unit 3 Lessons 1-3 checkpoints and align Lesson 4"). Shallow clone, nothing run. Permalinks below are pinned to this SHA ("CP" = `https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75`).

**Vigivela commit.** `1f17f1915f7a918395eb7950d3bf46c64e88d8cf` (worktree `docs-software-factory-sources`, branch `docs/software-factory-sources`).

**Related note.** The CERT-EU vigilo comparison (`tasks/2026-12-18-vigilo-comparison/research.md` on branch `docs/vigilo-comparison`), sections 4 and 5, is cited as "vigilo note 4.x / 5".

---

## 1. Verdict

- The sources propose a **process-quality loop** for a team of coding agents: record cost per merged PR, have an LLM judge grade each finished run on *how efficiently* it worked (and how good its tests were), and let a scheduled agent read the failures and open PRs that change the factory's skills, sandbox setup or prompts.
- It is close to a **corner** of Vigivela, not its core. Vigivela's core is *acceptance of the deliverable* (checks, evaluator, hidden checks, canaries, audit) and a person as last resort. The sources barely touch that: their scorers grade the run after a person or CI has already judged the PR, and their only correctness signals are merge and tests.
- Vigivela already **designed** the same closed loop, in a safer form: PRD R10 and design section 11.2 turn escalations into proposed rules, each with a replay over past cases, accepted by the owner by digest. It is **not built** (stage 6; nothing in `src/` matches "improve"). It also already stores the raw material (per-call, per-phase usage; events; observations).
- Main thing worth taking: a **process score of the run (efficiency), read from the order's own records, used as a signal that feeds stage 6's improvement candidates** (and the "unusual costs" input R10 already names), with Warp's two safeguards: a minimum count of failures before a pattern is acted on, and an explicit "insufficient evidence" outcome that is neither pass nor fail.
- Second: Sathvik's cheap, deterministic variant (per-kind cost distribution, flag outliers) needs no model call at all, so it costs nothing from a subscription window.
- Not worth taking: the centralised-factory vision and dashboard, DORA-style delivery metrics, cost per merged PR as a headline, and an LLM scorer on every run by default.

## 2. What the sources say

### 2.1 Source 1: "How to build a software factory that self-improves" (2026-12-09)

Read through FxTwitter. Vendor note: the author works at Warp and demos Warp Factories and the Warp Learn course (the video says so too). The post had 561 likes and about 181k views when fetched.

- **Thesis.** To trust agents with more code without line-by-line review, "measure, test, and improve them". Two parts: *measurement* (quantitative, e.g. cost per PR; qualitative, agents "score" past tasks) and *self-improvement* (a scheduled agent reads past conversations, "spots where agents struggled, and opens pull requests to improve the factory configuration").
- **Factory.** A shared definition for the whole team, like CI and Terraform config, plus "a central data store for all the conversations". Local single-developer traces are "not going to get enough insight".
- **Baseline metrics** "look a lot like DORA metrics": aggregate spend (inference vs compute) and efficiency metrics such as cost per merged PR. Uses named: catch outlier conversations, link to Sathvik's anomaly post, and benchmark model or rule changes against cost per merged PR.
- **Scorers.** LLM-as-a-judge, run "as soon as your coding agent finishes", produce a summary and a grade on a 0 to 1 rubric the author defines. Each rubric "runs in its own context window", so with sample rate 100 each conversation starts two "lightweight Luna-class" runs (efficiency, test quality).
- **Scorer format shown** (truncated YAML): labels with 0 to 1 scores, `passingScore: 0.5`, `samplingRate` ("dial this down to 10 or 25 to save on token costs" for high volume, 100 to grade everything), `model`, `selfImprovement: true` which "flips on" feeding failures to the improvement agent.
- **Efficiency**: "how well an agent can navigate its environment": failed tool calls from bad instructions, needless diffs later overwritten, other wasted work. **Test Quality**: coverage and edge cases, versus redundant or tautological, brittle tests. The article lists test-quality classes as well tested (with "a TDD approach"), surplus tests, missing or partial coverage, and insufficient evidence ("if the task is irrelevant to this metric", given a grade "just within the passingScore range so that the run is ignored" by self-improvement).
- **Example.** Runs failed efficiency "for our desktop app because Linux dependencies were uninstalled in the sandbox". The image (course sample, "3 of 10 passed", scores 0.2 to 1.0, a "Manual" tag) says most failures were the builder "burning tool calls installing missing Linux libraries and figuring out how to launch Electron under xvfb".
- **Self-improvement agent.** Runs "every few hours"; aggregates failing-grade runs; "if there's enough data (say, 10 failed runs)" evaluates the scorer reports for patterns; proposes changes to skills, environment or harness "for you to review and merge". Later: "We recommend requiring at least 10 failure cases per run to avoid overfitting on any one piece of feedback." It gets "full access to both your codebase and your agent's skills"; the example PR adds `apt-get` setup commands to a runner config (a YAML diff in the article). PRs are routed with CODEOWNERS "so ... it gets reviewed and merged more often".
- **Closing the loop.** Track whether pass/failure rates improve per scorer after such PRs; "nice compared to features like automatic agent memory, where it can be hard to tell if the agent's own maintenance of its memory is actually improving the system". Pair with cost per merged PR.
- **What it does not give:** no published before/after numbers for any improvement, no validation of the judges against human grades, no figure for how many self-improvement PRs were merged. The dashboard images are demo data (the video also says so; the cost chart shows made-up user names and "Aug 3 to Oct 26" weeks, in an article dated December).

### 2.2 Sources 2 and 3: the two scorer files

Both are the same in lesson 3.1 and in lesson 3.4 (diffed). Frontmatter keys: `scope_mode: task`, `labels`, `passingScore: 0.5`, `samplingRate: 100`, `model: gpt-5-6-luna-xhigh`, `selfImprovement: true`.

**Efficiency** ([CP/.../efficiency/scorer.md L1-L41](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-1-measure-quality-with-scorers/scorers/efficiency/scorer.md#L1-L41)):

| Label | Score | Meaning (L6-L17) |
|---|---|---|
| `highly_efficient` | 1 | direct path; nothing re-read or re-run; independent steps batched |
| `mostly_efficient` | 0.8 | slipped once or twice, "no knock-on cost" |
| `mostly_inefficient` | 0.4 | repeated waste, or a stage caused rework "an earlier check would have prevented" |
| `highly_inefficient` | 0.2 | waste dominated: same defect reworked across cycles, repeated user correction, flailing or looping |

- Pass is 0.5 or more (L18), so 1 and 0.8 pass, 0.4 and 0.2 fail. Sample rate 100 (L19). Fed to self-improvement (L21).
- **What counts as waste** (L29-L37): rework from mistakes (a review or CI failure a local check would have caught); iteration cycles between stages; stage overhead (one stage redoing another's research); "cost to the human" ("the most expensive waste"); re-reading and re-searching; routine-step overhead ("weight this beyond its one-run cost: the same avoidable overhead recurs on every future run of the same type"); batching; flailing; verification timing.
- **Inputs and stance** (L25): grades "the full cost ... across the complete task tree"; uses "recorded cost, duration, and tool-call metrics from Platform facts when present" plus the steps taken; "Score against what a competent engineer with the same tools would have needed"; a mistake that "looks unavoidable in context still counts if better tooling, a skill, or a check would have prevented it".
- **Output** (L39-L41): a reason of "one to three sentences" naming the dominant waste, the stage it came from, "a rough count", and "the likely fixable cause - a missing skill, an ambiguous playbook step, a late check".
- Note: the unit graded is the task (the whole stage graph of one issue), not one conversation; the article's text says "conversation".

**Test Quality** ([CP/.../test-quality/scorer.md L1-L54](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-1-measure-quality-with-scorers/scorers/test-quality/scorer.md#L1-L54)):

| Label | Score | Meaning |
|---|---|---|
| `well_tested` | 1 | tests catch the change's real regression risks, every case "earns its place" (or the change is exempt and added none) (L6-L8) |
| `surplus_tests` | 0.4 | coverage present but redundant, tautological, restates constants, mocks internal modules, or asserts CSS layout in happy-dom (L9-L11) |
| `missing_or_partial_coverage` | 0.2 | a changed path or important edge/error case lacks tests, "or its assertions would not fail if the fix were reverted" (L12-L14) |
| `insufficient_evidence` | 0.5 | "The final diff or test bodies are missing or truncated and cannot be inspected" (L15-L17) |

- Pass 0.5 or more (L18), so `insufficient_evidence` at exactly 0.5 passes and is thereby kept out of failure collection.
- Mechanics worth noting: a per-case question "what behavior change in the production code would make this fail, and would that failure be a real bug no other test catches?" (L36); an explicit do-not-flag list (L43-L48); and a tie rule: when both missing coverage and surplus occur, return the higher-severity label (L50). Visual/CSS, copy and config changes are exempt from new unit tests (L31). There is no TDD requirement in the file, unlike the article's summary.

**Not in the repo.** The self-improvement agent's own instructions: `self-improvement/agent.md` holds only a model name and the comment "optional instructions ... We'll provide our set of instructions by default" ([CP/.../close-the-self-improvement-loop/self-improvement/agent.md L1-L5](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-2-close-the-self-improvement-loop/self-improvement/agent.md#L1-L5)). The factory file there sets `selfImprovement: failedRunThreshold: 3` ([factory.yaml L10-L11](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-2-close-the-self-improvement-loop/factory.yaml#L10-L11)), not 10 (same value in lessons 3.3 and 3.4). The default prompt, and so the real behavior, is closed source.

**Repo structure** (the parts the article refers to). Each folder is "the complete factory definition at the end of a lesson" ([README L3](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/README.md#L3)): `factory.yaml` (a `blueprint` of stages triage, spec, implement, handoff with typed `inputs`/`outputs`, `to` routing, and two workers, `foreman` and `builder`; [lesson 3.2 factory.yaml L12-L64](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-2-close-the-self-improvement-loop/factory.yaml#L12-L64)), `stages/*.md` prompts, `skills/` (merge-risk, ui-verification, code-review), `runners/default.yaml` (a Docker image plus the `apt-get` setup commands the article's example PR adds, [L1-L8](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-2-close-the-self-improvement-loop/runners/default.yaml#L1-L8)), `automations/` (GitHub issues, error monitor), `scorers/`. Lesson 3.4 adds a `review` stage whose rule is that the reviewer is adversarial and "your verdict is advisory, and a human still merges" ([review.md L1-L5](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-4-code-review-stage/stages/review.md#L1-L5)). Lesson 3.3 switches the default model from `glm-5.3-flash-fireworks` to `claude-5-5-sonnet-high` for a benchmark ([factory.yaml L7-L9](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-3-benchmark-models-on-real-tasks/factory.yaml#L7-L9)). The repo is course scaffolding for a demo markdown app, not data from real use.

### 2.3 Source 4: Sathvik, 2026-12-04 (https://x.com/vikvang1/status/2128643431765565696)

- Context: Warp's iOS factory "over 4,000 cloud agent runs", every trace measured and scored. An agent plotted cost by worker type and found "nearly every type can be modeled as a roughly log-normal distribution".
- Idea: with a baseline per worker type, flag runs whose cost is "a statistical outlier (e.g. 3σ above that type's typical cost)". Hypothesis: such runs "may reveal interesting harness/infra bugs, like flaky tool calls, looping verification, idle sandboxes".
- The author labels it "a rough experiment", "still a work in progress", a "theory"; no results about what the outliers showed. (80 likes, about 11.5k views.) A deterministic cousin of the LLM scorer: no judge call.

### 2.4 Source 5: "How to build a software factory you'll actually use" (2026-11-24)

Context for the factory. Definition: "An automation loop in the cloud that orchestrates agents to build better and better software over time"; warns of a "slop cannon". Content: a blueprint as YAML (inputs, outputs, workers, `to` routing); triage then spec stages so a person judges requirements before coding; a computer-use verification skill (agent runs the app and records proof); a merge-risk skill (alignment, impact, verification, rollback cost, error detection, rolled into low/medium/high). Numbers: a small fix with an open-weight model cost "under a dollar per issue" (single claim, no data). Relevant to Vigivela: the *acceptance happens by a person reading PRs*; the risk skill is the agent's self-assessment, which Vigivela's decision "what an executor says about its own work is a claim, never a control" (`kb/wiki/decisions/autonomous-delivery.md` L48) rejects as a control (usable only as a note).

### 2.5 Sources 6 and 7

- **Warp Learn page** (https://www.warp.dev/learn/build-a-self-improving-software-factory/measure-and-improve): an index of Unit 3 (about 65 minutes): measure quality with scorers (15 min), close the self-improvement loop (15), benchmark models on real tasks (20), benchmark factory configurations (15); aim "measure ... quantitatively and qualitatively, let agents self-improve from failures, and benchmark models and blueprints against real tasks". No lesson text was readable, so mechanisms come from the checkpoints repo and the article.
- **Warp blog (extra, summary only, unconfirmed).** The fetch tool reported scorer defaults of sample rate 25% and a pass threshold that differs per scorer (an Efficiency threshold of 1.0), "no minimum failure count", drafting rule "redrafts, not additions", a 96% efficiency pass rate with no baseline or window, and no quantified cost change. If true, the numbers in the article (10 failures), the repo (3) and the blog (none) disagree. I did not read the post myself.
- **DORA** (https://dora.dev/guides/dora-metrics/): five metrics. Throughput: change lead time, deployment frequency, failed deployment recovery time. Instability: change fail rate, deployment rework rate. No named tiers on this page. It warns that broad targets "increase the likelihood that teams will try to game the metrics", advises several metrics "in healthy tension", per-service use, and "not to compete". Note the article's "cost per merged PR" is **not** a DORA metric; the article says only that its baseline metrics "look a lot like" DORA.

## 3. Does the video match the sources?

| Claim in the video | Verdict |
|---|---|
| Author is a Warp employee, demos Warp Factories, promotes the course; says a cron agent can do a simple version | Supported (article: "a simple agent that runs on a cron schedule"). |
| Author "was an Astro core maintainer" | Not in any source I read; not verified. |
| Centralised factory, shared conversation database, CI/Terraform analogy | Supported. |
| Baseline metrics "look like DORA": total spend (inference vs compute), cost per merged PR | Supported. Loose: DORA has no cost metric. |
| Sathvik "found anomalies from token spend: waits, sandbox problems" | Supported as the article's summary. The video leaves out what the post actually is: a log-normal fit per worker type and a 3 sigma outlier rule, flagged as unfinished. |
| Scorer = LLM judge, 0 to 1 rubric, runs when the coding agent finishes | Supported (article). |
| Efficiency scores 1 / 0.8 / 0.4 / 0.2; passing 0.5; first two pass | Supported (article; repo L6-L18). |
| Sampling rate 10 or 25 to save tokens, 100 for all | Supported (article). The blog summary says default 25 (unconfirmed). |
| Test Quality: well tested 1, surplus 0.4, missing 0.2, insufficient evidence 0.5 | Scores supported (repo L6-L17). The video says insufficient evidence is for a task "unrelated to the metric" (the article's wording); the file's definition is a final diff or test bodies "missing or truncated" (L15-L16), and irrelevance is handled as an exemption under `well_tested` (L7). The video repeats the article's gloss, not the primary file. |
| Each rubric runs in its own context; 100% sampling means two "lightweight" agents per conversation | Supported by the article; "lightweight" is the article's word, while the repo file names `gpt-5-6-luna-xhigh` (highest reasoning setting). |
| Desktop app: only 3 of 10 runs pass efficiency; cause: missing Linux dependencies | Supported by the article image ("3 of 10 passed", scores 0.2 to 1.0) and text. Caveat: the image is the course's sample list of ten issues, tagged "Manual", so it shows what the tool looks like, not a measured production rate. The video does say the dashboard image is demo data but does not say this list is a course example. |
| Self-improvement: cron agent, "at least 10 failure cases" to avoid overfitting | Supported by the article (both "say, 10" and "at least 10"). Contradicted by the course's own `factory.yaml` (`failedRunThreshold: 3`, [L10-L11](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-2-close-the-self-improvement-loop/factory.yaml#L10-L11)). The video does not mention it. |
| Agent changes codebase and infra, not only skills; Docker-install example | Supported (article). |
| CODEOWNERS routes PRs to maintainers | Supported (article). |
| Closed loop: pass rates show whether PRs help; "better than automatic agent memory" | Mostly supported. The article says "nice compared to", meaning memory is hard to *evaluate*; the video turns it into "better". No improvement data is shown for either. |
| "Grading the agent, and the examiner is also an agent" | The video's own remark; the sources give no judge validation. |

Overall: the video is faithful on mechanisms and numbers and discloses the vendor tie. It omits that the checkpoint repo uses a threshold of 3, that the scorers read recorded cost and tool-call metrics, and that no result of the loop is published.

## 4. Side by side with Vigivela

| Concept | The sources | Vigivela today (cited) | Alike? |
|---|---|---|---|
| Centralised factory definition | One YAML blueprint (stages, workers, runners, skills) for a team; the whole team improves it | One service per OS user, per-project policy, checks and executor choice (`docs/vigivela-PRD.md` L37-L41); no shared multi-user definition (single machine, R01) | Different scope: team-wide vs one owner. The "one definition improved from data" idea matches the owner's accepted policy and checks. |
| Conversation / trace database | Central store of all agent conversations, mined by agents | The service database: `order_events` (every transition with reason and payload), `attempts`, `usage_records`, `role_calls` (purpose, model, outcome, response), `reviews`, `check_runs`, `blocks`, `observations` (`src/store/migrations.ts` L218-L231, L233-L246, L258, L409, L525-L546). It does **not** keep the agent's conversation text: the record is of results and decisions. | Partly. Structure is richer (typed, gated); raw transcripts are not kept (not verified where the Claude Code run's stdout goes; see section 9). |
| Baseline cost metrics, cost per merged PR | Spend, inference vs compute, cost per merged PR | Per order: `UsageSummary` (total, known, per-phase tokens, unmeasured count; `src/engine/usage.ts` L23-L47; `src/core/contracts.ts` L1176-L1177, L1207-L1222), shown in the report (`src/cli/format.ts` L425-L468). PRD asks for "cost per accepted order and share of unknown costs" and "token use at equivalent quality" (L126, L129). No money price, no cross-order aggregate in code; on a subscription cost per order is "unknown" by design (PRD L80). | Same intent, different unit: tokens per accepted order, not dollars per merged PR. Aggregation across orders is a gap (designed, not built: `docs/vigivela-implementation-plan.md` L92 "metrics"). |
| DORA-style metrics | "look a lot like DORA" | PRD section 10 table (L121-L130): first-delivery completeness, autonomous delivery rate, reliability, delivery time split into queue / execution / person wait / host wait (`contracts.ts` L1242-L1250) | Partly. Vigivela's are outcome-of-orders metrics; DORA's deploy and incident metrics have no counterpart (no deployments owned). |
| Quality scorer on the process | LLM judge grades *how* the run went (efficiency) and the test quality of the diff | Nothing grades the executor's process. Acceptance grades the deliverable. Intervention kinds (`correction`, `rework`, `retry`; `contracts.ts` L1224) and `Timing.retries` count waste but are not a grade. PRD "Execution and adjustment accuracy" is "how often someone had to correct the executor and how often work had to be redone" (L123), a count, not a rubric. | Gap. This is the main idea. |
| Deliverable judging (for contrast) | None in the scorers; a person or CI merges | Evaluator, resolver, arbiter as separate calls whose answers the service validates; a `pass` needs a run the evaluator caused (`kb/wiki/decisions/judging-roles.md` L17-L28); hidden checks (L47-L50); canaries and exact audit sample (L54-L57; `src/engine/audit.ts` L1-L24) | Different object. Vigivela's judge is a gate with an answer key and tripwires; Warp's is an advisory grade of the run. |
| Sampling | `samplingRate` 10 to 100, random, to save tokens | The audit sample is exact, not random: the order that makes `floor(n x share)` grow is marked (`audit.ts` L17-L24; decision J14, `judging-roles.md` L57). It is of *orders closed with no person judging*, to look at the deliverable. | Alike in purpose (bound the cost of looking), different in being deterministic. |
| Self-improvement agent | Scheduled agent reads failing scored runs, proposes PRs to skills, runner config, prompts | Designed, not built: stage 6 "Improvement candidates, replay, `improve`, dial proposals, metrics" (plan L92; `tasks/2026-12-12-autonomous-delivery-design/design.md` section 11.2, L339-L343). The service "never changes its own rules". PRD R10 (L117) names "returned work, repeated retries, unusual costs, or gaps in outcomes" as inputs. `rg improve src` finds nothing. | Same idea; Vigivela's version is a proposal the owner accepts by digest, with a replay on past cases. |
| Human review of its PRs | CODEOWNERS routing; humans merge; the efficiency fix was "zero-friction" to approve | The owner accepts a proposal "the way they accept a policy, by digest" (design L341); relaxing criteria always needs a person (PRD L117, design L343) | Alike, and Vigivela's is stricter (a floor of nine matters, design section 12, L349+). |
| Closed loop on pass rate | Track scorer pass rates before and after the PRs | Designed: "a replay: how many past escalations the rule would have decided as the person did" (design L341), dial moved on recorded agreement, moved back on a canary or audit miss (L345-L347); PRD R10: "Fix the evaluation set and baseline in advance ... Known-bad cases should reveal an apparent improvement achieved by deleting a failing check" (L117) | Vigivela's design is more rigorous (held-out cases, known-bad guard). Warp's has an observation-only loop. |
| Min failures before acting | 10 (article), 3 (course config) | Audit: "One miss holds the gate" (`judging-roles.md` L57); stage 6 thresholds "in the policy" (design L345-L347) | Opposite direction: Vigivela halts on one miss for safety, Warp waits for several failures to avoid overfitting. Different questions (gate trust vs prompt change). |

## 5. Worth adopting

Ordered by value to Vigivela. Assessment throughout: each is a small addition to stage 6, none a new subsystem.

### 5.1 A process score of the run, as a typed record, not a deliverable grade

- **Source mechanism.** The Efficiency rubric: four levels, pass at 0.5, a one-to-three sentence reason naming the dominant waste, the stage it came from, "a rough count", and "the likely fixable cause" ([efficiency/scorer.md L12-L41](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-1-measure-quality-with-scorers/scorers/efficiency/scorer.md#L12-L41)). It reads recorded cost and tool-call metrics, so the judge is not guessing from prose (L25).
- **Vigivela counterpart or gap.** Grading the *deliverable* is what acceptance already does and the PRD metric "completeness at first delivery" (L125) already keeps. Grading the *process* is missing: the report has interventions, retries, timing and per-phase tokens (`contracts.ts` L1224-L1250, L1254-L1279) and the PRD asks for "returned work, repeated retries, unusual costs" to become improvement candidates (L117), but nothing turns an order into a verdict "this run wasted effort, here is why".
- **Fit.** An `efficiency` observation per closed order, with a closed list of causes that map to things the owner can change (a missing skill, an unclear criterion, a late check, a refused write, a block that took rung N). Assessment: derive most of it **without a model**, from facts already in the records: number of attempts, review rounds, left-out and refused writes (`AutonomyReport.leftOut`, `refused`, L1043-L1070), blocks and rungs, retry count, tokens by phase against the kind's norm. A model reading is then needed only for the "reason" text and could be optional. This keeps the line the lessons draw: a verdict that rests on counted facts, not on reading (`kb/wiki/lessons/blind-judge.md`, "A count was named for more than it counts"). Conflicts: none with `decisions/judging-roles.md`, because it would not be a gate and could not move a gate; keep it out of the evaluator role (the evaluator is kept from worker text, `judging-roles.md` L29). Report it as an observation kind, not a change to `ClosureOutcome` (see vigilo note 4.2 for the same caution on closure reasons).
- **What the Claude Code run already returns (checked on review, 2026-12-18).** The executor asks Claude Code for one final JSON result and turns off session saving (`src/executor/claude-code.ts` L543-L546: `--output-format json`, `--no-session-persistence`), and keeps only token counts from it (`UsageEntry`, `src/core/contracts.ts` L1180-L1187). Claude Code's documented result object also carries `num_turns`, `duration_ms`, `total_cost_usd` and a `subtype` that names an `error_max_turns` or `error_max_budget_usd` end (Claude Code docs, result message and `--output-format json`, read through Context7 `/websites/code_claude`). So turns and duration per call are free to keep with a small adapter change; per-tool-call detail (failed tool calls, re-reads, the waste the Efficiency rubric names) would need `--output-format stream-json`, which is a larger change.
- **Cost.** Small for the counted part (a pure function over existing tables, plus a `report` line, plus keeping `num_turns` and `duration_ms`). Medium if a model writes the reason: one more call per scored order, on the subscription window (below).
- **Subscription note.** A judge call spends the same plan allowance as the work (`judging-roles.md` L66: "on a subscription they use the plan's allowance"). Warp samples to save tokens (article: 10 or 25). Assessment: the counted score costs nothing; sample the model-written reason, and only for orders the counted score already flags.

### 5.2 Per-kind cost baseline and outlier flag (Sathvik's idea, without a model)

- **Source mechanism.** Fit a distribution to cost per worker type; flag runs beyond about 3 sigma as likely harness or infrastructure bugs (post of 2026-12-04, above). Cheap, deterministic.
- **Counterpart or gap.** `usage_records` holds `phase` and tokens per call (`migrations.ts` L826-L837); `summarizeUsage` sums one order (`usage.ts` L23-L47). PRD "usual costs" input (L117) and "token use at equivalent quality ... report how many totals are unknown so missing data cannot appear as savings" (L126). No aggregate across orders exists in `src/`, and the PRD says to "assess trends once enough comparable orders exist" (L119).
- **Fit.** Group by project and order kind (and by phase, since Vigivela has nine), compute the median and spread once there are enough orders, flag orders far above it, and write the flag as an improvement candidate. Assessment: Vigivela's volume is the limit; Warp's claim rests on 4,000+ runs and a log-normal fit nobody has shown for single-user token counts, so start with a rank-based rule (above the 90th percentile of its own kind, minimum number of orders) rather than sigma. Unknown totals must be excluded and counted, as the PRD requires.
- **Cost.** Small, no model. Needs the pilot data first (plan: step 5 live runs).

### 5.3 Two guards for the improvement loop: a minimum number of failures, and a "cannot judge" outcome that is neither pass nor fail

- **Source mechanism.** "at least 10 failure cases per run to avoid overfitting on any one piece of feedback" (article, section Self-improvement); and `insufficient_evidence` scored exactly at the pass threshold so those runs are "ignored when gathering failures" ([test-quality/scorer.md L15-L18](https://github.com/warpdotdev-demos/warp-learn-factory-checkpoints/blob/1d11c285f471af7efc48a950ec332b864fef0b75/unit-3-lesson-1-measure-quality-with-scorers/scorers/test-quality/scorer.md#L15-L18)).
- **Counterpart or gap.** Design 11.2 proposes a rule from escalations and shows a replay, but states no minimum count of similar cases before a proposal is made (design L339-L343). The evaluator already has `cannot_judge` and sends it to a person (`judging-roles.md` L29), so the second guard exists on the deliverable side.
- **Fit.** Put "N similar escalations or flags" as a policy threshold for a proposal, and give a process-score a stored "not enough evidence" state that stays out of every count. Note the contradiction in Warp's own numbers (10, 3, none): the right number is not known and should be set from the pilot, as the PRD does for targets (L132).
- **Cost.** Small; a threshold in the policy file and a count in the proposal query. It touches only the design of stage 6, not a recorded decision.

### 5.4 Sort improvement targets by recurring cost, not only by single-run cost

- **Source mechanism.** The rubric's weighting rule: routine-step overhead "recurs on every future run of the same type until the pattern is fixed" (efficiency L34).
- **Counterpart.** Design 11.2 orders nothing; `vigivela improve` is "proposed changes drawn from" escalations (design L341).
- **Fit.** When listing proposals, rank by (waste per order) x (orders of that kind per period). Cost: trivial once 5.1 and 5.2 exist.

### 5.5 Reason text in the score names the likely fixable cause

Small: the `Reason` format (name the stage, a rough count, a fixable cause) is a good shape for the text of an improvement candidate, because a proposal then says what to change. Vigivela's blocks and decisions already carry reason fields (`contracts.ts` L1043-L1070); a closed list of cause codes is the same idea as vigilo note 4.2.

### Already covered, with pointers

- Negative controls and repeated runs for any new judge or score: vigilo note 4.4. Applies to 5.1 if a model writes the reason: score the same fixture several times and check that a clean run does not get a poor grade.
- A typed reason for how an order closed (vigilo note 4.2) is the natural place to count "closed after a cap", which 5.1 needs.
- A second look at what was rejected (vigilo note 4.3) pairs with 5.1: a `false_rejection` observation is the only record of an evaluator error (`acceptance-hardening.md` L60-L64), so the process score should never be read as evidence that a rejection was right.

## 6. Not worth adopting

- **The LLM scorer on every run as default.** Warp's own advice is to sample for cost (article). On a subscription each call spends the plan's window; Vigivela's three judging roles already use it. Assessment: do the counted score first (5.1) and add model reading only on flagged orders.
- **Test Quality as a separate scorer.** The rubric's useful part ("would this test fail if the fix were reverted?") is the idea behind Vigivela's own checks and its "mutation run" lesson (`kb/wiki/lessons/policy-and-rules.md` L31: "6 of 110 single changes passed every test"), applied to Vigivela's tests, not to an executor's diff. Vigivela's acceptance is by checks the owner registered; a judge on the executor's tests would be a second, softer check on the same thing.
- **An agent that edits the factory's code or runner config on its own authority** (the article stresses that changes to codebase and infrastructure "can be much more valuable"). Conflicts with PRD R10 and the floor: widening, relaxed criteria and credential changes always reach a person (PRD L117; design section 12). Vigivela's version proposes, replays and waits for the owner's digest (design L341).
- **The centralised, multi-user factory, dashboards and CODEOWNERS routing.** Vigivela is one machine, one OS user (PRD R01). The owner is the single reviewer.
- **DORA-style metrics as a target.** DORA warns that broad targets invite gaming and advises several metrics in tension (dora.dev). Vigivela has no deployments; its PRD metrics already pair completeness with tokens and requires missing data to show as unknown (L126).
- **Cost per merged PR as the headline.** Vigivela's closest number, tokens per accepted order at equal quality, already differs on purpose: an order can end with a report and no PR, and a subscription has no per-order price.
- **Skills as the main improvement surface.** The article's improvement targets are skills, prompts and a sandbox image. Vigivela's surfaces are the owner's policy, standing checks and project knowledge (design L341); "skills" are the project's, not Vigivela's.

## 7. Caveats

- **Vendor bias.** The author is a Warp employee and every mechanism is shown in Warp's product; the article ends with a course advertisement. All outcome claims ("zero-friction PR", "under a dollar per issue") are single-author statements with no data. No before/after numbers for the loop are published, in the article or (per the fetch tool) in the blog.
- **Demo data.** The dashboard screenshots (cost per merged PR $17.93, users with invented names, weekly chart Aug to Oct) are examples, as the video says. The "3 of 10" list is a course sample. The repo is scaffolding for a demo markdown app.
- **Closed parts.** The self-improvement agent's real instructions, the dashboard's metric definitions and the judge models' accuracy are not published. The repo's `selfImprovement.failedRunThreshold` is 3, the article says 10.
- **Relay for X.** Posts were read through FxTwitter, a third-party relay. Text was not compared against x.com itself. The article is a rich-text object; links and images came through, the second article's embedded images were not viewed.
- **Fetch tool summaries.** The Warp Learn, DORA and blog pages came back summarised by a small model, not as raw text; quotes from them are the fetch tool's.
- **My reading of Vigivela.** Whether Vigivela "already stores" something rests on schemas and types; I did not run it.

## 8. Open questions / not verified

- Sathvik's post: whether it has replies or a thread with results. Searched only the single post's FxTwitter record (no reply-to or conversation field); no follow-up id was available. Its image was not viewed.
- The real self-improvement agent prompt, and which of 10, 3 or "none" is current. Searched: the article, the four `factory.yaml` / `agent.md` files in the repo, and (summary only) one Warp blog post.
- Whether the Warp Learn lessons 3.1 and 3.2 add rules not in the repo. Their text could not be fetched (index page only; guessed URL 404).
- Whether Ben Holmes was an Astro core maintainer (the video's claim): not searched.
- **Resolved** (2026-12-18, on review) what the Claude Code run leaves behind: only token counts are kept; no transcript (`--no-session-persistence`) and no tool-call detail (`--output-format json` returns the final result only). Turns and duration are in that result and could be kept; see 5.1.
- Whether a counted waste score correlates with anything real for Vigivela's runs. Needs the step-5 live runs; no data exists yet (`tasks/2026-12-16-first-version/`).
- Whether per-kind order clustering is possible: the PRD says to "use the order's scope, inputs, and agreed criteria to identify other orders of similar kind and difficulty" (L119); I did not find a built definition of "kind".
