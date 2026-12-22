# Release 0.1.0

The owner's word, 2026-12-22: "先做第一版0.1.0" (make the first version, 0.1.0, first). The first version was defined by the owner on 2026-12-16 as a full run on a Claude Code subscription; `tasks/open-items.md` item 23 keeps `main` at the first commit until the formal release.

## Checklist

- [x] The code to release is the code both whole suites ran: `git diff --stat 05eb046 HEAD -- src test scripts package.json bun.lock tsconfig.json` → empty (only task notes changed after it). Whole suites at `05eb046`: Linux 1411 pass, 0 fail; Mac 1385 pass, 0 fail (`tasks/2026-12-22-release-prep/todo.md`).
- [x] `package.json` version and `dist/vigivela --version` → `0.1.0`.
- [x] Release notes: `release-notes.md` in this folder, drawn from `README.md`.
- [x] Pre-push checks, then `develop` fast-forwarded to the release commit.
- [x] `main` fast-forwarded to the release commit (`origin/main` is `42489d0`, an ancestor of `develop`).
- [x] Annotated tag `v0.1.0` on the release commit, pushed.
- [x] GitHub release `v0.1.0` from `release-notes.md`, marked latest.

## Decisions

- **Tag** `v0.1.0`, annotated, on the commit that adds this folder; `main` points at the same commit.
- **No program attached.** The README says there is no installer or released program in this version; the release points at building from source.
- **Known issues named, not fixed first.** The extra-usage cost warning and the wording of `doctor` after a logout (`tasks/2026-12-20-subscription-limit-wait/todo.md`) go in the notes; the owner asked for the release first.
- **Not in this release:** the Codex branch (`feature/codex-executor-login`, still off by default and not merged), the remaining slices of the audit trail, the plugin, the installer.

## Results

Release commit `806d075` ("prepare the notes of version 0.1.0"), 2026-12-22.

- Pre-push checks at `806d075`: `/usr/bin/git diff origin/develop..HEAD` through the scan → canary hits: 2; no home path, e-mail address or other project's name in it; `git merge-base --is-ancestor` → `origin/develop` (`d67da0f`), `origin/main` (`42489d0`) and `42489d02` are all ancestors.
- `git push origin 806d075:refs/heads/develop` → `d67da0f..806d075`; `git push origin 806d075:refs/heads/main` → `42489d0..806d075`. After a fetch both are `806d075`.
- `git tag -a v0.1.0 806d075`, pushed → `refs/tags/v0.1.0` (annotated, `3edfdd3`) peels to `806d075`.
- `gh release create v0.1.0 --verify-tag --title "Vigivela 0.1.0" --notes-file release-notes.md --latest` → https://github.com/RayChang/vigivela/releases/tag/v0.1.0, not a draft, not a pre-release, no assets.
- The repository's default branch is `main`, which until this release held the first commit only; `gh api repos/RayChang/vigivela/readme` now finds `README.md`.
