# Clean-up of the public history

The user decided on 2026-12-20 to clear item 22 of `tasks/open-items.md`, and to do it first once the weekly limit had reset: three kinds of details stood in the public history from before 2026-12-12. They are the account name of the user's Mac in a path, the home path of the user's server, and the name of another product of the user.

## What was done

- The paths became `~` and the product's name became Acme, in every commit: in files, in file names and in commit messages. The pilot of the first version is therefore called the Acme pilot everywhere.
- Commit IDs named in files and messages follow their commits, so the records still point at the right ones. One digest of a changed file followed the file.
- Commits that had a signature were signed again with the key of the user's server, because a changed commit loses its signature. 51 of them had carried another key.
- The author's name and mail address stay. They were not on the list, and the user was told so before the push.

## Checklist

- [x] Back up every branch outside the repository, and verify the backup.
- [x] Rewrite a separate copy; the working copies stay untouched.
- [x] Compare the old and the new history commit by commit, with a script that shares no code with the rewrite.
- [x] A fresh-context verifier checks the copy with scripts of its own.
- [x] The user puts the copy in the place of the published history (a forced push, guarded by the expected old commits).
- [x] Search a fresh download from GitHub.
- [x] Move the work in progress and the Mac's copy to the new history.
- [ ] Ask GitHub Support to remove the old commits (the user; the request is drafted for them).
- [ ] Remove the old branches and worktrees (needs the user's word; list them first).

## Results (2026-12-21)

| Check | Result |
|---|---|
| Commits, old and new, over all local branches | 419 and 419; authors, dates and parents equal |
| File contents over the whole history | 1541 equal, 391 changed, each only as described above |
| Hits of the cleared strings in a fresh download from GitHub | 0; the search found the word it was sure to find |
| `git fsck --full --strict` | clean |
| `bun run typecheck`, `bun run build` on the rewritten `develop` | pass |
| `bun test test/unit test/contract` and one integration file whose comment changed | 557 pass, 5 skip, 0 fail |
| Verifier | PASS; two slips of grammar ("a Acme"), corrected afterwards |

**Not run:** the whole suite, on Linux and on the Mac. No file under `src/` changed.

The way to the result: `git filter-repo` was tried first. It drops signatures and left three commit IDs behind that a file named before it had reached those commits, so a script of our own built the new commits in order of date.

## Open items

1. GitHub shows an old commit to whoever knows its ID (seen on 2026-12-21, after the push). Its documentation says Support removes such commits only where it judges the data sensitive and the risk cannot be removed by changing a credential. It may refuse. Deleting the repository and making it anew is the other way; it has not been looked into.
2. **What keeps the details from coming back.** A copy with the old history must never be pushed: before a push, check that the outgoing commits stand on `origin/develop`. Search the outgoing diff for the cleared strings. This record does not name them, nor any old commit ID, because either would lead a reader to the old content.
3. The old-to-new list of commit IDs is kept with the backup, outside the repository.
