# A web dashboard (0.8.0)

Asked for by the user on 2026-12-29: "dashboard 可以排成 0.8.0", with an outline of ten points. The design is `design.md`, the trials behind it `trials/results.md`.

- [x] Read what was decided before (15 of `tasks/2026-12-23-direction/todo.md`, E4 of the plan of 2026-12-18, PRD R03) and the code of `init`, the service's requests, the control token and the database
- [x] Try: React and Liquid Glass inside one executable, a key, strict rules
- [x] A clickable sketch with the figures of a real project, looked at in a browser at three widths; a private page
- [x] Write the design; enter 0.8.0 in `tasks/open-items.md`, the rows below moved by one
- [x] The user looked at the first sketch (2026-12-29): the direction is right, the look is not; a reference given
- [x] A second sketch after the reference: side bar, canvas with cards and lines, light and dark, all seven kinds of waiting; the design's sections 4, 5, 7 and 9 follow it
- [x] The user looked at the second sketch (2026-12-29): much better; the canvas only on an order's page, the list of projects needs most work
- [x] A third sketch: a list of projects, a project's page and adding without a canvas; the design's sections 4, 5, 7 and 9 follow it
- [x] The user looked at the third sketch (2026-12-29): a folder chooser instead of proposed folders; made, and accepted
- [x] The user agreed to the departures (2026-12-29: "前三項照建議定案"): what a removal deletes and keeps, a third interface that takes decisions, the cost figure
- [x] `gh` or `glab` found on the machine is proposed, else advice with a link (the user's wish, 2026-12-29); in the sketch and the design
- [x] A fresh agent checked the design against the user's words and the code (2026-12-29): twelve corrections, looked up and worked in (`check.md`)
- [x] The sentences of the PRD and the specification, drafted (`docs-sentences.md`)
- [x] The user agreed to them (2026-12-29): in the PRD; the specification's go in with their slices
- [x] The user agreed to titles and questions in their language (2026-12-29)
- [x] The user's go for the first slice, and the page "This machine" with it (2026-12-29)
- [x] Slice 1 built: the server, the way in, the setting, the list of projects and "This machine"; looked at in a browser in both languages, light, dark, at phone width, without a project, without a login, with the service gone, and not let in
- [x] Slice 1 checked by a fresh `dispatch-verifier` (2026-12-29): refused with seven faults, passed after they were worked in; two small ones after that too
- [x] `bun run test` once on Linux for slice 1: 1,730 pass, 25 skipped, 0 fail, 322 s against 350.7 s. After it only a caught rejection, a sentence and the colours changed; the touched files ran again. The Mac's comes before the merge
- [x] The user approved the dispatch table of slices 2 to 7 (2026-12-29)
- [ ] The slices of `design.md`, each with its tests
- [ ] By hand on the Mac, and with Bun 1.3.14
- [ ] A fresh `dispatch-verifier`, then `bun run build`, `bun run typecheck` and `bun run test` once on Linux and once on the Mac

Dispatch: not split for the design. Whether the slices are is decided with the plan: 4 to 6 may be independent of each other once 1 to 3 stand.

## Open items

- The sketch is drawn from one moment of a real project. The contents of six of the seven kinds of waiting are examples, not records.
- A series, and an order that depends on another, are named in the rows of the design and not drawn in the sketch.
- What the motion costs on a real graphics card and on a machine without one (slice 7).
