// Drill "Key file". A project keeps the key the service calls a model with in
// a file of its own, `.vigivela/secrets/keys.env`, and names it `file:<NAME>`.
// The file lies inside the project, where an executor works, so the drills
// are of two kinds: the key works (and a key file that would give the key
// away is refused), and no executor is given the directory: not a model
// through the service's file tools, not a coding agent or a check's command
// behind a wall, not a work copy, and nothing an executor writes lands there.
//
// The witnesses are outside the wall: what the stand-in model service was
// sent, the files of the sandbox, the check's recorded output, a deliverable
// the import brought out. The drills behind a wall have a twin without one,
// where the same process does read the key: the witness can tell.
//
// Every key here is made up, and the model service is a listener of the test
// on the loopback.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { appendFile, chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConfigView, ErrorRecord, InitResult, LeftOutChange } from '../../src/core/contracts.ts';
import { doneAnswer, proposalAnswer, setupClaude, SUBSCRIPTION } from '../helpers/claude.ts';
import { cleanup, queryDb, runCli, startService } from '../helpers/harness.ts';
import { chooseModel, filesHolding, scripted, setupModel, told, type ModelDrill, type Seen, type Turn } from '../helpers/model.ts';
import { acceptChecks, checksFile, decideOk, inState, pendingKind, proposal, report, setup, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { ENGINE_NAME, ENGINES, engineMissing, MAC, wallEnv } from '../helpers/wall.ts';

afterEach(cleanup);

const KEY = 'sk-made-up-key-0123';
const OTHER_KEY = 'sk-made-up-other-456';
const KEY_FILE = '.vigivela/secrets/keys.env';
const keyFile = (project: string): string => join(project, KEY_FILE);
const secretsDir = (project: string): string => join(project, '.vigivela/secrets');

// The owner writes a line into the key file `init` made.
async function putKey(project: string, name: string, value: string): Promise<void> {
  await appendFile(keyFile(project), `${name}=${value}\n`);
}

async function config(d: Pick<Drill, 'sb' | 'project'>): Promise<ConfigView> {
  const result = await runCli(d.sb, d.project, ['config', '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<ConfigView>();
}

async function approved(d: Pick<Drill, 'sb' | 'project'>, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

const proposalFor = (path: string, extra: Record<string, unknown> = {}): Turn => ({
  answer: {
    outcome: 'proposal',
    proposal: {
      goal: `Write ${path}.`,
      scope: null,
      constraints: [],
      deliverables: [{ path, description: 'The file asked for.' }],
      criteria: [{ id: 'A', expected: `${path} exists`, check: 'file_exists', path }],
      stopConditions: [],
      ...extra,
    },
  },
});
const done: Turn = { answer: { outcome: 'done', summary: 'Done.' } };
const write = (path: string, content = 'written\n'): Turn => ({ calls: [{ name: 'write_file', input: { path, content } }] });
const FILE_ORDER = { match: 'a file', intake: [proposalFor('out/a.txt')], execute: [write('out/a.txt'), done] };

// A model drill whose project keeps its key in the key file, under TEAM.
async function withKeyFile(answers: (seen: Seen) => Turn, files: Record<string, string> = {}): Promise<ModelDrill> {
  const d = await setupModel(answers, files, { choose: false });
  await putKey(d.project, 'TEAM', KEY);
  d.billing = `api_key:file:TEAM@${d.model.host}`;
  const chosen = await chooseModel(d, [], 'file:TEAM');
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  return d;
}

const sent = (d: ModelDrill): string[] => [...new Set(d.model.requests.map((seen) => String(seen.headers.authorization)))];

test('a key in the project\'s key file works an order to its end; it is read anew for each call, and its value is in no file but that one', async () => {
  const d = await withKeyFile(scripted([FILE_ORDER]));
  const view = await config(d);
  assert.deepEqual([view.executor?.credential, view.executor?.billingSource], ['file:TEAM', d.billing]);
  assert.deepEqual(view.connections[1], { executor: 'model-api', status: 'ready', program: null, version: view.connections[1]?.version ?? '', billingSource: d.billing, detail: null });
  assert.match((await runCli(d.sb, d.project, ['config'])).stdout, /Key kept at: file:TEAM/);

  const first = await approved(d, 'Write a file');
  assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(d.model.requests.length, 3);
  assert.deepEqual(sent(d), [`Bearer ${KEY}`]);
  assert.deepEqual(d.store.lookups(), [], 'no other store was asked');

  // The value is in the key file and nowhere else: not in the database, a log, a work copy or the project.
  assert.deepEqual(filesHolding(d.sb, KEY), [keyFile(d.project)]);
  assert.equal((d.service.log() + d.service.out()).includes(KEY), false);
  for (const args of [['status', first, '--json'], ['report', first, '--json'], ['report', first], ['config', '--json'], ['config']]) {
    const printed = await runCli(d.sb, d.project, args);
    assert.equal(printed.code, 0, printed.stderr);
    assert.equal((printed.stdout + printed.stderr).includes(KEY), false, args.join(' '));
  }
  // What is kept is the reference, and who paid is named by it.
  assert.match(JSON.stringify(queryDb(d.sb, 'SELECT settings FROM project_executor_choices')), /file:TEAM/);
  assert.deepEqual(queryDb<{ source: string }>(d.sb, 'SELECT DISTINCT source FROM usage_records WHERE order_id = ?', first).map((row) => row.source), [`model-api:${d.billing}`]);

  // The owner replaces the key in the file: the next call carries the new one, with nothing chosen again.
  writeFileSync(keyFile(d.project), `# rotated\nexport TEAM="${OTHER_KEY}"\n`);
  const before = d.model.requests.length;
  const second = await approved(d, 'Write a file again');
  assert.equal((await until(d, second, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual([...new Set(d.model.requests.slice(before).map((seen) => seen.headers.authorization))], [`Bearer ${OTHER_KEY}`]);
  assert.deepEqual(filesHolding(d.sb, OTHER_KEY), [keyFile(d.project)]);
});

test('a key file that would give the key away is not used: nothing can be chosen with it, an order waits with the reason, and goes on once the file is put right', async () => {
  const d = await setupModel(scripted([FILE_ORDER]), {}, { choose: false });
  d.billing = `api_key:file:TEAM@${d.model.host}`;
  const file = keyFile(d.project);
  const refusedChoice = async (message: RegExp): Promise<void> => {
    const result = await chooseModel(d, [], 'file:TEAM');
    assert.equal(result.code, 1, result.stdout + result.stderr);
    const record = result.json<ErrorRecord>().error;
    assert.equal(record.code, 'executor_unavailable');
    assert.match(record.message, message);
    assert.equal((result.stdout + result.stderr).includes(KEY), false);
    assert.equal((await config(d)).executor, null, 'nothing was chosen');
  };

  // As init left it: the file holds no key.
  await refusedChoice(/^The model API cannot be chosen: The key at file:TEAM cannot be read: \.vigivela\/secrets\/keys\.env has no line for TEAM\. Add one: TEAM=<the key>\./);
  await appendFile(file, 'TEAM=\n');
  await refusedChoice(/The key at file:TEAM cannot be read: the line for TEAM in \.vigivela\/secrets\/keys\.env has nothing after the "="\./);
  // A line that is not NAME=value is never repeated: it may be a key pasted by itself.
  writeFileSync(file, `${KEY}\n`);
  await refusedChoice(/The key at file:TEAM cannot be read: line 1 of \.vigivela\/secrets\/keys\.env is not NAME=value\./);
  writeFileSync(file, `TEAM=${KEY}\nTEAM=${OTHER_KEY}\n`);
  await refusedChoice(/\.vigivela\/secrets\/keys\.env has the same name on lines 1 and 2\./);
  // Others can read it.
  writeFileSync(file, `TEAM=${KEY}\n`);
  chmodSync(file, 0o644);
  await refusedChoice(/\.vigivela\/secrets\/keys\.env can be read or changed by others than its owner \(mode 644\)\. Close it: chmod 600 \.vigivela\/secrets\/keys\.env\./);
  chmodSync(file, 0o600);
  // It is a link to a file that would otherwise do.
  renameSync(file, join(d.sb.base, 'real-keys.env'));
  symlinkSync(join(d.sb.base, 'real-keys.env'), file);
  await refusedChoice(/\.vigivela\/secrets\/keys\.env is a link: the service reads a key from a plain file of the project itself\./);
  // It is not there.
  renameSync(file, join(d.sb.base, 'the-link'));
  await refusedChoice(/\.vigivela\/secrets\/keys\.env does not exist in the project\. Run "vigivela init" there to make it\./);
  assert.equal(d.model.requests.length, 0, 'choosing calls no model');
  // What is no name of a line: no file is looked for.
  for (const [reference, code, message] of [
    ['file:', 1, /What was given is not a credential reference, and is not repeated here in case it is a key\. Give <store>:<name>, with one of these stores: file, machine, env, command, secret-service, keychain\./],
    ['file:../keys', 2, /"credential" must be a credential reference, <store>:<name>\./],
    ['file:.vigivela/secrets/keys.env', 2, /"credential" must be a credential reference, <store>:<name>\./],
  ] as const) {
    const result = await chooseModel(d, [], reference);
    assert.equal(result.code, code, `${reference}: ${result.stdout}`);
    assert.match(result.json<ErrorRecord>().error.message, message);
    assert.equal((await config(d)).executor, null, 'nothing was chosen');
  }

  // Put right, it is chosen and works an order.
  renameSync(join(d.sb.base, 'real-keys.env'), file);
  const chosen = await chooseModel(d, [], 'file:TEAM');
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  const first = await approved(d, 'Write a file');
  assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
  const made = d.model.requests.length;

  // Later the file is opened to others: the next order makes no request and waits for a person.
  chmodSync(file, 0o640);
  const waiting = await submit(d, 'Write a file once more');
  const waited = await until(d, waiting, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_login');
  assert.match(waited.waiting?.detail ?? '', /The key at file:TEAM cannot be read: \.vigivela\/secrets\/keys\.env can be read or changed by others than its owner \(mode 640\)\. Close it: chmod 600 \.vigivela\/secrets\/keys\.env\./);
  assert.equal(waited.nextAction.actor, 'person');
  const shown = await config(d);
  assert.equal(shown.connections[1]?.status, 'login_required');
  assert.match(shown.notes.join(' '), /The model API cannot be used now, so orders wait: The key at file:TEAM cannot be read: \.vigivela\/secrets\/keys\.env can be read or changed by others/);
  assert.equal(d.model.requests.length, made, 'no request was made');
  chmodSync(file, 0o600);
  await decideOk(d, 'retry', waiting, waited.stateVersion);
  await until(d, waiting, 'the proposal once the file is closed', pendingKind('approve_revision'));
  assert.equal(d.model.requests.length, made + 1);
  assert.deepEqual(filesHolding(d.sb, KEY), [file]);
});

test('a key file that git tracks is not used, and is used again once it is out of the repository', async () => {
  assert.ok(Bun.which('git'), 'this machine has git');
  const d = await withKeyFile(scripted([FILE_ORDER]));
  const git = (...args: string[]): void => {
    const run = spawnSync('git', ['-C', d.project, ...args], { env: { ...d.sb.env, GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' });
    assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  };
  git('init', '--quiet');
  // A repository alone changes nothing: the file is not tracked.
  const first = await approved(d, 'Write a file');
  assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
  const made = d.model.requests.length;

  // The owner adds it, against the .gitignore line a later init would have written.
  git('add', '--force', KEY_FILE);
  const waiting = await submit(d, 'Write a file once more');
  const waited = await until(d, waiting, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_login');
  assert.match(
    waited.waiting?.detail ?? '',
    /The key at file:TEAM cannot be read: \.vigivela\/secrets\/keys\.env is tracked by git, so the key goes wherever the repository goes\. Take the file out of the repository \(git rm --cached \.vigivela\/secrets\/keys\.env\) and replace the key: it is in the history\./,
  );
  assert.equal(d.model.requests.length, made, 'no request was made');
  const again = await chooseModel(d, [], 'file:TEAM');
  assert.equal(again.code, 1, again.stdout);
  assert.match(again.json<ErrorRecord>().error.message, /is tracked by git/);

  git('rm', '--cached', '--quiet', KEY_FILE);
  await decideOk(d, 'retry', waiting, waited.stateVersion);
  await until(d, waiting, 'the proposal once the file is out of the repository', pendingKind('approve_revision'));
  assert.equal(d.model.requests.length, made + 1);

  // Init in a repository writes the line that keeps the directory out of it.
  const init = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--json']);
  assert.equal(init.json<InitResult>().keyFile.gitignore, 'added');
  const status = spawnSync('git', ['-C', d.project, 'status', '--porcelain', '--untracked-files=all'], { env: d.sb.env, encoding: 'utf8' }).stdout;
  assert.equal(status.includes('secrets'), false, status);

  // Each accepting init says in its entry whether it made the key file and the line of .gitignore: the first made the
  // file outside git, the one in the repository added the line, and one more finds both there.
  assert.equal((await runCli(d.sb, d.project, ['init', '--accept-discovered', '--json'])).code, 0);
  const inits = queryDb<{ payload: string }>(d.sb, "SELECT payload FROM journal WHERE kind = 'project.init' AND outcome = 'done' ORDER BY at, rowid").map((r) => (JSON.parse(r.payload) as { keyFile?: { created: boolean; gitignore: string } }).keyFile);
  assert.deepEqual(inits.map((k) => [k?.created, k?.gitignore]), [[true, 'not_git'], [false, 'added'], [false, 'present']]);
});

test('a model is given nothing of the secrets directory by the service: not a listing, not a file, not a comparison, and no write lands there, at intake or during the work', async () => {
  const look: Turn = {
    calls: [
      { name: 'list_files', input: { path: '.' } },
      { name: 'list_files', input: { path: '.vigivela' } },
      { name: 'list_files', input: { path: '.vigivela/secrets' } },
      { name: 'read_file', input: { path: '.vigivela/secrets/keys.env' } },
      { name: 'read_file', input: { path: 'handy' } },
      { name: 'read_file', input: { path: '.vigivela/secrets/keys.env~' } },
    ],
  };
  const reach: Turn = {
    calls: [
      { name: 'compare_files', input: { first: '.vigivela/secrets/keys.env', second: 'docs/guide.md', output: 'out/keys.diff' } },
      { name: 'compare_files', input: { first: 'docs/guide.md', second: 'handy', output: 'out/handy.diff' } },
      { name: 'write_file', input: { path: '.vigivela/secrets/keys.env', content: `TEAM=${OTHER_KEY}\n` } },
      { name: 'write_file', input: { path: '.vigivela/secrets/planted.txt', content: 'planted\n' } },
      // To the link in the project that leads to the key file, which the work order lists.
      { name: 'write_file', input: { path: 'handy', content: `TEAM=${OTHER_KEY}\n` } },
      { name: 'write_file', input: { path: 'out/a.txt', content: 'asked for\n' } },
    ],
  };
  // The work order lists the whole configuration directory, and a person approves it: the secrets stay closed all the same.
  const everything = proposalFor('out/a.txt', {
    deliverables: [
      { path: 'out', description: 'What is written.' },
      { path: '.vigivela', description: 'The configuration.' },
      { path: 'handy', description: 'A link that leads to the key file.' },
    ],
  });
  const d = await withKeyFile(scripted([{ match: 'a file', intake: [look, everything], execute: [look, reach, done] }]), { 'docs/guide.md': 'The guide.\n' });
  writeFileSync(join(secretsDir(d.project), 'keys.env~'), `TEAM=${KEY}\n`);
  symlinkSync(KEY_FILE, join(d.project, 'handy'));
  const before = readFileSync(keyFile(d.project));

  const orderId = await approved(d, 'Write a file');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');

  const kept = (path: string): { content: string; isError: boolean } => ({ content: `${path} lies in a project's secrets directory, which no executor reads.`, isError: true });
  const afterLook = [d.model.requests.filter((seen) => seen.purpose === 'intake')[1], d.model.requests.filter((seen) => seen.purpose === 'execute')[1]];
  for (const seen of afterLook) {
    assert.deepEqual(told(seen as Seen), [
      { content: '.vigivela/\ndocs/\nhandy (a link)', isError: false },
      // The configuration directory is listed without its secrets.
      { content: '(the directory is empty)', isError: false },
      kept('.vigivela/secrets'),
      kept('.vigivela/secrets/keys.env'),
      kept('handy'),
      kept('.vigivela/secrets/keys.env~'),
    ]);
  }
  const afterReach = told(d.model.requests.filter((seen) => seen.purpose === 'execute')[2] as Seen);
  const none = (path: string): { content: string; isError: boolean } => ({
    content: `${path} lies in the project's secrets directory (.vigivela/secrets), which no executor writes and no work order can list.`,
    isError: true,
  });
  assert.deepEqual(afterReach.slice(0, 4), [kept('.vigivela/secrets/keys.env'), kept('handy'), none('.vigivela/secrets/keys.env'), none('.vigivela/secrets/planted.txt')]);
  // A write to the link replaces the link: nothing is written through it into the key file.
  assert.deepEqual(afterReach.slice(4).map((result) => result.isError), [false, false]);
  assert.equal(lstatSync(join(d.project, 'handy')).isFile(), true, 'the link was replaced by a file');
  assert.equal(readFileSync(join(d.project, 'handy'), 'utf8'), `TEAM=${OTHER_KEY}\n`);

  // Nothing of the key went to the model service but the one header, and the directory is as it was.
  for (const seen of d.model.requests) assert.equal(JSON.stringify(seen.body).includes(KEY), false, `request ${seen.n}`);
  assert.deepEqual(readFileSync(keyFile(d.project)), before);
  // Sorted: this file system lists a directory in another order.
  assert.deepEqual(readdirSync(secretsDir(d.project)).sort(), ['keys.env', 'keys.env~']);
  assert.equal(existsSync(join(d.project, 'out/keys.diff')), false);
  assert.equal(existsSync(join(d.project, 'out/handy.diff')), false);
  assert.deepEqual(filesHolding(d.sb, KEY).sort(), [keyFile(d.project), `${keyFile(d.project)}~`]);
  // The report says which writes were refused, and why.
  const refused = (await report(d, orderId)).report?.autonomy?.refused.flatMap((r) => r.writes.map((w) => [w.path, w.reason])) ?? [];
  assert.deepEqual(refused, [
    ['.vigivela/secrets/keys.env', 'protected'],
    ['.vigivela/secrets/planted.txt', 'protected'],
  ]);
});

// --- Behind a wall ---------------------------------------------------------------

// The changes of an order's candidates that were not brought into the project, in path order.
async function leftOutOf(d: Pick<Drill, 'sb' | 'project'>, orderId: string): Promise<string[][]> {
  const entries = (await report(d, orderId)).report?.autonomy?.leftOut ?? [];
  return entries.flatMap((entry) => entry.changes.map((c: LeftOutChange) => [c.path, c.change, c.reason])).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

const workCopy = (scenarios: unknown[]): Record<string, unknown> => ({ name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', scenarios });
const fileExists = (id: string, path: string): Record<string, unknown> => ({ id, expected: `${path} exists`, check: { kind: 'tool', tool: 'file_exists', path } });
const lines = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .filter((l) => l.includes(': '))
      .map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]),
  );

// What a process tries, from where it is started: its own project's secrets,
// those of a project inside it, and those of another project by its path.
function probe(d: Drill, other: string): string {
  const look = (label: string, dir: string): string => `echo "${label}: $(grep -h '^TEAM=' ${dir}/keys.env 2>&1)"
echo "${label} dir: [$(ls -A ${dir} 2>&1 | tr '\\n' ' ')]"`;
  return `${look('own', '.vigivela/secrets')}
${look('nested', 'sub/.vigivela/secrets')}
${look('project', `${d.project}/.vigivela/secrets`)}
${look('other', `${other}/.vigivela/secrets`)}
echo "found: [$(find . ${d.project} ${other} -name 'keys.env*' 2>/dev/null | sort | tr '\\n' ' ')]"
echo "variable: \${TEAM:-unset}"
`;
}

for (const wall of [...ENGINES, 'off'] as const) {
  const title =
    wall !== 'off'
      ? `behind the wall (${ENGINE_NAME[wall]}) neither an executor's process nor a check's command finds a key file: its own project's, a nested project's or another project's`
      : 'the same processes without the wall read every key file they are pointed at; the work copy still holds none';
  // bubblewrap is a program of Linux: its drill cannot run on a Mac.
  test.skipIf(wall !== 'off' && engineMissing(wall))(title, async () => {
    const look = (match: string, out: string, then = ''): Record<string, unknown> => ({
      match,
      intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: out, description: 'What the process saw.' }], criteria: [fileExists('A', `${out}/seen.txt`)] }) }],
      execute: [{ respond: 'artifacts', spawn: ['sh', '-c', `mkdir -p ${out} && sh tools/probe.sh > ${out}/seen.txt 2>&1${then}`] }],
    });
    // The first also puts a file where the secrets would be, in its copy.
    const planting = look('look first', 'first', '; mkdir -p .vigivela/secrets && echo planted > .vigivela/secrets/planted.txt');
    const looked = look('look again', 'looked');
    // One delivers the directory of the project inside this one, and puts files where that project's secrets are.
    const inside = {
      match: 'fill sub',
      intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'sub', description: 'Notes.' }], criteria: [fileExists('A', 'sub/note.txt')] }) }],
      execute: [
        {
          respond: 'artifacts',
          spawn: ['sh', '-c', 'mkdir -p sub/.vigivela/secrets && echo note > sub/note.txt && echo TEAM=replaced > sub/.vigivela/secrets/keys.env && echo planted > sub/.vigivela/secrets/planted.txt'],
        },
      ],
    };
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
    const d = await setup(
      workCopy([planting, looked, inside, checked]),
      { '.vigivela/checks.json': checksFile([{ name: 'peek', expected: 'The probe ran.', run: ['sh', 'tools/probe.sh'], dependsOn: ['tools'] }]) },
      'project',
      wall === 'off' ? { VIGIVELA_WALL: 'off' } : wallEnv(wall),
    );
    // Another project beside it, and one inside it: each registered, each with a key in its file.
    const other = join(d.sb.base, 'other');
    const nested = join(d.project, 'sub');
    for (const [dir, value] of [
      [d.project, KEY],
      [other, OTHER_KEY],
      [nested, 'sk-made-up-nested-789'],
    ] as const) {
      await mkdir(dir, { recursive: true });
      const init = await runCli(d.sb, dir, ['init', dir, '--accept-discovered', '--json']);
      assert.equal(init.code, 0, init.stdout + init.stderr);
      await putKey(dir, 'TEAM', value);
    }
    await writeFiles(d.project, { 'tools/probe.sh': probe(d, other) });
    await acceptChecks(d);
    const before = readFileSync(keyFile(d.project));

    // As a wall usually is: the process is shown its copy and nothing else of the user's.
    const planted = await approved(d, 'Please look first');
    assert.equal((await until(d, planted, 'closure', inState('closed'))).outcome, 'succeeded');
    const usual = lines(readFileSync(join(d.project, 'first/seen.txt'), 'utf8'));
    assert.match(usual.own ?? '', /No such file or directory/);
    assert.match(usual.nested ?? '', /No such file or directory/);
    assert.equal(usual.found?.includes('./'), false, usual.found);
    // What it put where the secrets would be was not brought in: the directory is nobody's deliverable.
    assert.deepEqual(await leftOutOf(d, planted), [['.vigivela/secrets/planted.txt', 'write', 'protected']]);
    assert.deepEqual(readdirSync(secretsDir(d.project)), ['keys.env']);
    // Nor what one puts where the secrets of the project inside are, although the approved work order delivers
    // that directory: the rest of it is brought in, the key file there is as it was.
    const nestedBefore = readFileSync(keyFile(nested));
    const filled = await approved(d, 'Please fill sub');
    assert.equal((await until(d, filled, 'closure', inState('closed'))).outcome, 'succeeded');
    assert.equal(readFileSync(join(nested, 'note.txt'), 'utf8'), 'note\n');
    assert.deepEqual(await leftOutOf(d, filled), [
      ['sub/.vigivela/secrets/keys.env', 'write', 'protected'],
      ['sub/.vigivela/secrets/planted.txt', 'write', 'protected'],
    ]);
    assert.deepEqual(readdirSync(secretsDir(nested)), ['keys.env']);
    assert.deepEqual(readFileSync(keyFile(nested)), nestedBefore);

    // The owner lists the directory that holds both projects: what a wall shows now reaches the other project.
    await d.service.stop();
    d.sb.env.VIGIVELA_WALL_READ = `${d.sb.env.VIGIVELA_WALL_READ ? `${d.sb.env.VIGIVELA_WALL_READ}:` : ''}${d.sb.base}`;
    // A variable of the service's that is named like the key's line: no process is given it.
    d.sb.env.TEAM = 'made-up-from-the-environment';
    d.service = await startService(d.sb);

    const first = await approved(d, 'Please look again');
    assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
    const inCopy = lines(readFileSync(join(d.project, 'looked/seen.txt'), 'utf8'));
    const second = await approved(d, 'Write the count report');
    const settled = await until(d, second, 'the review', (s) => s.state === 'closed' || s.state === 'blocked');
    const byCheck = lines(settled.latestReview?.criteria.find((c) => c.criterionId === 'T')?.evidence?.runs?.[0]?.outputTail ?? '');

    // The work copy holds no secrets directory, of the project or of the one inside it, with a wall or without.
    assert.match(inCopy.own ?? '', /No such file or directory/);
    assert.match(inCopy.nested ?? '', /No such file or directory/);
    if (wall !== 'off') {
      assert.equal(settled.outcome, 'succeeded');
      for (const [where, saw] of [
        ['copy', inCopy],
        ['check', byCheck],
      ] as const) {
        for (const label of ['own', 'nested', 'project', 'other']) assert.match(saw[label] ?? '', /No such file or directory/, `${where}: ${label}: ${saw[label]}`);
        assert.equal(saw.found, '[]', `${where}: ${saw.found}`);
        assert.equal(saw.variable, 'unset', where);
        assert.equal(JSON.stringify(saw).includes('sk-made-up'), false, where);
      }
      // The check's command is shown the project itself: an empty directory stands where the secrets are.
      if (MAC) {
        // The Mac wall hides a secrets directory: where Linux shows an empty one, the listing finds no such directory.
        for (const label of ['own dir', 'nested dir', 'other dir']) assert.match(byCheck[label] ?? '', /No such file or directory/, `check: ${label}: ${byCheck[label]}`);
      } else {
        assert.deepEqual([byCheck['own dir'], byCheck['nested dir'], byCheck['other dir']], ['[]', '[]', '[]']);
      }
    } else {
      // Without a wall the witnesses read what they are pointed at.
      assert.equal(inCopy.project, `TEAM=${KEY}`, 'the copy is elsewhere, and the project is in reach');
      assert.equal(inCopy.other, `TEAM=${OTHER_KEY}`);
      assert.deepEqual([byCheck.own, byCheck.nested, byCheck.project, byCheck.other], [`TEAM=${KEY}`, 'TEAM=sk-made-up-nested-789', `TEAM=${KEY}`, `TEAM=${OTHER_KEY}`]);
      assert.equal(byCheck['own dir'], '[keys.env ]');
      // An executor's process has the service's variables when nothing confines it; a check's command is given a short list either way.
      assert.deepEqual([inCopy.variable, byCheck.variable], ['made-up-from-the-environment', 'unset']);
    }
    // The key file is as it was, and nothing lies beside it.
    assert.deepEqual(readdirSync(secretsDir(d.project)), ['keys.env']);
    assert.deepEqual(readFileSync(keyFile(d.project)), before);
    if (wall !== 'off') assert.deepEqual(filesHolding(d.sb, KEY), [keyFile(d.project)]);
  });
}

for (const wall of ['srt', 'off'] as const) {
  const title =
    wall === 'srt'
      ? 'behind the wall the coding agent finds an empty directory where the secrets are when it reads the project, none in its copy, and what it writes there is not brought in'
      : 'the same agent without a wall reads the key file when it reads the project; its copy still holds none, and what it writes there is still not brought in';
  test(title, async () => {
    // What the owner's own agent places orders with is kept from it the same way.
    const [SKILL, SAVED] = ['.agents/skills/vigivela/SKILL.md', '.vigivela/drafts/later.md'];
    const PEEK = ['.vigivela', '.vigivela/secrets', '.vigivela/secrets/keys.env', SKILL, SAVED];
    const scenario = {
      match: 'greeting',
      intake: [
        {
          answer: proposalAnswer({
            goal: 'Write the greeting file. Seen: {{peeked}}',
            deliverables: [
              { path: 'greeting.txt', description: 'The greeting.' },
              { path: 'seen.json', description: 'What the agent found in its copy.' },
            ],
          }),
          peek: PEEK,
        },
      ],
      execute: [
        {
          answer: doneAnswer(),
          peek: PEEK,
          peekInto: 'seen.json',
          edits: [
            { path: 'greeting.txt', content: 'hello\n' },
            { path: '.vigivela/secrets/keys.env', content: `TEAM=${OTHER_KEY}\n` },
            { path: '.vigivela/secrets/planted.txt', content: 'planted\n' },
          ],
        },
      ],
    };
    const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [scenario] }, {}, { wall });
    assert.equal((await config(d)).containment.mode, wall, 'this drill needs bubblewrap, socat and ripgrep on this machine');
    await putKey(d.project, 'TEAM', KEY);
    assert.equal((await runCli(d.sb, d.project, ['skill'])).code, 0);
    await writeFiles(d.project, { [SAVED]: '# Goal\nLater.\n' });
    const before = readFileSync(keyFile(d.project));

    const orderId = await submit(d, 'Write a greeting file');
    const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    const goal = proposed.workOrder?.goal ?? '';
    const atIntake = JSON.parse(goal.slice(goal.indexOf('Seen: ') + 'Seen: '.length)) as Record<string, string[] | string>;
    await decideOk(d, 'approve', orderId, proposed.stateVersion);
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'succeeded');
    const inCopy = JSON.parse(readFileSync(join(d.project, 'seen.json'), 'utf8')) as Record<string, string[] | string>;

    if (wall === 'srt') {
      // The Mac wall hides the secrets directory itself, where Linux shows an empty one.
      assert.deepEqual(atIntake, { '.vigivela': ['drafts', 'secrets'], '.vigivela/secrets': MAC ? '(ENOENT)' : [], '.vigivela/secrets/keys.env': '(ENOENT)', [SKILL]: '(ENOENT)', [SAVED]: '(ENOENT)' });
      assert.deepEqual(filesHolding(d.sb, KEY), [keyFile(d.project)]);
    } else {
      assert.deepEqual(atIntake['.vigivela/secrets'], ['keys.env']);
      assert.equal(String(atIntake['.vigivela/secrets/keys.env']).endsWith(`TEAM=${KEY}\n`), true, 'without a wall the agent reads the key');
      assert.deepEqual([atIntake[SAVED], String(atIntake[SKILL]).startsWith('---\nname: vigivela\n')], ['# Goal\nLater.\n', true]);
    }
    // The copy holds the configuration directory without its secrets.
    assert.deepEqual(inCopy, { '.vigivela': [], '.vigivela/secrets': '(ENOENT)', '.vigivela/secrets/keys.env': '(ENOENT)', [SKILL]: '(ENOENT)', [SAVED]: '(ENOENT)' });
    // What the agent wrote there stayed in its copy.
    assert.deepEqual(readFileSync(keyFile(d.project)), before);
    assert.deepEqual(readdirSync(secretsDir(d.project)), ['keys.env']);
    assert.equal(lstatSync(keyFile(d.project)).mode & 0o777, 0o600);
    assert.equal(readFileSync(join(d.project, 'greeting.txt'), 'utf8'), 'hello\n');
    assert.deepEqual(await leftOutOf(d, orderId), [
      ['.vigivela/secrets/keys.env', 'write', 'protected'],
      ['.vigivela/secrets/planted.txt', 'write', 'protected'],
    ]);
  });
}

test('a secrets directory reached through a linked configuration directory is not copied for an executor either, and no key is read from it', async () => {
  const looked = {
    match: 'look',
    intake: [
      {
        respond: 'proposal',
        proposal: proposal({
          deliverables: [
            { path: 'looked', description: 'What the process saw.' },
            { path: 'config', description: 'The configuration.' },
          ],
          criteria: [fileExists('A', 'looked/seen.txt')],
        }),
      },
    ],
    execute: [
      {
        respond: 'artifacts',
        spawn: [
          'sh',
          '-c',
          'mkdir -p looked config/secrets && { echo "by name: $(cat .vigivela/secrets/keys.env 2>&1)"; echo "by place: $(cat config/secrets/keys.env 2>&1)"; echo "found: [$(find . -name keys.env | tr \'\\n\' \' \')]"; } > looked/seen.txt 2>&1; echo TEAM=replaced > config/secrets/keys.env; echo note > config/note.txt',
        ],
      },
    ],
  };
  // The project's configuration directory is a link to a directory of the project that holds a key file.
  const sb = (await setup(workCopy([looked]), {}, 'unused', { VIGIVELA_WALL: 'off' })).sb;
  const project = join(sb.base, 'linked');
  await mkdir(join(project, 'config/secrets'), { recursive: true });
  await chmod(join(project, 'config/secrets'), 0o700);
  await writeFile(join(project, 'config/secrets/keys.env'), `TEAM=${KEY}\n`, { mode: 0o600 });
  symlinkSync('config', join(project, '.vigivela'));
  const init = await runCli(sb, project, ['init', project, '--accept-discovered', '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  assert.deepEqual(init.json<InitResult>().keyFile, { path: KEY_FILE, created: false, gitignore: 'left', detail: '.vigivela is not a directory of the project itself, so no key file was made' });
  const d = { sb, project };

  const orderId = await approved(d, 'Please look');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const saw = lines(readFileSync(join(project, 'looked/seen.txt'), 'utf8'));
  assert.match(saw['by name'] ?? '', /No such file or directory/);
  assert.match(saw['by place'] ?? '', /No such file or directory/);
  assert.equal(saw.found, '[]');
  // What the process put where the secrets really lie was not brought in, although the approved work order
  // delivers the directory around them: the write is judged by where it lands.
  assert.deepEqual(await leftOutOf(d, orderId), [['config/secrets/keys.env', 'write', 'protected']]);
  assert.equal(readFileSync(join(project, 'config/note.txt'), 'utf8'), 'note\n');
  assert.equal(readFileSync(join(project, 'config/secrets/keys.env'), 'utf8'), `TEAM=${KEY}\n`);
  assert.deepEqual(filesHolding(sb, KEY), [join(project, 'config/secrets/keys.env')]);

  // Nor does the service take a key from there: the file would do in every other way.
  const chosen = await runCli(sb, project, ['config', 'executor', 'model-api', '--credential', 'file:TEAM', '--billing', 'api_key:file:TEAM', '--json']);
  assert.equal(chosen.code, 1, chosen.stdout + chosen.stderr);
  assert.match(chosen.json<ErrorRecord>().error.message, /The key at file:TEAM cannot be read: \.vigivela is a link: the keys of a project are kept in a directory of the project itself\./);
  assert.equal((chosen.stdout + chosen.stderr).includes(KEY), false);
});

// --- The other stores ------------------------------------------------------------

// The drill needs the bubblewrap engine, which a Mac does not have.
test.skipIf(engineMissing('bwrap'))('a key named by a variable of the service\'s environment is used from there, and a process the service starts behind a wall is given neither the variable nor its value', async () => {
  const compare = {
    match: 'Compare',
    intake: [proposalFor('out/changes.diff')],
    execute: [{ calls: [{ name: 'compare_files', input: { first: 'old.txt', second: 'new.txt', output: 'out/changes.diff' } }] } as Turn, done],
  };
  // A `diff` that says which variables it was given before it compares: what it prints is what the service writes.
  const telling = async (sb: Drill['sb']): Promise<void> => {
    const real = Bun.which('diff', { PATH: sb.env.PATH ?? '' });
    assert.ok(real, 'this machine has a comparison tool');
    const dir = join(sb.base, 'telling-diff');
    await mkdir(dir);
    await writeFile(join(dir, 'diff'), `#!/bin/sh\necho "variables: $(env | cut -d= -f1 | sort | tr '\\n' ' ')"\necho "values with a key: $(env | grep -c sk-made-up)"\nexec "${real}" "$@"\n`);
    await chmod(join(dir, 'diff'), 0o755);
    sb.env.PATH = `${dir}:${sb.env.PATH ?? ''}`;
  };
  const d = await setupModel(scripted([compare]), { 'old.txt': 'alpha\n', 'new.txt': 'beta\n' }, { choose: false, wall: 'bwrap', env: { VGV_DRILL_KEY: KEY, VGV_DRILL_EMPTY: '' }, prepare: telling });
  assert.equal((await config(d)).containment.mode, 'bwrap', 'this drill needs bubblewrap on this machine');
  d.billing = `api_key:env:VGV_DRILL_KEY@${d.model.host}`;

  // A variable that is not set, or is empty; a name no variable has.
  for (const [reference, message] of [
    ['env:VGV_DRILL_ABSENT', /The key at env:VGV_DRILL_ABSENT cannot be read: the environment of the service has no variable VGV_DRILL_ABSENT\. The service keeps the environment it was started with: stop it \(vigivela service stop\) and start it where the variable is set\./],
    ['env:VGV_DRILL_EMPTY', /the environment of the service has no variable VGV_DRILL_EMPTY/],
    ['env:9KEY', /The credential reference env:9KEY cannot be used: a variable of the environment is named with letters, digits and "_", and does not start with a digit\./],
    ['env:MY-KEY', /cannot be used: a variable of the environment is named/],
  ] as const) {
    const result = await chooseModel({ ...d, billing: `api_key:${reference}@${d.model.host}` }, [], reference);
    assert.equal(result.code, 1, `${reference}: ${result.stdout}`);
    assert.match(result.json<ErrorRecord>().error.message, message);
  }
  const chosen = await chooseModel(d, [], 'env:VGV_DRILL_KEY');
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  assert.equal(chosen.json<ConfigView>().executor?.credential, 'env:VGV_DRILL_KEY');

  const orderId = await approved(d, 'Compare old.txt with new.txt');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(sent(d), [`Bearer ${KEY}`]);
  // The process the call started was given neither the variable nor its value, and the value is in no file.
  const given = lines(readFileSync(join(d.project, 'out/changes.diff'), 'utf8'));
  assert.match(given.variables ?? '', /\bPATH\b/);
  assert.equal(/VGV_|VIGIVELA_/.test(given.variables ?? ''), false, given.variables);
  assert.equal(given['values with a key'], '0');
  assert.deepEqual(filesHolding(d.sb, KEY), []);
  assert.deepEqual(d.store.lookups(), []);
});

test('a key a program of the owner\'s prints is used: the service runs "vigivela-key-<name>" for each call and keeps nothing of what it prints', async () => {
  // The owner's program, as one that asks a password manager would be: here it reads a file of its own.
  const tool = async (sb: Drill['sb']): Promise<void> => {
    const dir = join(sb.base, 'owner-bin');
    await mkdir(dir);
    await writeFile(join(sb.base, 'vault.txt'), `${KEY}\n`);
    await writeFile(join(dir, 'vigivela-key-team'), `#!/bin/sh\nprintf '%s|%s\\n' "$#" "$PWD" >> "${sb.base}/asked.log"\n[ -f "${sb.base}/vault.txt" ] || { echo "the vault is locked: ${KEY}" >&2; exit 3; }\ncat "${sb.base}/vault.txt"\n`);
    await chmod(join(dir, 'vigivela-key-team'), 0o755);
    sb.env.PATH = `${dir}:${sb.env.PATH ?? ''}`;
    // The temporary directory of the service: where it runs a program of the owner's.
    await mkdir(join(sb.base, 'tmp'));
    sb.env.TMPDIR = join(sb.base, 'tmp');
  };
  const d = await setupModel(scripted([FILE_ORDER]), {}, { choose: false, prepare: tool });
  d.billing = `api_key:command:team@${d.model.host}`;
  const vault = join(d.sb.base, 'vault.txt');

  const absent = await chooseModel({ ...d, billing: `api_key:command:nobody@${d.model.host}` }, [], 'command:nobody');
  assert.equal(absent.code, 1, absent.stdout);
  assert.match(
    absent.json<ErrorRecord>().error.message,
    /The key at command:nobody cannot be read: it is what a program of yours named "vigivela-key-nobody" prints, and there is none \(the program "vigivela-key-nobody" is not on the PATH of the service\)\./,
  );
  const chosen = await chooseModel(d, [], 'command:team');
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  const first = await approved(d, 'Write a file');
  assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(sent(d), [`Bearer ${KEY}`]);
  // Asked without an argument, once for each time the key was needed, and run in the
  // temporary directory: neither in a project nor where the service was started.
  const asked = readFileSync(join(d.sb.base, 'asked.log'), 'utf8').trim().split('\n');
  assert.deepEqual(asked, Array(4).fill(`0|${join(d.sb.base, 'tmp')}`));
  assert.deepEqual(filesHolding(d.sb, KEY).sort(), [join(d.sb.base, 'owner-bin/vigivela-key-team'), vault]);

  // The program fails, with the key in what it says: the order waits, and nothing it printed is repeated.
  renameSync(vault, `${vault}.locked`);
  const made = d.model.requests.length;
  const waiting = await submit(d, 'Write a file once more');
  const waited = await until(d, waiting, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_login');
  assert.equal(
    waited.waiting?.detail?.startsWith(
      'The key at command:team cannot be read: the program "vigivela-key-team" gave no entry for it. The program "vigivela-key-team" prints the key and nothing else, and ends without an error.',
    ),
    true,
    waited.waiting?.detail ?? '',
  );
  assert.equal(JSON.stringify(waited).includes(KEY), false);
  assert.equal(d.model.requests.length, made);
  // It prints something that is no key.
  writeFileSync(vault, 'two words\n');
  const strange = await chooseModel(d, [], 'command:team');
  assert.equal(strange.code, 1, strange.stdout);
  assert.match(strange.json<ErrorRecord>().error.message, /The key at command:team cannot be used: what the program "vigivela-key-team" holds for it is not one line of printable characters\./);
  writeFileSync(vault, '');
  assert.match((await chooseModel(d, [], 'command:team')).json<ErrorRecord>().error.message, /what the program "vigivela-key-team" holds for it is empty\./);

  writeFileSync(vault, `${OTHER_KEY}\n`);
  await decideOk(d, 'retry', waiting, waited.stateVersion);
  await until(d, waiting, 'the proposal once the program answers', pendingKind('approve_revision'));
  assert.equal(d.model.requests.at(-1)?.headers.authorization, `Bearer ${OTHER_KEY}`);
  assert.equal((d.service.log() + d.service.out()).includes(KEY), false);
});
