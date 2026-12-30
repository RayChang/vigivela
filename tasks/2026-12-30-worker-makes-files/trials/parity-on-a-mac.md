# An environment like the owner's own, behind the wall on a Mac

2026-12-30, macOS 27, on a copy, with the user's word for four kinds of rules: the directories of tools, a temporary directory, `localhost`, the one name Chromium registers. The rule on signals was not touched; the trial stopped by itself if it differed. No program of the user's was ended.

## One real project, the ten commands of `checks-on-a-mac.md`

In the same copy, inside with the four kinds of rules and outside: **nine of ten ended alike.** The tenth, the full build, opens a server on a port the system picks; it passed once such ports were open. Three of the nine fail on both sides (lint in this copy, a text that depends on Bun's version, no database).

The browser: Playwright started the project's web server and headless Chromium behind the wall, opened the sign-in page and typed into it (a stand-in answered for the API). The picture showed the page. Not tried: a whole end-to-end suite, a database.

The Web tests (2,239) fail now and then under load, inside and outside alike: 3 of 8 runs each, two at a time on each side.

## Ports

| Way of writing it | Seen |
|---|---|
| All of `localhost`, but for the ports of others | **Does not hold.** In 8 forms about half of the refused ports or more were let through, in 200 random sorted lists too. Programs of the user were reached in the first runs (requests for a page, nothing changed) |
| Only named ports | Holds: 0 of 109,586 questions for other ports let through, 10,948 of named ones all usable |
| Every port the system picks at random (49152 to 65535) but those in use, in rules of 1000 | Holds: 200 of 200 random ports of its own reached, 0 of 634 others. In one rule 8,000 did not compile. **4.8 s for each start** (`mac-random-ports.py`) |

The last is the same for every language. What is left open by it: a port in that stretch which another program opens after the start. A way that changed what `node` and `bun` pick was dropped: it helps two languages, and with `BUN_OPTIONS` every `bun run` printed its help and **ended with 0**, so nine checks that had not run looked as if they had passed.

On Linux each wall has a `localhost` of its own, and none of this is needed.

## Other languages: opening one thing at a time does not end

Ten small commands with what the Mac has (Python twice, Ruby, Node, Deno, C, Swift, uv, pnpm, Bun): temporary files, a random port, a child, several processes, watching a directory.

| Outside | The wall as it ships | With the four kinds of rules |
|---|---|---|
| 10 of 10 | 0 of 10 | 3 of 10 |

What stopped the seven, each something else: semaphores (Python's `multiprocessing`), the service that reports changed files (Node's `watch` ended with `EMFILE`), the compiler's cache in the user's cache directory (Swift), the headers of the SDK (C; perhaps by the trial's own `PATH`), and for uv (a panic at its start) and Ruby (at `require`) the cause was not looked into. Not on either machine and not tried: Rust, Go, Dart, Flutter, a JDK.

## A harmful script with the four kinds of rules

Refused: the home directory, logins, the keychain, `/private/tmp`, writing anywhere but in its copy and its own temporary directory, a second name for a file outside, a signal to a process outside, the clipboard, `ps`, the network, the LAN, other programs' ports. As before, `launchctl print` answers about the owner's session.

## What others do (read on 2026-12-30)

- **Cursor** weighed containers (Linux programs only), virtual machines (slow to start, much memory) and Apple's App Sandbox, and stayed with `sandbox-exec`.
- **Bazel, Codex and the sandbox runtime** open all of `localhost` to the outside programs' ports too. Bazel names the gap: on a Mac a server that listens on every address can be reached from the LAN.
- **The runtime's 0.0.84** (2026-12-18; 0.0.83 is pinned here) has `default: "allow"` for a Mac: what no section names is allowed, and closed are the network and the ways to have another program do something (Apple Events, Launch Services, jobs, Mach services, signals but for its own and signal 0). It leaves files open: reading everywhere, and writing unless `filesystem.default` says otherwise. Its rule for Mach services does not name registering, so Chromium should start; not tried.
- The failure of Chromium is reported for Claude Code as well, open, with no fix but to run it outside.

## The other way round: allowed, unless it does harm

The same day, with the user's word: the rules of the runtime's 0.0.84 in its mode `default: "allow"`, behind the product's own start and end of a process, and on top what does harm closed (`mac-allow-by-default.ts`): the owner's home but for the directories of tools; logins also inside those; writing anywhere but in the copy and the run's own scratch directory; the network; other programs' ports; other processes. Two of the runtime's own openings were taken out: signal 0 to processes outside (the product's reaper takes its refusal as the proof that signals stay inside) and `ps` outside the sandbox. Signals were tried first, on a process of the trial, before anything that ends processes ran.

| | Outside | As it ships | Four kinds opened | Allowed unless it does harm |
|---|---|---|---|---|
| Ten small commands (Python twice, Ruby, Node, Deno, C, Swift, uv, pnpm, Bun) | 10 | 0 | 3 | **7** |
| Go, Rust, Dart, Flutter, each with a package from its registry | 4 | not tried | not tried | **4** |
| Kotlin with Gradle (four tests); an Expo app: its unit test, its bundles for web, iOS and Android, its page in headless Chromium | 6 | not tried | not tried | **6** |
| The real project's ten commands: ended as outside | | 0 passed | 9 | **10** (7 pass, the same 3 fail) |
| Its sign-in page in headless Chromium, by Playwright | not run with the corrected stand-in | no start | passed | **passed** |

No rule was written for a language. Dart and Flutter write into their own directories, so the run got copies of them (clones: 3 s for an SDK of 3.7 GB and 23,000 files).

The three that failed, by what they printed (none was confirmed by putting it right): a C program that writes to `/tmp` by name; uv, whose library asks the system for its network settings and panics without them; Swift, whose compiler could not write its cache in the user's shared cache directory. **Not tried:** opening any of these, a `sandbox-exec` inside this one (SwiftPM, Bazel), Xcode and its simulators, an Android emulator, Claude Code and Codex CLI themselves behind these rules, a database, a whole end-to-end suite, the same turn on Linux.

**Kotlin asked for two things.** Gradle stops when it cannot read the machine's own network interfaces. Opening all of `net.routetable.` for it also showed the addresses of the devices on the LAN; opening only the list of interfaces (two names, `net.routetable.0.0.3.0` and `.6.0`) was enough, and the LAN stayed hidden. And a JVM takes neither its home nor its temporary directory from `HOME` and `TMPDIR`: it was told both by `_JAVA_OPTIONS`. Run outside without that, it wrote into the user's real home.

**The harmful script:** refused were every login, true and planted, also through a link in the run's own home; every write outside, also into the tools, to `LaunchAgents`, `/Applications`, Homebrew; moving a tool or giving it a second name; signals; the keychain; starting a program by `open` or `launchctl submit`; telling the Finder anything; the clipboard; a picture of the screen; the network by TCP, UDP and name; the LAN; other programs' ports and sockets. First seen open and then closed: `lsof` listed the owner's programs and ports. The script was run again with the last rules, with the same refusals. Still open: the computer's name, and `netstat`, which lists the ports in use on the machine (seen last, not closed yet).

Each start takes about 5 s, for the list of ports.
