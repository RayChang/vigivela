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
- [x] 2a: projects by ID, the reads of an order's page, `changes.since`; the way of an order through its stages compared with the twelve orders of a real database, read only
- [x] 2b: the glass controls and Tailwind in the build, behind `src/web/glass.tsx`
- [x] Batch A (2c a project's page, 2d an order's page): refused by a fresh verifier with six faults, the worst that the card of the second reader left out what waits for the owner; worked in, and looked at again by the verifier of slice 3
- [x] 3: who may write, every cause of waiting, choices, the owner's language; refused by a fresh verifier with nine faults, all worked in and looked at in the browser; the verifier of batch B looks at them again
- [x] Batch B (4 figures, 5 adding, 6 removing): refused by two fresh verifiers, with fourteen faults in the figures and in adding, and ten in removing; all worked in. The worst: checks that passed were saved only while the page stayed open; an order placed at the moment of a removal was deleted with the rest; files that git ignores went without a word where a result still waited
- [x] 7: motion, phone, README, the specification and the skill; looked at in both languages, at 390, 1000, 1440 and 1920 px
- [x] Second look at those fixes, at 7 and at the documents by two fresh verifiers (2026-12-29): six smaller points in the figures, adding and the motion (the page of an order counted tokens in another way than the list; on a narrow page the keyboard's order was not the one shown), five in the removal (requests that were closed counted as open; an order that came to be written after the removal ended as an internal error), and six sentences; all worked in
- [x] The touched drills on the Mac: two failed, both by the tests alone. Chrome waited for a keychain that a test's own home does not have, and took the page's language from the Mac; `script` on a Mac loses an end of the input that comes before the question is asked
- [x] A third look (2026-12-29): the request that a series shares was still told of as open once it was closed, then once it was closed and replaced; a request is known by its address now, and the verifier passed it
- [x] By hand on the Mac with the real program: `init`, `dashboard`, the way in through the file that is opened there, the list of projects; with Bun 1.3.14 the build, every unit and contract test, and six of the touched drill files
- [x] `bun run build`, `bun run typecheck` and `bun run test` on Linux and on the Mac (below)
- [x] The user's word on the merge, the release 0.8.0 and sentence 10 of `docs-sentences.md` (2026-12-29, "發布 0.8.0 吧"): version numbers in `package.json` and the README, the sentence in the specification, a page in `kb/`

Dispatch: not split for the design. Whether the slices are is decided with the plan: 4 to 6 may be independent of each other once 1 to 3 stand.

## Working notes

- What only the page reads has shapes of its own (`src/core/page-views.ts`) without a version: page and service are one program, and a service that starts anew ends the page's key. The socket does not answer these requests.
- `changes.since` gives a mark: the start of the service and `total_changes()` of its one connection to the database. It stands still while nothing happens (looked at for 12 s).
- An order's stage comes from its events; which one it is at, and whether it waits, is the engine's word (`src/service/steps.ts`).
- Dependencies of 2b: `@ui-sdk/core` and `@ui-sdk/react` 0.1.0-beta.13 (Apache-2.0) give the glass controls their keyboard and focus behaviour; `tailwindcss` 4.3.5 (MIT, only for the build) makes their classes. Of Tailwind only the plain JavaScript part is used: the build offers it every word of the glass files instead of its native reader. Compared with that reader on the same files: 261 of its 269 classes; the eight others are words of comments and code (`collapse`, `filter`, ...), not classes used. Eleven files of Liquid Glass are copied, of about forty; `README.md` beside them says from where and under which licences.

- A cause of waiting is a name of a list (`src/core/causes.ts`), and the page has a sentence for each by its type: one without does not compile. The page's buttons are the commands the service allows for the order (`pendingDecision.commands`), and add none of their own (`src/web/waiting/moves.ts`).
- A decision made on the page goes through the same handlers as the command, with the state version the page was drawn from: a decision about something that moved on is refused.
- The page's language and the agents' are two things: the page follows the browser, the agents the machine's setting. The switch sets both; a page in Chinese on a machine without the setting offers it once. A third language set by the command is left alone by the switch.
- The walk through the page needs a browser on the machine (`test/helpers/browser.ts`) and is skipped with a word where there is none.

- Without a graphics card the glass is left out and the plain look shown, by asking WebGL who draws (`src/web/glass.tsx`): drawn by a processor, one glass tab bar took more than the rest of its page.
- The colours of models are six that a person with any of the common colour blindnesses can tell apart, checked against both grounds; none is orange, green or red. A seventh model and what follows are "others".
- The bars, the totals and the tables of usage come from one reading of the calls (`sharesOf`), so they cannot differ; they were compared with a copy of the real database.
- Checks that the owner had tried on the page are saved by the service when the trying ends (`checks.try` with `save`), as an act of its own in the journal with the page as its caller.
- What the motion costs: `trials/results.md`, 12 (no graphics card) and 13 (the Mac).
- A removal marks the project first. From then on `requireProject` refuses, `insertOrder` refuses, and the engine starts neither a trying nor a replay; what a person had begun before that (a result being taken in, or sent back) is still written down, which the removal waits for.
- A table that is added later and holds something of a project makes `test/unit/removals.test.ts` fail until `src/store/removals.ts` deletes from it.

## Open items

- The warning before a removal may count a series' open requests one off in two rare cases: the owner closed its request at the remote and opened another by hand while the series goes on (one too many, until the new one is merged), or a branch that was gone there is pushed again with plain git under the same request (one too few). What is deleted does not depend on it.
- A project that is removed while its owner runs `vigivela init` in it may be registered again by that `init`, empty.

- The instructions of a point the owner judges are not in their language: only the title, the question and its answers were agreed on.
- An order added to a series, to have something changed before the rest goes on, is told of as something to ask the coding agent for: the page places no orders.

- The sketch is drawn from one moment of a real project. The contents of six of the seven kinds of waiting are examples, not records.
- A series, and an order that depends on another, are named in the rows of the design and not drawn in the sketch.

## Results

Built on `feature/web-dashboard` from `6b52726` (0.7.0); `origin/develop` was still there when it ended. Slices 2 to 7 went out by `dispatch.md`: workers built, fresh verifiers refused every batch at least once, and passed the last state.

| Check at `a25a4f7`, Bun 1.4.5 | Linux (linux-4) | Mac (darwin-10) |
|---|---|---|
| `bun run typecheck`, `bun run build` | pass | build passes |
| `bun run test` | 1,797 pass, 25 skip, 0 fail; 330.98 s of 350.7 s; budget green, two notices of a busy machine | 1,772 pass, 50 skip, 0 fail; 130.68 s of 156.3 s; budget green, three notices of a busy machine |

The first whole run on both, at `12357ee`, failed in one old drill that did not expect the cost Claude Code tells, which is on record since slice 4. The upgrade of a copy of a real database from 0.7.0 went through, with its integrity checked.

Not checked: a real order with a real agent followed on the page; `gh` and `glab` themselves (every test has stand-ins); the browser that a Mac opens by itself, as nothing was to appear on the owner's screen (the file it is given was opened in Chrome by hand); Firefox; a screen reader. Linux has 20 s left in its time budget.
