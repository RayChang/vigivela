Three small faults are put right, and the wall on a Mac has one more guard. Nothing is new to learn or to set.

## Fixes

- **A key in a provider's error is masked more fully.** When a coding agent or a model service fails, its words are kept with the order. A key was known by the word before it (`Bearer`) or its first letters (`sk-`). Now a signed token is known by its shape, and any long run of characters that looks drawn at random goes too. Request ids, model names and paths stay, so that you can still ask the provider about a failure. A key shorter than 32 characters, or one made of letters alone, is still not known for one.
- **`vigivela wait` tells a fault of its own as one.** It took every failure for a service that was away and said after 30 seconds that the service had not answered. Now it goes on waiting only while the service is away, says what the last try met, and ends at once where the fault is its own.
- **`vigivela setup --notify` says when the outcome is open.** Where the trial of your program takes longer than the command waits, it says that the program may still be set, and that the same command again settles it.

## The wall on a Mac

- **Nothing is started where a signal could leave the sandbox.** When a process behind the wall ends, Vigivela ends whatever it left running, and one rule of the sandbox keeps that inside. Vigivela now tries that rule first, each time. Where it does not hold, nothing starts and the reason is given. In 0.2.2 and before the rule is in place as well; it was only not checked.

## Requirements

As for [0.2.0](https://github.com/RayChang/vigivela/releases/tag/v0.2.0).

## Install or upgrade

There is no installer or released program yet. Build from source:

```sh
git clone https://github.com/RayChang/vigivela.git
cd vigivela
git checkout v0.2.3
bun install
bun run build
```

The executable is `dist/vigivela`, the CLI and the service in one file. To upgrade from 0.2.x, stop the service (`vigivela service stop`), build this version, and run it. The database keeps its form.
