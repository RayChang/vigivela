# Codex: a lowest version instead of an exact one (0.3.1)

Started on the user's word of 2026-12-24: "這樣不對吧 應該是最低支援 0.179.0 0.180.0 應該要能支援 不能鎖死在 0.179.0". Branch `bugfix/codex-minimum-version` in `.worktrees/bugfix-codex-minimum-version`, from `38fb758`.

## What is to be true

- Codex 0.179.0 and every later version is taken, an earlier one is refused with what to do.
- An order does not end because a later Codex sends a notice nobody knew before.
- An owner who updates Codex need not restart the service to be told so.

## Decisions

- **No highest version.** What the exact version stood for is checked in every call: the thread says it is isolated, has no environment and is of the version that was started; only known kinds of item may occur in a turn; a request of the server other than a tool call is refused. The wall is the same. An owner can name an older program with `VIGIVELA_CODEX`.
- **An unknown notification is passed over, unless its name says that something acts** (`ACTING` in `src/executor/codex-protocol.ts`): a command, a hook, a process, a file change, an MCP server, an environment, a kind of item nobody knows; or that the thread is gone, or that its settings, goal or queue changed. A notification asks nothing of the service.
- **A failed preparation is tried again only when the program behind the name is another one** (path, inode, size, time), when something asks for Codex. So `doctor` does not copy an old Codex of 300 MB each time for an owner who uses Claude Code.
- A policy that is held stays until the service stops, as before: calls run on its copy.
- A pre-release above the lowest version is taken (`0.181.0-alpha.13`), one of the lowest version itself is not.

## Checks

- [x] Schemas of 0.179.0 and 0.180.0 (`generate-json-schema --experimental`) compared: the same 88 notifications and 10 server requests; in what Vigivela sends and reads only optional fields were added
- [x] `thread/start` of both real programs, without a login: the same acknowledgment
- [x] A whole turn of both real programs through `runTurn`, against a stand-in for the provider: one tool call, the answer, exit 0; the tools the model is offered are the same, Vigivela's own only
- [x] Unit tests; each of the three changes undone in turn, and a test went red each time
- [x] The built program with a state directory of its own: 0.172.0 behind the name (a stand-in that only says its version), then the real 0.180.0, the same service process: "too old", then only the login missing. On Linux and on a Mac
- [x] Verifier: PASS on `7299ab8`. Put right after it: a second look refused before its call was recorded with the version "unknown"; notices of an archived thread or of changed settings, goals and queues are refused as before; a version of endless digits. Left: `wall.look` prepares an unusable Codex anew each time it is asked for, as it did before
- [x] Whole suites on Linux and on the Mac, at `8aa2616`
- [x] Release 0.3.1, on the user's word of 2026-12-24 ("如果測試都過了確認 0.180.0 (0.179.0 以上) 那就發佈 0.3.1")
- [x] A real order with 0.180.0 on a subscription: run on the Mac on 2026-12-24 in the live try of the skill (`tasks/2026-12-24-agent-order-skill/todo.md`, Results, step 2); intake and work both recorded 0.180.0, 4 of 4 criteria passed, taken in

## Results

- Starting commit `38fb758`; the change is `7299ab8` and `8aa2616`. What follows them is a record only.
- `bun run test` at `8aa2616`: Linux 1622 pass, 25 skip, 0 fail, 295.8 s, time budget ok, exit 0; Mac 1597 pass, 50 skip, 0 fail, 129.75 s, time budget ok, exit 0. `bunx tsc -p tsconfig.json`: exit 0.
- Verifier: PASS on `7299ab8`, PASS on the corrections in `8aa2616`.
- Done later the same day, see the step above. It was pending: a real order with Codex 0.180.0 on a subscription. It needs a sign-in by a person: `vigivela setup`, choose Codex CLI, then `vigivela submit`.
