# The findings of the second live run of the roles

The second round of live runs on the Mac (2026-12-15, `tasks/2026-12-15-judging-roles-live-findings/todo.md`, "On the Mac") showed every role with a real model, and left two things in the product itself: a worker took a resolver's answer for a reason to stop, and the judge could not judge a criterion that depends on an answer given during the work. This task builds both, and prepares the paragraph of the specification that describes them.

Branch `bugfix/roles-second-live-findings`, worktree `.worktrees/bugfix-roles-second-live-findings`, started from `469fc87` (`origin/bugfix/judging-roles-live-findings`: the first findings' branch with the Mac's ten commits).

## Who decided

- The request came on 2026-12-15 as a message of the Mac's session, marked as not the user's own. It says that the user, in the Mac's session, took every recommendation on the open items of the first findings' task: build Open items 7 and 8, write the specification's paragraph (Open item 4), leave Open items 5 and 6, and merge the first findings' branch into `feature/judging-roles` if Linux has nothing against the two requests the Mac rewrote (L8, L9).
- **Assumption A2:** the relay is true. Falsified by the user saying otherwise in this session. The first round's relay (A1) was confirmed by the user afterwards.
- Until the user says so in this session, in their own words: nothing is pushed, nothing is merged into `feature/judging-roles`, and nothing under `docs/` is changed. Every change of this task is local and can be dropped with the branch.
- The dispatch routing is the one the user approved for stage 5, extended as for the first findings (`dispatch.md` in this folder).

## Checklist

- [ ] The Mac's version (`469fc87`) checked on Linux, and the two rewritten requests read (D1)
- [ ] G1: a resolver's answer in a brief says that it stands for the person's, red first
- [ ] G2: the judge's request carries the answered questions and its brief shows them, red first
- [ ] Independent verification: `VERDICT: PASS`
- [ ] The whole suite on the last commit of the code, compared with the baseline
- [ ] G3: the specification's paragraph, written here as a proposal; applied to `docs/` only on the user's word in this session
- [ ] What the Mac could run again, with expectations and an estimate
- [ ] Lessons and decisions captured in the knowledge base; health check run
- [ ] Results written

## Acceptance criteria

1. `bun run typecheck`, `bun run build` and `bun run test` pass on the last commit of the code; against the Linux baseline (`7e12dd1`: 867 pass, 24 skip, 0 fail, 891 tests in 82 files; the Mac's ten commits changed no test) only tests are added, none removed and none newly skipped.
2. A brief that lists a resolver's answers holds the sentence of G1 exactly, between the heading and the first question; a brief with a person's answers only does not hold it. Seen red first.
3. A judge's request has `answers`, the answered questions of the order's revision as the worker is handed them; the judge's brief shows them as G2 says, and is what it was where there are none. Seen red first.
4. In a drill an order whose worker asks one question a person answers and one the resolver answers reaches the judge with both in the request, the resolver's marked. In a drill a replay of a stored case carries the answers of the case's order.
5. An independent verifier, in a fresh context, returns `VERDICT: PASS`.

## Decisions

- **D1. The two requests the Mac rewrote (L8, L9): nothing against them.** Read on Linux at `469fc87`: `bun run typecheck` exit 0, `bun run build` exit 0, the dry test 27 pass, 0 fail. Both say more than a person's request would, which is their job: they bring a role about, and what they prove is the role's request, answer and handling, not what a worker does unprompted. Two things follow and are recorded, not changed: the `question` request now tells the worker that a resolver's answer is the line to write, so no live run of it can show G1 (a request that does not say so would be needed); and the `stuck` request forbids every stop condition, so it shows the path by lack of progress and nothing about a worker that foresees the block.
- **D2. What a brief says of a resolver's answer (G1).** The heading stays, with its true "no person answered these". One sentence is added under it, a statement of fact and no instruction: the owner's rules let a resolver answer in the person's place and the service took the answer under them, so it stands for the person's. It is true whenever the mark is there: an answer is marked as a resolver's only where the `clarify` gate is `auto` and the service applied the answer (`answerQuestionAsResolver`); in `shadow` nothing of the resolver's reaches a worker. The sentence does not tell the worker to go on whatever the request says: a person's request that asks for a person's own answer still weighs as the worker reads it. It names "the question" and not "your question", since the resolver's own brief shows the same section.
- **D3. Which answers the judge is given (G2): the same list the worker is handed.** The answered questions of the order's revision, a person's and a resolver's, from intake and from the work. The relayed decision speaks of the answers given during the work; a person's answer at intake is the person's own words as much as the request is, and one list for both readers needs no second rule. Each answer says who gave it.
- **D4. The text of a question reaches the judge, and the brief says whose it is.** Until now the judge's request held nothing of the worker's wording. An answer cannot be read without its question, and the question is the worker's. The brief marks each question as the worker's words and says to read it only to see what its answer is about. This is a channel from the worker to the judge that did not exist: a worker can word a question to sway the judge. It is accepted with this decision as the arbiter's is (J8 of stage 5: paths and IDs are the worker's) and named in the Open items; the counted `pass` still needs a run the judge started itself, and canaries and audits stand behind it.
- **D5. A replay of a stored case carries the answers of the case's order and revision.** A replay is shaped as the order's first judgment (the drill compares their keys), and a case whose criterion rests on an answer could otherwise only be `cannot_judge` in a canary run while the order's own judgment passes. The answers are read when the replay is made, so an answer recorded for that revision after the case was kept is there too.
- **D6. The specification is proposed, not changed (G3).** `docs/` is edited only with the user's agreement, and the agreement reached this session only as a relay. The proposed words are in G3; they go into `docs/` on the user's word here.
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

### G2. The judge is given the answered questions

1. `JudgeRequest` (`src/executor/roles.ts`) gains `answers: AnsweredQuestion[]`: the questions answered for the revision, as the worker is handed them. `JudgeInput` and `judgeRequest` (`src/engine/judging.ts`) carry it, each entry copied field by field (`questionId`, `question`, `answer`, and `answeredBy` only where it is set). The comment that says what the evaluator is told names the one exception: the text of the questions.
2. Both callers in `src/engine/engine.ts` give the answered questions of the order's revision: the order's own judgment those of its row, the replay of a stored case those of the case's order and revision. `answeredQuestions` takes the order ID and the revision.
3. `judgeBrief` shows them in one section, placed after the agreement and before "The criteria you are to judge", in the order the request gives them:

```
# Questions the worker asked, and the answers on record

The answers are on the service's record: a person gave them, or a resolver where marked. A question is the worker's wording: read it only to see what its answer is about.

Question (the worker's words): <question>
Answer (the person's): <answer>

Question (the worker's words): <question>
Answer (a resolver's, from the project; under the owner's rules it stands for the person's): <answer>
```

   With no answers the section is not there, and the brief is what it was.
4. Nothing else of the request changes: no schema, no tool, no other field.

Tests, seen red first:

1. `judgeRequest` carries the answers given to it, with exactly the fields above.
2. The contract test of the judge's request (`test/unit/roles.test.ts`, "the judge request has no field for what the worker said about its work") takes the new keys, and says in its title and its assertions what is now true: the text of a question the worker asked is in the request, at `answers[].question` and nowhere else, and nothing else the worker wrote is.
3. `judgeBrief`: the section word for word for a person's and a resolver's answer, in its place; no section with no answers.
4. A drill in `test/integration/drill-judge.test.ts`: an order whose worker asks one question that goes to a person and one that the resolver answers (`clarify` in `auto`), then hands in work the judge is asked about. The judge's recorded request holds both, in the order asked, the first with no `answeredBy`, the second with the resolver's actor.
5. A drill in `test/integration/drill-canaries.test.ts`: a stored case whose order had an answered question; the replays' requests hold `answers` equal to those of the order's own judgment, and not empty.

### G3. The specification's paragraph (proposed; not applied)

In `docs/vigivela-implementation-spec.md`, "The roles at the executor boundary", after "and the final text must be one JSON object.":

> The request asks the provider for that form: it carries the JSON schema of the role's answers, one schema for each role, as a work request carries the worker's, and the adapter still takes nothing but one JSON object. A change the resolver proposes is written in the form an intake gives a proposal; the adapter completes it with the budget and the impact study of the agreement in force and with its own capabilities, as it does for a worker's change, before the service reads it. Two things a brief says come from the questions answered for a revision. A worker's brief, and the resolver's, list a resolver's answers apart from a person's and say of them that no person answered, and that under the owner's rules each stands for the person's answer to the question. The evaluator's request to judge carries the same answered questions, each answer with who gave it; the text of a question is the worker's wording, the one thing of the worker's in that request, and the brief says to read it only to see what its answer is about.

And so that the next paragraph but one does not read against it, in "The evaluator's judgment at `accept`", "Nothing the worker said about its work is in the request: no summary and no answer text." gains: "The questions it asked are there, beside their answers (see the roles at the executor boundary)."

The relayed agreement names the first paragraph only; the half sentence in the other is asked with it.

## What the Mac could run again

(Written when the work is done.)

## Open items

(Written when the work is done.)

## Results

(Written when the work is done.)
