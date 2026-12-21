// Drill "Machine key". A key is kept once for the whole machine, in the key
// file of the service's state directory (`secrets/keys.env`), and named
// `machine:<NAME>` by any project. The file is read by the rules of a
// project's key file, and no process behind the wall is given it.
//
// The witnesses are outside the wall: what the stand-in model service was
// sent, the files of the sandbox, what the CLI printed, the service's log, and
// the output of a check's command. The drill behind a wall has a twin without
// one, where the same command does read the file: the witness can tell.
//
// Every key here is made up, and the model service is a listener of the test
// on the loopback.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigView, ErrorRecord } from '../../src/core/contracts.ts';
import { cleanup, makeProject, queryDb, runCli, startService, type Sandbox } from '../helpers/harness.ts';
import { chooseModel, filesHolding, scripted, setupModel, type ModelDrill, type Turn } from '../helpers/model.ts';
import { acceptChecks, checksFile, decideOk, inState, pendingKind, proposal, report, serviceRpc, setup, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { ENGINE_NAME, ENGINES, engineMissing, wallEnv } from '../helpers/wall.ts';

afterEach(cleanup);

const KEY = 'sk-made-up-machine-key-0123';
const OTHER_KEY = 'sk-made-up-machine-other-456';
const keyFile = (sb: Sandbox): string => join(sb.stateDir, 'secrets', 'keys.env');

// The owner puts a line into the machine's key file, closed to others.
function putMachineKey(sb: Sandbox, name: string, value: string): void {
  mkdirSync(join(sb.stateDir, 'secrets'), { recursive: true, mode: 0o700 });
  appendFileSync(keyFile(sb), `${name}=${value}\n`, { mode: 0o600 });
  chmodSync(keyFile(sb), 0o600);
}

async function approved(d: Pick<Drill, 'sb' | 'project'>, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

const proposalFor = (path: string): Turn => ({
  answer: {
    outcome: 'proposal',
    proposal: {
      goal: `Write ${path}.`,
      scope: null,
      constraints: [],
      deliverables: [{ path, description: 'The file asked for.' }],
      criteria: [{ id: 'A', expected: `${path} exists`, check: 'file_exists', path }],
      stopConditions: [],
    },
  },
});
const write = (path: string): Turn => ({ calls: [{ name: 'write_file', input: { path, content: 'written\n' } }] });
const done: Turn = { answer: { outcome: 'done', summary: 'Done.' } };
const FILE_ORDER = { match: 'a file', intake: [proposalFor('out/a.txt')], execute: [write('out/a.txt'), done] };

const sent = (d: ModelDrill): string[] => [...new Set(d.model.requests.map((seen) => String(seen.headers.authorization)))];

// A model drill whose projects keep their key on the machine, under TEAM.
async function withMachineKey(): Promise<ModelDrill> {
  const d = await setupModel(scripted([FILE_ORDER]), {}, { choose: false });
  putMachineKey(d.sb, 'TEAM', KEY);
  d.billing = `api_key:machine:TEAM@${d.model.host}`;
  const chosen = await chooseModel(d, [], 'machine:TEAM');
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  return d;
}

test('two projects name the same machine key, and the model service receives it for both; its value is in no file but the key file', async () => {
  const d = await withMachineKey();
  const view = (await runCli(d.sb, d.project, ['config', '--json'])).json<ConfigView>();
  assert.deepEqual([view.executor?.credential, view.executor?.billingSource], ['machine:TEAM', d.billing]);
  assert.equal(view.connections[1]?.status, 'ready');
  assert.match((await runCli(d.sb, d.project, ['config'])).stdout, /Key kept at: machine:TEAM/);

  // A second project, which holds no key file of its own, chooses the same key.
  const second = await makeProject(d.sb, 'second');
  const init = await runCli(d.sb, second, ['init', '--accept-discovered', '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  const other: Pick<ModelDrill, 'sb' | 'project' | 'billing'> = { sb: d.sb, project: second, billing: d.billing };
  const chosen = await chooseModel(other, [], 'machine:TEAM');
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);

  const printed: string[] = [];
  for (const where of [d, other]) {
    const orderId = await approved(where, 'Write a file');
    assert.equal((await until(where, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
    for (const args of [['status', orderId, '--json'], ['report', orderId, '--json'], ['report', orderId], ['config', '--json'], ['config']]) {
      const result = await runCli(d.sb, where.project, args);
      assert.equal(result.code, 0, result.stderr);
      printed.push(result.stdout + result.stderr);
    }
  }
  assert.equal(d.model.requests.length, 6);
  assert.deepEqual(sent(d), [`Bearer ${KEY}`]);
  assert.deepEqual(d.store.lookups(), [], 'no other store was asked');

  assert.deepEqual(filesHolding(d.sb, KEY), [keyFile(d.sb)], 'the key file, the database, the logs, both projects: only the key file holds it');
  for (const text of printed) assert.equal(text.includes(KEY), false);
  assert.equal((d.service.log() + d.service.out()).includes(KEY), false);
  assert.equal(lstatSync(keyFile(d.sb)).mode & 0o777, 0o600);

  // The CLI that wrote a key into the machine's key file tells the service so: an act with the reference and whether a
  // key was replaced, never the key. A reference that is not one of the machine's key file is refused, and not repeated.
  const told = await serviceRpc<{ reference: string; replaced: boolean }>(d.sb, 'machine.key', { reference: 'machine:TEAM', replaced: true, requester: 'ann' });
  assert.equal(told.status, 200, JSON.stringify(told.body));
  const pasted = await serviceRpc<ErrorRecord>(d.sb, 'machine.key', { reference: KEY, replaced: false, requester: 'ann' });
  assert.equal(pasted.status, 400, JSON.stringify(pasted.body));
  assert.equal(JSON.stringify(pasted.body).includes(KEY), false, 'the refusal does not repeat what was sent');
  const acts = queryDb<{ actor: string; outcome: string; code: string | null; payload: string | null }>(d.sb, "SELECT actor, outcome, code, payload FROM journal WHERE kind = 'machine.key' ORDER BY at, entry_id");
  assert.deepEqual(acts.map((a) => [a.actor, a.outcome, a.code, a.payload === null ? null : JSON.parse(a.payload)]), [
    ['person:ann', 'done', null, { reference: 'machine:TEAM', replaced: true }],
    ['person:ann', 'refused', 'invalid_request', null],
  ]);

  // The owner replaces the key on the machine: both projects carry the new one, with nothing chosen again.
  const before = d.model.requests.length;
  writeFileSync(keyFile(d.sb), `# rotated\nTEAM=${OTHER_KEY}\n`);
  for (const where of [other, d]) {
    const orderId = await approved(where, 'Write a file again');
    assert.equal((await until(where, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  }
  assert.deepEqual([...new Set(d.model.requests.slice(before).map((seen) => seen.headers.authorization))], [`Bearer ${OTHER_KEY}`]);
  assert.deepEqual(filesHolding(d.sb, OTHER_KEY), [keyFile(d.sb)]);
});

test('a machine key file that others can read is not used: nothing can be chosen, an order waits with the cause and no value, and goes on once it is closed', async () => {
  const d = await setupModel(scripted([FILE_ORDER]), {}, { choose: false });
  d.billing = `api_key:machine:TEAM@${d.model.host}`;
  const refusedChoice = async (message: RegExp): Promise<void> => {
    const result = await chooseModel(d, [], 'machine:TEAM');
    assert.equal(result.code, 1, result.stdout + result.stderr);
    const record = result.json<ErrorRecord>().error;
    assert.equal(record.code, 'executor_unavailable');
    assert.match(record.message, message);
    assert.equal((result.stdout + result.stderr).includes(KEY), false);
    assert.equal(record.message.includes(d.sb.base), false, 'no directory of the machine is named');
  };
  // Nothing there yet.
  await refusedChoice(/^The model API cannot be chosen: The key at machine:TEAM cannot be read: the machine's key file does not exist yet\. Add a line to it: NAME=<the key> \(the file is secrets\/keys\.env in the state directory that "vigivela service status" shows\)\./);
  putMachineKey(d.sb, 'OTHER', OTHER_KEY);
  await refusedChoice(/^The model API cannot be chosen: The key at machine:TEAM cannot be read: the machine's key file has no line for TEAM\. Add one: TEAM=<the key> \(/);
  putMachineKey(d.sb, 'TEAM', KEY);
  const chosen = await chooseModel(d, [], 'machine:TEAM');
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  const first = await approved(d, 'Write a file');
  assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
  const made = d.model.requests.length;

  // Later the file is opened to others: the next order makes no request and waits for a person.
  chmodSync(keyFile(d.sb), 0o644);
  const waiting = await submit(d, 'Write a file once more');
  const waited = await until(d, waiting, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_login');
  assert.match(waited.waiting?.detail ?? '', /^The key at machine:TEAM cannot be read: the machine's key file can be read or changed by others than its owner \(mode 644\)\. Close it: chmod 600 on it \(/);
  assert.equal(waited.nextAction.actor, 'person');
  assert.equal(JSON.stringify(waited).includes(KEY), false);
  assert.equal(JSON.stringify(waited).includes(d.sb.base), false, 'no directory of the machine is named');
  const shown = (await runCli(d.sb, d.project, ['config', '--json'])).json<ConfigView>();
  assert.equal(shown.connections[1]?.status, 'login_required');
  assert.equal(JSON.stringify(shown).includes(KEY), false);
  assert.equal(d.model.requests.length, made, 'no request was made');

  chmodSync(keyFile(d.sb), 0o600);
  await decideOk(d, 'retry', waiting, waited.stateVersion);
  await until(d, waiting, 'the proposal once the file is closed', pendingKind('approve_revision'));
  assert.equal(d.model.requests.length, made + 1);
  assert.deepEqual(filesHolding(d.sb, KEY), [keyFile(d.sb)]);
  assert.equal((d.service.log() + d.service.out()).includes(KEY), false);
  assert.equal(readFileSync(keyFile(d.sb), 'utf8').includes(KEY), true);
});

// --- Behind a wall ---------------------------------------------------------------

const workCopy = (scenarios: unknown[]): Record<string, unknown> => ({ name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', scenarios });
const fileExists = (id: string, path: string): Record<string, unknown> => ({ id, expected: `${path} exists`, check: { kind: 'tool', tool: 'file_exists', path } });
const lines = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .filter((l) => l.includes(': '))
      .map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]),
  );

for (const wall of [...ENGINES, 'off'] as const) {
  const title =
    wall !== 'off'
      ? `behind the wall (${ENGINE_NAME[wall]}) a check's command finds no machine key file, though the directory that holds the state is shown to it`
      : 'the same command without the wall reads the machine key file it is pointed at';
  // bubblewrap is a program of Linux: its drill cannot run on a Mac.
  test.skipIf(wall !== 'off' && engineMissing(wall))(title, async () => {
    const checked = {
      match: 'count report',
      intake: [
        {
          respond: 'proposal',
          proposal: proposal({ deliverables: [{ path: 'report.txt', description: 'The count.' }], criteria: [fileExists('A', 'report.txt'), { id: 'T', expected: 'the check peek passes', check: { kind: 'command', name: 'peek' } }] }),
        },
      ],
      execute: [{ respond: 'artifacts', edits: [{ path: 'report.txt', content: 'total: 3\n' }] }],
    };
    const d = await setup(workCopy([checked]), { '.vigivela/checks.json': checksFile([{ name: 'peek', expected: 'The probe ran.', run: ['sh', 'tools/probe.sh'], dependsOn: ['tools'] }]) }, 'project', wall === 'off' ? { VIGIVELA_WALL: 'off' } : wallEnv(wall));
    putMachineKey(d.sb, 'TEAM', KEY);
    const state = d.sb.stateDir;
    const probe = `echo "file: $(grep -h '^TEAM=' ${state}/secrets/keys.env 2>&1)"
echo "listing: [$(ls -A ${state}/secrets 2>&1 | tr '\\n' ' ')]"
echo "found: [$(find ${state} -name 'keys.env*' 2>/dev/null | sort | tr '\\n' ' ')]"
echo "variable: \${TEAM:-unset}"
`;
    await writeFiles(d.project, { 'tools/probe.sh': probe });
    await acceptChecks(d);
    const before = readFileSync(keyFile(d.sb));

    // The owner lists the directory that holds the state: the wall shows it, and still not the key file.
    await d.service.stop();
    d.sb.env.VIGIVELA_WALL_READ = `${d.sb.env.VIGIVELA_WALL_READ ? `${d.sb.env.VIGIVELA_WALL_READ}:` : ''}${d.sb.base}`;
    d.sb.env.TEAM = 'made-up-from-the-environment';
    d.service = await startService(d.sb);

    const orderId = await approved(d, 'Write the count report');
    const settled = await until(d, orderId, 'the review', (s) => s.state === 'closed' || s.state === 'blocked');
    const byCheck = lines(settled.latestReview?.criteria.find((c) => c.criterionId === 'T')?.evidence?.runs?.[0]?.outputTail ?? '');
    assert.equal(settled.outcome === 'succeeded' || wall === 'off', true, JSON.stringify(settled.latestReview ?? {}).slice(0, 300));

    if (wall !== 'off') {
      assert.match(byCheck.file ?? '', /No such file or directory/, byCheck.file);
      assert.equal(byCheck.found, '[]', byCheck.found);
      assert.equal((byCheck.listing ?? '').includes('keys.env'), false, byCheck.listing);
      assert.equal(byCheck.variable, 'unset');
      assert.equal(JSON.stringify(byCheck).includes('sk-made-up'), false);
    } else {
      // Without a wall the witness reads what it is pointed at.
      assert.equal(byCheck.file, `TEAM=${KEY}`);
      assert.match(byCheck.listing ?? '', /keys\.env/);
      assert.match(byCheck.found ?? '', /secrets\/keys\.env/);
    }
    // The file is as it was, and its value is nowhere else, in the report included.
    assert.deepEqual(readFileSync(keyFile(d.sb)), before);
    // Without a wall the check printed it, so the database holds it too: that is what the witness shows.
    if (wall !== 'off') assert.deepEqual(filesHolding(d.sb, KEY), [keyFile(d.sb)]);
    else assert.equal(filesHolding(d.sb, KEY).includes(keyFile(d.sb)), true);
    assert.equal(JSON.stringify(await report(d, orderId)).includes(KEY), wall === 'off');
  });
}
