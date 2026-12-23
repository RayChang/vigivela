# Vigivela

Vigivela lets a person place an order with a coding agent and get the result without staying in the loop.

## Language

**Order**:
What a person asks for, with the agreement on how it will be known to be done.
_Avoid_: Task, ticket, job

**Coding agent**:
The program that does the work of an order, such as Claude Code or Codex CLI. It is Vigivela's partner, never its rival.
_Avoid_: Model, worker

**Harness**:
What a coding agent brings with it: its own instructions, its tools, and its way of working in turns.
_Avoid_: System prompt (one part of it), context

**Context**:
What the owner and the project wrote for the agent to know: rules, skills and knowledge.
_Avoid_: Harness, prompt

**Acceptance**:
Finding out whether the result does what the order asked, by something other than the word of the agent that did the work.
_Avoid_: Review, testing

**Unconfirmed point**:
Something the order asked for that acceptance could not show to be right or wrong. It is delivered and named as such.
_Avoid_: Passed, done, failed

**Evolution**:
A project being served more exactly as more of its orders are done, because what earlier orders taught is used in later ones.
_Avoid_: Learning, training, improvement

**Delivery**:
The result of an order, handed over for the owner to take in. It is not yet part of the project.
_Avoid_: Release, merge

**DeliveryReport**:
The record an order closes with: what was asked, what was done, what was shown and what was not.
_Avoid_: Summary, log

**Lesson**:
What one or more orders taught about a project, kept so that later orders use it.
_Avoid_: Memory, note, rule (a lesson may become one)
