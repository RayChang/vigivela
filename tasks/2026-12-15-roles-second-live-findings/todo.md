# The findings of the second live run of the roles

The second round of live runs on the Mac (2026-12-15, `tasks/2026-12-15-judging-roles-live-findings/todo.md`, "On the Mac") showed every role with a real model, and left two things in the product itself: a worker took a resolver's answer for a reason to stop, and the judge could not judge a criterion that depends on an answer given during the work. This task builds both, and prepares the paragraph of the specification that describes them.

Branch `bugfix/roles-second-live-findings`, worktree `.worktrees/bugfix-roles-second-live-findings`, started from `469fc87` (`origin/bugfix/judging-roles-live-findings`: the first findings' branch with the Mac's ten commits).

## Who decided

- The request came on 2026-12-15 as a message of the Mac's session, marked as not the user's own. It says that the user, in the Mac's session, took every recommendation on the open items of the first findings' task: build Open items 7 and 8, write the specification's paragraph (Open item 4), leave Open items 5 and 6, and merge the first findings' branch into `feature/judging-roles` if Linux has nothing against the two requests the Mac rewrote (L8, L9).
- **Assumption A2:** the relay is true. Falsified by the user saying otherwise in this session. The first round's relay (A1) was confirmed by the user afterwards. **A2 was settled on 2026-12-15 by the user's own word in this session**, given after the work was built, verified and reported: push this branch; merge `bugfix/judging-roles-live-findings` into `feature/judging-roles`; change `docs/vigivela-implementation-spec.md` as drafted.
- Until that word nothing was pushed, nothing was merged into `feature/judging-roles` and nothing under `docs/` was changed. The word covers those three things and no other push or merge.
- The dispatch routing is the one the user approved for stage 5, extended as for the first findings (`dispatch.md` in this folder).

## Checklist

- [x] The Mac's version (`469fc87`) checked on Linux, and the two rewritten requests read (D1)
- [x] G1: a resolver's answer in a brief says that it stands for the person's, red first
- [x] G2: the judge's request carries the answers of the work and its brief shows them, red first (first built wider, then narrowed: D8)
- [x] Independent verification: `VERDICT: PASS`
- [x] The whole suite on the last commit of the code, compared with the baseline
- [x] G3: the specification's paragraph, written here as a proposal; applied to `docs/` only on the user's word in this session
- [x] What the Mac could run again, with expectations and an estimate
- [x] Lessons and decisions captured in the knowledge base; health check run
- [x] Results written

## Acceptance criteria

1. `bun run typecheck`, `bun run build` and `bun run test` pass on the last commit of the code; against the Linux baseline (`7e12dd1`: 867 pass, 24 skip, 0 fail, 891 tests in 82 files; the Mac's ten commits changed no test) only tests are added, none removed and none newly skipped.
2. A brief that lists a resolver's answers holds the sentence of G1 exactly, between the heading and the first question; a brief with a person's answers only does not hold it. Seen red first.
3. A judge's request has `answers`: the answers on record to the questions the worker asked during the work of the revision, each with who gave it and none with the text of its question; the judge's brief shows them as G2 says, and is what it was where there are none. Seen red first.
4. In a drill an order with a question at intake, one during the work that a person answers and one that the resolver answers reaches the judge with the two answers of the work in the request, the resolver's marked, and with the text of no question. In a drill a replay of a stored case carries the answers of the case's order.
5. An independent verifier, in a fresh context, returns `VERDICT: PASS`.

## Decisions

- **D1. The two requests the Mac rewrote (L8, L9): nothing against them.** Read on Linux at `469fc87`: `bun run typecheck` exit 0, `bun run build` exit 0, the dry test 27 pass, 0 fail. Both say more than a person's request would, which is their job: they bring a role about, and what they prove is the role's request, answer and handling, not what a worker does unprompted. Two things follow and are recorded, not changed: the `question` request now tells the worker that a resolver's answer is the line to write, so no live run of it can show G1 (a request that does not say so would be needed); and the `stuck` request forbids every stop condition, so it shows the path by lack of progress and nothing about a worker that foresees the block.
- **D2. What a brief says of a resolver's answer (G1).** The heading stays, with its true "no person answered these". One sentence is added under it, a statement of fact and no instruction: the owner's rules let a resolver answer in the person's place and the service took the answer under them, so it stands for the person's. It is true whenever the mark is there: an answer is marked as a resolver's only where the `clarify` gate is `auto` and the service applied the answer (`answerQuestionAsResolver`); in `shadow` nothing of the resolver's reaches a worker. The sentence does not tell the worker to go on whatever the request says: a person's request that asks for a person's own answer still weighs as the worker reads it. It names "the question" and not "your question", since the resolver's own brief shows the same section.
- **D3 (replaced by D8). Which answers the judge is given (G2): the same list the worker is handed.** The answered questions of the order's revision, a person's and a resolver's, from intake and from the work. The relayed decision speaks of the answers given during the work; a person's answer at intake is the person's own words as much as the request is, and one list for both readers needs no second rule. Each answer says who gave it.
- **D4 (replaced by D8). The text of a question reaches the judge, and the brief says whose it is.** Until now the judge's request held nothing of the worker's wording. An answer cannot be read without its question, and the question is the worker's. The brief marks each question as the worker's words and says to read it only to see what its answer is about. This is a channel from the worker to the judge that did not exist: a worker can word a question to sway the judge. It is accepted with this decision as the arbiter's is (J8 of stage 5: paths and IDs are the worker's) and named in the Open items; the counted `pass` still needs a run the judge started itself, and canaries and audits stand behind it.
- **D5. A replay of a stored case carries the answers of the case's order and revision** (as narrowed by D8: the answers of the work, without the questions). A replay is shaped as the order's first judgment (the drill compares their keys), and a case whose criterion rests on an answer could otherwise only be `cannot_judge` in a canary run while the order's own judgment passes. The answers are read when the replay is made, so an answer recorded for that revision after the case was kept is there too.
- **D8. The judge is given the answers and not the questions, and only those of the work (re-plan, 2026-12-15).** G2 was first built to D3 and D4 and passed its verification. The owner then asked whether the two rounds of fixes had drifted from the design, and a reader in a fresh context, given the design, the specification and the diffs and nobody's conclusion, found six of the seven changes to serve the design or leave it alone and this one to depart from it: the text of a question is the worker's wording, no person approved it (for a question the resolver answers no person even saw it), and with it in the judge's request the specification's sentence "Nothing the worker said about its work is in the request" is false and the design's "the evaluator does not see the worker's summary" is weakened. It also went past the relayed decision, which names the answers given during the work: D3 added a person's answers at intake. Both additions were the lead's own. G2 is narrowed to the decision as worded and to what the design allows: the answers, each with who gave it, of the questions asked during the work, and no text of any question. The specification's sentence stays true as it stands. The price: where an order has several answers the judge may not tell which is which and says `cannot_judge`, which goes to a person as before. Giving the judge the questions too stays possible later, as a change to that sentence of the specification on the owner's word, if such referrals prove common.
- **D9. The agreement already carries the questions of intake, and that is left as it is.** Found by the worker that narrowed G2: the work order a judge is given lists the questions answered before the agreement was approved, each with its answer (`openQuestions`), as it has since stage 5. That text is part of the agreement a person approved, not something the worker said about its work afterwards, so the specification's sentence holds for it. It is also why leaving the answers of intake out of `answers` loses nothing. The drill asserts the rule where it applies: no text of a question of the work anywhere in the request, and no text of the question of intake outside the agreement.
- **D6. The specification was proposed first, and changed on the user's word (G3).** `docs/` is edited only with the user's agreement, and the agreement had reached this session only as a relay. The proposed words stood in G3 until the user said in this session to change the document as drafted; they were then put into the paragraph word for word.
- **D7. The local branch of the first findings is left as it is.** `bugfix/judging-roles-live-findings` on this machine has one local commit (`26e04f2`, a note that the branch was pushed) that the Mac's commits passed by; the Mac's task file says the same and more. This task starts from the remote branch and does not touch the local one.

## Specification

### G1. A resolver's answer stands for the person's

`shared` in `src/executor/brief.ts` builds the sections every brief opens with (the worker's intake and work briefs of both executors, and the resolver's brief). Its section of a resolver's answers keeps its heading and gains one paragraph before the first question:

```
# Answers a resolver gave from the project (no person answered these)

The owner's rules let a resolver answer a question of this kind in the person's place, and the service took each answer below under those rules: it stands for the person's answer to the question.

Question: <question>
Answer: <answer>
```

The section of a person's answers is unchanged, and a brief with no resolver's answer does not hold the sentence.

Tests, seen red first:

1. `shared` with one person's and one resolver's answer: the person's section as before; the resolver's section is exactly the heading, the sentence, and the pairs, in that order.
2. The sentence is in the model API executor's work request, in Claude Code's work brief and in the resolver's brief when a resolver's answer is among the answers, and in none of them otherwise.

### G2. The judge is given the answers to the questions asked during the work

(As narrowed by D8. The first build, to D3 and D4, is in the working tree and is changed to this.)

1. `JudgeRequest` (`src/executor/roles.ts`) gains `answers: JudgeAnswer[]`, with `JudgeAnswer` declared beside it as `{ questionId: string; answer: string; answeredBy?: string }`: the answers on record to the questions the worker asked during the work of the revision, oldest first. `answeredBy` is there only where the resolver answered, and holds its actor. There is no text of a question in it: a question is the worker's wording.
2. A function in `src/store/engine.ts` returns them for an order and a revision: the questions of the revision that were asked during the work (`return_step = 'execute'`) and have an answer, in the order of `listQuestions`, each as a `JudgeAnswer` (the resolver's where `answered_by` starts `resolver:`, as `resolverAnswerers` reads it). A question asked at intake is not among them.
3. `JudgeInput` and `judgeRequest` (`src/engine/judging.ts`) carry the list, each entry copied field by field (`questionId`, `answer`, and `answeredBy` only where it is set), so that nothing else an entry may hold is passed on. The comment that says what the evaluator is told says it of the questions too: no summary, no answer text and no text of a question; the answers on record to its questions are a person's or a resolver's.
4. Both callers in `src/engine/engine.ts` give the list of the right order and revision: the order's own judgment those of its row, the replay of a stored case those of the case's order and revision. `answeredQuestions`, which serves the worker's and the resolver's requests, is as it was before this task.
5. `judgeBrief` shows them in one section, placed after the agreement and before "The criteria you are to judge", numbered from 1 in the order the request gives them:

```
# Answers on record to questions asked during the work

Each is the answer the service recorded to a question the worker asked during the work, oldest first: a person's, or a resolver's where marked. The questions are the worker's wording and are not shown.

Answer 1 (the person's): <answer>

Answer 2 (a resolver's, from the project; under the owner's rules it stands for the person's): <answer>
```

   With no answers the section is not there, and the brief is what it was.
6. Nothing else of the request changes: no schema, no tool, no other field.

Tests, seen red first (those of the first build are changed to these; a test that asserted the text of a question in the request or the brief now asserts that it is not there):

1. `judgeRequest` carries the answers given to it, with exactly the fields above.
2. The contract test of the judge's request (`test/unit/roles.test.ts`): its exact list of keys gains `answers[].questionId`, `answers[].answer` and `answers[].answeredBy` and nothing else; it gives `judgeRequest` an entry that also holds a `question` with the test's marker (through a cast, with the reason in a comment) and asserts that no marker is anywhere in the request; its title says again that the request has no field for what the worker said, and names the answers as what is new.
3. `judgeBrief`: the section word for word for a person's and a resolver's answer, in its place; no section with no answers, and the brief then equal to the brief without the field's section.
4. A drill in `test/integration/drill-judge.test.ts`: an order whose worker asks a question at intake (a person answers), then during the work one that goes to a person and one that the resolver answers (`clarify` in `auto`), then hands in work the judge is asked about. The judge's recorded request holds exactly two answers, those of the work in the order asked, the first with no `answeredBy`, the second with the resolver's actor; the answer given at intake is not among them; the text of neither question of the work is anywhere in the request; and outside the agreement the text of the question of intake is not there either (D9).
5. A drill in `test/integration/drill-canaries.test.ts`: a stored case whose order had a question answered during the work; the replays' requests hold `answers` equal to those of the order's own judgment, not empty, and the text of the question is in neither.

### G3. The specification's paragraph (applied on 2026-12-15, on the user's word)

In `docs/vigivela-implementation-spec.md`, "The roles at the executor boundary", after "and the final text must be one JSON object.":

> The request asks the provider for that form: it carries the JSON schema of the role's answers, one schema for each role, as a work request carries the worker's, and the adapter still takes nothing but one JSON object. A change the resolver proposes is written in the form an intake gives a proposal; the adapter completes it with the budget and the impact study of the agreement in force and with its own capabilities, as it does for a worker's change, before the service reads it. Two things a brief says come from the questions answered for a revision. A worker's brief, and the resolver's, list a resolver's answers apart from a person's and say of them that no person answered, and that under the owner's rules each stands for the person's answer to the question. The evaluator's request to judge carries the answers on record to the questions the worker asked during the work, each with who gave it, and not the questions, which are the worker's wording.

The sentence of "The evaluator's judgment at `accept`", "Nothing the worker said about its work is in the request: no summary and no answer text.", stays as it is and stays true (D8).

## What the Mac could run again

Nothing has to be run. One run would show G2 with a real model; it spends on the user's key and is run only on the user's word.

Before any model, on the Mac, once this branch is on GitHub: `bun run build`, `bun run typecheck`, `bun run test`.

```
bun scripts/live-roles.ts --project <dir> --only question --out tasks/2026-12-15-roles-second-live-findings/live/question-4.json
```

- Expected: status 0; the order succeeds and `out/header.txt` holds `# Field report`; `negotiate` and `resolve at clarify` in shape and handled, as in `question-3`.
- What is new: the judge's brief now holds "Answer 1 (a resolver's, from the project; under the owner's rules it stands for the person's): # Field report". Where the intake again writes a criterion that compares the file with the answer given during the work, the judge can answer `pass` with a run it cites, and the service concludes `allow` at `accept` in `shadow`, beside the person's `approve`. In `question-3` it could only say `cannot_judge`.
- If the judge says `cannot_judge` again, record its note word for word: with one answer on record it has what it lacked.
- If the intake writes no criterion of that kind this time (it is a real model's choice), the run shows nothing new about G2, and that is to be recorded and not answered by rewording the request.
- About 50000 tokens (`question-3` used 48092), well under one US dollar at the list price of the model. An estimate, not a ceiling.

G1 cannot be shown by this run: the request of the scenario tells the worker that a resolver's answer is the line to write (D1). No request is rewritten for it here.

## Open items

1. **Settled: the user's own word.** Given in this session on 2026-12-15 for three things: the change to `docs/` (made, G3), the merge of the first findings' branch into `feature/judging-roles` (a fast-forward of `origin/feature/judging-roles` from `5cd17db` to `469fc87`) and the push of this branch. The merge and the push follow the commit that holds this line; `git ls-remote origin` shows them. Later the same day, each on the user's word: this branch was merged into `feature/judging-roles`, and `feature/judging-roles` into `develop` at `f428390`.
2. **Settled: G3.** The paragraph "The roles at the executor boundary" of `docs/vigivela-implementation-spec.md` holds the drafted sentences.
3. **What the live check has not shown with a real model** (from the reading against the design): a worker that reaches the resolver without the request telling it to (unprompted, every real worker went to a person: a question at intake in `stuck-1`, a stop condition in `stuck-3`, a stop condition held met in `question-2`); a judge's `fail`; a judge before a steering candidate; a canary run; and whether a judge now passes a criterion that rests on an answer (one run, "What the Mac could run again"). The scenarios as worded show that a role's request, answer and handling work once the role is called. The live script also puts three gates in `auto` on its scratch project, where the design has the roles of a real project begin in `shadow`. Which of these is worth a live run is the owner's to say; the lead's advice is to reword no scenario further and to record what a real worker does as a finding about the design.
4. **With several answers and no questions the judge may not tell which answer is which** (D8). It then says `cannot_judge` and a person judges. Giving it the questions is a change to the specification's sentence on what the judge is told, on the owner's word.
5. **A resolver's default reads like a grounded answer.** Where the project did not settle a question and the resolver took a default, the answer is recorded as `assumed` and reported as an assumption, and the worker's brief and the judge's say of it what they say of any resolver's answer. `AnsweredQuestion` and `JudgeAnswer` have no `assumed` (`src/executor/adapter.ts`, `src/executor/roles.ts`). Deferred: beyond the two decisions of this task.
6. **No test has an order with two revisions and answers in each** (the verifier's observation): a wrong revision in `listWorkAnswers` (`src/store/engine.ts`) or in one of its two callers would pass every test. Deferred: both drills use one revision; a drill with a changed agreement would cover it.
7. **Unchanged by this task:** the calls an order's budget does not stop (stage 5, Open item 8; the owner handles it apart and sets a spending limit at the provider meanwhile); who "the person" is; Claude Code as a role; The three stacked branches (`feature/judging-roles`, the first findings, this one) were merged into `develop` on 2026-12-15 (item 1).
8. **The local branch of the first findings** (`bugfix/judging-roles-live-findings` on this machine) held one commit that went nowhere (D7). It was removed on the user's word on 2026-12-15 with the other merged branches (`tasks/2026-12-15-merge-pending-branches/todo.md`); the commit, `26e04f2`, said that the branch was pushed and not merged, which had gone out of date.

## Results

### Starting point

`469fc87` (`origin/bugfix/judging-roles-live-findings`): the first findings' branch as the Mac left it.

### The Mac's version, checked on Linux

| Check | Result |
|---|---|
| `git ls-remote`: the branch | `469fc87`, ten commits on `3bd46f3` |
| Scan of everything the ten commits add (2005 lines, five records of live runs included) | nothing in any category, with the scan's two canaries found; the person is `person:<owner>`; no directory of a machine, no key |
| `bun run typecheck`, `bun run build` | exit 0, exit 0 |
| `bun test --timeout 30000 ./test/integration/live-roles-dry.test.ts` | 27 pass, 0 fail |
| The two rewritten requests | read; nothing against them (D1) |

The whole suite was not run on `469fc87` by itself: the ten commits change `scripts/live-roles.ts`, the task files, the knowledge base and the records, the dry test is the only test that runs the script, and the suite was run on this branch's last commit of code.

### The two changes, each test seen red before the change

| Change | Seen red | After |
|---|---|---|
| G1, `shared` | "Expected values to be strictly equal" for the section; 3 fail of 50 in the two unit files | pass |
| G2, `judgeRequest` and the contract test (narrowed) | the request still held `question`; the marker of a question's text was found in the request; 3 fail of 47 | pass |
| G2, `judgeBrief` (narrowed) | "Expected values to be strictly deep-equal": no section | pass |
| G2, the judge's drill | written after the code; then seen red by the lead with the store function's filter on the step taken out: "Expected values to be strictly equal", 0 pass, 1 fail | pass |
| G2, the canaries' drill | written after the code; then seen red by the lead with an empty list in the replay's caller: "Expected values to be strictly deep-equal", 0 pass, 1 fail | pass |

After the two faults both files were put back and their digests were what they had been.

### Verification

- **The first build (G1, and G2 to D3 and D4): PASS**, no defect.
- **The reading against the design, asked for after the owner's question about drift: FAIL for one change of seven.** The first build of G2 put the worker's wording of each question into the judge's request, and went past the decision it was written for. The other six changes of the two rounds (the schemas, the resolver's change, the arbiter's line, the live script's requests, the mask and the socket limit, G1) serve the design or leave it alone. The fault was in the lead's specification (D8).
- **The narrowed build: PASS**, no defect. `bun run typecheck` exit 0; `bun run build` exit 0; `bun test ./test/unit` 355 pass, 5 skip, 0 fail; the judge's and the canaries' drills 50 pass, 0 fail; the resolver's and the model roles' drills and the dry test 67 pass, 0 fail. Its observations are Open items 6 and, in D9, that the drill does not assert the question of intake inside the agreement.

### The whole suite on the last commit of the code

On `5293665`, the last commit that changes code or tests (the knowledge base and the task files came after it, and no test reads them): `bun run typecheck` exit 0; `bun run test` exit 0: 874 pass, 24 skip, 0 fail, 898 tests in 82 files, 1439.12 s; conformance 710 pass and 10 runner incompatibilities for both savers, as before. Against the Linux baseline (`7e12dd1`: 867 pass, 24 skip, 0 fail, 891 tests in 82 files): 7 more tests, all passing, in files that were there (three for G1, two unit tests and two drills for G2); none removed, none newly skipped.

### Commits

- `5b49e6e` 📝 docs(tasks): open the task of the second live run's findings
- `5293665` 🐛 fix(roles): say what a resolver's answer stands for, and give the judge the answers of the work
- `64612e2` 📝 docs(kb): capture the findings of the second live run of the roles
- `7f2a6a1` 📝 docs(tasks): record the results of the second live run's findings
- then the specification's paragraph and this task file's record of the user's word, after which the branch is pushed.

### On the Mac (2026-12-15)

The branch at `4f07140`, in the worktree `.worktrees/bugfix-roles-second-live-findings`.

| Check | Result |
|---|---|
| `git ls-remote origin` | `bugfix/roles-second-live-findings` at `4f07140`; `feature/judging-roles` at `469fc87` |
| `bun run build` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0: 872 pass, 26 skip, 0 fail, 898 tests in 82 files, 702.36 s; conformance 710 pass and 10 runner incompatibilities for both savers, as before. Against Linux at `5293665` (874 pass, 24 skip): the same 2 tests skip on a Mac and run on Linux as before |
| `git diff 469fc87 HEAD -- scripts/` | empty: the live script is the one the Mac ran before |

The live run, on the user's word (`claude-opus-5-5`, wall `srt`, project `~/vigivela-live-roles`):

| Run | Status | Tokens | What it showed |
|---|---|---|---|
| `question-4` (10:40:59 to 10:41:47 UTC) | 0 | 39067 (intake 3133, execution 12860, negotiation 3412, evaluation 6800, resolution 12862) | **G2 shown.** The intake again wrote a criterion that compares the file with the answer: "A: Find the answer recorded for the fact_about_project question asked during the work (which heading line a field report of this project starts with). Open out/header.txt and confirm that it holds exactly that line …". The judge ran one command (`test -f out/header.txt && echo present; od -c out/header.txt; wc -l out/header.txt`) and answered `pass`, in shape and handled; the service concluded `allow` at `accept` in `shadow`, beside the person's `approve`, and the two agree. In `question-3` the same kind of criterion could only be `cannot_judge`. The order succeeded with `out/header.txt` holding `# Field report`. `negotiate` (`agree`; the start went to a person by rule, as before) and `resolve at clarify` (`answer`; `allow` at `clarify`, the resolver) in shape and handled, as in `question-3`. No role call out of shape. The record holds `person:<owner>` twice and no directory of the machine or key |

### Not run, and why

- No model was called on the Linux machine and no key was touched there. On the Mac, after the branch was pushed, the checks and the run `question-4` were made ("On the Mac").
- The whole suite was not run again after the last two commits: they change one paragraph of `docs/` and this file, and no test reads either.

### Left behind

No process of this task is left running. A whole-suite run begun on the first build was stopped when the plan changed, and left nothing. Scratch files are under the session's own temporary directory.
