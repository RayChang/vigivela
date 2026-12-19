# Dispatch tables

## The plan of 2026-12-18

Documents only; no code changes (todo.md, D2). No row goes to a worker that edits files, so the table needed no approval before work began.

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Write the plan and the task file | main session | lead | default | main | `tasks/2026-12-18-mechanism-improvements/{plan,todo,dispatch}.md` | every cited path and symbol exists at `test/live-subscription-runs` (a `git grep` per anchor) |
| 2 | Check the plan against the design and the recorded decisions | read-only fresh reader | default | default | after 1 | none | a list of findings, each answered in the plan or here |
| 3 | Privacy scan and local commit | main session | lead | default | after 2 | the three files | the scan of plain git output finds no local path, address, mail or key |
| 4 | The private zh-TW reading page | main session | lead | default | after 3 | none in the repository | the page opens and matches the English plan |

Not split: the tasks form one chain, and the writing needs judgment, so it stays in the main session. The fresh reader edits nothing.

## Taking in the pilot's follow-ups, 2026-12-19

Documents only again; no row goes to a worker that edits files of the plan. The researcher wrote its own note and nothing else.

| # | Task | Route | Tier / model | Effort | Batch | Files | Acceptance |
|---|---|---|---|---|---|---|---|
| 1 | Research the six follow-ups against the plan | background researcher | default (sonnet) | default | 1 | `tasks/2026-12-19-pilot-followups/research.md` | the main session checks its anchors and quotes, and corrects the note |
| 2 | Write them into the plan and the task file | main session | lead | default | main | `tasks/2026-12-18-mechanism-improvements/{plan,todo,dispatch}.md` | every cited path, line and quote found at `61c89a6` |
| 3 | Check the changed plan against the design and the records | read-only fresh reader | default | default | after 2 | none | a list of findings, each answered |
| 4 | Privacy scan, local commit, reading page | main session | lead | default | after 3 | none further | the scan is clean; the page matches the plan |
