// A stand-in for the `claude` program, for tests: no network, no login, no
// model. It answers the three ways the service uses the program (`--version`,
// `auth status --json` and a non-interactive `-p` call) from a script in the
// directory FAKE_CLAUDE_DIR names, and notes every call there.
//
// script.json:
//   { "version": "9.9.9",
//     "auth": { "loggedIn": true, "authMethod": "claude.ai", ... },
//     "scenarios": [ { "match": "<text in the person's request>", "intake": [step...], "execute": [step...] } ] }
// A step, by the n-th call of its kind for the scenario:
//   { "answer": {...}, "edits": [{ "path", "content" | "remove": true }], "usage": {...} | null }
//   { "failure": { "status": 429, "text": "..." } }      an error result
//   { "raw": "text", "exit": 1 }                          not the agreed output at all
//   { "wait": true, "edits": [...] }                      makes the edits, then runs until it is stopped
//   { ..., "result": { "modelUsage": {...}, "num_turns": 3, "duration_ms": 1200, "subtype": "..." } }
//                                                       opt-in, with an answer or a "failure": these fields are put into the result
//                                                       as they stand, over the stand-in's own (subtype, is_error, modelUsage, num_turns,
//                                                       duration_ms and any other). A step without it writes the result it always did.
//   { "text": "..." }                                     a try-out's answer (a call with no schema: "tryout" steps); {{seen}} is replaced as below
// The output of a -p call follows --output-format. With "json" it is one object (the renewal's). With "stream-json" it is
// one JSON object per line, as the real program writes it with --verbose: a system/init line, an assistant line, a user
// line holding a tool result, then the result line the stand-in always wrote. Without --verbose a stream call fails as
// the real program does: exit 1 and "Error: When using --print, --output-format=stream-json requires --verbose" on
// standard error. The script's optional top-level "planted" is a word that is written into the init line, the assistant
// line's thinking and the tool-result line (default "planted-word-default"): a test looks for it where nothing of the
// stream may reach. What the agent says in the assistant line's text is "I will read the file. " and the script's optional
// top-level "said" (default "said-word-default"): the service keeps that message in the way of the call (the audit
// trail, slice 3), so a drill plants in it a word, or a key, that may be kept there and nowhere else.
// Each run of -p keeps its whole standard input in stdin-<pid>.txt of the stand-in's directory (where it can write: not
// behind a wall), and the text of {{seen}} holds "stdinDigest", the SHA-256 (hex) of the whole input, also where the
// input itself is cut.
// A step of a stream call may also hold, with an answer or a "failure":
//   { "limitEvent": { ...rate_limit_info } }              writes { "type": "rate_limit_event", "rate_limit_info": {...} } before the result
//   { "limitEvent": "odd" }                               an event of a wrong shape (rate_limit_info is a number)
//   { "cutLine": true }                                   a line cut off in the middle of its JSON, before the result
//   { "noResult": true }                                  the stream with no result line at all, then a short text on standard error, exit 1
// With "--input-format stream-json" it plays the control protocol: it answers the opening request, asks the server it was
// named for its tools, names them in its first line and takes the prompt from the first user message. A step may hold
//   { "turns": [{ "checks": ["<name>"...], "edits": [...] }...] }   after its own edits: each turn has the checks run through
//                                                       the tool, one after another, then makes its edits. {{checks}} in a text
//                                                       of the answer is replaced by the JSON of what the tool answered.
// The script's optional top-level "control": "refused" ends such a call as a program that does not know the option does;
// "control": "no_tools" takes the option, asks for no tool and names none.
// A scenario also holds the steps of the judging roles, by the n-th call of the role: "negotiate", "resolve",
// "arbitrate" and, for the evaluator at judgment, "commands" (the first run of a judgment: what to run) and "judge"
// (the second: the verdicts). A role is told from the schema it is given (`--json-schema`). A step of a role may hold
// "when": { "promptHas": ["text"...], "promptLacks": ["text"...] }; the first step of the list whose condition
// holds is the one played (a step with no condition always holds), and the n-th is played where no step has
// one. Behind a wall nothing can be written down (the counters too), so a drill that runs a role behind one
// tells its steps apart by what the prompt holds.
// A step may hold "delayMs": it waits that long before it answers (and is stopped by the service if the call's time runs out).
// A step may hold "until": it waits, for a minute at most, until a file of that name is in the stand-in's directory, which a
// drill writes once what must happen while the call runs has happened.
// In an answer, a text that is exactly "{{run:N}}" is the ID of the N-th run the service's commands made, as the
// prompt of the second run of a judgment gives them ("Run <id>"); where there is none, "run_none".
// In an answer, {{cwd}} is the working directory, for a path the program gives in full.
// In the text of an answer, {{seen}} is replaced by the JSON of what this run saw, as text: the arguments,
// the working directory and what lies in it, the names of the variables, the standard input (as much as a
// text of an answer may hold; its length and the script's "markers" that it holds are always there) and
// whether the working directory can be written to. A walled process can write nowhere the drill can read, so
// the service keeps what it saw in the answer it records.
//   { ..., "look": "<path>", "reach": ["<url>"] }       with an answer: writes what the process can
//                                                       see and reach to <path>, as JSON
//   { ..., "peek": ["<path>"], "peekInto": "<path>" }   with an answer: what the process finds at each
//                                                       path before it edits anything (the names in a
//                                                       directory, the text of a file, or the error's
//                                                       code) takes the place of {{peeked}} in the
//                                                       answer, and is written to peekInto as JSON
// It is read again on every call, so a test can change it while the service runs.
// With "authWithKey" in the script, the status is that one when ANTHROPIC_API_KEY
// is among the variables, as the real program's is.
// The status names the account as the real program does, by "email" (and the organization by "orgName"):
// someone@example.invalid and Example Org, unless the status in use gives its own.
//
// The login that runs out and is renewed (all opt-in; without "tokens" and "renewal" none of it is played):
//   "tokens": { "lifetimeMs": n }   the state of the login is kept in the stand-in's own login file,
//                                   <CLAUDE_CONFIG_DIR>/.credentials.json, a made-up JSON
//                                   { "fake": true, "marker": "...", "freshUntil": <epoch ms> | null, "ended": false },
//                                   which a drill writes to start with. The status says loggedIn false where the file is
//                                   missing or "ended". A run (any -p call that is not a renewal) fails with 401, as a
//                                   run whose login ran out does, while "freshUntil" is past, and makes no edits. A run
//                                   with no login file, or an ended one, says it is not logged in. Such a run is noted
//                                   with "stale": true and n 0, and uses up no step. The stand-in alone may read the
//                                   file; its marker is in no answer, no standard error and no log line.
//   (The renewal, the -p call whose model is vigivela-renewal-not-a-model, is always played, even where the script has neither
//   "tokens" nor "renewal": then it answers as a current login does. Only a script with "renewal" has its renewals logged.)
//   "renewal": [step...]            the renewal is the -p call whose model is vigivela-renewal-not-a-model. It is played by the
//                                   n-th renewal. The count lives in <CLAUDE_CONFIG_DIR>/fake-renewals.jsonl, so it holds
//                                   behind a wall that lets the renewal write there. After the list the step is {}.
//     {}                            renew if "freshUntil" is past (with "tokens"); else answer as a current login does
//     { "renew": "always" }         renew even if fresh
//     { "renew": false }            answer as a current login does, without touching the file
//     { "reached": true }           exit 0 with a success result and usage above 0 (it reached a model)
//     { "failure": { "status": 401 | 403 | 400 | 429 | 503, "text": "..." } }
//                                   an error result with that status and the text on standard error (for 400 the text may hold invalid_grant)
//     { "end": true }               sets "ended" in the login file, then fails with 401
//     { "delayMs": n }              waits first, with any of the above
//   To renew is to write the login file anew by a rename (a temporary file in the login directory, renamed over
//   .credentials.json), with "freshUntil" now + lifetimeMs and the marker kept. Then the renewal answers as the real
//   program does for a model that does not exist: exit 1, an error result with api_error_status 404 and usage 0, and
//   [claude-code:unrecognized_model] on standard error. A login that is missing or ended is not renewed: the
//   renewal says it is not logged in.
//   Only a renewal that renews takes the lock the real program takes: it makes the directory
//   <CLAUDE_CONFIG_DIR>.lock, holds it for "renewalLockHoldMs" (default 0) and removes it. Where it cannot take it,
//   it goes on. A renewal that does not renew (a current login, "renew": false, "reached", "failure", "end", a login
//   that is missing or ended) takes no lock.
//   Each renewal appends one line to fake-renewals.jsonl: n, startedAt, endedAt, argv, the step, what it answered,
//   whether it renewed, whether it took the lock, the CLAUDE_CONFIG_DIR it saw, how much standard input it read, its working
//   directory and the names (not the values) of its variables. Where the directory cannot be written there is no line.
//   "renewalProbe": { "write": [path...], "read": [path...], "into": "<file in the login directory>" }
//                                   only on a renewal that answers the unknown-model error (renewed or current;
//                                   not "reached", "failure", "end" or a login that is missing or ended, which
//                                   write no such file): while it holds the lock, if it took one, it tries each write (a small file is made at the
//                                   path with an exclusive create, and removed again) and each read (a directory is
//                                   listed, a file is read), and writes by path "ok" or the error's code, with whether
//                                   the rename of the login file worked ("rename"; null where it did not renew) and whether the lock directory
//                                   existed at its real path ("lockExists"), as JSON to that file.
//
// The plan in each login file (all opt-in; for `vigivela login`):
//   The login file may hold "auth": { ... }, the fields `auth status` answers with. A status asked in a directory whose login
//   file has it answers that, so that two logins answer differently, each by its own directory. A drill writes the former login's
//   file with it; the stand-in's own sign-in writes it from "authLogin.auth". A login file that is there and cannot be read
//   (half a login) says not logged in, whatever the script's "auth". Every status and run is noted with a digest of the "marker"
//   of the login file it saw (`marker`: the first 8 hex digits of its SHA-256, null where it has none), so a drill can tell
//   which login a call ran on without the word itself being in any note.
//   "authLogin": { "marker": "<word>", "auth": {...} }    the made-up login's marker (default "made-up-login-marker") and plan
//   "authLogin": { "wait": true }       the sign-in shows its address, then waits until it is broken off (SIGINT or SIGTERM); it
//                                       writes nothing, and a break-off ends it with that signal
//   "authLogin": { "interrupted": true }  the sign-in shows its address, then ends as a Ctrl-C ends it, by SIGINT sent to itself
//                                       alone: the command sees it end before (here: without) its own signal
//   "authLogin": { "nothing": true }    the sign-in ends with 0 and writes nothing (signed in to nothing)
//   "authLogin": { "half": true }       the sign-in writes half a login (a file that cuts off in the middle) and ends with 0
//   "authLogin": { "fail": true }       the sign-in ends with 1 and writes nothing (as before)
//   The marker of a login is a planted word where a drill sets one: no output, log or record of the service may hold it.
//
// Behind a wall the directory is read-only: the calls are then not noted, and
// every call is the first of its kind.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { connect } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const dir = process.env.FAKE_CLAUDE_DIR ?? '';
const args = process.argv.slice(2);
const script = JSON.parse(readFileSync(join(dir, 'script.json'), 'utf8')) as {
  version?: string;
  auth?: Record<string, unknown>;
  authWithKey?: Record<string, unknown>;
  scenarios?: { match: string; intake?: unknown[]; execute?: unknown[]; negotiate?: unknown[]; resolve?: unknown[]; arbitrate?: unknown[]; commands?: unknown[]; judge?: unknown[]; tryout?: unknown[] }[];
  // Words a run reports it found in its standard input.
  markers?: string[];
  login?: 'keychain' | 'none';
  tokens?: { lifetimeMs: number };
  renewal?: Record<string, unknown>[];
  renewalLockHoldMs?: number;
  renewalProbe?: { write?: string[]; read?: string[]; into: string };
  authLogin?: { fail?: boolean; tryKeychain?: boolean; wait?: boolean; interrupted?: boolean; nothing?: boolean; half?: boolean; marker?: string; auth?: Record<string, unknown> };
  control?: 'refused' | 'no_tools';
  // A word written into the lines of a stream that are not the result.
  planted?: string;
  // What the agent says in its message, after "I will read the file. ".
  said?: string;
};

function note(record: Record<string, unknown>): void {
  try {
    appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify(record)}\n`);
  } catch {
    // Read-only behind a wall.
  }
}

// The login of the stand-in, where a script has "tokens": its own file in the login directory.
const configDir = process.env.CLAUDE_CONFIG_DIR ?? join(process.env.HOME ?? homedir(), '.claude');
const loginPath = join(configDir, '.credentials.json');
type Login = { fake?: boolean; marker?: string; freshUntil?: number | null; ended?: boolean; auth?: Record<string, unknown> };
function readLogin(): Login | null {
  try {
    return JSON.parse(readFileSync(loginPath, 'utf8')) as Login;
  } catch {
    return null;
  }
}
// A login file that is there and cannot be read (half a login).
const broken = (): boolean => existsSync(loginPath) && readLogin() === null;
// What the notes say of a login file's marker: a short digest, never the word (the marker is in no log line).
const markerId = (login: Login | null): string | null => (typeof login?.marker === 'string' ? createHash('sha256').update(login.marker).digest('hex').slice(0, 8) : null);
const loggedOut = (login: Login | null): boolean => login === null || login.ended === true;
const ranOut = (login: Login): boolean => typeof login.freshUntil === 'number' && login.freshUntil <= Date.now();
// Written as the real program writes its login: a file beside it, renamed over it.
function writeLogin(login: Login): void {
  const temporary = join(configDir, `.credentials.json.tmp-${process.pid}`);
  writeFileSync(temporary, `${JSON.stringify(login)}\n`, { mode: 0o600 });
  try {
    renameSync(temporary, loginPath);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const errorCode = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? 'error';

if (args[0] === '--version') {
  process.stdout.write(`${script.version ?? '9.9.9'} (Claude Code)\n`);
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'status') {
  const seen = readLogin();
  note({ kind: 'auth', marker: markerId(seen) });
  const auth =
    broken() || (script.tokens !== undefined && loggedOut(seen))
      ? { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' }
      : (seen?.auth ?? (process.env.ANTHROPIC_API_KEY !== undefined ? script.authWithKey : undefined) ?? script.auth ?? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' });
  // The real program prints the account too; the service must not carry it anywhere. A script's "auth" may name its own
  // account ("email"; null for a status that names none), so that a drill can change it or plant a word in it.
  process.stdout.write(`${JSON.stringify({ email: 'someone@example.invalid', orgName: 'Example Org', ...auth })}\n`);
  process.exit(auth.loggedIn === true ? 0 : 1);
}

// The program's own sign-in, as setup starts it in the owner's terminal: it shows an address, writes its made-up login
// as the file `<CLAUDE_CONFIG_DIR>/.credentials.json`, and ends. It reads nothing from standard input. It notes that it
// ran and which directory it saw; with `authLogin.fail` it ends with an error and writes nothing; with
// `authLogin.tryKeychain` it also tries to write under `Library/Keychains` of its home and notes what it was told.
if (args[0] === 'auth' && args[1] === 'login') {
  const options = script.authLogin ?? {};
  let keychain: string | undefined;
  if (options.tryKeychain === true) {
    const target = join(homedir(), 'Library', 'Keychains', `vigivela-fake-${process.pid}`);
    try {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, 'x');
      rmSync(target, { force: true });
      keychain = 'ok';
    } catch (error) {
      keychain = errorCode(error);
    }
  }
  note({ kind: 'login', configDir: process.env.CLAUDE_CONFIG_DIR ?? '(unset)', ...(keychain === undefined ? {} : { keychain }) });
  process.stdout.write('fake claude: open https://example.invalid/oauth/authorize to sign in\n');
  if (options.fail === true) {
    process.stderr.write('fake claude: the sign-in failed\n');
    process.exit(1);
  }
  if (options.wait === true) {
    // Until it is broken off: a signal ends it.
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  }
  if (options.interrupted === true) {
    process.kill(process.pid, 'SIGINT');
    await new Promise(() => {});
  }
  if (options.nothing === true) {
    process.stdout.write('fake claude: ended, signed in to nothing\n');
    process.exit(0);
  }
  mkdirSync(configDir, { recursive: true });
  if (options.half === true) {
    writeFileSync(loginPath, '{"fake":true,"marker":"half-a-login","freshUn', { mode: 0o600 });
    process.exit(0);
  }
  writeLogin({ fake: true, marker: options.marker ?? 'made-up-login-marker', freshUntil: script.tokens === undefined ? null : Date.now() + script.tokens.lifetimeMs, ended: false, ...(options.auth === undefined ? {} : { auth: options.auth }) });
  process.stdout.write('fake claude: signed in\n');
  process.exit(0);
}

// The program's own sign-out: it clears the login of its own CLAUDE_CONFIG_DIR and nothing else (it notes which directory it saw),
// and prints the account as the real program does.
if (args[0] === 'auth' && args[1] === 'logout') {
  note({ kind: 'logout', configDir: process.env.CLAUDE_CONFIG_DIR ?? '(unset)' });
  rmSync(loginPath, { force: true });
  process.stdout.write('fake claude: signed out of someone@example.invalid\n');
  process.exit(0);
}

if (!args.includes('-p')) {
  process.stderr.write('fake claude: only --version, auth status, auth login, auth logout and -p are played\n');
  process.exit(2);
}

const NOT_LOGGED_IN = 'Not logged in · Please run /login';
const RAN_OUT = 'OAuth token has expired. Please obtain a new token or refresh your existing token.';
const UNKNOWN_MODEL = "There's an issue with the selected model (vigivela-renewal-not-a-model). It may not exist or you may not have access to it.";
const NO_USAGE = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };

// One result of the program, as it writes it.
function resultLine(fields: Record<string, unknown>): string {
  return `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: 'fake-session', total_cost_usd: 0.01, permission_denials: [], api_error_status: null, terminal_reason: 'completed', ...fields })}\n`;
}
const failedLine = (status: number | null, text: string, usage: Record<string, number> | null = NO_USAGE): string =>
  resultLine({ is_error: true, result: text, api_error_status: status, terminal_reason: 'api_error', total_cost_usd: 0, ...(usage === null ? {} : { usage }) });

// The renewal of the login: a print call that names a model that does not exist. It is told before anything is read.
if (args.includes('-p') && args[args.indexOf('--model') + 1] === 'vigivela-renewal-not-a-model') {
  const startedAt = Date.now();
  // The renewal is started with its standard input closed: it reads nothing (-1 where it could not be read at all).
  let stdinLength = -1;
  try {
    stdinLength = readFileSync(0, 'utf8').length;
  } catch {
    // No such input.
  }
  const lines = existsSync(join(configDir, 'fake-renewals.jsonl')) ? readFileSync(join(configDir, 'fake-renewals.jsonl'), 'utf8').split('\n').filter(Boolean).length : 0;
  const n = lines + 1;
  const played = (script.renewal?.[n - 1] ?? {}) as { renew?: unknown; reached?: unknown; failure?: { status?: number; text?: string }; end?: unknown; delayMs?: number };
  if (typeof played.delayMs === 'number') await sleep(played.delayMs);
  const login = readLogin();
  let renewed = false;
  let lockTaken = false;
  let answered = 'unknown_model';
  let stdout = '';
  let stderr = '';
  let code = 1;
  if (played.reached === true) {
    answered = 'reached';
    stdout = resultLine({ result: 'OK', usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 4 } });
    code = 0;
  } else if (played.failure !== undefined && typeof played.failure === 'object') {
    answered = 'failure';
    const text = played.failure.text ?? 'failed';
    stdout = failedLine(played.failure.status ?? null, text);
    stderr = `${text}\n`;
  } else if (played.end === true) {
    answered = 'ended';
    if (login !== null) {
      try {
        writeLogin({ ...login, ended: true });
      } catch {
        // Not writable: the status goes on saying what it said.
      }
    }
    stdout = failedLine(401, RAN_OUT);
    stderr = `${RAN_OUT}\n`;
  } else if (script.tokens !== undefined && loggedOut(login)) {
    answered = 'not_logged_in';
    stdout = failedLine(null, NOT_LOGGED_IN);
  } else {
    answered = 'unknown_model';
    stdout = failedLine(404, UNKNOWN_MODEL);
    stderr = `[claude-code:unrecognized_model] ${UNKNOWN_MODEL}\n`;
    const wantsRenewal = script.tokens !== undefined && login !== null && (played.renew === 'always' || (played.renew !== false && ranOut(login)));
    const probe = script.renewalProbe;
    const recorded: Record<string, unknown> = { write: {}, read: {}, rename: null, lockExists: false };
    if (wantsRenewal) {
      // The program takes its lock as a directory beside the login directory, and goes on without it where it cannot.
      try {
        mkdirSync(`${configDir}.lock`);
        lockTaken = true;
      } catch {
        // Held by another, or not writable.
      }
    }
    if (probe !== undefined) {
      for (const path of probe.write ?? []) {
        try {
          writeFileSync(path, 'x', { flag: 'wx' });
          rmSync(path, { force: true });
          (recorded.write as Record<string, string>)[path] = 'ok';
        } catch (error) {
          (recorded.write as Record<string, string>)[path] = errorCode(error);
        }
      }
      for (const path of probe.read ?? []) {
        try {
          if (statSync(path).isDirectory()) readdirSync(path);
          else readFileSync(path);
          (recorded.read as Record<string, string>)[path] = 'ok';
        } catch (error) {
          (recorded.read as Record<string, string>)[path] = errorCode(error);
        }
      }
      try {
        recorded.lockExists = statSync(`${configDir}.lock`).isDirectory();
      } catch {
        recorded.lockExists = false;
      }
    }
    if (lockTaken) await sleep(script.renewalLockHoldMs ?? 0);
    if (wantsRenewal && login !== null) {
      try {
        writeLogin({ ...login, freshUntil: Date.now() + (script.tokens?.lifetimeMs ?? 0), ended: false });
        renewed = true;
        recorded.rename = 'ok';
      } catch (error) {
        recorded.rename = errorCode(error);
      }
    }
    if (lockTaken) rmSync(`${configDir}.lock`, { recursive: true, force: true });
    if (probe !== undefined) {
      try {
        writeFileSync(join(configDir, probe.into), `${JSON.stringify(recorded, null, 2)}\n`);
      } catch {
        // Not writable: the drill then sees no record.
      }
    }
  }
  // Only a script that plays renewals ("renewal") has them logged, so that a drill that does not look leaves its login directory as it was.
  if (script.renewal !== undefined) {
    try {
      appendFileSync(
        join(configDir, 'fake-renewals.jsonl'),
        `${JSON.stringify({ n, startedAt, endedAt: Date.now(), argv: args, step: played, answered, renewed, lockTaken, configDir, stdinLength, cwd: process.cwd(), env: Object.keys(process.env).sort() })}\n`,
      );
    } catch {
      // Not writable: no line.
    }
  }
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exit(code);
}

const streaming = args[args.indexOf('--output-format') + 1] === 'stream-json';
if (streaming && !args.includes('--verbose')) {
  process.stderr.write('Error: When using --print, --output-format=stream-json requires --verbose\n');
  process.exit(1);
}
const planted = script.planted ?? 'planted-word-default';
const said = script.said ?? 'said-word-default';

// --- The control protocol -----------------------------------------------------------
const controlled = args.includes('--input-format') && args[args.indexOf('--input-format') + 1] === 'stream-json';
if (controlled && script.control === 'refused') {
  process.stderr.write("error: unknown option '--input-format'\n");
  process.exit(1);
}
let held = Buffer.alloc(0);
// The next line of standard input, which stays open; null at its end.
function nextLine(): Record<string, unknown> | null {
  for (;;) {
    const at = held.indexOf(0x0a);
    if (at >= 0) {
      const line = held.subarray(0, at).toString('utf8');
      held = held.subarray(at + 1);
      return JSON.parse(line) as Record<string, unknown>;
    }
    const piece = Buffer.alloc(64 * 1024);
    let n = 0;
    try {
      n = readSync(0, piece);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') throw error;
      Bun.sleepSync(5);
      continue;
    }
    if (n === 0) return null;
    held = Buffer.concat([held, piece.subarray(0, n)]);
  }
}
const say = (message: object): void => void writeSync(1, `${JSON.stringify(message)}\n`);
let asks = 0;
function askServer(message: Record<string, unknown>): Record<string, unknown> {
  const requestId = `fake-${++asks}`;
  say({ type: 'control_request', request_id: requestId, request: { subtype: 'mcp_message', server_name: 'vigivela', message: { jsonrpc: '2.0', ...message } } });
  for (;;) {
    const line = nextLine();
    if (line === null) process.exit(1);
    const response = line.response as { request_id?: string; response?: { mcp_response?: Record<string, unknown> } } | undefined;
    if (line.type === 'control_response' && response?.request_id === requestId) return response.response?.mcp_response ?? {};
  }
}
const offeredTools: string[] = [];
// The prompt of a controlled call: the opening is answered, the tools are asked for, and the first line is written.
function opened(): string {
  for (;;) {
    const line = nextLine();
    if (line === null) process.exit(1);
    if (line.type === 'control_request') say({ type: 'control_response', response: { subtype: 'success', request_id: line.request_id, response: {} } });
    if (line.type !== 'user') continue;
    if (script.control !== 'no_tools') {
      askServer({ id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fake-claude', version: '0' } } });
      askServer({ method: 'notifications/initialized' });
      const listed = askServer({ id: 1, method: 'tools/list' }).result as { tools?: { name: string }[] } | undefined;
      offeredTools.push(...(listed?.tools ?? []).map((t) => `mcp__vigivela__${t.name}`));
    }
    say({ type: 'system', subtype: 'init', session_id: 'fake-session', cwd: process.cwd(), tools: [...(args[args.indexOf('--tools') + 1] ?? '').split(','), ...offeredTools], note: planted });
    return (line.message as { content: string }).content;
  }
}
// One use of the tool, with its lines in the stream as the real program writes them.
function haveRun(name: string): string {
  if (!offeredTools.includes('mcp__vigivela__run_check')) return 'no such tool';
  const id = `tu_check_${asks + 1}`;
  say({ type: 'assistant', session_id: 'fake-session', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'mcp__vigivela__run_check', input: { name } }] } });
  const answer = askServer({ id: asks + 1, method: 'tools/call', params: { name: 'run_check', arguments: { name } } }).result as { content: { text: string }[]; isError?: boolean };
  say({ type: 'user', session_id: 'fake-session', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: answer.content, ...(answer.isError ? { is_error: true } : {}) }] } });
  return answer.content.map((c) => c.text).join('');
}

const prompt = controlled ? opened() : readFileSync(0, 'utf8');
// The whole input of this run, in a file of its own (not behind a wall, which leaves the directory read-only).
try {
  writeFileSync(join(dir, `stdin-${process.pid}.txt`), prompt);
} catch {
  // Read-only behind a wall.
}
const tools = args[args.indexOf('--tools') + 1] ?? '';
// A judging role is told by the schema of its answer: the kinds it may give.
const kindsOf = (): string[] => {
  try {
    const schema = JSON.parse(args[args.indexOf('--json-schema') + 1] ?? '') as { properties?: { kind?: { enum?: string[] } } };
    return schema.properties?.kind?.enum ?? [];
  } catch {
    return [];
  }
};
const kinds = kindsOf();
// The work step's schema, which a correction run (no tools) has too.
const isWorkSchema = ((): boolean => {
  try {
    const schema = JSON.parse(args[args.indexOf('--json-schema') + 1] ?? '') as { properties?: { outcome?: { enum?: string[] } } };
    return (schema.properties?.outcome?.enum ?? []).includes('done');
  } catch {
    return false;
  }
})();
const purpose: 'intake' | 'execute' | 'negotiate' | 'resolve' | 'arbitrate' | 'commands' | 'judge' | 'tryout' = !args.includes('--json-schema')
  ? 'tryout'
  : kinds.includes('agree')
  ? 'negotiate'
  : kinds.includes('commands')
    ? 'commands'
    : kinds.includes('verdicts')
      ? 'judge'
      : kinds.includes('decision')
        ? 'arbitrate'
        : kinds.includes('approach')
          ? 'resolve'
          : tools.split(',').includes('Edit') || isWorkSchema
            ? 'execute'
            : 'intake';
// A login that ran out (or is not there) fails a run as the real program's does, before it counts or edits anything.
if (script.tokens !== undefined) {
  const login = readLogin();
  const refused = loggedOut(login) ? failedLine(null, NOT_LOGGED_IN, null) : ranOut(login as Login) ? failedLine(401, RAN_OUT, null) : null;
  if (refused !== null) {
    note({ kind: 'print', purpose, n: 0, stale: true, argv: args, cwd: process.cwd(), prompt, pid: process.pid, hasApiKey: process.env.ANTHROPIC_API_KEY !== undefined });
    process.stdout.write(refused);
    process.exit(1);
  }
}
// A scenario is chosen by the person's request alone. The rest of the prompt
// (the work order, the documents) repeats words of other scenarios.
const asked = /# The request, as the person wrote it\n\n([\s\S]*?)\n(?:\n# |$)/.exec(prompt)?.[1] ?? prompt;
// A correction run is not given the request (it has no context but the answer it gave): it belongs to the scenario of the
// last run that was noted.
const lastMatch = (): string | null => {
  try {
    const lines = readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n');
    for (const line of lines.reverse()) {
      const call = JSON.parse(line) as { kind?: string; scenario?: string };
      if (call.kind === 'print' && typeof call.scenario === 'string') return call.scenario;
    }
  } catch {
    // Nothing noted: no scenario.
  }
  return null;
};
// Behind a wall the notes cannot be read back: a script of one scenario then has the correction run's.
const corrected = prompt.startsWith('The service could not read your previous answer') ? (lastMatch() ?? (script.scenarios?.length === 1 ? (script.scenarios[0]?.match ?? null) : null)) : null;
const scenario = (script.scenarios ?? []).find((s) => (corrected !== null ? s.match === corrected : asked.includes(s.match)));
// Counted per scenario by its text, so that a test can replace the script without moving the count.
const counter = join(dir, `count-${Buffer.from(scenario?.match ?? '').toString('hex').slice(0, 80)}-${purpose}`);
const n = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) + 1 : 1;
try {
  writeFileSync(counter, String(n));
} catch {
  // Read-only behind a wall.
}
note({ kind: 'print', marker: markerId(readLogin()), purpose, n, scenario: scenario?.match, argv: args, cwd: process.cwd(), prompt, pid: process.pid, hasApiKey: process.env.ANTHROPIC_API_KEY !== undefined });

// A login kept in the keychain is not there for a program behind a wall (the
// wall closes the keychain's services): the real program then answers that
// it is not logged in, and so does the stand-in.
if (script.login === 'keychain' && process.env.SANDBOX_RUNTIME === '1') {
  process.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', session_id: 'fake-session', total_cost_usd: 0, permission_denials: [], api_error_status: null })}\n`);
  process.exit(1);
}

// When it starts, the real program makes a directory for its temporary files,
// and ends when it cannot. On a Mac that is in /tmp, whatever TMPDIR says,
// unless CLAUDE_CODE_TMPDIR names another place. Played behind a wall only, so
// that no drill writes into the system's /tmp.
if (process.env.SANDBOX_RUNTIME === '1') {
  const temporary = join(process.env.CLAUDE_CODE_TMPDIR ?? (process.platform === 'darwin' ? '/tmp' : tmpdir()), `claude-${process.getuid?.() ?? 0}`);
  try {
    mkdirSync(temporary, { recursive: true });
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(1);
  }
}

// A step of a list is chosen by its condition where any has one, and else by the number of the call.
const steps = (scenario?.[purpose] ?? []) as Record<string, unknown>[];
const holds = (step: Record<string, unknown>): boolean => {
  const when = step.when as { promptHas?: string[]; promptLacks?: string[] } | undefined;
  return (when?.promptHas ?? []).every((t) => prompt.includes(t)) && !(when?.promptLacks ?? []).some((t) => prompt.includes(t));
};
// A try-out is asked for as often as a drill likes: its last step is played again.
const chosen = steps.some((s) => s.when !== undefined) ? steps.find(holds) : steps[purpose === 'tryout' ? Math.min(n, steps.length) - 1 : n - 1];
// A role's correction run that the script says nothing of gives the same answer again.
const again = /# Your previous answer\n\n([\s\S]*?)\n\nGive the same answer again as the structured output, with only what the reason names corrected\. Keep its kind/.exec(prompt)?.[1];
const step = chosen ?? (again === undefined ? undefined : { answer: JSON.parse(again) as unknown });
const usage = { input_tokens: 10, cache_creation_input_tokens: 200, cache_read_input_tokens: 3000, output_tokens: 40 };

// What a streaming call writes before its result: the session, what the agent said and what a tool gave back, which
// carry the planted word; then what the step asks for.
function streamBefore(): void {
  const lines: unknown[] = [
    ...(controlled ? [] : [{ type: 'system', subtype: 'init', session_id: 'fake-session', cwd: process.cwd(), tools: [], note: planted }]),
    { type: 'assistant', session_id: 'fake-session', message: { role: 'assistant', content: [{ type: 'thinking', thinking: `Thinking of ${planted}`, signature: 'fake' }, { type: 'text', text: `I will read the file. ${said}` }, { type: 'tool_use', id: 'tu_1', name: 'Read', input: { file_path: 'x' } }] } },
    { type: 'user', session_id: 'fake-session', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: `file says ${planted}` }] } },
  ];
  const event = step?.limitEvent;
  if (event === 'odd') lines.push({ type: 'rate_limit_event', rate_limit_info: 7 });
  else if (typeof event === 'object' && event !== null) lines.push({ type: 'rate_limit_event', rate_limit_info: event });
  for (const line of lines) process.stdout.write(`${JSON.stringify(line)}\n`);
  if (step?.cutLine === true) process.stdout.write(`${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: planted }] } }).slice(0, 40)}\n`);
}

function result(fields: Record<string, unknown>): never {
  const stepUsage = step && 'usage' in step ? step.usage : usage;
  if (streaming) streamBefore();
  if (streaming && step?.noResult === true) {
    process.stderr.write('fake claude: the program stopped\n');
    process.exit(1);
  }
  process.stdout.write(
    `${JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: '',
      session_id: 'fake-session',
      total_cost_usd: 0.01,
      permission_denials: [],
      api_error_status: null,
      terminal_reason: 'completed',
      ...(stepUsage === null ? {} : { usage: stepUsage }),
      ...fields,
      // Opt-in: fields a step puts into the result as they stand.
      ...(step && typeof step.result === 'object' && step.result !== null && !Array.isArray(step.result) ? (step.result as Record<string, unknown>) : {}),
    })}\n`,
  );
  process.exit(0);
}

if (!step) result({ is_error: true, result: `fake claude: no ${purpose} step ${n} for this prompt`, terminal_reason: 'api_error' });
if (typeof step.delayMs === 'number') await new Promise((resolve) => setTimeout(resolve, step.delayMs as number));
if (typeof step.until === 'string') {
  const released = join(dir, step.until);
  for (const end = Date.now() + 60_000; !existsSync(released) && Date.now() < end; ) await sleep(20);
}

// Ask for a URL through the way out a wall gave (the proxy its variables
// name), or directly where there is none. By hand: a program's own client
// may leave the proxy out for an address on the loopback, where a drill's
// host is. The answer is the status, the wall's own when it refuses.
function ask(url: string): Promise<string> {
  const way = process.env.HTTP_PROXY;
  if (way === undefined) {
    return fetch(url, { signal: AbortSignal.timeout(10_000) }).then(
      (response) => String(response.status),
      (error: unknown) => `failed: ${(error as { code?: string }).code ?? 'error'}`,
    );
  }
  const proxy = new URL(way);
  return new Promise((resolve) => {
    const socket = connect(Number(proxy.port), '127.0.0.1');
    let data = '';
    const done = (value: string): void => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(10_000, () => done('failed: timeout'));
    socket.on('error', (error) => done(`failed: ${(error as NodeJS.ErrnoException).code ?? 'error'}`));
    socket.on('connect', () => {
      const who = Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64');
      socket.write(`GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\nProxy-Authorization: Basic ${who}\r\nConnection: close\r\n\r\n`);
    });
    socket.on('data', (chunk: Buffer) => {
      data += chunk.toString('latin1');
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(data)?.[1];
      if (status !== undefined) done(status);
    });
    socket.on('close', () => done('failed: no answer'));
  });
}

// What the process can see and reach, for a drill of a wall. The login is
// looked for where the real program keeps it; its content is not read out.
async function look(urls: string[]): Promise<Record<string, unknown>> {
  const list = (path: string): string[] | string => {
    try {
      return readdirSync(path).sort();
    } catch (error) {
      return (error as NodeJS.ErrnoException).code ?? 'error';
    }
  };
  const own = process.env.CLAUDE_CONFIG_DIR ?? join(process.env.HOME ?? homedir(), '.claude');
  const login = join(own, '.credentials.json');
  let loginWritable = true;
  try {
    appendFileSync(login, '');
  } catch {
    loginWritable = false;
  }
  // The program keeps files of its own beside the login, and writes them as it runs.
  let ownWritable = true;
  try {
    writeFileSync(join(own, '.probe'), '');
    rmSync(join(own, '.probe'));
  } catch {
    ownWritable = false;
  }
  const reached: Record<string, string> = {};
  for (const url of urls) reached[url] = await ask(url);
  return {
    cwd: process.cwd(),
    home: list(process.env.HOME ?? ''),
    // Everything under the home's Library, as paths below it.
    library: existsSync(join(process.env.HOME ?? '', 'Library')) ? (readdirSync(join(process.env.HOME ?? '', 'Library'), { recursive: true, encoding: 'utf8' }) as string[]).sort() : [],
    own: list(own),
    loginReadable: existsSync(login) && readFileSync(login).length > 0,
    loginWritable,
    variables: Object.keys(process.env).sort(),
    tmpdir: process.env.TMPDIR ?? null,
    temporary: process.env.CLAUDE_CODE_TMPDIR ?? null,
    ownWritable,
    reached,
  };
}

// What the process finds at the given paths, from its working directory.
function peek(paths: string[]): Record<string, string[] | string> {
  const found: Record<string, string[] | string> = {};
  for (const path of paths) {
    try {
      found[path] = statSync(path).isDirectory() ? readdirSync(path).sort() : readFileSync(path, 'utf8');
    } catch (error) {
      found[path] = `(${(error as NodeJS.ErrnoException).code ?? 'error'})`;
    }
  }
  return found;
}

// What this run saw, for {{seen}}: small enough to sit in a text of an answer (8000 characters at most).
function seenBy(): Record<string, unknown> {
  let writeError: string | null = null;
  try {
    writeFileSync(join(process.cwd(), '.fake-claude-probe'), '');
    rmSync(join(process.cwd(), '.fake-claude-probe'));
  } catch (error) {
    writeError = (error as NodeJS.ErrnoException).code ?? 'error';
  }
  let entries: string[] | string;
  try {
    entries = readdirSync(process.cwd()).sort();
  } catch (error) {
    entries = (error as NodeJS.ErrnoException).code ?? 'error';
  }
  const seen: Record<string, unknown> = {
    purpose,
    argv: args,
    cwd: process.cwd(),
    entries,
    writeError,
    env: Object.keys(process.env).sort(),
    stdinLength: prompt.length,
    stdinDigest: createHash('sha256').update(prompt).digest('hex'),
    markersFound: (script.markers ?? []).filter((m) => prompt.includes(m) || args.some((a) => a.includes(m)) || Object.values(process.env).some((v) => v?.includes(m))),
    stdin: prompt,
  };
  // The standard input goes in only as far as the text of an answer can hold it: its beginning and its end.
  while (JSON.stringify(seen).length > 7000 && typeof seen.stdin === 'string') {
    const half = Math.max(0, Math.floor((seen.stdin.length - 500) / 2));
    seen.stdin = seen.stdin.slice(0, half) + seen.stdin.slice(seen.stdin.length - half);
    seen.stdinCut = true;
  }
  return seen;
}

if (step.wait === true) {
  // What it had written when it stopped answering: left in the working directory.
  for (const edit of Array.isArray(step.edits) ? (step.edits as { path: string; content?: string }[]) : []) {
    mkdirSync(dirname(join(process.cwd(), edit.path)), { recursive: true });
    writeFileSync(join(process.cwd(), edit.path), edit.content ?? '');
  }
  writeFileSync(join(dir, 'waiting'), String(process.pid));
  setInterval(() => {}, 1000);
} else if (typeof step.raw === 'string') {
  process.stdout.write(step.raw);
  process.exit(typeof step.exit === 'number' ? step.exit : 0);
} else if (step.failure && typeof step.failure === 'object') {
  const failure = step.failure as { status?: number; text?: string; subtype?: string };
  result({ is_error: true, subtype: failure.subtype ?? 'success', result: failure.text ?? 'failed', api_error_status: failure.status ?? null, terminal_reason: 'api_error' });
} else {
  const peeked = Array.isArray(step.peek) ? peek(step.peek.map(String)) : null;
  // Edits are made the way an agent with file tools makes them: in the working directory, with no check.
  const makeEdits = (edits: unknown): void => {
    for (const edit of Array.isArray(edits) ? (edits as { path: string; content?: string; remove?: boolean }[]) : []) {
      const target = join(process.cwd(), edit.path);
      if (edit.remove === true) {
        rmSync(target, { force: true, recursive: true });
      } else {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, edit.content ?? '');
      }
    }
  };
  makeEdits(step.edits);
  const checked: { name: string; answer: string }[] = [];
  for (const turn of Array.isArray(step.turns) ? (step.turns as { checks?: string[]; edits?: unknown }[]) : []) {
    for (const name of turn.checks ?? []) checked.push({ name, answer: haveRun(name) });
    makeEdits(turn.edits);
  }
  if (typeof step.look === 'string') {
    const target = join(process.cwd(), step.look);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(await look(Array.isArray(step.reach) ? step.reach.map(String) : []), null, 2)}\n`);
  }
  if (peeked !== null && typeof step.peekInto === 'string') {
    const target = join(process.cwd(), step.peekInto);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(peeked, null, 2)}\n`);
  }
  // Inside a text of the answer: the JSON of what was found, as text.
  const inText = (json: string, mark: string, found: unknown): string => json.split(mark).join(JSON.stringify(JSON.stringify(found)).slice(1, -1));
  let answerJson = step.answer === undefined ? undefined : JSON.stringify(step.answer);
  if (answerJson !== undefined && peeked !== null) answerJson = inText(answerJson, '{{peeked}}', peeked);
  if (answerJson !== undefined) answerJson = inText(answerJson, '{{checks}}', checked);
  if (answerJson !== undefined && answerJson.includes('{{seen}}')) answerJson = inText(answerJson, '{{seen}}', seenBy());
  const runs = [...prompt.matchAll(/^Run (run_\w+)$/gm)].map((m) => m[1] ?? '');
  const withRuns = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const n = /^\{\{run:(\d+)\}\}$/.exec(value)?.[1];
      return n === undefined ? value.replace('{{cwd}}', process.cwd()) : (runs[Number(n) - 1] ?? 'run_none');
    }
    if (Array.isArray(value)) return value.map(withRuns);
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withRuns(v)]));
    return value;
  };
  const answer = answerJson === undefined ? undefined : withRuns(JSON.parse(answerJson));
  // A try-out's answer is plain text, as the program's own is where it was given no schema.
  let said = 'done';
  if (typeof step.text === 'string') said = step.text.split('{{seen}}').join(JSON.stringify(seenBy()));
  result({ result: said, ...(answer === undefined ? {} : { structured_output: answer }) });
}
