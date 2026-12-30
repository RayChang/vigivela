# Vigivela Wiki — Index

> Auto-maintained. Last updated: 2026-12-30

## root

- [[overview|Vigivela knowledge base overview]] — What Vigivela is as of 0.9.0: how an order runs from the request to the merge, what keeps it honest without a person, and which page tells each part.

## product

- [[product/product-scope|Product promise and release scope]] — Users can leave the conversation and still track authorized work and its delivery evidence.

## contracts

- [[contracts/order-and-report|The work order and delivery report]] — WorkOrder records the authorized agreement. DeliveryReport identifies each criterion’s evidence, tested artifact version, and cost.

## delivery

- [[delivery/order-lifecycle|Waiting, recovery, and closure]] — Taking over a step requires checking the order revision, current authorization, and outcomes of external actions.
- [[delivery/task-acceptance|Task breakdown and acceptance for full-stack work]] — The assignment example shows how tasks supply evidence and how a reviewer verifies the complete order.

## integrations

- [[integrations/execution-routes|Work sources and executors]] — Where orders come from, and the three executors of which a project chooses one: Claude Code, Codex CLI or the model API.

## decisions

- [[decisions/sqlite-record|SQLite holds authoritative state]] — The service writes official state to SQLite so interfaces and executors can resume the same work.
- [[decisions/runtime-and-service|Bun runtime and one local service]] — One Bun-compiled executable; a single per-user service owns the SQLite database and serves the CLI over a Unix socket.
- [[decisions/engine-and-acceptance|Order engine, claims and independent acceptance]] — Phase 2 engine: SQLite is official, claims are fenced, proposed changes open a new revision, executor processes are stopped, and the service checks artifacts itself.
- [[decisions/acceptance-hardening|Acceptance guard, baseline and uncovered misses]] — A person's acceptance is refused when a reviewed file changed; tool criteria run before work as a baseline; a missed defect may name no criterion.
- [[decisions/command-checks|Checks that run a command, standing checks and protected files]] — The owner registers commands and accepts them by digest; the service runs them once per review, attaches standing checks by the deliverables and guards the files they rest on.
- [[decisions/autonomous-delivery|Autonomous delivery, strict scope and the work copy]] — A person is the last resort while an order is worked. Executors write only what the order delivers, in a copy, behind a wall; the owner's rules decide what needs no person.
- [[decisions/sandbox-runtime-wall|The wall with a way out (sandbox runtime)]] — The default wall engine: it hides what the bubblewrap wall hides and lets a process reach only the hosts its adapter names, on Linux and on a Mac.
- [[decisions/claude-code-executor|Claude Code as a project's executor]] — Chosen per project with an agreed billing source, started once per call with its own customizations off, and never behind a wall that cannot give it its hosts.
- [[decisions/model-api-executor|The model API as a project's executor]] — The service calls the model outside the wall and carries out what it asks for through its own checks; the key is a reference, and an authorization holds for one executor only.
- [[decisions/key-stores|Where a key is kept]] — A key stays where its owner keeps it and the service holds a reference: no store is required over another, and the directory of the project's key file is kept from every executor.
- [[decisions/judging-roles|The judging roles (resolver, evaluator, arbiter)]] — Stage 5 gives three gates to roles that judge: each is a separate call, the service checks what it returns, and a person stays the fallback.
- [[decisions/machine-setup|Setting up a machine (setup, doctor, the try-out)]] — What is true of a machine is settled once and kept as machine settings with their history; the payer is always the owner's word, and a default is saved only after a try-out answered or was declined.
- [[decisions/worker-runs-checks|The worker runs the project's checks]] — While it works the agent may have the accepted checks run by name, behind a second wall; how the request travels, what of version control it can read, and why both looks are always made.
- [[decisions/finding-checks|Finding a project's checks]] — Vigivela proposes checks from the CI and the scripts, runs them once at the owner's word and accepts those that pass; an emptied script is a criterion of its own.
- [[decisions/dashboard|The page in the browser]] — The service serves a page on its own machine; why a key in memory lets a browser in, what the page may decide, why removing a project deletes its orders, and that cost is a conversion.
- [[decisions/orders-that-stop|What real orders showed, and what a call is told]] — Skills are named and opened when needed, questions have an allowance of their own, ready is not in need, a copy takes short turns, and what a check hides stays out of every output
- [[decisions/orders-under-way|What reaches an order that is under way]] — A check accepted later is added beside the agreement, one that writes runs in a copy, packages are compared with the lock file, and a busy service is waited for.
- [[decisions/order-delivery|From an order to a request that the owner merges]] — Each order has a worktree and a branch, is sent with plain git, and is seen as merged by its content; secrets and pipelines are looked at before anything leaves.
- [[decisions/delivering-by-itself|Delivering with nobody asked]] — One switch; what makes it bearable is a second look at every order, evaluators that passed a trial, and saying plainly what was not confirmed.
- [[decisions/step-models|A model and an effort for each step]] — More effort each time work comes back and another model only last; what the owner turns on for clear and large orders; both looks at once.
- [[decisions/order-series|Orders that belong together]] — Orders say what they depend on and come out as one line of commits and one request; why no directory is shared and no merge commit is made.
- [[decisions/agent-order-skill|Placing orders from a conversation]] — `vigivela skill` lets Claude Code and Codex CLI place orders at the user's word; orders are in English, and no worker sees the skill.
- [[decisions/owner-notices|Telling the owner that an order waits]] — A command that ends when an order waits serves everybody; a program the owner names is run once for each wait, told only fixed sentences, and can change nothing.

## lessons

- [[lessons/phase-1|Phase 1 implementation lessons]] — Mistakes caught in phase 1, each with its signal and a tripwire against a repeat.
- [[lessons/phase-2|Phase 2 implementation lessons]] — Mistakes and pitfalls from building the phase 2 engine. Each entry names the signal that caught it and the tripwire that prevents a repeat.
- [[lessons/acceptance-hardening|Acceptance hardening lessons]] — Pitfalls found while closing three acceptance gaps, each with its signal and a tripwire.
- [[lessons/isolated-work-import|Work copy, import and wall lessons]] — Pitfalls found while building the work copy, the import with strict scope and the wall, each with its signal and a tripwire.
- [[lessons/ladder-without-model|Ladder without a model lessons]] — Pitfalls found while building block records, the caps and the retry by the service, each with its signal and a tripwire.
- [[lessons/blind-judge|Blind judge experiment lessons]] — Pitfalls found while testing a reading-only judge on known-bad cases, each with its signal and a tripwire.
- [[lessons/policy-and-rules|Policy and rules lessons]] — Pitfalls found while building the policy file, admission and change by rule, the ceilings and shadow mode, each with its signal and a tripwire.
- [[lessons/real-executors|Real executor lessons]] — Pitfalls found while connecting Claude Code, the model API and Codex as a project's executors and building the wall with a way out, each with its signal and a tripwire.
- [[lessons/mac-wall|Mac wall lessons]] — Pitfalls found while building the sandbox runtime wall for macOS, each with its signal and a tripwire.
- [[lessons/claude-login-renewal|Claude Code login renewal lessons]] — Pitfalls found while having Claude Code renew a login of Vigivela's own before each walled run, with the hold and setup's sign-in, each with its signal and a tripwire.
- [[lessons/judging-roles|Judging roles lessons]] — Pitfalls found while building the resolver, the evaluator, the arbiter, hidden paths, canaries, the audit and the live check of the roles, each with its signal and a tripwire.
- [[lessons/claude-code-roles|Claude Code roles lessons]] — Pitfalls found while letting Claude Code play the resolver, the arbiter and the evaluator, each with its signal and a tripwire.
- [[lessons/acme-pilot|Acme pilot lessons]] — Pitfalls found while running the first version's pilot order on a copy of Acme, each with its signal and a tripwire.
- [[lessons/machine-setup|Machine setup lessons]] — Pitfalls found while building the machine settings, the try-out and vigivela setup, and while running the suite on a Mac, each with its signal and a tripwire.
- [[lessons/agent-coordination|Agent coordination lessons]] — Pitfalls found while the main session waited on workers, verifiers and the agent on the Mac, each with its signal and a tripwire.
- [[lessons/subscription-login|Subscription login lessons]] — Pitfalls found while finding out how Claude Code's subscription login can stay alive behind the wall, each with its signal and a tripwire.
- [[lessons/owner-notices|Owner notices lessons]] — Pitfalls found while telling the owner of a waiting order and handing them one that an error stopped, each with its signal and a tripwire.
- [[lessons/sending-results|Sending results lessons]] — Pitfalls found where an accepted result is committed, searched for secrets and sent, each with its signal and a tripwire.
- [[lessons/order-series|Order series lessons]] — Pitfalls found where the results of several orders are put on top of each other, each with its signal and a tripwire.
- [[lessons/checks-behind-the-wall|Checks behind the wall lessons]] — Pitfalls found where a project's checks are found, tried and told of behind the wall, each with its signal and a tripwire.
- [[lessons/dashboard|The page in the browser lessons]] — Pitfalls found while the service learned to serve a page and the page learned to add projects, each with its signal and a tripwire.
- [[lessons/test-machines|The suite and its machines lessons]] — What made the tests slow or red without a fault of the program, each with its signal and a tripwire.

## Sources (4)

- [[summaries/vigivela-prd]] — Product requirements and proposed releases (the 2026-12-10 snapshot; the maintained PRD is in `docs/`).
- [[summaries/show-me-vigivela]] — A worked example for discussing task breakdown and acceptance.
- [[summaries/session-handoff]] — The original v0.1 design baseline and session handoff, from when the project was called workorder-engine.
- [[summaries/vigivela-understanding]] — An early explainer that follows one order from intake to closure.

---
**Total: 50 pages**
