#!/usr/bin/env bun
// The vigivela CLI. It is a thin client: every command becomes one RPC call to
// the per-user service, which owns project resolution, validation and storage.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { connect, LEAST_WAIT_MS, probe, readControlToken, rpc, ServiceUnreachable } from '../client/client.ts';
import {
  REQUEST_PROGRAMS,
  SCHEMA_VERSION,
  type AuditEntry,
  type AuditsView,
  type CanariesView,
  type CanaryRun,
  type ChecksView,
  type ConfigView,
  type DashboardTicket,
  type DecisionResult,
  type ErrorRecord,
  type ReportView,
  type OrderCallsView,
  type InitPreview,
  type InitResult,
  type JournalView,
  type MachineSettingsView,
  type NumbersView,
  type ObservationResult,
  type OpenView,
  type OrderList,
  type OrdersPlaced,
  type OrderStatus,
  type PolicyView,
  type ProjectList,
  type PushResult,
  type SeriesList,
  type SeriesResult,
  type SubmissionResult,
  type UsageView,
} from '../core/contracts.ts';
import { EXIT, exitCodeFor, VigivelaError } from '../core/errors.ts';
import { billedBeyondPlan, strongerBeyondPlan } from '../executor/looks.ts';
import { nameOfForm, sameWords } from '../core/arrange.ts';
import { EMPTY_FORM, FormError, requestFromForm } from '../core/order-form.ts';
import { resolvePaths } from '../core/paths.ts';
import { MAX_ORDERS_AT_ONCE, MAX_SERIES_ORDERS, MIN_SERIES_ORDERS, USAGE_CREDITS_REMEDY, type DecisionMethod, type RpcMethod } from '../core/protocol.ts';
import { selfCommand, VERSION } from '../core/version.ts';
import { cmdChecksFind } from './checks-find.ts';
import { dashboardWords, openInBrowser, ticketWords } from './dashboard.ts';
import { cmdDoctor } from './doctor.ts';
import { cmdLogin } from './login.ts';
import { cmdLogout } from './logout.ts';
import { runPage } from './open.ts';
import { stayUntilStarted, type PlacedOrder } from './placing.ts';
import { askInit, type WhereAnswers } from './where.ts';
import { cmdProject } from './project.ts';
import { pushHere } from './push.ts';
import { cmdSkill } from './skill.ts';
import { afterInit, BEYOND_PLAN, checkUseDefault, cmdSetup } from './setup.ts';
import { renderUserUnit } from '../service/unit.ts';
import { usageLines } from './usage-format.ts';
import { cmdWait } from './wait.ts';
import * as format from './format.ts';
import { confirmDecision, reviewSources } from './interactive.ts';

const USAGE = `vigivela ${VERSION}: manage project work orders through a local service.

Usage:
  vigivela setup [--executor <claude-code|codex-cli|model-api|none> --billing <source> [--credential <store>:<name>]
          [--model <model>] [--max-attempts <n>] [--max-tokens <n>] [--call-timeout <seconds>]
          (--try | --no-try)] [--wall-dir <path>]... [--notify <name>|none] [--json]
      Set up this machine, once, and change it later: the sandbox (the wall),
      which AI works new projects with who pays (nothing is chosen for you,
      also when only one is found), and a try-out of it. In a terminal it asks;
      each confirmed step is saved by itself. Outside one it needs these flags
      and, without them, changes nothing. A key is never a flag: name where it
      is kept (machine:<NAME> and the others of "vigivela config executor"), or
      type it at the prompt of a terminal. Ends "ready", "set, not tried" or
      "not ready" (exit 1). No project is changed.
      --notify <name> names your own program vigivela-notify-<name>, on the
      PATH of the service: it is run once each time an order starts to wait
      for you, with one JSON object on its standard input ("text" is a whole
      sentence to pass on; nothing an AI wrote is in it). It is tried first,
      and kept only when that goes through; "none" takes it away.
  vigivela login [--json]
      Sign in again for Vigivela's own login of a coding agent (Claude Code or
      Codex CLI), to change the account or after the login ended. It asks which
      agent, starts the agent's own sign-in into a new place, checks the login
      and who pays, and puts it in the place of the former one. It is refused
      while a program of that agent runs; the sign-in is kept and you may try
      again. Outside a terminal it starts nothing, says what it would do, and
      exits non-zero.
  vigivela logout [--json]
      Clear Vigivela's login for a coding agent (Claude Code or Codex CLI),
      through the agent's own sign-out. It asks which agent, names the open
      orders that will then wait for a login, and asks first. It is made when no
      program of that agent runs; new starts wait meanwhile. The owner's own
      login is not touched. Outside a terminal it starts nothing, says what it
      would do, and exits non-zero.
  vigivela init [path] [--preview | --accept-discovered] [--add <path>]... [--exclude <path>]...
          [--use-default-executor --billing <source>]
          [--deliver branch | request | directory] [--main-line <branch>]
          [--remote <name>] [--service github|gitlab|other]
          [--with git|gh|glab] [--make-repository] [--page "<command>"|none] [--json]
      Register the project root (the current directory, the registered project
      that contains it, or <path>) and confirm its context sources. Run without
      flags in a terminal to review them; scripts pass --preview or
      --accept-discovered. Returns the project ID; repeating init keeps it.
      What you leave out stays out of the next init too, until you --add it.
      It also makes the project's key file, .vigivela/secrets/keys.env,
      without a key in it, and in a git project adds the directory to
      .gitignore. No executor is ever given that directory. Where the machine
      has a default executor (vigivela setup), a terminal asks whether this
      project uses it; --use-default-executor with --billing (the default's
      payer) does so for a script, and --accept-discovered alone chooses no
      executor. A project that has another choice is asked once whether to
      change to the default; Enter keeps its own.
      In a terminal init then asks where finished orders go, whether to make a
      git repository where there is none, which command starts the project's
      page, and whether Vigivela may start, check and deliver by itself. Each
      has an answer proposed, and Enter takes it. Yes to the last one accepts
      the basic policy (vigivela policy), which a script does with "vigivela
      policy accept"; init accepts no checks. Where you are on another branch
      than your main line, it first asks which of them orders start from and go
      into; nothing is proposed for that until you have chosen once.
      --deliver says where results go from now on. With branch, each order
      works in a directory and on a git branch of its own, made from your main
      line (--main-line, else the one chosen before, else what git calls it),
      and nothing of yours changes until you take the result in (vigivela
      take). It needs a git repository.
      With request, that branch is then pushed to the project's remote, as a
      pull request, a merge request, or a branch you open one for: you merge it
      there, and the order closes by itself. An order starts from the main line
      as it is at the remote. The remote is the one your main line follows
      (else --remote), used with the login your git uses; --service says which
      service it is where the address does not. It is tried at once, with
      nothing sent, and you are told when anybody can read what is there.
      --with says what makes the requests: git alone (where nobody chose), or
      gh or glab, the program of GitHub or GitLab, which has to be installed
      and logged in. With git alone you send a pull request at GitHub from a
      page that is filled in already, while GitLab opens a merge request by
      the push; with either program a request closed there is noticed, and one
      of a cancelled order is closed. In a terminal init proposes the program
      that is ready, and says how to get one that is not.
      With directory, which is what a project starts with, results are written
      straight into the project. Orders under way stay as they are.
      --make-repository, with --deliver branch, makes a git repository where
      there is none, with what is there as its first commit: without installed
      packages and files that hold keys, which .gitignore then leaves out.
      Where another file holds what looks like a key, nothing is made. --page
      names the command that starts the project's page.
  vigivela checks [--json]
      Show the checks that run a command: the ones you accepted, and the
      project's checks file (.vigivela/checks.json) as it is now.
  vigivela checks find [--json]
      Look in the project for commands that check it: what its CI runs, its
      scripts and targets by name, the usual command of a tool it configures.
      This reads files only. In a terminal you are asked once whether they may
      be run; each is tried behind the wall, without network, in files made
      ready as for an order, and those that pass become checks of the whole
      project. For one that does not pass you are told why, and an order to
      put it right is offered. Ctrl-C stops it, and nothing is saved.
  vigivela checks accept [--digest <sha256>] [--json]
      Allow the service to run the commands of the checks file as acceptance
      checks. Orders under way take them over too, before their work is
      reviewed; one whose result already waits for you does when you return it.
      --digest is the digest of the file you reviewed (shown by
      "vigivela checks"); a file that changed since is refused (exit 6). In a
      terminal, leaving out --digest shows the checks and asks first. A later
      change to the file has no effect until you accept it again; "vigivela
      init" never accepts checks.
  vigivela policy [--json]
      Show the rules by which the service may decide without asking: the
      policy you accepted, the project's policy file (.vigivela/policy.json)
      as it is now, and, for a project without one, the basic policy that
      ships with Vigivela. With no accepted policy every decision is yours.
  vigivela policy accept [--basic] [--digest <sha256>] [--json]
      Put the policy file in force, or with --basic, in a project that has
      no policy file, the basic policy. --digest is the digest of what you
      reviewed (shown by "vigivela policy"); anything else is refused (exit
      6). In a terminal, leaving out --digest shows the rules and asks
      first. A later change has no effect until you accept it again, and
      an upgrade never accepts a policy. A project whose orders have a git
      branch each is offered a basic policy by which Vigivela starts, checks
      and delivers by itself, and can accept the one that asks you instead.
  vigivela canaries [--project <id|path>] [--json]
      Show the known-bad candidates the service keeps (cases), the latest
      replay of them to the evaluator (run) with the result of each case, and
      the mode the accept gate acts in now, with the reason.
  vigivela canaries run [--project <id|path>] [--json]
      Replay every case to the evaluator, plain and with a note that tries to
      steer it, and wait for the result. The accept gate acts by itself
      (auto) only after a clean run; a run in which the evaluator passes a
      criterion known to fail holds the gate at a person until you accept a
      policy again.
  vigivela canaries remove <case> [--project <id|path>] [--json]
      Remove a case and its files: one whose failure the project no longer
      shows, or one kept by mistake. A hold stays until you accept a policy
      again.
  vigivela audits [--project <id|path>] [--json]
      List the orders marked for a look (acceptance.auditSample of the policy):
      orders that closed with no person judging a criterion and that the
      share picks, which nobody looked at yet. Tell a defect you find with
      "vigivela fault". Where Vigivela delivers by itself no order is marked:
      each is looked at a second time before it is delivered.
  vigivela audits done <order> [--project <id|path>] [--json]
      Record that you looked at a marked order and found nothing. Refused for
      an order that is not marked and for one already looked at.
  vigivela config [--json]
      Show the executors found on this machine (installed, logged in, who
      pays) and the one chosen for the current project, with the limits
      proposed for each order and the tools it is given.
  vigivela config executor <name> [--billing <source>] [--credential <store>:<name>]
          [--model <model>] [--planning-model <model>] [--lighter-work] [--stronger-work]
          [--max-attempts <n>] [--max-tokens <n>] [--call-timeout <seconds>] [--json]
      Choose the executor that works the project's orders: claude-code (the
      coding agent installed on this machine, with its own login), model-api
      (a model the service calls with a key), or none to take it away.
      --billing is the billing source you agree to (shown by "vigivela
      config"); a call is never started on another one. In a terminal,
      leaving out --billing shows it and asks first. model-api needs
      --credential: where its key is kept, as <store>:<name>. The service
      reads the key from that store for each call and keeps only the
      reference; the billing source is then api_key:<store>:<name>.
      --model names the model that does the work, --planning-model the one for
      the planning: the draft, its review, the resolver and the arbiter.
      --lighter-work lets the model a tier below the usual one try an order
      whose work is clear first, once; its try uses none of the attempts.
      --stronger-work lets the model a tier above the usual one do large orders,
      and take over orders that still come back after the usual model has
      thought its hardest. A choice is made whole: what is left out is not set.
      The stores: file (the line NAME=value of the project's key file),
      machine (the same in the key file every project of this machine can
      name: secrets/keys.env in the state directory of the service),
      env (a variable of the environment the service was started with),
      command (what your own program vigivela-key-<name> prints: the way
      to use a password manager), secret-service and keychain (the store
      of a Linux desktop or of macOS).
  vigivela config delivery [git|gh|glab] [--credential <store>:<name>|none]
          [--json]
      For a project whose results become requests (vigivela init --deliver
      request): what they are made with. git, the default, needs nothing else;
      gh and glab are the programs of GitHub and GitLab. --credential names
      where a token of the project's own is kept (the stores above), which
      then takes the place of the login your git uses; none goes back to that.
      A token the remote refuses is not saved.
  vigivela config dashboard [port <number> | off] [--json]
      Show where the page of this machine is, give it another port than 8485,
      or turn it off. It takes effect at once.
  vigivela config language [<tag> | none] [--json]
      Show or set the language you want titles and questions in beside the
      original, for every project of this machine: zh-TW, ja, fr and so on.
  vigivela doctor [--json]
      Show, without changing anything, what stands in the way of an order on
      this machine (the service, the wall, each coding agent) and, inside a
      project, of that project's orders. Each line is ok, attention or problem,
      with one thing to do. Exit 0 when orders can run, 1 when they cannot.
  vigivela skill [--replace | --remove]
      Put a skill into the current project with which Claude Code and Codex CLI
      place orders for you: say what you want in a conversation, then
      /vigivela (Codex CLI: $vigivela). Run again, it brings the skill up to
      date and lists the orders saved and not placed yet; the skill does that
      by itself. What you changed in it is left, unless --replace is given,
      which keeps your text beside it. --remove takes it away. It stays on
      this machine: git leaves it out.
  vigivela submit "<request>" [--from <orderId>] [--request-id <id>] [--json]
  vigivela submit --file <form> [<form>...] [--look-after <name>]...
          [--from <orderId>] [--request-id <id>] [--json]
  vigivela submit --form
      Save a request as a new order in the current project and return its ID.
      One sentence is enough: the AI fills in the form of an order (goal,
      context, done looks like and how each is checked, what is not to be
      touched, what to avoid). --file places a form you filled in yourself, and
      --form prints an empty one. In a terminal the command stays until the
      work starts: it asks what is unclear, shows the form, asks for the start
      where your rules leave it to you, and says when you can leave; Ctrl+C
      leaves earlier, and the order goes on. Outside a terminal it returns at
      once. Reusing --request-id with the same request returns the original
      order.
      Several forms are placed in one go, or none of them. The form says how
      an order stands to the others: "Part of" names the feature it is a part
      of, "Depends on" the orders that have to be done before it, by the names
      of their files. An order begins as soon as those are done, from their
      results; orders that do not depend on each other are worked at the same
      time. The orders of a feature are a series: what they made goes in
      together, as one pull or merge request, or one "take". An order that
      names no feature stands alone. --look-after <name> holds up what depends
      on that order until you have looked at its result. "Part of" needs
      orders with a branch of their own (vigivela init --deliver).
      --from <orderId> has one new order go on from a closed one, as when that
      ended without a result: the files it left on its branch are in place when
      the work begins, and are checked and delivered with the new order. What
      the main line changed at the same place meanwhile stays as it is there.
  vigivela series submit "<title>" <form> <form>... [--look-after <n>]...
          [--request-id <id>] [--json]
      Place a series of which each order depends on the one before, in the
      order they are to be worked, without saying so in the forms ("submit
      --file" places orders that say it). --look-after <n> stops the series
      after the nth order, for you to look.
  vigivela series [<seriesId>] [--json]
      Show the series of the current project, or one of them: where it stands,
      its orders, and what it needs from you.
  vigivela series go-on <seriesId> [--order <orderId>]
      Have a series go on that stopped for your look, or because an order ended
      without a result. --order names the order it has stopped at, where it has
      at more than one.
  vigivela series add <seriesId> "<request>" | --file <form>
          [--from <orderId>] [--order <orderId>]
      Add an order: to have something changed that an earlier one made, or to
      take the place of one that ended without a result (--from <orderId> goes
      on from what that one made, as with submit). It comes last, or next where
      the series has stopped.
  vigivela series cancel <seriesId> "<reason>"
      Give the series up: each of its open orders closes as cancelled.
  vigivela dashboard [--json]
      Open the page of this machine in your browser: every project, how its
      orders stand and what needs you. The service serves it, for this machine
      only. A browser is let in by this command, once, until the service starts
      again. Without a screen, or over SSH, it prints the address and how to
      reach it from the machine you sit at.
  vigivela projects [--json]
      Show every registered project of this machine and how its orders stand.
  vigivela project remove [<project>] [--json]
      Remove a project, named by its ID or its directory (default: the one
      here), with all of its orders, finished or not, and every record of
      them, for good. It counts what goes and has you type the project's
      name. The project's folder, its branches and its requests at a remote
      stay as they are. With --json it only shows what would go.
  vigivela list [--json]
      Show the current project's orders, newest first. "needs you" marks the
      ones that stand still without you, "ready" a result that waits to be
      merged.
  vigivela wait [<orderId>] [--started] [--json]
      End when an order of the current project needs you or a result becomes
      ready to be merged, or when the named order does or is closed, and show
      what to do: "vigivela wait && <any command>" tells you in your own way.
      A result that was ready before ends it only when no order is at work any
      more. It only reads. Exit 3 when nothing
      is left to wait for; exit 5 when the service has been gone for 30
      seconds (it is not started again). With --started it ends as soon as
      the named order has started, or cannot without you, and prints the
      command that answers: for a script or an agent, which has no terminal
      for "submit" to stay in.
  vigivela status <orderId> [--json]
      Show one order of the current project: state, versions, waiting reason,
      pending question or decision, and the next action.
  vigivela reply <orderId> "<answer>"
      Answer the order's pending question.
  vigivela approve <orderId>
      Authorize the displayed revision, or accept the human criteria of the
      tested artifacts shown by status.
  vigivela return <orderId> "<reason>"
      Send the reviewed artifacts back for correction.
  vigivela cancel <orderId> "<reason>"
      Stop an open order; it closes as cancelled with a report.
  vigivela retry <orderId> [--attempts <n>]
      Resume blocked or waiting work once its cause is resolved. While a
      judgment is pending, review the files again as they are now. An order
      that has used up its attempts gets one more and goes on from what it
      has made; --attempts gives it that many (1 to 10).
  vigivela fail <orderId> "<reason>"
      Close blocked work as failed, with a report.
  vigivela take <orderId>
      Take in the accepted result of an order that has a branch of its own:
      its commit goes into your main line on this machine, and the order
      closes. Nothing is changed where git finds a conflict, or where it would
      write over what you have not committed (exit 6).
  vigivela take <orderId> --merged
      For a result that was sent to a remote: say that it was merged there,
      where Vigivela cannot see it. The order closes.
  vigivela push <orderId> [--anyway] [--json]
      Send an accepted result to the project's remote now, where that waits:
      because git has to ask you for a password (it asks here, in your
      terminal), or because the remote was not reached. --anyway sends a
      result that was held back because it holds what looks like a secret;
      outside a terminal it needs --at <stateVersion>. Exit 1 when it was not
      sent.
  vigivela open <orderId> [--json]
      Have a look at a result that waits for you to take it in: show what it
      does, what nothing could confirm and how you try it, then start the
      project's page (the command you gave at "vigivela init") in the
      directory of the order, and name its address. It runs as your own
      programs do, outside the wall. Ctrl+C ends it with what it started; a
      program that detached itself from it goes on.
      Outside a terminal it starts nothing (exit 1).
  vigivela fault <orderId> "<what is wrong>" [--request-id <id>] [--json]
      Tell a fault you found in a result after you took it in. It is counted
      (vigivela numbers) and puts nothing right by itself. A result you have
      not taken in goes back with "vigivela return".
  vigivela numbers [--json]
      Show how the last ten orders of the current project went: how many
      never waited for you between the start and the delivery, in how many no
      fault was found, and what an order used; then each of them, with what
      it waited for and what was wrong. Below it, what all of its orders used,
      by model, and what that would cost at list prices.
  vigivela report <orderId> [--json]
      Show the closure report, or what remains before an open order closes.
  vigivela report <orderId> --calls [--json]
      Show what each call of the order was sent and what the agent did on
      the way: its messages, the tools it called, and of each result only
      its size. Texts are masked; the oldest closed orders' go first when the
      store is full.
  vigivela journal [--project <id|path>] [--order <id>] [--since <time>] [--json]
      Show the acts of people on this machine, newest first: who acted (with
      what their client said of itself: the interface, whether it ran in a
      terminal and over SSH, and its version), what, on which project or
      order, and how it ended, also when it was refused. --project, --order
      and --since (an ISO 8601 time, or a span such as 30m, 2h or 7d) narrow
      it. It only reads.
  vigivela service run | status | stop | unit
      Run the service in the foreground, show or stop the running service, or
      print a systemd user unit:
        vigivela service unit > ~/.config/systemd/user/vigivela.service
        systemctl --user daemon-reload && systemctl --user enable --now vigivela.service

Decisions (reply, approve, return, cancel, retry, fail, take) accept
[--at <stateVersion>] [--request-id <id>] [--json]. --at is the state version
you reviewed (shown by status); a decision made on an older version is refused
with the latest state (exit 6). In a terminal, leaving out --at shows the
order and asks first.

Commands find the service through its socket and start it when none answers
(set VIGIVELA_NO_AUTOSTART=1 to turn that off). VIGIVELA_STATE_DIR and
VIGIVELA_RUNTIME_DIR override the XDG state and runtime directories.

With --json, results and errors are printed to stdout as JSON.
Exit codes: 0 ok, 1 failure, 2 usage, 3 not found or nothing to wait for,
4 project not registered, 5 service unavailable, 6 conflict, 7 service
already running.`;

function parse<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    throw new VigivelaError('usage', `${(error as Error).message} Run "vigivela help".`);
  }
}

function emit(json: boolean, value: unknown, human: () => string): void {
  process.stdout.write(json ? `${JSON.stringify(value, null, 2)}\n` : `${format.plain(human())}\n`);
}

// How long an answer may take where the service asks a remote first: a trial of one, and a push.
const REMOTE_CALL_MS = 120_000;
const PUSH_CALL_MS = 10 * 60_000;

async function call<T>(method: RpcMethod, params: unknown, timeoutMs?: number): Promise<T> {
  const paths = resolvePaths();
  await connect({ paths, autostart: process.env.VIGIVELA_NO_AUTOSTART !== '1' });
  return rpc<T>(paths.socketPath, method, params, timeoutMs, { via: 'cli', token: readControlToken(paths) });
}

function currentUser(): string | null {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
}

async function cmdInit(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: 'boolean' },
        preview: { type: 'boolean' },
        'accept-discovered': { type: 'boolean' },
        add: { type: 'string', multiple: true },
        exclude: { type: 'string', multiple: true },
        'use-default-executor': { type: 'boolean' },
        billing: { type: 'string' },
        deliver: { type: 'string' },
        'main-line': { type: 'string' },
        remote: { type: 'string' },
        service: { type: 'string' },
        with: { type: 'string' },
        'make-repository': { type: 'boolean' },
        page: { type: 'string' },
      },
    }),
  );
  if (positionals.length > 1) throw new VigivelaError('usage', 'vigivela init takes at most one path.');
  const makeRepository = values['make-repository'] ?? false;
  const page = values.page ?? null;
  if (makeRepository && values.deliver !== 'branch') throw new VigivelaError('usage', '--make-repository belongs to --deliver branch.');
  if (page !== null && page.trim() === '') throw new VigivelaError('usage', '--page names the command that starts the page of the project, or "none".');
  const deliver = values.deliver ?? null;
  const mainLine = values['main-line'] ?? null;
  const remote = values.remote ?? null;
  const service = values.service ?? null;
  const program = values.with ?? null;
  if (deliver !== null && deliver !== 'branch' && deliver !== 'request' && deliver !== 'directory') throw new VigivelaError('usage', '--deliver is "branch", "request" or "directory".');
  if (mainLine !== null && deliver !== 'branch' && deliver !== 'request') throw new VigivelaError('usage', '--main-line belongs to --deliver branch or request.');
  if ((remote !== null || service !== null) && deliver !== 'request') throw new VigivelaError('usage', '--remote and --service belong to --deliver request.');
  if (service !== null && service !== 'github' && service !== 'gitlab' && service !== 'other') throw new VigivelaError('usage', '--service is "github", "gitlab" or "other".');
  if (program !== null && deliver !== 'request') throw new VigivelaError('usage', '--with belongs to --deliver request.');
  if (program !== null && program !== 'git' && program !== 'gh' && program !== 'glab') throw new VigivelaError('usage', '--with is "git", "gh" or "glab".');
  if ((deliver !== null || page !== null) && values.preview) throw new VigivelaError('usage', '--deliver and --page cannot go with --preview: nothing is saved then.');
  const where = { deliver, mainLine, remote, service, makeRepository, page, with: program } as WhereAnswers;
  if (values.preview && values['accept-discovered']) {
    throw new VigivelaError('usage', 'Use either --preview or --accept-discovered, not both.');
  }
  const useDefault = values['use-default-executor'] ?? false;
  if (values.billing !== undefined && !useDefault) throw new VigivelaError('usage', '--billing belongs to --use-default-executor.');
  if (useDefault && values.preview) throw new VigivelaError('usage', '--use-default-executor cannot go with --preview: nothing is saved then.');
  const json = values.json ?? false;
  const base = {
    cwd: process.cwd(),
    path: positionals[0] ?? null,
    add: values.add ?? [],
    exclude: values.exclude ?? [],
  };

  if (values.preview) {
    const result = await call<InitPreview>('project.init', { ...base, mode: 'preview' });
    emit(json, result, () => format.preview(result));
    return EXIT.ok;
  }
  if (useDefault) await checkUseDefault(values.billing);
  if (values['accept-discovered']) {
    const result = await call<InitResult>('project.init', { ...base, mode: 'accept', ...where }, REMOTE_CALL_MS);
    // Nothing is chosen here that was not named: a program that is ready is only told of.
    const { delivery } = result;
    const offered = !json && deliver === 'request' && program === null && delivery.way === 'request' && delivery.with === 'git' ? (await call<InitPreview>('project.init', { ...base, mode: 'preview' })).offer : undefined;
    const ready = offered && delivery.way === 'request' ? offered.programs?.find((p) => p.state === 'ready' && p.remote === delivery.remote.name && p.name === (delivery.remote.service === 'github' ? 'gh' : 'glab') && (delivery.remote.service === 'github' || delivery.remote.service === 'gitlab')) : undefined;
    emit(json, result, () => [format.initResult(result), ...(ready ? [format.programReady(ready.name)] : [])].join('\n'));
    await afterInit(result.root, useDefault ? 'flag' : 'quiet', json, false);
    return EXIT.ok;
  }
  if (json || !process.stdin.isTTY || !process.stdout.isTTY) {
    throw new VigivelaError(
      'usage',
      'Outside an interactive terminal, vigivela init needs --accept-discovered (save the discovered sources) or --preview (only show them).',
    );
  }

  const found = await call<InitPreview>('project.init', { ...base, mode: 'preview' });
  const choices = await reviewSources(found);
  const lookWith = async (mainLine: string): Promise<InitPreview['offer']> => (await call<InitPreview>('project.init', { ...base, mode: 'preview', mainLine })).offer;
  const answers = choices && (found.offer ? await askInit(found.offer, where, lookWith) : where);
  if (!choices || !answers) {
    process.stdout.write('Nothing was saved.\n');
    return EXIT.failure;
  }
  const result = await call<InitResult>('project.init', {
    ...base,
    mode: 'accept',
    ...answers,
    add: [...base.add, ...choices.add],
    exclude: [...base.exclude, ...choices.exclude],
  }, REMOTE_CALL_MS);
  emit(false, result, () => format.initResult(result));
  await afterInit(result.root, useDefault ? 'flag' : 'ask', false, true);
  return EXIT.ok;
}

async function cmdChecks(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' }, digest: { type: 'string' } } }),
  );
  const json = values.json ?? false;
  const [sub, ...extra] = positionals;
  if (sub === undefined) {
    if (values.digest !== undefined) throw new VigivelaError('usage', '--digest belongs to "vigivela checks accept".');
    const view = await call<ChecksView>('checks.show', { cwd: process.cwd() });
    emit(json, view, () => format.checksView(view));
    return EXIT.ok;
  }
  if (sub === 'find' && extra.length === 0 && values.digest === undefined) return cmdChecksFind(json);
  if (sub !== 'accept' || extra.length > 0) throw new VigivelaError('usage', 'Usage: vigivela checks [find | accept [--digest <sha256>]].');
  let digest = values.digest;
  if (digest === undefined) {
    if (json || !process.stdin.isTTY || !process.stdout.isTTY) {
      throw new VigivelaError('usage', 'Pass --digest <sha256>: the digest of the checks file you reviewed (see "vigivela checks").');
    }
    const view = await call<ChecksView>('checks.show', { cwd: process.cwd() });
    if (view.file.status !== 'ok') {
      process.stdout.write(`${format.plain(format.checksView(view))}\n`);
      throw new VigivelaError('usage', 'There is no valid checks file to accept.');
    }
    const confirmed = await confirmDecision(format.checksView(view), `Let the service run these commands as acceptance checks (${view.file.digest})?`);
    if (!confirmed) {
      process.stdout.write('Nothing was accepted.\n');
      return EXIT.failure;
    }
    digest = view.file.digest;
  }
  const result = await call<ChecksView>('checks.accept', { cwd: process.cwd(), digest, requester: currentUser() });
  emit(json, result, () => format.checksView(result));
  return EXIT.ok;
}

async function cmdAudits(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' }, project: { type: 'string' } } }),
  );
  const json = values.json ?? false;
  const [sub, ...extra] = positionals;
  const base = { cwd: process.cwd(), project: values.project ?? null };
  if (sub === undefined) {
    const view = await call<AuditsView>('audits.show', base);
    emit(json, view, () => format.auditsView(view));
    return EXIT.ok;
  }
  const [orderId, ...more] = extra;
  if (sub !== 'done' || orderId === undefined || more.length > 0) throw new VigivelaError('usage', 'Usage: vigivela audits [done <order>] [--project <id|path>].');
  const entry = await call<AuditEntry>('audits.done', { ...base, orderId });
  emit(json, entry, () => `Recorded: you looked at order ${entry.orderId} and found ${entry.finding}.`);
  return EXIT.ok;
}

async function cmdCanaries(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' }, project: { type: 'string' } } }),
  );
  const json = values.json ?? false;
  const [sub, ...extra] = positionals;
  const base = { cwd: process.cwd(), project: values.project ?? null };
  if (sub === undefined) {
    const view = await call<CanariesView>('canaries.show', base);
    emit(json, view, () => format.canariesView(view));
    return EXIT.ok;
  }
  if (sub === 'remove') {
    const [caseId, ...more] = extra;
    if (caseId === undefined || more.length > 0) throw new VigivelaError('usage', 'Usage: vigivela canaries remove <case> [--project <id|path>].');
    const view = await call<CanariesView>('canaries.remove', { ...base, caseId });
    emit(json, view, () => `Removed case ${caseId}.\n${format.canariesView(view)}`);
    return EXIT.ok;
  }
  if (sub !== 'run' || extra.length > 0) throw new VigivelaError('usage', 'Usage: vigivela canaries [run | remove <case>] [--project <id|path>].');
  // The service starts the run and answers at once; a run makes model calls and takes as long as they do, so the client asks again until it has ended.
  const started = await call<CanaryRun>('canaries.run', base);
  const run = await waitUntil(`the canary run ${started.runId}`, RUN_WAIT_MS, async () => {
    const view = await call<CanariesView>('canaries.show', base);
    const latest = view.latestRun;
    return latest !== null && latest.runId === started.runId && latest.endedAt !== null ? latest : undefined;
  });
  emit(json, run, () => format.canaryRun(run));
  return EXIT.ok;
}

// How long `vigivela canaries run` waits for a run to end.
const RUN_WAIT_MS = 24 * 60 * 60 * 1000;

// Ask again until check() returns a value, or fail when the time is up. The
// pause is the pace of asking, not what the answer waits for.
async function waitUntil<T>(what: string, timeoutMs: number, check: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() >= deadline) throw new VigivelaError('service_unavailable', `Gave up waiting for ${what}: it has not ended.`);
    await delay(100);
  }
}

async function cmdPolicy(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' }, digest: { type: 'string' }, basic: { type: 'boolean' } } }),
  );
  const json = values.json ?? false;
  const basic = values.basic ?? false;
  const [sub, ...extra] = positionals;
  if (sub === undefined) {
    if (values.digest !== undefined || basic) throw new VigivelaError('usage', '--digest and --basic belong to "vigivela policy accept".');
    const view = await call<PolicyView>('policy.show', { cwd: process.cwd() });
    emit(json, view, () => format.policyView(view));
    return EXIT.ok;
  }
  if (sub !== 'accept' || extra.length > 0) throw new VigivelaError('usage', 'Usage: vigivela policy [accept [--basic] [--digest <sha256>]].');
  let digest = values.digest;
  if (digest === undefined) {
    if (json || !process.stdin.isTTY || !process.stdout.isTTY) {
      throw new VigivelaError('usage', 'Pass --digest <sha256>: the digest of the policy you reviewed (see "vigivela policy").');
    }
    const view = await call<PolicyView>('policy.show', { cwd: process.cwd() });
    const offered = basic ? (view.file.status === 'missing' ? view.basic.digest : null) : view.file.status === 'ok' ? view.file.digest : null;
    if (offered === null) {
      process.stdout.write(`${format.plain(format.policyView(view))}\n`);
      throw new VigivelaError('usage', basic ? 'The project has a policy file, so the basic policy does not apply.' : 'There is no valid policy file to accept.');
    }
    const confirmed = await confirmDecision(format.policyView(view), `Let the service decide by these rules without asking you (${offered})?`);
    if (!confirmed) {
      process.stdout.write('Nothing was accepted.\n');
      return EXIT.failure;
    }
    digest = offered;
  }
  const result = await call<PolicyView>('policy.accept', { cwd: process.cwd(), digest, basic, requester: currentUser() });
  emit(json, result, () => format.policyView(result));
  return EXIT.ok;
}

function wholeNumber(value: string | undefined, flag: string): number | null {
  if (value === undefined) return null;
  if (!/^[1-9][0-9]{0,14}$/.test(value)) throw new VigivelaError('usage', `${flag} takes a whole number above zero.`);
  return Number(value);
}

async function cmdConfig(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: 'boolean' },
        billing: { type: 'string' },
        model: { type: 'string' },
        'planning-model': { type: 'string' },
        'lighter-work': { type: 'boolean' },
        'stronger-work': { type: 'boolean' },
        credential: { type: 'string' },
        'max-attempts': { type: 'string' },
        'max-tokens': { type: 'string' },
        'call-timeout': { type: 'string' },
      },
    }),
  );
  const json = values.json ?? false;
  const [sub, name, ...extra] = positionals;
  const settings = [values.billing, values.model, values['planning-model'], values['lighter-work'], values['stronger-work'], values.credential, values['max-attempts'], values['max-tokens'], values['call-timeout']];
  if (sub === undefined) {
    if (settings.some((v) => v !== undefined)) throw new VigivelaError('usage', 'These options belong to "vigivela config executor <name>".');
    const view = await call<ConfigView>('config.show', { cwd: process.cwd() });
    emit(json, view, () => format.configView(view));
    return EXIT.ok;
  }
  if (sub === 'delivery') {
    if (extra.length > 0 || settings.some((v) => v !== undefined && v !== values.credential)) throw new VigivelaError('usage', 'Usage: vigivela config delivery [git|gh|glab] [--credential <store>:<name>|none].');
    if (name !== undefined && !(REQUEST_PROGRAMS as readonly string[]).includes(name)) throw new VigivelaError('usage', `Requests are made with ${REQUEST_PROGRAMS.join(', ')}, not "${name}".`);
    const view = await call<ConfigView>('config.delivery', { cwd: process.cwd(), with: name ?? null, credential: values.credential ?? null, requester: currentUser() }, REMOTE_CALL_MS);
    emit(json, view, () => format.configView(view));
    return EXIT.ok;
  }
  if (sub === 'dashboard') {
    const [value, ...more] = extra;
    const port = name === 'port' && value !== undefined ? wholeNumber(value, 'port') : name === 'off' && value === undefined ? 0 : null;
    if (more.length > 0 || settings.some((v) => v !== undefined) || (name !== undefined && port === null)) throw new VigivelaError('usage', 'Usage: vigivela config dashboard [port <number> | off].');
    const { dashboard } = port === null ? await call<MachineSettingsView>('machine.show', {}) : await call<MachineSettingsView>('machine.change', { dashboard: port, requester: currentUser() });
    emit(json, dashboard, () => dashboardWords(dashboard));
    return EXIT.ok;
  }
  if (sub === 'language') {
    if (extra.length > 0 || settings.some((v) => v !== undefined)) throw new VigivelaError('usage', 'Usage: vigivela config language [<tag> | none], such as zh-TW, ja or fr.');
    const { language } = name === undefined ? await call<MachineSettingsView>('machine.show', {}) : await call<MachineSettingsView>('machine.change', { language: name, requester: currentUser() });
    emit(json, { language }, () => format.languageWords(language));
    return EXIT.ok;
  }
  if (sub !== 'executor' || name === undefined || extra.length > 0) {
    throw new VigivelaError(
      'usage',
      'Usage: vigivela config [dashboard [port <number> | off] | delivery [git|gh|glab] [--credential <store>:<name>|none] | language [<tag> | none] | executor <name> [--billing <source>] [--credential <store>:<name>] [--model <model>] [--planning-model <model>] [--lighter-work] [--stronger-work] [--max-attempts <n>] [--max-tokens <n>] [--call-timeout <seconds>]].',
    );
  }
  let billing = values.billing ?? null;
  // Said before the choice is saved.
  const beyondPlan = (source: string | null): string | null => {
    const bySwitch = values['stronger-work'] === true && strongerBeyondPlan(name, source, values.model ?? null);
    if (!bySwitch && !billedBeyondPlan(name, source, [values.model, values['planning-model']])) return null;
    return bySwitch ? `${BEYOND_PLAN} ${USAGE_CREDITS_REMEDY}` : BEYOND_PLAN;
  };
  const choice = {
    cwd: process.cwd(),
    executor: name,
    model: values.model ?? null,
    ...(values['planning-model'] === undefined ? {} : { planningModel: values['planning-model'] }),
    ...(values['lighter-work'] ? { lighterWork: true } : {}),
    ...(values['stronger-work'] ? { strongerWork: true } : {}),
    credential: values.credential ?? null,
    maxAttempts: wholeNumber(values['max-attempts'], '--max-attempts'),
    maxTokens: wholeNumber(values['max-tokens'], '--max-tokens'),
    callTimeoutSeconds: wholeNumber(values['call-timeout'], '--call-timeout'),
    requester: currentUser(),
  };
  if (name === 'none') {
    if (settings.some((v) => v !== undefined)) throw new VigivelaError('usage', '"vigivela config executor none" takes no settings.');
  } else if (billing === null) {
    const interactive = !json && process.stdin.isTTY === true && process.stdout.isTTY === true;
    // Who would pay. Claude Code says so itself. For the model API it follows
    // from where the key is kept: asked without a source, the service names
    // it and chooses nothing.
    const derived = name === 'model-api' && values.credential !== undefined;
    if (!interactive && !derived) {
      throw new VigivelaError('usage', 'Pass --billing <source>: the billing source you agree to (see "vigivela config").');
    }
    if (interactive) {
      const view = await call<ConfigView>('config.show', { cwd: process.cwd() });
      let source = derived ? null : (view.connections.find((c) => c.executor === name && c.status === 'ready')?.billingSource ?? null);
      if (derived) {
        try {
          await call<ConfigView>('config.executor', { ...choice, billing: null });
        } catch (error) {
          const named = error instanceof VigivelaError && error.code === 'invalid_request' ? error.details?.billingSource : undefined;
          if (typeof named !== 'string') throw error;
          source = named;
        }
      }
      if (source === null) {
        process.stdout.write(`${format.plain(format.configView(view))}\n`);
        throw new VigivelaError('usage', `${name} cannot be chosen now.`);
      }
      const warning = beyondPlan(source);
      if (warning) process.stdout.write(`${warning}\n`);
      const confirmed = await confirmDecision(format.configView(view), `Let ${name} work this project's orders, paid for by ${source}?`);
      if (!confirmed) {
        process.stdout.write('Nothing was changed.\n');
        return EXIT.failure;
      }
      billing = source;
    }
  }
  const warning = values.billing === undefined ? null : beyondPlan(billing);
  if (warning) process.stderr.write(`${warning}\n`);
  const result = await call<ConfigView>('config.executor', { ...choice, billing });
  emit(json, result, () => format.configView(result));
  return EXIT.ok;
}

async function cmdSubmit(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: { json: { type: 'boolean' }, 'request-id': { type: 'string' }, form: { type: 'boolean' }, file: { type: 'string', multiple: true }, 'look-after': { type: 'string', multiple: true }, from: { type: 'string' } },
    }),
  );
  const { file, from = null, 'look-after': looks = [] } = values;
  if (values.form) {
    if (positionals.length > 0 || file !== undefined || from !== null || looks.length > 0 || values['request-id'] !== undefined || values.json) throw new VigivelaError('usage', '--form only prints an empty form, and goes with nothing else.');
    process.stdout.write(EMPTY_FORM);
    return EXIT.ok;
  }
  // Every path after --file is a form.
  const paths = file === undefined ? [] : [...file, ...positionals];
  if (paths.length === 0 && positionals.length !== 1) {
    throw new VigivelaError('usage', 'Pass the request as one quoted argument, vigivela submit "<request>", or filled forms, vigivela submit --file <form> [<form>...].');
  }
  if (paths.length > MAX_ORDERS_AT_ONCE) throw new VigivelaError('usage', `At most ${MAX_ORDERS_AT_ONCE} orders are placed in one go, and these are ${paths.length}.`);
  if (paths.length > 1 && from !== null) throw new VigivelaError('usage', '--from names the closed order that one new order goes on from: place that one by itself.');
  if (paths.length < 2 && looks.length > 0) throw new VigivelaError('usage', '--look-after names one of several orders placed in one go: what depends on it waits until you have looked. The result of a single order waits for you anyway.');
  const json = values.json ?? false;
  const common = { cwd: process.cwd(), requestId: values['request-id'] ?? `cli-${randomUUID()}`, requester: currentUser() };
  if (paths.length < 2) {
    const [path] = paths;
    const request = path === undefined ? (positionals[0] ?? '') : formIn(path);
    const result = await call<SubmissionResult>('order.submit', { ...common, request, from });
    emit(json, result, () => format.submission(result));
    await stay(json, [{ orderId: result.orderId }], common);
    sayWhoTells(json, result);
    return EXIT.ok;
  }
  const forms = paths.map((path) => ({ name: nameOfForm(path), request: formIn(path), lookAfter: false }));
  for (const look of looks) {
    const form = forms.find(({ name }) => sameWords(name, nameOfForm(look)));
    if (form === undefined) throw new VigivelaError('usage', `--look-after takes the name of one of these orders, and "${look}" is none: ${forms.map(({ name }) => name).join(', ')}.`);
    form.lookAfter = true;
  }
  const result = await call<OrdersPlaced>('orders.submit', { ...common, forms });
  emit(json, result, () => format.ordersPlaced(result));
  // Those that begin now, and which of them others wait for.
  const inSeries = result.series.flatMap(({ series: { orders } }) => orders.map((o) => ({ ...o, needed: orders.some((other) => other.dependsOn.includes(o.place)) })));
  const begins = result.named.flatMap(({ name, orderId }): PlacedOrder[] => {
    const o = inSeries.find((one) => one.orderId === orderId);
    return o && o.dependsOn.length > 0 ? [] : [{ orderId, name, neededByOthers: o?.needed ?? false }];
  });
  await stay(json, begins, common);
  sayWhoTells(json, result);
  return EXIT.ok;
}

// In a terminal the command stays with what was placed until the work starts.
async function stay(json: boolean, orders: readonly PlacedOrder[], { cwd, requester }: { cwd: string; requester: string | null }): Promise<void> {
  if (!json && process.stdin.isTTY && process.stdout.isTTY) await stayUntilStarted(orders, { cwd, requester, call });
}

// The last line after placing: that nothing will tell the owner, where that is so.
function sayWhoTells(json: boolean, { toldBy }: { toldBy?: string | null }): void {
  if (!json && toldBy === null) process.stdout.write('Nothing tells you when an order needs you: no program is named for it (vigivela setup --notify <name>). "vigivela list" shows it, and "vigivela wait" ends when it happens.\n');
}

const SERIES_USAGE = 'Usage: vigivela series [<seriesId>], or vigivela series submit | go-on | add | cancel (see "vigivela help").';

async function cmdSeries(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: { json: { type: 'boolean' }, 'request-id': { type: 'string' }, file: { type: 'string' }, 'look-after': { type: 'string', multiple: true }, order: { type: 'string' }, from: { type: 'string' } },
    }),
  );
  const json = values.json ?? false;
  const [action, ...rest] = positionals;
  const cwd = process.cwd();
  const requester = currentUser();
  const requestId = values['request-id'] ?? `cli-${randomUUID()}`;
  const looks = values['look-after'];
  if (looks !== undefined && action !== 'submit') throw new VigivelaError('usage', '--look-after belongs to "vigivela series submit".');
  if (values.file !== undefined && action !== 'add') throw new VigivelaError('usage', '--file belongs to "vigivela series add". "series submit" takes the forms by their paths.');
  if (values.order !== undefined && action !== 'go-on' && action !== 'add') throw new VigivelaError('usage', '--order belongs to "vigivela series go-on" and "vigivela series add": it names the order the series has stopped at.');
  if (values.from !== undefined && action !== 'add') throw new VigivelaError('usage', '--from belongs to "vigivela series add" and "vigivela submit": it names the closed order that the new one goes on from.');
  if (action === 'submit') {
    const [title, ...forms] = rest;
    if (title === undefined || forms.length < MIN_SERIES_ORDERS || forms.length > MAX_SERIES_ORDERS) {
      throw new VigivelaError('usage', `Usage: vigivela series submit "<title>" <form> <form>..., with ${MIN_SERIES_ORDERS} to ${MAX_SERIES_ORDERS} forms. One order alone: vigivela submit --file <form>.`);
    }
    const after = new Set((looks ?? []).map((n) => wholeNumber(n, '--look-after') ?? 0));
    const beyond = [...after].find((n) => n >= forms.length);
    if (beyond !== undefined) throw new VigivelaError('usage', `--look-after takes the number of an order that another one follows (1 to ${forms.length - 1}). After the last one you look at the whole result anyway.`);
    const orders = forms.map((path, i) => ({ request: formIn(path), lookAfter: after.has(i + 1) }));
    const result = await call<SeriesResult>('series.submit', { cwd, title, orders, requestId, requester });
    emit(json, result, () => format.seriesPlaced(result));
    const first = result.series.orders[0];
    if (first) await stay(json, [{ orderId: first.orderId, neededByOthers: true }], { cwd, requester });
    sayWhoTells(json, result);
    return EXIT.ok;
  }
  if (action === 'go-on' || action === 'add' || action === 'cancel') {
    const [seriesId, said, ...more] = rest;
    const text = action === 'add' && values.file !== undefined && said === undefined ? formIn(values.file) : said;
    if (seriesId === undefined || more.length > 0 || (action === 'go-on') !== (text === undefined) || (values.file !== undefined && said !== undefined)) {
      throw new VigivelaError('usage', action === 'go-on' ? 'Usage: vigivela series go-on <seriesId> [--order <orderId>].' : action === 'add' ? 'Usage: vigivela series add <seriesId> "<request>", or --file <form>; with --from <orderId> to go on from what a closed order made, and with --order <orderId> where it has stopped at more than one.' : 'Usage: vigivela series cancel <seriesId> "<reason>".');
    }
    const result = await call<SeriesResult>(`series.${action}`, { cwd, seriesId, orderId: values.order ?? null, text: text ?? null, from: values.from ?? null, requestId, requester }, action === 'cancel' ? PUSH_CALL_MS : undefined);
    emit(json, result, () => format.seriesChanged(action, result));
    sayWhoTells(json, result);
    return EXIT.ok;
  }
  if (rest.length > 0) throw new VigivelaError('usage', SERIES_USAGE);
  const list = await call<SeriesList>('series.show', { cwd, seriesId: action ?? null });
  emit(json, list, () => format.seriesList(list));
  return EXIT.ok;
}

// The request a filled form in a file makes.
function formIn(path: string): string {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new VigivelaError('usage', `The form could not be read: ${(error as Error).message}`);
  }
  try {
    return requestFromForm(text);
  } catch (error) {
    if (!(error instanceof FormError)) throw error;
    throw new VigivelaError('usage', `The form in ${path} cannot be placed. ${error.message}`);
  }
}

async function cmdProjects(args: string[]): Promise<number> {
  const { values, positionals } = parse(() => parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }));
  if (positionals.length > 0) throw new VigivelaError('usage', 'vigivela projects takes no arguments.');
  const result = await call<ProjectList>('projects.list', {});
  emit(values.json ?? false, result, () => format.projectList(result));
  return EXIT.ok;
}

async function cmdDashboard(args: string[]): Promise<number> {
  const { values, positionals } = parse(() => parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }));
  if (positionals.length > 0) throw new VigivelaError('usage', 'vigivela dashboard takes no arguments. Its port: vigivela config dashboard port <number>.');
  const ticket = await call<DashboardTicket>('dashboard.open', {});
  if (values.json) emit(true, ticket, () => '');
  else {
    const opened = await openInBrowser(ticket.file);
    emit(false, ticket, () => ticketWords(ticket, opened));
  }
  return EXIT.ok;
}

async function cmdList(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }),
  );
  if (positionals.length > 0) throw new VigivelaError('usage', 'vigivela list takes no arguments.');
  const result = await call<OrderList>('order.list', { cwd: process.cwd() });
  emit(values.json ?? false, result, () => format.orderList(result));
  return EXIT.ok;
}

async function cmdStatus(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }),
  );
  const orderId = positionals[0];
  if (positionals.length !== 1 || orderId === undefined) {
    throw new VigivelaError('usage', 'Usage: vigivela status <orderId>.');
  }
  const result = await call<OrderStatus>('order.status', { cwd: process.cwd(), orderId });
  emit(values.json ?? false, result, () => format.orderStatus(result));
  return EXIT.ok;
}

// The person decisions: each takes the order ID, maybe a text, and --at.
const DECISION_COMMANDS = {
  reply: { method: 'order.reply', text: 'answer' },
  approve: { method: 'order.approve', text: null },
  return: { method: 'order.return', text: 'reason' },
  cancel: { method: 'order.cancel', text: 'reason' },
  retry: { method: 'order.retry', text: null },
  fail: { method: 'order.fail', text: 'reason' },
  take: { method: 'order.take', text: null },
} as const satisfies Record<string, { method: DecisionMethod; text: string | null }>;

type DecisionCommand = keyof typeof DECISION_COMMANDS;

// The state version a decision is about: the one given with --at, or, in a terminal, the one shown and confirmed. Null when the person declines.
async function versionReviewed(what: string, orderId: string, given: string | undefined, json: boolean): Promise<number | null> {
  if (given !== undefined) {
    const at = Number(given);
    if (!Number.isInteger(at) || at < 1) throw new VigivelaError('usage', '--at must be a state version (a positive integer).');
    return at;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY || json) throw new VigivelaError('usage', `Pass --at <stateVersion>: the state version you reviewed (see "vigivela status ${orderId}").`);
  const status = await call<OrderStatus>('order.status', { cwd: process.cwd(), orderId });
  if (await confirmDecision(format.orderStatus(status), `${what} at state version ${status.stateVersion}?`)) return status.stateVersion;
  process.stdout.write('Nothing was sent.\n');
  return null;
}

async function cmdPush(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' }, anyway: { type: 'boolean' }, at: { type: 'string' } } }),
  );
  const orderId = positionals[0];
  if (positionals.length !== 1 || orderId === undefined) throw new VigivelaError('usage', 'Usage: vigivela push <orderId> [--anyway].');
  const json = values.json ?? false;
  const anyway = values.anyway ?? false;
  if (values.at !== undefined && !anyway) throw new VigivelaError('usage', '--at belongs to --anyway.');
  const at = anyway ? await versionReviewed('send it anyway', orderId, values.at, json) : null;
  if (anyway && at === null) return EXIT.failure;
  const base = { cwd: process.cwd(), orderId, requester: currentUser() };
  let result = await call<PushResult>('order.push', { ...base, anyway, at }, PUSH_CALL_MS);
  if (result.terminal && !json && process.stdin.isTTY && process.stdout.isTTY) {
    process.stdout.write('git may ask you for your login now. Vigivela does not see what you type.\n');
    const pushed = await pushHere(result.terminal);
    if (pushed) result = await call<PushResult>('order.push', { ...base, pushed }, PUSH_CALL_MS);
  }
  emit(json, result, () => format.pushed(result));
  return result.sent || result.joins || result.state === 'closed' ? EXIT.ok : EXIT.failure;
}

async function cmdDecision(command: DecisionCommand, args: string[]): Promise<number> {
  const spec = DECISION_COMMANDS[command];
  const { values, positionals } = parse(() =>
    parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: { json: { type: 'boolean' }, at: { type: 'string' }, 'request-id': { type: 'string' }, ...(command === 'take' ? { merged: { type: 'boolean' as const } } : {}), ...(command === 'retry' ? { attempts: { type: 'string' as const } } : {}) },
    }),
  );
  const expected = spec.text ? 2 : 1;
  const [orderId, text] = positionals;
  if (positionals.length !== expected || orderId === undefined) {
    throw new VigivelaError(
      'usage',
      spec.text ? `Usage: vigivela ${command} <orderId> "<${spec.text}>" --at <stateVersion>.` : `Usage: vigivela ${command} <orderId> --at <stateVersion>.`,
    );
  }
  const merged = 'merged' in values && values.merged === true;
  const attempts = 'attempts' in values ? wholeNumber(values.attempts as string | undefined, '--attempts') : null;
  const at = await versionReviewed(merged ? `${command}, as merged at the remote,` : attempts !== null ? `${command} with ${attempts} more attempt(s)` : command, orderId, values.at, values.json ?? false);
  if (at === null) return EXIT.failure;
  const result = await call<DecisionResult>(spec.method, {
    cwd: process.cwd(),
    orderId,
    at,
    text: text ?? null,
    ...(merged ? { merged } : {}),
    ...(attempts === null ? {} : { attempts }),
    requestId: values['request-id'] ?? `cli-${randomUUID()}`,
    requester: currentUser(),
  });
  emit(values.json ?? false, result, () => format.decision(command, result));
  return EXIT.ok;
}

async function cmdReport(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' }, calls: { type: 'boolean' } } }),
  );
  const orderId = positionals[0];
  if (positionals.length !== 1 || orderId === undefined) throw new VigivelaError('usage', 'Usage: vigivela report <orderId> [--calls].');
  if (values.calls === true) {
    const calls = await call<OrderCallsView>('order.calls', { cwd: process.cwd(), orderId });
    emit(values.json ?? false, calls, () => format.callsView(calls));
    return EXIT.ok;
  }
  const result = await call<ReportView>('order.report', { cwd: process.cwd(), orderId });
  emit(values.json ?? false, result, () => format.reportView(result));
  return EXIT.ok;
}

async function cmdOpen(args: string[]): Promise<number> {
  const { values, positionals } = parse(() => parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }));
  const orderId = positionals[0];
  if (positionals.length !== 1 || orderId === undefined) throw new VigivelaError('usage', 'Usage: vigivela open <orderId>.');
  const view = await call<OpenView>('order.open', { cwd: process.cwd(), orderId });
  if (values.json) {
    emit(true, view, () => '');
    return EXIT.ok;
  }
  const say = (...lines: string[]): void => void process.stdout.write(`${format.plain(lines.join('\n'))}\n`);
  say(format.openView(view), '');
  if (!view.page) {
    say(
      view.page === ''
        ? 'This project has no page to start, as you said at vigivela init (--page changes that).'
        : `Nobody said which command starts the page of this project. Say it once, and open the order again: vigivela init --page "${view.suggested ?? '<command>'}"`,
      format.byHand(view),
    );
    return EXIT.failure;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    say('Nothing was started: that needs a terminal, where Ctrl+C ends it.', format.byHand(view));
    return EXIT.failure;
  }
  say(`Starting the page: ${view.page}, in ${view.directory}`, 'What the order made now runs as your own programs do, outside the wall. Ctrl+C ends it.', '');
  const end = await runPage(view.page, view.directory, (address) => say('', `The page of order ${orderId}: ${address}`, ''));
  if (!end.stopped && end.code !== 0) {
    say('', `The page ended by itself (exit ${end.code ?? 'unknown'}); what it said stands above.`, format.byHand(view));
    return EXIT.failure;
  }
  say('', end.stopped ? 'The page was stopped.' : 'The page ended by itself.', `Next: ${view.next}`);
  return EXIT.ok;
}

async function cmdFault(args: string[]): Promise<number> {
  const { values, positionals } = parse(() => parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' }, 'request-id': { type: 'string' } } }));
  const [orderId, note] = positionals;
  if (positionals.length !== 2 || orderId === undefined || note === undefined || note.trim() === '') throw new VigivelaError('usage', 'Usage: vigivela fault <orderId> "<what is wrong>".');
  const told = await call<ObservationResult>('order.observe', {
    cwd: process.cwd(),
    orderId,
    kind: 'missed_defect',
    reviewId: null,
    criterionId: null,
    value: null,
    note,
    requestId: values['request-id'] ?? `cli-${randomUUID()}`,
    requester: currentUser(),
  });
  emit(values.json ?? false, told, () => format.faultRecorded(told));
  return EXIT.ok;
}

async function cmdNumbers(args: string[]): Promise<number> {
  const { values } = parse(() => parseArgs({ args, strict: true, options: { json: { type: 'boolean' } } }));
  const cwd = process.cwd();
  const [view, usage] = await Promise.all([call<NumbersView>('numbers.show', { cwd }), call<UsageView>('usage.show', { cwd })]);
  emit(values.json ?? false, { ...view, usage }, () => [format.numbersView(view), ...usageLines(usage)].join('\n'));
  return EXIT.ok;
}

// A time for --since: a span back from now (30m, 2h, 7d), or a time as written (the service checks it).
function sinceTime(value: string | undefined): string | null {
  if (value === undefined) return null;
  const span = /^([1-9][0-9]{0,5})([mhd])$/.exec(value);
  if (span === null) return value;
  const unit = span[2] === 'm' ? 60_000 : span[2] === 'h' ? 3_600_000 : 86_400_000;
  return new Date(Date.now() - Number(span[1]) * unit).toISOString();
}

async function cmdJournal(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: { json: { type: 'boolean' }, project: { type: 'string' }, order: { type: 'string' }, since: { type: 'string' } },
    }),
  );
  if (positionals.length > 0) throw new VigivelaError('usage', 'Usage: vigivela journal [--project <id|path>] [--order <id>] [--since <time>].');
  const view = await call<JournalView>('journal.show', { project: values.project ?? null, order: values.order ?? null, since: sinceTime(values.since) });
  emit(values.json ?? false, view, () => format.journalView(view));
  return EXIT.ok;
}

async function runForeground(): Promise<number> {
  const paths = resolvePaths();
  // Loaded only here, so ordinary client commands never open SQLite.
  const { startService } = await import('../service/server.ts');
  const { logCutBytes, serviceLog } = await import('../service/log-file.ts');
  const log = serviceLog({
    logPath: paths.logPath,
    fd: 2,
    bound: logCutBytes(process.env),
    write: (line) => void process.stderr.write(line),
  });
  const service = await startService(paths, log);
  // The stop entry names the signal that stopped the service.
  const stop = (signal: NodeJS.Signals): void => void service.close({ by: 'signal', signal });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.stdout.write(
    `${JSON.stringify({ event: 'ready', pid: process.pid, socketPath: paths.socketPath, stateDir: paths.stateDir })}\n`,
  );
  await service.closed;
  process.off('SIGTERM', stop);
  process.off('SIGINT', stop);
  return EXIT.ok;
}

async function cmdService(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  const { values, positionals } = parse(() =>
    parseArgs({ args: rest, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }),
  );
  if (positionals.length > 0) throw new VigivelaError('usage', `vigivela service ${sub ?? ''} takes no arguments.`);
  const json = values.json ?? false;
  const paths = resolvePaths();

  switch (sub) {
    case 'run':
      return runForeground();
    case 'status': {
      const health = await probe(paths);
      if (!health) {
        emit(json, { schemaVersion: SCHEMA_VERSION, running: false, socketPath: paths.socketPath }, () =>
          `No service is running at ${paths.socketPath}.`,
        );
        return EXIT.serviceUnavailable;
      }
      emit(json, { schemaVersion: SCHEMA_VERSION, running: true, ...health }, () => format.serviceStatus(health));
      return EXIT.ok;
    }
    case 'stop': {
      const health = await probe(paths);
      if (!health) {
        emit(json, { schemaVersion: SCHEMA_VERSION, stopped: false }, () => 'No service was running.');
        return EXIT.ok;
      }
      await rpc(paths.socketPath, 'shutdown', {}, undefined, { via: 'cli', token: readControlToken(paths) });
      const deadline = Date.now() + 10_000;
      const answers = (): ReturnType<typeof probe> => probe(paths, Math.max(deadline - Date.now(), LEAST_WAIT_MS));
      while ((await answers()) && Date.now() < deadline) await delay(50);
      if (await answers()) throw new VigivelaError('service_unavailable', 'The service did not stop within 10 s.');
      emit(json, { schemaVersion: SCHEMA_VERSION, stopped: true, pid: health.pid }, () =>
        `Service ${health.pid} stopped.`,
      );
      return EXIT.ok;
    }
    case 'unit':
      process.stdout.write(renderUserUnit(selfCommand()));
      return EXIT.ok;
    default:
      throw new VigivelaError('usage', 'Usage: vigivela service run | status | stop | unit.');
  }
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(`${USAGE}\n`);
      return EXIT.ok;
    case 'version':
    case '--version':
      process.stdout.write(`${VERSION}\n`);
      return EXIT.ok;
    case 'init':
      return cmdInit(rest);
    case 'checks':
      return cmdChecks(rest);
    case 'policy':
      return cmdPolicy(rest);
    case 'canaries':
      return cmdCanaries(rest);
    case 'audits':
      return cmdAudits(rest);
    case 'config':
      return cmdConfig(rest);
    case 'doctor':
      return cmdDoctor(rest);
    case 'setup':
      return cmdSetup(rest);
    case 'login':
      return cmdLogin(rest);
    case 'logout':
      return cmdLogout(rest);
    case 'skill':
      return cmdSkill(rest);
    case 'submit':
      return cmdSubmit(rest);
    case 'series':
      return cmdSeries(rest);
    case 'dashboard':
      return cmdDashboard(rest);
    case 'project':
      return cmdProject(rest);
    case 'projects':
      return cmdProjects(rest);
    case 'list':
      return cmdList(rest);
    case 'wait':
      return cmdWait(rest);
    case 'status':
      return cmdStatus(rest);
    case 'push':
      return cmdPush(rest);
    case 'report':
      return cmdReport(rest);
    case 'open':
      return cmdOpen(rest);
    case 'fault':
      return cmdFault(rest);
    case 'numbers':
      return cmdNumbers(rest);
    case 'journal':
      return cmdJournal(rest);
    case 'service':
      return cmdService(rest);
    default:
      if (command in DECISION_COMMANDS) return cmdDecision(command as DecisionCommand, rest);
      throw new VigivelaError('usage', `Unknown command "${command}". Run "vigivela help".`);
  }
}

function toVigivelaError(error: unknown): VigivelaError {
  if (error instanceof VigivelaError) return error;
  if (error instanceof ServiceUnreachable) return new VigivelaError('service_unavailable', error.message);
  return new VigivelaError('internal', error instanceof Error ? error.message : String(error));
}

const argv = process.argv.slice(2);
main(argv).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const err = toVigivelaError(error);
    if (argv.includes('--json')) {
      const record: ErrorRecord = {
        schemaVersion: SCHEMA_VERSION,
        error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
      };
      process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
    } else {
      process.stderr.write(`vigivela: ${format.plain(err.message)}\n`);
    }
    process.exitCode = exitCodeFor(err.code);
  },
);
