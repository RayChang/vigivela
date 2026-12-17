# Keeping Claude Code's login alive behind the wall

Step 1 of the first version (`docs/vigivela-implementation-plan.md`, "The first version"; record of the version: `tasks/2026-12-16-first-version/todo.md`, and of the trials: `tasks/2026-12-16-subscription-login-renewal/todo.md`, both on branch `docs/first-version-plan`). Branch `feature/claude-login-renewal`, from `feature/basic-policy-roles` at `7f3a350` (stacked on steps 2 to 4, all unmerged). The design is `design.md`.

## Decisions

- **The way (the user, 2026-12-16).** Way (a): the unmodified Claude Code renews its login before an order in a narrow wall of its own; Vigivela never reads, copies or passes on the login ("這三件事可以採取你的建議").
- **D9 of the first version (the user, 2026-12-17).** Paid usage credits are off on the user's account; `doctor` and `setup` add a note for every owner who chooses a subscription; no per-call spend cap in the first version.
- **D10 of the first version (the user, 2026-12-17).** The renewal never sees the `ant` sign-in; `doctor` warns where the wall is off and the machine holds one.
- **The renewal before every call, not once per order (main session, 2026-12-17).** An order's calls can be hours apart and the token's lifetime is not known; the program decides by itself whether to renew, and the call costs no tokens. To be revisited when the lifetime and the program's rule are known (`design.md`, "Not in it").

- **A login of Vigivela's own (main session, 2026-12-17; the user's to confirm).** The fresh reader showed that a login shared with the owner's own sessions cannot be renewed safely from behind a wall (the program's lock beside `~/.claude` cannot be given on Linux without showing the home directory, and a refresh token works once). So Claude Code signs in for Vigivela separately, into a directory only the service uses; the owner signs in once more. `design.md`, "Why a login of Vigivela's own".

## Design check (fresh reader, 2026-12-17)

Its findings on the first draft and how the second draft answers them:

1. Where the renewal and the stat live: a service-mediated action beside `spawn` runs it and takes the stat; the adapter names the command and reads the outcome.
2. The trials ran behind a hand-built wall, not Vigivela's; the `ant` sign-in is read while a login exists too; what changed in the directory: corrected in "What the trials settled".
3. The machinery: `write` paths in `WallNeeds` and `SpawnOptions` for both engines; an empty view as for the try-out; on a Mac a `write` path is not moved into the process's own home and `CLAUDE_CONFIG_DIR` names it as it is (a rename would replace the link); per-process closures on a Mac; the lock beside `~/.claude` cannot be given on Linux, answered by a login of Vigivela's own whose enclosing directory may be writable.
4. `reached_model` as `other` would be retried by the service: now `billing`. A 401 after a failed refresh is no longer `login_ended`: that needs the status to say not logged in, and a run failing as `login` after a renewal that failed blocks as `temporary_failure`. The usage phase `renewal` is a contract change, made additively.
5. D10 no longer needs a project or Claude Code as the executor; `XDG_CONFIG_HOME` dropped as unsupported; the Mac keychain case named as not covered.
6. "Per run", not "per call"; the queue per login directory is in the service's process.
7. Criteria for the lock at its real place and the rename reaching the real file; the live checks named as what the stand-in cannot prove.

## Checklist

- [x] The design with acceptance criteria (`design.md`)
- [ ] A reader who did not write it checks it against the design of autonomous delivery, the specification, the trials and the code
- [ ] Dispatch table, approved by the user
- [ ] Build, red first: the renewal call and its wall, the outcomes, the event, the two warnings; drills with the stand-in
- [ ] The specification, with the user's agreement
- [ ] The whole suite on Linux and on a Mac
- [ ] Results

## Open items

1. **Signing in for Vigivela on a Mac.** On a Mac the login of Vigivela's own must be kept as a file, and the program keeps a login in the keychain unless a write to it is refused. The sign-in of 2026-12-14 did that with the keychain's two services closed, and macOS showed a dialog whose "Reset To Defaults" must not be pressed (`tasks/2026-12-14-default-wall-and-agent-login/todo.md`, step 1). The renewal's closures (the authorization service and the security agent closed too) kept every dialog away in trials 2 and 3. Recommended: a trial on the Mac, on the user's word, of `claude auth login` into a new directory behind those closures; if no dialog comes up, `vigivela setup` and `vigivela doctor` show that command on a Mac. The live runs on a Mac (step 5) need it; the build with the stand-in does not.
