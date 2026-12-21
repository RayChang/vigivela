# Audit trail inventory (open item 24, first question)

Started 2026-12-21 from `origin/develop` at `1109872`, on branch `docs/audit-trail-inventory`.

## Goal

Answer the first question of open item 24 in `tasks/open-items.md`: what Vigivela records today, and what happens without a record. An inventory only: no design and no change to code. The result is `inventory.md` in this folder.

The user's decision of 2026-12-20 that frames it: in principle everything that can be recorded should be, including who made a decision in more detail than an account's name. The content of a key or a login is never recorded. The account's name and address are kept out of every record today; the future specification settles that anew.

## Checklist

- [x] Read the schema (`src/store/migrations.ts`) and every SQL write in `src/store/*.ts` and `src/engine/checkpointer.ts`.
- [x] Read where order events are written (`transition()`, `recordRenewalEvent()`) and list the kinds with their actors.
- [x] Read how a person is named (`person:<requester>`, the control token, the interface) and which requests carry a requester.
- [x] Read the implementation spec's sections on records, the control token, machine settings, notices and keys.
- [x] Read the KB pages on contracts and on recording decisions.
- [x] Read the service log: where it is opened, its format, and the engine's and service's log lines.
- [x] Have two read-only scouts list the engine's writes and the service's and CLI's writes; spot-check what is used.
- [x] Write `inventory.md` with the six sections the task names.
- [x] Checks below.

## Acceptance

- `tasks/2026-12-21-audit-trail-inventory/inventory.md` exists.
- It has the six sections: What is recorded; Who decided; What happens without a record; What must never be recorded; Gaps, ranked; How this was made.
- `grep -nE "/home/|/Users/" tasks/2026-12-21-audit-trail-inventory/inventory.md` finds nothing.

## Working notes

- Only this folder changes. No build and no tests: the task is reading only, and the brief says not to run them.
- `src/executor/claude-code.ts`, `src/executor/claude-login.ts`, `src/cli/setup.ts`, `src/service/server.ts` and `src/engine/engine.ts` are being changed in another session (the `login` and `logout` commands). They were read here, as they stand on `origin/develop` at `1109872`; their line numbers will move.
- File:line references are to `1109872`.

## Results

- Starting commit: `origin/develop` at `1109872`. Branch `docs/audit-trail-inventory`, in `.worktrees/docs-audit-trail-inventory`.
- Artifact: `inventory.md` in this folder, with the six sections.
- Checks, command → result:
  - `test -f tasks/2026-12-21-audit-trail-inventory/inventory.md` → the file exists.
  - `grep -n "^## " tasks/2026-12-21-audit-trail-inventory/inventory.md` → the six sections, 1 to 6, in order.
  - `grep -nE "/home/|/Users/" tasks/2026-12-21-audit-trail-inventory/inventory.md` → no line (exit 1).
- Not run, as the brief asked: `bun run build`, `bun run typecheck`, `bun test test/unit` and the whole suite. Nothing outside this folder changed, so none of them can be affected.
- Two read-only scouts listed the engine's writes and the service's and CLI's writes. Their references were spot-checked against the code (`engine/engine.ts:1741,1824,3666-3669,5549-5553`, `service/handlers.ts:359-361,1061-1066`, `service/tryout.ts:86-90`, `engine/engine.ts:431-433`); all matched.
- Found while reading, beyond the inventory itself: a submission records its interface as `cli` whatever interface it came through (`service/handlers.ts:360`). It is listed under gap 1 and not changed here.
- Open: the gaps of section 5 wait for the specification of the audit trail. Nothing here changes `docs/`.
