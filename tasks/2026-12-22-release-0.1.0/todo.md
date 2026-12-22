# Release 0.1.0

The owner's word, 2026-12-22: "先做第一版0.1.0" (make the first version, 0.1.0, first). The first version was defined by the owner on 2026-12-16 as a full run on a Claude Code subscription; `tasks/open-items.md` item 23 keeps `main` at the first commit until the formal release.

## Checklist

- [x] The code to release is the code both whole suites ran: `git diff --stat 05eb046 HEAD -- src test scripts package.json bun.lock tsconfig.json` → empty (only task notes changed after it). Whole suites at `05eb046`: Linux 1411 pass, 0 fail; Mac 1385 pass, 0 fail (`tasks/2026-12-22-release-prep/todo.md`).
- [x] `package.json` version and `dist/vigivela --version` → `0.1.0`.
- [x] Release notes: `release-notes.md` in this folder, drawn from `README.md`.
- [ ] Pre-push checks, then `develop` fast-forwarded to the release commit.
- [ ] `main` fast-forwarded to the release commit (`origin/main` is `42489d0`, an ancestor of `develop`).
- [ ] Annotated tag `v0.1.0` on the release commit, pushed.
- [ ] GitHub release `v0.1.0` from `release-notes.md`, marked latest.

## Decisions

- **Tag** `v0.1.0`, annotated, on the commit that adds this folder; `main` points at the same commit.
- **No program attached.** The README says there is no installer or released program in this version; the release points at building from source.
- **Known issues named, not fixed first.** The extra-usage cost warning and the wording of `doctor` after a logout (`tasks/2026-12-20-subscription-limit-wait/todo.md`) go in the notes; the owner asked for the release first.
- **Not in this release:** the Codex branch (`feature/codex-executor-login`, still off by default and not merged), the remaining slices of the audit trail, the plugin, the installer.

## Results
