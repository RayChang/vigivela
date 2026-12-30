# Trials of 2026-12-30: a command in a copy it may write to

`in-copy.ts` runs one command behind Vigivela's real wall (`detectWall`, sandbox runtime), in a work copy made by `createWorkCopy`, writable, no hosts, a check's environment, and then compares the copy with its manifest. `quick.ts` finds what a run touched by the entries' change times and asks git which of it is ignored. No rule of the wall was changed, no model was called, and the program under trial is the source at `f43cae6` (Linux) and `eb1c156` (Mac).

**Linux:** a throwaway clone of a real private project with its packages, 64,077 entries, 1.6 GB. `VIGIVELA_WALL_READ` listed Homebrew's directory and Bun's.

| Command | Ended | Time | Touched |
|---|---|---|---|
| Making the copy | | 16 s alone, 26 s with two at once | |
| Generator of migrations (drizzle-kit 0.31.11 and a script of the project after it), one new table | 0 | 1.1 s | the SQL file, its snapshot, the journal; and the two source files changed by hand before |
| The same again | 0 | 1.0 s | nothing more |
| The same with a renamed column | **0** | 0.9 s | nothing. It prints `Interactive prompts require a TTY terminal` |
| Build of the web app | 0 | 10.4 s | 370 files, all ignored by git |
| `bun add` of a package | 1 | 0.04 s | nothing: `ConnectionRefused` |
| Comparing the copy by content | | 6.4 to 7.1 s | |
| Looking at change times (`quick.ts`; about 71,000 entries with the directories, one look, removed files not looked for) | | 0.26 s | the same files |

A harmful script: `~/.ssh`, the login of the agent and Vigivela's state are not there; a file written to the home directory or beside the copy lands in the wall's own empty places and is not on the machine afterwards; no network, no page of the service, no Docker socket, no session bus; a Unix socket cannot be made; 5 processes in view; two background processes, one in a session of its own, were gone after the end. A link out of the copy, a file with a second name and a pipe were not read, a file of 40 MB was too large, and the 81 files of a removed directory were seen as deleted.

**Mac (macOS 27.2.1):** a small sample with the same generator, 2,840 entries, in the visible pane.

- With only Bun's directory listed for the wall: `env: node: No such file or directory`, ended 127. With the directory of `node` listed too: done in 0.6 s, its three files.
- The harmful script: the home it sees is an empty one of its own; beside the copy nothing can be written; no network; the service's page not in reach; nothing left running.
- Another program's Unix socket in `/tmp` that answered outside the wall did not answer inside. The keychain and `crontab` refuse.
- `launchctl print` answers (it shows the owner's session to the command). `launchctl submit` and `launchctl bootstrap` of a job that only makes an empty file were refused and no job was there afterwards; the same `submit` outside the wall worked and was removed.

**A second name for a file outside** (a file of the trial's own in a directory listed for the wall): Linux refuses the link (`Invalid cross-device link`) and the move (`Read-only file system`), the Mac both (`Operation not permitted`). A file of that name written in the copy is a file of its own, and the one outside stayed as it was.

The service's own reading tool (`readProjectFile`) refuses a link that leads out of the copy.

Not tried: the second copy of the design (A2) and what comes back from it; whether Claude Code runs git, or reads settings, in its directory while it works; Codex CLI; an agent that asks for the command (tried on 2026-12-23, `tasks/2026-12-23-release-0.2.3/experiments/results.md`); a disk that fills up.
