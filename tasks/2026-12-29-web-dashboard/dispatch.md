# Dispatch of slices 2 to 7

Status: **approved by the user on 2026-12-29** ("開始做 dashboard 的第 2 到第 7 部分，並善用 dispatch 派工"). Merging, pushing and releasing are asked for separately.

Slice 1 was one chain (server, key, page) and touches who is let in, so the main session built it.

| # | Task | Route | Tier / model | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|
| 2a | Projects by ID; the reads of an order's page: its steps from the recorded events; `changes.since` | main session | default | main | `src/core/{protocol,contracts}.ts`, `src/service/{handlers,server,steps}.ts`, tests | typecheck; `test/unit/steps.test.ts`; `test/integration/dashboard.test.ts` |
| 2b | Tailwind and the glass controls in the build, behind names of our own | main session | default | main | `scripts/build.ts`, `package.json`, `src/web/{glass,vendor}/` | build; a look in a browser |
| 2c | A project's page: orders with labels, filter, search | `dispatch-implementer` | scoped / Sonnet | A | `src/web/project.tsx`, `src/web/words/project.ts`, its part of the styles in a file of its own | typecheck; build; `test/unit/web-project.test.ts` |
| 2d | An order's page: the canvas, its cards and lines, the panel, the list of steps | `dispatch-implementer` | scoped / Sonnet | A | `src/web/order/`, `src/web/words/order.ts` | typecheck; build; `test/unit/web-canvas.test.ts` |
| 3 | Who may write; every cause of waiting with its sentence and its control; `choices`; the language setting | main session | default | main | `src/service/`, `src/engine/`, `src/web/waiting/`, the agents' instructions, tests | typecheck; the test over every cause; one walk in a real browser |
| 4 | The figures: usage by model, day and step; the conversion to list prices; `usage.show`, `numbers`; the charts | `dispatch-implementer` | scoped / Sonnet | B | `src/service/figures.ts`, `src/core/prices.ts`, `src/web/figures/`, their tests | typecheck; `test/unit/figures.test.ts`; `test/unit/prices.test.ts` |
| 5 | Adding a project: `directories.list`, the look at a folder, `gh` or `glab` found, the same rule in `init`, the page | `dispatch-implementer` | scoped / Sonnet | B | `src/service/adding.ts`, `cmdInit` in `src/cli/main.ts`, `src/web/adding/`, their tests | typecheck; `test/unit/adding.test.ts`; `test/integration/init.test.ts` |
| 6 | Removing a project, in the CLI and on the page | main session | default | B | `src/service/removing.ts`, `src/store/migrations.ts`, `src/web/removing/`, tests | typecheck; the test that fills, removes and searches; `test/unit/database.test.ts` |
| 7 | Motion, phone, the Mac, Bun 1.3.14; `docs/`, README, the skill | main session | default | main | as found | the whole suite on both machines |

**Split or not.** Yes, from slice 2 on: 2c and 2d are independent once 2a and 2b stand, and 4, 5 and 6 are independent once 3 stands. The names they share (`protocol.ts`, `contracts.ts`, the list `PAGE_METHODS`, the frame) are laid by the main session before each batch, so that the file lists do not overlap.

**Kept in the main session:** 3, because it decides who may act in the owner's name and changes what the agents are told; 6, because it deletes for good.

**`dispatch-expert`:** proposed for nothing.

**Verification:** a fresh `dispatch-verifier` after each batch and after 3 and 6, never the one who wrote the code. The whole suite once at the end of a slice that touches the service.

**A rule for every brief:** the sketch is drawn from real orders of a private project. Workers take its shapes, never its words; examples and tests use made-up names.

**And another:** every page is looked at in a low window too (1360 x 640, 1440 x 560). Nothing in the side panel shrinks; the panel scrolls.
