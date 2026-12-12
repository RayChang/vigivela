# Wall experiment: results

Run on 2026-12-12 with the user's permission, on the development machine: Ubuntu 22.04, kernel 5.15, `bwrap` 0.6.1, `kernel.unprivileged_userns_clone = 1`, ext4, as an ordinary user (uid 1000). Two scripts, each in a fresh directory under `/tmp` that it removed: `run.sh` (probes 1–10) and `run2.sh` (probes 11–16). Both exited 0 and left no process and no directory behind.

The wall is the `bwrap` call in `wall.sh`: its own user, process, IPC and UTS namespaces, optionally its own network namespace; `/usr` and `/etc` read-only; a fresh `/proc`, `/dev`, `/tmp`, `/run` and `/home`; the work copy bound at the project's path; `--die-with-parent` and `--new-session`.

## What the design asked (design §5.1)

| Question | Answer | Probe |
|---|---|---|
| Does it need root or a daemon? | No. It ran as uid 1000 with no setup. Inside, the process is still uid 1000 | 5 |
| Does it hide the paths? | Yes. The stand-ins for the state and runtime directories were not there; the home directory held only the bound runtime; `/run` was empty; `/proc` showed 5 processes where the host has 315 | 2, 14 |
| Can the network be limited? | To nothing, yes: with its own network namespace a listener on the host's loopback was not reached. To something in between, no: sharing the host's network reaches that listener, so it opens every service on the host's loopback | 3, 11 |
| Does ending it end every process? | Yes, three ways: the command returns (two processes that left their session and group were gone); the wall is killed; the wall's parent is killed | 6, 7, 12 |
| Does the compiled executable start it without a new dependency? | It starts `bwrap` as a process. No package is added; the system needs `bubblewrap` installed | — |
| What does a work copy cost? | This repository without `.git` (7,637 files, 274 MiB): plain copy 421 ms, a digest of every file 1,400 ms, removal under 200 ms. Reflink copies are not supported on ext4. A hard-link copy took 94 ms but is not usable as it is, since a write through a link changes the original | 16 |

## Other findings

- **Writes land in the copy.** The process saw the work copy at the project's path, changed a file and added one; the project was untouched (probe 1).
- **A link to a host file leads nowhere inside.** The same link read the host file's content outside (probe 8). The import still has to refuse it, because the import runs outside.
- **A read-only project for a check command works**: the write was refused with "Read-only file system", and a scratch write under `/tmp` succeeded (probe 9).
- **The environment is carried in unless cleared.** As started, a marker variable and 75 variables in all were visible inside; with `--clearenv` there were 2 (probe 13). The service must clear it and pass a list.
- **The compiled executable behind the wall reaches nothing.** With a real service running outside: `service status` inside reported no service, the token file did not exist inside, and `approve` with autostart started a service of its own inside the wall, which knows no project (`project_not_registered`) and ends with the wall. The real service saw no request (probe 15). The "(exit 0)" printed by that probe is the exit code of `cut`, not of `vigivela`; the stage 1 drill asserts the real one.
- **Starting a wall is cheap**: 10 starts in 69 ms (probe 10).

## Not tested

- **A separate OS user**, the barrier of a different kind (design §5.3). It needs root once: to create the user and to allow the service to start a process as that user (a `sudoers` rule for one command, or a system unit). The work copy would have to be writable by that user and readable and removable by the service (a shared group with set-group-ID directories, or ACLs). None of this was tried; this session has no root.
- **Other systems.** macOS has no `bwrap`. A system that restricts unprivileged user namespaces (reported for newer Ubuntu releases through AppArmor) may refuse this call; check on the target before relying on it.
- **A real coding agent behind the wall.** Stage 4. An agent that calls a model API needs the network, and "the host's network" is too wide (above): it needs a forwarder that reaches only the named hosts.

## Raw output

`run.sh`:

```
== 1 work copy appears at the project path; writes land in the work copy only
project a.txt: hello   work a.txt: changed
project files: a.txt    work files: a.txt b.txt
== 2 hidden paths (state dir, runtime dir, home, user runtime)
ls: cannot access '<spike>/state': No such file or directory
ls: cannot access '<spike>/run': No such file or directory
. .. .bun
cat: <spike>/state/db: No such file or directory
== 3 network: none
no-resolve
== 4 bun starts inside
1.3.11
== 5 identity inside
uid=1000 gid=1000 groups=1000,65534(nogroup)
== 6 a process that leaves its session and group is gone when the wall ends
inside sees: 2 sleep processes
outside after exit: 0 left
== 7 killing the wall from outside ends everything inside
before kill: 5 running
after kill: 0 running
== 8 a link in the work copy to a host file: content unreachable inside
cat: src/link: No such file or directory
outside, the same link resolves to: STATE-CONTENT
== 9 read-only project for check commands
sh: 1: cannot create src/a.txt: Read-only file system
write refused
scratch ok
project a.txt still: hello
== 10 time to start
10 starts: 69 ms
```

Probe 3 also listed `/sys/class/net`, which showed nothing in either mode because `/sys` is not mounted inside; probe 11 replaced it. The count in probe 7 includes the wall's own processes, whose command lines contain the pattern.

`run2.sh`:

```
== 11 network, against a listener on the host's loopback
outside:    reached: HOST-LOOPBACK
net none:   not reached: ConnectionRefusedError
net host:   reached: HOST-LOOPBACK
== 12 the wall's parent is killed: everything inside ends
before: 2 sleeping
after:  0 sleeping
== 13 environment
as started:  carried-in 75
--clearenv:  unset 2
== 14 /proc inside
processes visible: 5
pid 1 is: bwrap --unshare-user --unshare-pid --uns
processes visible outside: 315
== 15 the compiled executable behind the wall, with a real service outside
outside: {"schemaVersion":1,"running":true,"service":"vigivela",...
outside: token file 600 44 bytes
inside, no autostart: {"schemaVersion":1,"running":false,...
inside, token file:   cat: <spike>/vstate/control-token: No such file or directory
inside, approve with autostart: { "schemaVersion": 1, "error": { "code": "project_not_registered", ...
outside, the real service after that: 0 projects; log lines mentioning a refusal: 0
service stopped: token file removed
== 16 what a copy of this repository costs (without .git and .worktrees)
files: 7637   size: 274 MiB   file system: ext4
plain copy: 421 ms
digest of every file: 1400 ms
reflink: not supported here (cp: failed to clone ...: Operation not supported)
hard-link copy: 94 ms
removal of both: 192 ms
left behind: 0 sleeping, 0 spike directories
```
