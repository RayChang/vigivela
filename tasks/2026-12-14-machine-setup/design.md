# Setting up a machine: `vigivela setup` and `vigivela doctor`

Status: agreed by the user on 2026-12-14. Nothing is built. The user asked for a setup flow designed from the experience of professional software teams, after seeing that Vigivela has no such step.

## What is there today

Tried on 2026-12-14 in an empty git project with a home and a state directory of its own:

- There is no setup. The first command starts the service, and `vigivela init` is the first thing an owner runs.
- `init` registers the project, shows the sources it found, and makes an empty key file that git ignores. It chooses no executor and accepts no checks and no policy.
- The executor is chosen for each project again (`vigivela config executor`). Without one, orders are saved and wait.
- The wall is decided once, when the service starts. Where a tool is missing the owner learns it from `vigivela service status`, from `vigivela config` once Claude Code is chosen, or from an order that waits. `init` says nothing of it.
- On a Mac, a Claude Code whose login is in the keychain is refused once an order calls it (`login_required`); `init` says nothing of it. Not tried here, since this machine is Linux.
- The service inherits the environment of the shell that happened to start it: its `PATH`, `VIGIVELA_WALL_READ` and any `env:` key. Started from another shell, it can find other programs.

The product documents already ask for more. PRD R05: use the CLI "to configure the model API connections and installed coding agents available on the machine, then select the executor for each project", and "select and save a preference during setup".

## What others do

Read on 2026-12-14, from the makers' own pages.

| Practice | Source |
|---|---|
| One command after the installation sets up the account and the defaults, and can be run again to change them | `gcloud init` (docs.cloud.google.com/sdk/docs/initializing) |
| A separate read-only command says what is wrong and how to mend it | `claude doctor` ("read-only ... diagnostics", code.claude.com/docs/en/setup), `flutter doctor`, `brew doctor` (exits non-zero when it finds something) |
| Detect what is on the machine first, then let the person choose; "failure or cancellation never automatically selects another provider" | OpenClaw onboarding (docs.openclaw.ai/start/wizard) |
| Prove the chosen connection with a real answer before calling it ready; an interrupted setup resumes | the same |
| A login on a machine without a browser: show the address and take a code | `gcloud init --console-only`, `codex login --device-auth` (developers.openai.com/codex/auth) |
| Prompt only in a terminal; elsewhere fail and name the flag. No secret in a flag. No echo of a secret. Ask before changing another program's configuration. Flags, then environment, project, user, system | Command Line Interface Guidelines (clig.dev) |
| A key goes to the system's credential store, with a file as the fallback where there is none | `gh auth login` (cli.github.com/manual/gh_auth_login) |

## Principles

1. **A machine once, a project in one step.** What is true of the machine is asked once. `init` then needs one confirmation.
2. **Detect, then ask.** Setup asks only what it cannot find out: which AI, and whether to try it. Two questions on a machine where everything is there.
3. **Problems come out in setup, not in the first order.**
4. **The payer is always the owner's word.** Nothing is preselected because it was found. Nothing switches by itself.
5. **Setup grants nothing in a project.** It accepts no checks and no policy.
6. **Setup explains, the owner installs.** It shows the exact command for a missing tool. It runs no `sudo`, changes no shell file and no other program's configuration.
7. **Safe to run again and to break off.** It shows what is set, changes what is picked, and saves each confirmed step by itself.

## The three commands

| Command | Scope | Changes something |
|---|---|---|
| `vigivela setup` | the machine, once; again to change it | the machine's settings |
| `vigivela doctor` | the machine, and the project when run in one | nothing |
| `vigivela init` | one project | the project's registration and its choice of executor |

`setup` runs the same checks as `doctor` and asks its questions between them.

## `vigivela setup`, step by step

**1. The sandbox.** The service says whether the wall is in force.

- A tool is missing: show the install command for this system, wait for Enter, look again. The service has to look again without a restart, or be restarted while no process of a call runs.
- A tool is installed where the wall does not show it (`socat` from a package manager's own prefix): offer two ways, install the system's or let the wall show that one directory. The second is saved as a machine setting, since today it exists only as the variable `VIGIVELA_WALL_READ` of whichever shell started the service.
- The owner may go on without it. Setup then says what will not run (no coding agent, no check, no comparison), and ends as "not ready". It never offers to turn the wall off.

**2. The AI.** List what the service finds, each with who pays and whether it would work behind the wall here.

- Claude Code, ready: choose it.
- Claude Code, not signed in: show its own login command, wait, look again. Vigivela never signs in for the owner and never handles that login.
- Claude Code on a Mac with its login in the keychain: say here that it cannot be used behind the wall yet, and what can be done.
- The model API: ask where the key is. An existing place is named by reference, as today. Or the owner types the key at a prompt without echo, and the CLI writes it to the machine's key file. The key is in no argument, goes through no socket and into no log.
- A key found in the environment is named as found and never used because it is there.
- One AI found: still shown with its payer, and confirmed.

**3. Try it.** Ask, with yes as the default: one short message to the chosen AI, behind the wall, in an empty directory, on the payer just agreed to. It says first that this uses a little of the plan or the key. A failure shows the reason and goes back to step 2. "Ready" is only said after an answer. Declined, the result is "set, not tried".

**4. The end.** One screen: sandbox, AI, payer, limits for each order, and the next command, `vigivela init` in a project. The limits (3 attempts, 30 minutes a call, no limit of tokens) are shown and not asked; `vigivela config` changes them.

```
$ vigivela setup
Sets up this machine. No project is changed.

1 of 3  Sandbox
  ok    in force

2 of 3  Which AI does the work?
  1  Claude Code   signed in, paid by your subscription (max)
  2  Claude API    needs a key, paid by use
  Choose (no default): 1

3 of 3  Try it
  One short message behind the sandbox. It uses a little of your subscription.
  Send it? [Y/n]
  ok    answered in 4 s

This machine is ready.
  each order: up to 3 attempts, 30 minutes a call, no token limit
Next, in a project: vigivela init
```

## What changes in `init`

After the sources, one more question where the machine has a default and the project has no choice of its own:

```
Who works this project's orders?
  Claude Code, paid by your subscription (max): this machine's default
  Use it? [Y/n]

Until you set these, orders ask you:
  checks it may run        vigivela checks
  what it may decide alone vigivela policy
```

- The answer is recorded as the project's own choice, with the payer, as `vigivela config executor` does now. **A later change of the machine's default does not touch existing projects**, so nobody's payer changes behind their back. `setup` then lists the projects that keep another choice.
- **Changing an existing project.** `init` run again where the project's choice differs from the machine's default shows both and asks. Enter keeps what the project has, since the payer may change:

  ```
  This project's AI:       Claude API, paid by use (key machine:anthropic)
  This machine's default:  Claude Code, paid by your subscription (max)
  Change to the default? [y/N]
  ```

  The same default leaves nothing to ask. Any other executor is chosen with `vigivela config executor`, as today. Orders follow the rule that holds for every change of executor: one without an authorization goes on with the new executor, one that was authorized waits (`executor_not_authorized`).
- Without a machine default, `init` works as today and names `vigivela setup`.
- Scripts: `--accept-discovered` alone keeps today's meaning and chooses no executor. A new flag `--use-default-executor` takes the default, together with `--billing`.
- `init` still accepts no checks and no policy.

## `vigivela doctor`

Read-only. Each line is `ok`, `attention` or `problem`, with one thing to do. Exit 0 when orders can run, non-zero otherwise; `--json` for scripts.

1. The service runs, and its version is the program's.
2. The wall: in force, or what is missing.
3. Each AI: installed, version, signed in, payer, usable behind the wall.
4. In a project: registered, its executor and whether the payer is still the one agreed to, whether its key can be read (the reference, never the value), checks and policy accepted or not.

The checks run in the service, because its environment counts and not the shell's.

## Where the settings are kept

- **Machine settings**: a new table in the service's database. Every change is kept with who made it and when, the latest is in force, as for a project's executor. Changing them needs the control token. Contents: default executor with its model, payer, credential reference and limits; directories the wall shows besides the system's.
- **Machine key file**: `keys.env` in a directory of its own inside the service's state directory, `0600`, under the same rules as the project's key file, named `machine:<NAME>`. The state directory is hidden from every walled process already. The stores of an operating system, `env:` and `command:` stay as they are.
- **Order of precedence**: flag, environment variable, project, machine, built-in.

## Not in this design

- An installer and released programs. Today the program is built from the sources. This is the step before setup, and its own task.
- Starting the service with the machine. `vigivela service unit` exists; setup can offer it later.
- Codex, Antigravity and Ollama. Each needs an adapter first. The list in step 2 takes a new one without a new flow.
- The login on a Mac (`tasks/2026-12-14-default-wall-and-agent-login/todo.md`, Open item 1). Setup says it early and does not solve it.

## Slices

In the order of `dispatch.md`. Each is usable by itself.

1. `vigivela doctor`, with the checks in the service. No new table.
2. The machine's key file as a store (`machine:<NAME>`) and the prompt without echo. No new table.
3. Machine settings, and the wall looked for again without a restart.
4. The try-out call.
5. `vigivela setup`, and the question in `init`.

The table in slice 3 needs the next free migration number. The branch that builds the judging roles has taken 11 and 12, plans more and is changing the wall's files, so slices 3 to 5 start after that branch is merged.

## Acceptance criteria

1. On a machine with a working wall and a signed-in Claude Code, `setup` and then `init` in a new project ask two questions and one confirmation besides the review of the sources, and an order submitted next is worked with no further configuration.
2. With `socat` missing, `setup` names the command that installs it, ends as "not ready" with a non-zero exit when the owner goes on without, and runs no command as another user.
3. No AI is chosen without the owner's answer, also when only one is found and when a key is in the environment.
4. After the machine's default changes, every existing project has the executor and the payer it had.
5. A key typed at the prompt is in no argument, log, record, message or socket request (a drill searches them for a made-up key).
6. Broken off after any step, the next `setup` shows what was saved and goes on.
7. Outside a terminal, `setup` without its flags changes nothing, exits non-zero and names the flags.
8. `doctor` changes no file and no row.
9. A failed try-out leaves the former default in force.
10. After the machine's default changes, `setup` names the projects with another choice, and `init` in one of them asks once; Enter leaves the executor and the payer as they were, yes records the default as the project's choice, and the project's ID, sources, checks, policy and orders stay.

## Open items

None. Decided by the user on 2026-12-14: the flow as above, a project keeps the choice it confirmed when the machine's default changes, and `init` run again offers the change. The PRD's table in R05 says so now.
