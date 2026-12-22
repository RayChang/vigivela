# Release preparation: one branch of the finished small work

Branch `chore/release-prep`, from `develop` at `e8ea7fb`. The owner asked on 2026-12-22 what the first version still lacks; the answer (functions complete by the owner's definition of 2026-12-16; release work left) and its order were agreed: "好，用 Apache-2.0", then "好，照這個順序繼續". One branch, so that the whole suites run once on each machine before one push.

## Checklist

- [x] The Bun minimum (`tasks/2026-12-22-bun-minimum/todo.md`), with the specification's runtime sentence.
- [x] The five branches finished on the Mac on 2026-12-21 and not yet on `develop`, cherry-picked in this order: `bugfix/work-copy-leftovers` (open items 7 and 8), `test/checks-accepted-mid-review` (6), `test/two-revision-answers`, `test/renewal-limit-test-time` (30), `test/fold-duplicate-role-drills` (30).
- [x] The flaky start-look test, red first.
- [x] `LICENSE` (Apache License 2.0) and `package.json`'s `license`.
- [x] `README.md` for a first-time user.
- [x] `tasks/open-items.md` brought up to date.
- [x] `bun run build`, `bun run typecheck`, the unit tests.
- [x] Whole suite on Linux (Bun 1.3.14) and on the Mac (Bun 1.4.5).
- [x] A fresh read-only verifier over the branch; the pre-push scan.
- [x] The owner's word on the push, and on this server's Bun (1.3.11, below the new minimum): "Push + 升級" (2026-12-22).

## Working notes

**The five branches.** Each started at `58369ba`, 24 commits behind `develop` when they were brought in. They came over as a git bundle from the Mac's repository (`refs/remotes/mac/*` here). Every code commit applied by itself but one: `7c019b6` (the renewal limit as a test time) met `develop`'s audit trail in two files, both additions on each side.
- `src/core/test-times.ts`: the header now says both that `log_cut_bytes` counts bytes (`develop`) and that the stand-in of Claude Code also turns test times on (`isStandIn`, the branch), with the branch's imports; the list of names keeps `log_cut_bytes` and `idle_close_ms` (`develop`) and `renewal_limit_ms` (the branch).
- `src/service/server.ts`: the import of `isStandIn` beside `develop`'s `openMigrated` (the branch's side still named the earlier `openDatabase`; nothing else in the file used it). `bun run typecheck` passed right after.
- Every other conflict was in `tasks/open-items.md` or `kb/wiki/log/ray-chang.md`, each side adding its own rows or entries. Table rows were merged per row against the picked commit's parent: the side that changed a row was taken. Row 30 was changed by both sides three times, each time by text added or replaced at a different place of the row; each side's change was kept. Rows 6, 7 and 8 now say they were brought into this branch.

**The start-look test** (`test/unit/start-look.test.ts`, from `846c399`). On the Mac's whole suite of `538c8ee` its stand-in was stopped at the 300 ms limit before it had started its child, and reading the child's pid failed (ENOENT); alone, the file passed five runs out of five. The look is now made again, five times at most, until one met the child as well; every look must still end at its limit with "no answer within 0.3 s" and take under 2 s. Red first with a temporary copy whose stand-in sleeps half a second on its first start only: the old test failed with the same ENOENT (1 pass, 1 fail), the new one passed (2 pass); the copy was removed. No product code changed.

**LICENSE** is the file served at `https://www.apache.org/licenses/LICENSE-2.0.txt` (11358 bytes, sha256 `cfc7749b…`). GitHub's copy of the license (`gh api licenses/apache-2.0`) has the same text once leading and trailing blank lines and spaces at line ends are set aside. No copyright line or NOTICE file was added: the license does not need one, and the name to put there is the owner's to choose.

**README** facts were gathered with a citation each by a read-only scout and spot-checked (`src/engine/sandbox-runtime.ts:70`, the specification's runtime sentence); the login place and the socket's default place were corrected against `docs/vigivela-implementation-spec.md` (Vigivela's own login for Claude Code) and `src/core/paths.ts`. The usage-credits paragraph rests on Anthropic's help pages as read on 2026-12-16 (`tasks/2026-12-16-first-version/todo.md`, Open item 1).

**New open items brought in by the branches.** 33 (a try-out whose process's end cannot be recorded never finishes; small) and 34 (for the owner to decide: what the agreement of a new revision lists of the questions before it).

## Results

- Linux, Bun 1.3.11 (this server): `bun run typecheck` after the conflicts of `7c019b6` → passed.
- Linux, Bun 1.3.11: `bun test test/unit/start-look.test.ts` with the slow-first copy → old 1 pass 1 fail (ENOENT), new 2 pass; the committed file → 2 pass, 0 fail.
- Linux, Bun 1.3.14 from the scratch directory first on `PATH`, at `05eb046`: `bun run build` → compiled; `bun run typecheck` → passed.
- A fresh read-only verifier (no part in the merge; told not to build or test while the suites ran) → `VERDICT: PASS` on eight checks: every added code line of the five branches is on the branch (0 missing), no removal from `develop` left unexplained, the two hand-merged files resolve and typecheck, `tasks/open-items.md` keeps every added sentence and no row twice, the start-look loop, the licence's sha256 and `package.json`, seven README statements against the code, and no home path, e-mail address or other project's name in the diff. Its one reported missing sentence of row 30 was checked by hand: once on each source branch, once on this branch. It noted that if all five looks fail, a `sleep 30` child of the stand-in may outlive the test by up to 30 s; the old test had the same exposure, so it is left as is.
- Linux, Bun 1.3.14, `bun run test` at `05eb046` → 1411 pass, 25 skip, 0 fail, 1436 tests, 2437 s; checkpointer conformance: same results as MemorySaver (its 10 failures are the runner's, shared with the baseline).
- Mac, Bun 1.4.5, `bun run test` at `05eb046` in the visible pane → 1385 pass, 51 skip, 0 fail, 1436 tests, 1248 s; checkpointer conformance: same results as MemorySaver. The start-look test passed. 1436 tests where `develop` had 1459: the fold of role drills removed duplicates (106 to 79) and the branches added tests of their own.
- Pre-push checks at `05eb046`: `/usr/bin/git diff origin/develop..HEAD` (2665 lines) through the scan → private doc 0, canary hits: 2; `git merge-base --is-ancestor 42489d02 HEAD` → yes; `origin/develop` still `e8ea7fb` after a fetch, so the push is a fast-forward.
- The owner's word, 2026-12-22: "Push + 升級". This server's shared Bun `~/.bun/bin/bun` → 1.3.14 (the official zip checked against `SHASUMS256.txt`; 1.3.11 kept as a backup outside the repository); Lottery Watchdog restarted on it → ports listening, `/health` ok, no errors in its journal; `Bun.semver.satisfies` of the default Bun against `engines.bun` → true. Then pushed to `develop` as a fast-forward from `e8ea7fb`.
