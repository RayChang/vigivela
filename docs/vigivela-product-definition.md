# Vigivela product definition — discussion draft

Vigivela is a CLI tool for managing work within a project. A user can submit a request, leave the conversation, and later use the work order ID to check progress, answer a question, or retrieve the result. The first version can operate entirely through the CLI. A coding agent plugin provides another way to access the same orders.

## 1. Four core functions

| Function | Responsibility |
|---|---|
| **Intake and clarification** | Use the request and project background to understand the goal. Ask about missing details that affect the result. Record what the user wants, what actions they authorize, and how they will know the work is complete. |
| **Execution and adjustment** | Carry out the agreed work using the configured tools, skills, and executor. Record progress. Use tool results to adjust the next step, and ask the user when a decision would change the agreed scope. |
| **Acceptance and delivery** | Check the actual result against the work order. Deliver the artifacts and a report showing what was checked, which criteria passed, and what remains unresolved. |
| **Outcome observation** | Compare orders of similar kind and difficulty. Measure execution and adjustment accuracy by the need for human corrections or rework. Measure acceptance accuracy by missed defects and valid results wrongly rejected. Check completeness at first delivery against agreed requirements. Compare total tokens including retries at equivalent quality, aiming to use fewer. When requested, track project impact from a starting point at intake through follow-up after closure. |

## 2. Project initialization

After setting up the machine once with `vigivela setup` (sandbox, AI and who pays), the user runs `vigivela init` in a project directory. Vigivela registers the project in its database and identifies the skills and knowledge sources available to it.

A **skill** describes how work can be done. The **project knowledge base** supplies context and project-specific rules. The **work order** records what this particular request must deliver. Vigivela uses all three when appropriate, including during intake so the user can avoid repeating information the project already supplies.

The recommended behavior is to show the user what initialization discovered and let them confirm or correct it. Running `init` again in the same directory should update the existing registration.

## 3. Model access, coding agents, and the plugin

The user configures execution through the CLI. Vigivela can access a model through an API key or use an installed coding agent such as Claude Code or Codex CLI. The recommended settings distinguish the connections available on the machine from the execution method selected for each project.

A coding agent can participate in either direction:

- **Vigivela calls the coding agent.** The background engine can launch a supported agent in non-interactive mode, give it a task, and collect its result. The user can close the conversation after submitting the order. This execution path can also start from the Vigivela CLI without an interactive agent session.
- **The coding agent calls Vigivela.** A plugin lets the user create an order, check its status, answer questions, and retrieve results from inside the agent. The plugin and CLI operate on the same project and order ID.

If the selected executor becomes unavailable, the recommended behavior is to record the reason. Switching to another billing method, such as a paid API, requires user authorization.

## 4. Background engine and database

The background engine manages orders and records progress independently of the interface used to submit them. The database stores projects, work orders, authorization, status, pending questions, and delivery results. Every order records execution, acceptance, and token usage. Record token usage as unknown when it is unavailable. For artifacts such as CSV files, reports, or code changes, it records where to find the artifact and which version was checked.

**SQLite is the recommended first-version database.** It fits the proposed single-user, single-machine setup and lets the user install Vigivela without setting up a separate database service. The choice remains open for discussion.

A practical check of this definition is to initialize a project once, submit an order through the CLI or plugin, run it through the project’s configured executor, and later retrieve the result by order ID. The user should be able to see what they requested, what Vigivela did, and what evidence supports the result.
