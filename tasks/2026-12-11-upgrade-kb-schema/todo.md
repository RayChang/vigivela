# Upgrade the knowledge base schema

User request (2026-12-11, zh-TW): "升級", after the KB lint reported `schema-version` (the project schema predated template versioning). Branch `docs/upgrade-kb-schema` from `develop` at `88dbfc9`.

## Checklist

- [x] 1. Inventory the gap: `diff kb/schema.md .agents/skills/kb-wiki/assets/schema.md`. Project customizations: the name, the six categories with annotations, the Capture rule for `lessons/`. Everything else was an older form of template text.
- [x] 2. Rebuild `kb/schema.md` from template v1 with those customizations kept verbatim (the user's request counts as approval, per the skill's Migrate step 2).
- [x] 3. Migrate steps 3–8: AGENTS.md already has the `## Knowledge Base` section; logs are already per developer; `summaries/` and `overview.md` exist and every raw source has a summary; the index has its Sources section. Nothing to add. No content page rewritten (step 9).
- [x] 4. Lint and log.

## Results

| Check | Result |
|---|---|
| Removed schema lines | Only older forms of template lines (`diff` of HEAD vs new: 11 `<` lines, each replaced by its template v1 wording). |
| KB lint | 0 errors, 0 warnings, 0 info (before: 0 errors, 1 warning `schema-version`). |
| Build, typecheck, test | exit 0 / 0 / 0; 70 pass, 0 fail. (A first draft of this row said no code reads `kb/`; `grep` showed `src/project/discovery.ts:11` and `test/unit/discovery.test.ts` do, for the KB index of a project being registered, not this repository's schema. The suite was run instead of relying on that reading.) |
