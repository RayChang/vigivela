# Organize the project documents

User request (2026-12-11, zh-TW): merge the docs branch into develop, then organize the project's documents into directories and fold them into the kb-wiki knowledge base where possible.

Branch `docs/organize-project-docs`, worktree `.worktrees/docs-organize-project-docs`, from `develop` at `6176289`.

## Checklist

- [x] 1. Merge `docs/product-definition` into `develop` (merge commit `93c214a`, develop fast-forwarded to it).
- [x] 2. Move the maintained documents (product definition, PRD, implementation plan, implementation spec) to `docs/`; update every reference (AGENTS.md, test comment, KB `sources:`, task files).
- [x] 3. Move the historical documents (`SESSION-HANDOFF.md`, `vigivela-understanding.md`) to `kb/raw/sources/`; delete the root `show-me-vigivela.html`, a byte-identical copy of `kb/raw/sources/show-me-vigivela.html`.
- [x] 4. Ingest the two new raw sources (summary pages, cascade, index Sources, log).
- [x] 5. Bring the KB pages built from the 2026-12-10 PRD snapshot in line with the maintained PRD (Outdated breadcrumbs, citations to `docs/vigivela-PRD.md`); the overview says where each kind of document lives.
- [x] 6. Checks: no reference to an old path remains (grep); KB lint has no new error; `bun run build`, `bun run typecheck`, `bun run test` exit 0.
- [x] 7. Independent read-only verifier; then commit and fast-forward `develop`.

## Acceptance

- `git ls-files | grep -E '^[^/]+\.(md|html)$'` lists only `AGENTS.md` and `CLAUDE.md`.
- `grep -rnE "(^|[^/])(vigivela-(PRD|product-definition|implementation-plan|implementation-spec)\.md)" AGENTS.md test kb/wiki tasks` shows no bare old path except inside log entries and the PRD summary, which name the raw snapshot.
- KB lint: no `broken-link`, `un-ingested` or `raw-drift` finding.
- Build, typecheck and test exit 0.

## Working notes

- Why the maintained documents are not in `kb/raw/sources/`: the KB treats raw sources as immutable snapshots (schema "Immutable source documents — read only, never modify"; skill invariant "Never modify or delete anything under `kb/raw/`"). The product definition, PRD, plan and spec are edited as the product changes (the spec changed today), so they live in `docs/` and the wiki cites them by repository path, as `decisions/` pages already cite task files. Historical documents that nobody edits any more fit the raw-source rule and move into the KB.
- File names are kept, so links between the four documents keep working and searches for the old names still find them.
- `kb/raw/sources/vigivela-PRD.md` stays: it is the 2026-12-10 snapshot that the existing summary records by sha256, and the one `vigivela-understanding.md` and `show-me-vigivela.html` link to.
- Dispatch: one dependent chain of small documentation edits, so no implementation workers; the work stays in the main session and a read-only `dispatch-verifier` checks it.
- Follow-up for another branch: `feature/chinese-page-translation` edits the root `show-me-vigivela.html`, which this change deletes. Merging it later gives a modify/delete conflict; the translated page would go to `kb/raw/sources/` as a new source (the KB keeps the English original unchanged).

## Results

| Check | Result |
|---|---|
| Moves | Six renames at 100% similarity; the deleted root `show-me-vigivela.html` was byte-identical to `kb/raw/sources/show-me-vigivela.html` (`cmp`). |
| Root documents | `git ls-files \| grep -E '^[^/]+\.(md\|html)$'` lists only `AGENTS.md` and `CLAUDE.md`. |
| References | Old-path grep: the remaining bare names are `sources:` frontmatter naming raw snapshots, log entries and this file. Every relative markdown link in `docs/`, `kb/` and `AGENTS.md` resolves (script, 0 unresolved). |
| KB lint | 0 errors, 1 warning (`schema-version`, the same as before this change: the human-owned schema predates template versioning; Migrate is the user's call). |
| `bun run build` / `typecheck` / `test` | exit 0 / 0 / 0; 70 pass, 0 fail across 20 files. |
| Independent `dispatch-verifier` | VERDICT: PASS. Two minor findings, both fixed: `decisions/sqlite-record.md` still named a web decision (now aligned with an Outdated breadcrumb), and repeated lint runs had added three lint entries to the log (collapsed to one). |

