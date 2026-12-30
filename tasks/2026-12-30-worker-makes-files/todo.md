# The worker runs commands that make files (0.8.3)

Design: `design.md`. Trials: `trials/results.md`. Branch `feature/worker-makes-files`, from `f43cae6`.

- [x] The intent, agreed by the user (2026-12-30)
- [x] Trials behind the wall on Linux and on the Mac
- [x] The design, read against the code by someone who did not write it
- [ ] The user's word on the design and on "on by default"
- [ ] Slices 1 to 5 (see the design, "Order of work")

## Working notes

- The version is 0.8.3: the user said "0.8.1", which was released on the same day already, and wanted it in the 0.8 line, before "Easy to install" (0.9.0).
- The user's own Mac shows the wall no directory of its own (`wall_directories` is not set there, read on 2026-12-30), so a tool written for `node` will not be found there until it is listed (design, D3).
- **Read against the code on 2026-12-30: 14 findings on the first draft, all taken.** The heaviest: commands in the worker's own copy could leave something that the agent's program runs inside its wall, which has the login and the network. Hence the second copy (A2, A3), which also settles by-products, checks that pass on them, and who wrote a file.
- **Read a second time after the rewrite: 8 findings, all taken.** The heaviest: the service itself, outside every wall, writes into a copy that a command may have filled with links (A3, "hostile ground"). These last corrections were not read again by another; slice 1 is to be checked against them.
- Found on the way, in the product as it is: a `.git` below the root is not kept out of an import (B2).
