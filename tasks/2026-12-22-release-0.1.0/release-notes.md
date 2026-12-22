# Vigivela 0.1.0

The first version of Vigivela: a CLI tool and a local background service for managing work within a project. You submit a request, leave the conversation, and later use the work order ID to check progress, answer a question, or retrieve the result.

It runs fully with Claude Code signed in on a Claude subscription, on Linux and on macOS. No API key is needed; calling the Anthropic API directly with a key of your own is the other option.

## What it does

- **Orders that outlive the conversation.** `vigivela submit` returns an order ID. `list`, `status`, `wait` and `report` follow it; `reply`, `approve`, `return`, `cancel`, `retry` and `fail` answer it when it waits for you.
- **Agreed criteria, checked results.** The service clarifies the request into criteria you agree to, has the coding agent do the work behind a sandbox wall, checks the result against the order, and keeps a closure report of what was checked, which criteria passed and what remains open.
- **A sandbox wall.** On Linux the work runs behind bubblewrap with a network proxy; on macOS behind the system's `sandbox-exec`. A project's keys in `.vigivela/secrets/` are never shown to the agent.
- **Vigivela's own Claude Code login.** `vigivela setup` signs Claude Code in for Vigivela alone with Claude Code's own sign-in; `vigivela login` does it again and `vigivela logout` clears it. Your own Claude Code login is never used, read or changed.
- **Usage limits wait, they do not fail.** When Claude Code reaches the subscription's five-hour or weekly limit, the order uses none of its attempts: the service waits until the limit resets and goes on by itself.
- **A service that runs unattended.** The CLI starts it when needed; `vigivela service unit` writes a systemd user unit. `service.log` is cut at 10 MiB with four older files kept. `vigivela doctor` says what would block an order and changes nothing.

## Requirements

- Linux or macOS.
- Bun 1.3.14 or newer, except 1.4.0 (`package.json` engines: `>=1.3.14 <1.4.0 || >=1.4.1`).
- Claude Code on the service's `PATH`, or named with `VIGIVELA_CLAUDE`.
- On Linux: `bubblewrap`, `socat`, `ripgrep`, and a kernel that allows unprivileged user namespaces. `vigivela setup` names what is missing.

## Install

There is no installer or released program yet. Build from source:

```sh
git clone https://github.com/RayChang/vigivela.git
cd vigivela
git checkout v0.1.0
bun install
bun run build
```

The executable is `dist/vigivela`, the CLI and the service in one file. Then run `vigivela setup`; the README walks through the first day.

## Not in this version

- Codex CLI: `setup` lists it as not available in this version. Other model providers than Anthropic.
- The Claude Code plugin, for submitting orders from a Claude Code conversation.
- An installer and released programs.
- Learning from closed orders.

## Known issues

- **Extra usage costs money.** If usage credits (extra usage) are turned on for your Claude account, Claude Code goes on past the plan's limits at pay-as-you-go prices, and Vigivela cannot tell from Claude Code when that happens. Turn them off, or set a monthly spending limit, if a subscription's work should never cost more.
- After `vigivela logout`, `vigivela doctor` names two problems: the right one ("Run \"vigivela login\" to sign in.") and one about the macOS keychain that proposes the model API executor, which is beside the point once Vigivela's own login is cleared.

## License

Apache License 2.0.
