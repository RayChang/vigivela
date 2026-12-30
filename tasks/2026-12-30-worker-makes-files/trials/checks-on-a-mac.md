# Why a real project's checks did not run on a Mac (2026-12-30)

Seen: two real orders on a Mac ended `ready` without one test having run. The order with code had three criteria open; its request handed the test commands to the person.

**The setup was not left out, it failed without a trace.** The journal has `checks.try` at the project's registration, for ten commands, and no acceptance after it. The outcome is kept in memory only (`CheckTrying`, `src/engine/trying.ts`) and was lost at the next restart of the service. `doctor` said "No checks are accepted" as `attention` and ended with "Ready: orders can run".

## Tried again

The ten commands, in a clone with its packages, behind the wall as it ships (0.8.2, source `eb1c156`), one after another, first read-only and then with a copy they may write to. No rule of the wall was changed.

| Command | As that Mac was set up (no directory shown) | With the directories of `bun` and `node` shown |
|---|---|---|
| lint | `env: node` not found | fails, see 4 |
| typecheck (turbo) | `env: node` not found | **passes**, 21 s, needs a copy to write to |
| unit tests | 26 of 813 fail | the same 26 |
| database tests | 95 of 119 fail | the same: no database |
| typecheck of one workspace | `env: node` not found | **passes** |
| tests by `bash -c "bun test ..."` | `bun: command not found` | 97 pass, 1 error: git |
| check, build of one workspace | git | git |
| Web unit tests by `bash -c` | `bun: command not found` | **passes**, 27 s |
| build (turbo) | `env: node` not found | git |
| Passed | **0 of 10** | **3 of 10** |

## The causes, apart

1. **A program that another program starts is not found** (`bun`, `node`), though it is on the service's own `PATH`. Behind most of the ten.
2. **Apple's git is not shown** (`xcode-select: error: No developer tools were found`): 25 of the 26 unit tests, and three commands more.
3. **`mktemp -d` ignores `TMPDIR` on a Mac** and takes the system's place, which is closed. `mktemp -d "$TMPDIR/x.XXXX"` works. The evaluator's own `cp` into a new directory failed by this, and nobody tells it which form works.
4. **Not the wall:** lint failed in the clone of this trial inside and outside the wall, and passes in the project itself on that Mac, so the clone or its place is the likely cause (not looked into); whether it would pass in an order's tree is not shown. One unit test compares a built text and may depend on the version of Bun (the project pins 1.3.11, that Mac has 1.4.5; not shown).
5. **A database** is not there.

End-to-end tests are not tried at all: `NOT_A_CHECK` (`src/project/find-checks.ts`) leaves out every script with `e2e` in its name.

Once, with three commands at the same time, 1 of 2239 Web tests failed that passed alone: a check that fails now and then has to be told from one that fails.

## The same ten commands on Linux

Same commit, a clone with its packages, side by side, in a copy they may write to (the Mac's runs were one after another, first read-only).

| | Nothing shown but what the wall needs itself | `bun` and `node` shown |
|---|---|---|
| Linux | **6 of 10** (this machine has a `node` of the system's) | **9 of 10**, all but the database tests |
| Mac | **0 of 10** | **3 of 10** |

So the fault is in both, a room that starts empty and gets one tool at a time, and the Mac's room is much emptier: there is no private view of the machine as on Linux, only rules that allow or refuse each operation.

## Why headless Chromium ends on a Mac

Open since 2026-12-23, now read from what Chromium prints (build 1255, the wall as it ships, no rule changed):

`FATAL: mach_port_rendezvous_mac.cc: bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.<pid>: Permission denied (1100)`

Its first process has to register a service under a name of its own so that its other processes find it, and the profile allows no registering. With `--no-sandbox --single-process` it registers nothing and showed the page behind the unchanged wall. That is evidence for the cause and no way to run a project's tests: they start the browser themselves. Not tried: a rule that allows only that name (it loosens the wall and needs the user's word). `localhost` stays closed there by `macOffline` and the runtime's `allowLocalBinding`, which is off.
