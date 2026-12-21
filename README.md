# Vigivela

Vigivela is a CLI tool for managing work within a project. You submit a request, leave the conversation, and later use the work order ID to check progress, answer a question, or retrieve the result.

A local background service keeps track of each order after you leave. It clarifies the request into criteria you agree to, has a coding agent do the work behind a sandbox wall, checks the result against the order, and keeps a report of what was checked, which criteria passed and what remains open.

This is version 0.1.0, the first version: it runs fully with Claude Code signed in on a Claude subscription, on Linux and on macOS.

## Requirements

- **Linux or macOS.**
- **Bun** in the range `package.json` names: 1.3.14 or newer, except 1.4.0. On the Mac where releases were measured, Bun 1.3.11 lost its environment behind the wall, and 1.3.12, 1.3.13 and 1.4.0 built executables that macOS stopped at once.
- **Claude Code**, installed so that the service finds the program `claude` on its `PATH` (or names it with `VIGIVELA_CLAUDE`). A Claude subscription is enough; no API key is needed. Vigivela can also call the Anthropic API directly with a key of yours instead.
- **On Linux**, for the default sandbox wall: `bubblewrap`, `socat` and `ripgrep`, and a kernel that allows unprivileged user namespaces. `vigivela setup` names what is missing and the command that installs it on your system.
- **On macOS**, nothing more: the wall uses the system's `sandbox-exec`.

## Build from source

There is no installer or released program yet. Build the executable with Bun:

```sh
git clone https://github.com/RayChang/vigivela.git
cd vigivela
bun install
bun run build
```

The executable is `dist/vigivela`, the CLI and the service in one file. Put it, or a link to it, in a directory on your `PATH`.

## First steps

On a new machine, run `vigivela setup` once. It checks the sandbox, asks which AI does the work and who pays, and offers a short try-out:

```sh
vigivela setup
```

When you choose Claude Code, Vigivela runs it with a login of its own, separate from yours, signed in with Claude Code's own sign-in: `vigivela login` does that again later (to change the account, or once the login has ended), and `vigivela logout` clears it. Your own Claude Code login is never used, read or changed.

Then register a project and submit a request from inside it:

```sh
cd path/to/your/project
vigivela init
vigivela submit "On the settings page, the Save button stays disabled after a valid change."
```

`submit` prints the order ID. Keep it to follow the order:

```sh
vigivela list                 # the orders of this project
vigivela status <orderId>     # state, the question or decision waiting for you, the next action
vigivela wait <orderId>       # returns when the order needs you or is closed
vigivela report <orderId>     # the closure report
```

When an order waits for you, answer with `vigivela reply`, or decide with `approve`, `return`, `cancel`, `retry` or `fail`. `vigivela doctor` changes nothing and says what would block an order. `vigivela help` lists every command and option.

When Claude Code reaches a usage limit of the subscription (the five-hour or the weekly one), the order uses none of its attempts: the service waits until the limit resets and goes on by itself.

**Extra usage costs money.** If usage credits (extra usage) are turned on for your Claude account, Claude Code goes on past the plan's limits at pay-as-you-go prices, and Vigivela cannot tell from Claude Code when that happens. Turn them off, or set a monthly spending limit, in your Claude account if you want a subscription's work never to cost more.

## The service

The CLI starts the service when it is needed. To keep it running under systemd on Linux:

```sh
vigivela service unit > ~/.config/systemd/user/vigivela.service
systemctl --user daemon-reload && systemctl --user enable --now vigivela.service
```

## Where Vigivela keeps things

| What | Where | Moved by |
|---|---|---|
| Database, `service.log`, the machine's key file | `$XDG_STATE_HOME/vigivela` (by default `~/.local/state/vigivela`) | `VIGIVELA_STATE_DIR` |
| The service's socket | `$XDG_RUNTIME_DIR/vigivela`, or `vigivela-<uid>` in the temporary directory where that is not set | `VIGIVELA_RUNTIME_DIR` |
| Vigivela's own Claude Code login | `vigivela-claude/login` beside the state directory (by default `~/.local/state/vigivela-claude/login`) | `VIGIVELA_CLAUDE_LOGIN_DIR` |
| A project's keys, never shown to an executor | `.vigivela/secrets/keys.env` in the project | |

`service.log` is cut at 10 MiB, and four older files are kept.

## Not in this version

- Codex CLI: `setup` lists it as not available in this version. Other model providers than Anthropic.
- The Claude Code plugin, for submitting orders from a Claude Code conversation.
- An installer and released programs.
- Learning from closed orders.

## Documentation

- [Product definition](docs/vigivela-product-definition.md) and [product requirements](docs/vigivela-PRD.md)
- [Implementation specification](docs/vigivela-implementation-spec.md) and [implementation plan](docs/vigivela-implementation-plan.md)
- The knowledge base of decisions and lessons, under [`kb/`](kb/)

## License

Apache License 2.0. See [LICENSE](LICENSE).
