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
//   { "wait": true }                                      runs until it is stopped
// It is read again on every call, so a test can change it while the service runs.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const dir = process.env.FAKE_CLAUDE_DIR ?? '';
const args = process.argv.slice(2);
const script = JSON.parse(readFileSync(join(dir, 'script.json'), 'utf8')) as {
  version?: string;
  auth?: Record<string, unknown>;
  scenarios?: { match: string; intake?: unknown[]; execute?: unknown[] }[];
};

function note(record: Record<string, unknown>): void {
  appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify(record)}\n`);
}

if (args[0] === '--version') {
  process.stdout.write(`${script.version ?? '9.9.9'} (Claude Code)\n`);
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'status') {
  note({ kind: 'auth' });
  const auth = script.auth ?? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' };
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
const purpose = tools.split(',').includes('Edit') ? 'execute' : 'intake';
// A scenario is chosen by the person's request alone. The rest of the prompt
// (the work order, the documents) repeats words of other scenarios.
const asked = /# The request, as the person wrote it\n\n([\s\S]*?)\n(?:\n# |$)/.exec(prompt)?.[1] ?? prompt;
const scenario = (script.scenarios ?? []).find((s) => asked.includes(s.match));
// Counted per scenario by its text, so that a test can replace the script without moving the count.
const counter = join(dir, `count-${Buffer.from(scenario?.match ?? '').toString('hex').slice(0, 80)}-${purpose}`);
const n = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) + 1 : 1;
writeFileSync(counter, String(n));
note({ kind: 'print', purpose, n, argv: args, cwd: process.cwd(), prompt, pid: process.pid, hasApiKey: process.env.ANTHROPIC_API_KEY !== undefined });

const step = (scenario?.[purpose] ?? [])[n - 1] as Record<string, unknown> | undefined;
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

if (step.wait === true) {
  writeFileSync(join(dir, 'waiting'), String(process.pid));
  setInterval(() => {}, 1000);
} else if (typeof step.raw === 'string') {
  process.stdout.write(step.raw);
  process.exit(typeof step.exit === 'number' ? step.exit : 0);
} else if (step.failure && typeof step.failure === 'object') {
  const failure = step.failure as { status?: number; text?: string; subtype?: string };
  result({ is_error: true, subtype: failure.subtype ?? 'success', result: failure.text ?? 'failed', api_error_status: failure.status ?? null, terminal_reason: 'api_error' });
} else {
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
  result({ result: 'done', ...(step.answer === undefined ? {} : { structured_output: step.answer }) });
}
