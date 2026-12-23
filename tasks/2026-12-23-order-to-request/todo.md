# 0.3.0: from an order to a request the owner merges

Started on the user's word of 2026-12-23 ("開始", to writing the design of 0.3.0). The design is in [design.md](design.md). **Only the design is asked for; nothing is built before the user agrees to it.**

- [x] The direction, the plan and the code read; the claims about the gates tried with the product's own functions
- [x] The git steps tried in throwaway repositories (`experiments/git-steps.sh`), and a push with the login of `gh` as a dry run
- [x] A fresh reader held the design against the user's decisions and the code: FAIL, 15 findings, all answered in the text (the largest: what happens when too many faults are told, where the draft of the report lies, `take` from another branch)
- [x] The same reader looked at the corrected text: FAIL on two sentences (where the root is read; one document or two), 4 smaller points; all put right in the text, not read a third time
- [ ] The user's answers to the three questions, the five changed rules and the softened decision 21

## Open

- On the Mac `gh` says that its login is invalid when asked over SSH (2026-12-23). Whether that is so for a service in the owner's session, whose keychain is open, is not known. Slice 2 needs it to work there.
- Not tried: `take` while the owner is on another branch, and a project that is part of its repository (first drills of slice 1).
- Not measured: making an order's directory on the Mac.
- Which command is the right one for `open` in a project of several parts (a web page and an API).
