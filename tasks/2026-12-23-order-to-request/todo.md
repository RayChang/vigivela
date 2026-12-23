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
- [x] Its second look: PASS. It ran the token over HTTP and `gh`/`glab` against stand-ins as well. What stays open by its word: the same change by somebody else, made at the remote between the last fetch and the first push, still counts as the merge; the scrub of a password was read and not run by it (`test/unit/remote.test.ts` runs it)
- [x] The whole suite on both machines at `30a5d74`, slices 1 and 2 together, time budget ok and exit 0 on both. Linux: 1569 pass, 25 skip, 0 fail, 284.85 s. Mac: 1544 pass, 50 skip, 0 fail, 134.62 s
- [x] What the Mac's earlier runs found: a check that calls git (see Open); a drill of the wall that killed the service before the watcher was gone, a fault of the drill (a delay put in on purpose failed the old order twice and the new one never); one unit test of 11 s, now with one clone for all its cases
- [ ] One try at GitHub and one at GitLab, each with a private throwaway project of the user's and their word. Until then both count as not tried

## Open

- `glab` is on neither machine, and on the Mac `gh` says that its login is invalid when asked over SSH (both looked at 2026-12-23). Neither is needed for the default way any more.
- Not tried: a push from the service on the Mac, where the SSH key may be held by 1Password.
- **On a Mac a check that calls git fails behind the wall as it is set up**: `/usr/bin/git` starts the one under `/Library/Developer`, which the wall does not show, and says "No developer tools were found". Found by the Mac's first run of slice 1 (2026-12-23); the wall's list is the one of 2026-12-14. Probably the same for the other programs Apple ships this way (`make`, `cc`, `python3`); not tried. The machine's owner can name the directory today (`VIGIVELA_WALL_READ`, tried). `vigivela setup` does not offer it, because the wall itself comes up. Proposed: setup looks for it on a Mac and asks the owner whether the wall may show it, to be read only. Needs the user's word, since it touches what the wall shows on their machine.
- Not measured: making an order's directory on the Mac.
- Which command is the right one for `open` in a project of several parts (a web page and an API).
