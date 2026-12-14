// The live drill script of the model API (scripts/live-model-api.ts), run
// against the stand-in for the model service with a made-up key. The real run
// spends on a person's key and is not part of the suite; this keeps the
// script itself honest: it stops before any request while the key file holds
// no key, it uses the key of the key file and no other, and what it prints
// and records holds neither the key nor a path of this machine.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'bun:test';
import { addCleanup, cleanup, makeProject, makeSandbox } from '../helpers/harness.ts';
import { scripted, startFakeModel, type Scenario } from '../helpers/model.ts';
import { bridgePrefix } from '../helpers/wall.ts';

afterEach(cleanup);

const SCRIPT = join(import.meta.dir, '..', '..', 'scripts', 'live-model-api.ts');
const KEY = 'sk-made-up-key-0123';
const OTHER_KEY = 'sk-made-up-from-the-environment';
const OUTPUT = 'out/changes.diff';

// What the model would answer to the request of the script.
const COMPARE: Scenario = {
  match: 'Compare old.txt with new.txt',
  intake: [
    { calls: [{ name: 'list_files', input: { path: '.' } }], usage: { input: 300, output: 30 } },
    {
      answer: {
        outcome: 'proposal',
        proposal: {
          goal: `Write the difference between old.txt and new.txt to ${OUTPUT}.`,
          scope: null,
          constraints: [],
          deliverables: [{ path: OUTPUT, description: 'The difference, as the comparison tool gives it.' }],
          criteria: [{ id: 'A', expected: 'the difference file exists', check: 'file_exists', path: OUTPUT }],
          stopConditions: [],
        },
      },
      usage: { input: 50, cacheRead: 300, output: 120 },
    },
  ],
  execute: [
    { calls: [{ name: 'compare_files', input: { first: 'old.txt', second: 'new.txt', output: OUTPUT } }], usage: { input: 400, output: 35 } },
    { answer: { outcome: 'done', summary: 'Compared the two files.' }, usage: { input: 30, cacheRead: 400, output: 15 } },
  ],
};

test('the live script of the model API stops before any request while the key file holds no key, then works the order with the key of the key file and no other', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'live-project');
  const model = startFakeModel();
  addCleanup(() => model.stop());
  model.answerWith(scripted([COMPARE]));
  const record = join(sb.base, 'record.json');
  // The script keeps the state of its own service in a temporary directory: here, one of the sandbox.
  const env = { ...sb.env, TMPDIR: sb.base, ANTHROPIC_API_KEY: OTHER_KEY, ANTHROPIC_AUTH_TOKEN: OTHER_KEY };
  // Not spawnSync: the stand-in answers from this process.
  const run = (extra: string[]): Promise<{ code: number | null; out: string }> =>
    new Promise((done) => {
      const child = spawn(process.execPath, [SCRIPT, '--project', project, '--url', model.url, ...extra], { cwd: sb.base, env });
      let out = '';
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
      child.stderr.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
      child.once('exit', (code) => done({ code, out }));
    });
  const leftovers = (): string[] => readdirSync(sb.base).filter((name) => name.startsWith('vgv-live-'));

  // Without a project nothing is started.
  const unnamed = await new Promise<number | null>((done) => spawn(process.execPath, [SCRIPT], { cwd: sb.base, env, stdio: 'ignore' }).once('exit', done));
  assert.equal(unnamed, 2);

  // The first run makes the place for the key and stops: the key file holds no key.
  const first = await run([]);
  assert.equal(first.code, 2, first.out);
  assert.match(first.out, /The model API was not chosen, and nothing was called: .*\.vigivela\/secrets\/keys\.env has no line for ANTHROPIC_API_KEY/);
  assert.match(first.out, /Put the key into <project>\/\.vigivela\/secrets\/keys\.env as the line {2}ANTHROPIC_API_KEY=<the key> {2}and run this again\./);
  assert.equal(model.requests.length, 0, 'no request was made, although a key and a token were in the environment');
  const keyFile = join(project, '.vigivela', 'secrets', 'keys.env');
  assert.equal(existsSync(keyFile), true);
  assert.equal(existsSync(join(project, 'old.txt')), false, 'nothing was put into the project yet');
  assert.deepEqual(leftovers(), [], 'the state of the first run is gone');

  // The owner puts the key in; the script never opens the file.
  appendFileSync(keyFile, `ANTHROPIC_API_KEY=${KEY}\n`);
  // The script passes on no VIGIVELA_ variable of this shell: what the default wall needs shown on this machine is named to it.
  const second = await run(['--out', record, ...(bridgePrefix().length > 0 ? ['--wall-read', bridgePrefix().join(':')] : [])]);
  assert.equal(second.code, 0, second.out);
  assert.equal(second.out.includes('FAIL'), false, second.out);
  assert.equal(second.out.split('\n').filter((line) => line.startsWith('ok  ')).length, 7, second.out);
  assert.match(second.out, new RegExp(`paid for by api_key:file:ANTHROPIC_API_KEY@${model.host.replace('.', '\\.')}`));

  // Every request carried the key of the key file, and none the one of the environment.
  assert.equal(model.requests.length, 4);
  for (const seen of model.requests) {
    assert.equal(seen.headers.authorization, `Bearer ${KEY}`);
    assert.equal(JSON.stringify(seen.headers).includes(OTHER_KEY), false);
  }
  // The delivered file is in the project the owner named.
  assert.match(readFileSync(join(project, OUTPUT), 'utf8'), /^--- old\.txt\n\+\+\+ new\.txt\n@@/);

  // What was printed and recorded: no key, no path of this machine.
  const written = readFileSync(record, 'utf8');
  // The one path printed is where the record went, which the one who runs the script named.
  assert.match(second.out, new RegExp(`\\nRecord written to ${record}\\n$`));
  for (const text of [first.out, second.out.replace(record, '<out>'), written]) {
    assert.equal(text.includes(KEY), false);
    assert.equal(text.includes(OTHER_KEY), false);
    assert.equal(text.includes(sb.base), false);
  }
  const parsed = JSON.parse(written) as { outcome: string; credential: string; billingSource: string; checks: Record<string, boolean>; calls: { source: string }[] };
  assert.equal(parsed.outcome, 'succeeded');
  assert.equal(parsed.credential, 'file:ANTHROPIC_API_KEY');
  assert.deepEqual([...new Set(Object.values(parsed.checks))], [true]);
  assert.equal(parsed.calls.length, 4);
  assert.deepEqual([...new Set(parsed.calls.map((call) => call.source))], [`model-api:api_key:file:ANTHROPIC_API_KEY@${model.host}`]);
  assert.deepEqual(leftovers(), [], 'the state of the second run is gone');
});
