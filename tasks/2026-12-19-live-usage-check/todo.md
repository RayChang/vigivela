# One sitting with the real Claude Code: usage fields, correction run, streaming, schema pattern

Item E5 of `tasks/2026-12-18-mechanism-improvements/plan.md`. Branch `test/live-usage-check` from `develop` at `a3a77e7`. The user agreed on 2026-12-19 ("Go") to two things in this order: the whole suite on the Mac, then, when it passes, these four checks on their subscription, estimated at 100 000 to 200 000 tokens with cached input counted.

## Questions

1. What does the real program write into `modelUsage`, `num_turns`, `duration_ms` and `subtype`, and is the order's total, taken from `usage`, lower than what the models add up to (Open item 1 of `tasks/2026-12-19-usage-record/todo.md`)?
2. Does the correction run mend a refused answer, and is the usage of both runs kept?
3. Does `stream-json` with `--json-schema` still give the checked answer in the last event? (E3 rests on it.)
4. Does the program's check of the answer accept a `pattern`, and hold the model to it?

## Checklist

- [ ] The whole suite on the Mac at `a3a77e7`: the plan asks for Linux and a Mac before a merge, and the usage record and the masking fix were merged on Linux alone
- [x] `scripts/live-claude-code.ts` records the new fields of every call, and `--misnamed-check` brings about the pilot's fault; a dry test against the stand-in
- [x] `probe.ts` for questions 3 and 4, tried against a stub
- [ ] The four checks, each once
- [ ] The answers written down; what follows from them proposed to the user

## Rules of the sitting

- Each check runs once. One that does not bring about what it looks for is recorded as such and not tried again without the user's word.
- The login is Vigivela's own, named by `VIGIVELA_CLAUDE_LOGIN_DIR`; its file is never opened. The orders run in a service and a project of their own in a temporary directory, behind the sandbox runtime wall.
- Nothing of the login, the plan or a path of the machine goes into a record.

## Results

(to be written)
