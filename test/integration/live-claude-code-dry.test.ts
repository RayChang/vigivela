// The live drill script of Claude Code (scripts/live-claude-code.ts), run against the repository's stand-in program. The
// real run spends a person's plan and is not part of the suite; this keeps the script itself honest: what it records of
// each call, what it says of a correction run, and that it names neither the login nor the plan.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'bun:test';
import { doneAnswer, proposalAnswer, SUBSCRIPTION, useFakeClaude, type FakeScript } from '../helpers/claude.ts';
import { cleanup, makeSandbox, shortTempDir } from '../helpers/harness.ts';
import { MAC } from '../helpers/wall.ts';

afterEach(cleanup);

const SCRIPT = join(import.meta.dir, '..', '..', 'scripts', 'live-claude-code.ts');

interface Call {
  call: string;
  total: number | null;
  models: { model: string }[] | null;
  turns: number | null;
  durationMs: number | null;
  end: string | null;
}

async function drill(script: FakeScript, args: string[], deepTmp = false): Promise<{ code: number | null; output: string; record: Record<string, unknown>; login: string }> {
  const sb = await makeSandbox();
  const fake = await useFakeClaude(sb, script);
  const login = join(sb.base, 'live-login', 'login');
  await mkdir(login, { recursive: true, mode: 0o700 });
  await writeFile(join(login, '.credentials.json'), `${JSON.stringify({ fake: true, freshUntil: Date.now() + 3_600_000, ended: false })}\n`, { mode: 0o600 });
  const out = join(sb.base, 'record.json');
  // The script makes the service's directory in its temporary one, and the path of a socket has a limit: on a Mac the
  // temporary directory is long, so it is given a short one (kb/wiki/lessons/judging-roles.md).
  const shallow = MAC ? await shortTempDir() : join(sb.base, 'live-tmp');
  const tmp = deepTmp ? join(shallow, 'd'.repeat(100)) : shallow;
  await mkdir(tmp, { recursive: true });
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: sb.base, LANG: 'C.UTF-8', TMPDIR: tmp, VIGIVELA_CLAUDE: fake.program, VIGIVELA_CLAUDE_LOGIN_DIR: login };
  // The script looks at the order every 0.1 s instead of every 2 s, as the dry runs of live-roles.ts do.
  const child = spawn(process.execPath, [SCRIPT, '--out', out, '--poll', '100', ...args], { cwd: sb.base, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  return { code, output, record: JSON.parse(readFileSync(out, 'utf8')) as Record<string, unknown>, login };
}

const MODELS = { 'claude-big': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40 }, 'claude-small': { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } };
const facts = { modelUsage: MODELS, num_turns: 3, duration_ms: 1200 };
const total = (name: string): Record<string, unknown> =>
  proposalAnswer({ deliverables: [{ path: 'TOTAL.md', description: 'The total.' }], criteria: [{ id: 'A', expected: 'the total is there', check: 'command', name }] });

test('the order of the live script is recorded with what each call reported: the models, the turns, the duration and the end', async () => {
  const greeting = proposalAnswer({ deliverables: [{ path: 'GREETING.md', description: 'The greeting.' }], criteria: [{ id: 'A', expected: 'the greeting is there', check: 'text_contains', path: 'GREETING.md', text: 'Hello from Vigivela' }] });
  const run = await drill(
    {
      auth: SUBSCRIPTION,
      scenarios: [
        {
          match: 'GREETING.md',
          intake: [{ answer: greeting, result: facts }],
          execute: [{ answer: doneAnswer(), edits: [{ path: 'GREETING.md', content: 'Hello from Vigivela\n' }, { path: 'SCRATCH.txt', content: 'scratch\n' }], turns: [{ checks: ['greeting'] }], result: facts }],
        },
      ],
    },
    [],
  );
  assert.equal(run.code, 0, run.output);
  const calls = run.record.calls as Call[];
  assert.deepEqual(calls.map((c) => [c.call, c.models?.map((m) => m.model), c.turns, c.durationMs, c.end]), [
    ['claude-code:intake:r1:1', ['claude-big', 'claude-small'], 3, 1200, 'success'],
    ['claude-code:execute:r1:1', ['claude-big', 'claude-small'], 3, 1200, 'success'],
  ]);
  const text = run.output + JSON.stringify(run.record);
  assert.equal(text.includes(run.login), false, 'the login directory');
  assert.equal(text.includes('subscription:max'), false, 'the name of the plan');
});

test('--misnamed-check: an answer out of shape and its correction run are recorded, the order is cancelled at the proposal, and no work is done', async () => {
  const run = await drill({ auth: SUBSCRIPTION, scenarios: [{ match: 'TOTAL.md', intake: [{ answer: total('check:total'), result: facts }, { answer: total('total'), result: facts }] }] }, ['--misnamed-check']);
  assert.equal(run.code, 0, run.output);
  assert.equal(run.record.correctionRun, 'mended: the corrected answer became the proposal');
  const refused = run.record.refusedAnswers as { reason: string; corrected: boolean }[];
  assert.deepEqual(refused.map((r) => r.corrected), [true]);
  assert.match(refused[0]?.reason ?? '', /must be the name of a registered check/);
  assert.deepEqual((run.record.calls as Call[]).map((c) => [c.call, c.end]), [['claude-code:intake:r1:1', 'success'], ['claude-code:intake:r1:1:correction', 'success']]);
  assert.equal((run.record.usage as { calls: number }).calls, 2);
  assert.match(JSON.stringify(run.record.criteria), /"total"/);
});

test('--misnamed-check: an answer in shape at once says so, and one that stays out of shape fails the run; neither is tried again', async () => {
  const fine = await drill({ auth: SUBSCRIPTION, scenarios: [{ match: 'TOTAL.md', intake: [{ answer: total('total') }] }] }, ['--misnamed-check']);
  assert.equal(fine.code, 0, fine.output);
  assert.equal(fine.record.correctionRun, 'not brought about: the first answer was in shape');
  assert.equal((fine.record.calls as Call[]).length, 1);
  const stuck = await drill({ auth: SUBSCRIPTION, scenarios: [{ match: 'TOTAL.md', intake: [{ answer: total('check:total') }, { answer: total('check:total') }] }] }, ['--misnamed-check']);
  assert.equal(stuck.code, 1, stuck.output);
  assert.equal(stuck.record.correctionRun, 'did not mend the answer');
  assert.equal((stuck.record.calls as Call[]).length, 2);
});

test('--misnamed-check: a call that gives no answer is not taken for one in shape, and a correction of another fault is not taken for the one asked for', async () => {
  const none = await drill({ auth: SUBSCRIPTION, scenarios: [{ match: 'TOTAL.md', intake: [{ raw: 'garbage\n', exit: 1 }] }] }, ['--misnamed-check']);
  assert.equal(none.code, 1, none.output);
  assert.equal(none.record.correctionRun, 'not brought about: the order came to no proposal');
  assert.match(String(none.record.stopped), /blocked/);
  assert.deepEqual((none.record.calls as Call[]).map((c) => c.end), ['no_result']);
  const path = { ...total('total') } as { proposal: { deliverables: { path: string; description: string }[] } };
  const odd = { ...path, proposal: { ...path.proposal, deliverables: [{ path: '/etc/passwd', description: 'x' }] } };
  const other = await drill({ auth: SUBSCRIPTION, scenarios: [{ match: 'TOTAL.md', intake: [{ answer: odd }, { answer: total('total') }] }] }, ['--misnamed-check']);
  assert.equal(other.code, 0, other.output);
  assert.equal(other.record.correctionRun, 'mended another fault than the one asked for: the corrected answer became the proposal');
});

test('a service that does not start ends the script with the reason in the record, and not in a wait for it', async () => {
  const run = await drill({ auth: SUBSCRIPTION, scenarios: [] }, [], true);
  assert.equal(run.code, 1, run.output);
  assert.match(String(run.record.error), /the service exited with .*socket path/s);
});
