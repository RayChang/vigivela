# Audit trail (open item 24): the inventory, then the specification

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

# Part 2: the specification of a complete audit trail

Started 2026-12-21 from `origin/develop` at `f6fb96d` (the inventory merged), on branch `docs/audit-trail-spec`, in `.worktrees/docs-audit-trail-spec`. The brief: the rest of open item 24, to its end, stopping where only the user can decide.

## Goal

`spec.md` in this folder, in the shape of `tasks/2026-12-20-subscription-limit-wait/spec.md`: what happens today, slices each of use alone, acceptance a command can prove, what stays as it is, the sentences proposed for `docs/`, and a section of questions for the user with a recommended default each. It covers every gap of the inventory's section 5 in their rank.

## Checklist

- [x] Read the waiting spec as the model of shape, and its section 5 on `vigivela login`.
- [x] Probe what Bun's Unix socket gives of the other end, with a small script (`peer-probe.ts`), as a script and as a compiled executable.
- [x] Probe whether the service can cut its own log when its standard error is that file.
- [x] Check the code facts the slices rest on, at `f6fb96d`.
- [x] Write `spec.md`.
- [x] A fresh reader reads it against the code; fix what it finds.
- [x] Checks below; commit.

## Acceptance

- `tasks/2026-12-21-audit-trail-inventory/spec.md` exists.
- The reader's verdict is PASS, or every finding is fixed or answered here.
- `grep -rnE "/home/|/Users/" tasks/2026-12-21-audit-trail-inventory/spec.md tasks/2026-12-21-audit-trail-inventory/peer-probe.ts` finds nothing.

## Working notes

- Only this folder changes. `docs/` is not touched: section 14 of the spec proposes sentences, which wait for the user's agreement.
- No build and no tests of the project, as the brief says. The probes ran from the scratch directory and from this folder with `bun run` and `bun build --compile` of the probe alone, which writes its executable outside the repository.
- The probe needs no network, key or coding agent, and spends nothing.
- Decision: the journal is one new table for every act outside `order_events`, rather than a column for the caller on each of the fourteen tables that name a person. Reason: one place to read, one insert-only rule, and it also holds refusals, which have no row anywhere else.
- Decision: the caller travels in a header, not the body, because the body of a refused request is never read.
- Assumption: Linux gives the peer with `SO_PEERCRED`, as the probe's Linux branch expects. Confirmed on 2026-12-21: the home server ran `peer-probe.ts` (Ubuntu 22.04, Bun 1.3.11) and reported it (see Results).

## Results (part 2)

- Starting commit: `origin/develop` at `f6fb96d`. Branch `docs/audit-trail-spec`, in `.worktrees/docs-audit-trail-spec`.
- Artifacts: `spec.md` (the specification, second draft) and `peer-probe.ts` (the probe of the socket) in this folder.
- The probes, run on a Mac with Bun 1.4.5:
  - `bun run tasks/2026-12-21-audit-trail-inventory/peer-probe.ts`, and the same compiled with `bun build --compile` to an executable outside the repository → `Bun.serve`: `requestIP` null, no descriptor; `Bun.listen` + `bun:ffi`: uid 501, gid 20, the client's pid, its program (`nc`), its parent (the server). Both ways alike.
  - A child whose standard error is a file opened for appending copies, cuts and writes on → the next line at the start of the file, no hole; `fstatSync(2)` matches the file. (Scratch script, not kept.)
  - Bun's documentation (through Context7): `requestIP` is null for a Unix socket; `bun:ffi` is experimental.
- The reading, by a reader who had not written the spec (`dispatch-verifier`):
  - First reading: FAIL, four medium and five low findings, nothing false about the code. Medium: (1) slice 7 left out an audit's `nothing` that a finding replaces; (2) several promised behaviours had no acceptance (a new program version, the wall's diff, renewals outside an order, the key file of `init`, the policy digest of a person's decision, `setup`'s doctor findings, six of the eight kinds of error); (3) the full text a call sent, with the project's documents, was kept by default without a question, unlike the stream; (4) acceptance 1 demanded an entry for `project.init`'s preview. Low: the transaction of `canaries.run` and `tryout.run`; the caller's header under protocol 2; the tests and the plugin that speak HTTP; the middle tries of a block; the host name.
  - All nine taken: an `audits` bullet in slice 7; acceptance written again (now 25 items); question 5 covers the text sent, whose project documents are kept by path and digest; `project.init` only when it accepts; the two runs write their entry when they start; the caller moves into the line of protocol 2; three tests named, the plugin written against protocol 2; section 12 says the middle tries stay attempts; question 1 names the host name.
  - Second reading: PASS. Its one low finding, that this file did not yet say what became of the findings, is answered here.
- Checks, command → result:
  - `test -f tasks/2026-12-21-audit-trail-inventory/spec.md` → the file exists.
  - `grep -nE "/home/|/Users/" tasks/2026-12-21-audit-trail-inventory/spec.md tasks/2026-12-21-audit-trail-inventory/peer-probe.ts` → no line (exit 1).
  - The reader's verdict → PASS on the second reading.
- Not run, as the brief asked: `bun run build`, `bun run typecheck`, `bun test test/unit` and the whole suite. Nothing outside this folder changed, and `tasks/` is outside the typecheck's `include`.
- Open:
  - The seven questions of the spec's section 13 are the user's. Slice 1 waits for none of them.
  - The sentences of the spec's section 14 wait for the user's agreement; `docs/` is unchanged.
  - The login part of slice 4 waits for `vigivela login` and `logout` on `develop`.
- The Linux half of the probe, run by the home server's session from this branch (Ubuntu 22.04, Bun 1.3.11, `TMPDIR` set to a scratch directory), as a script; output as reported, pids left out:
  - `Bun.serve` → `requestIP` null, no descriptor.
  - `Bun.listen` → descriptor 13; `SO_PEERCRED` through `bun:ffi` → rc 0, uid 1000, gid 1000, the client's pid; `/proc` → program `nc.openbsd`, parent the server.
  - Recorded in the spec's section 1.1, with what it says of Bun's version: 1.3.11 is the lowest that `package.json` allows, and it behaved as 1.4.5 did on the Mac. A compiled executable was tried on the Mac only.
