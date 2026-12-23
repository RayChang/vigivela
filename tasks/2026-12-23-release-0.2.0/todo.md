# Release 0.2.0

The owner's word, 2026-12-23: "好，先修試跑問題然後去查看 vigivela-opus5.6 的 workspace 正在做的事情 / 接著再準備 0.2.0". Branch `chore/release-0-2-0`, from `develop` at `36c3759`. 0.1.0 is `v0.1.0` on `806d075` (`tasks/2026-12-22-release-0.1.0/todo.md`); `main` is at `060f151`.

## Facts

- 87 commits on `develop` since `v0.1.0`: Codex CLI released as an executor, the audit trail (what each call was sent and did; what each sign-in and sign-out did), `doesNotCover` on checks, the closure of every report, the bytecode build, fixes.
- The other session (Herdr workspace `vigivela-opus5.6`, branch `bugfix/tryout-stop-doctor-wording`, task `tasks/2026-12-23-unrecorded-process-ends/todo.md`) fixed open item 33, F2 of the work-copy task and the wording of `doctor` after a logout on a Mac. Its Linux whole suite passed after a rebase on `36c3759`; its Mac run was being redone at 09:00. It is not on `develop` yet; pushing it is the owner's word in that session.
- This session fixed open item 33 as well, on branch `bugfix/tryout-never-finishes` (`79efeaf`), before it looked at that workspace. The other fix covers more (the broker's close too, and F2) and has its verifier's PASS, so `79efeaf` is not pushed and stays a local branch.
- Where the version is: `package.json` (read by `src/core/version.ts`), the README's opening, and a literal `0.1.0` in Codex's `initialize` (`src/executor/codex-protocol.ts`), now `VERSION`. The `0.1.0` strings left in `test/` are made-up callers and versions, not the program's.
- The CLI's usage still named Claude Code alone for `login` and `logout` and left `codex-cli` out of `setup --executor`, which accepts it (`src/cli/setup.ts`).

## Decisions

- **Version 0.2.0.** New features (a second coding agent) on a 0.x line.
- **Wait for the other branch.** 0.2.0 carries its three fixes; the whole suites run once on the release commit after it is on `develop`, so that no two whole suites run on one machine at once.
- **The upgrade is tried, not only read.** A state made by the `v0.1.0` build is opened by the 0.2.0 build.
- **Tag `v0.2.0`, annotated, on the release commit; `main` fast-forwarded to it; a GitHub release from `release-notes.md`, no program attached.** Each on the owner's word.

## Checklist

- [x] `package.json` 0.2.0; `dist/vigivela --version` → `0.2.0`; Codex's `initialize` sends `VERSION`
- [x] README opening; usage of `setup`, `login`, `logout`
- [x] Release notes drafted (`release-notes.md`), the other branch's fixes marked as pending
- [x] The other branch on `develop` (`5acf427`, the owner's word); rebase; its fixes into the notes
- [x] The start of the service slowed by Codex (Results): the owner's word on the remedy, "好，照建議修，放進 0.2.0"; built (`4af3659`)
- [x] Upgrade tried: a `v0.1.0` state opened by 0.2.0, and the old program refusing the new database
- [x] Verifier (fresh context) on `4af3659`: PASS; the new tests are red with the source before it. Its one remark: a Codex that never answers holds the lists of all coding agents up for the 30 s of the check
- [x] Whole suites on Linux and the Mac at `5c106df` (only task records after it), budget green
- [ ] Pre-push scan; push to `develop`; on the owner's word: tag, `main`, GitHub release

## Results

- **Upgrade (2026-12-23 ~09:05, this machine, no model call).** `v0.1.0` built from `git archive v0.1.0` in the job scratchpad; state and runtime in `~/vigivela-codex-trial/upgrade/`. With 0.1.0: `init` of a throwaway project (`prj_01MAG6VH0KNX683STKJ8Z6XEZG`) and one order submitted (`ord_01MAG6VH5VEB3KPZBACZDKX2KJ`, left `received`: no executor is set up there); the database at migration 27 with 1 project and 1 order. With 0.2.0 (`003142a`): the service logged `service 0.2.0 listening`, `list` and `status` showed the same order; after its stop the database is at migration 30 with 1 project and 1 order. 0.1.0 again: the service exited at start with "The database … has migration version 30, but this build of vigivela supports up to 27. Install a newer vigivela; the database was not changed.", and the database's SHA-256 was the same before and after.
- **Codex slows the start of the service (2026-12-23 ~09:30, measured).** From the start of the built service to "listening", its state isolated, two runs each: the Mac 191 to 194 ms without Codex and 3265 to 3306 ms with it; Linux 160 to 189 ms and 409 to 417 ms. On the Mac the copy itself takes 0 ms (a clone); the first run of the copy takes 3.0 to 3.2 s and the second 20 ms, while the installed program takes 12 to 15 ms. So the time goes with the first run of a new file, most likely macOS's own check of it (not proved). On Linux it is the copy of 299 MB (196 ms).
  - The version check has a limit of 5 s (`stageNativeCodexPolicy`), so a slower or busy Mac could pass it, and Codex would then be reported as unusable. Not seen, only read.
  - Proposed: the service listens first and prepares Codex beside it, and whatever needs Codex waits for the preparation; the limit of the check goes up. Not chosen: keeping one copy between starts, which leaves about 300 MB on Linux and needs a check that the copy is still the installed program.
- **Codex prepared beside the work (2026-12-23, `4af3659`), measured the same way.** To "listening" with Codex: the Mac 192 and 194 ms, Linux 195 and 180 ms; without it 193 ms on the Mac (the first run of the new build, 1407 ms, left out) and 149 to 184 ms on Linux. `vigivela doctor` right after the start of a service on the Mac took 3.1 s, the next 0.02 s, and both gave the same true answer about Codex.
  - What waits in those seconds: a call to Codex, its sign-in and sign-out, the look for a wall, and whatever lists every coding agent (`doctor`, `config`, and Claude Code's own sign-in, which asks the same list for its program).
  - The version check may take 30 s; a stop of the service breaks it off, with its process and its copy gone.
- **Whole suites at `5c106df` (2026-12-23), exit 0 on both.** Linux: 1496 pass, 25 skip, 0 fail, 278.22 s (ceiling 350.7). The Mac: 1471 pass, 50 skip, 0 fail, 125.31 s (ceiling 156.3). The Mac's first run, at `4af3659`, had one failure: the registry of drills counted 3 services in `drill-codex.test.ts` and there are 4.
- **Pre-push scan** of the outgoing diff: no key, private address or home path; the only matches are the repository's own public address.
