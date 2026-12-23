# 0.3.0: from an order to a request the owner merges

Started on the user's word of 2026-12-23 ("開始", to writing the design of 0.3.0). The design is in [design.md](design.md). The user agreed in principle the same day, and to begin with slice 1.

- [x] The direction, the plan and the code read; the claims about the gates tried with the product's own functions
- [x] The git steps tried in throwaway repositories (`experiments/git-steps.sh`), and a push with the login of `gh` as a dry run
- [x] A fresh reader held the design against the user's decisions and the code: FAIL, 15 findings, all answered in the text (the largest: what happens when too many faults are told, where the draft of the report lies, `take` from another branch)
- [x] The same reader looked at the corrected text: FAIL on two sentences (where the root is read; one document or two), 4 smaller points; all put right in the text, not read a third time
- [x] The user's answers, 2026-12-23: agreed in principle. Their change: not GitHub alone; for now the logins of `gh` and `glab`, a token of its own later; Vigivela must find out which service a project uses
- [x] Their second change, the same day: plain `git` commands by default, `gh` or `glab` only where the owner names them; stop and let the owner type a password where one is needed; a token of the project's own named with `vigivela config`. Slice 1 is untouched by it
- [x] Slice 1: the order's own directory, and `take`. Built on `feature/order-own-directory` (2026-12-23), local. A fresh verifier: FAIL with four findings, three put right and one written down in the design; the second time PASS, with one more small gap, closed after it
- [ ] Slice 2: the service (`git` for all, then `gh` and `glab`)
- [ ] Slice 3: judging by itself
- [ ] Slice 4: placing
- [ ] Slice 5: `open`, `fault`, `numbers`, the documents

## Slice 2 in parts

- [x] Reaching a remote with plain git: which one, whose, fetch, push, a merge seen in the main line (`src/engine/remote.ts`)
- [x] Secrets looked for before anything leaves, and the text of the request (`secret-search.ts`, `request-text.ts`)
- [x] An order sent, waited for and closed by itself; `vigivela push`, `vigivela config delivery`, `take --merged`
- [x] `gh` and `glab` where the owner names them, against stand-ins only
- [x] A fresh verifier: FAIL, five findings, all answered. The worst: a commit that only spoke of an order ("We spoke of Vigivela-Order: … yesterday") closed it as merged. Now the ID must stand on a line of its own, in a commit that changes every file of the order. The others: the time budget had no entries for the new files; a password with an `@` in it was cut only in part; the same change by somebody else, made before the branch was sent, counted as the merge; the finding of a slow look could close a newer result
- [ ] Its second look
- [ ] The whole suite on Linux, on the commit after these corrections (the run before them: 1568 pass, 25 skip, 0 fail, 285.54 s)
- [ ] The whole suite on the Mac, for slices 1 and 2 together, with its time budget entries
- [ ] One try at GitHub and one at GitLab, each with a private throwaway project of the user's and their word. Until then both count as not tried

## Open

- `glab` is on neither machine, and on the Mac `gh` says that its login is invalid when asked over SSH (both looked at 2026-12-23). Neither is needed for the default way any more.
- Not tried: a push from the service on the Mac, where the SSH key may be held by 1Password.
- Slice 1 was run on Linux only. The Mac's suite comes at the end of slice 2, and its time budget needs entries for `drill-order-branch.test.ts` and `repository.test.ts` then.
- Not measured: making an order's directory on the Mac.
- Which command is the right one for `open` in a project of several parts (a web page and an API).
