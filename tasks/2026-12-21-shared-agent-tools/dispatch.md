# Dispatch decision

| # | Task | Route | Tier/model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Duplex child lifecycle and launch needs | Main | Current | Current | main | executor/process, executor/adapter, engine/engine, process tests | process unit tests |
| 2 | Shared broker and copy edit | Main | Current | Current | main | executor/agent-tools, engine/projectview, engine/workcopy, broker/view tests, adapter/roles | broker and view unit tests |
| 3 | Engine wiring and fixture | Main | Current | Current | main | engine/engine, executor/scripted, new focused integration drill | build, typecheck and targeted drills |

One dependency chain. No editing worker or expert dispatched. Full-suite gate after integration is coordinated with the other agent's work; fixture acceptance is independent of subscription use.
