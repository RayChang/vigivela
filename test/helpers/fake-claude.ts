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
//   { "text": "..." }                                     a try-out's answer (a call with no schema: "tryout" steps); {{seen}} is replaced as below
// A scenario also holds the steps of the judging roles, by the n-th call of the role: "negotiate", "resolve",
// "arbitrate" and, for the evaluator at judgment, "commands" (the first run of a judgment: what to run) and "judge"
// (the second: the verdicts). A role is told from the schema it is given (`--json-schema`). A step of a role may hold
// "when": { "promptHas": ["text"...], "promptLacks": ["text"...] }; the first step of the list whose condition
// holds is the one played (a step with no condition always holds), and the n-th is played where no step has
// one. Behind a wall nothing can be written down (the counters too), so a drill that runs a role behind one
// tells its steps apart by what the prompt holds.
// A step may hold "delayMs": it waits that long before it answers (and is stopped by the service if the call's time runs out).
// In an answer, a text that is exactly "{{run:N}}" is the ID of the N-th run the service's commands made, as the
// prompt of the second run of a judgment gives them ("Run <id>"); where there is none, "run_none".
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
//
// Behind a wall the directory is read-only: the calls are then not noted, and
// every call is the first of its kind.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
  login?: 'keychain';
};

function note(record: Record<string, unknown>): void {
  try {
    appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify(record)}\n`);
  } catch {
    // Read-only behind a wall.
  }
}

if (args[0] === '--version') {
  process.stdout.write(`${script.version ?? '9.9.9'} (Claude Code)\n`);
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'status') {
  note({ kind: 'auth' });
  const auth =
    (process.env.ANTHROPIC_API_KEY !== undefined ? script.authWithKey : undefined) ?? script.auth ?? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' };
  // The real program prints the account too; the service must not carry it anywhere.
  process.stdout.write(`${JSON.stringify({ ...auth, email: 'someone@example.invalid', orgName: 'Example Org' })}\n`);
  process.exit(auth.loggedIn === true ? 0 : 1);
}

if (!args.includes('-p')) {
  process.stderr.write('fake claude: only --version, auth status and -p are played\n');
  process.exit(2);
}

const prompt = readFileSync(0, 'utf8');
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
          : tools.split(',').includes('Edit')
            ? 'execute'
            : 'intake';
// A scenario is chosen by the person's request alone. The rest of the prompt
// (the work order, the documents) repeats words of other scenarios.
const asked = /# The request, as the person wrote it\n\n([\s\S]*?)\n(?:\n# |$)/.exec(prompt)?.[1] ?? prompt;
const scenario = (script.scenarios ?? []).find((s) => asked.includes(s.match));
// Counted per scenario by its text, so that a test can replace the script without moving the count.
const counter = join(dir, `count-${Buffer.from(scenario?.match ?? '').toString('hex').slice(0, 80)}-${purpose}`);
const n = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) + 1 : 1;
try {
  writeFileSync(counter, String(n));
} catch {
  // Read-only behind a wall.
}
note({ kind: 'print', purpose, n, argv: args, cwd: process.cwd(), prompt, pid: process.pid, hasApiKey: process.env.ANTHROPIC_API_KEY !== undefined });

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
const step = steps.some((s) => s.when !== undefined) ? steps.find(holds) : steps[purpose === 'tryout' ? Math.min(n, steps.length) - 1 : n - 1];
const usage = { input_tokens: 10, cache_creation_input_tokens: 200, cache_read_input_tokens: 3000, output_tokens: 40 };

function result(fields: Record<string, unknown>): never {
  const stepUsage = step && 'usage' in step ? step.usage : usage;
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
    })}\n`,
  );
  process.exit(0);
}

if (!step) result({ is_error: true, result: `fake claude: no ${purpose} step ${n} for this prompt`, terminal_reason: 'api_error' });
if (typeof step.delayMs === 'number') await new Promise((resolve) => setTimeout(resolve, step.delayMs as number));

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
    markersFound: (script.markers ?? []).filter((m) => prompt.includes(m) || args.some((a) => a.includes(m)) || Object.values(process.env).some((v) => v?.includes(m))),
    stdin: prompt,
  };
  // The standard input goes in only as far as the text of an answer can hold it.
  while (JSON.stringify(seen).length > 7000 && typeof seen.stdin === 'string') {
    seen.stdin = seen.stdin.slice(0, Math.max(0, seen.stdin.length - 500));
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
  for (const edit of Array.isArray(step.edits) ? (step.edits as { path: string; content?: string; remove?: boolean }[]) : []) {
    const target = join(process.cwd(), edit.path);
    if (edit.remove === true) {
      rmSync(target, { force: true, recursive: true });
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, edit.content ?? '');
    }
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
  if (answerJson !== undefined && answerJson.includes('{{seen}}')) answerJson = inText(answerJson, '{{seen}}', seenBy());
  const runs = [...prompt.matchAll(/^Run (run_\w+)$/gm)].map((m) => m[1] ?? '');
  const withRuns = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const n = /^\{\{run:(\d+)\}\}$/.exec(value)?.[1];
      return n === undefined ? value : (runs[Number(n) - 1] ?? 'run_none');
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
