# Vigivela 0.2.0

Vigivela now works with a second coding agent: besides Claude Code, Codex CLI can do an order's work, signed in on a ChatGPT subscription. This version also keeps a full audit trail of what each call was sent and did, lets an owner say what a check does not cover, and records in every report how the order was closed.

## What is new

- **Codex CLI as a coding agent.** `vigivela setup` lists it beside Claude Code and the model API. It needs Codex CLI 0.179.0 exactly (`codex --version` prints `codex-cli 0.179.0`), found on the service's `PATH` or named with `VIGIVELA_CODEX`, and a ChatGPT subscription (Plus or one of the Pro plans). It runs only behind the sandbox runtime wall, the default on both systems. Vigivela signs it in with a login of its own, through Codex's device sign-in; your own Codex login is never used. `vigivela login` and `vigivela logout` ask which coding agent you mean. When Codex cannot be used on a machine, `setup`, `doctor` and `config` say why.
- **An audit trail of each call.** The service keeps what each call was sent, with every context document named by its path and digest, and the agent's way through it: its messages, its tool calls with their input, and the size of each tool's result and whether it failed. What it keeps is masked and compressed. The store is kept within 2 GiB on a machine, and the oldest closed work goes first. Each sign-in and sign-out records what it did, and the account before and after it as a keyed fingerprint.
- **What a check does not cover.** A registered check may carry `doesNotCover`: what passing it does not show, in the owner's words. `vigivela checks`, `status` and `report` show it.
- **How an order was closed.** Every delivery report says who closed the order: accepted by the service's review, or approved, cancelled or failed by a person. It also names what held the order at that moment.
- **A faster start.** The executable is compiled with bytecode. Codex is made ready while the service already works: only what needs Codex waits for it, about 3 s after a start on a Mac.

## Fixes

- A Ctrl-C during `vigivela login` or `vigivela logout` that the command saw only after the sign-in had ended left the new login's place reserved until the reservation lapsed. It is now given up at once.
- The answer to `vigivela service stop` reaches its client before the service's Codex account stops.
- Journal entries written in the same millisecond keep the order they were written in.
- A try-out whose end could not be recorded no longer leaves its program running or keeps the service from stopping.
- A process whose start could not be recorded has ended before its call returns and its directory is removed.
- After a sign-out on a Mac, `vigivela doctor` points to `vigivela login` instead of proposing the model API.

## Requirements

- Linux or macOS.
- Bun 1.3.14 or newer below 1.5, except 1.4.0 (`package.json` engines: `>=1.3.14 <1.4.0 || >=1.4.1 <1.5.0`).
- Claude Code or Codex CLI on the service's `PATH`, or named with `VIGIVELA_CLAUDE` or `VIGIVELA_CODEX`.
- On Linux: `bubblewrap`, `socat`, `ripgrep`, and a kernel that allows unprivileged user namespaces. `vigivela setup` names what is missing.

## Install or upgrade

There is no installer or released program yet. Build from source:

```sh
git clone https://github.com/RayChang/vigivela.git
cd vigivela
git checkout v0.2.0
bun install
bun run build
```

The executable is `dist/vigivela`, the CLI and the service in one file. To upgrade from 0.1.0, stop the service (`vigivela service stop`), build this version, and run it: the service brings its database forward at its first start, and a database newer than the program is refused unchanged.

## Not in this version

- Other model providers than Anthropic for the model API.
- The Claude Code plugin, for submitting orders from a Claude Code conversation.
- An installer, released programs, and starting the service with the machine.
