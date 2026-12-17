# Keeping Claude Code's login alive behind the wall

Step 1 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"; record of the version: `tasks/2026-12-16-first-version/todo.md`, and of the trials: `tasks/2026-12-16-subscription-login-renewal/todo.md`, both on branch `docs/first-version-plan`). Branch `feature/claude-login-renewal`, from `feature/basic-policy-roles` at `9a719e1` (stacked on steps 2 to 4, all unmerged). The design is `design.md`.

## Decisions

- **The way (the user, 2026-12-16).** Way (a): the unmodified Claude Code renews its login before an order in a narrow wall of its own; Vigivela never reads, copies or passes on the login ("這三件事可以採取你的建議").
- **D9 of the first version (the user, 2026-12-17).** Paid usage credits are off on the user's account; `doctor` and `setup` add a note for every owner who chooses a subscription; no per-call spend cap in the first version.
- **D10 of the first version (the user, 2026-12-17).** The renewal never sees the `ant` sign-in; `doctor` warns where the wall is off and the machine holds one.
- **The renewal before every call, not once per order (main session, 2026-12-17).** An order's calls can be hours apart and the token's lifetime is not known; the program decides by itself whether to renew, and the call costs no tokens. To be revisited when the lifetime and the program's rule are known (`design.md`, "Not in it").

## Checklist

- [x] The design with acceptance criteria (`design.md`)
- [ ] A reader who did not write it checks it against the design of autonomous delivery, the specification, the trials and the code
- [ ] Dispatch table, approved by the user
- [ ] Build, red first: the renewal call and its wall, the outcomes, the event, the two warnings; drills with the stand-in
- [ ] The specification, with the user's agreement
- [ ] The whole suite on Linux and on a Mac
- [ ] Results

## Open items

1. **A login kept as a file on a Mac.** Behind the Mac wall the agent needs its login as a file, and the program keeps it in the keychain unless a write to the keychain is refused. Today it is made by hand (`tasks/2026-12-14-default-wall-and-agent-login/todo.md`, step 1), and macOS may show a dialog whose "Reset To Defaults" must not be pressed. A full run on a subscription on a Mac (step 5) needs it; nothing in `setup` makes it. Recommended: `vigivela setup` on a Mac starts Claude Code's own sign-in (`claude auth login`) for the owner in a directory of Vigivela's own, behind the same closures as the renewal's wall, so that the owner finishes the sign-in in the browser and no keychain dialog comes up; tried on the Mac first, on the user's word. It is the user's to decide whether it belongs to this step.
