# The sandbox runtime wall by default, and the agent's login behind it

Started 2026-12-14 on the project's Linux machine, on branch `feature/default-sandbox-runtime-wall` from `develop` at `36c9a3d`. The user, 2026-12-14: "把新沙盒改成預設，並且來解決 Mac sandbox 的登入問題" (make the new sandbox the default, and solve the login on a Mac).

## Checklist

Part 1, the default:

- [x] `detectWall`: the sandbox runtime where `VIGIVELA_WALL` is unset or empty; bubblewrap only where it is named
- [x] The remedies no longer send an owner to the wall that is not the default
- [x] A `socat` the wall shows is preferred to one it does not show
- [x] Drills: every drill that names no wall runs behind the default one; the bubblewrap drills name it
- [x] `docs/` (spec, plan), the KB and the live script of the model API say what the default is (the live script of Claude Code keeps naming its wall)
- [x] `bun run build`, `bun run typecheck`, `bun run test` on Linux
- [x] Independent verification (`dispatch-verifier`, fresh context)
- [x] On a Mac: the suite once, with no `VIGIVELA_WALL` set by the harness (one failure, in a test's own assumption; fixed, see Results)
- [x] On a Mac: `test/unit/wall.test.ts` again with the fix, and the checkpointer conformance, which the failure kept from running

Part 2, the agent's login:

- [x] What others do, from primary sources (Working notes)
- [x] A trial without a real credential: does the agent take a made-up token and another address for its model (Working notes)
- [x] What each provider's terms allow (Working notes); the door is withdrawn for a subscription
- [ ] The user decides the way again (Open item 1)

## Acceptance criteria

1. With no `VIGIVELA_WALL`, `vigivela service status` prints `wall: in force (sandbox runtime)` on Linux and on a Mac.
2. `VIGIVELA_WALL=bwrap` gives the bubblewrap wall on Linux, as before, and `srt` and `off` mean what they meant.
3. Where the default wall cannot be built nothing is started, and the reason names what is missing. The service does not fall back to another wall.
4. With two `socat` programs on the `PATH`, the first of them outside what the wall shows, the wall is in force with the second.
5. `bun run build`, `bun run typecheck` and `bun run test` pass on Linux.

## Working notes

### Decisions

1. **No fallback to bubblewrap.** Where the default wall cannot be built the service says what is missing and starts nothing. Reason: a fallback would make what an order can do depend on which tools a machine happens to have, and the owner would learn of it only when an agent is refused its network. Cost: a Linux machine with `bwrap` alone needs `socat` and `rg` as well, or `VIGIVELA_WALL=bwrap`.
2. **Bubblewrap stays, by name.** Its drills run as before. It is the wall for an owner who wants no way out at all.
3. **The first `socat` the wall shows is taken.** The bridge runs inside the wall, so a package manager's own `socat` that comes first on the `PATH` made the wall unavailable although the system's was there too. With the wall being the default, more machines meet this.

### What others do about an agent's login

Read on 2026-12-14, from the makers' own pages:

- Anthropic, "Securely deploying AI agents" (code.claude.com/docs/en/agent-sdk/secure-deployment): "The recommended approach is to run a proxy outside the agent's security boundary that injects credentials into outgoing requests." `ANTHROPIC_BASE_URL` is named as the simple way for model calls. The sandbox runtime is listed as good isolation for one developer's machine and for CI, with three limits: the shared kernel, no look inside encrypted traffic, and credentials for an allowed host.
- Anthropic, "Agent containment best practices" (support.claude.com/en/articles/17316105): the model's credential stays out of the agent's environment and disk. One of its routes is a proxy that holds a token made with `claude setup-token`, while the agent gets a placeholder `CLAUDE_CODE_OAUTH_TOKEN`. The page is for organizations in Anthropic's Cyber Verification Program that run agents for themselves. It does not speak of products for others, nor of subscription plans.
- Anthropic, "How we contain Claude" (anthropic.com/engineering/how-we-contain-claude): an allowed `api.anthropic.com` was enough to take files out, with an attacker's key and the Files API: "The sandbox worked perfectly, and yet the data was exfiltrated." Their fix passes only requests that carry the session's own token. The same gap is open item 3 of `tasks/2026-12-12-real-executors/todo.md` and the reason the agent runs no commands here.
- OpenAI, "Inside the Codex sandbox" (openai.com/index/inside-the-codex-sandbox): only the commands are confined, by the same system facilities (`sandbox-exec` on a Mac), with no network unless a proxy with a list of domains allows it. The page says nothing of where the login is.
- Claude Code's own page on authentication: `claude setup-token` makes a token for one year, for "CI pipelines, scripts, or other environments where interactive browser login isn't available"; it is paid for by the subscription.

### The trial, without a real credential

A throwaway script ran the installed Claude Code (2.1.346) against a stand-in for the model's service on the loopback, with an empty profile, no login and the made-up token `placeholder-not-a-token`. Nothing of the user's login was named or read, and nothing left the machine.

- `claude auth status` says `loggedIn: true`, `authMethod: "oauth_token"`, and names no plan. Who pays would so be a name of its own, which the owner agrees to.
- Without a wall, with `ANTHROPIC_BASE_URL` at the stand-in, a call ends well. The stand-in got `POST /v1/messages` with `Authorization: Bearer placeholder-not-a-token`.
- Behind the default wall on Linux, with the stand-in's `127.0.0.1:<port>` as the only host, the same call ends well. It needs `NO_PROXY` empty: the runtime keeps the loopback from its proxy, and behind the wall there is nothing on the loopback.
- Not tried: a real token, a real answer of the model, a long order, a Mac.

### What the providers' terms allow

Read on 2026-12-14, after the door below was proposed. It should have been read before.

- **Claude.** "Legal and compliance" (code.claude.com/docs/en/legal-and-compliance): "developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow", and no routing of "requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users". Allowed on the same page: "an end user ... signing in to the unmodified Claude Code binary with their own Claude subscription", and an API key of the owner's, kept and managed by the owner.
- **GPT (Codex CLI).** Signs in with a ChatGPT plan or an API key. `cli_auth_credentials_store = "file"` keeps the login in a file on every system, a Mac too. Codex renews it when it is older than about 8 days and writes it back, so a login shown read-only would not be renewed. "The right way to authenticate automation is with an API key." Access tokens for automation exist for Business and Enterprise workspaces only.
- **Gemini.** Personal plans moved from Gemini CLI to Antigravity CLI on 2026-06-18. That program keeps its login in the system's keychain, and its page names an API key for "headless and CI runs". The terms page of Gemini CLI calls it a violation to access its services directly "using third-party software, tools, or services" with its login. Its terms were read later the same day; see below.
- **Ollama.** The local server asks for no credential. Cloud models take an API key, or `ollama signin` on the local server. It has an interface like Anthropic's ("a subset"); Vigivela was not tried with it.

Vigivela has two executors that use a model today, Claude Code and the Claude API. None of the others is built.

#### Read later the same day, while planning the other providers

Nothing here is decided. No login was used.

- **A ChatGPT plan can be used by the service itself.** "Sign in with ChatGPT" lets "open-source projects, personal projects that run locally" ask for the use of a person's plan (developers.openai.com/cookbook/articles/sign-in-with-chatgpt; terms at openai.com/policies/sign-in-with-chatgpt-terms, section 3.1). Conditions: requests come from "the user's local runtime or a remote runtime only that user controls"; "Obtain express consent before background use"; tokens are kept locally under the user's control; no charge for it. The app registers itself during the sign-in, without a secret. So a subscription is not tied to a provider's own program, as it is with Claude.
- Its limits (developers.openai.com/siwc/token-sharing-open-source/preview-limitations): a preview; the Responses API only, with `store: false` and `stream: true`; `max_output_tokens` is refused, so a ceiling for one answer cannot be asked for. An access token lasts an hour, a refresh token 30 days and is replaced at each renewal (token-reference). The app renews and stores them, which the Secrets rule of `AGENTS.md` does not foresee: the service would keep a credential of its own and write it. Whether an answer by JSON schema works on this route is not stated and was not tried.
- **Antigravity.** Its terms (antigravity.google/terms, no date on the page) permit "running the unmodified Antigravity harness through its supported interfaces", headless and "as a tool or subagent from another harness" among them, and forbid using its tokens in other software. Answers of Google's people on its forum differ: yes for an open source tool (2026-09-17, topic 183429), no for a paid app (2026-10-19, topic 190447). Both name an API key as the way for a product.
- **Gemini with a key.** The compatible interface is shown for `/chat/completions` only (ai.google.dev/gemini-api/docs/openai).
- **Ollama.** Its Anthropic-like interface has no place for the answer's JSON schema: `OutputConfig` in its source holds `effort` only. The model API adapter asks for one in every call, so it would connect and not be held to the form. `/v1/chat/completions` takes `response_format`; `tool_choice` is in neither. Cloud models do not support structured outputs (docs.ollama.com/cloud).
- **Codex without its command tool, tried.** Codex 0.177.1 on Linux, an empty `CODEX_HOME`, a stand-in for the model on the loopback that wrote down the tools offered. With `features.shell_tool=false` and `gpt-6-astra` the definitions of `exec_command` and `write_stdin` are gone, `apply_patch` stays, and no tool reads a text file. So Codex could edit and not read, unless it gets a reading tool from outside (it can use MCP). Not tried: whether a call to the missing tool is refused, a real model, a Mac. An unknown model name gives another set of tools, so the check is made with a known one.

### The door to the model (proposed first, withdrawn for a subscription)

A door to the model in the service, outside the wall:

1. The owner makes a token once with `claude setup-token` and keeps it where the keys are kept (`file:`, `env:`, `command:` or a system store). The service keeps the reference.
2. For each call the service opens a door on the loopback for that one process. The agent finds the door's address and a placeholder; no login file is shown to it.
3. The door passes only the model calls (`POST /v1/messages` and what the agent needs beside it), takes away every credential that came with the request, puts in the token, and sends it to the model's service. The process can no longer reach that service by itself.

What it gives: the same way on Linux and on a Mac, no keychain, no login that runs out after hours, and a closed way out through the model's host (the agent cannot use another account). What it costs: the service reads a token the owner made for it, where the spec now says the adapter "never reads, copies or passes on the login". The owner's own login stays untouched, and that sentence would say so.

The other ways, and why not: a login file in a configuration directory of its own rests on the keychain refusing a write, holds a login that has to be renewed, and puts that login inside the wall; opening the keychain shows the agent every item of it.

### The trial of a login file on a Mac

The user agreed on 2026-12-14 to a trial on their Mac with their own account. What Claude Code's documentation says (read 2026-12-14, code.claude.com/docs/en/authentication and /troubleshoot-install):

- "When the Keychain rejects the write, such as when it's locked in an SSH session, Claude Code stores your login in `~/.claude/.credentials.json`"; with `CLAUDE_CONFIG_DIR` set, "under that directory instead, including the file the macOS fallback writes". A sandboxed shell is named as one of the cases.
- "Once the Keychain is writable again, Claude Code moves the credentials back the next time it writes a credential." So a renewal made with the keychain open ends the file, and has to be made with the keychain closed.
- "Using Claude Code doesn't extend the login": it ends on a date that `claude auth status` gives, and the owner signs in again.

The steps, each by the user or by a session on the Mac that never opens the login file:

1. The owner signs in with Claude Code's own command in a directory for Vigivela, with the keychain's two services closed to that one process: `CLAUDE_CONFIG_DIR=<dir> sandbox-exec -p '(version 1)(allow default)(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc"))' claude auth login`.
2. The file is there (mode 0600), and `claude auth status` with that directory, outside the wall, says it is logged in.
3. `scripts/live-claude-code.ts --wall srt` with that directory: one order by the real agent behind the Mac wall. This is also the first run of the real agent behind that wall.
4. The file is still there, unchanged, after the probes outside the wall.
5. The next day, when the access token has run out: step 3 again as it is. If it fails, one short call with the keychain closed and the directory writable, to see whether the file is renewed, and step 3 once more.
6. `claude auth logout` with the same directory and the keychain closed; the directory is removed.

Open until step 5 is seen: who renews the file. Behind the wall the agent cannot (it reaches the model's host only, and the file is read-only). If step 5 needs the extra call, the service would have to start the provider's own program for it, outside the order's wall and with the keychain closed, which is a design question of its own.

#### What the first day showed

Reported by the user on 2026-12-14, Claude Code 2.1.346, Vigivela `ebdd571`:

- **Step 1 works, and is not a step to give an owner as it is.** With the keychain's services closed, macOS showed a dialog of its own: the keychain "login" was not found, with "Cancel" and "Reset To Defaults". The instructions did not warn of it, and the reset was pressed at the first attempt, which ended with "Couldn't save your login". At the second attempt the dialog went away by itself, at the third it was cancelled. After them the login was there as a file (mode 0600); which of the two saved it is not certain.
- **The keychain was not harmed.** Afterwards the directory held `login.keychain-db` at a size no new keychain has and no renamed file, the default keychain and the search list were the login keychain, as before, and Claude Code started without asking for a login. In Apple's source (`StorageManager::makeLoginAuthUI` and `resetKeychain`, Security) the reset clears the search list, renames the login keychain (`login_renamed_N`) and makes a new one. The rename needs only the file system, which step 1 had left open, so the reset could have gone half way. Why it did not is not known.
- **Step 2 works.** Outside the wall `claude auth status` with the directory says logged in, `claude.ai`, with an end date about four weeks away.
- **Step 3 failed, for a reason of the wall's own.** The agent ended at its start: `ENOENT: no such file or directory, mkdir '/tmp/claude-501'`. On a Mac Claude Code keeps temporary files in `/tmp` unless `CLAUDE_CODE_TMPDIR` names another place ("Default: `/tmp` on macOS, `os.tmpdir()` on Linux and Windows", code.claude.com/docs/en/env-vars). The wall set `TMPDIR` only. No stand-in had shown this, because the stand-in did not make such a directory.
- Found while fixing it: with `CLAUDE_CONFIG_DIR` inside the home, the variable named the user's directory, where the walled program finds its login and cannot write. On Linux the same path lies in the wall's own home and can be written.

Checks of the fix, on Linux, 2026-12-14:

- The new assertions fail without the change (the variable, the adapter's needs, the drill of the agent behind the wall) and pass with it.
- `dispatch-verifier` on the first version → `VERDICT: FAIL`: a path with `..` in it, or written in another case on a Mac, was placed beside the process's own home. Corrected with a test that failed first; `dispatch-verifier` again, fresh context → `VERDICT: PASS`.
- `bun run typecheck` → exit 0. `bun run test` → exit 0: 423 pass, 22 skip, 0 fail, 445 tests; checkpointer conformance: the same results as MemorySaver.

On a Mac, 2026-12-14, `7002424`, Claude Code 2.1.346, reported by the user:

- **Step 3 works.** `scripts/live-claude-code.ts --wall srt` with the directory of the login → exit 0, eight checks of eight: the first order the real agent worked behind the Mac wall, on a subscription, with its login as a file. The file it wrote outside the deliverables was left out.
- **Step 4.** The login file was the same before and after the order, in size and time. Its time had moved from 17:39:57 to 17:50:16 before this run, at the same size. The sign-ins of step 1 were over by 17:43, so none of them did it. `.claude.json` in the same directory was written at 17:50 too, so a Claude Code most likely ran with this directory outside the wall, about when the user opened Claude Code to see that the keychain was well. The session on the Mac that ran the trial says it was not its doing, and gives the order of the writes: `backups/` 17:50:08, `.credentials.json` 17:50:16, `.claude.json` 17:50:17, the order of a start that writes the login. At 19:00 the file was unchanged since, through the order behind the wall too. Whether the user signed in again then or the program rewrote the login by itself is open. It matters for step 5: it would mean that a Claude Code outside the wall rewrites the file, and that it stayed a file although the keychain was open.
- `bun run test` → exit 0: 430 pass, 15 skip, 0 fail, 445 tests, about 311 s; checkpointer conformance: the same results as MemorySaver.

Open: step 5, the next day. Its extra call with the keychain closed may bring up the dialog of step 1, so it is not made before that is prevented. The specification does not name the variable for temporary files yet; that waits for the end of the trial and the user's agreement to the change of `docs/`.

Both are fixed on `bugfix/mac-agent-temp-dir`. The stand-in now makes the directory the real program makes, and a drill moves the configuration directory. The login made on the Mac is kept for steps 5 and 6.

#### What the second day showed

Reported by the session on the Mac on 2026-12-15, Claude Code 2.1.347, Vigivela `7002424`, step 5 as agreed (one run, no new sign-in, no repair, the file's content not opened):

- **Step 5 failed as foreseen.** Before the run, 17:50:36: the login file 0600, 699 bytes, last written 2026-12-14 17:50:16. `scripts/live-claude-code.ts --wall srt` → exit 1. The probe outside the wall said ready, paid for by the subscription; the order went to `waiting_for_executor` with the cause `executor_login`: "OAuth access token has expired". After the run, 17:50:43: the file the same in size and time.
- **What the service did is right:** it stopped at the first call, named the login, and neither waited nor tried again.
- **Why the agent could not renew it:** the installed Claude Code renews at `https://platform.claude.com/v1/oauth/token` (seen in the 2.1.347 program on Linux), and the wall lets it reach `api.anthropic.com` only; the file is shown read-only besides.
- **What is known of the time:** the access token was dead about 24 hours after the file was last written. How much earlier it ran out is not known; the day's run is the only observation.
- **The adapter's own advice is wrong on a Mac.** Its message says a login that ran out is renewed by using `claude` once as the service's user. On a Mac with the keychain open Claude Code may move the login back into the keychain (the documentation above), and the walled agent then finds none. Corrected with whatever way of renewal the user chooses.

The ways forward, put to the user on 2026-12-15: the provider's own program renews the login before an order in a narrow wall of its own (the renewal host only, the login's directory writable, the keychain closed), which needs the dialog of step 1 prevented first; renewal by hand; an API key; a token from `claude setup-token`, which the terms above do not allow a product to hold. Step 6 waits for that decision, and the login on the Mac is kept until then.

Before step 1 may become part of `setup`: it must not be able to bring up that dialog, nor leave the reset anything to rename. To try: close the authorization service as well, and refuse writes to `~/Library/Keychains`; or sign in where no window can open.

## Open items

1. **The agent's login behind the wall.** The user agreed to the door with a token from `claude setup-token` on 2026-12-14. Nothing of it was built: the terms above were read afterwards, and a door that holds a subscription's token and puts it into requests is what they forbid a developer. The agreement rested on a proposal that left this out, so the question goes back to the user. Recommended instead, for every provider:
   - *A subscription*: the provider's own unmodified program signs in by its own flow and calls its provider itself. Vigivela never holds, reads or replaces that login. The rule "never reads, copies or passes on the login" stays as it is. On a Mac this is option (d) of the Mac round: a configuration directory for Vigivela, to which the owner signs in with Claude Code's own command, with the login in a file. Not tried: whether the login becomes a file at all, and what happens when it is renewed. It needs a trial on the user's Mac with their login, so their consent.
   - *An API key*: the door, or the call made by the service as the model API executor does it now. The key stays outside the wall.
   - What stays open with a login file: it is inside the wall, it runs out, and the allowed host serves every account. The agent therefore keeps having no command tool.
2. **Keeping a subscription's login alive.** *Waiting for the user's decision. Put to the user on 2026-12-15; they asked for it to be recorded and handled later.* The second day of the trial showed that a login file works behind the wall only until its access token runs out (gone within about 24 hours; the exact time is not known), and that the walled agent cannot renew it. The login itself ends about four weeks after a sign-in, whatever is chosen here. The ways, recommended first:
   - (a) *The provider's program renews it before an order, in a wall of its own.* The service starts the unmodified Claude Code once in a narrow wall: the renewal host (`platform.claude.com` in 2.1.347) only, the login's directory writable, the keychain closed. Vigivela never reads the login, so the rule of item 1 holds. To find out first: a command that renews without working for the model (or spending the plan); how to keep the keychain dialog of step 1 from coming up; whether the refresh token is replaced at each renewal. Then a trial on the user's Mac with their login, which needs their consent at that time.
   - (a′) *The working agent renews it itself*: the renewal host added to the order's wall and the login's directory writable. Simpler, but the agent could then change its own login and settings for its next runs. Not recommended.
   - (b) *By hand*: the owner opens Claude Code outside the wall each day. Not recommended: a person every day, and with the keychain open Claude Code may move the login back into the keychain, which ends the file.
   - (c) *An API key*: no renewal, paid by use. Works today through the model API executor (the service calls the model; not Claude Code).
   - (d) *A token from `claude setup-token`*: a year long, but the terms read on 2026-12-14 do not allow a product to hold and pass on a subscription's token. Not recommended unless Anthropic says otherwise.

   With the choice, also: correct the advice in the adapter's login message (`src/executor/claude-code.ts`, the 401 branch), which tells an owner to renew by running `claude` outside the wall; run step 6 (log out with the keychain closed, remove the directory) when the login on the Mac is no longer needed.

## Results

Part 1, on Linux, 2026-12-14, from `36c9a3d`:

- With only the default changed and the tests as they were, `bun test --timeout 30000 test/` → 367 pass, 22 skip, 5 fail. The five named the old default: `wall.test.ts` (one), `drill-claude-code` (the wall without a way out), `drill-key-file` (a key named by a variable), `drill-walls` (what the service says of its wall) and `live-script`. Every other drill that names no wall passed behind the new default as it was.
- The two new unit tests fail without the change (the default put back, the preference for a shown `socat` taken out) and pass with it.
- `bun run typecheck` → exit 0. `bun run test` → exit 0: 374 pass, 22 skip, 0 fail, 396 tests, 592 s; the checkpointer conformance as before.
- `dispatch-verifier`, fresh context, typecheck and the six changed test files → `VERDICT: PASS`, no defects.

On a Mac, 2026-12-14, `1b800fb`, reported by the user:

- `bun run test` → exit 1: 381 pass, 14 skip, 1 fail, 396 tests, about 310 s. The harness names no wall there, so the suite ran behind the default one, and every drill of the wall passed.
- The failure was `test/unit/wall.test.ts`, an assertion added by `824216b`: it looked for `/usr/bin/sh`, which a Mac does not have (its `sh` is `/bin/sh`). `findProgram` did what it should. The assertion now uses two directories of the test's own. On Linux the file passes (10 pass), and it fails when `findProgram` ignores its `accept` condition. No other test names a system program by a path that only Linux has.
- The run listed no names for the 14 skips; their reasons are taken from the conditions in the test files, not from the output.

The fixed test file and the checkpointer conformance, which comes after the tests and so did not start, ran on the Mac later the same day with the first batch of the machine setup on top (`ebdd571`): `bun run test` → exit 0, 427 pass, 15 skip, 0 fail.

On a machine where `socat` comes only from a package manager's own prefix the default wall is unavailable until the owner lists that prefix in `VIGIVELA_WALL_READ` or installs the system's `socat`. The service says so.
