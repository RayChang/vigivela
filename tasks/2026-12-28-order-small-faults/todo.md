# 0.6.1: eight faults that real orders showed

Asked for on 2026-12-28: write the design, then have a fresh agent check it with `/cove`. The design is `design.md`, the trials behind it `trials/results.md`, the check `review.md`.

- [x] Read the code for each of the eight; try what could be tried (`trials/results.md`)
- [x] Write the design
- [x] A fresh agent checked it (`review.md`), and it was corrected by what was found
- [ ] `/cove` itself: only the user can start it (`disable-model-invocation`); their choice
- [ ] The user agrees to the design and to the sentences of the specification
- [ ] Slices 1, 3, 2 + 5 + 8, 4, 6, 7 (each red first, committed when done)
- [ ] A fresh verifier; the whole suite once on both machines; one real order
- [ ] The user's word for the release

## Acceptance

- The second request of the trial for item 1 holds nothing of the hidden file, and a verdict of a check is the same as before.
- During a whole order on 54,000 files no answer of the service takes over 1 s; an order cancelled during a copy starts no agent and leaves no copy.
- `bun run build`, `bun run typecheck` and `bun run test` pass on both machines, inside the time budget.

## Working notes

- `node_modules` in this worktree is a link to the one of `feature-worker-runs-commands`; it is not to be committed. Run `bun install` before building in earnest.
- Assumption: an order's files lie on a disk without copy-on-write clones on this server (ext4), so the copy cannot be made faster by cloning. To falsify: time `cp --reflink=always`.

## Results

(open)
