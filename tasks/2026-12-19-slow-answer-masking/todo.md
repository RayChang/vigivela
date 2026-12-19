# Masking a long unbroken text held the service up

Started 2026-12-19 on branch `bugfix/slow-answer-masking` from `develop` at `4e4d68e`. It is Open item 6 of `tasks/2026-12-19-usage-record/todo.md`; the user agreed to fix it as a step of its own ("go", 2026-12-19). One small change, so the main session wrote it and a verifier that did not write it checks it.

## Checklist

- [x] Measure the three masking rules on worst-case texts, and look for the same pattern elsewhere in `src/`
- [x] Tests first, seen red
- [x] Change the two slow rules
- [x] Compare old and new on many texts
- [x] Knowledge base: the lesson
- [x] Independent verification
- [x] `bun run build`, `bun run typecheck`, `bun run test`
- [ ] Ask before merging

## Acceptance criteria

1. Each of the three rules masks 40 000 characters of any of twelve shapes (letters, dashes, dots, at signs, the start of a key, …) in under a second. Red before the change.
2. What is masked does not change: for every text of up to six pieces from a small set, each changed rule gives what the plain pattern gives.
3. `bun run build`, `bun run typecheck` and `bun run test` pass, and no existing expectation changes.

## Working notes

- **Cause.** `[local]+@…` is tried again from every character of a run that holds no `@`, and each try reads to the end of the run. The time grows with the square of the length, and JavaScript does nothing else meanwhile, so the whole service stands still. The same holds for the token with dots in `src/store/login-holds.ts`, where a run with many dashes has a word boundary at every one.
- **Measured before**, 10 000 / 20 000 / 40 000 characters: `masked` of `src/executor/masking.ts` 228 / 910 / 3 645 ms for letters, and the same for dashes, dots, percent signs and `sk-`; the renewal's rule 242 / 972 / 3 888 ms for `a-a-a-…`, and quick for the rest. `masked` of `src/executor/model-api.ts` is quick for every shape and is not changed.
- **Where a long text comes from.** A refused answer is masked whole before it is cut to 65 536 characters, and so is what the program printed when it gave no result.
- **The address rule takes the whole run**, with the rest of an address where one follows, so a run is read once. A look behind ("only at the start of a run") was not used for it: after one address the next may begin in the middle of a run (`a@b.com1x@c.com`), and the second would then stay in the text.
- **The token rule looks behind.** Its first part ends where the run ends, so if the first possible start of a run fails, every later one does too.
- **The limit of 2 000 characters on a raw model name stays** (`src/executor/usage-facts.ts`). Its reason was this slowness; now it only says that such a text is no name.

## Results

Built at `cf7b139` from `4e4d68e`; `36c3ebd`, on which the whole suite ran, adds the documents.

| Check | Outcome |
|---|---|
| `test/unit/masking.test.ts` before the change | eight cases of 3.6 to 4.1 s against a limit of 1 s: seven of `masked`, one of the renewal's rule |
| The same after it | 4 pass; every case under 20 ms at 40 000 characters, and at most 63 ms at 1 000 000 for the shapes tried |
| Old and new rules on 3 000 000 random texts (a script outside the repository) | no difference; about 1.3 and 1.6 million of them had something masked |
| Independent verifier | PASS, no defect; its own 1 400 000 texts show no difference; seven mutations each killed by a test |
| `bun run typecheck` | no errors |
| `bun run test` | 1212 pass, 25 skip, 0 fail, 1237 tests in 102 files, 35 minutes; checkpointer conformance: same results as MemorySaver |

No existing expectation changed. Run on Linux before the merge. The whole suite ran on a Mac after it, on the same day: 0 fail (`tasks/2026-12-19-live-usage-check/todo.md`).

### Left as it is

- `withoutWallOff` in `src/service/executors.ts` has a pattern that takes 2.3 s on 40 000 spaces (the verifier's measurement). It is given the service's own short messages about the wall and the executors, so it is not changed. It matters only if it is ever given words from outside.
