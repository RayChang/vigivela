The check of finished work now finds more, and sends less sound work back. The evaluator, the second agent that judges a result where your policy lets it, looks beyond the criteria you agreed to, sees more of what a command printed, and tells a fault the work brought in from one that was there before. There is nothing new to learn or to set.

## What is new

- **The evaluator looks beyond the criteria.** It also reports what is broken in the delivered files that no criterion speaks of. Such a finding names the file and what goes wrong, and sends the work back.
- **A fault older than the work is only told.** Vigivela keeps each file as it was before the order first changed it, until the order is closed, and tells the evaluator which lines the order changed. A fault that was there before is written in the report and does not send the work back. A criterion that fails still does, whatever the cause.
- **More of a command's output.** The evaluator sees up to 16,000 characters of what a command printed, and is told when some was cut.
- **An unreadable answer is asked for once more.** When the evaluator, the arbiter or the resolver answers in a form that cannot be read, Vigivela asks once for the same answer in the right form, as it already did for the worker. Before, this went to a person. With Claude Code only.

## Fixes

- `vigivela config` and `vigivela doctor` answer while Codex works. Before, they waited for the running call and could end with "The service closed the connection without an answer".
- A client that stops waiting for the service says that it did not answer in time.

## How it was tried

With Claude Code and Codex CLI on subscriptions, on 16 prepared orders that each complete one function of a file: 8 with a planted fault and 8 without.

| | 8 with a fault | 8 without |
|---|---|---|
| Claude Code | 8 sent back | 5 accepted, 3 left to a person |
| Codex CLI | 8 sent back | 6 accepted, 2 sent back |

What this does not show: the evaluator over the model API was not tried live in this version. No agent reported an older fault in these orders, and no answer had to be asked for again, so those two paths are covered by the automated tests alone.

## Requirements

As for [0.2.0](https://github.com/RayChang/vigivela/releases/tag/v0.2.0).

## Install or upgrade

There is no installer or released program yet. Build from source:

```sh
git clone https://github.com/RayChang/vigivela.git
cd vigivela
git checkout v0.2.1
bun install
bun run build
```

The executable is `dist/vigivela`, the CLI and the service in one file. To upgrade from 0.2.0, stop the service (`vigivela service stop`), build this version, and run it. The database keeps its form.
