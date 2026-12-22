# Say what a check does not show (plan item A2): design draft

Status: draft for the owner, 2026-12-22. Nothing is built. The sentences of `docs/` in section 6 wait for the owner's agreement (AGENTS.md, "Product sources"; plan Open item 10).

## 1. What it is for

A report that says a criterion passed reads as more than its check proves. A command that runs unit tests only says nothing about the screen. The pilot showed both halves of this:

- criteria proved by `text_contains` read as `pass`, though they show only that a word is present (finding 4);
- the first delivery passed every tool check and failed on the phone (finding 5).

Vigilo makes every proof state its limits (`tasks/2026-12-18-vigilo-study`, section 4.1). This item does the same for Vigivela's checks. It is an observation for the person reading the report and changes no verdict. Plan principle 1: "a new score or flag is an observation, never a gate" (`tasks/2026-12-18-mechanism-improvements/plan.md`).

## 2. Today (develop `e450c7a`; read at `13f771a`, every cited line unchanged since)

- **The owner's checks.** `RegisteredCheck` (`src/core/contracts.ts:265-276`) has a name, `expected` (what passing shows), `run`, `timeoutSeconds`, `unstable`, `appliesTo`, `dependsOn` and `hidden`. Nothing in it says what the check leaves unshown.
- **Reading the checks file.** `.vigivela/checks.json` is read by `readChecksFile`, `parseChecksFile` and `parseCheck` (`src/project/checks-file.ts:70-140`). Unknown keys are refused (`CHECK_KEYS`, L68 and L72; `onlyKeys`, L37-40).
- **The file's digest.** It is SHA-256 over the file's raw bytes (`src/project/discovery.ts:56-62`), not over the parsed checks. A file that does not use a new optional key therefore keeps its digest. This answers the plan's Open item 6: an accepted file stays accepted.
- **Into the order.** A registered check is copied into a criterion's `CommandCheck` by `commandCheckFrom` (`src/engine/registered.ts:21-34`).
- **Draft approval.** A draft can be approved only while each command criterion equals the accepted check in every part the draft shows. `draftProblems` decides this (`src/engine/registered.ts:142-169`, compared at L154-161), and the refusal is `checks_changed` (`src/service/decisions.ts`, `grantRevision`).
- **Tool checks.** `file_exists`, `sha256`, `text_contains` and `text_absent` (`src/core/contracts.ts:214-218`) are written by intake. Nobody has the chance to write their limits.
- **The report.** It says per criterion what its verdict rests on: `AutonomyReport.verification` (`src/core/contracts.ts:1106`), built in `autonomyFrom` (`src/engine/report.ts:188-198`). It is stored as JSON once, at closure (table `reports`). `vigivela report` and `vigivela status` render it as text in `src/cli/format.ts`: `autonomyLines` L184-206, `criterionLine` L220-228, `reportView` from L486. `--json` prints the record as stored (`src/cli/main.ts:235`).
- **What models read of a criterion.** The work order is rendered for every model call by `agreementSection` (`src/executor/brief.ts`, near L393). Each criterion shows its `expected` and `describeCheck`, and for a command check that is the check's name and its command (L323), hidden checks included.
  - J26 and the spec keep the hidden **files** from every model: "no model is given them" (`docs/vigivela-implementation-spec.md:345`; `kb/wiki/decisions/judging-roles.md:48`). The command line is not among them.
  - The plan's sentence that the worker "receives only the check's name and what passing shows" is therefore not exact. The work order also shows the command. The checks section of the brief shows the name, `expected` and `appliesTo` (`checksSection`, `src/executor/brief.ts:386-388`), from `OfferedCheck`s built field by field (`src/engine/engine.ts:5312`).
- **What a model can read for itself.** A reader is kept from the service's directories, every secrets directory and the hidden paths of holdout checks (`kept`, `src/engine/engine.ts:841-848`). `.vigivela/checks.json` is none of these, so an agent with read tools can open it, as it can see the commands of hidden checks today. A comment at `src/project/checks-file.ts:55-56` says the whole `.vigivela` directory (the checks file, the policy, the secrets directory) is given to no executor. The code keeps only `.vigivela/secrets/` from executors, as the spec promises (`docs/vigivela-implementation-spec.md:206`), so the comment overstates.
- **Contracts.** No contract test pins `DeliveryReport`, `CommandCheck` or the checks file. `SCHEMA_VERSION` is 1, and the header of `src/core/contracts.ts` says: change shapes additively, or bump the version.

## 3. Design

### 3.1 The owner's text: `doesNotCover`

- **The field.**
  - An optional `doesNotCover` on a registered check in `.vigivela/checks.json`: plain text, trimmed and capped as `expected` is (`MAX_EXPECTED_CHARS`, 500, `src/project/checks-file.ts:17`). The cap is a choice: the text is a sentence or two, like `expected`. Example: "Runs the unit tests only; says nothing about the screen on a phone."
  - The parser accepts it and refuses a value that is not a non-empty string.
  - Adding it to a file changes the file, so its digest changes and the owner accepts the file again, as for any change (floor item 1). Files without it keep their digest (section 2).
  - Accepted check sets stored before the field read it as absent, as they read `hidden` today (`src/store/checks.ts:24`).
- **Into the order.**
  - `commandCheckFrom` copies it into the criterion's `CommandCheck`, so the text is frozen with the revision, as the command is. The report then says what was agreed, not what the file says later.
  - It is one of the parts `draftProblems` compares. A draft made before the text changed is refused with `checks_changed`, as for any change to the accepted check.
- **No request to a model carries it** (decision 2 in section 4). No request to a model carries the text, for the worker or for any judging role, hidden check or not:
  - `describeCheck`, `checksSection` and every other renderer leave it out;
  - the model API and Codex adapters render the same text, so they leave it out too.

  Reasons:
  - A statement of where a check is blind invites a worker to deliver less exactly there.
  - Plan principle 1 keeps observations out of role requests.
  - With one rule for every check, a hidden check needs no rule of its own. The plan's special case, that the text is not copied for hidden checks, falls away: the copy is made, and no renderer prints it.
  - If the evaluator is later meant to use it, that is a decision of its own.
  - **This is a rule of what the service sends, not a wall.** The checks file stays readable to an agent with read tools (section 2), as the commands of hidden checks are. Keeping `.vigivela/checks.json` from every reader would be a change of the walls, outside this item.
- **Shown.** Beside the criterion's verification line in the readable report, beside the criterion's result in `vigivela status`, and beside the check in `vigivela checks` (`checkLines`, `src/cli/format.ts:229`), the view the owner accepts the file from.

### 3.2 A fixed sentence for each kind of tool check

One sentence per tool kind lives in the CLI (`src/cli/format.ts`). It is shown beside the criterion's result in `vigivela status` and in the readable report:

| Tool | Sentence (draft) |
|---|---|
| `file_exists` | Shows that the file exists, not what it holds or whether it works. |
| `sha256` | Shows that the file is exactly the expected bytes, not that those bytes do what was asked. |
| `text_contains` | Shows that the text is in the file, not that the file behaves as asked. |
| `text_absent` | Shows that the text is not in the file, not that what it stood for is gone. |

The sentences are not stored, and the `--json` forms stay as they are. `vigivela status` takes the kind from the criterion's check. The readable report takes it from the final review's evidence (`finalReview.criteria[].evidence.tool`, `src/core/contracts.ts:1137`), since `ReportView` holds no work order. A criterion with `evidence: null` gets no sentence.

### 3.3 In the report record

- `AutonomyReport.verification` entries gain an optional `doesNotCover`: the owner's text for a command criterion that has one, and absent otherwise.
- The tool sentences are not put in the record: they are the CLI's wording and may change.
- This is an additive optional field. Reports stored before it read it as absent.

## 4. Decisions for the owner, each with a recommended default

1. **The schema version stays 1.** Recommended: yes. The field is optional and additive, which the rule in the header of `src/core/contracts.ts` allows; old readers ignore it and old records lack it.
2. **No request to a model carries the text** (3.1). Recommended: yes, for the reasons there. It stays readable in the checks file to an agent that opens it. Walling the file off would be a separate change.
3. **The sentences of `docs/` in section 6.** Recommended: agree as written.

## 5. What changes

- `src/core/contracts.ts`: `doesNotCover?` on `RegisteredCheck` and `CommandCheck`, and on the entries of `AutonomyReport.verification`.
- `src/project/checks-file.ts`: the key, validated with the cap.
- `src/store/checks.ts`: absent on older stored sets.
- `src/engine/registered.ts`: the copy, and the comparison in `draftProblems`.
- `src/engine/report.ts`: `autonomyFrom` puts the text on the criterion's verification entry.
- `src/cli/format.ts`: the owner's text and the tool sentences in `vigivela report` and `vigivela status`, and the owner's text in `vigivela checks`.
- `kb/wiki/decisions/command-checks.md` and `kb/wiki/contracts/order-and-report.md`: the new field, and that a draft compares it.
- `src/project/checks-file.ts:55-56` and the message at L63: say what the code does (only the secrets directory of `.vigivela` is kept from executors), so that no reader takes the checks file for walled off.
- `src/executor/brief.ts` and the adapters: no change; a test guards that they leave the text out.

## 6. Sentences of `docs/` (for the owner's agreement)

- `docs/vigivela-implementation-spec.md:263`, after "and `hidden` paths (files that only the check's own command reads and no model is given; see "What stage 5 built")", add: ", and an optional `doesNotCover`: what passing the check does not show, in the owner's words. It is frozen with the revision as the command is, shown beside the criterion in `status` and the report, and given to no model."
- The same paragraph, at its end, add: "For a tool criterion, `status` and the report add a fixed sentence on what that kind of tool check does not show."
- `docs/vigivela-implementation-spec.md:265`, in "(its command, time limit, `unstable`, paths or, for a standing check, its wording)", read "(its command, time limit, `unstable`, paths, what it does not cover or, for a standing check, its wording)".
- `docs/vigivela-implementation-spec.md:92`, after "and for each criterion of the final revision what its verdict rests on (`tool`, `command`, `evaluator`, `person` or `none`)", add: ", with the owner's `doesNotCover` for a command criterion that has one".

## 7. Tests: red first, the cheapest level that shows each

- **Unit, `test/unit/checks-file.test.ts`:**
  - the key is accepted and trimmed (red first);
  - a non-string, an empty string and one over the cap are refused (red first);
  - a file without the key has the same digest as before. This is a tripwire: it is green before the change too.
- **Unit, the test of `src/engine/registered.ts`:**
  - the copy into `CommandCheck`;
  - a draft whose criterion lacks the text, or carries a changed one, gets `checks_changed`.
- **Unit, `test/unit/format.test.ts`:**
  - each tool sentence appears beside its criterion in the readable status and report;
  - the owner's text appears beside its criterion;
  - the `--json` record is unchanged.
- **Unit, the brief.** A tripwire, green before the change, since the field does not exist yet:
  - a planted word in `doesNotCover` is in no rendered request: `agreementSection`, `checksSection`, the evaluator's, arbiter's and resolver's requests, Claude Code's prompts, the model API's messages, Codex's text and the body the OpenAI client sends (`src/executor/openai-responses.ts`). A reading on 2026-12-22 found no request that serializes a work order or a check whole, but it read the model API and Claude Code adapters only at their call sites, so this test is the guard;
  - one case with a hidden check.

  Show that it can fail: print the field in one renderer, watch the test go red, and restore the renderer.
- **Drill:** extend one existing drill that closes an order with a command criterion (`drill-command-check`), so that the stored report carries the text. Add no new drill file.
- **Upgrade:** a stored check set and a stored report from before the field read as before.
- **The shape.** No contract test exists for `CommandCheck` or `DeliveryReport` (`test/contract` holds none). The new field's shape is pinned at unit level, by the parser test and the report's verification entry, as `JournalView` and `OrderCallsView` are pinned in drills. This departs from the plan's "a contract test", which assumed one existed.

## 8. Not in this item

- Saying in the report which verdicts rest on reading alone (evaluator-only). The `verification` line already says `evaluator`.
- Any use of the text by a judging role.
- B1's process score.
