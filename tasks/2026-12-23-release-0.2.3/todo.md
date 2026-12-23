# Release 0.2.3: small faults, two experiments, and a guard

The scope as agreed on 2026-12-23: items 2 and 3 of the list below, two experiments that change no product, and, added the same day after an experiment did harm, a guard for the wall on a Mac. The other items wait for a version of their own (`tasks/2026-12-23-direction/plan.md`).

## Checklist

- [x] A token that no word names is masked in a provider's error (`164959f`). Verified in a fresh context: PASS.
- [x] `vigivela wait` tells a fault of its own as one; a trial of the notify program left open says that it may still be set (`c9f6989`). Same verification: PASS.
- [x] On a Mac nothing is started where a signal leaves the sandbox (`bc2682e`). Verified on Linux with harmless copies: PASS. What only a Mac can show is the next item but one.
- [x] The two experiments: [experiments/results.md](experiments/results.md).
- [x] The whole suite on Linux at `bc2682e` (later commits touch only `tasks/`): 1,513 passed, 25 skipped, 0 failed, 298.8 s of the 350.7 s allowed, exit 0.
- [x] The whole suite on the Mac at `5cf022b`, at the user's word ("那你直接去 Mac 上測試"): 1,488 passed, 50 skipped, 0 failed, 142.6 s of the 156.3 s allowed, exit 0. Before it, one run behind the wall as shipped: the system answers "Operation not permitted" for a process outside, so the wall starts, and that process ran on.
- [x] What goes out was searched for private things: none. Version and [release notes](release-notes.md) written.
- [x] Release, on the user's word of 2026-12-23 ("好，發佈 0.2.3").

Seen and left as it was: an answer cut off in the middle, from a service that dies while it writes, ends `vigivela wait` with "did not answer with a line of JSON" instead of going on. It did so before (`src/client/client.ts`, `rpc`).

## The list first proposed

Asked for by the user ("好", to listing what 0.2.3 holds). Not agreed as a whole; kept for what comes later.

| # | What | Where | How it is shown |
|---|---|---|---|
| 1 | Codex is asked once more for an answer that cannot be read, for the work and for the roles, with the rules Claude Code's correction run has (`changedByCorrection`) | `src/executor/codex.ts`; the specification's sentences on correction runs | Unit tests and a drill with the stand-in; two ordinary orders live on the Mac (the correction itself cannot be brought about with the real program) |
| 2 | A key or token without `Bearer` or `sk-` in a provider's error is masked before it is kept | `src/executor/masking.ts` | Unit tests |
| 3 | `vigivela wait` says a fault of its own as such, not "the service has not answered"; a notify trial that outlasts the command says that the setting may still be saved | `src/cli/wait.ts`, `src/cli/setup.ts` | Unit tests or the drills there |
| 4 | Codex's preparation: guarded while the service stops; looking for the program again does not hold the service (up to 5 s today) | `src/executor/codex-launch.ts` | Unit tests |
| 5 | **Taken out by the user, 2026-12-23** ("不能刪"): the client for OpenAI's API stays, for a user of `vigivela setup` who brings a key of OpenAI's. Nothing calls it yet; setup's model API takes an Anthropic key only | `src/executor/openai-responses.ts` | |
| 6 | The suite's time budget holds only the machines named in it, not every machine of the same system and number of cores | `scripts/test-budget.ts` | Its unit tests |
| 7 | Sentences that are behind: the roles were tried with real models; the two cost faults are fixed; what setup's model API takes today | the specification ("Left for later stages"), the implementation plan, a comment in `src/project/policy-file.ts` | Read against the code by a fresh reader |

Left out, and where it goes:

- To 0.3.0, which is about acceptance: a canary run that waits out a used-up limit; `doctor` telling of a held gate; a canary case that says what its order changed.
- To no version: what only the model API meets (its correction run, a role's wait at a limit without a named end, the owner's spend limit at the provider). It cannot be tried without a paid key, and nobody here uses it. Going on from a work copy cut off half-done, the former choices at the bound of a role's wait, one answer for the payer of all projects, telling of paid extra usage: each is a new behaviour and asks for a design.

Needs the user's word: this scope; the change of `docs/` (1 and 7); the live run on the ChatGPT subscription (1).
