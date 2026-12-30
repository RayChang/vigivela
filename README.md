# Vigivela

Vigivela is a CLI tool for managing work within a project. You submit a request, leave the conversation, and later use the work order ID to check progress, answer a question, or retrieve the result.

A local background service keeps track of each order after you leave. It clarifies the request into criteria you agree to, has a coding agent do the work behind a sandbox wall, checks the result against the order, and keeps a report of what was checked, which criteria passed and what remains open.

This is version 0.9.0: it runs fully with Claude Code or Codex CLI signed in on a subscription, on Linux and on macOS. See the [release notes](https://github.com/RayChang/vigivela/releases/tag/v0.9.0); the first version was [0.1.0](https://github.com/RayChang/vigivela/releases/tag/v0.1.0).

## How it works

1. **You submit a request.** `vigivela submit` stores it and prints an order ID. From then on the service has the order; your terminal or conversation can end.
2. **The order is agreed before any work.** The coding agent reads the project and drafts an agreement: the criteria the result must meet, the files it may deliver and a budget. What is unclear is asked at once, in your terminal or later with `vigivela reply`. Nothing starts until you approve the agreement, or it meets the rules you accepted.
3. **The work runs behind a wall.** The agent reads and edits a copy of the project inside a sandbox and never sees your keys. It can have the service run the checks you accepted, by name and in a sandbox of their own, so that it finds its faults before it hands the work in; it runs no other command. Only changes inside the agreed deliverables are brought back; the review lists anything left out and why.
4. **The result is checked against the agreement.** The service runs the project's own checks (tests, type check, lint, build) on the delivered version. `vigivela init` finds them, and uses only those that you agreed to and that passed when it tried them; they are kept in `.vigivela/checks.json`. A check sees the files read-only; one that has to write among them, to generate code for example, says `"writes": true` in that file and runs in a copy that is thrown away. The checks use the packages that are installed in the project, so keep them as your lock file says: where they differ, `vigivela doctor`, the answer to a new order and a failed check name them. An order that changes what a check runs, such as a script in `package.json`, has that judged as well. A criterion that needs a judgment comes to you, or, where your project's policy allows it, goes to an evaluator, a separate call that did not do the work. Work that fails a criterion goes back with the reason.
5. **You take the result in.** In a project under git each order works on a branch of its own, and nothing of yours changes meanwhile. The finished result waits on that branch, or goes to GitHub, GitLab or another git host as a request that you merge. Its text says what was done, what could not be confirmed and how to try it, what an AI only read, and what was confirmed by running it. Without git, results are written into the project.
6. **The order closes with a report.** The report shows which criteria passed on the first delivery and on the final one, how often the work went back, what the order cost in tokens, and what remains open.

### Without you between the start and the result

At `vigivela init` you can say yes to one question: may Vigivela start, check and deliver by itself? From then on you place an order, answer what is unclear, and meet it again as a finished result.

- **Two looks at every result.** Two evaluators look at it, and neither is told what the other found. The second is a stronger model where your plan has one, else the same with more effort. What the checks and both of them find goes back to the worker in one go.
- **More effort where it is needed.** Work starts at medium effort and is asked for more each time it comes back. You can also let a lighter model try clear orders first, a stronger one do large orders and take over at the end, and name a model for the planning. These are off until you turn them on, in the project's settings on the page or with `vigivela config executor`.
- **What cannot be confirmed is said.** A point that needs your eyes or a device does not stop the order. It is delivered as not confirmed, with how to try it.
- **What is known to fail is never delivered.** Then, and where a login ended, more money would be spent, or something protected would change, the order stops and asks you.
- **The merge is always yours.** It says that you took the result in. Whether it is right you find out by trying it (`vigivela open`), and a fault you find later is counted (`vigivela fault`, `vigivela numbers`).

Two evaluators can miss the same fault. They open your page in a browser only where the project has one, has no end-to-end tests of its own, and a browser is found (`vigivela doctor` says so). Try what matters before you merge it.

Without that yes you decide at each of these points. A project policy (`.vigivela/policy.json`, in force only after you accept it) can let the service decide some of them under your rules and record each decision; accepting checks or a policy, a change of billing, a login and anything beyond what the policy allows still come to you.

## When to use it

- **Work you can state as an outcome**: a bug with a visible symptom, a small feature, a change that tests or a command can confirm.
- **Work you do not want to watch**: submit it, close the conversation, and look again with `vigivela wait` or `vigivela status` when it suits you.
- **Work that needs a record**: every order keeps what was agreed, what was checked, the evidence of each result and who decided what.

It suits less well work you want to steer step by step, or a change whose success no one can state before it starts. A project without checks of its own still works, but its results are then judged by reading alone, and more of the judging comes to you.

## Requirements

- **Linux or macOS.**
- **Bun** in the range `package.json` names: 1.3.14 up to the last 1.4 release, except 1.4.0. On the Mac where releases were measured, Bun 1.3.11 lost its environment behind the wall, and 1.3.12, 1.3.13 and 1.4.0 built executables that macOS stopped at once. Bun 1.5 is not supported yet: 1.5.0 fails three of the tests on Linux and on a Mac.
- **Claude Code**, installed so that the service finds the program `claude` on its `PATH` (or names it with `VIGIVELA_CLAUDE`). A Claude subscription is enough; no API key is needed. Vigivela can also call the Anthropic API directly with a key of yours instead; results may be poorer that way, since no coding agent does the work.
- **Codex CLI**, if you choose it instead: version 0.179.0 or later (`codex --version`), found on the service's `PATH`. `VIGIVELA_CODEX` names another program, for example an older one should a new version of Codex not work with Vigivela. It is paid for by a ChatGPT subscription (Plus or one of the Pro plans). It works only behind the sandbox wall, which is the default on both systems.
- **On Linux**, for the default sandbox wall: `bubblewrap`, `socat` and `ripgrep`, and a kernel that allows unprivileged user namespaces. `vigivela setup` names what is missing and the command that installs it on your system.
- **git**, for orders with a branch of their own and for requests. A project without git works too, and `vigivela init` can make a repository for it. Submodules and Git LFS are not supported yet.
- **On macOS**, nothing more: the wall uses the system's `sandbox-exec`.

## Install

There is no installer or released program yet: you build Vigivela yourself, which takes a few commands.

**1. Bun.** If `bun --version` names no version, or one outside the range above, install one that fits. Without a version, Bun's script installs the newest one, which may be too new. On a Mac, run `touch ~/.zshrc` first: a new Mac has no such file, and the script then leaves it to you to put `bun` on your `PATH`.

```sh
curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.5"
```

Open a new terminal afterwards, so that it finds `bun`.

**2. Vigivela.** Download it and build the program. Keep the directory; updates are made in it:

```sh
git clone https://github.com/RayChang/vigivela.git
cd vigivela
bun install
bun run build
```

The program is `dist/vigivela`, the CLI and the service in one file.

**3. The command `vigivela`.** Still in that directory, put a link to the program where your terminal looks for commands:

```sh
mkdir -p ~/.local/bin
ln -sf "$PWD/dist/vigivela" ~/.local/bin/vigivela
```

Then try `vigivela version` in a new terminal. If it says "command not found", `~/.local/bin` is not on your `PATH` yet. Add it, and open a new terminal again (`~/.zshrc` is the file of zsh, which macOS uses; for bash it is `~/.bashrc`):

```sh
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
```

### Update

Do it while no order is at work (`vigivela list`, in each project). In the directory you downloaded:

```sh
git checkout main
git pull
bun install
bun run build
vigivela service stop
```

`main` holds the latest release. The next command starts the new service; if systemd runs it for you, use `systemctl --user restart vigivela.service` in place of the last line. Your projects, orders and logins stay. The [release notes](https://github.com/RayChang/vigivela/releases) say what is new.

## First steps

On a new machine, run `vigivela setup` once. It checks the sandbox, asks which AI does the work and who pays, and offers a short try-out:

```sh
vigivela setup
```

When you choose Claude Code, Vigivela runs it with a login of its own, separate from yours, signed in with Claude Code's own sign-in: `vigivela login` does that again later (to change the account, or once the login has ended), and `vigivela logout` clears it. Your own Claude Code login is never used, read or changed. Codex CLI is the same: Vigivela signs it in with a login of its own, through Codex's device sign-in, and `vigivela login` and `vigivela logout` ask which coding agent you mean.

Then register a project and submit a request from inside it:

```sh
cd path/to/your/project
vigivela init
vigivela submit "On the settings page, the Save button stays disabled after a valid change."
```

`init` shows what it found and asks where results go, which command starts the project's page, whether Vigivela may deliver by itself, and whether it may try the commands that look like the project's checks. Each question has an answer proposed; the page's command is looked for in the project's `package.json` and in those of its packages. For requests, plain `git` with the login you already have is enough. Where `gh` or `glab` is installed, signed in and fits the remote, `init` proposes it; it is used only if you agree, or name it later (`vigivela config delivery`).

It looks for checks in what your CI runs (GitHub Actions, GitLab CI) and in the scripts of `package.json`, `Makefile` and `justfile`, tries each behind the sandbox without a network, and says why one did not pass. End-to-end tests that need more, such as a database, are asked about by themselves: after your yes they run outside the sandbox, with your rights, on the result of every order. `vigivela checks find` does the same later, for example once the first orders have given a new project its scripts. Finding was tried on real projects in JavaScript and TypeScript (Bun, npm, pnpm), Python and Make, and running what was found on some of the first two; GitLab CI, `just`, Go and Rust are covered by tests only. You can still write `.vigivela/checks.json` yourself, and `vigivela checks accept` puts it in force.

In a terminal `submit` stays until the work starts: it asks what is unclear and shows you the order as a form. Ctrl+C leaves earlier, and the order goes on. `vigivela submit --form` prints an empty form to fill in yourself. Keep the order ID to follow the order:

```sh
vigivela dashboard            # all of this in your browser
vigivela list                 # the orders of this project
vigivela status <orderId>     # state, the question or decision waiting for you, the next action
vigivela wait <orderId>       # returns when the order needs you or is closed
vigivela open <orderId>       # start the page of a finished result and look at it before you take it in
vigivela take <orderId>       # take it into your main line on this machine, where it was not sent anywhere
vigivela report <orderId>     # the closure report
vigivela fault <orderId> "…"  # tell a fault you found after you took it in
vigivela numbers              # how many of the last ten orders went without you, and how many had no fault
```

`vigivela open` runs what the order made as your own programs run, outside the sandbox, and ends it with Ctrl+C.

**Several orders at once.** Each is a filled form in a file, and says itself how it stands to the others:

```markdown
# Goal
Changes made offline are sent once there is a connection.

# Part of
Work offline

# Depends on
store
page
```

"Part of" names the feature, in the same words in each of its orders. "Depends on" names the orders whose results this one needs, by their files (`store.md` is `store`). An order that has nothing to do with the others has neither part. One command places them all, in any order, or none of them if something does not fit:

```sh
vigivela submit --file store.md page.md sync.md typo.md --look-after store
vigivela series                       # where each feature stands, and what it needs from you
vigivela series go-on <seriesId>      # after you had your look
vigivela series add <seriesId> "…"    # have something changed that an earlier order made
vigivela series cancel <seriesId> "…" # give it up
```

An order begins when everything it depends on is done, from those results; nothing has to be merged for that. Orders that do not depend on each other are worked at the same time. Dependencies may branch and come together again, and a circle is refused. The orders of a feature go in together: one pull or merge request when all of them have passed. What one order was checked for is checked again in each that joins after it, so that nothing built before breaks unnoticed; where two changed the same place, the one that is done later puts its change right by itself. An order that needs you, one that ends without a result, and one you asked to look at hold up only what depends on them. "Part of" needs orders with a branch of their own (`vigivela init` asks where results go). A worker installs nothing, so have the packages a feature needs in your main line before you place it.

When an order waits for you, answer with `vigivela reply`, or decide with `approve`, `return`, `cancel`, `retry` or `fail`. One that has used up its attempts with little missing gets more with `vigivela retry <orderId> --attempts 2`. One that ended without a result can be taken up again: `vigivela submit "…" --from <orderId>` (or `vigivela series add <seriesId> "…" --from <orderId>`) places a new order that goes on from the files the closed one made, where orders have a branch of their own. `vigivela doctor` changes nothing and says what would block an order. `vigivela help` lists every command and option.

**Being told when an order needs you.** An order that has a question, or that stopped, waits until you look. Vigivela can run a program of yours once each time that happens. It has none of its own: how you want to be reached is yours to say. On a Mac this one shows a notice on the screen. Save it as `vigivela-notify-me` in a directory on your `PATH`, such as `~/.local/bin`, and make it executable (`chmod +x`):

```sh
#!/bin/sh
# Shows what Vigivela says as a notice on this Mac's screen.
text=$(plutil -extract text raw -o - -) || exit 1
osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "Vigivela" sound name "Glass"' -e 'end run' -- "$text"
```

Then name it. It is tried at once and kept only when that goes through:

```sh
vigivela setup --notify me
```

The program gets one JSON object on its standard input, whose `text` is a whole sentence, so any program that sends a mail or a chat message does as well. The Mac shows such a notice under the name of its Script Editor, and only where you let that show notices (System Settings, Notifications).

When Claude Code reaches a usage limit of the subscription (the five-hour or the weekly one), the order uses none of its attempts: the service waits until the limit resets and goes on by itself.

**Extra usage costs money.** If usage credits (extra usage) are turned on for your Claude account, Claude Code goes on past the plan's limits at pay-as-you-go prices, and Vigivela cannot tell from Claude Code when that happens. Turn them off, or set a monthly spending limit, in your Claude account if you want a subscription's work never to cost more.

## In your browser

`vigivela dashboard` opens a page that the service serves on this machine: your projects, the orders of each, and every step of an order with where it is now. Where an order waits for you, the page says what to do next and takes your answer or decision there, as the command would. It counts orders and tokens by model, and shows what the tokens would cost at list prices; that is a conversion to compare by, and no bill. A project can be added there, which asks what `vigivela init` asks, or removed with every order of it. Its settings can be changed there too: the button on the project's page shows what is in force, lists each change before it is saved, and says what it does to the orders that are open. New orders are placed from a conversation or with `vigivela submit`. The page is in English and in Traditional Chinese; choosing Chinese there also has the agents write an order's title and their questions in Chinese beside the English, unless you gave them a third language with `vigivela config language`.

Only a browser that `vigivela dashboard` opened is let in, until the service starts again. The page listens on `127.0.0.1`, port 8485, and nowhere else. Over SSH the command prints what to type on your own machine. `vigivela config dashboard port <number>` gives it another port, and `vigivela config dashboard off` turns it off. Where no sandbox wall is in force the page only shows, and names the command to run in its place.

## Orders from a conversation

`vigivela skill`, run once in a project, lets Claude Code and Codex CLI place orders there for you. Talk about what you want, then type `/vigivela` (in Codex CLI `$vigivela`), or say "place an order with Vigivela". The agent asks what is still unclear, shows you each order as it understood it, and places it after your yes. It passes on Vigivela's questions until the work starts; then you can close the conversation. A large request becomes several orders, all placed at once: the agent writes into each what it is part of and what it depends on, those that need nothing of each other are worked at the same time, and those of one feature come back as one request. Without git no order can wait for another by itself: an order that needs another's result first is saved until then, and you say "place the next one", also in a later conversation.

It places, starts, sends back or cancels an order or a series only at your word, and never merges. The skill is updated with the program and stays on your machine: git leaves it out, and your colleagues do not get it. `vigivela skill --remove` takes it away.

Codex CLI runs commands in a sandbox that keeps them from the service, so it asks you to let `vigivela` run outside of it.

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
| The service's socket | `$XDG_RUNTIME_DIR/vigivela`, or `vigivela-<uid>` in the temporary directory where that is not set. A service that was started in another environment is found where it is | `VIGIVELA_RUNTIME_DIR` |
| Vigivela's own Claude Code login | `vigivela-claude/login` beside the state directory (by default `~/.local/state/vigivela-claude/login`) | `VIGIVELA_CLAUDE_LOGIN_DIR` |
| Vigivela's own Codex CLI login | `vigivela-codex/login` beside the state directory (by default `~/.local/state/vigivela-codex/login`) | `VIGIVELA_CODEX_LOGIN_DIR` |
| A project's keys, never shown to an executor | `.vigivela/secrets/keys.env` in the project | |

`service.log` is cut at 10 MiB, and four older files are kept.

## Project status

Vigivela is at 0.x: its commands and records may still change between versions. The records an order produces carry a `schemaVersion`: they change by adding to them, or with a new schema version.

Not in this version, and planned:

- A plugin for Claude Code and one for Codex CLI. (Orders from a conversation are there already: `vigivela skill`.)
- An installer and released programs.
- Learning from closed orders.

## Documentation

- [Product definition](docs/vigivela-product-definition.md) and [product requirements](docs/vigivela-PRD.md)
- [Implementation specification](docs/vigivela-implementation-spec.md) and [implementation plan](docs/vigivela-implementation-plan.md)
- The knowledge base of decisions and lessons, under [`kb/`](kb/)

## License

Apache License 2.0. See [LICENSE](LICENSE).

The program contains [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) (BSD-3-Clause, The Chromium Authors), with its licence and notices in it.
